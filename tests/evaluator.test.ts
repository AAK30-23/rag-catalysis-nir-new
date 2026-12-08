import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import { evaluateAnswerCase, parseMarkdownTables } from "../server/answerEvaluator";
import { EvidenceStore, extractFigureCaptionsFromPage, getOcrPageStatus, writeJsonAtomically } from "../server/evidenceStore";
import { HybridRetriever } from "../server/retrieval";
import { RagPipeline } from "../server/ragPipeline";
import {
  aggregateCitationMetrics,
  auditBlindDatasetIsolation,
  computePageMetrics,
  selectBenchmarkCases,
  type EvalCaseV2,
} from "../server/evaluator";

const cases: EvalCaseV2[] = [
  {
    id: "T01",
    split: "blind_test",
    difficulty: 1,
    question: "Answerable blind test",
    gold_pages: [{ source_id: "A01", page_pdf: 2 }],
    gold_tables: [],
    expected_behavior: "answer",
    key_facts: ["fact"],
  },
  {
    id: "U01_ABSTAIN",
    split: "diagnostic_controls",
    difficulty: 2,
    question: "Question absent from corpus",
    gold_pages: [],
    gold_tables: [],
    expected_behavior: "abstain",
    key_facts: [],
  },
  {
    id: "U03_DIAG",
    split: "diagnostic_controls",
    difficulty: 2,
    question: "Synonym diagnostic",
    gold_pages: [{ source_id: "A04", page_pdf: 17 }],
    gold_tables: [],
    expected_behavior: "answer",
    key_facts: ["Pt"],
  },
];

test("all split includes every case, including diagnostic abstention controls", () => {
  assert.deepEqual(
    selectBenchmarkCases(cases, "all").map((item) => item.id),
    ["T01", "U01_ABSTAIN", "U03_DIAG"],
  );
});

test("split filters preserve only the requested split", () => {
  assert.deepEqual(
    selectBenchmarkCases(cases, "blind_test").map((item) => item.id),
    ["T01"],
  );
  assert.deepEqual(
    selectBenchmarkCases(cases, "diagnostic_controls").map((item) => item.id),
    ["U01_ABSTAIN", "U03_DIAG"],
  );
});

test("retrieval metrics deduplicate retrieved and gold pages", () => {
  const metrics = computePageMetrics("test", [
    {
      gold: [
        { source_id: "A01", page_pdf: 2 },
        { source_id: "A01", page_pdf: 2 },
        { source_id: "A02", page_pdf: 4 },
      ],
      hits: [
        { source_id: "A09", page_pdf: 1 },
        { source_id: "A01", page_pdf: 2 },
        { source_id: "A01", page_pdf: 2 },
        { source_id: "A02", page_pdf: 4 },
      ],
    },
  ]);

  assert.equal(metrics.cases_evaluated, 1);
  assert.equal(metrics.success_at_1, 0);
  assert.equal(metrics.success_at_3, 1);
  assert.equal(metrics.mrr_at_5, 0.5);
  assert.ok(metrics.ndcg_at_5 > 0 && metrics.ndcg_at_5 <= 1);
});

test("committed dataset has the expected case and split distribution", () => {
  const dataset = JSON.parse(
    fs.readFileSync("evaluation_dataset_v2.json", "utf-8"),
  ) as { cases: EvalCaseV2[] };

  assert.equal(dataset.cases.length, 18);
  assert.equal(dataset.cases.filter((item) => item.split === "dev").length, 8);
  assert.equal(dataset.cases.filter((item) => item.split === "blind_test").length, 7);
  assert.equal(
    dataset.cases.filter((item) => item.split === "diagnostic_controls").length,
    3,
  );
  assert.equal(
    dataset.cases.filter((item) => item.expected_behavior === "abstain").length,
    2,
  );
});


