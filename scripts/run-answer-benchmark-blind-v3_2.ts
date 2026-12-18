import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { EvidenceStore } from "../server/evidenceStore";
import { isGeminiConfigured, resolveConfiguredTextModel } from "../server/geminiClient";
import { RagPipeline } from "../server/ragPipeline";
import { HybridRetriever } from "../server/retrieval";

import { evaluateAnswerCase, type AnswerEvalCase } from "../server/answerEvaluator";

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[₀₁₂₃₄₅₆₇₈₉]/g, (digit) => String("₀₁₂₃₄₅₆₇₈₉".indexOf(digit)))
    .replace(/[‐‑‒–—−]/g, "-")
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
  const datasetFile = "evaluation_dataset_blind_v3_2.json";
  const datasetBytes = fs.readFileSync(datasetFile);
  const actualDatasetSha256 = createHash("sha256").update(datasetBytes).digest("hex");
  const expectedDatasetSha256 = "c44ceab077e84161caaea783ec3fdf91a87bcf1f1df51b50f40c9c960c7a704f";
  if (actualDatasetSha256 !== expectedDatasetSha256) {
    throw new Error(`Frozen Blind v3.2 dataset SHA-256 mismatch: expected ${expectedDatasetSha256}, got ${actualDatasetSha256}.`);
  }
  const dataset = JSON.parse(datasetBytes.toString("utf8"));
  if (dataset.dataset_version !== "blind-v3.2" || !Array.isArray(dataset.cases)) {
    throw new Error("Blind v3.2 answer benchmark must load evaluation_dataset_blind_v3_2.json (blind-v3.2).");
  }
  const cases = dataset.cases as AnswerEvalCase[];
  const cloudConfigured = isGeminiConfigured();
  if (!cloudConfigured) {
    throw new Error("Frozen Blind v3.2 requires the GEMINI_API_KEY GitHub Actions secret; local extractive fallback is diagnostic only.");
  }
  if (process.env.RUN_CLOUD_ANSWER_BENCHMARK !== "1") {
    throw new Error("GEMINI_API_KEY is configured. Set RUN_CLOUD_ANSWER_BENCHMARK=1 to explicitly allow cloud generation for Blind Test v3.2.");
  }

  const store = new EvidenceStore();
  await store.ingestBaseCorpusPdfs();
  const retriever = new HybridRetriever(store);
  const embeddingStatus = retriever.getEmbeddingStatus();
  if (process.env.REQUIRE_GEMINI_EMBEDDINGS === "1" && embeddingStatus.coverage_ratio !== 1) {
    throw new Error(`Gemini Embedding 2 coverage must be 100%; current coverage is ${embeddingStatus.coverage_ratio}.`);
  }
  const pipeline = new RagPipeline(store, retriever);

  const requestedModel = resolveConfiguredTextModel(process.env.GEMINI_MODEL_OVERRIDE);
  const allowFallback = process.env.ALLOW_MODEL_FALLBACK === "1";
  const useLlmRerank = process.env.DISABLE_LLM_RERANK === "1" ? false : undefined;
  const delayMs = Math.max(0, Number(process.env.BENCHMARK_DELAY_MS ?? 1500));
  const modelsUsed: Record<string, number> = {};
  const rerankerModelsUsed: Record<string, number> = {};
  const judgeModelsUsed: Record<string, number> = {};
  let fallbackCasesCount = 0;

  const perCase = [];
  const evalResults = [];
  let matchedFacts = 0;
  let totalFacts = 0;
  let completeAnswerCases = 0;
  let expectedAbstentions = 0;
  let successfulAbstentions = 0;
  let citationsSupported = 0;
  let casesWithCitations = 0;
  let elapsedTotal = 0;

  for (let i = 0; i < cases.length; i++) {
    const item = cases[i];
    if (i > 0 && delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
    const result = await pipeline.answerQuestion(item.question, {
      topBlocks: 12,
      topTables: 4,
      minRelevanceScore: 0.22,
      runSemanticJudge: process.env.RUN_SEMANTIC_JUDGE === "1",
      model: requestedModel,
      allowFallback,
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
    const evalCase = evaluateAnswerCase(item, answer, {
      elapsed_seconds: result.elapsed_seconds,
      generation_method: result.generation_method,
      verification_status: result.verification?.overall_status ?? null,
    });
    evalResults.push(evalCase);

    const normalizedAnswer = normalize(answer);
    const facts = (item.key_facts ?? []) as string[];
    const matched = facts.filter((fact) => matchesFact(fact, normalizedAnswer));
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
      application_stratum: item.application_stratum ?? "unassigned",
      expected_behavior: item.expected_behavior,
      generation_method: result.generation_method,
      model: result.model,
      requested_model: result.requested_model ?? requestedModel,
      fallback_used: Boolean(result.fallback_used),
      fallback_reason: result.fallback_reason ?? null,
      retry_count: result.retry_count ?? 0,
      reranker_model: result.reranker_model ?? null,
      judge_model: result.judge_model ?? null,
      elapsed_seconds: result.elapsed_seconds,
      key_facts: facts,
      matched_key_facts: matched,
      abstained: isActualAbstain,
      citation_precision: evalCase.citation_precision,
      citation_recall: evalCase.citation_recall,
      table_assertion_accuracy: evalCase.table_assertion_accuracy,
      citations: citation,
      verification: result.verification,
      answer,
    });
    console.log(`[${item.id}] ${result.generation_method} (${result.model}${result.fallback_used ? ", fallback" : ""}); facts ${matched.length}/${facts.length}; citP=${evalCase.citation_precision}; citR=${evalCase.citation_recall}`);
  }

  const answerable = cases.filter((item) => item.expected_behavior === "answer");
  const answerEval = evalResults.filter((item) => item.expected_behavior === "answer");
  const meanOf = (vals: Array<number | null>) => {
    const valid = vals.filter((v): v is number => v !== null && Number.isFinite(v));
    return valid.length ? Number((valid.reduce((s, v) => s + v, 0) / valid.length).toFixed(4)) : null;
  };
  const perStratum = Array.from(new Set(cases.map((item) => item.application_stratum ?? "unassigned"))).map((stratum) => {
    const groupCases = cases.filter((item) => (item.application_stratum ?? "unassigned") === stratum);
    const groupIds = new Set(groupCases.map((item) => item.id));
    const groupEval = evalResults.filter((item) => groupIds.has(item.id));
    const groupAnswers = groupEval.filter((item) => item.expected_behavior === "answer");
    const groupAbstentions = groupEval.filter((item) => item.expected_behavior === "abstain");
    const groupPerCase = perCase.filter((item) => groupIds.has(item.id));
    const groupFacts = groupPerCase.flatMap((item) => item.key_facts);
    const groupMatchedFacts = groupPerCase.flatMap((item) => item.matched_key_facts);
    const complete = groupPerCase.filter((item) => item.expected_behavior === "answer" && item.key_facts.length > 0 && item.matched_key_facts.length === item.key_facts.length).length;
    return {
      application_stratum: stratum,
      cases_total: groupCases.length,
      answerable_cases: groupAnswers.length,
      abstention_cases: groupAbstentions.length,
      key_fact_token_coverage: groupFacts.length ? Number((groupMatchedFacts.length / groupFacts.length).toFixed(4)) : null,
      strict_key_fact_coverage: meanOf(groupAnswers.map((item) => item.key_fact_coverage)),
      numeric_fact_accuracy: meanOf(groupAnswers.map((item) => item.numeric_fact_accuracy)),
      unit_preservation: meanOf(groupAnswers.map((item) => item.unit_preservation)),
      citation_precision: meanOf(groupAnswers.map((item) => item.citation_precision)),
      citation_recall: meanOf(groupAnswers.map((item) => item.citation_recall)),
      table_assertion_accuracy: meanOf(groupAnswers.map((item) => item.table_assertion_accuracy)),
      complete_answer_rate: groupAnswers.length ? Number((complete / groupAnswers.length).toFixed(4)) : null,
      abstention_accuracy: groupAbstentions.length ? Number((groupAbstentions.filter((item) => item.correct_abstention).length / groupAbstentions.length).toFixed(4)) : null,
      mean_elapsed_seconds: groupEval.length ? Number((groupEval.reduce((sum, item) => sum + item.elapsed_seconds, 0) / groupEval.length).toFixed(3)) : null,
    };
  });

  const report = {
    created_at: new Date().toISOString(),
    dataset_file: datasetFile,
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
    fallback_cases_count: fallbackCasesCount,
    embedding_status: embeddingStatus,
    semantic_judge_enabled: process.env.RUN_SEMANTIC_JUDGE === "1",
    per_stratum: perStratum,
    metrics: {
      key_fact_token_coverage: totalFacts ? Number((matchedFacts / totalFacts).toFixed(4)) : null,
      strict_key_fact_coverage: meanOf(answerEval.map((r) => r.key_fact_coverage)),
      table_assertion_accuracy: meanOf(answerEval.map((r) => r.table_assertion_accuracy)),
      mean_citation_precision: meanOf(answerEval.map((r) => r.citation_precision)),
      mean_citation_recall: meanOf(answerEval.map((r) => r.citation_recall)),
      complete_answer_cases: completeAnswerCases,
      complete_answer_rate: answerable.length ? Number((completeAnswerCases / answerable.length).toFixed(4)) : null,
      abstention_successes: successfulAbstentions,
      abstention_accuracy: expectedAbstentions ? Number((successfulAbstentions / expectedAbstentions).toFixed(4)) : null,
      cases_with_citations_rate: cases.length ? Number((casesWithCitations / cases.length).toFixed(4)) : null,
      citations_supported_rate: cases.length ? Number((citationsSupported / cases.length).toFixed(4)) : null,
      average_elapsed_seconds: cases.length ? Number((elapsedTotal / cases.length).toFixed(3)) : null,
    },
    per_case: perCase,
  };

  const outFile = process.env.REPORT_OUT_NAME?.trim() || "live_answer_benchmark_blind_v3_2.json";
  const reportPath = path.join(process.cwd(), "reports", path.basename(outFile));
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ report_path: path.relative(process.cwd(), reportPath), requested_model: requestedModel, models_used: modelsUsed, fallback_cases_count: fallbackCasesCount, ...report.metrics }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
