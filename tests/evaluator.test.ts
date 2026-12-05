import fs from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import {
  computePageMetrics,
  selectBenchmarkCases,
  type EvalCaseV2,
} from "../server/evaluator";
import { EvidenceStore } from "../server/evidenceStore";
import { HybridRetriever } from "../server/retrieval";
import { RagPipeline } from "../server/ragPipeline";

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

test("Dev v3 is isolated from Blind Test v2 and contains the planned new-document coverage", () => {
  const dataset = JSON.parse(
    fs.readFileSync("evaluation_dataset_v3.json", "utf-8"),
  ) as { cases: Array<EvalCaseV2>; corpus_sources: string[] };

  assert.equal(dataset.cases.length, 28);
  assert.equal(dataset.cases.filter((item) => item.split === "dev").length, 24);
  assert.equal(dataset.cases.filter((item) => item.split === "diagnostic_controls").length, 4);
  assert.equal(dataset.cases.filter((item) => item.split === "blind_test").length, 0);
  assert.deepEqual(dataset.corpus_sources, ["A09", "A10", "A11"]);
  assert.ok(dataset.cases.filter((item) => item.expected_behavior === "answer").every((item) => item.gold_pages.length > 0));
  assert.ok(dataset.cases.filter((item) => item.expected_behavior === "abstain").every((item) => item.gold_pages.length === 0));
});

test("Dev v3 structured tables preserve units and missing values", () => {
  const table2 = JSON.parse(fs.readFileSync("reports/table2_A11_structured.json", "utf-8"));
  const table4 = JSON.parse(fs.readFileSync("reports/table4_A11_structured.json", "utf-8"));
  const tableA09 = JSON.parse(fs.readFileSync("reports/table1_A09_structured.json", "utf-8"));
  const tableA11 = JSON.parse(fs.readFileSync("reports/table1_A11_structured.json", "utf-8"));
  const figure11Data = JSON.parse(fs.readFileSync("reports/figure11_A11_structured.json", "utf-8"));
  assert.equal(table2.pdf_page, 4);
  assert.equal(table2.table_id, "Table 2");
  assert.equal(table2.rows.find((row: Record<string, string>) => row.flow_lpm === "3").residence_2_5g_s, "0.01262");
  assert.equal(table4.rows.find((row: Record<string, string>) => row.catalyst_loading === "5% Pd/Al2O3").five_g, "—");
  assert.equal(table2.validation.passed, true);
  assert.equal(table4.validation.passed, true);
  const groupA = tableA09.rows.find((row: Record<string, string>) => row.group === "A");
  assert.equal(groupA.h2o_vol_percent, "4.75");
  assert.equal(groupA.co2_vol_percent, "36.43");
  assert.equal(groupA.uin_at_1bar_m_s, "43.95");
  assert.equal(tableA11.pdf_page, 4);
  assert.equal(figure11Data.pdf_page, 11);
});

test("A04 and all three added original PDFs are present in the repository corpus", () => {
  const expectedFiles = [
    "corpus/data/pdf/A04_Kozhukhova_2021_hydrogen_combustion_review.pdf",
    "corpus/data/pdf/A09_Arumugam_2025_Catalytic_and_gas_phase_combustion.pdf",
    "corpus/data/pdf/A10_Numerical_investigation_on_the_exhaust_gas_combustion.pdf",
    "corpus/data/pdf/A11_Impact_of_Catalyst_Quantity_on_Premixed_Ultralean_Hydrogen.pdf",
  ];
  for (const file of expectedFiles) {
    assert.equal(fs.existsSync(file), true, `Missing corpus PDF: ${file}`);
  }
});

