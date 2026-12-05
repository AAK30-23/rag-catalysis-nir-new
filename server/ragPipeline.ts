import {
  generateGroundedText,
  isGeminiConfigured,
  ThinkingLevel,
} from "./geminiClient";
import type { EvidenceBlock, EvidenceStore } from "./evidenceStore";
import { type BlockSearchHit, HybridRetriever } from "./retrieval";
import { expandGeneralScientificQuery, tokenizeNormalized } from "./textNormalization";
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

export interface PipelineEvidenceManifest {
  query: string;
  pipeline_mode: "clean_hybrid_reranked" | "legacy_baseline";
  semantic_backend: string;
  reranker_backend: string;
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
  elapsed_seconds: number;
  answer: string | null;
  verification: VerificationReport | null;
  manifest: PipelineEvidenceManifest;
  context_markdown: string;
  notices: string[];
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
    const stopWords = new Set(["with", "from", "into", "over", "under", "using", "study", "paper", "article", "research", "combustion", "catalytic", "hydrogen", "sofc"]);
    const matched = new Set<string>();

    for (const source of this.store.sources) {
      if (explicitIds.has(source.source_id.toUpperCase())) {
        matched.add(source.source_id);
        continue;
      }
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
      mode?: "clean_hybrid_reranked" | "legacy_baseline";
      minRelevanceScore?: number;
    } = {}
  ): Promise<{
    contextMarkdown: string;
    selectedBlocks: EvidenceBlock[];
    manifest: PipelineEvidenceManifest;
  }> {
    const mode = options.mode ?? "clean_hybrid_reranked";
    const topBlocks = Math.max(1, Math.min(16, options.topBlocks ?? 8));
    const topTables = Math.max(0, Math.min(6, options.topTables ?? 3));

    if (mode === "legacy_baseline") {
      // Explicit legacy baseline mode for audit demonstration (overfitted BM25 + full pages)
      const legacyPages = this.retriever.rankLegacyOverfittedBm25(query, topBlocks);
      const selected: EvidenceBlock[] = [];
      const manifestItems: SelectedEvidenceItem[] = [];
      const lines: string[] = [
        "# Контекст (Legacy Baseline: постраничный BM25)",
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
          pipeline_mode: "legacy_baseline",
          semantic_backend: "none",
          reranker_backend: "none",
          bridged_terms: [],
          selected_blocks: manifestItems,
          rejected_tables_count: 0,
          context_chars: contextMarkdown.length,
        },
      };
    }

    // Resolve an explicit source before retrieval so named-paper queries can inspect a wider candidate pool.
    const sourceIntent = this.resolveSourceIntent(query);

    // Clean Hybrid v2 + Reranking + Relevance Gate
    const searchOut = await this.retriever.searchHybridBlocks(query, {
      topK: Math.max(topBlocks + 4, 12),
      sourceIds: sourceIntent.size === 1 ? Array.from(sourceIntent) : undefined,
      useLlmRerank: isGeminiConfigured() && sourceIntent.size !== 1,
      useGeminiEmbeddings: true,
      minRelevanceScore: options.minRelevanceScore ?? 0.22,
    });

    const chosenMap = new Map<string, BlockSearchHit>();

    // First include gated text & figure blocks that passed relevance gate
    const passingHits = searchOut.hits.filter((h) => h.passed_gate);
    for (const h of passingHits) {
      if (chosenMap.size >= topBlocks) break;
      chosenMap.set(h.block.block_id, h);
    }

    // Add gated structured tables up to topTables without crowding out relevant text; provisional status is retained.
    let addedTables = 0;
    for (const th of searchOut.table_hits) {
      if (addedTables >= topTables) break;
      if (!chosenMap.has(th.block.block_id)) {
        chosenMap.set(th.block.block_id, th);
        addedTables++;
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
      for (const item of finalHits) {
        const b = item.block;
        const citeTag = b.table_id
          ? `[${b.source_id}, PDF p. ${b.page_pdf}, ${b.table_id}]`
          : `[${b.source_id}, PDF p. ${b.page_pdf}]`;
        lines.push(
          `### ${citeTag} (${b.block_type} · роль: ${b.document_role} · rerank: ${item.rerank_score.toFixed(3)})`,
          `Раздел/Заголовок: ${b.title}`,
          ...(b.block_type === "table" && b.validation_passed === false ? ["ПРЕДВАРИТЕЛЬНОЕ ИЗВЛЕЧЕНИЕ: ячейки таблицы ещё не прошли независимую визуальную проверку. Не представляй значения как подтверждённые."] : b.block_type === "figure_caption" && b.quality_status === "provisional_digitized" ? ["ПРЕДВАРИТЕЛЬНАЯ ОЦИФРОВКА ГРАФИКА: значения приблизительные; независимая проверка по изображению графика не завершена."] : []),
          "",
          b.text,
          ""
        );
      }
    }

    lines.push(
      "## Правила доказательного синтеза",
      "- Опирайся исключительно на приведённые выше фрагменты.",
      "- Если фрагмент помечен как ПРЕДВАРИТЕЛЬНОЕ ИЗВЛЕЧЕНИЕ, явно укажи этот статус и не выдавай значения ячеек за независимо проверенные.",
      "- Если фрагмент помечен как ПРЕДВАРИТЕЛЬНАЯ ОЦИФРОВКА ГРАФИКА, сохраняй приблизительный характер значений и не называй их точными измерениями.",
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
        pipeline_mode: "clean_hybrid_reranked",
        semantic_backend: searchOut.semantic_backend,
        reranker_backend: searchOut.reranker_backend,
        bridged_terms: searchOut.bridged_terms,
        selected_blocks: manifestItems,
        rejected_tables_count: rejectedTablesCount,
        context_chars: contextMarkdown.length,
      },
    };
  }

  private buildExtractiveFallback(query: string, selectedBlocks: EvidenceBlock[]): string {
    if (selectedBlocks.length === 0) {
      return "В предоставленных фрагментах корпуса недостаточно данных для достоверного ответа на этот вопрос.";
    }

    const { tokens } = expandGeneralScientificQuery(query);
    const querySet = new Set(tokens);
    const lines: string[] = [];

    const topTables = selectedBlocks.filter((b) => b.block_type === "table").slice(0, 2);
    const figureBlocks = selectedBlocks.filter((b) => b.block_type === "figure_data");
    for (const tbl of topTables) {
      const cite = `[${tbl.source_id}, PDF p. ${tbl.page_pdf}, ${tbl.table_id ?? "Table"}]`;
      lines.push(`**${tbl.title}** ${cite}`, ...(tbl.validation_passed === false ? ["⚠️ Предварительное извлечение: независимая проверка ячеек не завершена."] : []), "");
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

    for (const figure of figureBlocks) {
      const cite = `[${figure.source_id}, PDF p. ${figure.page_pdf}, ${figure.figure_id ?? "Figure"}]`;
      lines.push(`**${figure.title}** ${cite}`);
      lines.push(figure.text.slice(0, 1100), "");
    }

    const textCandidates: Array<{ score: number; sentence: string; cite: string }> = [];
    for (const blk of selectedBlocks.filter((b) => b.block_type !== "table")) {
      const cite = `[${blk.source_id}, PDF p. ${blk.page_pdf}]`;
      const sentences = blk.text.split(/(?<=[.!?])\s+(?=[A-ZА-ЯЁ0-9])/);
      for (const s of sentences) {
        const clean = s.trim();
        if (clean.length < 30 || clean.length > 760) continue;
        const sTokens = new Set(tokenizeNormalized(clean));
        let overlap = 0;
        for (const t of sTokens) {
          if (querySet.has(t)) overlap++;
        }
        if (overlap === 0) continue;
        const numBonus = /\d+(?:\.\d+)?\s*(?:%|ppm|°?c|k|bar|atm|lpm|mm|g|s\^-1|kj\/mol|m\/s|m3\/s|m2\/g|nm|ev)/i.test(clean) ? 2.2 : /\d+(?:\.\d+)?/.test(clean) ? 0.6 : 0;
        textCandidates.push({ score: overlap * 2 + numBonus, sentence: clean, cite });
      }
    }

    textCandidates.sort((a, b) => b.score - a.score);
    const picked = textCandidates.slice(0, 8);

    if (picked.length > 0) {
      lines.push("## Извлечённые подтверждённые фрагменты (Extractive Mode)", "");
      for (const item of picked) {
        lines.push(`- ${item.sentence} ${item.cite}`);
      }
    } else if (topTables.length === 0) {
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
      mode?: "clean_hybrid_reranked" | "legacy_baseline";
      minRelevanceScore?: number;
      runSemanticJudge?: boolean;
    } = {}
  ): Promise<RagAnswerResult> {
    const started = performance.now();
    const notices: string[] = [];

    const { contextMarkdown, selectedBlocks, manifest } = await this.buildFocusedContext(question, {
      topBlocks: options.topBlocks,
      topTables: options.topTables,
      mode: options.mode,
      minRelevanceScore: options.minRelevanceScore,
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

    // Do not answer questions about a compound or exact pressure condition that is absent
    // from the selected evidence. This prevents borrowing a nearby catalyst's values.
    const requestedFormulaEntities = Array.from(new Set(
      (question.match(/\b(?:[A-Z][a-z]?\d*)+(?:\/(?:[A-Z][a-z]?\d*)+)?\b/gi) || [])
        .filter((entity) => /[0-9]/.test(entity) || entity.includes("/"))
        .map((entity) => entity)
    ));
    const evidenceText = selectedBlocks.map((block) => `${block.title} ${block.text}`).join(" ");
    const compact = (value: string) => value.toLowerCase().replace(/[^a-zа-яё0-9.]/g, "");
    const evidenceCompact = compact(evidenceText);
    const missingFormulaEntities = requestedFormulaEntities.filter((entity) => !evidenceCompact.includes(compact(entity)));
    const requestedBarConditions = question.match(/\b\d+(?:[.,]\d+)?\s*bar\b/gi) || [];
    const missingBarConditions = requestedBarConditions.filter((condition) => !evidenceCompact.includes(compact(condition)));
    const selectedTableText = selectedBlocks.filter((block) => block.block_type === "table").map((block) => block.text).join(" ");
    const tableSpecificIntent = /таблиц|table|composition|состав смеси|feed composition|activation energy|энергия активации/i.test(question);
    const tableCompact = compact(selectedTableText);
    const missingFromSelectedTables = tableSpecificIntent && selectedTableText.length > 0
      ? requestedFormulaEntities.filter((entity) => !tableCompact.includes(compact(entity)))
      : [];

    if (missingFormulaEntities.length > 0 || missingBarConditions.length > 0 || missingFromSelectedTables.length > 0) {
      const unsupported = Array.from(new Set([...missingFormulaEntities, ...missingBarConditions, ...missingFromSelectedTables]));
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

    const systemPrompt =
      "Ты — научный ассистент по гетерогенному катализу и водородным технологиям. Отвечай на русском языке строго на основе предоставленных доказательств. " +
      "Правила: (1) Каждое фактическое утверждение, пункт списка и каждая строка данных в Markdown-таблице ДОЛЖНЫ содержать точную ссылку вида [A01, PDF p. 9] или [A02, PDF p. 4, Table 2]. " +
      "(2) Дословно сохраняй знаки неравенства (<, >, ≥, ≤), погрешности (±), отрицательные знаки (например -4 п.п.) и единицы измерения. " +
      "(3) Если сравниваются разные статьи (например A01 и A02 или A05/A07/A08), чётко разделяй их и прямо указывай, если метрики/условия несопоставимы и их нельзя усреднять. Для обзорных статей (role: review) формулируй выводы как обобщение авторов обзора. " +
      "(4) Если в фрагментах нет ответа на вопрос или спрашивается о катализаторе/веществе, отсутствующем в контексте, напиши прямо: «В предоставленных фрагментах корпуса недостаточно данных для ответа на этот вопрос.» и не выдумывай факты.";
    const userPrompt = `ВОПРОС:\n${question}\n\nДОКАЗАТЕЛЬСТВА:\n${contextMarkdown}`;

    if (isGeminiConfigured()) {
      answerText = await generateGroundedText({
        systemInstruction: systemPrompt,
        userPrompt,
        thinkingLevel: ThinkingLevel.LOW,
      });
      generationMethod = "cloud_llm";
      usedModel = "LLM API (нейросетевой синтез)";
    } else {
      answerText = this.buildExtractiveFallback(question, selectedBlocks);
      generationMethod = "extractive_evidence_synthesis";
      usedModel = "extractive-synthesis";
      notices.push(
        "Автономный доказательный режим: выполнен чистый гибридный поиск, reranking, отбор валидированных таблиц и извлечение подтверждённых фрагментов."
      );
    }

    const verification = await verifyGroundedAnswer({
      question,
      answer: answerText,
      selectedBlocks,
      runSemanticJudge: options.runSemanticJudge ?? isGeminiConfigured(),
    });

    return {
      question,
      generation_method: generationMethod,
      model: usedModel,
      elapsed_seconds: Number(((performance.now() - started) / 1000).toFixed(3)),
      answer: answerText,
      verification,
      manifest,
      context_markdown: contextMarkdown,
      notices,
    };
  }
}
