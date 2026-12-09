import fs from "node:fs";
import path from "node:path";
import {
  bootstrapMean,
  bootstrapPairedDifference,
  bootstrapPooledRate,
} from "../server/statisticalAudit";

interface RetrievalCase {
  id: string;
  split: string;
  expected_behavior: string;
  ranks: Record<string, number | null>;
}
interface RetrievalReport {
  run_at: string;
  semantic_backend: string;
  answerable_cases: number;
  per_case: RetrievalCase[];
}
interface AnswerCase {
  id: string;
  split: string;
  expected_behavior: string;
  key_facts?: string[];
  matched_key_facts?: string[];
  key_fact_token_coverage?: number;
  numeric_tokens?: string[];
  matched_numeric_tokens?: string[];
  verification?: { semantic_audit?: { is_faithful?: boolean | null } };
}
interface AnswerReport {
  created_at: string;
  generation_backend: string;
  metrics: Record<string, number | null>;
  per_case: AnswerCase[];
}
const root = process.cwd();
const readJson = <T>(relativePath: string): T =>
  JSON.parse(fs.readFileSync(path.join(root, relativePath), "utf8")) as T;
const round = (value: number | null) => value === null ? null : Number(value.toFixed(4));
const formatCi = (value: ReturnType<typeof bootstrapMean>) => ({
  estimate: round(value.estimate),
  lower_95: round(value.lower_95),
  upper_95: round(value.upper_95),
  n_cases: value.n,
});
const rankMetric = (rank: number | null | undefined, metric: string): number => {
  if (metric === "mrr_at_5") return rank !== null && rank !== undefined && rank <= 5 ? 1 / rank : 0;
  const cutoff = Number(metric.replace("success_at_", ""));
  return rank !== null && rank !== undefined && rank <= cutoff ? 1 : 0;
};
const answerRows = (report: AnswerReport) => report.per_case.filter(
  (item) => item.split === "dev" && item.expected_behavior === "answer"
);
const factCounts = (item: AnswerCase) => ({
  matched: item.matched_key_facts?.length ?? 0,
  total: item.key_facts?.length ?? 0,
});
const numericCounts = (item: AnswerCase) => ({
  matched: item.matched_numeric_tokens?.length ?? 0,
  total: item.numeric_tokens?.length ?? 0,
});
const complete = (item: AnswerCase) =>
  (item.key_facts?.length ?? 0) > 0 &&
  (item.matched_key_facts?.length ?? 0) === (item.key_facts?.length ?? 0);

