import fs from "node:fs";
import path from "node:path";
import { EvidenceStore } from "../server/evidenceStore";
import { HybridRetriever } from "../server/retrieval";
import { runLiveRetrievalBenchmark } from "../server/evaluator";

const split = process.argv[2] ?? "dev";
const datasetFile = process.argv[3] ?? "evaluation_dataset_v2.json";
if (split !== "dev" && split !== "blind_test" && split !== "diagnostic_controls" && split !== "all") {
  throw new Error("Split must be dev, blind_test, diagnostic_controls or all");
}

async function main() {
  const store = new EvidenceStore();
  const retriever = new HybridRetriever(store);
  const report = await runLiveRetrievalBenchmark(store, retriever, split, datasetFile);
  const reportDir = path.join(process.cwd(), "reports");
  fs.mkdirSync(reportDir, { recursive: true });
  const datasetSuffix = datasetFile === "evaluation_dataset_v2.json" ? "" : `_${path.basename(datasetFile, ".json")}`;
  const reportPath = path.join(reportDir, `live_retrieval_benchmark_${split}${datasetSuffix}.json`);
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");

  console.log(JSON.stringify({
    report_path: path.relative(process.cwd(), reportPath),
    dataset_file: datasetFile,
    split: report.split_filter,
    semantic_backend: report.semantic_backend,
    cases_total: report.cases_total,
    answerable_cases: report.answerable_cases,
    summary_by_method: report.summary_by_method,
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
