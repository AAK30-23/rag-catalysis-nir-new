import fs from "node:fs";
import path from "node:path";
import { EvidenceStore } from "../server/evidenceStore";
import { isGeminiConfigured } from "../server/geminiClient";

async function main() {
  process.env.RAG_DISABLE_MULTIMODAL_INGESTION = "1";
  if (!isGeminiConfigured()) {
    throw new Error("GEMINI_API_KEY is required for this OCR audit. No OCR result will be simulated.");
  }

  const fixturePath = path.join(process.cwd(), "reports", "visual_audit", "A10_p03_scan_fixture.pdf");
  if (!fs.existsSync(fixturePath)) {
    throw new Error("Raster-only scan fixture is missing. Run bash scripts/render-dev-v3-audit-pages.sh first.");
  }

  const store = new EvidenceStore();
  let sourceId: string | null = null;
  try {
    const result = await store.ingestUploadedPdf({
      originalName: "A10_p03_scan_fixture.pdf",
      title: "OCR test fixture — rasterized original A10 PDF page 3",
      role: "diagnostic_control",
      buffer: fs.readFileSync(fixturePath),
    });
    sourceId = result.source.source_id;

    const page = Array.from(store.pages.values()).find((item) => item.source_id === sourceId && item.page_pdf === 1);
    const extractedText = page?.text ?? "";
    const expectedTokens = ["548", "0.25", "H2"];
    const tokenResults = expectedTokens.map((token) => ({ token, found: extractedText.toLowerCase().includes(token.toLowerCase()) }));

    const report = {
      created_at: new Date().toISOString(),
      method: "Gemini multimodal OCR on an image-only PDF created by rasterizing original scientific paper A10, PDF page 3.",
      fixture: "reports/visual_audit/A10_p03_scan_fixture.pdf",
      temporary_source_id: sourceId,
      ocr_pages_detected: result.ocr_pages,
      used_gemini_multimodal: result.used_gemini_multimodal,
      extracted_characters: extractedText.length,
      expected_tokens: tokenResults,
      passed: result.used_gemini_multimodal && result.ocr_pages.includes(1) && extractedText.length > 100 && tokenResults.every((item) => item.found),
      note: "This validates the image-only scan ingestion path on a rasterized real scientific page. It does not prove performance on skewed, degraded or handwritten archival scans.",
    };

    const reportPath = path.join(process.cwd(), "reports", "gemini_ocr_scan_audit.json");
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");
    console.log(JSON.stringify({ report_path: path.relative(process.cwd(), reportPath), ...report }, null, 2));

    if (!report.passed) throw new Error("Gemini OCR scan audit did not recover all expected tokens.");
  } finally {
    if (sourceId) store.deleteUploadedDoc(sourceId);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
