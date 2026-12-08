import fs from "node:fs";
import path from "node:path";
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

  while (true) {
    const before = retriever.getEmbeddingStatus();
    if (before.coverage_ratio >= 1) break;
    if (before.cached_blocks === previousCached) {
      throw new Error(`Embedding generation made no progress: ${before.cached_blocks}/${before.total_blocks}.`);
    }
    previousCached = before.cached_blocks;
    await retriever.ensureEmbeddingsForCorpus(40);
    batches += 1;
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

  const report = {
    model: "gemini-embedding-2",
    dimensions: actualDimensions,
    created_at: new Date().toISOString(),
    corpus_blocks: status.total_blocks,
    embedded_blocks: status.cached_blocks,
    coverage_ratio: status.coverage_ratio,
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

  if (status.coverage_ratio !== 1) {
    throw new Error("Gemini Embedding 2 corpus coverage is incomplete.");
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
