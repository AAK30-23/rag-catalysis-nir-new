import assert from "node:assert/strict";
import test from "node:test";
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
