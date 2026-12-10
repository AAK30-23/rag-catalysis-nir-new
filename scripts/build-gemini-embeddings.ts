import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { EvidenceStore } from "../server/evidenceStore";
import { isGeminiConfigured } from "../server/geminiClient";
import { HybridRetriever } from "../server/retrieval";

async function main() {
  process.env.RAG_DISABLE_MULTIMODAL_INGESTION = "1";
  if (!isGeminiConfigured()) {
    throw new Error("GEMINI_API_KEY is not configured. Set it locally; never commit the key.");
  }

  const store = new EvidenceStore();
  const ingestion = await store.ingestBaseCorpusPdfs();
  const retriever = new HybridRetriever(store);
  let previousCached = -1;
  let batches = 0;
  let quota_limited = false;
  const allowPartial = process.env.ALLOW_PARTIAL_EMBEDDINGS === "1";

  while (true) {
    const before = retriever.getEmbeddingStatus();
    if (before.coverage_ratio >= 1) break;
    if (before.cached_blocks === previousCached) {
      throw new Error(`Embedding generation made no progress: ${before.cached_blocks}/${before.total_blocks}.`);
    }
    previousCached = before.cached_blocks;
    try {
      // One call per iteration: a successful batch is persisted before the next API request.
      await retriever.ensureEmbeddingsForCorpus(16);
      batches += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const isDailyQuota = /PerDay|per day|requests per day|daily quota|retry in .*h/i.test(message);
      if (!allowPartial || !isDailyQuota) throw error;
      quota_limited = true;
      console.warn("Daily Gemini embedding quota reached; keeping the successfully cached batches.");
      break;
    }
    const after = retriever.getEmbeddingStatus();
    console.log(`Gemini Embedding 2: ${after.cached_blocks}/${after.total_blocks} (${(after.coverage_ratio * 100).toFixed(1)}%)`);
  }

  const status = retriever.getEmbeddingStatus();
  let actualDimensions: number | null = null;
  try {
    const cache = JSON.parse(fs.readFileSync(path.join(process.cwd(), "data_processed", "embeddings_v2.json"), "utf8"));
    const firstVec = Object.values(cache.vectors ?? {})[0] as { values?: number[] } | undefined;
    actualDimensions = firstVec?.values?.length ?? null;
  } catch {
    actualDimensions = null;
  }
  if (actualDimensions === null) {
    throw new Error("Embedding cache has no readable vector; refusing to publish a guessed dimension.");
  }
  if (actualDimensions !== 768) {
    throw new Error(`Expected 768-dimensional Gemini Embedding 2 vectors, found ${actualDimensions}.`);
  }

  const cachePath = path.join(process.cwd(), "data_processed", "embeddings_v2.json");
  const cacheSha256 = crypto.createHash("sha256").update(fs.readFileSync(cachePath)).digest("hex");

  const report = {
    model: "gemini-embedding-2",
    dimensions: actualDimensions,
    created_at: new Date().toISOString(),
    corpus_blocks: status.total_blocks,
    embedded_blocks: status.cached_blocks,
    coverage_ratio: status.coverage_ratio,
    cache_sha256: cacheSha256,
    quota_limited,
    batches: batches,
    estimated_api_requests: Math.ceil(status.total_blocks / 16),
    corpus_pdf_ingestion: ingestion,
    cache_file: "data_processed/embeddings_v2.json",
    configured_output_dimensions: 768,
    note: "This is a corpus embedding/indexing audit, not a retrieval or answer-quality result. The cache contains one separately generated vector per evidence block."
  };

  const reportPath = path.join(process.cwd(), "reports", "gemini_embedding2_corpus_audit.json");
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ report_path: path.relative(process.cwd(), reportPath), ...report }, null, 2));

  if (status.coverage_ratio !== 1 && !allowPartial) {
    throw new Error("Gemini Embedding 2 corpus coverage is incomplete.");
  }
  if (status.coverage_ratio !== 1 && allowPartial) {
    console.warn(`Partial cache retained: ${status.cached_blocks}/${status.total_blocks}. A later run can resume from this cache.`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
