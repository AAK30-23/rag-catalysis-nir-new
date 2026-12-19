import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { EvidenceStore } from "../server/evidenceStore";

async function main() {
  process.env.RAG_DISABLE_MULTIMODAL_INGESTION = "1";
  const store = new EvidenceStore();
  await store.ingestBaseCorpusPdfs();

  const page = store.pages.get("A09:5");
  if (!page) throw new Error("A09 PDF page 5 was not loaded from the original PDF.");
  const pdfPath = store.getPdfPath("A09");
  if (!pdfPath || !fs.existsSync(pdfPath)) throw new Error("A09 source PDF is unavailable.");

  const popplerText = execFileSync(
    "pdftotext",
    ["-f", "5", "-l", "5", "-layout", "-enc", "UTF-8", pdfPath, "-"],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  fs.mkdirSync(path.join(process.cwd(), "reports"), { recursive: true });
  fs.writeFileSync("reports/pdfjs_layout_A09_p5.txt", page.text, "utf8");
  fs.writeFileSync("reports/poppler_layout_A09_p5.txt", popplerText, "utf8");
  console.log(JSON.stringify({
    source_id: "A09",
    page_pdf: 5,
    pdfjs_chars: page.text.length,
    poppler_chars: popplerText.length,
    pdfjs_has_pt_4f: /70\\.75/.test(page.text) && /74\\.15/.test(page.text),
    poppler_has_pt_4f: /70\\.75/.test(popplerText) && /74\\.15/.test(popplerText),
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
