import fs from "node:fs";
import path from "node:path";
import { auditEvaluationIsolation, type EvaluationDataset } from "../server/evaluationIsolation";

type Dataset = EvaluationDataset & { corpus_sources?: string[]; status?: string };
const root = process.cwd();
const read = (file: string): Dataset => JSON.parse(fs.readFileSync(path.join(root, file), "utf8")) as Dataset;
const priorFiles = ["evaluation_dataset_v2.json", "evaluation_dataset_v3.json", "evaluation_dataset_blind_v3.json"];
const prior = priorFiles.map(read);
const candidate = read("evaluation_dataset_blind_v3_2.json");
const errors: string[] = [];
const cases = candidate.cases ?? [];
const answerable = cases.filter((c) => c.expected_behavior === "answer");
const controls = cases.filter((c) => c.expected_behavior === "abstain");
if (cases.length !== 40) errors.push(`Expected 40 cases, found ${cases.length}`);
if (answerable.length !== 30) errors.push(`Expected 30 answerable cases, found ${answerable.length}`);
if (controls.length !== 10) errors.push(`Expected 10 abstention controls, found ${controls.length}`);
const allowedSources = new Set(["A12", "A13", "A14", "A15", "A16"]);
const pageCounts: Record<string, number> = { A12: 13, A13: 8, A14: 18, A15: 15, A16: 4 };
for (const c of cases) if (!(c as any).application_stratum) errors.push(`${c.id}: missing application_stratum`);
for (const c of answerable) {
  if (!c.gold_pages?.length) errors.push(`${c.id}: answerable case has no gold page`);
  if (!Array.isArray((c as any).gold_evidence) || !(c as any).gold_evidence.length) errors.push(`${c.id}: missing gold_evidence span`);
  for (const p of c.gold_pages ?? []) {
    if (!allowedSources.has(p.source_id)) errors.push(`${c.id}: source ${p.source_id} is not in the holdout`);
    if (p.page_pdf < 1 || p.page_pdf > (pageCounts[p.source_id] ?? 0)) errors.push(`${c.id}: invalid PDF page ${p.source_id}:p${p.page_pdf}`);
  }
  if ((c.gold_tables?.length ?? 0) > 0 && !(c as any).table_assertions?.length) errors.push(`${c.id}: gold table lacks cell assertions`);
}
for (const c of controls) {
  if (c.gold_pages?.length || c.gold_tables?.length || c.key_facts?.length) errors.push(`${c.id}: abstention control must not contain gold evidence or key facts`);
}
const base = auditEvaluationIsolation(prior, candidate);
const normalize = (s: string) => s.normalize("NFKC").toLocaleLowerCase("ru-RU").replace(/[^a-zа-яё0-9]+/gi, " ").trim();
const tokens = (s: string) => new Set(normalize(s).split(/\s+/).filter((x) => x.length > 1));
const similarity = (a: string, b: string) => {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  let common = 0; for (const t of A) if (B.has(t)) common++;
  return common / (A.size + B.size - common);
};
const priorCases = prior.flatMap((d) => d.cases ?? []);
const nearDuplicates: Array<{ candidate_case_id: string; prior_case_id: string; jaccard: number }> = [];
for (const c of cases) for (const p of priorCases) {
  if (!c.question || !p.question || normalize(c.question) === normalize(p.question)) continue;
  const score = similarity(c.question, p.question);
  if (score >= 0.78) nearDuplicates.push({ candidate_case_id: c.id, prior_case_id: p.id, jaccard: Number(score.toFixed(3)) });
}
const intraDuplicates: Array<{ first: string; second: string; jaccard: number }> = [];
for (let i = 0; i < cases.length; i++) for (let j = i + 1; j < cases.length; j++) {
  const score = similarity(cases[i].question ?? "", cases[j].question ?? "");
  if (score >= 0.78) intraDuplicates.push({ first: cases[i].id, second: cases[j].id, jaccard: Number(score.toFixed(3)) });
}
const priorSources = new Set<string>();
for (const d of prior) {
  for (const s of d.corpus_sources ?? []) priorSources.add(s);
  for (const c of d.cases ?? []) for (const p of c.gold_pages ?? []) priorSources.add(p.source_id);
}
const candidateSources = new Set<string>(candidate.corpus_sources ?? []);
for (const c of answerable) for (const p of c.gold_pages ?? []) candidateSources.add(p.source_id);
const sourceOverlaps = [...candidateSources].filter((s) => priorSources.has(s)).sort();
const report = {
  created_at: new Date().toISOString(),
  candidate_file: "evaluation_dataset_blind_v3_2.json",
  candidate_version: candidate.dataset_version,
  status: "FROZEN DATASET — structural/text isolation audit; visual review evidence is recorded separately",
  prior_files: priorFiles,
  counts: { total: cases.length, answerable: answerable.length, abstention_controls: controls.length },
  stratum_counts: Object.fromEntries([...new Set(cases.map((c: any) => c.application_stratum ?? "unassigned"))].map((stratum) => [stratum, cases.filter((c: any) => c.application_stratum === stratum).length])),
  candidate_sources: [...candidateSources].sort(),
  prior_source_overlap: sourceOverlaps,
  near_duplicate_questions_threshold: 0.78,
  near_duplicate_questions: nearDuplicates,
  within_candidate_near_duplicates: intraDuplicates,
  exact_question_overlaps: base.exact_question_overlaps,
  exact_key_fact_overlaps: base.exact_key_fact_overlaps,
  page_overlaps: base.page_overlaps,
  table_overlaps: base.table_overlaps,
  row_assertion_overlaps: base.row_assertion_overlaps,
  exact_cell_assertion_overlaps: base.exact_cell_assertion_overlaps,
  structural_summary: base.summary,
  validation_errors: errors,
};
fs.mkdirSync(path.join(root, "reports"), { recursive: true });
fs.writeFileSync(path.join(root, "reports/blind_v3_2_isolation_audit.json"), JSON.stringify(report, null, 2) + "\n");
const md = [
  "# Blind v3.2 prospective isolation audit — frozen candidate", "",
  `- Cases: ${cases.length} (${answerable.length} answerable; ${controls.length} abstention controls).`,
  `- Candidate source IDs: ${[...candidateSources].sort().join(", ")}.`,
  `- Prior source-ID overlaps: ${sourceOverlaps.length}.`,
  `- Exact question overlaps: ${base.exact_question_overlaps.length}.`,
  `- Near-duplicate questions (Jaccard ≥ 0.78): ${nearDuplicates.length}.`,
  `- Within-candidate near duplicates: ${intraDuplicates.length}.`,
  `- Exact key-fact overlaps: ${base.exact_key_fact_overlaps.length}.`,
  `- Gold-page overlaps: ${base.page_overlaps.length}; gold-table overlaps: ${base.table_overlaps.length}; exact cell overlaps: ${base.exact_cell_assertion_overlaps.length}.`,
  `- Structural page-overlap cases: ${base.summary.cases_with_page_overlap}; table-overlap cases: ${base.summary.cases_with_table_overlap}.`,
  "", "## Status", "",
  "This structural/text audit is run against the frozen dataset. It does not independently prove absence of all semantic overlap; the AI-assisted visual second pass and its human-review limitation are recorded in the annotation log.", "",
  "## Validation errors", "", ...(errors.length ? errors.map((e) => `- ${e}`) : ["- None."]),
  "", "## Near-duplicate questions", "",
  ...(nearDuplicates.length ? nearDuplicates.map((x) => `- ${x.candidate_case_id} ↔ ${x.prior_case_id}: Jaccard ${x.jaccard}`) : ["- None at the 0.78 threshold."]),
  "", "## Source overlap", "",
  ...(sourceOverlaps.length ? sourceOverlaps : ["- None."]),
  ""
].join("\n");
fs.writeFileSync(path.join(root, "reports/blind_v3_2_isolation_audit.md"), md);
console.log(JSON.stringify({ counts: report.counts, sourceOverlaps, nearDuplicates, pageOverlaps: base.page_overlaps.length, tableOverlaps: base.table_overlaps.length, errors }, null, 2));
if (errors.length || sourceOverlaps.length || nearDuplicates.length || intraDuplicates.length || base.exact_question_overlaps.length || base.exact_key_fact_overlaps.length || base.page_overlaps.length || base.table_overlaps.length || base.row_assertion_overlaps.length || base.exact_cell_assertion_overlaps.length) process.exitCode = 1;
