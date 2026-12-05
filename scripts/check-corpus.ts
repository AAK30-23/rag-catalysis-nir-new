import fs from "node:fs";
import path from "node:path";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";

type ManifestRow = Record<string, string>;

function parseCsv(content: string): ManifestRow[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < content.length; i++) {
    const char = content[i];
    if (quoted) {
      if (char === '"') {
        if (content[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const headers = rows[0] ?? [];
  return rows.slice(1)
    .filter((cells) => cells.length === headers.length && cells.some((v) => v.trim()))
    .map((cells) => Object.fromEntries(headers.map((header, i) => [header, cells[i] ?? ""])));
}

async function inspectPdf(filePath: string) {
  const buffer = fs.readFileSync(filePath);
  if (buffer.subarray(0, 5).toString("ascii") !== "%PDF-") {
    return { valid_pdf_signature: false, page_count: null, pages_without_text: [], pages_low_text: [], error: "Invalid PDF signature" };
  }

  const task = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
  });
  const doc = await task.promise;
  const pagesWithoutText: number[] = [];
  const pagesLowText: number[] = [];

  try {
    for (let pageNo = 1; pageNo <= doc.numPages; pageNo++) {
      const page = await doc.getPage(pageNo);
      const text = await page.getTextContent();
      const joined = (text.items as Array<{ str?: string }>)
        .map((item) => item.str ?? "")
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (!joined) pagesWithoutText.push(pageNo);
      if (joined.replace(/\s/g, "").length < 120) pagesLowText.push(pageNo);
    }
    return {
      valid_pdf_signature: true,
      page_count: doc.numPages,
      pages_without_text: pagesWithoutText,
      pages_low_text: pagesLowText,
      error: null,
    };
  } finally {
    await doc.cleanup();
    await task.destroy();
  }
}

async function main() {
  const root = process.cwd();
  const manifestPath = path.join(root, "sources_manifest.csv");
  const pdfDir = path.join(root, "corpus", "data", "pdf");
  const reportPath = path.join(root, "corpus_check_report.json");

  if (!fs.existsSync(manifestPath)) throw new Error("sources_manifest.csv not found");
  const manifest = parseCsv(fs.readFileSync(manifestPath, "utf8").replace(/^\uFEFF/, ""));
  const documents = [];

  for (const source of manifest) {
    const filename = source.local_filename;
    const fullPath = path.join(pdfDir, filename);
    if (!fs.existsSync(fullPath)) {
      documents.push({
        source_id: source.source_id,
        filename,
        title: source.title,
        status: "MISSING_PDF",
        valid_pdf_signature: false,
        page_count: null,
        pages_without_text: [],
        pages_low_text: [],
      });
      continue;
    }

    try {
      const inspection = await inspectPdf(fullPath);
      documents.push({
        source_id: source.source_id,
        filename,
        title: source.title,
        status: !inspection.valid_pdf_signature
          ? "INVALID_PDF"
          : inspection.pages_without_text.length > 0
            ? "OCR_REQUIRED"
            : inspection.pages_low_text.length > 0
              ? "REVIEW_LOW_TEXT_DENSITY"
              : "OK",
        ...inspection,
      });
    } catch (error) {
      documents.push({
        source_id: source.source_id,
        filename,
        title: source.title,
        status: "PARSE_ERROR",
        valid_pdf_signature: true,
        page_count: null,
        pages_without_text: [],
        pages_low_text: [],
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const missingFiles = documents.filter((item) => item.status === "MISSING_PDF").map((item) => item.filename);
  const invalidFiles = documents.filter((item) => ["INVALID_PDF", "PARSE_ERROR"].includes(item.status));
  const needsReview = documents.filter((item) => ["OCR_REQUIRED", "REVIEW_LOW_TEXT_DENSITY"].includes(item.status));
  const report = {
    generated_at: new Date().toISOString(),
    manifest_path: "sources_manifest.csv",
    pdf_directory: "corpus/data/pdf",
    expected_pdf_count: manifest.length,
    actual_pdf_count: documents.filter((item) => item.status !== "MISSING_PDF").length,
    missing_files: missingFiles,
    invalid_files: invalidFiles.map((item) => ({ source_id: item.source_id, filename: item.filename, status: item.status, error: item.error })),
    documents,
    overall_status: missingFiles.length || invalidFiles.length ? "INCOMPLETE" : needsReview.length ? "NEEDS_REVIEW" : "OK",
  };

  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({
    report: "corpus_check_report.json",
    status: report.overall_status,
    expected: report.expected_pdf_count,
    found: report.actual_pdf_count,
    missing: missingFiles,
    needs_review: needsReview.map((item) => ({ source_id: item.source_id, pages: item.pages_low_text })),
    documents: documents.map((item) => ({
      source_id: item.source_id,
      filename: item.filename,
      status: item.status,
      page_count: item.page_count,
      pages_without_text: item.pages_without_text,
      pages_low_text: item.pages_low_text,
    })),
  }, null, 2));

  if (missingFiles.length || invalidFiles.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