test("audited table assertions reference gold tables and identify row/column values", () => {
  const dataset = JSON.parse(
    fs.readFileSync("evaluation_dataset_v2.json", "utf-8"),
  ) as { cases: Array<EvalCaseV2 & {
    table_assertions?: Array<{
      source_id: string;
      page_pdf: number;
      table_id: string;
      row_label?: string;
      expected_cells?: Array<{ column_header: string; value: string }>;
    }>;
  }> };
  const expectedCounts: Record<string, number> = { T02: 1, T03: 1, T07: 5, T09: 2, T10: 2 };

  for (const [caseId, expectedCount] of Object.entries(expectedCounts)) {
    const item = dataset.cases.find((entry) => entry.id === caseId);
    assert.ok(item, `Missing dataset case ${caseId}`);
    assert.equal(item.table_assertions?.length, expectedCount);
    for (const assertion of item.table_assertions ?? []) {
      assert.ok(assertion.row_label);
      assert.ok((assertion.expected_cells?.length ?? 0) > 0);
      assert.ok(item.gold_tables.some((gold) =>
        gold.source_id === assertion.source_id &&
        gold.page_pdf === assertion.page_pdf &&
        gold.table_id === assertion.table_id
      ));
    }
  }
});

test("answer evaluator checks key facts, numeric units and gold citations", () => {
  const result = evaluateAnswerCase({
    id: "T-check",
    split: "dev",
    difficulty: 2,
    question: "Test",
    gold_pages: [{ source_id: "A01", page_pdf: 9 }],
    gold_tables: [{ source_id: "A01", page_pdf: 9, table_id: "Table 3" }],
    expected_behavior: "answer",
    key_facts: ["Pt", "100%", "200 мл/мин"],
  }, "Для Pt конверсия составила 100% при расходе 200 мл/мин [A01, PDF p. 9, Table 3].", {
    elapsed_seconds: 1.2,
    generation_method: "cloud_llm",
    verification_status: "pass",
  });

  assert.equal(result.key_fact_coverage, 1);
  assert.equal(result.numeric_fact_accuracy, 1);
  assert.equal(result.unit_preservation, 1);
  assert.equal(result.citation_precision, 1);
  assert.equal(result.citation_recall, 1);
  assert.equal(result.gold_table_cited, true);
});

test("answer evaluator separates correct abstention from false answer", () => {
  const testCase = {
    id: "U01_ABSTAIN",
    split: "diagnostic_controls" as const,
    difficulty: 3,
    question: "Unknown fact",
    gold_pages: [],
    gold_tables: [],
    expected_behavior: "abstain" as const,
    key_facts: [],
  };
  const correct = evaluateAnswerCase(testCase,
    "В предоставленных фрагментах корпуса недостаточно данных для ответа.", {
      elapsed_seconds: 0.1,
      generation_method: "abstention_low_relevance",
      verification_status: "pass",
    });
  const falseAnswer = evaluateAnswerCase(testCase, "Температура составляет 250 °C.", {
    elapsed_seconds: 1,
    generation_method: "cloud_llm",
    verification_status: "warning",
  });

  assert.equal(correct.actual_behavior, "abstain");
  assert.equal(correct.correct_abstention, true);
  assert.equal(falseAnswer.actual_behavior, "answer");
  assert.equal(falseAnswer.correct_abstention, false);

  const mixed = evaluateAnswerCase(testCase,
    "Для этого вопроса недостаточно данных, однако в другом исследовании указано 250 °C.", {
      elapsed_seconds: 1,
      generation_method: "cloud_llm",
      verification_status: "warning",
    });
  assert.equal(mixed.actual_behavior, "answer");
});

test("table row assertions allow a citation after the table but require cells in one row", () => {
  const testCase = {
    id: "T-table",
    split: "dev" as const,
    difficulty: 3,
    question: "Table",
    gold_pages: [{ source_id: "A02", page_pdf: 4 }],
    gold_tables: [{ source_id: "A02", page_pdf: 4, table_id: "Table 2" }],
    expected_behavior: "answer" as const,
    key_facts: [],
    table_assertions: [{
      source_id: "A02",
      page_pdf: 4,
      table_id: "Table 2",
      required_cells: ["N2", "25%"],
    }],
  };
  const matching = evaluateAnswerCase(testCase,
    "| N2 | 25% |\n| H2 | 10% |\n\nИсточник: [A02, PDF p. 4, Table 2]", {
      elapsed_seconds: 1,
      generation_method: "cloud_llm",
      verification_status: "pass",
    });
  const mismatching = evaluateAnswerCase(testCase,
    "| N2 | 15% |\n| H2 | 25% | [A02, PDF p. 4, Table 2]", {
      elapsed_seconds: 1,
      generation_method: "cloud_llm",
      verification_status: "pass",
    });

  assert.equal(matching.table_assertion_accuracy, 1);
  assert.equal(mismatching.table_assertion_accuracy, 0);
});


