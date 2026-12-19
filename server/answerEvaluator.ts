import fs from "node:fs";
import path from "node:path";
import type { RagPipeline } from "./ragPipeline";

export interface AnswerEvalCase {
  id: string;
  split: "dev" | "blind_test" | "diagnostic_controls";
  difficulty: number;
  question: string;
  gold_pages: Array<{ source_id: string; page_pdf: number }>;
  gold_tables: Array<{ source_id: string; page_pdf: number; table_id: string }>;
  expected_behavior: "answer" | "abstain";
  key_facts: string[];
  application_stratum?: string;
  // Optional audited row-level assertions. Each assertion must describe cells
  // that belong to the same source table row; do not infer these from key_facts.
  table_assertions?: Array<{
    source_id: string;
    page_pdf: number;
    table_id: string;
    required_cells?: string[];
    row_label?: string;
    expected_cells?: Array<{ column_header: string; value: string }>;
  }>;
}

export interface FactCheck {
  fact: string;
  matched: boolean;
  numeric: boolean;
  unit: string | null;
}

export interface AnswerCaseResult {
  id: string;
  split: string;
  expected_behavior: string;
  actual_behavior: "answer" | "abstain";
  correct_abstention: boolean | null;
  key_fact_coverage: number | null;
  numeric_fact_accuracy: number | null;
  unit_preservation: number | null;
  citation_precision: number;
  citation_recall: number;
  gold_table_cited: boolean | null;
  table_response_present: boolean | null;
  table_assertion_accuracy: number | null;
  elapsed_seconds: number;
  generation_method: string;
  verification_status: string | null;
  fact_checks: FactCheck[];
  answer_excerpt: string;
}

export interface AnswerBenchmarkReport {
  run_at: string;
  split_filter: string;
  dataset_version: string;
  cases_total: number;
  answerable_cases: number;
  abstention_cases: number;
  summary: {
    answer_case_count: number;
    mean_key_fact_coverage: number | null;
    mean_numeric_fact_accuracy: number | null;
    mean_unit_preservation: number | null;
    mean_citation_precision: number | null;
    mean_citation_recall: number | null;
    gold_table_citation_rate: number | null;
    table_response_rate: number | null;
    table_assertion_accuracy: number | null;
    abstention_case_count: number;
    correct_abstention_rate: number | null;
    false_answer_rate: number | null;
    answerable_refusal_rate: number | null;
    mean_elapsed_seconds: number;
  };
  limitations: string[];
  per_case: AnswerCaseResult[];
}

const CITATION_RE = /\[([AU]\d+),\s*PDF\s*p\.\s*(\d+)(?:,\s*(Table\s*\d+|AutoTable\s*\d+|Fig\.?\s*\d+[a-z]?))?\]/gi;
const ABSTENTION_RE = /недостаточно данных|недостаточно сведений|не найдено в (?:предоставленных )?фрагментах|отсутствует в корпусе|нет данных в корпусе|не могу достоверно ответить/i;
const UNIT_RE = /(?:%|ppm|ppb|°\s*C|°C|мас\.%|об\.%|мл\/мин|ml\/min|м²\/г|m2\/g|нм|nm|бар|bar|wt\.%|vol\.%)/i;

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/₀/g, "0").replace(/₁/g, "1").replace(/₂/g, "2").replace(/₃/g, "3").replace(/₄/g, "4")
    .replace(/⁵/g, "5").replace(/²/g, "2").replace(/⁻¹/g, "-1")
    .replace(/[φϕΦ]/g, "phi").replace(/γ/g, "gamma").replace(/α/g, "alpha")
    .replace(/[−–—]/g, "-")
    .replace(/,/g, ".")
    .replace(/\s+/g, " ")
    .replace(/[^a-zа-яё0-9.%+/<>=±-]+/gi, " ")
    .trim();
}

function isNumericFact(fact: string): boolean {
  return /^([<>≤≥±-]\s*)?\d+(?:[.,]\d+)?(?:\s*±\s*\d+(?:[.,]\d+)?)?\s*(%|ppm|ppb|°C|мас\.%|об\.%|мл\/мин|ml\/min|м²\/г|m2\/g|нм|nm|бар|bar|wt\.%|vol\.%)?$/i.test(fact.trim());
}

