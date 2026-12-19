import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { runAnswerBenchmark } from "../server/answerEvaluator";
import { runLiveRetrievalBenchmark } from "../server/evaluator";
import { EvidenceStore, splitIntoSemanticPassages, splitPopplerLayoutColumns, validateTableAgainstPageText } from "../server/evidenceStore";
import { classifyGeminiError, resolveConfiguredTextModel } from "../server/geminiClient";
import { classifyTableQueryIntent, RagPipeline } from "../server/ragPipeline";
import { HybridRetriever } from "../server/retrieval";
import { expandGeneralScientificQuery, normalizeForIndexing, splitReadableEvidenceSentences } from "../server/textNormalization";
import { verifyGroundedAnswer } from "../server/verifier";

test("Extractive sentence splitter drops lowercase PDF column-continuation fragments", () => {
  const extracted = [
    "There was absence of platinum oxides, as manifested by the lack of related peaks for PtO and PtO2 [36].",
    "were suitable indicators of the local catalytic reactivities of the deficient reactants.",
    "Finally, the XPS survey spectra confirmed the absence of Si or Al compounds.",
    "R H2 values were in the range 0.38–1.54%.",
  ].join(" ");
  const sentences = splitReadableEvidenceSentences(extracted);
  assert.equal(sentences.length, 3);
  assert.ok(sentences[0].includes("PtO and PtO2"));
  assert.ok(sentences[1].startsWith("Finally,"));
  assert.ok(sentences[2].includes("0.38–1.54%"));
});

test("Poppler layout splitter separates stable two-column text", () => {
  const raw = Array.from({ length: 10 }, (_, index) =>
    `Left column sentence ${index}.                Right column sentence ${index}.`
  ).join("\n");
  const split = splitPopplerLayoutColumns(raw);
  const columns = split.split(/\n{2,}/);
  assert.equal(columns.length, 2);
  assert.match(columns[0], /Left column sentence 0/);
  assert.doesNotMatch(columns[0], /Right column/);
  assert.match(columns[1], /Right column sentence 9/);
  assert.doesNotMatch(columns[1], /Left column/);
});

test("PDF evidence passages preserve hard boundaries between extracted columns", () => {
  const passages = splitIntoSemanticPassages(
    "Left column: hydrogen oxidation was measured at 800 °C.\n\nRight column: carbon monoxide conversion reached 98%.",
    950,
  );
  assert.equal(passages.length, 2);
  assert.match(passages[0].text, /hydrogen oxidation/);
  assert.doesNotMatch(passages[0].text, /carbon monoxide/);
  assert.match(passages[1].text, /carbon monoxide conversion/);
  assert.doesNotMatch(passages[1].text, /hydrogen oxidation/);
});

test("Text normalization & scientific bilingual bridge", () => {
  const norm = normalizeForIndexing("H₂O, NH₃, NOₓ, Co₃O₄, CO₂, ≤ 100 °C");
  assert.ok(norm.includes("H2O"));
  assert.ok(norm.includes("NH3"));
  assert.ok(norm.includes("NOx"));
  assert.ok(norm.includes("Co3O4"));
  assert.equal(normalizeForIndexing("R H2 and R CO ratios"), "RH2 and RCO ratios");

  const bridged = expandGeneralScientificQuery("состав модельного отходящего газа катализатор температура");
  assert.ok(bridged.bridgedTerms.length > 0);
  assert.ok(bridged.bridgedTerms.some((t) => ["surrogate", "catalyst", "temperature"].includes(t)));
});

