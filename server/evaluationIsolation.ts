export interface EvaluationGoldPage { source_id: string; page_pdf: number; }
export interface EvaluationGoldTable extends EvaluationGoldPage { table_id: string; }
export interface EvaluationTableCell { column_header: string; value: string; }
export interface EvaluationTableAssertion extends EvaluationGoldTable {
  row_label?: string;
  expected_cells?: EvaluationTableCell[];
}
export interface EvaluationCase {
  id: string;
  split?: string;
  question?: string;
  expected_behavior?: string;
  key_facts?: string[];
  gold_pages?: EvaluationGoldPage[];
  gold_tables?: EvaluationGoldTable[];
  table_assertions?: EvaluationTableAssertion[];
}
export interface EvaluationDataset { dataset_version?: string; cases: EvaluationCase[]; }
export interface EvaluationIsolationAudit {
  candidate_version: string;
  prior_dataset_versions: string[];
  candidate_case_count: number;
  candidate_answerable_case_count: number;
  exact_question_overlaps: Array<{ candidate_case_id: string; prior_case_ids: string[] }>;
  exact_key_fact_overlaps: Array<{ candidate_case_id: string; fact: string; prior_case_ids: string[] }>;
  page_overlaps: Array<{ candidate_case_id: string; page: string; prior_case_ids: string[] }>;
  table_overlaps: Array<{ candidate_case_id: string; table: string; prior_case_ids: string[] }>;
  row_assertion_overlaps: Array<{ candidate_case_id: string; prior_case_id: string; table: string; row_label: string }>;
  exact_cell_assertion_overlaps: Array<{
    candidate_case_id: string; prior_case_id: string; table: string;
    row_label: string; column_header: string; value: string;
  }>;
  summary: {
    cases_with_page_overlap: number;
    cases_with_table_overlap: number;
    cases_with_row_assertion_overlap: number;
    cases_with_exact_cell_overlap: number;
  };
}
function normalize(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase("en-US").replace(/\s+/g, " ").trim();
}
function pageKey(page: EvaluationGoldPage): string {
  return `${page.source_id}:p${page.page_pdf}`;
}
function tableKey(table: EvaluationGoldTable): string {
  return `${pageKey(table)}:${table.table_id}`;
}
function addToIndex(index: Map<string, Set<string>>, key: string, caseId: string): void {
  const ids = index.get(key) ?? new Set<string>();
  ids.add(caseId);
  index.set(key, ids);
}
/** Reports exact text and structural evidence reuse across evaluation datasets. */
export function auditEvaluationIsolation(
  priorDatasets: EvaluationDataset[],
  candidateDataset: EvaluationDataset,
): EvaluationIsolationAudit {
  const priorCases = priorDatasets.flatMap((dataset) => dataset.cases);
  const candidateCases = candidateDataset.cases;
  const answerable = candidateCases.filter((item) => item.expected_behavior === "answer");
  const questionIndex = new Map<string, Set<string>>();
  const factIndex = new Map<string, Set<string>>();
  const pageIndex = new Map<string, Set<string>>();
  const tableIndex = new Map<string, Set<string>>();
  const priorAssertions: Array<{ caseId: string; assertion: EvaluationTableAssertion }> = [];
  for (const item of priorCases) {
    if (item.question) addToIndex(questionIndex, normalize(item.question), item.id);
    for (const fact of item.key_facts ?? []) addToIndex(factIndex, normalize(fact), item.id);
    for (const page of item.gold_pages ?? []) addToIndex(pageIndex, pageKey(page), item.id);
    for (const table of item.gold_tables ?? []) addToIndex(tableIndex, tableKey(table), item.id);
    for (const assertion of item.table_assertions ?? []) priorAssertions.push({ caseId: item.id, assertion });
  }
  const exact_question_overlaps: EvaluationIsolationAudit["exact_question_overlaps"] = [];
  const exact_key_fact_overlaps: EvaluationIsolationAudit["exact_key_fact_overlaps"] = [];
  const page_overlaps: EvaluationIsolationAudit["page_overlaps"] = [];
  const table_overlaps: EvaluationIsolationAudit["table_overlaps"] = [];
  const row_assertion_overlaps: EvaluationIsolationAudit["row_assertion_overlaps"] = [];
  const exact_cell_assertion_overlaps: EvaluationIsolationAudit["exact_cell_assertion_overlaps"] = [];
  for (const item of candidateCases) {
    const questionMatches = item.question ? questionIndex.get(normalize(item.question)) : undefined;
    if (questionMatches?.size) exact_question_overlaps.push({
      candidate_case_id: item.id, prior_case_ids: [...questionMatches].sort(),
    });
    for (const fact of item.key_facts ?? []) {
      const matches = factIndex.get(normalize(fact));
      if (matches?.size) exact_key_fact_overlaps.push({
        candidate_case_id: item.id, fact, prior_case_ids: [...matches].sort(),
      });
    }
    for (const page of item.gold_pages ?? []) {
      const key = pageKey(page);
      const matches = pageIndex.get(key);
      if (matches?.size) page_overlaps.push({
        candidate_case_id: item.id, page: key, prior_case_ids: [...matches].sort(),
      });
    }
    for (const table of item.gold_tables ?? []) {
      const key = tableKey(table);
      const matches = tableIndex.get(key);
      if (matches?.size) table_overlaps.push({
        candidate_case_id: item.id, table: key, prior_case_ids: [...matches].sort(),
      });
    }
    for (const assertion of item.table_assertions ?? []) {
      const sameTable = priorAssertions.filter(({ assertion: prior }) =>
        assertion.source_id === prior.source_id &&
        assertion.page_pdf === prior.page_pdf &&
        assertion.table_id === prior.table_id
      );
      for (const { caseId, assertion: prior } of sameTable) {
        const sameRow = Boolean(assertion.row_label && prior.row_label) &&
          normalize(assertion.row_label!) === normalize(prior.row_label!);
        if (!sameRow) continue;
        row_assertion_overlaps.push({
          candidate_case_id: item.id, prior_case_id: caseId,
          table: tableKey(assertion), row_label: assertion.row_label!,
        });
        for (const cell of assertion.expected_cells ?? []) {
          const exactMatch = (prior.expected_cells ?? []).some((priorCell) =>
            normalize(cell.column_header) === normalize(priorCell.column_header) &&
            normalize(cell.value) === normalize(priorCell.value)
          );
          if (exactMatch) exact_cell_assertion_overlaps.push({
            candidate_case_id: item.id, prior_case_id: caseId,
            table: tableKey(assertion), row_label: assertion.row_label!,
            column_header: cell.column_header, value: cell.value,
          });
        }
      }
    }
  }
  const distinctCases = (items: Array<{ candidate_case_id: string }>) =>
    new Set(items.map((item) => item.candidate_case_id)).size;
  return {
    candidate_version: candidateDataset.dataset_version ?? "unspecified",
    prior_dataset_versions: priorDatasets.map((dataset) => dataset.dataset_version ?? "unspecified"),
    candidate_case_count: candidateCases.length,
    candidate_answerable_case_count: answerable.length,
    exact_question_overlaps, exact_key_fact_overlaps, page_overlaps, table_overlaps,
    row_assertion_overlaps, exact_cell_assertion_overlaps,
    summary: {
      cases_with_page_overlap: distinctCases(page_overlaps),
      cases_with_table_overlap: distinctCases(table_overlaps),
      cases_with_row_assertion_overlap: distinctCases(row_assertion_overlaps),
      cases_with_exact_cell_overlap: distinctCases(exact_cell_assertion_overlaps),
    },
  };
}
