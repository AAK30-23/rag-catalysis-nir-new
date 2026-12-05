import fs from "node:fs";
import path from "node:path";
import { EvidenceStore } from "../server/evidenceStore";

async function main() {
  process.env.RAG_DISABLE_MULTIMODAL_INGESTION = "1";
  const expected = ["A09", "A10", "A11"];
  const store = new EvidenceStore();
  const ingestion = await store.ingestBaseCorpusPdfs();
  const allPdfPageAudit = await store.auditBaseCorpusPdfPages();
  const sources = allPdfPageAudit.map((source) => {
    const pdfPath = store.getPdfPath(source.source_id);
    return {
      ...source,
      file_bytes: pdfPath && fs.existsSync(pdfPath) ? fs.statSync(pdfPath).size : null,
      tables_extracted: store.tableBlocks.filter((block) => block.source_id === source.source_id).length,
      figures_extracted: store.figureBlocks.filter((block) => block.source_id === source.source_id).length,
    };
  });
  const newSources = sources.filter((source) => expected.includes(source.source_id));

  const report = {
    audited_at: new Date().toISOString(),
    method: "PDF.js text-layer extraction for every original corpus PDF. Low text density flags pages for OCR review; this is not a visual OCR accuracy test.",
    ingestion,
    sources,
    ocr_summary: {
      total_pages: sources.reduce((sum, source) => sum + source.pages_extracted, 0),
      pages_requiring_ocr_review: sources.flatMap((source) => source.pages_requiring_ocr_review.map((page) => ({ source_id: source.source_id, page_pdf: page }))),
      empty_pages: sources.flatMap((source) => source.empty_pages.map((page) => ({ source_id: source.source_id, page_pdf: page }))),
      real_scan_pages_detected: sources.some((source) => source.pages_requiring_ocr_review.length > 0 || source.empty_pages.length > 0),
    },
  };
  const reportPath = path.join(process.cwd(), "reports", "corpus_ingestion_audit.json");
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ report_path: path.relative(process.cwd(), reportPath), ...report }, null, 2));

  if (newSources.length !== expected.length || newSources.some((source) => source.pages_with_text === 0 || source.total_extracted_characters < 1000)) {
    throw new Error("At least one new PDF has insufficient extractable text; inspect the original and OCR requirement.");
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
