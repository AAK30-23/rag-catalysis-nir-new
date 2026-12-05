import fs from "node:fs";
import path from "node:path";
import { EvidenceStore } from "../server/evidenceStore";
import { HybridRetriever } from "../server/retrieval";

async function main() {
  const store = new EvidenceStore();
  const retriever = new HybridRetriever(store);

  if (!retriever.getEmbeddingStatus().gemini_configured) {
    throw new Error("GEMINI_API_KEY is not configured. Set it in the local .env file; never commit the key.");
  }

  const startedAt = new Date().toISOString();
  let previousCached = -1;
  let batches = 0;

  while (true) {
    const before = retriever.getEmbeddingStatus();
    if (before.coverage_ratio >= 1) break;
    if (before.cached_blocks === previousCached) {
      throw new Error(`Embedding generation made no progress: ${before.cached_blocks}/${before.total_blocks} blocks cached.`);
    }
    previousCached = before.cached_blocks;
    await retriever.ensureEmbeddingsForCorpus(120);
    batches += 1;
    const after = retriever.getEmbeddingStatus();
    console.log(`Gemini Embedding 2: ${after.cached_blocks}/${after.total_blocks} (${(after.coverage_ratio * 100).toFixed(1)}%)`);
  }

  const finalStatus = retriever.getEmbeddingStatus();
  const report = {
    model: "gemini-embedding-2",
    started_at: startedAt,
    completed_at: new Date().toISOString(),
    batches,
    corpus_blocks: finalStatus.total_blocks,
    embedded_blocks: finalStatus.cached_blocks,
    coverage_ratio: finalStatus.coverage_ratio,
    configured: finalStatus.gemini_configured,
    cache_file: "data_processed/embeddings_v2.json",
    note: "Corpus embedding cache audit only. Retrieval quality must be evaluated separately on a frozen Dev dataset; this report does not claim answer quality."
  };

  const output = path.join(process.cwd(), "reports", "gemini_embedding2_corpus_audit.json");
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ report_path: path.relative(process.cwd(), output), ...report }, null, 2));

  if (finalStatus.coverage_ratio < 1) {
    throw new Error("Gemini Embedding 2 corpus coverage is incomplete.");
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
