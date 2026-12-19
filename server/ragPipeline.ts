import {
  generateGroundedTextDetailed,
  isGeminiConfigured,
  resolveConfiguredTextModel,
  ThinkingLevel,
} from "./geminiClient";
import type { EvidenceBlock, EvidenceStore } from "./evidenceStore";
import { type BlockSearchHit, HybridRetriever } from "./retrieval";
import { expandGeneralScientificQuery, normalizeForIndexing, splitReadableEvidenceSentences, tokenizeNormalized } from "./textNormalization";
import { type VerificationReport, verifyGroundedAnswer } from "./verifier";

export interface SelectedEvidenceItem {
  block_id: string;
  block_type: EvidenceBlock["block_type"];
  source_id: string;
  page_pdf: number;
  file_name: string;
  section_title: string;
  title: string;
  table_id?: string;
  table_key?: string;
  figure_id?: string;
  rank: number;
  rrf_score: number;
  rerank_score: number;
  rerank_reason?: string;
  bm25_rank: number | null;
  semantic_rank: number | null;
  validation_passed?: boolean | null;
  quality_status?: string;
  document_role: string;
  snippet: string;
  full_text: string;
  markdown?: string;
}

export type PipelineMode =
  | "clean_hybrid_reranked"
  | "papers_manual_reranked"
  | "simple_langchain_rag"
  | "legacy_baseline"
  | "simple_raw_bm25";

export interface PipelineEvidenceManifest {
  query: string;
  pipeline_mode: PipelineMode;
  semantic_backend: string;
  reranker_backend: string;
  reranker_model?: string | null;
  reranker_fallback_used?: boolean;
  reranker_fallback_reason?: string | null;
  reranker_retry_count?: number;
  bridged_terms: string[];
  selected_blocks: SelectedEvidenceItem[];
  rejected_tables_count: number;
  context_chars: number;
}

export interface RagAnswerResult {
  question: string;
  generation_method:
    | "cloud_llm"
    | "extractive_evidence_synthesis"
    | "context_only"
    | "abstention_low_relevance"
    | "abstention_unsupported_entity";
  model: string;
  requested_model?: string;
  fallback_used?: boolean;
  fallback_reason?: string | null;
  retry_count?: number;
  reranker_model?: string | null;
  judge_model?: string | null;
  elapsed_seconds: number;
  answer: string | null;
  verification: VerificationReport | null;
  correction_attempts?: number;
  manifest: PipelineEvidenceManifest;
  context_markdown: string;
  notices: string[];
}

export interface TableQueryIntent {
  explicitTable: boolean;
  explicitTableNumber: string | null;
  wantsFigureOnly: boolean;
  wantsQuantitativeTable: boolean;
}

/**
 * Classifies whether a question can benefit from structured table evidence
 * using general scientific intents (composition, conditions, comparisons, properties)
 * instead of requiring the literal word "table" / "таблица".
 */
export function classifyTableQueryIntent(query: string): TableQueryIntent {
  const explicitTable = /таблиц|table|\brow\b|\bcolumn\b|строк[а-я]*|столбц[а-я]*/i.test(query);
  const explicitTableNumber = query.match(/(?:таблиц[а-я]*|table)\s*(\d+)/i)?.[1] ?? null;
  const mentionsFigure = /рисунк|figure|\bfig\.?\s*\d|график|\bplot\b|\bchart\b/i.test(query);
  const wantsFigureOnly = mentionsFigure && !explicitTable;

  const wantsQuantitativeTable =
    !wantsFigureOnly &&
    /состав|концентрац|composition|concentration|surrogate|модельн.*(?:смес|газ)|feed|inlet|light.?off|t\s*50|t\s*90|t\s*10|bet|xrf|tem|sbet|surface\s*area|удельн.*поверх|размер\s*частиц|particle\s*size|сравни|compare|comparison|разниц|difference|изменен|change|lowest|highest|minimum|maximum|самая\s+(?:низк|высок)|самый\s+(?:низк|высок)|свеж.*отработан|fresh.*spent|констант[а-я]*\s+скорост|rate\s+constant|загрузк|loading|расход|flow\s*rate|давлен|pressure|ppm|wt\.?%|vol\.?%|мас\.%|об\.%|м²\/г|m2\/g|мл\/мин|ml\/min|°c|℃/i.test(
      query
    );

  return {
    explicitTable,
    explicitTableNumber,
    wantsFigureOnly,
    wantsQuantitativeTable,
  };
}