test("Corpus integrity: every registered source and physical PDF exists", async () => {
  const prev = process.env.RAG_DISABLE_MULTIMODAL_INGESTION;
  process.env.RAG_DISABLE_MULTIMODAL_INGESTION = "1";
  try {
    const store = new EvidenceStore();
    await store.ingestBaseCorpusPdfs();
    assert.ok(store.sources.length >= 16, "Expected the expanded A01-A16 source manifest");
    assert.ok(store.pages.size >= 165, "Expanded corpus must retain at least the original 165 pages");
    assert.ok(store.blocks.length >= 450);

    // A09-A11 previously came only from legacy chunks.jsonl, which interleaved
    // two-column PDF text. The original PDFs must now supply the page-aware blocks.
    const a09Page5 = store.pages.get("A09:5");
    assert.ok(a09Page5, "A09 PDF page 5 must be re-extracted from the original PDF");
    assert.match(a09Page5?.text ?? "", /70\.75/);
    assert.match(a09Page5?.text ?? "", /74\.15/);
    const a09Page5Block = store.blocks.find(
      (block) => block.source_id === "A09" && block.page_pdf === 5 && block.block_type === "text_chunk"
    );
    assert.equal(a09Page5Block?.extraction_method, "pdf_layout_semantic_chunk");
    const xpsBlock = store.blocks.find(
      (block) => block.source_id === "A09" && block.page_pdf === 5 && block.text.includes("The spectrometer")
    );
    const xpsText = (xpsBlock?.text ?? "").replace(/\s+/g, " ");
    assert.match(
      xpsText,
      /The spectrometer \(VG ESCALAB 220iXL, Thermo Fisher Scientific\) employed an Al K ?α radiation/
    );
    assert.doesNotMatch(xpsText, /the channel center\), revealing a near transport-limited catalytic con\s+- Thermo Fisher/);


    const pdfDir = path.join(process.cwd(), "corpus", "data", "pdf");
    for (const src of store.sources) {
      const fullPath = path.join(pdfDir, src.local_filename);
      assert.ok(fs.existsSync(fullPath), `Missing PDF for ${src.source_id}: ${src.local_filename}`);
      assert.ok(fs.statSync(fullPath).size > 50_000, `PDF too small: ${src.local_filename}`);
    }
  } finally {
    if (prev === undefined) delete process.env.RAG_DISABLE_MULTIMODAL_INGESTION;
    else process.env.RAG_DISABLE_MULTIMODAL_INGESTION = prev;
  }
});

test("Table ingestion validator catches fabricated or mismatched numeric cells", () => {
  const samplePageText = `
    Table 2. Surrogate gas composition and reactor feed conditions.
    Component   SOFC Off-Gas Surrogate   Reactor Feed
    N2          25%                      56.8%
    H2          15%                      5.9%
    NH3         100 ppm                  35.8 ppm
    H2O         60%                      23.9%
    O2          -                        13.2%
  `;

  const valid = validateTableAgainstPageText(
    ["Component", "SOFC Off-Gas", "Reactor Feed"],
    [
      ["N2", "25%", "56.8%"],
      ["H2", "15%", "5.9%"],
      ["NH3", "100 ppm", "35.8 ppm"],
    ],
    samplePageText,
    false
  );
  assert.equal(valid.passed, true);
  assert.ok((valid.cellMatchRatio ?? 0) >= 0.9);

  const tampered = validateTableAgainstPageText(
    ["Component", "SOFC Off-Gas", "Reactor Feed"],
    [
      ["N2", "91.4%", "88.2%"],
      ["H2", "44.7%", "19.3%"],
    ],
    samplePageText,
    false
  );
  assert.equal(tampered.passed, false);
  assert.ok(tampered.issues.length > 0);
});

