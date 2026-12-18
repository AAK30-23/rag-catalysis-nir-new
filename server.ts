import express from "express";
import multer from "multer";
import path from "node:path";
import { createServer as createViteServer } from "vite";
import { runLiveRetrievalBenchmark } from "./server/evaluator";
import { runAnswerBenchmark } from "./server/answerEvaluator";
import { EvidenceStore } from "./server/evidenceStore";
import {
  formatGeminiErrorMessage,
  isGeminiConfigured,
  resolveConfiguredTextModel,
  SUPPORTED_TEXT_MODELS,
} from "./server/geminiClient";
import { RagPipeline } from "./server/ragPipeline";
import { HybridRetriever } from "./server/retrieval";
import { expandLegacyOverfittedQuery } from "./server/textNormalization";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT || 3000);

  app.use(express.json({ limit: "4mb" }));

  const store = new EvidenceStore();
  // Add manifest PDFs (A09-A11 and future sources) to the searchable corpus on startup.
  // Keep ingestion deterministic and avoid unexpected multimodal API charges here.
  const previousMultimodalSetting = process.env.RAG_DISABLE_MULTIMODAL_INGESTION;
  process.env.RAG_DISABLE_MULTIMODAL_INGESTION = "1";
  try {
    await store.ingestBaseCorpusPdfs();
  } finally {
    if (previousMultimodalSetting === undefined) delete process.env.RAG_DISABLE_MULTIMODAL_INGESTION;
    else process.env.RAG_DISABLE_MULTIMODAL_INGESTION = previousMultimodalSetting;
  }
  const retriever = new HybridRetriever(store);
  const pipeline = new RagPipeline(store, retriever);

  app.get("/api/health", (_req, res) => {
    const embStatus = retriever.getEmbeddingStatus();
    const llmBackend = isGeminiConfigured()
      ? { mode: "cloud" as const, model: resolveConfiguredTextModel() }
      : { mode: "extractive" as const, model: null };

    res.json({
      status: "ok",
      llm_backend: llmBackend,
      supported_models: SUPPORTED_TEXT_MODELS,
      sources: store.sources.length,
      unique_pages: store.pages.size,
      total_blocks: store.blocks.length,
      text_blocks: store.textBlocks.length,
      table_blocks: store.tableBlocks.length,
      figure_blocks: store.figureBlocks.length,
      legacy_chunks: store.legacyChunks.length,
      embeddings: embStatus,
    });
  });

  app.get("/api/corpus", (_req, res) => {
    const llmBackend = isGeminiConfigured()
      ? { mode: "cloud" as const, model: resolveConfiguredTextModel() }
      : { mode: "extractive" as const, model: null };
    const pagesBySource = new Map<string, number[]>();
    const blockCountsBySource = new Map<string, number>();
    const tableCountsBySource = new Map<string, number>();

    for (const p of store.pages.values()) {
      const list = pagesBySource.get(p.source_id) ?? [];
      list.push(p.page_pdf);
      pagesBySource.set(p.source_id, list);
    }

    for (const b of store.blocks) {
      blockCountsBySource.set(b.source_id, (blockCountsBySource.get(b.source_id) ?? 0) + 1);
      if (b.block_type === "table") {
        tableCountsBySource.set(b.source_id, (tableCountsBySource.get(b.source_id) ?? 0) + 1);
      }
    }

    const sources = store.sources.map((src) => {
      const pageNums = (pagesBySource.get(src.source_id) ?? []).slice().sort((a, b) => a - b);
      return {
        ...src,
        chunk_count: blockCountsBySource.get(src.source_id) ?? 0,
        page_count: pageNums.length,
        table_count: tableCountsBySource.get(src.source_id) ?? 0,
        available_pages: pageNums,
        has_pdf_file: store.getPdfPath(src.source_id) !== null,
      };
    });

    const tables = store.tableBlocks.map((t) => ({
      block_id: t.block_id,
      table_key: t.table_key ?? t.block_id,
      source_id: t.source_id,
      file_name: t.file_name,
      page_pdf: t.page_pdf,
      table_id: t.table_id ?? "Table",
      title: t.title,
      extraction_method: t.extraction_method ?? "",
      quality_status: t.quality_status ?? "",
      validation_passed: t.validation_passed ?? null,
      validation_issues: t.validation_issues ?? [],
      limitations: t.limitations ?? [],
      markdown: t.markdown ?? t.text,
      json_path: t.json_path ?? "",
      structured_rows: t.structured_rows ?? { headers: [], rows: [] },
    }));

    const figures = store.figureBlocks.map((f) => ({
      block_id: f.block_id,
      source_id: f.source_id,
      file_name: f.file_name,
      page_pdf: f.page_pdf,
      figure_id: f.figure_id ?? "Fig.",
      title: f.title,
      text: f.text,
      extraction_method: f.extraction_method ?? "",
      quality_status: f.quality_status ?? "",
    }));

    res.json({
      llm_backend: llmBackend,
      embeddings_available: isGeminiConfigured(),
      embeddings: retriever.getEmbeddingStatus(),
      stats: {
        pdf_count: sources.length,
        unique_pages: store.pages.size,
        chunk_count: store.blocks.length,
        text_chunk_count: store.textBlocks.length,
        table_count: tables.length,
        validated_table_count: tables.filter((t) => t.validation_passed !== false).length,
        figure_count: figures.length,
      },
      sources,
      tables,
      figures,
    });
  });

  app.get("/api/document/:sourceId/page/:pagePdf", (req, res) => {
    const sourceId = String(req.params.sourceId || "").toUpperCase();
    const pagePdf = Number(req.params.pagePdf);
    if (!sourceId || !Number.isFinite(pagePdf) || pagePdf < 1) {
      res.status(400).json({ error: "Некорректный идентификатор документа или страницы." });
      return;
    }

    const src = store.sources.find((s) => s.source_id.toUpperCase() === sourceId);
    if (!src) {
      res.status(404).json({ error: `Источник ${sourceId} не найден.` });
      return;
    }

    const page = store.pages.get(`${src.source_id}:${pagePdf}`);
    const pageBlocks = store.blocks.filter(
      (b) => b.source_id.toUpperCase() === sourceId && b.page_pdf === pagePdf
    );

    const availablePages = Array.from(store.pages.values())
      .filter((p) => p.source_id.toUpperCase() === sourceId)
      .map((p) => p.page_pdf)
      .sort((a, b) => a - b);

    res.json({
      source: src,
      page_pdf: pagePdf,
      available_pages: availablePages,
      has_pdf_file: store.getPdfPath(src.source_id) !== null,
      page: page ?? null,
      blocks: pageBlocks.map((b) => ({
        block_id: b.block_id,
        block_type: b.block_type,
        section_title: b.section_title,
        title: b.title,
        text: b.text,
        table_id: b.table_id,
        figure_id: b.figure_id,
        validation_passed: b.validation_passed,
        validation_issues: b.validation_issues,
        markdown: b.markdown,
      })),
    });
  });

  app.get("/api/pdf/:sourceId", (req, res) => {
    const sourceId = String(req.params.sourceId || "").toUpperCase();
    const pdfPath = store.getPdfPath(sourceId);
    if (!pdfPath) {
      res.status(404).json({
        error: `Исходный PDF-файл для ${sourceId} отсутствует в локальном каталоге corpus/data/pdf/. Доступна инспекция реконструированного текста и таблиц.`,
      });
      return;
    }
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${path.basename(pdfPath)}"`);
    res.sendFile(pdfPath);
  });

  app.post("/api/ingest/pdf", (req, res) => {
    upload.single("file")(req, res, async (uploadErr) => {
      if (uploadErr) {
        if (uploadErr instanceof multer.MulterError && uploadErr.code === "LIMIT_FILE_SIZE") {
          res.status(413).json({ error: "Размер PDF превышает допустимый предел 25 МБ." });
          return;
        }
        res.status(400).json({ error: uploadErr instanceof Error ? uploadErr.message : "Ошибка загрузки файла." });
        return;
      }

      const file = req.file;
      if (!file) {
        res.status(400).json({ error: "PDF-файл не передан (поле 'file')." });
        return;
      }
      const hasPdfExtension = file.originalname.toLowerCase().endsWith(".pdf");
      const hasPdfMimeType = file.mimetype === "application/pdf";
      const hasPdfSignature = file.buffer.subarray(0, 5).toString("ascii") === "%PDF-";
      if ((!hasPdfExtension && !hasPdfMimeType) || !hasPdfSignature) {
        res.status(400).json({
          error: "Файл не прошёл проверку формата PDF: проверь расширение, MIME-тип и сигнатуру файла.",
        });
        return;
      }

      try {
        const result = await store.ingestUploadedPdf({
          originalName: file.originalname,
          buffer: file.buffer,
          title: typeof req.body?.title === "string" ? req.body.title : undefined,
          role: typeof req.body?.role === "string" ? req.body.role : "uploaded",
        });
        retriever.rebuildIndices();
        if (isGeminiConfigured()) {
          try {
            await retriever.ensureEmbeddingsForCorpus(64, result.source.source_id);
          } catch (embErr) {
            console.warn("Auto-embedding new document skipped:", embErr);
          }
        }
        res.json({
          status: "ingested",
          ...result,
          embeddings: retriever.getEmbeddingStatus(),
        });
      } catch (err) {
        const errWithCode = err as Error & { code?: string };
        const msg = errWithCode instanceof Error ? errWithCode.message : "Ошибка при разборе PDF.";
        const statusCode =
          errWithCode.code === "PDF_DUPLICATE"
            ? 409
            : errWithCode.code === "PDF_TOO_LARGE"
            ? 413
            : errWithCode.code === "PDF_ENCRYPTED" || errWithCode.code === "PDF_CORRUPT"
            ? 422
            : errWithCode.code === "PDF_INVALID"
            ? 400
            : 500;
        res.status(statusCode).json({ error: msg, code: errWithCode.code });
      }
    });
  });

  app.post("/api/corpus/:sourceId/extract-charts", async (req, res) => {
    if (!isGeminiConfigured()) {
      res.status(400).json({
        error: "GEMINI_API_KEY не задан: оцифровка графиков с изображений PDF требует мультимодальную модель.",
      });
      return;
    }
    try {
      const sourceId = String(req.params.sourceId || "").toUpperCase();
      const out = await store.extractChartsFromPdfSource(sourceId);
      retriever.rebuildIndices();
      if (isGeminiConfigured()) {
        try {
          await retriever.ensureEmbeddingsForCorpus(48, sourceId);
        } catch {
          // Optional re-embedding of newly digitized chart blocks
        }
      }
      res.json({ status: "ok", ...out });
    } catch (err) {
      res.status(502).json({ error: formatGeminiErrorMessage(err) });
    }
  });

  app.delete("/api/corpus/document/:sourceId", (req, res) => {
    const sourceId = String(req.params.sourceId || "").toUpperCase();
    if (!sourceId.startsWith("U")) {
      res.status(400).json({ error: "Удалять можно только загруженные пользователем документы (U*)." });
      return;
    }
    const deleted = store.deleteUploadedDoc(sourceId);
    if (!deleted) {
      res.status(404).json({ error: `Загруженный документ ${sourceId} не найден.` });
      return;
    }
    retriever.rebuildIndices();
    res.json({ status: "deleted", source_id: sourceId });
  });

  app.post("/api/index/embeddings", async (req, res) => {
    if (!isGeminiConfigured()) {
      res.status(400).json({
        error: "GEMINI_API_KEY не задан: невозможно сгенерировать векторные эмбеддинги gemini-embedding-2.",
      });
      return;
    }
    try {
      const batchLimit = Math.max(10, Math.min(300, Number(req.body?.maxBlocks ?? 120)));
      const result = await retriever.ensureEmbeddingsForCorpus(batchLimit);
      res.json({
        status: "ok",
        model: "gemini-embedding-2",
        ...result,
      });
    } catch (err) {
      res.status(502).json({ error: formatGeminiErrorMessage(err) });
    }
  });

  app.post("/api/search", async (req, res) => {
    const query = String(req.body?.query ?? "").trim();
    const topK = Math.max(1, Math.min(20, Number(req.body?.topK ?? 8)));
    const useLlmRerank = Boolean(req.body?.useLlmRerank ?? false);
    const rerankModeRaw = String(req.body?.rerankMode ?? "");
    const rerankMode =
      rerankModeRaw === "deterministic" ||
      rerankModeRaw === "pairwise_cross_encoder" ||
      rerankModeRaw === "llm_listwise"
        ? rerankModeRaw
        : useLlmRerank
        ? "llm_listwise"
        : "pairwise_cross_encoder";
    const minRelevanceScore = Number(req.body?.minRelevanceScore ?? 0.22);

    if (!query) {
      res.status(400).json({ error: "Поисковый запрос не должен быть пустым." });
      return;
    }

    try {
      const bm25Raw = retriever.rankLegacyBm25Raw(query, topK);
      const legacyExp = expandLegacyOverfittedQuery(query);
      const bm25Overfitted = retriever.rankLegacyOverfittedBm25(query, topK);
      const cleanOut = await retriever.searchHybridBlocks(query, {
        topK,
        useLlmRerank,
        rerankMode,
        useGeminiEmbeddings: true,
        minRelevanceScore,
      });

      const formatBlockHit = (h: (typeof cleanOut.hits)[number], idx: number) => ({
        rank: idx + 1,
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
        bm25_rank: h.bm25_rank,
        bm25_score: h.bm25_score,
        semantic_rank: h.semantic_rank,
        semantic_score: h.semantic_score,
        rrf_score: h.rrf_score,
        rerank_score: h.rerank_score,
        rerank_reason: h.rerank_reason,
        matched_terms: h.matched_terms,
        passed_gate: h.passed_gate,
        validation_passed: h.block.validation_passed,
        text: h.block.text,
        markdown: h.block.markdown,
      });

      res.json({
        query,
        semantic_backend: cleanOut.semantic_backend,
        reranker_backend: cleanOut.reranker_backend,
        bridged_terms: cleanOut.bridged_terms,
        legacy_overfitted_added_terms: legacyExp.addedTerms,
        bm25_raw: bm25Raw,
        bm25_overfitted_legacy: bm25Overfitted,
        clean_hybrid_v2: cleanOut.hits.map(formatBlockHit),
        table_hits: cleanOut.table_hits.map(formatBlockHit),
      });
    } catch (err) {
      res.status(502).json({ error: formatGeminiErrorMessage(err) });
    }
  });

  app.post("/api/answer", async (req, res) => {
    const question = String(req.body?.question ?? "").trim();
    if (!question) {
      res.status(400).json({ error: "Вопрос не должен быть пустым." });
      return;
    }

    const mode =
      req.body?.mode === "legacy_baseline" || req.body?.mode === "simple_raw_bm25"
        ? req.body.mode
        : "clean_hybrid_reranked";

    const requestedModelRaw = typeof req.body?.model === "string" ? req.body.model.trim() : "";
    const validatedModel = SUPPORTED_TEXT_MODELS.includes(requestedModelRaw as (typeof SUPPORTED_TEXT_MODELS)[number])
      ? requestedModelRaw
      : undefined;
    const allowFallback =
      typeof req.body?.allowFallback === "boolean" ? req.body.allowFallback : undefined;
    const useLlmRerank =
      typeof req.body?.useLlmRerank === "boolean" ? req.body.useLlmRerank : undefined;

    try {
      const result = await pipeline.answerQuestion(question, {
        topBlocks: Number(req.body?.topBlocks ?? req.body?.topPages ?? 8),
        topTables: Number(req.body?.topTables ?? 1),
        contextOnly: Boolean(req.body?.contextOnly ?? false),
        mode,
        minRelevanceScore: Number(req.body?.minRelevanceScore ?? 0.22),
        model: validatedModel,
        allowFallback,
        useLlmRerank,
      });
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: formatGeminiErrorMessage(err) });
    }
  });

  app.post("/api/benchmark/answers", async (req, res) => {
    const splitRaw = String(req.body?.split ?? "dev");
    const datasetRaw = String(req.body?.datasetFile ?? "evaluation_dataset_v2.json");
    const datasetFile =
      datasetRaw === "evaluation_dataset_v3.json" || splitRaw === "dev_v3"
        ? "evaluation_dataset_v3.json"
        : "evaluation_dataset_v2.json";
    const split: "all" | "dev" | "blind_test" | "diagnostic_controls" =
      splitRaw === "all" ||
      splitRaw === "blind_test" ||
      splitRaw === "diagnostic_controls"
        ? splitRaw
        : "dev";

    try {
      const report = await runAnswerBenchmark(pipeline, split, { datasetFile });
      res.json(report);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Ошибка answer benchmark";
      res.status(500).json({ error: msg });
    }
  });

  app.get("/api/benchmark", (_req, res) => {
    res.json({
      dataset_v1: store.datasetV1,
      dataset_v2: store.datasetV2,
      dataset_v3: store.datasetV3,
      retrieval_benchmark: store.benchmarkSummary,
      context_format_experiment: store.contextFormatSummary,
      structured_gen_v2: store.structuredGenV2Summary,
    });
  });

  app.post("/api/benchmark/run", async (req, res) => {
    const splitRaw = String(req.body?.split ?? "all");
    const datasetRaw = String(req.body?.datasetFile ?? "evaluation_dataset_v2.json");
    const datasetFile =
      datasetRaw === "evaluation_dataset_v3.json" || splitRaw === "dev_v3"
        ? "evaluation_dataset_v3.json"
        : "evaluation_dataset_v2.json";
    const split: "all" | "dev" | "blind_test" | "diagnostic_controls" =
      splitRaw === "dev" ||
      splitRaw === "dev_v3"
        ? "dev"
        : splitRaw === "blind_test" || splitRaw === "diagnostic_controls"
        ? splitRaw
        : "all";

    try {
      const report = await runLiveRetrievalBenchmark(store, retriever, split, datasetFile);
      res.json(report);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Ошибка запуска бенчмарка";
      res.status(500).json({ error: msg });
    }
  });

  const isProd = process.env.NODE_ENV === "production" || process.argv.includes("--prod");
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(port, "0.0.0.0", () => {
    console.log(`Catalysis RAG Workbench listening on http://127.0.0.1:${port}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