function scoreTableCandidate(
  query: string,
  queryTokens: string[],
  hit: BlockSearchHit,
  intent: TableQueryIntent
): number {
  const block = hit.block;
  const headersText = block.structured_rows?.headers.join(" ") ?? "";
  const cellsText = block.structured_rows?.rows.flat().join(" ") ?? "";
  const fullContent = normalizeForIndexing(`${block.table_id ?? ""} ${block.title} ${headersText} ${cellsText} ${block.text}`).toLowerCase();
  const headerAndTitle = normalizeForIndexing(`${block.title} ${headersText}`).toLowerCase();
  const tableIdNorm = (block.table_id ?? "").toLowerCase();

  let score = hit.rerank_score * 10;

  if (intent.explicitTableNumber) {
    const exactMatch = new RegExp(`(?:table\\s*${intent.explicitTableNumber}|таблиц[а-я]*\\s*${intent.explicitTableNumber})\\b`, "i").test(tableIdNorm);
    if (exactMatch) score += 100;
  }

  // Generic token overlap with table headers/title and full cell contents
  const headerTokenSet = new Set(tokenizeNormalized(headerAndTitle));
  const contentTokenSet = new Set(tokenizeNormalized(fullContent));
  const uniqueTokens = Array.from(new Set(queryTokens)).filter((t) => t.length >= 2);
  let headerOverlap = 0;
  let contentOverlap = 0;
  for (const tok of uniqueTokens) {
    if (headerTokenSet.has(tok)) headerOverlap++;
    if (contentTokenSet.has(tok)) contentOverlap++;
  }
  const denominator = Math.max(1, Math.min(uniqueTokens.length, 8));
  score += (headerOverlap / denominator) * 18;
  score += (contentOverlap / denominator) * 12;

  // Generic numeric condition match (skip bare table numbers like "Table 1")
  const strippedQuery = query.replace(/(?:таблиц[а-я]*|table|fig\.?|figure|рисунк[а-я]*)\s*\d+[a-z]?/gi, " ");
  const queryNumbers = Array.from(new Set(strippedQuery.match(/\b\d+(?:[.,]\d+)?\b/g) ?? []))
    .map((n) => n.replace(",", "."));
  let numHits = 0;
  for (const num of queryNumbers) {
    const esc = num.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(?<![0-9.])${esc}(?![0-9.])`).test(fullContent)) {
      numHits++;
    }
  }
  if (queryNumbers.length > 0) {
    score += (numHits / queryNumbers.length) * 16;
  }

  // Require structured row data for implicit table selection to prefer clean tables
  if (block.structured_rows && block.structured_rows.rows.length > 0) {
    score += 3;
  }

  return Number(score.toFixed(4));
}

export class RagPipeline {
  private store: EvidenceStore;
  private retriever: HybridRetriever;

  constructor(store: EvidenceStore, retriever: HybridRetriever) {
    this.store = store;
    this.retriever = retriever;
  }

  private resolveSourceIntent(query: string): Set<string> {
    const tokenize = (value: string) =>
      new Set((value.toLowerCase().match(/[a-zа-яё0-9]+/gi) || []).filter((token) => token.length >= 4));
    const queryTokens = tokenize(query);
    const explicitIds = new Set((query.match(/\bA\d{2}\b/gi) || []).map((value) => value.toUpperCase()));
    const queryYears = (query.match(/\b(?:19|20)\d{2}\b/g) || []).map(Number);
    const stopWords = new Set(["with", "from", "into", "over", "under", "using", "study", "paper", "article", "research", "combustion", "catalytic", "hydrogen", "sofc"]);
    const matched = new Set<string>();
    for (const source of this.store.sources) {
      if (explicitIds.has(source.source_id.toUpperCase())) {
        matched.add(source.source_id);
        continue;
      }
      if (queryYears.length > 0 && !queryYears.includes(Number(source.year))) continue;
      const authorTokens = tokenize(source.authors || "");
      const titleTokens = tokenize(source.title || "");
      const authorMatch = Array.from(authorTokens).some((token) => queryTokens.has(token));
      const distinctiveTitleTokens = Array.from(titleTokens).filter((token) => !stopWords.has(token));
      const titleOverlap = distinctiveTitleTokens.filter((token) => queryTokens.has(token)).length;
      if (authorMatch || titleOverlap >= 3) matched.add(source.source_id);
    }
    return matched;
  }

  public async buildFocusedContext(
    query: string,
    options: {
      topBlocks?: number;
      topTables?: number;
      mode?: PipelineMode;
      minRelevanceScore?: number;
      model?: string;
      allowFallback?: boolean;
      useLlmRerank?: boolean;
    } = {}
  ): Promise<{
    contextMarkdown: string;
    selectedBlocks: EvidenceBlock[];
    manifest: PipelineEvidenceManifest;
  }> {
    const mode = options.mode ?? "clean_hybrid_reranked";
    const topBlocks = Math.max(1, Math.min(16, options.topBlocks ?? 10));
    const topTables = Math.max(0, Math.min(6, options.topTables ?? 1));

    if (mode === "legacy_baseline" || mode === "simple_raw_bm25") {
      const legacyPages =
        mode === "simple_raw_bm25"
          ? this.retriever.rankRawPageBm25(query, topBlocks)
          : this.retriever.rankLegacyOverfittedBm25(query, topBlocks);
      const selected: EvidenceBlock[] = [];
      const manifestItems: SelectedEvidenceItem[] = [];
      const lines: string[] = [
        mode === "simple_raw_bm25"
          ? "# Контекст (Simple RAG Baseline: raw BM25 по страницам)"
          : "# Контекст (Legacy Baseline: постраничный BM25 с 39 правилами)",
        "",
        `Вопрос: ${query}`,
        "",
      ];

      legacyPages.forEach((lp, idx) => {
        const pageRec = this.store.pages.get(`${lp.source_id}:${lp.page_pdf}`);
        if (!pageRec) return;
        const syntheticBlock: EvidenceBlock = {
          block_id: lp.chunk_id,
          content_hash: "",
          block_type: "text_chunk",
          source_id: lp.source_id,
          file_name: lp.file_name,
          page_pdf: lp.page_pdf,
          section_title: "Полная страница (legacy)",
          title: `${lp.source_id} · PDF p. ${lp.page_pdf}`,
          text: pageRec.text,
          normalized_text: pageRec.text,
          document_role: "corpus",
          is_user_uploaded: false,
        };
        selected.push(syntheticBlock);
        manifestItems.push({
          block_id: syntheticBlock.block_id,
          block_type: "text_chunk",
          source_id: lp.source_id,
          page_pdf: lp.page_pdf,
          file_name: lp.file_name,
          section_title: syntheticBlock.section_title,
          title: syntheticBlock.title,
          rank: idx + 1,
          rrf_score: lp.score,
          rerank_score: 0,
          bm25_rank: lp.rank,
          semantic_rank: null,
          document_role: "corpus",
          snippet: lp.text.slice(0, 320),
          full_text: pageRec.text,
        });
        lines.push(`### [${lp.source_id}, PDF p. ${lp.page_pdf}]`, "", pageRec.text, "");
      });

      const contextMarkdown = lines.join("\n");
      return {
        contextMarkdown,
        selectedBlocks: selected,
        manifest: {
          query,
          pipeline_mode: mode,
          semantic_backend: "none",
          reranker_backend: "none",
          bridged_terms: [],
          selected_blocks: manifestItems,
          rejected_tables_count: 0,
          context_chars: contextMarkdown.length,
        },
      };
    }

    // Clean Hybrid v2 / Teacher Baselines (simple_langchain_rag, papers_manual_reranked)
    const isLangChainStyle = mode === "simple_langchain_rag";
    const isPapersManualReranked = mode === "papers_manual_reranked";
    const sourceIntent = isLangChainStyle ? new Set<string>() : this.resolveSourceIntent(query);
    const allowLlmRerank =
      typeof options.useLlmRerank === "boolean"
        ? options.useLlmRerank
        : process.env.DISABLE_LLM_RERANK !== "1";
    const searchOut = await this.retriever.searchHybridBlocks(query, {
      topK: Math.max(topBlocks + 4, 12),
      sourceIds: sourceIntent.size === 1 ? Array.from(sourceIntent) : undefined,
      useBm25Channel: !isLangChainStyle,
      useSemanticChannel: true,
      allowLocalSemanticFallback: isLangChainStyle,
      disableQueryBridge: isLangChainStyle,
      rerankMode: isLangChainStyle ? "none" : "deterministic",
      useLlmRerank: allowLlmRerank && !isLangChainStyle && !isPapersManualReranked && isGeminiConfigured() && sourceIntent.size !== 1,
      useGeminiEmbeddings: true,
      blockTypes: isLangChainStyle ? ["text_chunk"] : isPapersManualReranked ? ["text_chunk", "figure_caption"] : undefined,
      minRelevanceScore: isLangChainStyle ? 0.1 : (options.minRelevanceScore ?? 0.22),
      model: options.model,
      allowFallback: options.allowFallback,
    });

    const chosenMap = new Map<string, BlockSearchHit>();

    // Keep tables out of the general text/figure pool: otherwise unrelated tables
    // can enter every answer and dilute citations. Add tables only for table-oriented questions.
    const passingHits = searchOut.hits.filter(
      (h) => h.passed_gate && h.block.block_type !== "table"
    );
    for (const h of passingHits) {
      if (chosenMap.size >= topBlocks) break;
      chosenMap.set(h.block.block_id, h);
    }

    const tableIntent = classifyTableQueryIntent(query);
    const shouldQueryTables =
      !isLangChainStyle &&
      !isPapersManualReranked &&
      topTables > 0 &&
      (tableIntent.explicitTable || tableIntent.wantsQuantitativeTable);
    let addedTables = 0;
    if (shouldQueryTables) {
      const { tokens: expandedQueryTokens } = expandGeneralScientificQuery(query);
      const strippedQueryNums = Array.from(
        new Set(
          query
            .replace(/(?:таблиц[а-я]*|table|fig\.?|figure|рисунк[а-я]*)\s*\d+[a-z]?/gi, " ")
            .match(/\b\d+(?:[.,]\d+)?\b/g) ?? []
        )
      ).map((n) => n.replace(",", "."));
      const requestedSample =
        query.match(/(\d+(?:\.\d+)?\s*(?:pt|pd|rh|ru|ni|fe|cu|co)\s*\/\s*[a-z0-9-]+)/i)?.[1]?.replace(/\s+/g, "").toLowerCase() ?? null;

      const rankedTables = [...searchOut.table_hits]
        .filter((hit) => {
          if (tableIntent.explicitTableNumber) {
            return new RegExp(`(?:table\\s*${tableIntent.explicitTableNumber}|таблиц[а-я]*\\s*${tableIntent.explicitTableNumber})\\b`, "i").test(
              hit.block.table_id ?? ""
            );
          }
          // When tables are auto-detected (no explicit "table" word), avoid pulling unrelated tables:
          // require meaningful overlap between query terms/numbers and table headers or structured cells.
          if (!tableIntent.explicitTable) {
            const headerAndCells = normalizeForIndexing(
              `${hit.block.title} ${hit.block.structured_rows?.headers.join(" ") ?? ""} ${hit.block.structured_rows?.rows.flat().join(" ") ?? ""} ${hit.block.text}`
            ).toLowerCase();
            const tokenSet = new Set(tokenizeNormalized(headerAndCells));
            const matchingTokens = expandedQueryTokens.filter((t) => t.length >= 2 && tokenSet.has(t));
            const matchingNums = strippedQueryNums.filter((n) =>
              new RegExp(`(?<![0-9.])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![0-9.])`).test(headerAndCells)
            );
            // If the question specifies an exact numeric coordinate/value set (like "x = 36 mm")
            // that is completely absent from the table, skip that table for implicit inclusion.
            if (strippedQueryNums.length > 0 && matchingNums.length === 0) {
              return false;
            }
            if (matchingTokens.length < 2) {
              return false;
            }
            if (requestedSample && !headerAndCells.replace(/\s+/g, "").includes(requestedSample)) {
              return false;
            }
          }
          return true;
        })
        .map((hit) => {
          let bonus = 0;
          const contentCompact = `${hit.block.text} ${hit.block.structured_rows?.rows.flat().join(" ") ?? ""}`.toLowerCase().replace(/\s+/g, "");
          if (requestedSample && contentCompact.includes(requestedSample)) bonus += 12;
          return { hit, score: scoreTableCandidate(query, expandedQueryTokens, hit, tableIntent) + bonus };
        })
        .filter((item) => tableIntent.explicitTable || item.score >= 11)
        .sort((a, b) => b.score - a.score);

      for (const { hit: th } of rankedTables) {
        if (addedTables >= topTables) break;
        if (!chosenMap.has(th.block.block_id)) {
          chosenMap.set(th.block.block_id, th);
          addedTables++;
        }
      }
    }

    const finalHits = Array.from(chosenMap.values()).sort(
      (a, b) => b.rerank_score - a.rerank_score
    );
    const rejectedTablesCount = Math.max(
      0,
      this.store.tableBlocks.length - finalHits.filter((h) => h.block.block_type === "table").length
    );

    const selectedBlocks = finalHits.map((h) => h.block);
    const manifestItems: SelectedEvidenceItem[] = finalHits.map((h, idx) => ({
      block_id: h.block.block_id,
      block_type: h.block.block_type,
      source_id: h.block.source_id,
      page_pdf: h.block.page_pdf,
      file_name: h.block.file_name,
      section_title: h.block.section_title,
      title: h.block.title,
      table_id: h.block.table_id,
      table_key: h.block.table_key,
      figure_id: h.block.figure_id,
      rank: idx + 1,
      rrf_score: h.rrf_score,
      rerank_score: h.rerank_score,
      rerank_reason: h.rerank_reason,
      bm25_rank: h.bm25_rank,
      semantic_rank: h.semantic_rank,
      validation_passed: h.block.validation_passed,
      quality_status: h.block.quality_status,
      document_role: h.block.document_role,
      snippet: h.block.text.slice(0, 340),
      full_text: h.block.text,
      markdown: h.block.markdown,
    }));

    const lines: string[] = [
      "# Фокусированный контекст доказательств (Clean Hybrid v2 + Reranker)",
      "",
      `## Вопрос: ${query}`,
      "",
    ];

    if (finalHits.length === 0) {
      lines.push("Релевантных фрагментов, прошедших порог релевантности, не найдено.", "");
    } else {
      const tableItems = finalHits.filter((item) => item.block.block_type === "table");
      const textItems = finalHits.filter((item) => item.block.block_type === "text_chunk");
      const figureItems = finalHits.filter((item) => item.block.block_type === "figure_caption");

      const appendSection = (heading: string, items: BlockSearchHit[]) => {
        if (items.length === 0) return;
        lines.push(`## ${heading}`, "");
        for (const item of items) {
          const b = item.block;
          const citeTag = b.table_id
            ? `[${b.source_id}, PDF p. ${b.page_pdf}, ${b.table_id}]`
            : `[${b.source_id}, PDF p. ${b.page_pdf}]`;
          lines.push(
            `### ${citeTag} (${b.block_type} · роль: ${b.document_role} · rerank: ${item.rerank_score.toFixed(3)})`,
            `Раздел/Заголовок: ${b.title}`,
            "",
            b.text,
            ""
          );
        }
      };

      appendSection("Структурированные таблицы", tableItems);
      appendSection("Текстовые фрагменты", textItems);
      appendSection("Подписи и данные графиков", figureItems);
    }

    lines.push(
      "## Правила доказательного синтеза",
      "- Опирайся исключительно на приведённые выше фрагменты.",
      "- Каждая фактическая строка и каждая строка таблицы ответа должна иметь точную ссылку вида [A01, PDF p. 9] или [A02, PDF p. 4, Table 2].",
      "- Точно сохраняй знаки <, >, ≥, ≤, ±, отрицательные знаки и единицы измерения (%, мас.%, ppm, °C, мл/мин, м²/г).",
      "- Не смешивай значения между разными статьями или катализаторами и не усредняй несопоставимые эксперименты.",
      "- Если сведений в контексте недостаточно для ответа (например, указанного вещества/катализатора нет в источниках), честно откажись от ответа."
    );

    const contextMarkdown = lines.join("\n");
    return {
      contextMarkdown,
      selectedBlocks,
      manifest: {
        query,
        pipeline_mode: mode,
        semantic_backend: searchOut.semantic_backend,
        reranker_backend: searchOut.reranker_backend,
        reranker_model: searchOut.reranker_model,
        reranker_fallback_used: searchOut.reranker_fallback_used,
        reranker_fallback_reason: searchOut.reranker_fallback_reason,
        reranker_retry_count: searchOut.reranker_retry_count,
        bridged_terms: searchOut.bridged_terms,
        selected_blocks: manifestItems,
        rejected_tables_count: rejectedTablesCount,
        context_chars: contextMarkdown.length,
      },
    };
  }

  private buildTableDerivedSummary(query: string, tables: EvidenceBlock[]): string[] {
    const summaries: string[] = [];
    const normalize = (value: string) =>
      value.toLowerCase().replace(/₂/g, "2").replace(/[−–—]/g, "-").replace(/\s+/g, " ").trim();
    const parseNumeric = (value: string): number | null => {
      const match = value.match(/[<>≤≥]?\s*-?\d+(?:[.,]\d+)?/);
      if (!match) return null;
      const numeric = Number(match[0].replace(/[<>≤≥\s]/g, "").replace(",", "."));
      return Number.isFinite(numeric) ? numeric : null;
    };

    for (const table of tables) {
      const structured = table.structured_rows;
      if (!structured || structured.headers.length === 0) continue;
      const headers = structured.headers.map(normalize);
      const rows = structured.rows;
      const sampleMatch = query.match(/(0\.\d+\s*pt\s*\/\s*[a-z-]+)/i);
      const targetSample = sampleMatch ? normalize(sampleMatch[1]).replace(/\s+/g, "") : null;
      const targetRow = targetSample
        ? rows.find((row) => normalize(row[0] ?? "").replace(/\s+/g, "").includes(targetSample))
        : null;

      if (targetRow && /изменен|разниц|change|difference/i.test(query)) {
        let firstIndex = -1;
        let secondIndex = -1;
        const asksCycleDelta =
          (/(?:цикл|cycle)\s*1/i.test(query) && /(?:цикл|cycle)\s*2/i.test(query)) ||
          (/первым/i.test(query) && /вторым/i.test(query));
        if (asksCycleDelta) {
          firstIndex = headers.findIndex((h) => /(?:цикл|cycle)\s*1/.test(h) && /1000/.test(h) && /4\s*%/.test(h));
          secondIndex = headers.findIndex((h) => /(?:цикл|cycle)\s*2/.test(h) && /1000/.test(h) && /4\s*%/.test(h));
        } else {
          firstIndex = headers.findIndex((h) => /200/.test(h) && /ml|мл/.test(h));
          secondIndex = headers.findIndex((h) => /600/.test(h) && /ml|мл/.test(h));
        }
        if (firstIndex >= 0 && secondIndex >= 0) {
          const first = parseNumeric(targetRow[firstIndex] ?? "");
          const second = parseNumeric(targetRow[secondIndex] ?? "");
          if (first !== null && second !== null) {
            const delta = Number((second - first).toFixed(4));
            const unit = /%/.test(targetRow[firstIndex] ?? "") && /%/.test(targetRow[secondIndex] ?? "")
              ? " процентных пунктов"
              : "";
            summaries.push(`Расчёт изменения: ${second} − ${first} = ${delta}${unit}.`);
          }
        }
      }

      if (/сам(?:ая|ый)\s+(?:низк|высок)|lowest|highest|minimum|maximum/i.test(query)) {
        const h2Index = headers.findIndex((h) => /h2/.test(h) && /light.?off/.test(h));
        if (h2Index >= 0) {
          const candidates = rows
            .map((row) => ({ catalyst: row[0] ?? "", value: row[h2Index] ?? "", numeric: parseNumeric(row[h2Index] ?? "") }))
            .filter((item) => item.catalyst && item.numeric !== null);
          if (candidates.length > 1) {
            candidates.sort((a, b) => (a.numeric ?? 0) - (b.numeric ?? 0));
            const lowest = candidates[0];
            const highest = candidates[candidates.length - 1];
            summaries.push(`Минимальная температура light-off H₂: ${lowest.catalyst} — ${lowest.value}. Максимальная: ${highest.catalyst} — ${highest.value}.`);
          }
        }
      }
    }
    return summaries;
  }

  private buildFlattenedTableSummary(query: string, blocks: EvidenceBlock[]): string[] {
    if (!/изменен|разниц|рассчитай|change|difference/i.test(query)) return [];
    if (!/200/.test(query) || !/600/.test(query)) return [];
    const sampleMatch = query.match(/(0\.\d+\s*pt\s*\/\s*[a-z-]+)/i);
    if (!sampleMatch) return [];
    const sample = sampleMatch[1].replace(/\s+/g, "").toLowerCase();

    for (const block of blocks) {
      if (block.block_type === "table") continue;
      const text = block.text.replace(/\s+/g, " ");
      if (!text.toLowerCase().includes(sampleMatch[1].toLowerCase()) || !/200/.test(text) || !/600/.test(text)) continue;
      const sampleIndex = text.toLowerCase().indexOf(sampleMatch[1].toLowerCase());
      const rowStart = sampleIndex + sampleMatch[1].length;
      const afterSample = text.slice(rowStart);
      const nextRow = afterSample.search(/\s+(?:0?\.\d+pt\/|1\.5pt\/)/i);
      const rowTail = afterSample.slice(0, nextRow >= 0 ? nextRow : 140);
      const values = Array.from(rowTail.matchAll(/-?\d+(?:[.,]\d+)?/g))
        .map((match) => Number(match[0].replace(",", ".")))
        .filter((value) => Number.isFinite(value));
      if (values.length < 2) continue;
      const first = values[0];
      const second = values[1];
      const delta = Number((second - first).toFixed(4));
      const detectedTableId = `${block.title} ${block.section_title} ${block.text}`.match(/\btable\s*\d+\b/i)?.[0] ?? "";
      const tableRef = block.table_id || detectedTableId ? `, ${block.table_id ?? detectedTableId}` : "";
      const citation = `[${block.source_id}, PDF p. ${block.page_pdf}${tableRef}]`;
      return [
        "Образец | Конверсия при 200 мл/мин | Конверсия при 600 мл/мин | Источник",
        "--- | --- | --- | ---",
        `${sampleMatch[1]} | ${first}% | ${second}% | ${citation}`,
        `Расчёт изменения: ${second} − ${first} = ${delta} процентных пунктов.`,
      ];
    }
    return [];
  }

  private buildFigureDerivedSummary(query: string, selectedBlocks: EvidenceBlock[]): string[] {
    if (!/figure|fig\.?|рисунк|график|plot|chart/i.test(query)) return [];
    const flow = query.match(/\b(\d+(?:\.\d+)?)\s*LPM\b/i)?.[1];
    const catalyst = query.match(/\b\d+(?:\.\d+)?%\s*(?:Pt|Pd)\s*\/\s*Al2O3\b/i)?.[0];
    const loadingClause = query.match(/(?:loadings?|загрузк[а-я]*)\s+(.+?\d+(?:\.\d+)?\s*g)\b/i)?.[1] ?? "";
    const loadings = Array.from(new Set((loadingClause.match(/\d+(?:\.\d+)?/g) ?? []).map(Number)));
    if (!flow || !catalyst || loadings.length === 0) return [];

    const normalize = (value: string) => value.toLowerCase().replace(/\s+/g, "").replaceAll("/", "");
    for (const block of selectedBlocks.filter((item) => item.block_type === "figure_caption" && item.quality_status === "provisional_digitized")) {
      const normalizedText = normalize(block.text);
      const catalystKey = normalize(catalyst);
      const results: string[] = [];
      for (const loading of loadings) {
        const seriesKey = `${catalystKey},${loading}g`.replace(".0g", "g");
        const start = normalizedText.indexOf(seriesKey);
        if (start < 0) continue;
        const nextSeries = normalizedText.indexOf("|", start);
        const seriesText = normalizedText.slice(start, nextSeries < 0 ? undefined : nextSeries);
        const value = seriesText.match(new RegExp("(?:^|;)" + flow + "lpm:([0-9]+(?:\\.[0-9]+)?)%", "i"))?.[1];
        if (value) results.push(`- Загрузка ${loading} г: примерно ${value}% конверсии H₂ при ${flow} LPM`);
      }
      if (results.length > 0) {
        return [
          `Значения приблизительно считаны с графика ${block.figure_id ?? ""}; это не точные табличные измерения. [${block.source_id}, PDF p. ${block.page_pdf}]`,
          ...results,
        ];
      }
    }
    return [];
  }

  private buildExtractiveFallback(query: string, selectedBlocks: EvidenceBlock[]): string {
    if (selectedBlocks.length === 0) {
      return "В предоставленных фрагментах корпуса недостаточно данных для достоверного ответа на этот вопрос.";
    }

    const { tokens } = expandGeneralScientificQuery(query);
    const querySet = new Set(tokens);
    const lines: string[] = [];
    const graphSummary = this.buildFigureDerivedSummary(query, selectedBlocks);
    if (graphSummary.length > 0) {
      return ["## Приблизительные значения с графика", "", ...graphSummary].join("\n");
    }

    const topTables = selectedBlocks.filter((b) => b.block_type === "table").slice(0, 2);
    for (const tbl of topTables) {
      const cite = `[${tbl.source_id}, PDF p. ${tbl.page_pdf}, ${tbl.table_id ?? "Table"}]`;
      lines.push(`**${tbl.title}** ${cite}`, "");
      if (tbl.structured_rows && tbl.structured_rows.headers.length > 0) {
        const headers = [...tbl.structured_rows.headers, "Источник"];
        lines.push(headers.join(" | "));
        lines.push(headers.map(() => "---").join(" | "));
        for (const r of tbl.structured_rows.rows.slice(0, 12)) {
          lines.push([...r, cite].join(" | "));
        }
        lines.push("");
      } else {
        lines.push(`${tbl.text.slice(0, 600)} ${cite}`, "");
      }
    }

    const derivedTableSummaries = this.buildTableDerivedSummary(query, topTables);
    const flattenedTableSummaries = this.buildFlattenedTableSummary(query, selectedBlocks);
    for (const summary of [...derivedTableSummaries, ...flattenedTableSummaries]) lines.push(summary);

    const textCandidates: Array<{ score: number; sentence: string; cite: string }> = [];
    // When a relevant table was selected, return that table instead of appending
    // loosely related sentences from other papers and lowering citation precision.
    if (topTables.length === 0 && flattenedTableSummaries.length === 0) {
      const firstTextBlock = selectedBlocks.find((b) => b.block_type !== "table");
      // Keep evidence within one primary paper to avoid cross-source mixing,
      // but allow multiple relevant pages from that same paper. Restricting fallback
      // synthesis to the first page discarded supporting facts already retrieved
      // from adjacent pages (e.g. XPS peaks, conversion ratios and operating limits).
      const focusedTextBlocks = firstTextBlock
        ? selectedBlocks.filter((b) =>
            b.block_type !== "table" &&
            b.source_id === firstTextBlock.source_id
          ).slice(0, 16)
        : [];
      for (const blk of focusedTextBlocks) {
        const cite = `[${blk.source_id}, PDF p. ${blk.page_pdf}]`;
        const sentences = splitReadableEvidenceSentences(blk.text);
        for (const s of sentences) {
          const clean = s.trim();
          if (clean.length < 30 || clean.length > 1200) continue;
          const sTokens = new Set(tokenizeNormalized(clean));
          let overlap = 0;
          for (const t of sTokens) {
            if (querySet.has(t)) overlap++;
          }
          if (overlap < 2) continue;
          const numBonus = /\d+(?:\.\d+)?\s*(?:%|ppm|°c|wt%|vol%|ml\/min|m2\/g|nm|ev|эВ|mm|lpm|bar|k|cells|s\s*\^?-?1)/i.test(clean) ? 1.5 : 0;
          let intentBonus = 0;
          const intentRules: Array<[RegExp, RegExp, number]> = [
            [/xps|pt.?4f|peak|пик/i, /\d+(?:\.\d+)?\s*(?:eV|эВ)/i, 5],
            [/rh2|rco|ratio|отношен|пристен/i, /r\s*_?\s*h2|r\s*_?\s*co|\d+(?:\.\d+)?\s*%/i, 4],
            [/low.?fur|низк.*fur|lower|upper|нижн|верхн/i, /\d+(?:\.\d+)?\s*%|x\s*=\s*139/i, 3],
            [/ignition|зажиган|homogeneous|однородн/i, /homogeneous|ignition|\d+(?:\.\d+)?\s*%/i, 3],
            [/geometry|геометр|diameter|диаметр|length|длин|channel|канал/i, /\d+(?:\.\d+)?\s*mm|\d+\s+channels?/i, 4],
            [/grid|mesh|cells|сетка|ячейк/i, /\d[\d,]*\s*cells?/i, 5],
            [/pellet|granule|гранул|particle|частиц/i, /pellet|particle|\d+(?:\.\d+)?\s*±?\s*\d*(?:\.\d+)?\s*mm/i, 5],
            [/flow|расход|lpm/i, /\d+(?:\.\d+)?\s*(?:to|-|–)\s*\d+(?:\.\d+)?\s*lpm|\d+\s*lpm/i, 4],
            [/volume|composition|состав|об[ъеё]м|дол[яи]/i, /\d+(?:\.\d+)?\s*%\s*(?:h2|by volume)|\d+(?:\.\d+)?\s*vol%/i, 4],
            [/burnout|выгоран|channel|канал/i, /burnout|residual|\d+(?:\.\d+)?\s*%/i, 4],
            [/kinetic|diffusion|regime|control|режим|контрол|кинет|диффуз/i, /kinetic|diffusion|loading|загруз|activation energy/i, 5],
          ];
          for (const [queryPattern, evidencePattern, bonus] of intentRules) {
            if (queryPattern.test(query) && evidencePattern.test(clean)) intentBonus = Math.max(intentBonus, bonus);
          }
          textCandidates.push({ score: overlap * 2 + numBonus + intentBonus, sentence: clean, cite });
        }
      }
    }

    textCandidates.sort((a, b) => b.score - a.score);
    const seenSentences = new Set<string>();
    const picked = textCandidates.filter((item) => {
      const key = item.sentence.toLowerCase().replace(/\s+/g, " ");
      if (seenSentences.has(key)) return false;
      seenSentences.add(key);
      return true;
    }).slice(0, 10);

    if (picked.length > 0) {
      lines.push("## Извлечённые подтверждённые фрагменты (Extractive Mode)", "");
      for (const item of picked) {
        lines.push(`- ${item.sentence} ${item.cite}`);
      }
    } else if (topTables.length === 0 && flattenedTableSummaries.length === 0) {
      const top = selectedBlocks[0];
      lines.push(
        `Прямых совпадений предложений недостаточно; ближайший фрагмент: ${top.text.slice(0, 320)} [${top.source_id}, PDF p. ${top.page_pdf}].`
      );
    }

    return lines.join("\n");
  }

  public async answerQuestion(
    question: string,
    options: {
      topBlocks?: number;
      topTables?: number;
      contextOnly?: boolean;
      mode?: PipelineMode;
      minRelevanceScore?: number;
      runSemanticJudge?: boolean;
      model?: string;
      allowFallback?: boolean;
      useLlmRerank?: boolean;
    } = {}
  ): Promise<RagAnswerResult> {
    const started = performance.now();
    const notices: string[] = [];

    const { contextMarkdown, selectedBlocks, manifest } = await this.buildFocusedContext(question, {
      topBlocks: options.topBlocks,
      topTables: options.topTables,
      mode: options.mode,
      minRelevanceScore: options.minRelevanceScore,
      model: options.model,
      allowFallback: options.allowFallback,
      useLlmRerank: options.useLlmRerank,
    });

    if (options.contextOnly) {
      return {
        question,
        generation_method: "context_only",
        model: "не использовалась (context-only)",
        elapsed_seconds: Number(((performance.now() - started) / 1000).toFixed(3)),
        answer: null,
        verification: null,
        manifest,
        context_markdown: contextMarkdown,
        notices,
      };
    }

    // Relevance abstention gate when NO blocks pass minimum relevance
    if (selectedBlocks.length === 0) {
      const abstentionMsg =
        "В предоставленных фрагментах корпуса недостаточно данных для достоверного ответа на данный вопрос (ни один фрагмент не прошёл порог релевантности).";
      const verification = await verifyGroundedAnswer({
        question,
        answer: abstentionMsg,
        selectedBlocks: [],
        runSemanticJudge: false,
      });
      return {
        question,
        generation_method: "abstention_low_relevance",
        model: "relevance-gate",
        elapsed_seconds: Number(((performance.now() - started) / 1000).toFixed(3)),
        answer: abstentionMsg,
        verification,
        manifest,
        context_markdown: contextMarkdown,
        notices: ["Все кандидаты отсеяны порогом релевантности (защита от галлюцинаций)."],
      };
    }

    // Calibrated abstention: never transfer values from a different compound or pressure condition.
    const requestedFormulaEntities = Array.from(new Set(
      (question.match(/\b(?:[A-Z][a-z]?\d*)+(?:\/(?:[A-Z][a-z]?\d*)+)?\b/g) || [])
        .filter((entity) => /[0-9]/.test(entity) || entity.includes("/"))
        .filter((entity) => !/^(?:A|D)\d+$/i.test(entity))
    ));
    const compactEvidence = selectedBlocks.map((block) => `${block.title} ${block.text}`).join(" ").toLowerCase().replace(/[^a-zа-яё0-9.]/g, "");
    const compact = (value: string) => value.toLowerCase().replace(/[^a-zа-яё0-9.]/g, "");
    const missingFormulaEntities = requestedFormulaEntities.filter((entity) => !compactEvidence.includes(compact(entity)));
    const requestedBarConditions = question.match(/\b\d+(?:[.,]\d+)?\s*bar\b/gi) || [];
    const missingBarConditions = requestedBarConditions.filter((condition) => !compactEvidence.includes(compact(condition)));
    if (missingFormulaEntities.length > 0 || missingBarConditions.length > 0) {
      const unsupported = [...missingFormulaEntities, ...missingBarConditions];
      const abstentionMsg = `В выбранных фрагментах не найдено подтверждение для ${unsupported.join(", ")}. Недостаточно данных для достоверного ответа; значения других веществ, катализаторов или условий нельзя переносить на этот случай.`;
      const verification = await verifyGroundedAnswer({
        question,
        answer: abstentionMsg,
        selectedBlocks,
        runSemanticJudge: false,
      });
      return {
        question,
        generation_method: "abstention_unsupported_entity",
        model: "entity-and-condition-grounding-gate",
        elapsed_seconds: Number(((performance.now() - started) / 1000).toFixed(3)),
        answer: abstentionMsg,
        verification,
        manifest,
        context_markdown: contextMarkdown,
        notices: [`Не подтверждены сущности/условия: ${unsupported.join(", ")}.`],
      };
    }

    let answerText: string;
    let generationMethod: RagAnswerResult["generation_method"];
    let usedModel: string;
    let requestedModel: string | undefined;
    let fallbackUsed = false;
    let fallbackReason: string | null = null;
    let retryCount = 0;

    const systemPrompt =
      "Ты — научный ассистент по гетерогенному катализу и водородным технологиям. Отвечай на русском языке строго на основе предоставленных доказательств. " +
      "Правила: (1) Каждое фактическое утверждение, пункт списка и каждая строка данных в Markdown-таблице ДОЛЖНЫ содержать точную ссылку вида [A01, PDF p. 9] или [A02, PDF p. 4, Table 2]. " +
      "(2) При вопросах по таблице воспроизведи релевантные строки в Markdown-таблице, сохраняя точные заголовки столбцов, порядок компонентов, единицы измерения (bar, K, m/s, mm, h-1, s-1, kJ/mol, %), знаки неравенства (<, >, ≥, ≤), погрешности (±) и прочерки (—); дополнительно кратко продублируй ключевые числа с единицами в тексте (например: 1 bar, 3 bar, 70.75 eV, 170.8 s-1, φ = 0.90). " +
      "(3) Если сравниваются разные статьи (например A01 и A02 или A05/A07/A08), чётко разделяй их и прямо указывай, если метрики/условия несопоставимы и их нельзя усреднять. Для обзорных статей (role: review) формулируй выводы как обобщение авторов обзора. " +
      "(4) Если в фрагментах нет ответа на вопрос или спрашивается о катализаторе/веществе, отсутствующем в контексте, напиши прямо: «В предоставленных фрагментах корпуса недостаточно данных для ответа на этот вопрос.» и не выдумывай факты.";
    const userPrompt = `ВОПРОС:\n${question}\n\nДОКАЗАТЕЛЬСТВА:\n${contextMarkdown}`;

    if (isGeminiConfigured()) {
      requestedModel = resolveConfiguredTextModel(options.model);
      const genResult = await generateGroundedTextDetailed({
        systemInstruction: systemPrompt,
        userPrompt,
        thinkingLevel: ThinkingLevel.LOW,
        model: options.model,
        allowFallback: options.allowFallback,
      });
      answerText = genResult.text;
      generationMethod = "cloud_llm";
      usedModel = genResult.model;
      requestedModel = genResult.requestedModel;
      fallbackUsed = genResult.usedFallback;
      fallbackReason = genResult.fallbackReason;
      retryCount = genResult.retryCount;
      if (fallbackUsed) {
        notices.push(
          `Внимание: основная модель ${requestedModel} вернула ошибку (${fallbackReason ?? "unknown"}); ответ получен через резервную модель ${usedModel}.`
        );
      }
    } else {
      answerText = this.buildExtractiveFallback(question, selectedBlocks);
      generationMethod = "extractive_evidence_synthesis";
      usedModel = "extractive-synthesis";
      notices.push(
        "Автономный доказательный режим: выполнен чистый гибридный поиск, reranking, отбор валидированных таблиц и извлечение подтверждённых фрагментов."
      );
    }

    let verification = await verifyGroundedAnswer({
      question,
      answer: answerText,
      selectedBlocks,
      runSemanticJudge: options.runSemanticJudge ?? isGeminiConfigured(),
      model: options.model,
      allowFallback: options.allowFallback,
    });

    let correctionAttempts = 0;
    const repairableReasons: string[] = [];
    if (verification.unsupported_citations.length > 0) {
      repairableReasons.push(
        `Неподтверждённые ссылки: ${verification.unsupported_citations.map((u) => `[${u.source_id}, p.${u.page_pdf}${u.table_id ? `, ${u.table_id}` : ""}]`).join(", ")}`
      );
    }
    if (verification.lines_without_citations.length > 0) {
      repairableReasons.push(
        `Строки без ссылок [Source, PDF p. N]: ${verification.lines_without_citations.slice(0, 4).map((l) => `стр.${l.line}`).join(", ")}`
      );
    }
    if (verification.inequality_warnings.length > 0) {
      repairableReasons.push(...verification.inequality_warnings);
    }
    if (verification.table_alignment_issues.length > 0) {
      repairableReasons.push(...verification.table_alignment_issues);
    }
    if (verification.unit_issues.length > 0) {
      repairableReasons.push(...verification.unit_issues);
    }
    if (verification.semantic_audit.is_faithful === false) {
      repairableReasons.push(...verification.semantic_audit.issues);
    }

    // Bounded 1-step self-correction loop when Gemini API is active and verifier flagged concrete errors
    if (isGeminiConfigured() && verification.overall_status !== "pass" && repairableReasons.length > 0) {
      try {
        const repairPrompt =
          `ВОПРОС:\n${question}\n\nЧЕРНОВИК ОТВЕТА:\n${answerText}\n\nОШИБКИ ВЕРИФИКАТОРА:\n- ${repairableReasons.join("\n- ")}\n\nДОКАЗАТЕЛЬСТВА:\n${contextMarkdown}\n\n` +
          "ЗАДАЧА: Исправь черновик ответа строго по приведённым доказательствам, устранив все перечисленные ошибки верификатора (сохрани знаки <, >, ±, точные столбцы и строки таблиц, единицы измерения и ссылки вида [Source, PDF p. N] в каждой фактической строке).";
        const repairedRes = await generateGroundedTextDetailed({
          systemInstruction: systemPrompt,
          userPrompt: repairPrompt,
          thinkingLevel: ThinkingLevel.LOW,
          model: usedModel,
          allowFallback: options.allowFallback,
        });
        if (repairedRes.text.trim().length > 0) {
          correctionAttempts = 1;
          answerText = repairedRes.text;
          retryCount += repairedRes.retryCount;
          if (repairedRes.usedFallback) {
            fallbackUsed = true;
            fallbackReason = repairedRes.fallbackReason ?? fallbackReason;
            usedModel = repairedRes.model;
          }
          verification = await verifyGroundedAnswer({
            question,
            answer: answerText,
            selectedBlocks,
            runSemanticJudge: options.runSemanticJudge ?? true,
            model: options.model,
            allowFallback: options.allowFallback,
          });
          notices.push("Выполнено автоматическое уточнение ответа по замечаниям верификатора (1 итерация).");
        }
      } catch {
        // Keep original verified response if bounded repair call fails
      }
    }

    const anyFallbackUsed =
      fallbackUsed ||
      Boolean(manifest.reranker_fallback_used) ||
      Boolean(verification?.semantic_audit.judge_fallback_used);
    const totalRetryCount = retryCount + (manifest.reranker_retry_count ?? 0);

    return {
      question,
      generation_method: generationMethod,
      model: usedModel,
      requested_model: requestedModel,
      fallback_used: anyFallbackUsed,
      fallback_reason: fallbackReason ?? manifest.reranker_fallback_reason ?? null,
      retry_count: totalRetryCount,
      reranker_model: manifest.reranker_model ?? null,
      judge_model: verification?.semantic_audit.judge_model ?? null,
      elapsed_seconds: Number(((performance.now() - started) / 1000).toFixed(3)),
      answer: answerText,
      verification,
      correction_attempts: correctionAttempts,
      manifest,
      context_markdown: contextMarkdown,
      notices,
    };
  }
}