test("numeric facts are matched as complete values, not numeric substrings", () => {
  const testCase = {
    id: "T-number",
    split: "dev" as const,
    difficulty: 1,
    question: "Numeric token",
    gold_pages: [],
    gold_tables: [],
    expected_behavior: "answer" as const,
    key_facts: ["100", "0.1", "100%"],
  };
  const result = evaluateAnswerCase(testCase, "Значения составили 1000, 10.1 и 1000%.", {
    elapsed_seconds: 0.1,
    generation_method: "cloud_llm",
    verification_status: "pass",
  });
  assert.equal(result.key_fact_coverage, 0);
  assert.equal(result.numeric_fact_accuracy, 0);
});


test("OCR status does not count detected but unresolved scan pages as processed", () => {
  const status = getOcrPageStatus([
    { page_pdf: 1, text: "Extracted text ".repeat(12), needs_ocr: false },
    { page_pdf: 2, text: "", needs_ocr: true },
    { page_pdf: 3, text: "Too short", needs_ocr: false },
  ], [2, 3]);

  assert.deepEqual(status.detected, [2, 3]);
  assert.deepEqual(status.processed, []);
  assert.deepEqual(status.unresolved, [2, 3]);
});

test("OCR status only marks pages processed when usable OCR text is present", () => {
  const status = getOcrPageStatus([
    { page_pdf: 2, text: "Recognized scanned page text ".repeat(8), needs_ocr: false },
    { page_pdf: 4, text: "", needs_ocr: true },
  ], [2, 4]);

  assert.deepEqual(status.processed, [2]);
  assert.deepEqual(status.unresolved, [4]);
});


test("table assertions validate values against the requested row and column headers", () => {
  const testCase = {
    id: "T-row-column",
    split: "dev" as const,
    difficulty: 3,
    question: "Compare light-off temperatures",
    gold_pages: [{ source_id: "A02", page_pdf: 9 }],
    gold_tables: [{ source_id: "A02", page_pdf: 9, table_id: "Table 3" }],
    expected_behavior: "answer" as const,
    key_facts: [],
    table_assertions: [{
      source_id: "A02",
      page_pdf: 9,
      table_id: "Table 3",
      row_label: "Pt/Al2O3",
      expected_cells: [
        { column_header: "H2 Light-Off", value: "<100 °C" },
        { column_header: "NH3 Light-Off", value: "125 °C" },
      ],
    }],
  };
  const markdown = "| Catalyst | H2 Light-Off TX=50% | NH3 Light-Off TX=50% |\n|---|---:|---:|\n| Pt/Al2O3 | <100 °C | 125 °C |";
  const parsed = parseMarkdownTables(markdown);
  assert.equal(parsed.length, 1);
  assert.deepEqual(parsed[0].headers, ["Catalyst", "H2 Light-Off TX=50%", "NH3 Light-Off TX=50%"]);
  assert.deepEqual(parsed[0].rows[0], ["Pt/Al2O3", "<100 °C", "125 °C"]);

  const matching = evaluateAnswerCase(testCase,
    "| Catalyst | H2 Light-Off TX=50% | NH3 Light-Off TX=50% |\n|---|---:|---:|\n| Pt/Al2O3 | <100 °C | 125 °C |\n\nИсточник: [A02, PDF p. 9, Table 3]", {
      elapsed_seconds: 1,
      generation_method: "cloud_llm",
      verification_status: "pass",
    });
  const swapped = evaluateAnswerCase(testCase,
    "| Catalyst | H2 Light-Off TX=50% | NH3 Light-Off TX=50% |\n|---|---:|---:|\n| Pt/Al2O3 | 125 °C | <100 °C |\n\nИсточник: [A02, PDF p. 9, Table 3]", {
      elapsed_seconds: 1,
      generation_method: "cloud_llm",
      verification_status: "pass",
    });

  assert.equal(matching.table_assertion_accuracy, 1);
  assert.equal(swapped.table_assertion_accuracy, 0);
});