async function main() {
  const retrieval = readJson<RetrievalReport>("reports/live_retrieval_benchmark_dev_v3_gemini_dense.json");
  const cloud = readJson<AnswerReport>("reports/live_answer_benchmark_dev_v3_cloud.json");
  const local = readJson<AnswerReport>("reports/live_answer_benchmark_dev_v3.json");
  const retrievalCases = retrieval.per_case.filter(
    (item) => item.split === "dev" && item.expected_behavior === "answer"
  );
  const answerCloud = answerRows(cloud);
  const answerLocal = answerRows(local);
  const metricNames = ["success_at_1", "success_at_3", "success_at_5", "success_at_10", "mrr_at_5"];
  const methodKeys = {
    bm25_only: "bm25_only",
    gemini_semantic_only: "semantic_only",
    hybrid_rrf: "hybrid_rrf",
    hybrid_deterministic_rerank: "hybrid_reranked",
  } as const;
  const retrievalIntervals: Record<string, Record<string, ReturnType<typeof formatCi>>> = {};
  for (const [method, rankKey] of Object.entries(methodKeys)) {
    retrievalIntervals[method] = {};
    for (const metric of metricNames) {
      retrievalIntervals[method][metric] = formatCi(bootstrapMean(
        retrievalCases.map((item) => rankMetric(item.ranks[rankKey], metric)),
        { seed: 20261209 + method.length + metric.length },
      ));
    }
  }

  const pairedComparisons: Record<string, Record<string, ReturnType<typeof formatCi>>> = {};
  const comparisons = [
    ["hybrid_deterministic_rerank", "bm25_only"],
    ["hybrid_deterministic_rerank", "gemini_semantic_only"],
    ["hybrid_deterministic_rerank", "hybrid_rrf"],
  ] as const;
  for (const [leftName, rightName] of comparisons) {
    const leftKey = methodKeys[leftName];
    const rightKey = methodKeys[rightName];
    const name = `${leftName}_minus_${rightName}`;
    pairedComparisons[name] = {};
    for (const metric of metricNames) {
      const left = retrievalCases.map((item) => rankMetric(item.ranks[leftKey], metric));
      const right = retrievalCases.map((item) => rankMetric(item.ranks[rightKey], metric));
      pairedComparisons[name][metric] = formatCi(bootstrapPairedDifference(left, right, {
        seed: 20261209 + metric.length + name.length,
      }));
    }
  }

  const cloudFaithful = answerCloud
    .map((item) => item.verification?.semantic_audit?.is_faithful)
    .filter((value): value is boolean => typeof value === "boolean");
  const answerSummary = (items: AnswerCase[]) => ({
    cases: items.length,
    complete_answer_rate: formatCi(bootstrapMean(items.map((item) => complete(item) ? 1 : 0))),
    case_macro_key_fact_token_coverage: formatCi(bootstrapMean(items.map((item) => item.key_fact_token_coverage ?? null))),
    key_fact_item_coverage: formatCi(bootstrapPooledRate(items.map(factCounts))),
    numeric_token_coverage: formatCi(bootstrapPooledRate(items.map(numericCounts))),
  });
  const cloudById = new Map(answerCloud.map((item) => [item.id, item]));
  const localById = new Map(answerLocal.map((item) => [item.id, item]));
  const commonIds = [...cloudById.keys()].filter((id) => localById.has(id)).sort();
  const pairedCompleteCloudMinusLocal = commonIds.map((id) =>
    (complete(cloudById.get(id)!) ? 1 : 0) - (complete(localById.get(id)!) ? 1 : 0)
  );
  const judgeFaithfulness = formatCi(bootstrapMean(cloudFaithful.map((value) => value ? 1 : 0)));
  const cloudLocalDifference = formatCi(bootstrapMean(pairedCompleteCloudMinusLocal));
  const report = {
    generated_at: new Date().toISOString(),
    method: "Case-cluster percentile bootstrap (10,000 replicates; deterministic seed)",
    confidence_level: 0.95,
    dataset_context: {
      retrieval_dataset: "Dev v3 answerable cases only",
      answer_dataset: "Dev v3 answerable cases only",
      retrieval_n: retrievalCases.length,
      cloud_answer_n: answerCloud.length,
      local_answer_n: answerLocal.length,
      cloud_backend: cloud.generation_backend,
      retrieval_semantic_backend: retrieval.semantic_backend,
    },
    retrieval_metric_intervals: retrievalIntervals,
    paired_retrieval_differences: pairedComparisons,
    answer_metric_intervals: {
      cloud: answerSummary(answerCloud),
      local_extractive: answerSummary(answerLocal),
      cloud_minus_local_complete_answer_rate: cloudLocalDifference,
      cloud_judge_faithfulness: judgeFaithfulness,
    },
    interpretation_limits: [
      "Intervals quantify case-sampling uncertainty within the existing Dev v3 sample; they do not correct development-set tuning, source overlap, benchmark construction bias, or model/API stochasticity.",
      "Dev v3 has only 24 answerable questions over A09-A11, so intervals are descriptive and should not be treated as proof of generalization.",
      "Retrieval intervals use per-case first relevant rank; nDCG is not bootstrapped because the committed per-case report does not retain complete per-method ranked lists.",
      "Key-fact and numeric coverage use case-cluster resampling to preserve all facts belonging to a sampled question.",
      "Cloud and local answer results are separate because they use different generation backends and execution conditions.",
      "No p-value or formal superiority claim is produced."
    ],
  };

  fs.writeFileSync(path.join(root, "reports/dev_v3_bootstrap_uncertainty.json"), JSON.stringify(report, null, 2) + "\n");
  const lines = [
    "# Dev v3 — bootstrap uncertainty analysis",
    "",
    "- Method: percentile bootstrap, 10,000 case-cluster resamples, 95% intervals, deterministic seed.",
    `- Retrieval sample: ${retrievalCases.length} answerable Dev v3 cases; answer sample: cloud ${answerCloud.length}, local ${answerLocal.length}.`,
    "",
    "## Retrieval metrics",
    "",
    "| Method | Metric | Estimate | 95% bootstrap CI | n |",
    "|---|---|---:|---:|---:|",
  ];
  for (const [method, metrics] of Object.entries(retrievalIntervals)) {
    for (const [metric, item] of Object.entries(metrics)) {
      lines.push(`| ${method} | ${metric} | ${item.estimate ?? "—"} | [${item.lower_95 ?? "—"}, ${item.upper_95 ?? "—"}] | ${item.n_cases} |`);
    }
  }
  lines.push(
    "",
    "## Paired retrieval differences (hybrid reranker minus baseline)",
    "",
    "| Comparison | Metric | Difference | 95% paired bootstrap CI | n |",
    "|---|---|---:|---:|---:|",
  );
  for (const [comparison, metrics] of Object.entries(pairedComparisons)) {
    for (const [metric, item] of Object.entries(metrics)) {
      lines.push(`| ${comparison} | ${metric} | ${item.estimate ?? "—"} | [${item.lower_95 ?? "—"}, ${item.upper_95 ?? "—"}] | ${item.n_cases} |`);
    }
  }
  lines.push(
    "",
    "## Answer metrics",
    "",
    "| Backend / metric | Estimate | 95% bootstrap CI | n cases |",
    "|---|---:|---:|---:|",
  );
  for (const [backend, metrics] of Object.entries({
    cloud: answerSummary(answerCloud),
    local_extractive: answerSummary(answerLocal),
  })) {
    for (const [metric, item] of Object.entries(metrics)) {
      if (metric === "cases") continue;
      lines.push(`| ${backend} / ${metric} | ${item.estimate ?? "—"} | [${item.lower_95 ?? "—"}, ${item.upper_95 ?? "—"}] | ${item.n_cases} |`);
    }
  }
  lines.push(
    `| cloud / judge faithfulness | ${judgeFaithfulness.estimate ?? "—"} | [${judgeFaithfulness.lower_95 ?? "—"}, ${judgeFaithfulness.upper_95 ?? "—"}] | ${judgeFaithfulness.n_cases} judged |`,
    `| cloud minus local / complete-answer rate | ${cloudLocalDifference.estimate ?? "—"} | [${cloudLocalDifference.lower_95 ?? "—"}, ${cloudLocalDifference.upper_95 ?? "—"}] | ${cloudLocalDifference.n_cases} paired |`,
    "",
    "## Interpretation limits",
    "",
    ...report.interpretation_limits.map((item) => `- ${item}`),
    "",
  );
  fs.writeFileSync(path.join(root, "reports/dev_v3_bootstrap_uncertainty.md"), lines.join("\n"));
  console.log(JSON.stringify({
    retrieval_n: retrievalCases.length,
    cloud_answer_n: answerCloud.length,
    local_answer_n: answerLocal.length,
    cloud_judged_n: cloudFaithful.length,
    report: "reports/dev_v3_bootstrap_uncertainty.md",
  }, null, 2));
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
