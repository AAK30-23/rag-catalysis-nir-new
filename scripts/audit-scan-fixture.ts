import fs from "node:fs";
import path from "node:path";
import { EvidenceStore } from "../server/evidenceStore";

async function main() {
  const fixturePath = path.join(process.cwd(), "reports", "visual_audit", "A10_p03_scan_fixture.pdf");
  if (!fs.existsSync(fixturePath)) {
    throw new Error("Scan fixture is missing. Run bash scripts/render-dev-v3-audit-pages.sh first.");
  }
  const store = new EvidenceStore();
  const pages = await store.auditPdfBuffer(fs.readFileSync(fixturePath));
  const report = {
    fixture: "A10_p03_scan_fixture.pdf",
    pages,
    passed: pages.length === 1 && pages[0].needs_ocr && pages[0].text_characters < 80,
    note: "The fixture is a raster-only rendering of original A10 PDF p.3. This verifies low-text scan detection, not OCR recognition accuracy.",
  };
  const reportPath = path.join(process.cwd(), "reports", "scan_fixture_detection_audit.json");
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify(report, null, 2));
  if (!report.passed) throw new Error("The raster-only scan fixture was not correctly flagged for OCR.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
