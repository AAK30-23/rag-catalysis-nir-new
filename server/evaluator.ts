import fs from "node:fs";
import path from "node:path";
import type { EvidenceStore } from "./evidenceStore";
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
      clean_hybrid_v2: number | null;
    };
    top_clean_pages: GoldPageRef[];
    gold_table_rank: number | null;
  }>;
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

export async function runLiveRetrievalBenchmark(
  _store: EvidenceStore,
  retriever: HybridRetriever,
  splitFilter: "all" | "dev" | "blind_test" | "diagnostic_controls" = "all",
  datasetFile = "evaluation_dataset_v2.json"
): Promise<LiveBenchmarkReport> {
  if (!["evaluation_dataset_v2.json", "evaluation_dataset_v3.json"].includes(datasetFile)) {
    throw new Error("Unsupported benchmark dataset file.");
  }
  const datasetPath = path.join(process.cwd(), datasetFile);
  const raw = fs.readFileSync(datasetPath, "utf-8");
  const dataset = JSON.parse(raw) as DatasetV2File;

  const cases = selectBenchmarkCases(dataset.cases, splitFilter);
  const answerable = cases.filter((c) => c.expected_behavior === "answer" && c.gold_pages.length > 0);
  const abstentionCases = cases.filter((c) => c.expected_behavior === "abstain");
  const bm25RawLists: Array<{ gold: GoldPageRef[]; hits: GoldPageRef[] }> = [];
  const legacyLists: Array<{ gold: GoldPageRef[]; hits: GoldPageRef[] }> = [];
  const cleanLists: Array<{ gold: GoldPageRef[]; hits: GoldPageRef[] }> = [];
  const perCase: LiveBenchmarkReport["per_case"] = [];

  let semanticBackendUsed = "local_subword_tfidf";
  let tableCases = 0;
  let tableHit1 = 0;
  let tableHit3 = 0;
  let tableMrr = 0;

  for (const tc of answerable) {
    const rawHits = retriever.rankLegacyBm25Raw(tc.question, 15).map((h) => ({
      source_id: h.source_id,
      page_pdf: h.page_pdf,
    }));
    const legacyHits = retriever.rankLegacyOverfittedBm25(tc.question, 15).map((h) => ({
      source_id: h.source_id,
      page_pdf: h.page_pdf,
    }));
    const cleanOut = await retriever.searchHybridBlocks(tc.question, {
      topK: 20,
      useLlmRerank: false, // Deterministic reproducible retrieval benchmark without external LLM non-determinism
      useGeminiEmbeddings: true,
    });
    semanticBackendUsed = cleanOut.semantic_backend;

    const cleanPages: GoldPageRef[] = [];
    const seenPages = new Set<string>();
    for (const h of cleanOut.hits) {
      const k = `${h.block.source_id}:${h.block.page_pdf}`;
      if (!seenPages.has(k)) {
        seenPages.add(k);
        cleanPages.push({ source_id: h.block.source_id, page_pdf: h.block.page_pdf });
      }
    }

    bm25RawLists.push({ gold: tc.gold_pages, hits: rawHits });
    legacyLists.push({ gold: tc.gold_pages, hits: legacyHits });
    cleanLists.push({ gold: tc.gold_pages, hits: cleanPages });

    const firstRank = (hits: GoldPageRef[]): number | null => {
      for (let i = 0; i < hits.length; i++) {
        if (pageMatch(hits[i], tc.gold_pages)) return i + 1;
      }
      return null;
    };

    let goldTableRank: number | null = null;
    if (tc.gold_tables.length > 0) {
      tableCases++;
      for (let i = 0; i < cleanOut.table_hits.length; i++) {
        const th = cleanOut.table_hits[i].block;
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
        bm25_raw: firstRank(rawHits),
        legacy_overfitted_bm25: firstRank(legacyHits),
        clean_hybrid_v2: firstRank(cleanPages),
      },
      top_clean_pages: cleanPages.slice(0, 5),
      gold_table_rank: goldTableRank,
    });
  }

  return {
    run_at: new Date().toISOString(),
    split_filter: splitFilter,
    semantic_backend: semanticBackendUsed,
    cases_total: cases.length,
    answerable_cases: answerable.length,
    summary_by_method: [
      computePageMetrics("bm25_raw (legacy)", bm25RawLists),
      computePageMetrics("bm25_overfitted_39rules (legacy)", legacyLists),
      computePageMetrics("clean_hybrid_v2 (general)", cleanLists),
    ],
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
