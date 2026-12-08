import fs from "node:fs";
import path from "node:path";
import { EvidenceStore } from "../server/evidenceStore";
import { isGeminiConfigured } from "../server/geminiClient";
import { RagPipeline } from "../server/ragPipeline";
import { HybridRetriever } from "../server/retrieval";
import { aggregateCitationMetrics, auditBlindDatasetIsolation } from "../server/evaluator";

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

function citationAudit(
  answer: string,
  selected: Array<{ source_id: string; page_pdf: number; table_id?: string }>,
  goldPages: Array<{ source_id: string; page_pdf: number }>,
) {
  const regex = /\[([A-Z]\d+),\s*PDF\s*p\.\s*(\d+)(?:,\s*(Table\s*\d+))?\]/gi;
  const refs = Array.from(answer.matchAll(regex), (match) => ({
    source_id: match[1].toUpperCase(),
    page_pdf: Number(match[2]),
    table_id: match[3]?.replace(/\s+/g, " ").toLowerCase() ?? null,
  }));
  const isSamePage = (
    left: { source_id: string; page_pdf: number },
    right: { source_id: string; page_pdf: number },
  ) => left.source_id.toUpperCase() === right.source_id.toUpperCase() &&
    Number(left.page_pdf) === Number(right.page_pdf);
  const unsupported = refs.filter((ref) => !selected.some((block) =>
    isSamePage(ref, block) &&
    (!ref.table_id || block.table_id?.replace(/\s+/g, " ").toLowerCase() === ref.table_id)
  ));
  const goldPagesUnique = Array.from(new Map(
    goldPages.map((page) => [`${page.source_id.toUpperCase()}:${Number(page.page_pdf)}`, page]),
  ).values());
  const goldMatches = refs.filter((ref) => goldPagesUnique.some((page) => isSamePage(ref, page)));
  const uniqueGoldPageMatches = new Set(goldMatches.map((ref) => `${ref.source_id}:${ref.page_pdf}`));
  const uniqueCitedPages = new Set(refs.map((ref) => `${ref.source_id}:${ref.page_pdf}`));
  return {
    citation_count: refs.length,
    gold_page_count: goldPagesUnique.length,
    gold_citation_matches: goldMatches.length,
    unique_gold_page_matches: uniqueGoldPageMatches.size,
    unique_cited_page_count: uniqueCitedPages.size,
    gold_citation_precision: refs.length ? Number((goldMatches.length / refs.length).toFixed(4)) : null,
    gold_citation_recall: goldPagesUnique.length ? Number((new Set(goldMatches.map((ref) => `${ref.source_id}:${ref.page_pdf}`)).size / goldPagesUnique.length).toFixed(4)) : null,
    citations_supported_by_selected_evidence: refs.length > 0 && unsupported.length === 0,
    unsupported_citations: unsupported,
  };
}