test("retrieval ablation can isolate BM25, semantic, RRF and deterministic reranking", async () => {
  const makeBlock = (id: string, page: number, title: string, text: string) => ({
    block_id: id,
    content_hash: id,
    block_type: "text_chunk" as const,
    source_id: "A01",
    file_name: "fixture.pdf",
    page_pdf: page,
    section_title: "Results",
    title,
    text,
    normalized_text: text.toLowerCase(),
    document_role: "corpus",
    is_user_uploaded: false,
  });
  const store = {
    blocks: [
      makeBlock("b1", 1, "Hydrogen oxidation over Pt catalyst", "Hydrogen oxidation over a platinum catalyst at 800 °C."),
      makeBlock("b2", 2, "Methane combustion over palladium", "Methane combustion over a palladium catalyst at 600 °C."),
    ],
    tableBlocks: [],
    legacyChunks: [],
  } as unknown as EvidenceStore;
  const retriever = new HybridRetriever(store);
  const query = "hydrogen oxidation Pt catalyst";

  const bm25 = await retriever.searchHybridBlocks(query, {
    topK: 5, useBm25Channel: true, useSemanticChannel: false,
    useDeterministicRerank: false, useGeminiEmbeddings: false,
  });
  assert.ok(bm25.hits.length > 0);
  assert.ok(bm25.hits.every((hit) => hit.semantic_rank === null));
  assert.equal(bm25.reranker_backend, "none");

  const semantic = await retriever.searchHybridBlocks(query, {
    topK: 5, useBm25Channel: false, useSemanticChannel: true,
    useDeterministicRerank: false, useGeminiEmbeddings: false,
  });
  assert.ok(semantic.hits.length > 0);
  assert.ok(semantic.hits.every((hit) => hit.bm25_rank === null));
  assert.equal(semantic.semantic_backend, "local_subword_tfidf");

  const hybridFallback = await retriever.searchHybridBlocks(query, {
    topK: 5, useBm25Channel: true, useSemanticChannel: true,
    useDeterministicRerank: false, useGeminiEmbeddings: false,
    allowLocalSemanticFallback: true,
  });
  assert.ok(hybridFallback.hits.some((hit) => hit.bm25_rank !== null && hit.semantic_rank !== null));
  assert.equal(hybridFallback.reranker_backend, "none");

  const hybridDefault = await retriever.searchHybridBlocks(query, {
    topK: 5, useBm25Channel: true, useSemanticChannel: true,
    useGeminiEmbeddings: false,
  });
  assert.equal(hybridDefault.semantic_backend, "disabled");
  assert.ok(hybridDefault.hits.every((hit) => hit.semantic_rank === null));
  assert.equal(hybridDefault.reranker_backend, "deterministic_multi_signal");

  const reranked = await retriever.searchHybridBlocks(query, {
    topK: 5, useBm25Channel: true, useSemanticChannel: true,
    useDeterministicRerank: true, useGeminiEmbeddings: false,
  });
  assert.equal(reranked.reranker_backend, "deterministic_multi_signal");
});


test("uploaded-document manifest JSON is written atomically", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rag-atomic-json-"));
  const target = path.join(directory, "manifest.json");
  const payload = [{ source: { source_id: "U01" }, pages: [{ page_pdf: 1, text: "content" }] }];

  try {
    writeJsonAtomically(target, payload);
    assert.deepEqual(JSON.parse(fs.readFileSync(target, "utf-8")), payload);
    assert.deepEqual(fs.readdirSync(directory), ["manifest.json"]);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});


test("answer evaluator recognizes markdown tables without outer pipe characters", () => {
  const result = evaluateAnswerCase({
    id: "TABLE_FORMAT",
    split: "dev",
    difficulty: 1,
    question: "Show the catalyst table",
    expected_behavior: "answer",
    gold_pages: [{ source_id: "A01", page_pdf: 1 }],
    gold_tables: [{ source_id: "A01", page_pdf: 1, table_id: "Table 1" }],
    key_facts: [],
  }, [
    "Catalyst | Loading",
    "--- | ---",
    "Pt/Al2O3 | 5 wt.% [A01, PDF p. 1, Table 1]",
  ].join("\n"), {
    elapsed_seconds: 0.01,
    generation_method: "extractive_evidence_synthesis",
    verification_status: "verified",
  });
  assert.equal(result.table_response_present, true);
  assert.equal(result.gold_table_cited, true);
});


