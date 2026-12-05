import fs from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { evaluateAnswerCase } from "../server/answerEvaluator";
import { getOcrPageStatus } from "../server/evidenceStore";
import {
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
  const matching = evaluateAnswerCase(testCase,
    "| Catalyst | H2 Light-Off TX=50% | NH3 Light-Off TX=50% |\\n|---|---:|---:|\\n| Pt/Al2O3 | <100 °C | 125 °C |\\n\\nИсточник: [A02, PDF p. 9, Table 3]", {
      elapsed_seconds: 1,
      generation_method: "cloud_llm",
      verification_status: "pass",
    });
  const swapped = evaluateAnswerCase(testCase,
    "| Catalyst | H2 Light-Off TX=50% | NH3 Light-Off TX=50% |\\n|---|---:|---:|\\n| Pt/Al2O3 | 125 °C | <100 °C |\\n\\nИсточник: [A02, PDF p. 9, Table 3]", {
      elapsed_seconds: 1,
      generation_method: "cloud_llm",
      verification_status: "pass",
    });

  assert.equal(matching.table_assertion_accuracy, 1);
  assert.equal(swapped.table_assertion_accuracy, 0);
});
