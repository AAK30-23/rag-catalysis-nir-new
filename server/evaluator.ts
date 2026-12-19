import fs from "node:fs";
import path from "node:path";
import type { EvidenceStore, SourceMeta } from "./evidenceStore";
import { HybridRetriever } from "./retrieval";

export interface GoldPageRef {
  source_id: string;
  page_pdf: number;
}

export interface GoldTableRef {
  source_id: string;
  page_pdf: number;
  table_id: string;
}

export interface EvalCaseV2 {
  id: string;
  split: "dev" | "blind_test" | "diagnostic_controls";
  difficulty: number;
  question: string;
  gold_pages: GoldPageRef[];
  gold_tables: GoldTableRef[];
  expected_behavior: "answer" | "abstain";
  key_facts: string[];
  audit_note?: string;
  application_stratum?: string;
}

export interface DatasetV2File {
  dataset_name: string;
  dataset_version: string;
  status: string;
  cases: EvalCaseV2[];
}

export interface MethodEvalMetrics {
  method: string;
  cases_evaluated: number;
  success_at_1: number;
  success_at_3: number;
  success_at_5: number;
  success_at_10: number;
  mrr_at_5: number;
  ndcg_at_5: number;
}

export interface LiveBenchmarkReport {
  run_at: string;
  split_filter: string;
  semantic_backend: string;
  semantic_only_backend: string;
  cases_total: number;
  answerable_cases: number;
  summary_by_method: MethodEvalMetrics[];
  table_retrieval_summary: {
    cases_with_gold_tables: number;
    hit_at_1: number;
    hit_at_3: number;
    mrr: number;
  };
  abstention_controls: {
    cases_total: number;
    case_ids: string[];
    note: string;
  };
  per_case: Array<{
    id: string;
    split: string;
    question: string;
    expected_behavior: string;
    gold_pages: GoldPageRef[];
    ranks: {
      bm25_raw: number | null;
      legacy_overfitted_bm25: number | null;
      bm25_only: number | null;
      semantic_only: number | null;
      hybrid_rrf: number | null;
      hybrid_reranked: number | null;
      clean_hybrid_v2: number | null;
    };
    top_clean_pages: GoldPageRef[];
    gold_table_rank: number | null;
  }>;
}

export function resolveSourceIntent(query: string, sources: SourceMeta[]): string[] {
  const tokenize = (value: string) =>
    new Set((value.toLowerCase().match(/[a-zа-яё0-9]+/gi) || []).filter((token) => token.length >= 4));
  const queryTokens = tokenize(query);
  const explicitIds = new Set((query.match(/\bA\d{2}\b/gi) || []).map((value) => value.toUpperCase()));
  const queryYears = (query.match(/\b(?:19|20)\d{2}\b/g) || []).map(Number);
  const stopWords = new Set(["with", "from", "into", "over", "under", "using", "study", "paper", "article", "research", "combustion", "catalytic", "hydrogen", "sofc"]);
  const matched = new Set<string>();
  for (const source of sources) {
    if (explicitIds.has(source.source_id.toUpperCase())) {
      matched.add(source.source_id);
      continue;
    }
    // A year in the query is a hard bibliographic constraint. This disambiguates
    // repeated authors (e.g. Arumugam 2025 A09 vs Arumugam 2023 A12).
    if (queryYears.length > 0 && !queryYears.includes(Number(source.year))) continue;
    const authorTokens = tokenize(source.authors || "");
    const titleTokens = tokenize(source.title || "");
    const authorMatch = Array.from(authorTokens).some((token) => queryTokens.has(token));
    const titleOverlap = Array.from(titleTokens).filter((token) => !stopWords.has(token)).filter((token) => queryTokens.has(token)).length;
    if (authorMatch || titleOverlap >= 3) matched.add(source.source_id);
  }
  return Array.from(matched);
}

function pageMatch(hit: GoldPageRef, golds: GoldPageRef[]): boolean {
  return golds.some(
    (g) => g.source_id.toUpperCase() === hit.source_id.toUpperCase() && Number(g.page_pdf) === Number(hit.page_pdf)
  );
}