test("numeric fact matching accepts trailing zeros but rejects partial numbers", () => {
  const result = evaluateAnswerCase({
    id: "NUMERIC_FORMAT",
    split: "dev",
    difficulty: 1,
    question: "Check numeric formatting",
    expected_behavior: "answer",
    gold_pages: [{ source_id: "A01", page_pdf: 1 }],
    gold_tables: [],
    key_facts: ["4.9", "100"],
  }, "The measured value is 4.90, while the flow rate is 1000 ml/min [A01, PDF p. 1].", {
    elapsed_seconds: 0.01,
    generation_method: "extractive_evidence_synthesis",
    verification_status: "verified",
  });
  assert.equal(result.fact_checks[0].matched, true);
  assert.equal(result.fact_checks[1].matched, false);
});


test("figure caption extraction retains multiple continuation lines", () => {
  const blocks = extractFigureCaptionsFromPage(
    "A01",
    "fixture.pdf",
    9,
    [
      "Fig. 8 Catalytic measurements on the Pt impregnated monoliths.",
      "(a) Scheme of the reactor and position of thermocouples.",
      "(1): Mixture 200 ml min-1, 3% H2 v/v; (2): mixture 400 ml min-1, 3% H2 v/v.",
      "(3): Mixture 1000 ml min-1, 3% H2 v/v; (4): mixture 1000 ml min-1, 4% H2 v/v.",
      "Conclusion. This is the next paragraph and must not be part of the caption.",
    ].join("\n"),
    "corpus",
    false
  );
  assert.equal(blocks.length, 1);
  assert.ok(blocks[0].text.includes("(1):"));
  assert.ok(blocks[0].text.includes("(4):"));
  assert.ok(!blocks[0].text.includes("Conclusion."));
});


test("Dev v3 is isolated from Blind Test v2", () => {
  const datasetPath = path.join(process.cwd(), "evaluation_dataset_v3.json");
  const dataset = JSON.parse(fs.readFileSync(datasetPath, "utf8"));
  assert.equal(dataset.dataset_version, "dev-v3.0-draft");
  assert.equal(dataset.cases.length, 28);
  assert.ok(dataset.cases.every((item: { split: string }) => item.split !== "blind_test"));
  assert.equal(dataset.cases.filter((item: { split: string }) => item.split === "dev").length, 24);
  assert.equal(dataset.cases.filter((item: { split: string }) => item.split === "diagnostic_controls").length, 4);
});


