import fs from "node:fs";
import path from "node:path";
import { EvidenceStore } from "../server/evidenceStore";
import { runLiveRetrievalBenchmark } from "../server/evaluator";
import { HybridRetriever } from "../server/retrieval";

async function main() {
  process.env.RAG_DISABLE_MULTIMODAL_INGESTION = "1";
  const split = process.argv[2] ?? "dev";
  if (split !== "dev" && split !== "diagnostic_controls") {
    throw new Error("Dev v3 runner accepts only dev or diagnostic_controls. Blind Test v2 is not available here.");
  }

  const dataset = JSON.parse(fs.readFileSync("evaluation_dataset_v3.json", "utf8"));
  if (dataset.dataset_version !== "dev-v3.0-draft" || !Array.isArray(dataset.cases)) {
    throw new Error("The retrieval benchmark must load evaluation_dataset_v3.json with the expected Dev v3 version.");
  }
  const devCount = dataset.cases.filter((item: { split: string }) => item.split === "dev").length;
  const controlCount = dataset.cases.filter((item: { split: string }) => item.split === "diagnostic_controls").length;
  const blindCount = dataset.cases.filter((item: { split: string }) => item.split === "blind_test").length;
  if (devCount !== 24 || controlCount !== 4 || blindCount !== 0) {
    throw new Error(`Unexpected Dev v3 split composition: dev=${devCount}, controls=${controlCount}, blind=${blindCount}.`);
  }

  const store = new EvidenceStore();
  await store.ingestBaseCorpusPdfs();
  const retriever = new HybridRetriever(store);
  const report = await runLiveRetrievalBenchmark(store, retriever, split, "evaluation_dataset_v3.json");

  if (process.env.REQUIRE_GEMINI_EMBEDDINGS === "1" && report.semantic_backend !== "gemini-embedding-2") {
    throw new Error(`Dense benchmark was required but semantic backend was ${report.semantic_backend}. No fallback result will be accepted as Gemini.`);
  }

  const reportPath = path.join(process.cwd(), "reports", `live_retrieval_benchmark_dev_v3_${split}.json`);
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ report_path: path.relative(process.cwd(), reportPath), semantic_backend: report.semantic_backend, cases_total: report.cases_total, answerable_cases: report.answerable_cases, summary_by_method: report.summary_by_method }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