export function computePageMetrics(
  method: string,
  rankedLists: Array<{ gold: GoldPageRef[]; hits: GoldPageRef[] }>
): MethodEvalMetrics {
  const n = rankedLists.length || 1;
  let s1 = 0;
  let s3 = 0;
  let s5 = 0;
  let s10 = 0;
  let mrr5 = 0;
  let ndcg5 = 0;

  for (const item of rankedLists) {
    // Deduplicate retrieved pages while preserving rank order
    const dedupHits: GoldPageRef[] = [];
    const seen = new Set<string>();
    for (const h of item.hits) {
      const k = `${h.source_id.toUpperCase()}:${h.page_pdf}`;
      if (!seen.has(k)) {
        seen.add(k);
        dedupHits.push(h);
      }
    }

    let firstRank: number | null = null;
    for (let i = 0; i < dedupHits.length; i++) {
      if (pageMatch(dedupHits[i], item.gold)) {
        firstRank = i + 1;
        break;
      }
    }

    if (firstRank !== null) {
      if (firstRank <= 1) s1++;
      if (firstRank <= 3) s3++;
      if (firstRank <= 5) {
        s5++;
        mrr5 += 1 / firstRank;
      }
      if (firstRank <= 10) s10++;
    }

    // nDCG@5
    let dcg = 0;
    const hitSeenForDcg = new Set<string>();
    for (let i = 0; i < Math.min(5, dedupHits.length); i++) {
      const k = `${dedupHits[i].source_id.toUpperCase()}:${dedupHits[i].page_pdf}`;
      if (pageMatch(dedupHits[i], item.gold) && !hitSeenForDcg.has(k)) {
        hitSeenForDcg.add(k);
        dcg += 1 / Math.log2(i + 2);
      }
    }
    const uniqueGold = new Set(
      item.gold.map((g) => `${g.source_id.toUpperCase()}:${g.page_pdf}`)
    );
    let idcg = 0;
    for (let i = 0; i < Math.min(5, uniqueGold.size); i++) {
      idcg += 1 / Math.log2(i + 2);
    }
    ndcg5 += idcg > 0 ? dcg / idcg : 0;
  }

  return {
    method,
    cases_evaluated: rankedLists.length,
    success_at_1: Number((s1 / n).toFixed(4)),
    success_at_3: Number((s3 / n).toFixed(4)),
    success_at_5: Number((s5 / n).toFixed(4)),
    success_at_10: Number((s10 / n).toFixed(4)),
    mrr_at_5: Number((mrr5 / n).toFixed(4)),
    ndcg_at_5: Number((ndcg5 / n).toFixed(4)),
  };
}

export function selectBenchmarkCases(
  cases: EvalCaseV2[],
  splitFilter: "all" | "dev" | "blind_test" | "diagnostic_controls"
): EvalCaseV2[] {
  return cases.filter((testCase) => splitFilter === "all" || testCase.split === splitFilter);
}

export interface BlindDatasetIsolationReport {
  passed: boolean;
  checked_blind_cases: number;
  checked_reference_datasets: string[];
  overlapping_pages: string[];
  duplicate_questions: string[];
  duplicate_key_facts: string[];
}

