import fs from "node:fs";
import path from "node:path";
import { EvidenceStore } from "../server/evidenceStore";
import { auditBlindDatasetIsolation, runLiveRetrievalBenchmark } from "../server/evaluator";
import { HybridRetriever } from "../server/retrieval";

async function main() {
  process.env.RAG_DISABLE_MULTIMODAL_INGESTION = "1";
  const datasetFile = "evaluation_dataset_blind_v3.json";
  const dataset = JSON.parse(fs.readFileSync(datasetFile, "utf8"));
  if (dataset.dataset_version !== "blind-v3.1" || !Array.isArray(dataset.cases)) {
    throw new Error("Blind v3.1 benchmark must load evaluation_dataset_blind_v3.json.");
  }
  const blindCount = dataset.cases.filter((item: { split: string }) => item.split === "blind_test").length;
  const answerCount = dataset.cases.filter((item: { expected_behavior: string }) => item.expected_behavior === "answer").length;
  const abstainCount = dataset.cases.filter((item: { expected_behavior: string }) => item.expected_behavior === "abstain").length;
  if (blindCount !== 12 || answerCount !== 10 || abstainCount !== 2) {
    throw new Error(`Unexpected Blind Test v3.1 composition: cases=${blindCount}, answer=${answerCount}, abstain=${abstainCount}.`);
  }
  const auditedV2 = JSON.parse(fs.readFileSync("evaluation_dataset_v2.json", "utf8"));
  const devV3 = JSON.parse(fs.readFileSync("evaluation_dataset_v3.json", "utf8"));
  const isolation = auditBlindDatasetIsolation(dataset.cases, [
    { name: "Audited v2", cases: auditedV2.cases },
    { name: "Dev v3", cases: devV3.cases },
  ]);
  if (!isolation.passed) {
    throw new Error(`Blind Test v3.1 isolation check failed: ${JSON.stringify(isolation)}`);
  }

  const store = new EvidenceStore();
  await store.ingestBaseCorpusPdfs();
  const retriever = new HybridRetriever(store);
  const report = await runLiveRetrievalBenchmark(store, retriever, "blind_test", datasetFile);

  const reportWithIsolation = { ...report, isolation_audit: isolation, dataset_version: dataset.dataset_version };
  const reportPath = path.join(process.cwd(), "reports", "live_retrieval_benchmark_blind_v3.json");
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(reportWithIsolation, null, 2), "utf8");
  console.log(JSON.stringify({ report_path: path.relative(process.cwd(), reportPath), cases_total: report.cases_total, isolation_passed: isolation.passed, summary_by_method: report.summary_by_method }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