function containsFact(answer: string, fact: string): boolean {
  const normalizedAnswer = normalizeText(answer);
  const normalizedFact = normalizeText(fact);
  if (!normalizedFact) return false;
  if (isNumericFact(fact)) {
    // Preserve uncertainty expressions verbatim; for simple numbers allow
    // equivalent decimal formatting such as 4.9 vs 4.90 without matching 14.9.
    if (normalizedFact.includes("±")) return normalizedAnswer.includes(normalizedFact);
    const targetMatch = normalizedFact.match(/^([<>≤≥])?\s*(-?\d+(?:\.\d+)?)(.*)$/);
    if (!targetMatch) return normalizedAnswer.includes(normalizedFact);
    const targetComparator = targetMatch[1] ?? "";
    const targetValue = Number(targetMatch[2]);
    const targetUnit = targetMatch[3].trim();
    const numericPattern = /([<>≤≥])?\s*(-?\d+(?:\.\d+)?)(\s*(?:%|ppm|ppb|°?c|мас\.%|об\.%|мл\/мин|ml\/min|м²\/г|m2\/g|нм|nm|бар|bar|wt\.%|vol\.%))?/gi;
    for (const match of normalizedAnswer.matchAll(numericPattern)) {
      const comparator = match[1] ?? "";
      const value = Number(match[2]);
      const unit = (match[3] ?? "").trim();
      if (value !== targetValue || comparator !== targetComparator) continue;
      if (targetUnit && unit !== targetUnit) continue;
      return true;
    }
    return false;
  }
  return normalizedAnswer.includes(normalizedFact);
}

function round(value: number): number {
  return Number(value.toFixed(4));
}

function isAbstention(answer: string, generationMethod?: string): boolean {
  if (!answer.trim()) return false;
  const nonEmptyLines = answer.split(/\r?\n/).filter((line) => line.trim()).length;
  const hasCitations = new RegExp(CITATION_RE.source, "i").test(answer);
  const hasTable = /\|[^\n]*\|/.test(answer);
  const isExplicitAbstentionTemplate =
    /^В\s+(?:выбранных|предоставленных)\s+фрагментах\s+(?:не\s+найдено\s+подтверждение|корпуса\s+недостаточно\s+данных)/i.test(answer.trim());
  if (isExplicitAbstentionTemplate || generationMethod?.startsWith("abstention_")) {
    return nonEmptyLines <= 3 && !hasCitations && !hasTable;
  }
  const containsNumericClaim = /(?:^|[^\p{L}])\d+(?:[.,]\d+)?\s*(?:%|ppm|ppb|°C|мл\/мин|ml\/min|м²\/г|нм|nm|бар|bar)/iu.test(answer);
  return ABSTENTION_RE.test(answer) &&
    nonEmptyLines <= 3 &&
    !containsNumericClaim &&
    !hasCitations &&
    !hasTable;
}

export function parseMarkdownTables(answer: string): Array<{ headers: string[]; rows: string[][] }> {
  const lines = answer.split(/\r?\n/);
  const tables: Array<{ headers: string[]; rows: string[][] }> = [];
  const parseRow = (line: string) =>
    line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());

  for (let i = 0; i < lines.length - 1; i++) {
    if (!lines[i].includes("|")) continue;
    if (!/^\s*\|?[\s:-]+(?:\|[\s:-]+)+\|?\s*$/.test(lines[i + 1])) continue;
    const headers = parseRow(lines[i]);
    const rows: string[][] = [];
    let j = i + 2;
    while (j < lines.length && lines[j].includes("|")) {
      rows.push(parseRow(lines[j]));
      j++;
    }
    tables.push({ headers, rows });
    i = j - 1;
  }
  return tables;
}

function citationKey(source: string, page: number, table?: string | null): string {
  return `${source.toUpperCase()}:${page}:${(table ?? "").replace(/\s+/g, " ").toLowerCase()}`;
}

