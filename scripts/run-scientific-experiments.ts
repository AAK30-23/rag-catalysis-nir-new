import fs from "node:fs";
import path from "node:path";
import { EvidenceStore } from "../server/evidenceStore";
import { HybridRetriever } from "../server/retrieval";
import { RagPipeline } from "../server/ragPipeline";
import { evaluateAnswerCase, type AnswerCaseResult, type AnswerEvalCase } from "../server/answerEvaluator";
import { computePageMetrics, type EvalCaseV2, type GoldPageRef } from "../server/evaluator";

function resolveSourceIntentIds(query: string, sources: EvidenceStore["sources"]): string[] {
  const tokenize = (value: string) =>
    new Set((value.toLowerCase().match(/[a-zа-яё0-9]+/gi) || []).filter((token) => token.length >= 4));
  const queryTokens = tokenize(query);
  const explicitIds = new Set((query.match(/\bA\d{2}\b/gi) || []).map((value) => value.toUpperCase()));
  const stopWords = new Set([
    "with", "from", "into", "over", "under", "using", "study", "paper",
    "article", "research", "combustion", "catalytic", "hydrogen", "sofc",
  ]);
  const matched = new Set<string>();
  for (const source of sources) {
    if (explicitIds.has(source.source_id.toUpperCase())) {
      matched.add(source.source_id);
      continue;
    }
    const authorTokens = tokenize(source.authors || "");
    const titleTokens = tokenize(source.title || "");
    const authorMatch = Array.from(authorTokens).some((token) => queryTokens.has(token));
    const titleOverlap = Array.from(titleTokens)
      .filter((token) => !stopWords.has(token))
      .filter((token) => queryTokens.has(token)).length;
    if (authorMatch || titleOverlap >= 3) matched.add(source.source_id);
  }
  return Array.from(matched);
}

function toPages(hits: Array<{ block: { source_id: string; page_pdf: number } }>): GoldPageRef[] {
  const pages: GoldPageRef[] = [];
  const seen = new Set<string>();
  for (const h of hits) {
    const k = `${h.block.source_id.toUpperCase()}:${h.block.page_pdf}`;
    if (!seen.has(k)) {
      seen.add(k);
      pages.push({ source_id: h.block.source_id, page_pdf: h.block.page_pdf });
    }
  }
  return pages;
}

function normalizeTokenText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[₀₁₂₃₄₅₆₇₈₉]/g, (digit) => String("₀₁₂₃₄₅₆₇₈₉".indexOf(digit)))
    .replace(/−/g, "-")
    .replace(/²/g, "2")
    .replace(/⁻¹/g, "-1")
    .replace(/approximately|approx\.?|about|около|примерно/gi, "")
    .replace(/[\s,:;(){}]/g, "")
    .replace(/=/g, "")
    .replace(/[^a-zа-яё0-9.%+<>≥≤±\/\-]/gi, "");
}

const FACT_STOP = new Set([
  "approximately", "approx", "about", "around", "the", "at", "and",
  "for", "of", "in", "to", "by", "with", "from", "under", "over", "on", "as", "is", "was",
]);

function matchesFactTokens(fact: string, normalizedAnswer: string): boolean {
  const tokens = (fact.toLowerCase().match(/[a-zа-яёα-ω0-9]+(?:\.[0-9]+)?/gi) || [])
    .filter((token) => (token.length > 1 || /^\d/.test(token)) && !FACT_STOP.has(token))
    .map(normalizeTokenText);
  return tokens.length > 0 && tokens.every((token) => normalizedAnswer.includes(token));
}

function meanNullable(values: Array<number | null>): number | null {
  const valid = values.filter((v): v is number => v !== null && Number.isFinite(v));
  return valid.length ? Number((valid.reduce((s, v) => s + v, 0) / valid.length).toFixed(4)) : null;
}

