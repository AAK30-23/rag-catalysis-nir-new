import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import { evaluateAnswerCase, parseMarkdownTables } from "../server/answerEvaluator";
import { auditEvaluationIsolation } from "../server/evaluationIsolation";
import { EvidenceStore, extractFigureCaptionsFromPage, getOcrPageStatus, writeJsonAtomically } from "../server/evidenceStore";
import { HybridRetriever } from "../server/retrieval";
import { RagPipeline } from "../server/ragPipeline";
import {
  computePageMetrics,
  resolveSourceIntent,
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


test("Blind v3.3 frozen dataset is accepted by the benchmark schema", () => {
  const dataset = JSON.parse(
    fs.readFileSync("evaluation_dataset_blind_v3_3.json", "utf-8"),
  ) as { dataset_version: string; status: string; cases: EvalCaseV2[] };

  assert.equal(dataset.dataset_version, "blind-v3.3");
  assert.equal(dataset.status, "FROZEN_PENDING_FIRST_MEASUREMENT");
  assert.equal(dataset.cases.length, 40);
  assert.equal(dataset.cases.filter((item) => item.split === "blind_test").length, 40);
  assert.equal(dataset.cases.filter((item) => item.expected_behavior === "answer").length, 30);
  assert.equal(dataset.cases.filter((item) => item.expected_behavior === "abstain").length, 10);
  assert.ok(dataset.cases.some((item) => item.gold_tables.length > 0));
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


test("table assertion header matching prefers exact Coated foam over the Uncoated foam prefix", () => {
  const testCase = {
    id: "TABLE_PREFIX_HEADER",
    split: "dev" as const,
    difficulty: 2,
    question: "Compare coated and uncoated foam",
    gold_pages: [{ source_id: "A15", page_pdf: 6 }],
    gold_tables: [{ source_id: "A15", page_pdf: 6, table_id: "Table 3" }],
    expected_behavior: "answer" as const,
    key_facts: [],
    table_assertions: [{
      source_id: "A15",
      page_pdf: 6,
      table_id: "Table 3",
      row_label: "Average strut diameter (mm)",
      expected_cells: [
        { column_header: "Uncoated foam", value: "0.31" },
        { column_header: "Coated foam", value: "0.46" },
      ],
    }],
  };
  const answer = "| Geometric property | Uncoated foam | Coated foam |\n| :--- | :--- | :--- |\n| Average strut diameter (mm) | 0.31 [A15, PDF p. 6, Table 3] | 0.46 [A15, PDF p. 6, Table 3] |";
  const result = evaluateAnswerCase(testCase, answer, {
    elapsed_seconds: 1, generation_method: "cloud_llm", verification_status: "pass",
  });
  assert.equal(result.table_assertion_accuracy, 1);
});

test("A14 and A15 curated tables load and source-scoped retrieval selects the exact table", async () => {
  const previous = process.env.RAG_DISABLE_MULTIMODAL_INGESTION;
  process.env.RAG_DISABLE_MULTIMODAL_INGESTION = "1";
  try {
    const store = new EvidenceStore();
    const pipeline = new RagPipeline(store, new HybridRetriever(store));
    const a14 = await pipeline.buildFocusedContext(
      "Из Table 1 статьи A14 извлеки строку Average: Co, Pt и Pt:Co ratio.",
      { topBlocks: 5, topTables: 3 },
    );
    const a14Table = a14.selectedBlocks.find((block) => block.block_type === "table" && block.source_id === "A14" && block.table_id === "Table 1");
    assert.ok(a14Table?.structured_rows);
    assert.deepEqual(a14Table?.structured_rows?.rows[0], ["Average", "60.12", "2.21", "20.95", "0.86", "0.12", "0.34", "2.83"]);

    const a15Table1 = await pipeline.buildFocusedContext(
      "Из Table 1 статьи A15 извлеки H2 inlet concentration и Gas injection velocity.",
      { topBlocks: 5, topTables: 3 },
    );
    assert.ok(a15Table1.selectedBlocks.some((block) => block.block_type === "table" && block.source_id === "A15" && block.table_id === "Table 1"));

    const a15Table3 = await pipeline.buildFocusedContext(
      "Из Table 3 статьи A15 сравни Average strut diameter и Average pore diameter для Uncoated foam и Coated foam.",
      { topBlocks: 5, topTables: 3 },
    );
    const selectedTable3 = a15Table3.selectedBlocks.find((block) => block.block_type === "table" && block.source_id === "A15" && block.table_id === "Table 3");
    assert.ok(selectedTable3?.structured_rows);
    assert.deepEqual(selectedTable3?.structured_rows?.rows.slice(0, 2), [["Average strut diameter (mm)", "0.31", "0.46"], ["Average pore diameter (mm)", "4.19", "3.37"]]);

    // Regression: D3-01's A09 Table 1 was absent from the dedicated table results
    // because tableBm25Index existed but was never queried independently.
    assert.deepEqual(resolveSourceIntent("Arumugam et al. (2025)", store.sources), ["A09"]);
    assert.deepEqual(resolveSourceIntent("Arumugam et al. (2023)", store.sources), ["A12"]);

    const a12Table1 = await pipeline.buildFocusedContext(
      "Из Table 1 статьи Arumugam et al. (2023) извлеки состав и адиабатическую температуру для case 3.",
      { topBlocks: 5, topTables: 3 },
    );
    const a12Table1Block = a12Table1.selectedBlocks.find((block) => block.block_type === "table" && block.source_id === "A12" && block.table_id === "Table 1");
    assert.ok(a12Table1Block?.structured_rows);
    assert.deepEqual(a12Table1Block?.structured_rows?.rows[2], ["3", "1.480", "9.67", "39.57", "49.28", "22.77", "1584.6"]);

    const a12Table2 = await pipeline.buildFocusedContext(
      "Из Table 2 статьи A12 извлеки H2 emissions для case 3 при 8 bar в режиме C+G.",
      { topBlocks: 5, topTables: 3 },
    );
    assert.ok(a12Table2.selectedBlocks.some((block) => block.block_type === "table" && block.source_id === "A12" && block.table_id === "Table 2"));
    const a12Table3 = await pipeline.buildFocusedContext(
      "Из Table 3 статьи A12 извлеки CO emissions для case 3 при 8 bar в режиме C+G.",
      { topBlocks: 5, topTables: 3 },
    );
    assert.ok(a12Table3.selectedBlocks.some((block) => block.block_type === "table" && block.source_id === "A12" && block.table_id === "Table 3"));

    const a13Table1 = await pipeline.buildFocusedContext(
      "Из Table 1 статьи Lee et al. (2023) извлеки содержание Pd и Pt для catalyst C.",
      { topBlocks: 5, topTables: 3 },
    );
    const a13Table1Block = a13Table1.selectedBlocks.find((block) => block.block_type === "table" && block.source_id === "A13" && block.table_id === "Table 1");
    assert.ok(a13Table1Block?.structured_rows);
    assert.deepEqual(a13Table1Block?.structured_rows?.rows[2], ["C (400)", "0.56", "0.12", "26", "17.6", "0.49"]);

    const a09YearScopedContext = await pipeline.buildFocusedContext(
      "Из Table 1 статьи Arumugam et al. (2025) извлеки четыре значения давления, при которых исследовалось каталитическое сжигание SOFC off-gas. Укажи единицы.",
      { topBlocks: 5, topTables: 2 },
    );
    assert.ok(
      a09YearScopedContext.selectedBlocks.some((block) =>
        block.block_type === "table" &&
        block.source_id === "A09" &&
        block.page_pdf === 4 &&
        block.table_id === "Table 1"
      ),
      "Year-qualified Arumugam reference must resolve to A09, not the 2023 A12 paper",
    );
    assert.ok(
      a09YearScopedContext.selectedBlocks.every((block) => block.source_id === "A09"),
      "Year-qualified source intent must prevent cross-paper evidence mixing",
    );

    const a09TableSearch = await new HybridRetriever(store).searchHybridBlocks(
      "Из Table 1 статьи Arumugam et al. извлеки четыре значения давления, при которых исследовалось каталитическое сжигание SOFC off-gas. Укажи единицы.",
      {
        topK: 20,
        sourceIds: ["A09"],
        useBm25Channel: true,
        useSemanticChannel: false,
        useDeterministicRerank: true,
        useLlmRerank: false,
      },
    );
    assert.ok(
      a09TableSearch.table_hits.some((hit) =>
        hit.block.source_id === "A09" &&
        hit.block.page_pdf === 4 &&
        hit.block.table_id === "Table 1"
      ),
      "Dedicated table search must retrieve A09 PDF p.4 Table 1 for the pressure query",
    );
  } finally {
    if (previous === undefined) delete process.env.RAG_DISABLE_MULTIMODAL_INGESTION;
    else process.env.RAG_DISABLE_MULTIMODAL_INGESTION = previous;
  }
});

test("extractive fallback can use multiple pages from one paper without mixing sources", () => {
  const makeBlock = (source_id: string, page_pdf: number, text: string) => ({
    block_id: source_id + ":p" + page_pdf,
    content_hash: source_id + ":p" + page_pdf,
    block_type: "text_chunk" as const,
    source_id,
    file_name: source_id + ".pdf",
    page_pdf,
    section_title: "Results",
    title: "Hydrogen oxidation over Pt catalyst",
    text,
    normalized_text: text.toLowerCase(),
    document_role: "corpus",
    is_user_uploaded: false,
  });
  const store = {
    blocks: [],
    tableBlocks: [],
    legacyChunks: [],
    pages: new Map(),
    sources: [],
  } as unknown as EvidenceStore;
  const pipeline = new RagPipeline(store, new HybridRetriever(store));
  const blocks = [
    makeBlock("A09", 8, "For hydrogen oxidation, the Pt catalyst produced a conversion ratio of 41.5% at 800 °C."),
    makeBlock("A09", 9, "For the same Pt catalyst at 3 bar, hydrogen conversion reached 99.9% after 20 seconds."),
    makeBlock("A10", 9, "A different catalyst reached 80% conversion under unrelated burner conditions."),
  ];
  const answer = (pipeline as unknown as {
    buildExtractiveFallback: (query: string, evidence: typeof blocks) => string;
  }).buildExtractiveFallback("hydrogen Pt catalyst conversion at 3 bar 99.9%", blocks);
  assert.match(answer, /A09, PDF p\. 8/);
  assert.match(answer, /A09, PDF p\. 9/);
  assert.doesNotMatch(answer, /A10, PDF p\. 9/);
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
  assert.equal(dataset.dataset_version, "dev-v3.1-draft");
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
    const a10p7Compact = a10p7.replace(/\s+/g, "");
    assert.ok(a10p7Compact.includes("2.25") && a10p7Compact.includes("5%") && a10p7Compact.includes("0.1"));
    assert.ok(a11p3.includes("3") && a11p3.includes("2% H2 by volume") && a11p3.includes("LPM"));
    assert.ok(a11p10.toLowerCase().includes("diffusion") && a11p10.toLowerCase().includes("kinetics"));

    const arumugam = await pipeline.buildFocusedContext(
      "Из Table 1 статьи Arumugam et al. 2025 Catalytic and gas-phase combustion извлеки четыре значения давления.",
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

test("repeated citations of the same page or table never inflate citation_recall above 1.0", () => {
  const result = evaluateAnswerCase(
    {
      id: "DEDUP_CIT",
      split: "dev",
      difficulty: 2,
      question: "Citation dedup check",
      gold_pages: [
        { source_id: "A01", page_pdf: 9 },
        { source_id: "A01", page_pdf: 9 },
      ],
      gold_tables: [
        { source_id: "A01", page_pdf: 9, table_id: "Table 3" },
        { source_id: "A01", page_pdf: 9, table_id: "Table 3" },
      ],
      expected_behavior: "answer",
      key_facts: ["100%"],
    },
    "Значение 100% [A01, PDF p. 9, Table 3] подтверждается [A01, PDF p. 9, Table 3] и [A01, PDF p. 9].",
    {
      elapsed_seconds: 0.1,
      generation_method: "cloud_llm",
      verification_status: "pass",
    }
  );
  assert.equal(result.citation_recall, 1);
  assert.ok(result.citation_recall <= 1);
  assert.equal(result.citation_precision, 1);
});

test("historical Blind Test v3.1 audit detects reused pages, tables and cells", () => {
  const v2 = JSON.parse(fs.readFileSync(path.join(process.cwd(), "evaluation_dataset_v2.json"), "utf8"));
  const v3 = JSON.parse(fs.readFileSync(path.join(process.cwd(), "evaluation_dataset_v3.json"), "utf8"));
  const blind = JSON.parse(fs.readFileSync(path.join(process.cwd(), "evaluation_dataset_blind_v3.json"), "utf8"));
  assert.equal(blind.dataset_version, "blind-v3.1");
  assert.equal(blind.cases.length, 12);
  assert.equal(blind.cases.filter((item: { split: string }) => item.split === "blind_test").length, 12);
  assert.equal(blind.cases.filter((item: { expected_behavior: string }) => item.expected_behavior === "answer").length, 10);
  assert.equal(blind.cases.filter((item: { expected_behavior: string }) => item.expected_behavior === "abstain").length, 2);
  const audit = auditEvaluationIsolation([v2, v3], blind);
  assert.equal(audit.exact_question_overlaps.length, 0);
  assert.equal(audit.exact_key_fact_overlaps.length, 0);
  assert.equal(audit.summary.cases_with_page_overlap, 8);
  assert.equal(audit.summary.cases_with_table_overlap, 6);
  assert.equal(audit.summary.cases_with_row_assertion_overlap, 2);
  assert.equal(audit.summary.cases_with_exact_cell_overlap, 1);
  assert.equal(audit.exact_cell_assertion_overlaps.length, 3);
  assert.ok(audit.exact_cell_assertion_overlaps.every(
    (item) => item.candidate_case_id === "B3-09" && item.prior_case_id === "D3-24"
  ));
});

test("bootstrap intervals are deterministic and paired differences preserve case pairing", async () => {
  const { bootstrapMean, bootstrapPairedDifference, bootstrapPooledRate } =
    await import("../server/statisticalAudit");
  const meanA = bootstrapMean([1, 0, 1, 0], { replicates: 2000, seed: 7 });
  const meanB = bootstrapMean([1, 0, 1, 0], { replicates: 2000, seed: 7 });
  assert.deepEqual(meanA, meanB);
  assert.equal(meanA.estimate, 0.5);
  assert.equal(meanA.n, 4);
  const paired = bootstrapPairedDifference([1, 1, 0, 0], [0, 1, 0, 0], { replicates: 2000, seed: 7 });
  assert.equal(paired.estimate, 0.25);
  assert.equal(paired.n, 4);
  const pooled = bootstrapPooledRate([{ matched: 2, total: 2 }, { matched: 0, total: 2 }], {
    replicates: 2000,
    seed: 7,
  });
  assert.equal(pooled.estimate, 0.5);
  assert.equal(pooled.n, 2);
});

test("gold-table coverage parser counts only Pass rows in the primary validation table", async () => {
  const { parseValidatedGoldTables } = await import("../server/goldTableCoverage");
  const markdown = [
    "| Source | PDF page | Table | Cells checked | Result |",
    "| A02 | 9 | Table 3 | 40 | Pass |",
    "## Gold tables still requiring visual source-page verification",
    "| Source | PDF page | Table | Cases | Status |",
    "| A01 | 9 | Table 3 | T02 | Not yet visually verified |",
  ].join("\n");
  const result = parseValidatedGoldTables(markdown);
  assert.equal(result.size, 1);
  assert.ok(result.has("A02:p9:Table 3"));
  assert.ok(!result.has("A01:p9:Table 3"));
});