test("Dev v3 gold pages stay within the three added PDFs and table refs have structured evidence", () => {
  const dataset = JSON.parse(fs.readFileSync("evaluation_dataset_v3.json", "utf-8"));
  const pageCounts: Record<string, number> = { A09: 11, A10: 11, A11: 13 };
  for (const item of dataset.cases as Array<EvalCaseV2>) {
    for (const page of item.gold_pages) {
      assert.ok(page.source_id in pageCounts, `Unexpected Dev v3 source ${page.source_id}`);
      assert.ok(page.page_pdf >= 1 && page.page_pdf <= pageCounts[page.source_id], `Invalid page reference in ${item.id}`);
    }
    for (const table of item.gold_tables) {
      assert.ok(table.page_pdf >= 1 && table.page_pdf <= pageCounts[table.source_id]);
      const expectedFile = `reports/${table.table_id.toLowerCase().replace(" ", "")}_${table.source_id}_structured.json`;
      assert.equal(fs.existsSync(expectedFile), true, `Missing structured evidence: ${expectedFile}`);
    }
  }
});

test("A11 graph transcriptions are searchable and explicitly provisional", () => {
  const figure11 = JSON.parse(fs.readFileSync("reports/figure11_A11_structured.json", "utf-8"));
  const figure12 = JSON.parse(fs.readFileSync("reports/figure12_A11_structured.json", "utf-8"));
  assert.equal(figure11.validation.passed, false);
  assert.equal(figure12.validation.passed, false);
  assert.equal(figure11.values_are_approximate, true);
  assert.equal(figure12.values_are_approximate, true);

  const store = new EvidenceStore();
  const block11 = store.figureBlocks.find((block) => block.source_id === "A11" && block.page_pdf === 11 && block.figure_id?.includes("11"));
  const block12 = store.figureBlocks.find((block) => block.source_id === "A11" && block.page_pdf === 11 && block.figure_id?.includes("12"));
  assert.ok(block11);
  assert.ok(block12);
  assert.equal(block11.quality_status, "provisional_digitized");
  assert.equal(block12.quality_status, "provisional_digitized");
  assert.match(block11.text, /5 LPM: 76 %/);
  assert.match(block12.text, /5 LPM: 82 %/);
});

test("Explicit author metadata keeps named-paper evidence in the answer context", async () => {
  const store = new EvidenceStore();
  await store.ingestBaseCorpusPdfs();
  const pipeline = new RagPipeline(store, new HybridRetriever(store));
  const query = "В каких четырёх значениях давления исследовалось каталитическое сжигание SOFC off-gas в работе Arumugam et al. (2025)?";
  const source = store.sources.find((item) => item.source_id === "A09");
  assert.ok(source);
  assert.match(source.authors, /Arumugam/i);
  const sourceIntent = (pipeline as unknown as { resolveSourceIntent: (value: string) => Set<string> }).resolveSourceIntent(query);
  assert.deepEqual(Array.from(sourceIntent), ["A09"]);
  const result = await pipeline.buildFocusedContext(query, { topBlocks: 4, topTables: 2, minRelevanceScore: 0.18 });
  assert.ok(result.selectedBlocks.some((block) => block.source_id === "A09"));
  assert.ok(result.selectedBlocks.some((block) => block.source_id === "A09" && block.table_id === "Table 1"));
  const proseResult = await pipeline.buildFocusedContext(
    "Какие два состояния платины различаются по XPS в статье Arumugam et al.?",
    { topBlocks: 4, topTables: 2, minRelevanceScore: 0.18 },
  );
  assert.ok(!proseResult.selectedBlocks.some((block) => block.block_type === "table"));
});

test("Unsupported catalyst formula is rejected instead of borrowing another catalyst's values", async () => {
  process.env.SKIP_GEMINI_MULTIMODAL = "1";
  const store = new EvidenceStore();
  await store.ingestBaseCorpusPdfs();
  const pipeline = new RagPipeline(store, new HybridRetriever(store));
  const result = await pipeline.answerQuestion(
    "Какая энергия активации Co3O4/SiC при загрузке 2.5 g указана в исследовании Mondal et al.?",
    { topBlocks: 5, topTables: 3 },
  );
  assert.equal(result.generation_method, "abstention_unsupported_entity");
  assert.match(result.answer || "", /Co3O4\/SiC/i);
});