async function evaluateAnswerSuite(
  pipeline: RagPipeline,
  cases: EvalCaseV2[],
  opts: {
    name: string;
    mode: import("../server/ragPipeline").PipelineMode;
    topBlocks: number;
    topTables: number;
  }
) {
  let matchedFacts = 0;
  let totalFacts = 0;
  let numericTokensMatched = 0;
  let numericTokensTotal = 0;
  let completeCases = 0;
  const perCase: AnswerCaseResult[] = [];

  for (const tc of cases) {
    const ansRes = await pipeline.answerQuestion(tc.question, {
      mode: opts.mode,
      topBlocks: opts.topBlocks,
      topTables: opts.topTables,
      minRelevanceScore: 0.22,
      runSemanticJudge: false,
    });
    const answerText = ansRes.answer ?? "";
    perCase.push(
      evaluateAnswerCase(tc as AnswerEvalCase, answerText, {
        elapsed_seconds: ansRes.elapsed_seconds,
        generation_method: ansRes.generation_method,
        verification_status: ansRes.verification?.overall_status ?? null,
      })
    );

    if (tc.expected_behavior === "answer") {
      const normalizedAns = normalizeTokenText(answerText);
      const facts = tc.key_facts ?? [];
      const matched = facts.filter((f) => matchesFactTokens(f, normalizedAns));
      totalFacts += facts.length;
      matchedFacts += matched.length;
      if (facts.length > 0 && matched.length === facts.length) completeCases++;

      const numToks = Array.from(new Set(facts.flatMap((f) => f.match(/\d+(?:\.\d+)?/g) ?? [])));
      numericTokensTotal += numToks.length;
      numericTokensMatched += numToks.filter((t) => normalizedAns.includes(normalizeTokenText(t))).length;
    }
  }

  const answerCases = perCase.filter((item) => item.expected_behavior === "answer");
  const abstainCases = perCase.filter((item) => item.expected_behavior === "abstain");
  const withGoldTables = answerCases.filter((item) => item.gold_table_cited !== null);
  const correctlyAbstained = abstainCases.filter((item) => item.correct_abstention === true).length;
  const falselyAnswered = abstainCases.filter((item) => item.actual_behavior === "answer").length;
  const answerableRefusals = answerCases.filter((item) => item.actual_behavior === "abstain").length;

  return {
    configuration: opts.name,
    mode: opts.mode,
    top_blocks: opts.topBlocks,
    top_tables: opts.topTables,
    summary: {
      answer_case_count: answerCases.length,
      mean_key_fact_coverage: meanNullable(answerCases.map((item) => item.key_fact_coverage)),
      mean_numeric_fact_accuracy: meanNullable(answerCases.map((item) => item.numeric_fact_accuracy)),
      mean_unit_preservation: meanNullable(answerCases.map((item) => item.unit_preservation)),
      mean_citation_precision: meanNullable(answerCases.map((item) => item.citation_precision)),
      mean_citation_recall: meanNullable(answerCases.map((item) => item.citation_recall)),
      gold_table_citation_rate: withGoldTables.length
        ? meanNullable(withGoldTables.map((item) => (item.gold_table_cited ? 1 : 0)))
        : null,
      table_response_rate: withGoldTables.length
        ? meanNullable(withGoldTables.map((item) => (item.table_response_present ? 1 : 0)))
        : null,
      table_assertion_accuracy: meanNullable(answerCases.map((item) => item.table_assertion_accuracy)),
      abstention_case_count: abstainCases.length,
      correct_abstention_rate: abstainCases.length
        ? Number((correctlyAbstained / abstainCases.length).toFixed(4))
        : null,
      false_answer_rate: abstainCases.length
        ? Number((falselyAnswered / abstainCases.length).toFixed(4))
        : null,
      answerable_refusal_rate: answerCases.length
        ? Number((answerableRefusals / answerCases.length).toFixed(4))
        : null,
      mean_elapsed_seconds: meanNullable(perCase.map((item) => item.elapsed_seconds)) ?? 0,
      key_fact_token_coverage: totalFacts > 0 ? Number((matchedFacts / totalFacts).toFixed(4)) : 0,
      numeric_token_coverage: numericTokensTotal > 0 ? Number((numericTokensMatched / numericTokensTotal).toFixed(4)) : 0,
      complete_answer_rate: Number((completeCases / Math.max(1, answerCases.length)).toFixed(4)),
    },
  };
}