export function auditBlindDatasetIsolation(
  blindCases: EvalCaseV2[],
  referenceDatasets: Array<{
    name: string;
    cases: Array<Pick<EvalCaseV2, "id" | "question" | "key_facts" | "gold_pages">>;
  }>,
): BlindDatasetIsolationReport {
  const normalize = (value: string): string =>
    value
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[₀₁₂₃₄₅₆₇₈₉]/g, (digit) => String("₀₁₂₃₄₅₆₇₈₉".indexOf(digit)))
      .replace(/−/g, "-")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();

  const overlappingPages: string[] = [];
  const duplicateQuestions: string[] = [];
  const duplicateKeyFacts: string[] = [];

  for (const reference of referenceDatasets) {
    const pageOwners = new Map<string, string[]>();
    const questionOwners = new Map<string, string>();
    const factOwners = new Map<string, string>();

    for (const item of reference.cases) {
      for (const page of item.gold_pages ?? []) {
        const pageKey = `${page.source_id.toUpperCase()}:${Number(page.page_pdf)}`;
        const owners = pageOwners.get(pageKey) ?? [];
        owners.push(item.id);
        pageOwners.set(pageKey, owners);
      }
      const questionKey = normalize(item.question);
      if (questionKey) questionOwners.set(questionKey, item.id);
      for (const fact of item.key_facts ?? []) {
        const factKey = normalize(fact);
        if (factKey) factOwners.set(factKey, item.id);
      }
    }

    for (const item of blindCases) {
      for (const page of item.gold_pages ?? []) {
        const pageKey = `${page.source_id.toUpperCase()}:${Number(page.page_pdf)}`;
        const owners = pageOwners.get(pageKey) ?? [];
        if (owners.length) overlappingPages.push(`${item.id} overlaps ${reference.name} (${owners.join(", ")}): ${pageKey}`);
      }
      const questionKey = normalize(item.question);
      const questionOwner = questionOwners.get(questionKey);
      if (questionOwner) duplicateQuestions.push(`${item.id} duplicates ${reference.name} case ${questionOwner}`);
      for (const fact of item.key_facts ?? []) {
        const factKey = normalize(fact);
        const factOwner = factOwners.get(factKey);
        if (factOwner) duplicateKeyFacts.push(`${item.id} duplicates fact in ${reference.name} case ${factOwner}: ${fact}`);
      }
    }
  }

  return {
    passed: overlappingPages.length === 0 && duplicateQuestions.length === 0 && duplicateKeyFacts.length === 0,
    checked_blind_cases: blindCases.length,
    checked_reference_datasets: referenceDatasets.map((dataset) => dataset.name),
    overlapping_pages: overlappingPages,
    duplicate_questions: duplicateQuestions,
    duplicate_key_facts: duplicateKeyFacts,
  };
}

export interface CitationCaseMetrics {
  citation_count: number;
  gold_citation_matches: number;
  gold_page_count: number;
  unique_cited_page_count: number;
  unique_gold_page_matches: number;
}

export interface AggregatedCitationMetrics {
  citation_precision: number | null;
  citation_page_precision: number | null;
  citation_recall: number | null;
}

export function aggregateCitationMetrics(cases: CitationCaseMetrics[]): AggregatedCitationMetrics {
  const citationCount = cases.reduce((total, item) => total + item.citation_count, 0);
  const goldCitationOccurrences = cases.reduce((total, item) => total + item.gold_citation_matches, 0);
  const goldPageCount = cases.reduce((total, item) => total + item.gold_page_count, 0);
  const uniqueCitedPageCount = cases.reduce((total, item) => total + item.unique_cited_page_count, 0);
  const uniqueGoldPageMatches = cases.reduce((total, item) => total + item.unique_gold_page_matches, 0);

  return {
    citation_precision: citationCount
      ? Number((goldCitationOccurrences / citationCount).toFixed(4))
      : null,
    citation_page_precision: uniqueCitedPageCount
      ? Number((uniqueGoldPageMatches / uniqueCitedPageCount).toFixed(4))
      : null,
    citation_recall: goldPageCount
      ? Number((uniqueGoldPageMatches / goldPageCount).toFixed(4))
      : null,
  };
}

