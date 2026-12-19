import fs from "node:fs";
import path from "node:path";
import { EvidenceStore } from "../server/evidenceStore";
import { isGeminiConfigured, resolveConfiguredTextModel } from "../server/geminiClient";
import { RagPipeline } from "../server/ragPipeline";
import { HybridRetriever } from "../server/retrieval";

function normalize(value: string): string {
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

const factStopWords = new Set(["approximately", "approx", "about", "around", "the", "at", "and", "for", "of", "in", "to", "by", "with", "from", "under", "over", "on", "as", "is", "was"]);

function factTokens(fact: string): string[] {
  return (fact.toLowerCase().match(/[a-zа-яёα-ω0-9]+(?:\.[0-9]+)?/gi) || [])
    .filter((token) => (token.length > 1 || /^\d/.test(token)) && !factStopWords.has(token))
    .map(normalize);
}

function matchesFact(fact: string, normalizedAnswer: string): boolean {
  const tokens = factTokens(fact);
  return tokens.length > 0 && tokens.every((token) => normalizedAnswer.includes(token));
}

function citationAudit(answer: string, selected: Array<{ source_id: string; page_pdf: number; table_id?: string }>) {
  const regex = /\[([A-Z]\d+),\s*PDF\s*p\.\s*(\d+)(?:,\s*(Table\s*\d+))?\]/gi;
  const refs = Array.from(answer.matchAll(regex), (match) => ({
    source_id: match[1].toUpperCase(),
    page_pdf: Number(match[2]),
    table_id: match[3]?.replace(/\s+/g, " ").toLowerCase() ?? null,
  }));
  const unsupported = refs.filter((ref) => !selected.some((block) =>
    block.source_id.toUpperCase() === ref.source_id &&
    Number(block.page_pdf) === ref.page_pdf &&
    (!ref.table_id || block.table_id?.replace(/\s+/g, " ").toLowerCase() === ref.table_id)
  ));
  return { citation_count: refs.length, citations_supported_by_selected_evidence: refs.length > 0 && unsupported.length === 0, unsupported_citations: unsupported };
}

async function main() {
  process.env.RAG_DISABLE_MULTIMODAL_INGESTION = "1";
  const dataset = JSON.parse(fs.readFileSync("evaluation_dataset_v3.json", "utf8"));
  if (dataset.dataset_version !== "dev-v3.1-draft" || !Array.isArray(dataset.cases)) {
    throw new Error("The answer benchmark must load evaluation_dataset_v3.json with the expected Dev v3 version.");
  }
  const devCount = dataset.cases.filter((item: { split: string }) => item.split === "dev").length;
  const controlCount = dataset.cases.filter((item: { split: string }) => item.split === "diagnostic_controls").length;
  const blindCount = dataset.cases.filter((item: { split: string }) => item.split === "blind_test").length;
  if (devCount !== 24 || controlCount !== 4 || blindCount !== 0) {
    throw new Error(`Unexpected Dev v3 split composition: dev=${devCount}, controls=${controlCount}, blind=${blindCount}.`);
  }
  const cases = dataset.cases.filter((item: { split: string }) => item.split === "dev" || item.split === "diagnostic_controls");
  const cloudConfigured = isGeminiConfigured();
  if (cloudConfigured && process.env.RUN_CLOUD_ANSWER_BENCHMARK !== "1") {
    throw new Error("GEMINI_API_KEY is configured. Set RUN_CLOUD_ANSWER_BENCHMARK=1 to explicitly allow paid/cloud generation for this 28-case benchmark.");
  }

  const store = new EvidenceStore();
  await store.ingestBaseCorpusPdfs();
  const retriever = new HybridRetriever(store);
  const embeddingStatus = retriever.getEmbeddingStatus();
  if (process.env.REQUIRE_GEMINI_EMBEDDINGS === "1" && embeddingStatus.coverage_ratio !== 1) {
    throw new Error(`Gemini Embedding 2 coverage must be 100%; current coverage is ${embeddingStatus.coverage_ratio}.`);
  }
  const pipeline = new RagPipeline(store, retriever);

  const requestedModel = cloudConfigured
    ? resolveConfiguredTextModel(process.env.GEMINI_MODEL_OVERRIDE)
    : "extractive-synthesis";
  const allowFallback = process.env.ALLOW_MODEL_FALLBACK === "1";
  const useLlmRerank = process.env.DISABLE_LLM_RERANK === "1" ? false : undefined;
  const answerTopBlocks = Math.max(1, Math.min(16, Number.parseInt(process.env.ANSWER_TOP_BLOCKS ?? "12", 10) || 12));
  const delayMs = cloudConfigured
    ? Math.max(0, Number(process.env.BENCHMARK_DELAY_MS ?? 1500))
    : 0;
  const modelsUsed: Record<string, number> = {};
  const rerankerModelsUsed: Record<string, number> = {};
  const judgeModelsUsed: Record<string, number> = {};
  let fallbackCasesCount = 0;

  const perCase = [];
  let matchedFacts = 0;
  let totalFacts = 0;
  let completeAnswerCases = 0;
  let expectedAbstentions = 0;
  let successfulAbstentions = 0;
  let citationsSupported = 0;
  let casesWithCitations = 0;
  let elapsedTotal = 0;
  let numericTokensTotal = 0;
  let numericTokensMatched = 0;

  for (let i = 0; i < cases.length; i++) {
    const item = cases[i];
    if (i > 0 && delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
    const result = await pipeline.answerQuestion(item.question, {
      topBlocks: answerTopBlocks,
      topTables: 4,
      minRelevanceScore: 0.22,
      runSemanticJudge: process.env.RUN_SEMANTIC_JUDGE === "1",
      model: cloudConfigured ? requestedModel : undefined,
      allowFallback: cloudConfigured ? allowFallback : undefined,
      useLlmRerank,
    });
    modelsUsed[result.model] = (modelsUsed[result.model] ?? 0) + 1;
    if (result.reranker_model) {
      rerankerModelsUsed[result.reranker_model] = (rerankerModelsUsed[result.reranker_model] ?? 0) + 1;
    }
    if (result.judge_model) {
      judgeModelsUsed[result.judge_model] = (judgeModelsUsed[result.judge_model] ?? 0) + 1;
    }
    if (result.fallback_used) fallbackCasesCount += 1;

    const answer = result.answer ?? "";
    const normalizedAnswer = normalize(answer);
    const facts = (item.key_facts ?? []) as string[];
    const matched = facts.filter((fact) => matchesFact(fact, normalizedAnswer));
    const numericTokens = Array.from(new Set(facts.flatMap((fact) => fact.match(/\d+(?:\.\d+)?/g) ?? [])));
    const matchedNumericTokens = numericTokens.filter((token) => normalizedAnswer.includes(normalize(token)));
    numericTokensTotal += numericTokens.length;
    numericTokensMatched += matchedNumericTokens.length;
    const citation = citationAudit(answer, result.manifest.selected_blocks);
    const isExpectedAbstain = item.expected_behavior === "abstain";
    const isActualAbstain =
      result.generation_method === "abstention_low_relevance" ||
      result.generation_method === "abstention_unsupported_entity" ||
      /недостаточно данных для достоверного ответа|cannot be answered from the provided/i.test(answer);

    totalFacts += facts.length;
    matchedFacts += matched.length;
    if (facts.length > 0 && matched.length === facts.length) completeAnswerCases += 1;
    if (isExpectedAbstain) {
      expectedAbstentions += 1;
      if (isActualAbstain) successfulAbstentions += 1;
    }
    if (citation.citation_count > 0) casesWithCitations += 1;
    if (citation.citations_supported_by_selected_evidence) citationsSupported += 1;
    elapsedTotal += result.elapsed_seconds;

    perCase.push({
      id: item.id,
      split: item.split,
      expected_behavior: item.expected_behavior,
      generation_method: result.generation_method,
      model: result.model,
      requested_model: result.requested_model ?? requestedModel,
      fallback_used: Boolean(result.fallback_used),
      fallback_reason: result.fallback_reason ?? null,
      retry_count: result.retry_count ?? 0,
      reranker_model: result.reranker_model ?? null,
      judge_model: result.judge_model ?? null,
      semantic_backend: result.manifest.semantic_backend,
      reranker_backend: result.manifest.reranker_backend,
      elapsed_seconds: result.elapsed_seconds,
      key_facts: facts,
      matched_key_facts: matched,
      key_fact_token_coverage: facts.length ? Number((matched.length / facts.length).toFixed(3)) : null,
      numeric_tokens: numericTokens,
      matched_numeric_tokens: matchedNumericTokens,
      abstained: isActualAbstain,
      citations: citation,
      verification: result.verification,
      selected_evidence: result.manifest.selected_blocks.map((block) => ({
        source_id: block.source_id,
        page_pdf: block.page_pdf,
        block_type: block.block_type,
        table_id: block.table_id ?? null,
        validation_passed: block.validation_passed ?? null,
        quality_status: block.quality_status ?? null,
      })),
      answer,
    });
    console.log(`[${item.id}] ${result.generation_method} (${result.model}${result.fallback_used ? ", fallback" : ""}); facts ${matched.length}/${facts.length}; citations ${citation.citation_count}`);
  }

  const answerable = cases.filter((item: { expected_behavior: string }) => item.expected_behavior === "answer");
  const report = {
    created_at: new Date().toISOString(),
    dataset_file: "evaluation_dataset_v3.json",
    dataset_version: dataset.dataset_version,
    cases_total: cases.length,
    answerable_cases: answerable.length,
    abstention_cases: expectedAbstentions,
    generation_backend: cloudConfigured ? "Gemini cloud" : "local extractive fallback",
    requested_model: requestedModel,
    allow_model_fallback: allowFallback,
    benchmark_delay_ms: delayMs,
    models_used: modelsUsed,
    reranker_models_used: rerankerModelsUsed,
    judge_models_used: judgeModelsUsed,
    llm_rerank_disabled: useLlmRerank === false,
    answer_top_blocks: answerTopBlocks,
    fallback_cases_count: fallbackCasesCount,
    embedding_status: embeddingStatus,
    semantic_judge_enabled: process.env.RUN_SEMANTIC_JUDGE === "1",
    metrics: {
      key_fact_token_coverage: totalFacts ? Number((matchedFacts / totalFacts).toFixed(4)) : null,
      numeric_token_coverage: numericTokensTotal ? Number((numericTokensMatched / numericTokensTotal).toFixed(4)) : null,
      numeric_tokens_total: numericTokensTotal,
      numeric_tokens_matched: numericTokensMatched,
      complete_answer_cases: completeAnswerCases,
      complete_answer_rate: answerable.length ? Number((completeAnswerCases / answerable.length).toFixed(4)) : null,
      abstention_successes: successfulAbstentions,
      abstention_accuracy: expectedAbstentions ? Number((successfulAbstentions / expectedAbstentions).toFixed(4)) : null,
      cases_with_citations: casesWithCitations,
      cases_with_citations_rate: cases.length ? Number((casesWithCitations / cases.length).toFixed(4)) : null,
      citations_supported_by_selected_evidence: citationsSupported,
      average_elapsed_seconds: cases.length ? Number((elapsedTotal / cases.length).toFixed(3)) : null,
    },
    limitations: [
      "Key-fact matching requires all content tokens to appear in the answer but ignores their order; it is a deterministic diagnostic, not a complete semantic correctness judgment.",
      "Provisional structured tables are deliberately labelled unvalidated in selected evidence.",
      "Graph-derived values are approximate visual readings and need a separately documented tolerance.",
      "Blind Test v2 is not included or used for tuning.",
    ],
    per_case: perCase,
  };

  const outFile = process.env.REPORT_OUT_NAME?.trim() || "live_answer_benchmark_dev_v3.json";
  const reportPath = path.join(process.cwd(), "reports", path.basename(outFile));
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ report_path: path.relative(process.cwd(), reportPath), requested_model: requestedModel, models_used: modelsUsed, fallback_cases_count: fallbackCasesCount, ...report.metrics }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
