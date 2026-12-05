import fs from "node:fs";
import path from "node:path";
import { EvidenceStore } from "../server/evidenceStore";
import { HybridRetriever } from "../server/retrieval";
import { RagPipeline } from "../server/ragPipeline";
import { runAnswerBenchmark } from "../server/answerEvaluator";

const split = process.argv[2] ?? "dev";
const datasetFile = process.argv[3] ?? "evaluation_dataset_v2.json";
if (split !== "dev" && split !== "blind_test" && split !== "diagnostic_controls" && split !== "all") {
  throw new Error("Split must be dev, blind_test, diagnostic_controls or all");
}

async function main() {
  const store = new EvidenceStore();
  const retriever = new HybridRetriever(store);
  const pipeline = new RagPipeline(store, retriever);
  const report = await runAnswerBenchmark(pipeline, split, datasetFile);
  const reportDir = path.join(process.cwd(), "reports");
  fs.mkdirSync(reportDir, { recursive: true });
  const datasetSuffix = datasetFile === "evaluation_dataset_v2.json" ? "" : `_${path.basename(datasetFile, ".json")}`;
  const reportPath = path.join(reportDir, `live_answer_benchmark_${split}${datasetSuffix}.json`);
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");

  console.log(JSON.stringify({
    report_path: path.relative(process.cwd(), reportPath),
    dataset_file: datasetFile,
    split: report.split_filter,
    dataset_version: report.dataset_version,
    cases_total: report.cases_total,
    answerable_cases: report.answerable_cases,
    abstention_cases: report.abstention_cases,
    summary: report.summary,
    limitations: report.limitations,
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