test("Dev v3 source routing, exact table selection, graph extraction and abstention", async () => {
  const previous = process.env.RAG_DISABLE_MULTIMODAL_INGESTION;
  process.env.RAG_DISABLE_MULTIMODAL_INGESTION = "1";
  try {
    const store = new EvidenceStore();
    await store.ingestBaseCorpusPdfs();
    const pipeline = new RagPipeline(store, new HybridRetriever(store));

    const a09p5 = store.pages.get("A09:5")?.text ?? "";
    const a09p7 = store.pages.get("A09:7")?.text ?? "";
    const a10p7 = store.pages.get("A10:7")?.text ?? "";
    const a11p3 = store.pages.get("A11:3")?.text ?? "";
    const a11p10 = store.pages.get("A11:10")?.text ?? "";
    assert.ok(a09p5.includes("70.75") && a09p5.includes("74.15"));
    assert.ok(a09p5.includes("0.38") && a09p5.includes("1.54"));
    assert.ok(a09p7.includes("41.5") && a09p7.includes("139") && a09p7.includes("18"));
    assert.ok(a10p7.includes("2.25") && a10p7.includes("5%") && a10p7.includes("0.1"));
    assert.ok(a11p3.includes("3") && a11p3.includes("2% H2 by volume") && a11p3.includes("LPM"));
    assert.ok(a11p10.toLowerCase().includes("diffusion") && a11p10.toLowerCase().includes("kinetics"));

    const arumugam = await pipeline.buildFocusedContext(
      "Из Table 1 статьи Arumugam et al. извлеки четыре значения давления.",
      { topBlocks: 5, topTables: 2 },
    );
    assert.ok(arumugam.selectedBlocks.some((block) => block.source_id === "A09" && block.table_id === "Table 1"));
    assert.ok(arumugam.selectedBlocks.every((block) => block.source_id === "A09"));
    const a09Table = arumugam.selectedBlocks.find((block) => block.block_type === "table" && block.table_id === "Table 1");
    assert.ok(a09Table?.structured_rows);
    assert.equal(a09Table?.structured_rows?.rows[0]?.[4], "2.52");
    assert.equal(a09Table?.structured_rows?.rows[0]?.[5], "0.63");
    assert.equal(a09Table?.structured_rows?.rows[0]?.[6], "4.75");
    assert.equal(a09Table?.structured_rows?.rows[0]?.[7], "36.43");
    assert.equal(a09Table?.structured_rows?.rows[0]?.[8], "43.95");

    const table3 = await pipeline.buildFocusedContext(
      "Из Table 3 статьи Mondal et al. извлеки константу скорости для 1.0% Pt/Al2O3.",
      { topBlocks: 5, topTables: 3 },
    );
    const selectedTables = table3.selectedBlocks.filter((block) => block.block_type === "table");
    assert.ok(selectedTables.length > 0);
    assert.ok(selectedTables.every((block) => block.table_id === "Table 3"));

    const table3Answer = await pipeline.answerQuestion(
      "Из Table 3 статьи Mondal et al. извлеки константу скорости k при 3 LPM для 1.0% Pt/Al2O3 при загрузках 1, 2.5 и 5 g.",
      { topBlocks: 5, topTables: 3 },
    );
    assert.match(table3Answer.answer || "", /170.8/);
    assert.match(table3Answer.answer || "", /76.4/);
    assert.match(table3Answer.answer || "", /39.3/);

    const proseConversion = await pipeline.buildFocusedContext(
      "При каких условиях в статье Arumugam et al. возникало однородное газофазное горение и какие конверсии H2 и CO достигались примерно к x = 36 mm?",
      { topBlocks: 10, topTables: 4 },
    );
    assert.ok(!proseConversion.selectedBlocks.some((block) => block.block_type === "table"));

    const graph = await pipeline.answerQuestion(
      "По Figure 11(b) статьи Mondal et al. оцени конверсию H2 при 5 LPM для 1.0% Pt/Al2O3 при загрузках 1, 2.5 и 5 g.",
      { topBlocks: 5, topTables: 2 },
    );
    assert.match(graph.answer || "", /76%/);
    assert.match(graph.answer || "", /93%/);
    assert.match(graph.answer || "", /99%/);
    assert.match(graph.answer || "", /приблизительно/i);

    const unsupported = await pipeline.answerQuestion(
      "Какова энергия активации Co3O4/SiC при загрузке 2.5 g в исследовании Mondal et al.?",
      { topBlocks: 5, topTables: 3 },
    );
    assert.equal(unsupported.generation_method, "abstention_unsupported_entity");
  } finally {
    if (previous === undefined) delete process.env.RAG_DISABLE_MULTIMODAL_INGESTION;
    else process.env.RAG_DISABLE_MULTIMODAL_INGESTION = previous;
  }
});


