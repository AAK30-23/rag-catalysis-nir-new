import fs from "node:fs";
import path from "node:path";
import { EvidenceStore } from "../server/evidenceStore";

async function main() {
  const expected = ["A09", "A10", "A11"];
  const store = new EvidenceStore();
  const ingestion = await store.ingestBaseCorpusPdfs();
  const sources = expected.map((sourceId) => {
    const source = store.sources.find((item) => item.source_id === sourceId);
    if (!source) throw new Error(`Source metadata ${sourceId} is missing.`);
    const pdfPath = store.getPdfPath(sourceId);
    if (!pdfPath || !fs.existsSync(pdfPath)) throw new Error(`Original PDF for ${sourceId} is missing.`);
    const pages = Array.from(store.pages.values()).filter((page) => page.source_id === sourceId);
    if (pages.length === 0) throw new Error(`No PDF pages were extracted for ${sourceId}.`);
    const emptyPages = pages.filter((page) => page.text.trim().length === 0).map((page) => page.page_pdf);
    const lowTextPages = pages.filter((page) => page.needs_ocr).map((page) => page.page_pdf);
    return {
      source_id: sourceId,
      file_name: path.basename(pdfPath),
      file_bytes: fs.statSync(pdfPath).size,
      pages_extracted: pages.length,
      pages_with_text: pages.length - emptyPages.length,
      empty_pages: emptyPages,
      pages_requiring_ocr_review: lowTextPages,
      total_extracted_characters: pages.reduce((sum, page) => sum + page.char_count, 0),
      tables_extracted: store.tableBlocks.filter((block) => block.source_id === sourceId).length,
      figures_extracted: store.figureBlocks.filter((block) => block.source_id === sourceId).length,
    };
  });

  const report = {
    audited_at: new Date().toISOString(),
    method: "PDF.js text-layer extraction; OCR and table cell correctness are not certified by this audit.",
    ingestion,
    sources,
  };
  const reportPath = path.join(process.cwd(), "reports", "corpus_ingestion_audit.json");
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ report_path: path.relative(process.cwd(), reportPath), ...report }, null, 2));

  if (sources.some((source) => source.pages_with_text === 0 || source.total_extracted_characters < 1000)) {
    throw new Error("At least one new PDF has insufficient extractable text; inspect the original and OCR requirement.");
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