async function runRetrievalAblation(
  store: EvidenceStore,
  retriever: HybridRetriever,
  cases: EvalCaseV2[],
  useSourceIntentScoping: boolean
) {
  const methodKeys = [
    "bm25_raw_legacy_chunks (A01-A08 only)",
    "bm25_raw_pages (all A01-A11)",
    "bm25_overfitted_39rules (A01-A08 only)",
    "bm25_only (evidence blocks)",
    "semantic_only (local_subword_tfidf)",
    "hybrid_rrf_5_1 (no rerank)",
    "hybrid_rrf_3.2_0.8 (no rerank)",
    "hybrid_rrf_1_1 (no rerank)",
    "hybrid_deterministic_rerank",
    "hybrid_pairwise_cross_encoder",
  ] as const;

  const lists = new Map<string, Array<{ gold: GoldPageRef[]; hits: GoldPageRef[] }>>(
    methodKeys.map((k) => [k, []])
  );
  const tableStats = new Map<string, { cases: number; hit1: number; hit3: number; mrr: number }>(
    ["hybrid_rrf_3.2_0.8 (no rerank)", "hybrid_deterministic_rerank", "hybrid_pairwise_cross_encoder"].map((k) => [
      k,
      { cases: 0, hit1: 0, hit3: 0, mrr: 0 },
    ])
  );

  for (const tc of cases) {
    const intentIds = useSourceIntentScoping ? resolveSourceIntentIds(tc.question, store.sources) : [];
    const scoped = intentIds.length === 1 ? { sourceIds: intentIds } : {};

    lists.get("bm25_raw_legacy_chunks (A01-A08 only)")!.push({
      gold: tc.gold_pages,
      hits: retriever.rankLegacyBm25Raw(tc.question, 15).map((h) => ({ source_id: h.source_id, page_pdf: h.page_pdf })),
    });
    lists.get("bm25_raw_pages (all A01-A11)")!.push({
      gold: tc.gold_pages,
      hits: retriever.rankRawPageBm25(tc.question, 15).map((h) => ({ source_id: h.source_id, page_pdf: h.page_pdf })),
    });
    lists.get("bm25_overfitted_39rules (A01-A08 only)")!.push({
      gold: tc.gold_pages,
      hits: retriever.rankLegacyOverfittedBm25(tc.question, 15).map((h) => ({ source_id: h.source_id, page_pdf: h.page_pdf })),
    });

    const configs: Array<{ key: string; opts: Parameters<HybridRetriever["searchHybridBlocks"]>[1] }> = [
      { key: "bm25_only (evidence blocks)", opts: { topK: 20, useBm25Channel: true, useSemanticChannel: false, rerankMode: "none", useLlmRerank: false, ...scoped } },
      { key: "semantic_only (local_subword_tfidf)", opts: { topK: 20, useBm25Channel: false, useSemanticChannel: true, allowLocalSemanticFallback: true, useGeminiEmbeddings: true, rerankMode: "none", useLlmRerank: false, ...scoped } },
      { key: "hybrid_rrf_5_1 (no rerank)", opts: { topK: 20, useBm25Channel: true, useSemanticChannel: true, allowLocalSemanticFallback: true, useGeminiEmbeddings: true, rrfWeightBm25: 5, rrfWeightSemantic: 1, rerankMode: "none", useLlmRerank: false, ...scoped } },
      { key: "hybrid_rrf_3.2_0.8 (no rerank)", opts: { topK: 20, useBm25Channel: true, useSemanticChannel: true, allowLocalSemanticFallback: true, useGeminiEmbeddings: true, rrfWeightBm25: 3.2, rrfWeightSemantic: 0.8, rerankMode: "none", useLlmRerank: false, ...scoped } },
      { key: "hybrid_rrf_1_1 (no rerank)", opts: { topK: 20, useBm25Channel: true, useSemanticChannel: true, allowLocalSemanticFallback: true, useGeminiEmbeddings: true, rrfWeightBm25: 1, rrfWeightSemantic: 1, rerankMode: "none", useLlmRerank: false, ...scoped } },
      { key: "hybrid_deterministic_rerank", opts: { topK: 20, useBm25Channel: true, useSemanticChannel: true, useGeminiEmbeddings: true, rerankMode: "deterministic", useLlmRerank: false, ...scoped } },
      { key: "hybrid_pairwise_cross_encoder", opts: { topK: 20, useBm25Channel: true, useSemanticChannel: true, useGeminiEmbeddings: true, rerankMode: "pairwise_cross_encoder", useLlmRerank: false, ...scoped } },
    ];

    for (const cfg of configs) {
      const out = await retriever.searchHybridBlocks(tc.question, cfg.opts);
      lists.get(cfg.key)!.push({ gold: tc.gold_pages, hits: toPages(out.hits) });
      const ts = tableStats.get(cfg.key);
      if (ts && tc.gold_tables.length > 0) {
        ts.cases++;
        let rank: number | null = null;
        for (let i = 0; i < out.table_hits.length; i++) {
          const th = out.table_hits[i].block;
          if (
            tc.gold_tables.some(
              (gt) =>
                gt.source_id.toUpperCase() === th.source_id.toUpperCase() &&
                gt.page_pdf === th.page_pdf &&
                gt.table_id.toLowerCase() === (th.table_id ?? "").toLowerCase()
            )
          ) {
            rank = i + 1;
            break;
          }
        }
        if (rank === 1) ts.hit1++;
        if (rank !== null && rank <= 3) ts.hit3++;
        if (rank !== null) ts.mrr += 1 / rank;
      }
    }
  }

  return {
    scoping: useSourceIntentScoping ? "source_intent_scoped" : "cross_corpus_unscoped",
    methods: methodKeys.map((k) => computePageMetrics(k, lists.get(k)!)),
    table_metrics: Array.from(tableStats.entries()).map(([method, ts]) => ({
      method,
      cases_with_gold_tables: ts.cases,
      hit_at_1: ts.cases > 0 ? Number((ts.hit1 / ts.cases).toFixed(4)) : 0,
      hit_at_3: ts.cases > 0 ? Number((ts.hit3 / ts.cases).toFixed(4)) : 0,
      mrr: ts.cases > 0 ? Number((ts.mrr / ts.cases).toFixed(4)) : 0,
    })),
  };
}

