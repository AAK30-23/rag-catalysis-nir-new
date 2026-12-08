import fs from "node:fs";
import path from "node:path";
import { EvidenceStore } from "../server/evidenceStore";
import { runLiveRetrievalBenchmark } from "../server/evaluator";
import { HybridRetriever } from "../server/retrieval";

async function main() {
  process.env.RAG_DISABLE_MULTIMODAL_INGESTION = "1";
  const datasetFile = "evaluation_dataset_blind_v3.json";
  const dataset = JSON.parse(fs.readFileSync(datasetFile, "utf8"));
  if (dataset.dataset_version !== "blind-v3.0" || !Array.isArray(dataset.cases)) {
    throw new Error("Blind v3 benchmark must load evaluation_dataset_blind_v3.json.");
  }
  const blindCount = dataset.cases.filter((item: { split: string }) => item.split === "blind_test").length;
  if (blindCount !== 12) {
    throw new Error(`Unexpected Blind Test v3 case count: expected 12, got ${blindCount}.`);
  }

  const store = new EvidenceStore();
  await store.ingestBaseCorpusPdfs();
  const retriever = new HybridRetriever(store);
  const report = await runLiveRetrievalBenchmark(store, retriever, "blind_test", datasetFile);

  const reportPath = path.join(process.cwd(), "reports", "live_retrieval_benchmark_blind_v3.json");
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ report_path: path.relative(process.cwd(), reportPath), cases_total: report.cases_total, summary_by_method: report.summary_by_method }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