export async function runLiveRetrievalBenchmark(
  _store: EvidenceStore,
  retriever: HybridRetriever,
  splitFilter: "all" | "dev" | "blind_test" | "diagnostic_controls" = "all",
  datasetFile = "evaluation_dataset_v2.json"
): Promise<LiveBenchmarkReport> {
  if (!["evaluation_dataset_v2.json", "evaluation_dataset_v3.json", "evaluation_dataset_blind_v3.json", "evaluation_dataset_blind_v3_2.json", "evaluation_dataset_blind_v3_3.json"].includes(datasetFile)) {
    throw new Error("Unsupported benchmark dataset file.");
  }
  const datasetPath = path.join(process.cwd(), datasetFile);
  const raw = fs.readFileSync(datasetPath, "utf-8");
  const dataset = JSON.parse(raw) as DatasetV2File;

  const cases = selectBenchmarkCases(dataset.cases, splitFilter);
  const answerable = cases.filter((c) => c.expected_behavior === "answer" && c.gold_pages.length > 0);
  const abstentionCases = cases.filter((c) => c.expected_behavior === "abstain");
  const methodLists = new Map<string, Array<{ gold: GoldPageRef[]; hits: GoldPageRef[] }>>([
    ["bm25_raw (legacy)", []],
    ["bm25_overfitted_39rules (legacy)", []],
    ["bm25_only (clean evidence blocks)", []],
    ["semantic_only (clean evidence blocks)", []],
    ["hybrid_rrf (without reranking)", []],
    ["hybrid_deterministic_rerank", []],
  ]);
  const perCase: LiveBenchmarkReport["per_case"] = [];

  let semanticBackendUsed = "disabled";
  let semanticOnlyBackendUsed = "not_used";
  let tableCases = 0;
  let tableHit1 = 0;
  let tableHit3 = 0;
  let tableMrr = 0;

  const toPages = (hits: Array<{ block: { source_id: string; page_pdf: number } }>): GoldPageRef[] => {
    const pages: GoldPageRef[] = [];
    const seen = new Set<string>();
    for (const hit of hits) {
      const key = `${hit.block.source_id.toUpperCase()}:${hit.block.page_pdf}`;
      if (!seen.has(key)) {
        seen.add(key);
        pages.push({ source_id: hit.block.source_id, page_pdf: hit.block.page_pdf });
      }
    }
    return pages;
  };

  const firstRank = (hits: GoldPageRef[], gold: GoldPageRef[]): number | null => {
    for (let i = 0; i < hits.length; i++) {
      if (pageMatch(hits[i], gold)) return i + 1;
    }
    return null;
  };

  for (const tc of answerable) {
    // Dev v3 and Blind v3 use the same author/title source-intent resolver as the live answer pipeline.
    // Audited v2 and the historical Blind Test v2 retain their original ranking protocol.
    const sourceIds = datasetFile === "evaluation_dataset_v3.json" || datasetFile === "evaluation_dataset_blind_v3.json" || datasetFile === "evaluation_dataset_blind_v3_2.json" ? resolveSourceIntent(tc.question, _store.sources) : [];
    const scopedOptions = sourceIds.length === 1 ? { sourceIds } : {};
    const rawHits = retriever.rankLegacyBm25Raw(tc.question, 15).map((h) => ({
      source_id: h.source_id,
      page_pdf: h.page_pdf,
    }));
    const legacyHits = retriever.rankLegacyOverfittedBm25(tc.question, 15).map((h) => ({
      source_id: h.source_id,
      page_pdf: h.page_pdf,
    }));

    // All clean-channel variants use the same EvidenceBlocks and the same query.
    // Only retrieval channels and the deterministic reranking stage are switched.
    const bm25Out = await retriever.searchHybridBlocks(tc.question, {
      topK: 20, useBm25Channel: true, useSemanticChannel: false,
      useDeterministicRerank: false, useLlmRerank: false, ...scopedOptions,
    });
    const semanticOut = await retriever.searchHybridBlocks(tc.question, {
      topK: 20, useBm25Channel: false, useSemanticChannel: true,
      useDeterministicRerank: false, useLlmRerank: false, ...scopedOptions,
    });
    const hybridRrfOut = await retriever.searchHybridBlocks(tc.question, {
      topK: 20, useBm25Channel: true, useSemanticChannel: true,
      useDeterministicRerank: false, useLlmRerank: false, ...scopedOptions,
    });
    const rerankedOut = await retriever.searchHybridBlocks(tc.question, {
      topK: 20, useBm25Channel: true, useSemanticChannel: true,
      useDeterministicRerank: true, useLlmRerank: false, ...scopedOptions,
    });
    semanticBackendUsed = hybridRrfOut.semantic_backend;
    semanticOnlyBackendUsed = semanticOut.semantic_backend;

    const bm25Pages = toPages(bm25Out.hits);
    const semanticPages = toPages(semanticOut.hits);
    const hybridRrfPages = toPages(hybridRrfOut.hits);
    const rerankedPages = toPages(rerankedOut.hits);

    methodLists.get("bm25_raw (legacy)")!.push({ gold: tc.gold_pages, hits: rawHits });
    methodLists.get("bm25_overfitted_39rules (legacy)")!.push({ gold: tc.gold_pages, hits: legacyHits });
    methodLists.get("bm25_only (clean evidence blocks)")!.push({ gold: tc.gold_pages, hits: bm25Pages });
    methodLists.get("semantic_only (clean evidence blocks)")!.push({ gold: tc.gold_pages, hits: semanticPages });
    methodLists.get("hybrid_rrf (without reranking)")!.push({ gold: tc.gold_pages, hits: hybridRrfPages });
    methodLists.get("hybrid_deterministic_rerank")!.push({ gold: tc.gold_pages, hits: rerankedPages });

    let goldTableRank: number | null = null;
    if (tc.gold_tables.length > 0) {
      tableCases++;
      // Table metrics describe the default production path (hybrid retrieval + deterministic reranking).
      for (let i = 0; i < rerankedOut.table_hits.length; i++) {
        const th = rerankedOut.table_hits[i].block;
        const matched = tc.gold_tables.some(
          (gt) =>
            gt.source_id.toUpperCase() === th.source_id.toUpperCase() &&
            gt.page_pdf === th.page_pdf &&
            gt.table_id.toLowerCase() === (th.table_id ?? "").toLowerCase()
        );
        if (matched) {
          goldTableRank = i + 1;
          break;
        }
      }
      if (goldTableRank === 1) tableHit1++;
      if (goldTableRank !== null && goldTableRank <= 3) tableHit3++;
      if (goldTableRank !== null) tableMrr += 1 / goldTableRank;
    }

    perCase.push({
      id: tc.id,
      split: tc.split,
      question: tc.question,
      expected_behavior: tc.expected_behavior,
      gold_pages: tc.gold_pages,
      ranks: {
        bm25_raw: firstRank(rawHits, tc.gold_pages),
        legacy_overfitted_bm25: firstRank(legacyHits, tc.gold_pages),
        bm25_only: firstRank(bm25Pages, tc.gold_pages),
        semantic_only: firstRank(semanticPages, tc.gold_pages),
        hybrid_rrf: firstRank(hybridRrfPages, tc.gold_pages),
        hybrid_reranked: firstRank(rerankedPages, tc.gold_pages),
        clean_hybrid_v2: firstRank(rerankedPages, tc.gold_pages),
      },
      top_clean_pages: rerankedPages.slice(0, 5),
      gold_table_rank: goldTableRank,
    });
  }

  return {
    run_at: new Date().toISOString(),
    split_filter: splitFilter,
    semantic_backend: semanticBackendUsed,
    semantic_only_backend: semanticOnlyBackendUsed,
    cases_total: cases.length,
    answerable_cases: answerable.length,
    summary_by_method: Array.from(methodLists.entries()).map(([name, lists]) => computePageMetrics(name, lists)),
    table_retrieval_summary: {
      cases_with_gold_tables: tableCases,
      hit_at_1: tableCases > 0 ? Number((tableHit1 / tableCases).toFixed(4)) : 0,
      hit_at_3: tableCases > 0 ? Number((tableHit3 / tableCases).toFixed(4)) : 0,
      mrr: tableCases > 0 ? Number((tableMrr / tableCases).toFixed(4)) : 0,
    },
    abstention_controls: {
      cases_total: abstentionCases.length,
      case_ids: abstentionCases.map((c) => c.id),
      note: "Контрольные кейсы перечислены, но retrieval benchmark не оценивает корректность отказа. Для этого нужен отдельный answer/abstention benchmark.",
    },
    per_case: perCase,
  };
}