export function evaluateAnswerCase(
  testCase: AnswerEvalCase,
  answer: string,
  metadata: {
    elapsed_seconds: number;
    generation_method: string;
    verification_status: string | null;
  }
): AnswerCaseResult {
  const actualBehavior = isAbstention(answer, metadata.generation_method) ? "abstain" : "answer";
  const factChecks = testCase.key_facts.map((fact) => ({
    fact,
    matched: containsFact(answer, fact),
    numeric: /^([<>≤≥±-]\s*)?\d+(?:[.,]\d+)?(?:\s*±\s*\d+(?:[.,]\d+)?)?\s*(%|ppm|ppb|°C|мас\.%|об\.%|мл\/мин|ml\/min|м²\/г|m2\/g|нм|nm|бар|bar|wt\.%|vol\.%)?$/i.test(fact.trim()),
    unit: UNIT_RE.test(fact) ? (fact.match(UNIT_RE)?.[0] ?? null) : null,
  }));
  const answerFacts = factChecks.filter((item) => item.numeric);
  const numericWithUnits = answerFacts.filter((item) => item.unit);
  const citationMatches = Array.from(answer.matchAll(CITATION_RE));
  const uniqueGoldPages = Array.from(
    new Map(testCase.gold_pages.map((p) => [citationKey(p.source_id, p.page_pdf), p])).values()
  );
  const uniqueGoldTables = Array.from(
    new Map(testCase.gold_tables.map((t) => [citationKey(t.source_id, t.page_pdf, t.table_id), t])).values()
  );
  const allowedPageKeys = new Set(uniqueGoldPages.map((p) => citationKey(p.source_id, p.page_pdf)));
  const allowedTableKeys = new Set(uniqueGoldTables.map((t) => citationKey(t.source_id, t.page_pdf, t.table_id)));
  const validCitations = citationMatches.filter((m) => {
    const source = m[1];
    const page = Number(m[2]);
    const table = m[3] ?? null;
    return table
      ? allowedTableKeys.has(citationKey(source, page, table))
      : allowedPageKeys.has(citationKey(source, page));
  });
  const tableCitationKeys = new Set(
    citationMatches
      .filter((m) => m[3] && /^table/i.test(m[3]))
      .map((m) => citationKey(m[1], Number(m[2]), m[3]))
  );
  const expectedPageCount = uniqueGoldPages.length;
  const expectedTableCount = uniqueGoldTables.length;
  const matchedGoldPages = uniqueGoldPages.filter((gold) =>
    citationMatches.some((m) =>
      m[1].toUpperCase() === gold.source_id.toUpperCase() && Number(m[2]) === gold.page_pdf
    )
  ).length;
  const matchedGoldTables = uniqueGoldTables.filter((gold) =>
    tableCitationKeys.has(citationKey(gold.source_id, gold.page_pdf, gold.table_id))
  ).length;
  const expectedCitationCount = expectedPageCount + expectedTableCount;
  const citationRecall = expectedCitationCount
    ? Math.min(1, round((matchedGoldPages + matchedGoldTables) / expectedCitationCount))
    : 0;
  const goldTableCited = uniqueGoldTables.length
    ? uniqueGoldTables.every((t) => tableCitationKeys.has(citationKey(t.source_id, t.page_pdf, t.table_id)))
    : null;
  const tableResponsePresent = testCase.gold_tables.length
    ? /^\s*\|?[^|\n]+(?:\|[^|\n]+)+\|?\s*\r?\n\s*\|?\s*:?-{3,}(?:\s*\|?\s*:?-{3,})+\|?\s*$/m.test(answer)
    : null;

  const tableAssertions = testCase.table_assertions ?? [];
  const markdownTables = parseMarkdownTables(answer);
  const tableAssertionMatches = tableAssertions.map((assertion) => {
    const ref = `[${assertion.source_id}, PDF p. ${assertion.page_pdf}, ${assertion.table_id}]`;
    const hasCitation = answer.toLowerCase().includes(ref.toLowerCase());
    const structuredMatch = assertion.row_label && assertion.expected_cells?.length
      ? markdownTables.some((table) => {
          const targetNorm = normalizeText(assertion.row_label!);
          const row =
            table.rows.find((cells) =>
              cells.slice(0, 2).some((cell) => normalizeText(cell ?? "") === targetNorm)
            ) ??
            table.rows.find((cells) =>
              cells.slice(0, 2).some((cell) => containsFact(cell ?? "", assertion.row_label!))
            );
          if (!row) return false;
          return assertion.expected_cells!.every((expected) => {
            const expectedHeader = normalizeText(expected.column_header);
            const exactHeaderIndex = table.headers.findIndex(
              (header) => normalizeText(header) === expectedHeader
            );
            const headerIndex = exactHeaderIndex >= 0
              ? exactHeaderIndex
              : table.headers.findIndex((header) =>
                  normalizeText(header).includes(expectedHeader)
                );
            return headerIndex >= 0 && containsFact(row[headerIndex] ?? "", expected.value);
          });
        })
      : false;
    const legacyRowMatch = assertion.required_cells?.length
      ? answer.split(/\r?\n/).some((line) => line.includes("|") &&
          assertion.required_cells!.every((cell) => containsFact(line, cell)))
      : false;
    return hasCitation && (structuredMatch || legacyRowMatch);
  });

  const expectedAbstain = testCase.expected_behavior === "abstain";
  const correctAbstention = expectedAbstain ? actualBehavior === "abstain" : null;
  const factCount = factChecks.length;
  const numericCount = answerFacts.length;
  const expectedUnitsCount = numericWithUnits.length;

  return {
    id: testCase.id,
    split: testCase.split,
    expected_behavior: testCase.expected_behavior,
    actual_behavior: actualBehavior,
    correct_abstention: correctAbstention,
    key_fact_coverage: expectedAbstain || factCount === 0 ? null : round(factChecks.filter((f) => f.matched).length / factCount),
    numeric_fact_accuracy: expectedAbstain || numericCount === 0 ? null : round(answerFacts.filter((f) => f.matched).length / numericCount),
    unit_preservation: expectedAbstain || expectedUnitsCount === 0 ? null : round(numericWithUnits.filter((f) => f.matched).length / expectedUnitsCount),
    citation_precision: citationMatches.length ? round(validCitations.length / citationMatches.length) : 0,
    citation_recall: citationRecall,
    gold_table_cited: goldTableCited,
    table_response_present: tableResponsePresent,
    table_assertion_accuracy: tableAssertions.length
      ? round(tableAssertionMatches.filter(Boolean).length / tableAssertions.length)
      : null,
    elapsed_seconds: metadata.elapsed_seconds,
    generation_method: metadata.generation_method,
    verification_status: metadata.verification_status,
    fact_checks: factChecks,
    answer_excerpt: answer.slice(0, 900),
  };
}