test("Dev v3 table assertions reference declared gold tables and specific row/column values", () => {
  const dataset = JSON.parse(
    fs.readFileSync("evaluation_dataset_v3.json", "utf8"),
  ) as {
    cases: Array<EvalCaseV2 & {
      table_assertions?: Array<{
        source_id: string;
        page_pdf: number;
        table_id: string;
        row_label?: string;
        expected_cells?: Array<{ column_header: string; value: string }>;
      }>;
    }>;
  };
  let assertionCount = 0;
  let casesWithAssertions = 0;

  for (const item of dataset.cases) {
    const assertions = item.table_assertions ?? [];
    if (assertions.length) casesWithAssertions += 1;
    assertionCount += assertions.length;
    for (const assertion of assertions) {
      assert.ok(
        item.gold_tables.some((gold) =>
          gold.source_id === assertion.source_id &&
          gold.page_pdf === assertion.page_pdf &&
          gold.table_id.toLowerCase() === assertion.table_id.toLowerCase()
        ),
        `Case ${item.id} has a table assertion without a matching gold table`,
      );
      assert.ok(assertion.row_label?.trim(), `Case ${item.id} has an empty row label`);
      assert.ok((assertion.expected_cells?.length ?? 0) > 0, `Case ${item.id} has no expected cells`);
      for (const cell of assertion.expected_cells ?? []) {
        assert.ok(cell.column_header.trim(), `Case ${item.id} has an empty column header`);
        assert.ok(cell.value.trim(), `Case ${item.id} has an empty expected value`);
      }
    }
  }

  assert.equal(assertionCount, 22);
  assert.equal(casesWithAssertions, 11);
  const narrativeCase = dataset.cases.find((item) => item.id === "D3-24");
  assert.ok(narrativeCase);
  assert.equal(narrativeCase.gold_tables.length, 2);
  assert.equal(narrativeCase.table_assertions?.length ?? 0, 2);
});

test("Blind v3.1 contains 10 answerable cases and 2 abstention controls with no Dev v2/v3 leakage", () => {
  const blind = JSON.parse(
    fs.readFileSync("evaluation_dataset_blind_v3.json", "utf8"),
  ) as { dataset_version: string; cases: EvalCaseV2[] };
  const auditedV2 = JSON.parse(
    fs.readFileSync("evaluation_dataset_v2.json", "utf8"),
  ) as { cases: EvalCaseV2[] };
  const devV3 = JSON.parse(
    fs.readFileSync("evaluation_dataset_v3.json", "utf8"),
  ) as { cases: EvalCaseV2[] };

  assert.equal(blind.dataset_version, "blind-v3.1");
  assert.equal(blind.cases.length, 12);
  assert.equal(blind.cases.filter((item) => item.expected_behavior === "answer").length, 10);
  assert.equal(blind.cases.filter((item) => item.expected_behavior === "abstain").length, 2);
  assert.ok(blind.cases.every((item) => item.split === "blind_test"));

  const isolation = auditBlindDatasetIsolation(blind.cases, [
    { name: "Audited v2", cases: auditedV2.cases },
    { name: "Dev v3", cases: devV3.cases },
  ]);
  assert.equal(isolation.passed, true, JSON.stringify(isolation, null, 2));
  assert.deepEqual(isolation.overlapping_pages, []);
  assert.deepEqual(isolation.duplicate_questions, []);
  assert.deepEqual(isolation.duplicate_key_facts, []);
});

test("Blind isolation guard detects reused pages, questions and key facts", () => {
  const blindCase = {
    id: "B3-test",
    split: "blind_test" as const,
    difficulty: 1,
    question: "What is the conversion at 400 C?",
    gold_pages: [{ source_id: "A01", page_pdf: 3 }],
    gold_tables: [],
    expected_behavior: "answer" as const,
    key_facts: ["400 °C"],
  };
  const referenceCase = {
    id: "D3-test",
    question: "What is the conversion at 400 C?",
    gold_pages: [{ source_id: "A01", page_pdf: 3 }],
    key_facts: ["400 °C"],
  };
  const report = auditBlindDatasetIsolation([blindCase], [
    { name: "Dev fixture", cases: [referenceCase] },
  ]);
  assert.equal(report.passed, false);
  assert.equal(report.overlapping_pages.length, 1);
  assert.equal(report.duplicate_questions.length, 1);
  assert.equal(report.duplicate_key_facts.length, 1);
});


test("citation recall counts unique gold pages, not repeated citation occurrences", () => {
  const metrics = aggregateCitationMetrics([
    {
      citation_count: 9,
      gold_citation_matches: 9,
      gold_page_count: 1,
      unique_cited_page_count: 1,
      unique_gold_page_matches: 1,
    },
    {
      citation_count: 1,
      gold_citation_matches: 0,
      gold_page_count: 1,
      unique_cited_page_count: 1,
      unique_gold_page_matches: 0,
    },
  ]);

  assert.equal(metrics.citation_precision, 0.9);
  assert.equal(metrics.citation_page_precision, 0.5);
  assert.equal(metrics.citation_recall, 0.5);
  assert.ok((metrics.citation_recall ?? 0) <= 1);
});