test("Upload lifecycle rejects duplicates (SHA-256), corrupt PDFs, invalid signatures, and oversized buffers", async () => {
  const prevDir = process.env.RAG_UPLOAD_DIR;
  const prevMultimodal = process.env.RAG_DISABLE_MULTIMODAL_INGESTION;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-upload-robustness-"));
  process.env.RAG_UPLOAD_DIR = tmpDir;
  process.env.RAG_DISABLE_MULTIMODAL_INGESTION = "1";

  try {
    const store = new EvidenceStore();
    const a01Bytes = fs.readFileSync(
      path.join(process.cwd(), "corpus", "data", "pdf", "A01_Arzac_2016_SiC_monoliths.pdf")
    );

    // 1. Valid upload creates U01
    const first = await store.ingestUploadedPdf({
      originalName: "copy.pdf",
      buffer: a01Bytes,
      title: "Copy A01",
    });
    assert.equal(first.source.source_id, "U01");
    assert.equal(first.pages_extracted, 12);

    // 2. Duplicate upload of identical bytes must be rejected without creating U02
    await assert.rejects(
      () => store.ingestUploadedPdf({ originalName: "copy-again.pdf", buffer: a01Bytes }),
      (err: Error & { code?: string }) => err.code === "PDF_DUPLICATE"
    );
    assert.ok(!store.sources.some((s) => s.source_id === "U02"));

    // 3. Corrupt %PDF- buffer must be rejected cleanly
    await assert.rejects(
      () =>
        store.ingestUploadedPdf({
          originalName: "corrupt.pdf",
          buffer: Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ngarbage-not-a-valid-xref"),
        }),
      (err: Error & { code?: string }) => err.code === "PDF_CORRUPT"
    );

    // 4. Non-PDF signature must be rejected cleanly
    await assert.rejects(
      () =>
        store.ingestUploadedPdf({
          originalName: "fake.pdf",
          buffer: Buffer.from("plain text file disguised as pdf"),
        }),
      (err: Error & { code?: string }) => err.code === "PDF_INVALID"
    );

    // 5. Oversized buffer (>25 MB) must be rejected cleanly
    const oversized = Buffer.alloc(25 * 1024 * 1024 + 16);
    Buffer.from("%PDF-1.4\n").copy(oversized);
    await assert.rejects(
      () => store.ingestUploadedPdf({ originalName: "huge.pdf", buffer: oversized }),
      (err: Error & { code?: string }) => err.code === "PDF_TOO_LARGE"
    );

    // 6. Encrypted PDF dictionary must be rejected cleanly (PDF_ENCRYPTED or PDF_CORRUPT)
    const encryptedStub = Buffer.from(
      "%PDF-1.4\n" +
        "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n" +
        "2 0 obj\n<< /Type /Pages /Count 0 /Kids [] >>\nendobj\n" +
        "3 0 obj\n<< /Filter /Standard /V 1 /R 2 /Length 40 /P -4 /O (0123456789abcdef0123456789abcdef) /U (0123456789abcdef0123456789abcdef) >>\nendobj\n" +
        "trailer\n<< /Size 4 /Root 1 0 R /Encrypt 3 0 R >>\n%%EOF"
    );
    await assert.rejects(
      () => store.ingestUploadedPdf({ originalName: "locked.pdf", buffer: encryptedStub }),
      (err: Error & { code?: string }) => err.code === "PDF_ENCRYPTED" || err.code === "PDF_CORRUPT"
    );

    // 7. Deletion cleans up U01
    assert.equal(store.deleteUploadedDoc("U01"), true);
    assert.ok(!store.sources.some((s) => s.source_id === "U01"));
  } finally {
    if (prevDir === undefined) delete process.env.RAG_UPLOAD_DIR;
    else process.env.RAG_UPLOAD_DIR = prevDir;
    if (prevMultimodal === undefined) delete process.env.RAG_DISABLE_MULTIMODAL_INGESTION;
    else process.env.RAG_DISABLE_MULTIMODAL_INGESTION = prevMultimodal;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Hybrid retrieval + Pairwise Cross-Encoder ranks A02 Table 2 and abstains cleanly on unseen catalysts", async () => {
  const store = new EvidenceStore();
  const retriever = new HybridRetriever(store);

  const tableQuery = await retriever.searchHybridBlocks(
    "Какой состав модельного отходящего газа SOFC off-gas surrogate и потока на входе в реактор?",
    { topK: 8, rerankMode: "pairwise_cross_encoder", useGeminiEmbeddings: true }
  );
  assert.equal(tableQuery.reranker_backend, "pairwise_cross_encoder");
  assert.ok(
    tableQuery.table_hits.some(
      (t) => t.block.source_id === "A02" && t.block.page_pdf === 4 && t.block.table_id === "Table 2"
    ),
    "A02 Table 2 should be retrieved in table_hits"
  );

  // Diagnostic & v3 abstention controls must abstain cleanly
  const unseenQuestions = [
    "Какова конверсия толуола на катализаторе Ru/CeO2 при 450 °C?",
    "Какова конверсия этилацетата на катализаторе NiO/ZrO2-CeO2 при 350 °C?",
  ];
  for (const q of unseenQuestions) {
    const res = await retriever.searchHybridBlocks(q, {
      topK: 8,
      rerankMode: "pairwise_cross_encoder",
      minRelevanceScore: 0.28,
    });
    const passedHits = res.hits.filter((h) => h.passed_gate);
    assert.equal(passedHits.length, 0, `Expected abstention (0 passed hits) for query: ${q}`);
  }
});

test("Verifier catches Row x Column swap, unit mismatch, missing < sign, and unsupported citations", async () => {
  const store = new EvidenceStore();
  const a02Table3 = store.tableBlocks.find((b) => b.source_id === "A02" && b.page_pdf === 9 && b.table_id === "Table 3");
  const a02Table2 = store.tableBlocks.find((b) => b.source_id === "A02" && b.page_pdf === 4 && b.table_id === "Table 2");
  assert.ok(a02Table3 && a02Table2, "Required curated tables must exist");

  // 1) Column-swap test: Pt/Al2O3 has H2 T50 <100 °C and NH3 T50 = 125 °C. Claiming H2 = 125 °C must FAIL.
  const swappedColumnReport = await verifyGroundedAnswer({
    question: "Какова T50 для H2 на Pt/Al2O3?",
    answer: "- Для Pt/Al2O3 температура T50 по H2 составляет 125 °C [A02, PDF p. 9, Table 3].",
    selectedBlocks: [a02Table3],
    runSemanticJudge: false,
  });
  assert.equal(swappedColumnReport.overall_status, "fail");
  assert.ok(swappedColumnReport.table_alignment_issues.length > 0, "Should flag column swap for H2 vs NH3");

  // 1b) Row-swap test: 178 °C belongs to Pd/Al2O3, NOT Pt/Al2O3.
  const swappedRowReport = await verifyGroundedAnswer({
    question: "Какова T50 для H2 на Pt/Al2O3?",
    answer: "- Для Pt/Al2O3 температура T50 по H2 составляет 178 °C [A02, PDF p. 9, Table 3].",
    selectedBlocks: [a02Table3],
    runSemanticJudge: false,
  });
  assert.equal(swappedRowReport.overall_status, "fail");
  assert.ok(swappedRowReport.table_alignment_issues.length > 0, "Should flag row swap from Pd/Al2O3");

  // 2) Missing '<' boundary test: claiming Pt/Al2O3 H2 T50 = 100 °C instead of <100 °C must trigger inequality warning & FAIL.
  const missingLessThanReport = await verifyGroundedAnswer({
    question: "Какова T50 для H2 на Pt/Al2O3?",
    answer: "- Для Pt/Al2O3 T50 по H2 равна 100 °C [A02, PDF p. 9, Table 3].",
    selectedBlocks: [a02Table3],
    runSemanticJudge: false,
  });
  assert.equal(missingLessThanReport.overall_status, "fail");
  assert.ok(missingLessThanReport.inequality_warnings.length > 0);

  // 3) Unit swap test: NH3 in A02 Table 2 is 100 ppm, claiming 100 % must FAIL.
  const unitSwapReport = await verifyGroundedAnswer({
    question: "Концентрация NH3 в SOFC Off-Gas?",
    answer: "- В SOFC Off-Gas концентрация NH3 составляет 100 % [A02, PDF p. 4, Table 2].",
    selectedBlocks: [a02Table2],
    runSemanticJudge: false,
  });
  assert.equal(unitSwapReport.overall_status, "fail");
  assert.ok(unitSwapReport.unit_issues.length > 0);

  // 4) Faithful answer passes cleanly
  const cleanReport = await verifyGroundedAnswer({
    question: "Какова T50 для H2 и NH3 на Pt/Al2O3?",
    answer: "- Для Pt/Al2O3 T50(H2) <100 °C, а T50(NH3) = 125 °C [A02, PDF p. 9, Table 3].",
    selectedBlocks: [a02Table3],
    runSemanticJudge: false,
  });
  assert.equal(cleanReport.overall_status, "pass");
  assert.equal(cleanReport.table_alignment_issues.length, 0);
  assert.equal(cleanReport.unit_issues.length, 0);
});

test("End-to-end RagPipeline, Simple BM25 baseline, and Dev v3 benchmark execute cleanly", async () => {
  const prev = process.env.RAG_DISABLE_MULTIMODAL_INGESTION;
  process.env.RAG_DISABLE_MULTIMODAL_INGESTION = "1";
  try {
    const store = new EvidenceStore();
    await store.ingestBaseCorpusPdfs();
    const retriever = new HybridRetriever(store);
    const pipeline = new RagPipeline(store, retriever);

    const ans = await pipeline.answerQuestion(
      "Какой состав модельного отходящего газа SOFC off-gas surrogate и потока на входе в реактор?",
      { topBlocks: 6, topTables: 2, mode: "clean_hybrid_reranked" }
    );
    assert.ok(ans.answer && ans.answer.includes("56.8"));
    assert.ok(ans.verification?.all_citations_in_retrieved_evidence);

    const simple = await pipeline.answerQuestion(
      "SOFC off-gas surrogate composition N2 H2 NH3",
      { topBlocks: 4, topTables: 0, mode: "simple_raw_bm25" }
    );
    assert.equal(simple.manifest.pipeline_mode, "simple_raw_bm25");

    const report = await runLiveRetrievalBenchmark(store, retriever, "dev", "evaluation_dataset_v3.json");
    assert.equal(report.cases_total, 24);
    assert.equal(report.answerable_cases, 24);
    assert.equal(report.summary_by_method.length, 6);

    const abstentionReport = await runAnswerBenchmark(pipeline, "diagnostic_controls", {
      datasetFile: "evaluation_dataset_v3.json",
    });
    assert.equal(abstentionReport.cases_total, 4);
    assert.equal(abstentionReport.abstention_cases, 4);
    assert.equal(abstentionReport.summary.correct_abstention_rate, 1);
  } finally {
    if (prev === undefined) delete process.env.RAG_DISABLE_MULTIMODAL_INGESTION;
    else process.env.RAG_DISABLE_MULTIMODAL_INGESTION = prev;
  }
});

test("Gemini error classification distinguishes RPM 429, daily quota, overload, 404 and auth", () => {
  assert.equal(
    classifyGeminiError(Object.assign(new Error("RESOURCE_EXHAUSTED: Please retry in 7s"), { status: 429 })),
    "rate_limit_rpm"
  );
  assert.equal(
    classifyGeminiError(Object.assign(new Error("GenerateRequestsPerDayPerProjectPerModel limit: 0"), { status: 429 })),
    "daily_quota_exhausted"
  );
  assert.equal(
    classifyGeminiError(Object.assign(new Error("UNAVAILABLE: high demand"), { status: 503 })),
    "transient_overload"
  );
  assert.equal(
    classifyGeminiError(Object.assign(new Error("NOT_FOUND: model missing"), { status: 404 })),
    "model_not_found"
  );
  assert.equal(
    classifyGeminiError(Object.assign(new Error("API_KEY_INVALID"), { status: 403 })),
    "auth_or_permission"
  );
  assert.equal(resolveConfiguredTextModel("gemini-3.5-flash-lite"), "gemini-3.5-flash-lite");
  assert.equal(resolveConfiguredTextModel("invalid-model-name"), "gemini-4-hydrogen");
});

test("Universal table query routing detects natural quantitative questions without literal 'table'", async () => {
  const compositionIntent = classifyTableQueryIntent(
    "Какой состав модельного отходящего газа SOFC и потока на входе в реактор для N2, H2, NH3, H2O и O2?"
  );
  assert.equal(compositionIntent.explicitTable, false);
  assert.equal(compositionIntent.wantsQuantitativeTable, true);

  const figureIntent = classifyTableQueryIntent("По Figure 11(b) оцени конверсию H2 при 5 LPM.");
  assert.equal(figureIntent.wantsFigureOnly, true);
  assert.equal(figureIntent.wantsQuantitativeTable, false);

  const explicitIntent = classifyTableQueryIntent("Из Table 2 извлеки значения расхода и температуры.");
  assert.equal(explicitIntent.explicitTable, true);
  assert.equal(explicitIntent.explicitTableNumber, "2");

  const prev = process.env.RAG_DISABLE_MULTIMODAL_INGESTION;
  process.env.RAG_DISABLE_MULTIMODAL_INGESTION = "1";
  try {
    const store = new EvidenceStore();
    await store.ingestBaseCorpusPdfs();
    const pipeline = new RagPipeline(store, new HybridRetriever(store));
    const ctx = await pipeline.buildFocusedContext(
      "Какой состав модельного отходящего газа SOFC и потока на входе в реактор для N2, H2, NH3, H2O и O2?",
      { topBlocks: 6, topTables: 2, mode: "clean_hybrid_reranked" }
    );
    assert.ok(
      ctx.selectedBlocks.some((b) => b.block_type === "table" && b.source_id === "A02" && b.table_id === "Table 2"),
      "Expected A02 Table 2 to be retrieved for a natural composition question without the word 'table'"
    );
    assert.ok(ctx.contextMarkdown.includes("## Структурированные таблицы"));
  } finally {
    if (prev === undefined) delete process.env.RAG_DISABLE_MULTIMODAL_INGESTION;
    else process.env.RAG_DISABLE_MULTIMODAL_INGESTION = prev;
  }
});
