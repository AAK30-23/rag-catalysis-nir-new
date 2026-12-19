import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { EvidenceStore } from "../server/evidenceStore";
import { runLiveRetrievalBenchmark } from "../server/evaluator";
import { HybridRetriever } from "../server/retrieval";
import { isGeminiConfigured } from "../server/geminiClient";

async function main() {
  process.env.RAG_DISABLE_MULTIMODAL_INGESTION = "1";
  const datasetFile = "evaluation_dataset_blind_v3_3.json";
  const datasetBytes = fs.readFileSync(datasetFile);
  const actualDatasetSha256 = createHash("sha256").update(datasetBytes).digest("hex");
  const datasetStatus = String((JSON.parse(datasetBytes.toString("utf8")) as { status?: string }).status ?? "");
  if (datasetStatus !== "FROZEN_PENDING_FIRST_MEASUREMENT") {
    throw new Error("Blind v3.3 must be frozen before its first benchmark; dataset status is not the expected frozen state.");
  }
  const dataset = JSON.parse(datasetBytes.toString("utf8"));
  if (dataset.dataset_version !== "blind-v3.3" || !Array.isArray(dataset.cases)) {
    throw new Error("Blind v3.3 retrieval benchmark must load evaluation_dataset_blind_v3_3.json (blind-v3.3).");
  }
  const blindCount = dataset.cases.filter((item: { split: string }) => item.split === "blind_test").length;
  if (blindCount !== 40) {
    throw new Error(`Unexpected Blind Test v3.3 case count: expected 40, got ${blindCount}.`);
  }

  if (!isGeminiConfigured() || process.env.REQUIRE_GEMINI_EMBEDDINGS !== "1") {
    throw new Error("Frozen Blind v3.3 requires GEMINI_API_KEY and REQUIRE_GEMINI_EMBEDDINGS=1; do not substitute the local TF-IDF fallback.");
  }

  const store = new EvidenceStore();
  await store.ingestBaseCorpusPdfs();
  const retriever = new HybridRetriever(store);

  // The cache is not committed to the repository. Build it in this CI job
  // before enforcing the frozen benchmark's full-corpus dense-embedding gate.
  if (process.env.REQUIRE_GEMINI_EMBEDDINGS === "1") {
    let status = retriever.getEmbeddingStatus();
    let batches = 0;
    while (status.coverage_ratio < 1 && batches < 1000) {
      const before = status.cached_blocks;
      const progress = await retriever.ensureEmbeddingsForCorpus(120);
      status = retriever.getEmbeddingStatus();
      batches++;
      console.log(`[blind-v3.3] Gemini embeddings: ${status.cached_blocks}/${status.total_blocks} blocks (added ${progress.embedded_now}; batch ${batches}).`);
      if (status.cached_blocks <= before && status.coverage_ratio < 1) {
        throw new Error("Gemini Embedding 2 generation made no cache progress; refusing a local fallback.");
      }
    }
    if (status.coverage_ratio !== 1) {
      throw new Error(`Gemini Embedding 2 coverage incomplete after ${batches} batches: ${status.cached_blocks}/${status.total_blocks}.`);
    }
  }

  const embStatus = retriever.getEmbeddingStatus();
  if (process.env.REQUIRE_GEMINI_EMBEDDINGS === "1" && embStatus.coverage_ratio !== 1) {
    throw new Error(`Gemini Embedding 2 coverage must be 100%; current coverage is ${embStatus.coverage_ratio}.`);
  }
  const report = await runLiveRetrievalBenchmark(store, retriever, "blind_test", datasetFile);
  const caseStratum = new Map<string, string>(dataset.cases.map((item: { id: string; application_stratum?: string }) => [item.id, item.application_stratum ?? "unassigned"]));
  const perCase = report.per_case.map((item) => ({ ...item, application_stratum: caseStratum.get(item.id) ?? "unassigned" }));
  const strata = Array.from(new Set(perCase.map((item) => item.application_stratum)));
  const methodFields = [
    ["bm25_raw (legacy)", "bm25_raw"],
    ["bm25_overfitted_39rules (legacy)", "legacy_overfitted_bm25"],
    ["bm25_only (clean evidence blocks)", "bm25_only"],
    ["semantic_only (clean evidence blocks)", "semantic_only"],
    ["hybrid_rrf (without reranking)", "hybrid_rrf"],
    ["hybrid_deterministic_rerank", "hybrid_reranked"],
    ["clean_hybrid_v2", "clean_hybrid_v2"],
  ] as const;
  const perStratum = strata.map((stratum) => {
    const group = perCase.filter((item) => item.application_stratum === stratum);
    const metricsByMethod = methodFields.map(([method, field]) => {
      const ranks = group.map((item) => item.ranks[field]).filter((rank): rank is number => rank !== null);
      const n = group.length || 1;
      const at = (k: number) => Number((ranks.filter((rank) => rank <= k).length / n).toFixed(4));
      const mrr = group.reduce((sum, item) => sum + (item.ranks[field] !== null && item.ranks[field] <= 5 ? 1 / item.ranks[field] : 0), 0) / n;
      const ndcg = group.reduce((sum, item) => sum + (item.ranks[field] !== null && item.ranks[field] <= 5 ? 1 / Math.log2(item.ranks[field] + 1) : 0), 0) / n;
      return { method, cases_evaluated: group.length, success_at_1: at(1), success_at_3: at(3), success_at_5: at(5), success_at_10: at(10), mrr_at_5: Number(mrr.toFixed(4)), ndcg_at_5: Number(ndcg.toFixed(4)) };
    });
    const tableCases = group.filter((item) => dataset.cases.find((c: { id: string; gold_tables?: unknown[] }) => c.id === item.id)?.gold_tables?.length);
    const tableRanks = tableCases.map((item) => item.gold_table_rank).filter((rank): rank is number => rank !== null);
    return {
      application_stratum: stratum,
      answerable_cases: group.length,
      table_cases: tableCases.length,
      table_hit_at_1: tableCases.length ? Number((tableRanks.filter((rank) => rank <= 1).length / tableCases.length).toFixed(4)) : null,
      table_hit_at_3: tableCases.length ? Number((tableRanks.filter((rank) => rank <= 3).length / tableCases.length).toFixed(4)) : null,
      table_mrr: tableCases.length ? Number((tableRanks.reduce((sum, rank) => sum + 1 / rank, 0) / tableCases.length).toFixed(4)) : null,
      metrics_by_method: metricsByMethod,
    };
  });
  const enrichedReport = { ...report, dataset_sha256: actualDatasetSha256, per_case: perCase, per_stratum: perStratum };

  const reportPath = path.join(process.cwd(), "reports", "live_retrieval_benchmark_blind_v3_3.json");
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(enrichedReport, null, 2), "utf8");
  console.log(JSON.stringify({ report_path: path.relative(process.cwd(), reportPath), cases_total: report.cases_total, summary_by_method: report.summary_by_method, per_stratum: perStratum }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
