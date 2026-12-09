import fs from "node:fs";
import path from "node:path";
import { auditEvaluationIsolation, type EvaluationDataset } from "../server/evaluationIsolation";

const root = process.cwd();
const readDataset = (fileName: string): EvaluationDataset =>
  JSON.parse(fs.readFileSync(path.join(root, fileName), "utf8")) as EvaluationDataset;
const prior = [readDataset("evaluation_dataset_v2.json"), readDataset("evaluation_dataset_v3.json")];
const candidate = readDataset("evaluation_dataset_blind_v3.json");
const audit = auditEvaluationIsolation(prior, candidate);
fs.mkdirSync(path.join(root, "reports"), { recursive: true });
fs.writeFileSync(path.join(root, "reports/evaluation_isolation_audit.json"), JSON.stringify(audit, null, 2) + "\n");
const lines = [
  "# Evaluation dataset isolation audit", "",
  `- Candidate: \`${audit.candidate_version}\` (${audit.candidate_case_count} cases; ${audit.candidate_answerable_case_count} answerable).`,
  `- Exact question overlaps: ${audit.exact_question_overlaps.length}.`,
  `- Exact key-fact string overlaps: ${audit.exact_key_fact_overlaps.length}.`,
  `- Answerable cases with a reused gold page: ${audit.summary.cases_with_page_overlap}/${audit.candidate_answerable_case_count}.`,
  `- Answerable cases with a reused gold table: ${audit.summary.cases_with_table_overlap}/${audit.candidate_answerable_case_count}.`,
  `- Cases reusing an asserted table row: ${audit.summary.cases_with_row_assertion_overlap}.`,
  `- Cases reusing exact row/column/value cells: ${audit.summary.cases_with_exact_cell_overlap}.`,
  "", "## Page overlaps", "", "| Candidate | Reused page | Prior cases |", "|---|---|---|",
  ...audit.page_overlaps.map((item) => `| ${item.candidate_case_id} | ${item.page} | ${item.prior_case_ids.join(", ")} |`),
  "", "## Table overlaps", "", "| Candidate | Reused table | Prior cases |", "|---|---|---|",
  ...audit.table_overlaps.map((item) => `| ${item.candidate_case_id} | ${item.table} | ${item.prior_case_ids.join(", ")} |`),
  "", "## Exact cell overlaps", "", "| Candidate | Prior case | Table / row | Exact cell |", "|---|---|---|---|",
  ...audit.exact_cell_assertion_overlaps.map((item) => `| ${item.candidate_case_id} | ${item.prior_case_id} | ${item.table} / ${item.row_label} | ${item.column_header} = ${item.value} |`),
  "", "## Interpretation", "",
  "This historical v3.1 candidate has no exact duplicate question or exact key-fact strings, but it is **not an independent holdout**: several answerable cases reuse gold pages and tables from earlier evaluation sets. Treat it as a regression/diagnostic set, not as evidence of independent generalization. A future independent test must be prospectively assembled from new, previously unused source documents and frozen before evaluation.", ""
];
fs.writeFileSync(path.join(root, "reports/evaluation_isolation_audit.md"), lines.join("\n"));
console.log(JSON.stringify(audit.summary, null, 2));