async function main() {
  process.env.RAG_DISABLE_MULTIMODAL_INGESTION = "1";
  const datasetRaw = JSON.parse(fs.readFileSync(path.join(process.cwd(), "evaluation_dataset_v3.json"), "utf8"));
  const allCases = datasetRaw.cases as EvalCaseV2[];
  if (allCases.some((c) => c.split === "blind_test")) {
    throw new Error("Blind Test v2 must never appear in Dev v3 experiments.");
  }
  const devCases = allCases.filter((c) => c.split === "dev" && c.expected_behavior === "answer");

  const store = new EvidenceStore();
  await store.ingestBaseCorpusPdfs();
  const retriever = new HybridRetriever(store);
  const pipeline = new RagPipeline(store, retriever);
  const embStatus = retriever.getEmbeddingStatus();
  const activeSemanticLabel =
    embStatus.gemini_configured && embStatus.cached_blocks > 0
      ? "gemini-embedding-2"
      : "local_subword_tfidf (offline; gemini_configured=false)";

  const vectorScanBenchmark = retriever.benchmarkVectorScan(200);
  const cloudActive = embStatus.gemini_configured && embStatus.cached_blocks > 0;

  // 1. End-to-End Baseline & System Comparison (Dev v3: 24 dev + 4 controls)
  const baselineConfigs = [
    { name: "Simple LangChain-style RAG (fixed chunks, vector-only, no tables/rerank)", mode: "simple_langchain_rag" as const, topBlocks: 6, topTables: 0 },
    { name: "Simple BM25 RAG (raw pages across A01-A11, no tables/rerank)", mode: "simple_raw_bm25" as const, topBlocks: 6, topTables: 0 },
    { name: "Legacy 39-rule Baseline (chunks.jsonl A01-A08, no tables)", mode: "legacy_baseline" as const, topBlocks: 6, topTables: 0 },
    { name: "Papers Manual + Reranking (text+figures hybrid+rerank, no curated tables)", mode: "papers_manual_reranked" as const, topBlocks: 12, topTables: 0 },
    { name: "Clean Hybrid v2 (tables disabled)", mode: "clean_hybrid_reranked" as const, topBlocks: 12, topTables: 0 },
    { name: "Clean Hybrid v2 (full + validated tables)", mode: "clean_hybrid_reranked" as const, topBlocks: 12, topTables: 4 },
  ];

  const baselineComparison = [];
  for (const cfg of baselineConfigs) {
    baselineComparison.push(await evaluateAnswerSuite(pipeline, allCases, cfg));
  }

  // 2. Controlled Retrieval Channel & Reranker Ablation (Unscoped vs Source-Scoped)
  const retrievalUnscoped = await runRetrievalAblation(store, retriever, devCases, false);
  const retrievalScoped = await runRetrievalAblation(store, retriever, devCases, true);

  // 3. Top-K Context Budget Sensitivity Sweep
  const topKConfigs = [
    { name: "topK=4, tables=0", mode: "clean_hybrid_reranked" as const, topBlocks: 4, topTables: 0 },
    { name: "topK=8, tables=2", mode: "clean_hybrid_reranked" as const, topBlocks: 8, topTables: 2 },
    { name: "topK=12, tables=4", mode: "clean_hybrid_reranked" as const, topBlocks: 12, topTables: 4 },
  ];
  const topKSweep = [];
  for (const tk of topKConfigs) {
    topKSweep.push(await evaluateAnswerSuite(pipeline, allCases, tk));
  }

  const report = {
    generated_at: new Date().toISOString(),
    dataset: "evaluation_dataset_v3.json",
    dataset_version: datasetRaw.dataset_version,
    corpus_sources: store.sources.length,
    corpus_pages: store.pages.size,
    corpus_blocks: store.blocks.length,
    embedding_status: embStatus,
    active_semantic_label: activeSemanticLabel,
    execution_mode: cloudActive
      ? "cloud_gemini_embedding2_plus_llm (GEMINI_API_KEY configured)"
      : "offline_extractive_and_local_hybrid (GEMINI_API_KEY not configured in local CI environment)",
    vector_scan_benchmark: vectorScanBenchmark,
    baseline_comparison: baselineComparison,
    retrieval_ablation_unscoped: retrievalUnscoped,
    retrieval_ablation_scoped: retrievalScoped,
    topk_context_sweep: topKSweep,
  };

  const baseName = process.env.EXPERIMENTS_OUT_NAME?.trim() || (cloudActive ? "experiments_dev_v3_gemini" : "experiments_dev_v3");
  const outJson = path.join(process.cwd(), "reports", `${baseName}.json`);
  const outMd = path.join(process.cwd(), "reports", `${baseName}_summary.md`);
  fs.mkdirSync(path.dirname(outJson), { recursive: true });
  fs.writeFileSync(outJson, JSON.stringify(report, null, 2), "utf8");

  const pct = (v: number | null | undefined) => (v == null ? "—" : `${(v * 100).toFixed(1)}%`);
  const num = (v: number | null | undefined) => (v == null ? "—" : v.toFixed(4));

  const mdLines: string[] = [
    "# Controlled Scientific Experiments & Ablations (Dev v3, 28 cases)",
    "",
    "- Generated: " + report.generated_at,
    `- Corpus: ${report.corpus_sources} PDFs (A01–A11), ${report.corpus_pages} unique pages, ${report.corpus_blocks} evidence blocks`,
    `- Execution mode: \`${report.execution_mode}\``,
    `- Semantic backend: \`${activeSemanticLabel}\` (cached Gemini vectors: ${embStatus.cached_blocks}/${embStatus.total_blocks})`,
    `- In-memory vector scan benchmark (${vectorScanBenchmark.scan_backend}, N=${vectorScanBenchmark.total_blocks}, D=${vectorScanBenchmark.dimensions}): mean=${vectorScanBenchmark.mean_scan_ms} ms/query, p95=${vectorScanBenchmark.p95_scan_ms} ms, RAM=${vectorScanBenchmark.estimated_dense_ram_mb} MB`,
    `- Blind Test v2 status: isolated (0 blind_test cases accessed)`,
    "",
    "## 1. End-to-End Baseline & System Comparison (Dev v3: 24 dev + 4 abstention controls)",
    "",
    "| System configuration | Key-Fact Token Cov. | Numeric Token Cov. | Strict Key-Fact Cov. | Row×Col Table Assertion Acc. | Citation Precision | Citation Recall | Gold Table Cited | Abstention Accuracy | Mean Latency (s) |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
    ...baselineComparison.map(
      (b) =>
        `| ${b.configuration} | ${pct(b.summary.key_fact_token_coverage)} | ${pct(b.summary.numeric_token_coverage)} | ${pct(b.summary.mean_key_fact_coverage)} | ${pct(b.summary.table_assertion_accuracy)} | ${pct(b.summary.mean_citation_precision)} | ${pct(b.summary.mean_citation_recall)} | ${pct(b.summary.gold_table_citation_rate)} | ${pct(b.summary.correct_abstention_rate)} | ${b.summary.mean_elapsed_seconds} |`
    ),
    "",
    "## 2. Retrieval Channel & Reranker Ablation — Cross-Corpus Unscoped (24 Dev v3 cases)",
    "",
    "| Method | S@1 | S@3 | S@5 | S@10 | MRR@5 | nDCG@5 |",
    "|---|---:|---:|---:|---:|---:|---:|",
    ...retrievalUnscoped.methods.map(
      (m) => `| ${m.method} | ${pct(m.success_at_1)} | ${pct(m.success_at_3)} | ${pct(m.success_at_5)} | ${pct(m.success_at_10)} | ${num(m.mrr_at_5)} | ${num(m.ndcg_at_5)} |`
    ),
    "",
    "## 3. Retrieval Channel & Reranker Ablation — With Source-Intent Scoping (24 Dev v3 cases)",
    "",
    "| Method | S@1 | S@3 | S@5 | S@10 | MRR@5 | nDCG@5 |",
    "|---|---:|---:|---:|---:|---:|---:|",
    ...retrievalScoped.methods.map(
      (m) => `| ${m.method} | ${pct(m.success_at_1)} | ${pct(m.success_at_3)} | ${pct(m.success_at_5)} | ${pct(m.success_at_10)} | ${num(m.mrr_at_5)} | ${num(m.ndcg_at_5)} |`
    ),
    "",
    "### Table Channel Hit Rates (Scoped Dev v3)",
    "",
    "| Method | Gold-Table Cases | Hit@1 | Hit@3 | MRR |",
    "|---|---:|---:|---:|---:|",
    ...retrievalScoped.table_metrics.map(
      (t) => `| ${t.method} | ${t.cases_with_gold_tables} | ${pct(t.hit_at_1)} | ${pct(t.hit_at_3)} | ${num(t.mrr)} |`
    ),
    "",
    "## 4. Context Budget Sensitivity (Clean Hybrid v2, Top-K Blocks / Tables)",
    "",
    "| Budget | Key-Fact Token Cov. | Numeric Token Cov. | Row×Col Table Assertion Acc. | Citation Recall | Gold Table Cited | Abstention Accuracy | Mean Latency (s) |",
    "|---|---:|---:|---:|---:|---:|---:|---:|",
    ...topKSweep.map(
      (t) =>
        `| ${t.configuration} | ${pct(t.summary.key_fact_token_coverage)} | ${pct(t.summary.numeric_token_coverage)} | ${pct(t.summary.table_assertion_accuracy)} | ${pct(t.summary.mean_citation_recall)} | ${pct(t.summary.gold_table_citation_rate)} | ${pct(t.summary.correct_abstention_rate)} | ${t.summary.mean_elapsed_seconds} |`
    ),
    "",
  ];

  fs.writeFileSync(outMd, mdLines.join("\n"), "utf8");
  console.log(JSON.stringify({ json: path.relative(process.cwd(), outJson), md: path.relative(process.cwd(), outMd), vectorScanBenchmark, baselineComparison, topKSweep }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