function mean(values: Array<number | null>): number | null {
  const valid = values.filter((v): v is number => v !== null && Number.isFinite(v));
  return valid.length ? round(valid.reduce((sum, value) => sum + value, 0) / valid.length) : null;
}

export async function runAnswerBenchmark(
  pipeline: RagPipeline,
  splitFilter: "all" | "dev" | "blind_test" | "diagnostic_controls" = "dev",
  options: {
    datasetFile?: "evaluation_dataset_v2.json" | "evaluation_dataset_v3.json" | "evaluation_dataset_blind_v3.json" | "evaluation_dataset_blind_v3_2.json" | "evaluation_dataset_blind_v3_3.json";
    mode?: import("./ragPipeline").PipelineMode;
    topBlocks?: number;
    topTables?: number;
    runSemanticJudge?: boolean;
  } = {}
): Promise<AnswerBenchmarkReport> {
  const datasetFile = options.datasetFile ?? "evaluation_dataset_v2.json";
  if (!["evaluation_dataset_v2.json", "evaluation_dataset_v3.json", "evaluation_dataset_blind_v3.json", "evaluation_dataset_blind_v3_2.json", "evaluation_dataset_blind_v3_3.json"].includes(datasetFile)) {
    throw new Error("Unsupported datasetFile for answer benchmark.");
  }
  const datasetPath = path.join(process.cwd(), datasetFile);
  const dataset = JSON.parse(fs.readFileSync(datasetPath, "utf-8")) as {
    dataset_version: string;
    cases: AnswerEvalCase[];
  };
  const cases = dataset.cases.filter((item) => splitFilter === "all" || item.split === splitFilter);
  const perCase: AnswerCaseResult[] = [];
  const defaultTopBlocks = datasetFile === "evaluation_dataset_v3.json" || (datasetFile === "evaluation_dataset_blind_v3_2.json" || datasetFile === "evaluation_dataset_blind_v3_3.json") ? 12 : 8;
  const defaultTopTables = datasetFile === "evaluation_dataset_v3.json" || (datasetFile === "evaluation_dataset_blind_v3_2.json" || datasetFile === "evaluation_dataset_blind_v3_3.json") ? 4 : 1;

  // Sequential execution limits API bursts and makes latency accounting clearer.
  for (const testCase of cases) {
    const result = await pipeline.answerQuestion(testCase.question, {
      topBlocks: options.topBlocks ?? defaultTopBlocks,
      topTables: options.topTables ?? defaultTopTables,
      mode: options.mode ?? "clean_hybrid_reranked",
      minRelevanceScore: 0.22,
      runSemanticJudge: options.runSemanticJudge ?? false,
    });
    perCase.push(evaluateAnswerCase(testCase, result.answer ?? "", {
      elapsed_seconds: result.elapsed_seconds,
      generation_method: result.generation_method,
      verification_status: result.verification?.overall_status ?? null,
    }));
  }

  const answerCases = perCase.filter((item) => item.expected_behavior === "answer");
  const abstainCases = perCase.filter((item) => item.expected_behavior === "abstain");
  const correctlyAbstained = abstainCases.filter((item) => item.correct_abstention === true).length;
  const falselyAnswered = abstainCases.filter((item) => item.actual_behavior === "answer").length;
  const answerableRefusals = answerCases.filter((item) => item.actual_behavior === "abstain").length;
  const withGoldTables = answerCases.filter((item) => item.gold_table_cited !== null);

  return {
    run_at: new Date().toISOString(),
    split_filter: splitFilter,
    dataset_version: dataset.dataset_version,
    cases_total: perCase.length,
    answerable_cases: answerCases.length,
    abstention_cases: abstainCases.length,
    summary: {
      answer_case_count: answerCases.length,
      mean_key_fact_coverage: mean(answerCases.map((item) => item.key_fact_coverage)),
      mean_numeric_fact_accuracy: mean(answerCases.map((item) => item.numeric_fact_accuracy)),
      mean_unit_preservation: mean(answerCases.map((item) => item.unit_preservation)),
      mean_citation_precision: mean(answerCases.map((item) => item.citation_precision)),
      mean_citation_recall: mean(answerCases.map((item) => item.citation_recall)),
      gold_table_citation_rate: withGoldTables.length ? mean(withGoldTables.map((item) => item.gold_table_cited ? 1 : 0)) : null,
      table_response_rate: withGoldTables.length ? mean(withGoldTables.map((item) => item.table_response_present ? 1 : 0)) : null,
      table_assertion_accuracy: mean(answerCases.map((item) => item.table_assertion_accuracy)),
      abstention_case_count: abstainCases.length,
      correct_abstention_rate: abstainCases.length ? round(correctlyAbstained / abstainCases.length) : null,
      false_answer_rate: abstainCases.length ? round(falselyAnswered / abstainCases.length) : null,
      answerable_refusal_rate: answerCases.length ? round(answerableRefusals / answerCases.length) : null,
      mean_elapsed_seconds: mean(perCase.map((item) => item.elapsed_seconds)) ?? 0,
    },
    limitations: [
      "Key facts and numeric tokens are matched deterministically against the existing key_facts strings; this is a transparent checklist, not a semantic correctness judge.",
      "Unit preservation is measured only for units explicitly present in key_facts.",
      "Basic table checks verify the expected table citation and whether a Markdown table was returned; they do not prove row/column/value association by themselves.",
      "Row/column assertions are present for Audited v2 cases T02, T03, T07, T09 and T10, and for Dev v3 cases D3-01, D3-02, D3-09, D3-11, D3-12, D3-14, D3-17, D3-18, D3-21, D3-22 and D3-24 (22 assertions across 11 Dev v3 cases). Structural consistency is tested; this does not replace source-page verification of every extracted cell.",
      "Citation precision/recall compares source, PDF page and table identifiers with the gold references; it does not prove that a citation semantically entails the adjacent sentence.",
      "Run blind_test only after freezing a candidate configuration; use dev for iterative tuning."
    ],
    per_case: perCase,
  };
}
