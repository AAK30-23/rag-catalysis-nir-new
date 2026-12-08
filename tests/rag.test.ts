import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { runLiveRetrievalBenchmark } from "../server/evaluator";
import { EvidenceStore, validateTableAgainstPageText } from "../server/evidenceStore";
import { RagPipeline } from "../server/ragPipeline";
import { HybridRetriever } from "../server/retrieval";
import { expandGeneralScientificQuery, normalizeForIndexing } from "../server/textNormalization";
import { verifyGroundedAnswer } from "../server/verifier";

test("Text normalization & scientific bilingual bridge", () => {
  const norm = normalizeForIndexing("H₂O, NH₃, NOₓ, Co₃O₄, CO₂, ≤ 100 °C");
  assert.ok(norm.includes("H2O"));
  assert.ok(norm.includes("NH3"));
  assert.ok(norm.includes("NOx"));
  assert.ok(norm.includes("Co3O4"));

  const bridged = expandGeneralScientificQuery("состав модельного отходящего газа катализатор температура");
  assert.ok(bridged.bridgedTerms.length > 0);
  assert.ok(bridged.bridgedTerms.some((t) => ["surrogate", "catalyst", "temperature"].includes(t)));
});

test("Corpus integrity: all 8 sources A01-A08 and physical PDFs exist", () => {
  const store = new EvidenceStore();
  assert.equal(store.sources.length, 8);
  assert.ok(store.pages.size >= 125);
  assert.ok(store.blocks.length >= 350);

  const pdfDir = path.join(process.cwd(), "corpus", "data", "pdf");
  for (const src of store.sources) {
    const fullPath = path.join(pdfDir, src.local_filename);
    assert.ok(fs.existsSync(fullPath), `Missing PDF for ${src.source_id}: ${src.local_filename}`);
    assert.ok(fs.statSync(fullPath).size > 50_000, `PDF too small: ${src.local_filename}`);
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

test("Hybrid retrieval + Pairwise Cross-Encoder ranks A02 Table 2 and abstains cleanly on unseen catalysts", async () => {
  const store = new EvidenceStore();
  const retriever = new HybridRetriever(store);

  const tableQuery = await retriever.searchHybridBlocks(
    "Какой состав модельного отходящего газа SOFC off-gas surrogate и потока на входе в реактор?",
    { topK: 8, rerankMode: "pairwise_cross_encoder", useGeminiEmbeddings: true }
  );
  assert.equal(tableQuery.reranker_backend, "pairwise_cross_encoder");
  assert.ok(
    tableQuery.table_hits.some((t) => t.block.source_id === "A02" && t.block.page_pdf === 4 && t.block.table_id === "Table 2"),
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

test("End-to-end RagPipeline answers composition query cleanly & benchmark dev_v3 runs", async () => {
  const store = new EvidenceStore();
  const retriever = new HybridRetriever(store);
  const pipeline = new RagPipeline(store, retriever);

  const ans = await pipeline.answerQuestion(
    "Какой состав модельного отходящего газа SOFC off-gas surrogate и потока на входе в реактор?",
    { topBlocks: 6, topTables: 2, mode: "clean_hybrid_reranked" }
  );
  assert.ok(ans.answer && ans.answer.includes("56.8"));
  assert.ok(ans.verification?.all_citations_in_retrieved_evidence);

  const report = await runLiveRetrievalBenchmark(store, retriever, "dev_v3", { runEndToEnd: true });
  assert.equal(report.cases_total, 6);
  assert.equal(report.answerable_cases, 5);
  assert.equal(report.abstain_cases, 1);
  assert.equal(report.end_to_end_summary.executed, true);
  assert.ok(report.abstention_summary.abstention_accuracy >= 0.99);
});