async function main() {
  process.env.RAG_DISABLE_MULTIMODAL_INGESTION = "1";
  const datasetFile = "evaluation_dataset_blind_v3.json";
  const dataset = JSON.parse(fs.readFileSync(datasetFile, "utf8"));
  if (dataset.dataset_version !== "blind-v3.1" || !Array.isArray(dataset.cases)) {
    throw new Error("Blind v3.1 answer benchmark must load evaluation_dataset_blind_v3.json.");
  }
  const cases = dataset.cases;
  const answerCount = cases.filter((item: { expected_behavior: string }) => item.expected_behavior === "answer").length;
  const abstainCount = cases.filter((item: { expected_behavior: string }) => item.expected_behavior === "abstain").length;
  if (cases.length !== 12 || answerCount !== 10 || abstainCount !== 2 || cases.some((item: { split: string }) => item.split !== "blind_test")) {
    throw new Error(`Unexpected Blind Test v3.1 composition: cases=${cases.length}, answer=${answerCount}, abstain=${abstainCount}.`);
  }
  const auditedV2 = JSON.parse(fs.readFileSync("evaluation_dataset_v2.json", "utf8"));
  const devV3 = JSON.parse(fs.readFileSync("evaluation_dataset_v3.json", "utf8"));
  const isolation = auditBlindDatasetIsolation(cases, [
    { name: "Audited v2", cases: auditedV2.cases },
    { name: "Dev v3", cases: devV3.cases },
  ]);
  if (!isolation.passed) {
    throw new Error(`Blind Test v3.1 isolation check failed: ${JSON.stringify(isolation)}`);
  }
  const cloudConfigured = isGeminiConfigured();
  if (cloudConfigured && process.env.RUN_CLOUD_ANSWER_BENCHMARK !== "1") {
    throw new Error("GEMINI_API_KEY is configured. Set RUN_CLOUD_ANSWER_BENCHMARK=1 to explicitly allow cloud generation for Blind Test v3.");
  }

  const store = new EvidenceStore();
  await store.ingestBaseCorpusPdfs();
  const retriever = new HybridRetriever(store);
  const embeddingStatus = retriever.getEmbeddingStatus();
  const pipeline = new RagPipeline(store, retriever);

  const perCase = [];
  let matchedFacts = 0;
  let totalFacts = 0;
  let completeAnswerCases = 0;
  let expectedAbstentions = 0;
  let successfulAbstentions = 0;
  let citationsSupported = 0;
  let casesWithCitations = 0;
  let elapsedTotal = 0;
  let falseAnswers = 0;
  let answerableRefusals = 0;
  let numericTokensTotal = 0;
  let numericTokensMatched = 0;
  let emittedCitations = 0;
  let goldCitationMatches = 0;
  let expectedGoldPages = 0;
  let uniqueGoldPageMatches = 0;
  let uniqueCitedPages = 0;

  for (const item of cases) {
    const result = await pipeline.answerQuestion(item.question, {
      topBlocks: 12,
      topTables: 4,
      minRelevanceScore: 0.22,
      runSemanticJudge: false,
    });
    const answer = result.answer ?? "";
    const normalizedAnswer = normalize(answer);
    const facts = (item.key_facts ?? []) as string[];
    const matched = facts.filter((fact) => matchesFact(fact, normalizedAnswer));
    const numericTokens = Array.from(new Set(facts.flatMap((fact) => fact.match(/(?<![a-z])\d+(?:\.\d+)?/gi) ?? [])));
    const matchedNumericTokens = numericTokens.filter((token) => normalizedAnswer.includes(normalize(token)));
    numericTokensTotal += numericTokens.length;
    numericTokensMatched += matchedNumericTokens.length;
    const citation = citationAudit(answer, result.manifest.selected_blocks, item.gold_pages ?? []);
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
      else falseAnswers += 1;
    } else if (isActualAbstain) {
      answerableRefusals += 1;
    }
    emittedCitations += citation.citation_count;
    goldCitationMatches += citation.gold_citation_matches;
    expectedGoldPages += citation.gold_page_count;
    uniqueGoldPageMatches += citation.unique_gold_page_matches;
    uniqueCitedPages += citation.unique_cited_page_count;
    if (citation.citation_count > 0) casesWithCitations += 1;
    if (citation.citations_supported_by_selected_evidence) citationsSupported += 1;
    elapsedTotal += result.elapsed_seconds;

    perCase.push({
      id: item.id,
      split: item.split,
      expected_behavior: item.expected_behavior,
      generation_method: result.generation_method,
      model: result.model,
      elapsed_seconds: result.elapsed_seconds,
      key_facts: facts,
      matched_key_facts: matched,
      numeric_tokens: numericTokens,
      matched_numeric_tokens: matchedNumericTokens,
      abstained: isActualAbstain,
      citations: citation,
      answer,
    });
    console.log(`[${item.id}] ${result.generation_method}; facts ${matched.length}/${facts.length}; citations ${citation.citation_count}`);
  }

  const answerable = cases.filter((item: { expected_behavior: string }) => item.expected_behavior === "answer");
  const report = {
    created_at: new Date().toISOString(),
    dataset_file: datasetFile,
    dataset_version: dataset.dataset_version,
    cases_total: cases.length,
    answerable_cases: answerable.length,
    abstention_cases: expectedAbstentions,
    generation_backend: cloudConfigured ? "Gemini cloud" : "local extractive fallback",
    embedding_status: embeddingStatus,
    isolation_audit: isolation,
    metrics: {
      key_fact_token_coverage: totalFacts ? Number((matchedFacts / totalFacts).toFixed(4)) : null,
      complete_answer_cases: completeAnswerCases,
      complete_answer_rate: answerable.length ? Number((completeAnswerCases / answerable.length).toFixed(4)) : null,
      abstention_successes: successfulAbstentions,
      abstention_accuracy: expectedAbstentions ? Number((successfulAbstentions / expectedAbstentions).toFixed(4)) : null,
      false_answer_rate: expectedAbstentions ? Number((falseAnswers / expectedAbstentions).toFixed(4)) : null,
      answerable_refusal_rate: answerable.length ? Number((answerableRefusals / answerable.length).toFixed(4)) : null,
      numeric_fact_token_accuracy: numericTokensTotal ? Number((numericTokensMatched / numericTokensTotal).toFixed(4)) : null,
      ...aggregateCitationMetrics(perCase.map((item, index) => ({
        citation_count: item.citations.citation_count,
        gold_citation_matches: item.citations.gold_citation_matches,
        gold_page_count: item.citations.gold_page_count,
        unique_cited_page_count: item.citations.unique_cited_page_count,
        unique_gold_page_matches: item.citations.unique_gold_page_matches,
      }))),
      citation_recall_unique_gold_pages: expectedGoldPages ? Number((uniqueGoldPageMatches / expectedGoldPages).toFixed(4)) : null,
      citation_supported_cases_rate: cases.length ? Number((citationsSupported / cases.length).toFixed(4)) : null,
      cases_with_citations_rate: cases.length ? Number((casesWithCitations / cases.length).toFixed(4)) : null,
      average_elapsed_seconds: cases.length ? Number((elapsedTotal / cases.length).toFixed(3)) : null,
    },
    per_case: perCase,
  };

  const reportPath = path.join(process.cwd(), "reports", "live_answer_benchmark_blind_v3.json");
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ report_path: path.relative(process.cwd(), reportPath), ...report.metrics }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
