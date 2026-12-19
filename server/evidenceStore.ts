import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  generateStructuredObject,
  isGeminiConfigured,
  ThinkingLevel,
  Type,
} from "./geminiClient";
import { cleanPdfText, normalizeForIndexing } from "./textNormalization";

export type BlockType = "text_chunk" | "table" | "figure_caption";

export interface RawChunk {
  chunk_id: string;
  source_id: string;
  file_name: string;
  page_pdf: number;
  chunk_index_on_page: number;
  char_start: number;
  char_end: number;
  text: string;
}

export interface SourceMeta {
  source_id: string;
  short_name: string;
  local_filename: string;
  title: string;
  authors: string;
  year: string;
  publication: string;
  doi: string;
  url: string;
  access: string;
  role: string;
  notes: string;
  is_user_uploaded?: boolean;
  ocr_pages?: number[];
  ingestion_method?: string;
}

export interface StructuredRows {
  headers: string[];
  rows: string[][];
}

export interface EvidenceBlock {
  block_id: string;
  content_hash: string;
  block_type: BlockType;
  source_id: string;
  file_name: string;
  page_pdf: number;
  section_title: string;
  title: string;
  text: string;
  normalized_text: string;
  document_role: string;
  is_user_uploaded: boolean;
  table_id?: string;
  table_key?: string;
  figure_id?: string;
  markdown?: string;
  structured_rows?: StructuredRows;
  validation_passed?: boolean | null;
  validation_issues?: string[];
  extraction_method?: string;
  quality_status?: string;
  limitations?: string[];
  json_path?: string;
}

export interface PageContent {
  key: string;
  source_id: string;
  page_pdf: number;
  file_name: string;
  text: string;
  raw_text: string;
  char_count: number;
  needs_ocr: boolean;
}

interface UploadedDocRecord {
  source: SourceMeta;
  pdf_sha256?: string;
  extraction_version?: string;
  pages: Array<{ page_pdf: number; text: string; needs_ocr: boolean }>;
  tables: Array<{
    page_pdf: number;
    table_id: string;
    title: string;
    headers: string[];
    rows: string[][];
    extraction_method: string;
  }>;
  figures: Array<{
    page_pdf: number;
    figure_id: string;
    caption: string;
  }>;
}

interface DoclingTableReportEntry {
  source_id: string;
  table_index_in_docling: number;
  pdf_pages_1_based: number[];
  caption: string;
  table_markdown_file: string;
  table_csv_file: string;
}

interface DoclingDocReport {
  source_id: string;
  tables: DoclingTableReportEntry[];
}

export interface ChartPoint {
  x: string;
  y: string;
  note?: string;
}

export interface ChartDataSummary {
  source_id: string;
  page_pdf: number;
  figure_id: string;
  title: string;
  x_label: string;
  x_unit: string;
  y_label: string;
  y_unit: string;
  series: Array<{
    name: string;
    points: ChartPoint[];
  }>;
  summary_text: string;
  extraction_method: string;
  extracted_at: string;
}

export interface TableValidationResult {
  passed: boolean;
  cellMatchRatio: number | null;
  issues: string[];
}

export function validateTableAgainstPageText(
  headers: string[],
  rows: string[][],
  pageText: string,
  pageNeedsOcr: boolean
): TableValidationResult {
  const issues: string[] = [];
  if (headers.length < 2) {
    issues.push("Слишком мало столбцов (< 2).");
  }
  if (rows.length < 1) {
    issues.push("В таблице отсутствуют строки данных.");
  }

  const normalizedPage = normalizeForIndexing(pageText).replace(/,/g, ".");
  const numericTokens: string[] = [];
  for (const row of rows) {
    for (let i = 1; i < row.length; i++) {
      const cell = normalizeForIndexing(String(row[i] ?? "")).replace(/,/g, ".");
      const matches = cell.match(/\d+(?:\.\d+)?/g);
      if (matches) numericTokens.push(...matches);
    }
  }

  if (pageNeedsOcr || normalizedPage.replace(/\s+/g, "").length < 80) {
    if (pageNeedsOcr) {
      issues.push("Страница требует OCR: автосверка числовых ячеек с текстом невозможна.");
    }
    return {
      passed: issues.length === 0,
      cellMatchRatio: null,
      issues,
    };
  }

  if (numericTokens.length === 0) {
    return {
      passed: issues.length === 0,
      cellMatchRatio: 1,
      issues,
    };
  }

  let matched = 0;
  for (const num of numericTokens) {
    const esc = num.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(?<![0-9.])${esc}(?![0-9.])`).test(normalizedPage)) {
      matched++;
    }
  }

  const ratio = Number((matched / numericTokens.length).toFixed(4));
  if (numericTokens.length >= 2 && ratio < 0.7) {
    issues.push(
      `Числовые ячейки таблицы не подтверждены текстом страницы PDF (совпало ${matched} из ${numericTokens.length}, ${(ratio * 100).toFixed(1)}%).`
    );
  }

  return {
    passed: issues.length === 0,
    cellMatchRatio: ratio,
    issues,
  };
}

const ROOT_DIR = process.cwd();
const PDF_EXTRACTION_VERSION = "poppler-layout-columns-v1";
const CHUNKS_PATH = path.join(ROOT_DIR, "data_processed", "chunks.jsonl");
const SOURCES_CSV_PATH = path.join(ROOT_DIR, "sources_manifest.csv");
const REPORTS_DIR = path.join(ROOT_DIR, "reports");
const DOCLING_DIR = path.join(ROOT_DIR, "data_processed", "docling_trial");
function getUploadDir(): string {
  return process.env.RAG_UPLOAD_DIR?.trim()
    ? path.resolve(process.env.RAG_UPLOAD_DIR)
    : path.join(ROOT_DIR, "data_processed", "uploaded_docs");
}
function getUploadPdfDir(): string {
  return path.join(getUploadDir(), "pdfs");
}
function getUploadManifestPath(): string {
  return path.join(getUploadDir(), "uploaded_manifest.json");
}
const EXTRACTED_CHARTS_PATH = path.join(ROOT_DIR, "data_processed", "extracted_charts.json");
const DATASET_V1_PATH = path.join(ROOT_DIR, "evaluation_dataset.json");
const DATASET_V2_PATH = path.join(ROOT_DIR, "evaluation_dataset_v2.json");
const DATASET_V3_PATH = path.join(ROOT_DIR, "evaluation_dataset_v3.json");

function sha1Short(text: string): string {
  return crypto.createHash("sha1").update(text).digest("hex").slice(0, 12);
}

export function writeJsonAtomically(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tempPath, JSON.stringify(value, null, 2), "utf-8");
    fs.renameSync(tempPath, filePath);
  } catch (error) {
    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    throw error;
  }
}

function parseCsv(content: string): Record<string, string>[] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (inQuotes) {
      if (ch === '"') {
        if (content[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentField);
      currentField = "";
    } else if (ch === "\n") {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
    } else if (ch !== "\r") {
      currentField += ch;
    }
  }
  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }
  if (rows.length < 2) return [];
  const headers = rows[0];
  return rows
    .slice(1)
    .filter((r) => r.length === headers.length && r.some((cell) => cell.trim() !== ""))
    .map((r) => {
      const obj: Record<string, string> = {};
      headers.forEach((h, idx) => {
        obj[h] = r[idx] ?? "";
      });
      return obj;
    });
}

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "number" && Number.isInteger(value)) return String(value);
  return cleanPdfText(String(value));
}

function rowsToMarkdown(title: string, headers: string[], rows: string[][]): string {
  const lines: string[] = [`Таблица: ${title}`, ""];
  if (headers.length === 0) {
    lines.push("Пустая таблица.");
    return lines.join("\n");
  }
  lines.push(headers.join(" | "));
  lines.push(headers.map(() => "---").join(" | "));
  for (const row of rows) {
    lines.push(row.map((c) => c || "—").join(" | "));
  }
  return lines.join("\n");
}

function formatCuratedTableData(data: Record<string, unknown>): {
  markdown: string;
  structured_rows: StructuredRows;
} {
  const title = cleanPdfText(String(data.table_title || data.title || "Без подписи"));
  if (Array.isArray(data.samples)) {
    const samples = data.samples as Array<{
      sample?: string;
      measurements?: Array<{
        cycle?: number;
        flow_rate_ml_min?: number;
        h2_vol_percent?: number;
        conversion_percent?: number;
      }>;
    }>;
    if (samples.length === 0) {
      return { markdown: rowsToMarkdown(title, [], []), structured_rows: { headers: [], rows: [] } };
    }
    const firstMeasurements = samples[0].measurements ?? [];
    const conditions = firstMeasurements.map((m) => ({
      cycle: m.cycle,
      flow: m.flow_rate_ml_min,
      h2: m.h2_vol_percent,
      key: `${m.cycle}|${m.flow_rate_ml_min}|${m.h2_vol_percent}`,
    }));
    const headers = [
      "Образец",
      ...conditions.map((c) => `Цикл ${c.cycle}; ${c.flow} мл/мин; H₂ ${c.h2}%`),
    ];
    const tableRows: string[][] = [];
    for (const sample of samples) {
      const byCond = new Map<string, number | undefined>();
      for (const m of sample.measurements ?? []) {
        byCond.set(`${m.cycle}|${m.flow_rate_ml_min}|${m.h2_vol_percent}`, m.conversion_percent);
      }
      const rowValues = conditions.map((c) => {
        const val = byCond.get(c.key);
        return val !== undefined && val !== null ? `${formatCellValue(val)}%` : "—";
      });
      tableRows.push([cleanPdfText(sample.sample || "—"), ...rowValues]);
    }
    const md =
      rowsToMarkdown(title, headers, tableRows) +
      "\n\nРасход — мл/мин; концентрация H₂ — об.%; конверсия — %.";
    return { markdown: md, structured_rows: { headers, rows: tableRows } };
  }

  const rows = data.rows as Array<Record<string, unknown>> | undefined;
  const columns = data.columns as string[] | undefined;
  if (Array.isArray(rows) && rows.length > 0) {
    const headers =
      Array.isArray(columns) && columns.length > 0
        ? columns.map((c) => cleanPdfText(String(c)))
        : Object.keys(rows[0]).map((k) => cleanPdfText(k));
    const rawColKeys = data.column_keys as string[] | undefined;
    const firstRowKeys = Object.keys(rows[0]);
    const columnKeys =
      Array.isArray(rawColKeys) && rawColKeys.length === headers.length
        ? rawColKeys
        : firstRowKeys.length === headers.length
        ? firstRowKeys
        : headers;
    const tableRows: string[][] = rows.map((row) =>
      columnKeys.map((k) => formatCellValue(row[k]))
    );
    return {
      markdown: rowsToMarkdown(title, headers, tableRows),
      structured_rows: { headers, rows: tableRows },
    };
  }

  return { markdown: rowsToMarkdown(title, [], []), structured_rows: { headers: [], rows: [] } };
}

function cleanDoclingCell(cell: string): string {
  return cleanPdfText(
    cell
      .replace(/\uFFFD1/g, "⁻¹")
      .replace(/\uFFFD/g, "")
      .replace(/\s+/g, " ")
      .trim()
  );
}

function parseDoclingMarkdownTable(
  rawMd: string,
  fallbackCaption: string
): {
  title: string;
  headers: string[];
  rows: string[][];
  issues: string[];
  passed: boolean;
} {
  const lines = rawMd.split(/\r?\n/).map((l) => l.trim());
  const nonEmpty = lines.filter(Boolean);
  const tableStart = nonEmpty.findIndex((l) => l.startsWith("|") && l.includes("|"));

  let title = cleanDoclingCell(fallbackCaption);
  if (!title && tableStart > 0) {
    title = cleanDoclingCell(nonEmpty.slice(0, tableStart).join(" "));
  }
  if (!title) title = "Таблица без подписи";

  if (tableStart === -1) {
    return {
      title,
      headers: [],
      rows: [],
      issues: ["Не найдена структура Markdown-таблицы"],
      passed: false,
    };
  }

  const parsePipeLine = (line: string): string[] => {
    const trimmed = line.replace(/^\|/, "").replace(/\|$/, "");
    return trimmed.split("|").map((c) => cleanDoclingCell(c));
  };

  const tableLines = nonEmpty.slice(tableStart).filter((l) => l.startsWith("|"));
  const headers = parsePipeLine(tableLines[0] ?? "");
  const dataLines = tableLines.slice(1).filter((l) => !/^\|[\s:-]+\|$/.test(l) && !/^[|\s:-]+$/.test(l));
  const rows = dataLines.map(parsePipeLine);

  const issues: string[] = [];
  if (rawMd.includes("\uFFFD")) {
    issues.push("Исходник содержал повреждённые символы кодировки (U+FFFD)");
  }
  if (headers.length < 2) {
    issues.push("Слишком мало столбцов (< 2)");
  }
  if (rows.length < 2) {
    issues.push("Слишком мало строк данных (< 2): возможный ложноположительный фрагмент");
  }
  if (headers.some((h) => h.length > 95)) {
    issues.push("Заголовок столбца содержит слившийся текст подписи или раздела");
  }
  if (headers.some((h) => /\b\d+\.\d+\.\d+\./.test(h)) || rows.some((r) => r.some((c) => /\b\d+\.\d+\.\d+\./.test(c)))) {
    issues.push("Обнаружен захват заголовка соседнего раздела статьи");
  }
  if (!/table\s*\d+|таблиц/i.test(title)) {
    issues.push("Отсутствует явная подпись вида Table N (возможный фрагмент таблицы)");
  }
  const inconsistentRows = rows.filter((r) => r.length !== headers.length).length;
  if (inconsistentRows > 0) {
    issues.push(`Несовпадение числа столбцов в ${inconsistentRows} строках`);
  }

  const passed = issues.length === 0;
  return { title, headers, rows, issues, passed };
}

function extractTableIdFromTitle(title: string, fallbackIdx: number): string {
  const m = title.match(/\b(Table\s*\d+)\b/i);
  if (m) return m[1].replace(/\s+/g, " ").replace(/^table/i, "Table");
  return `AutoTable ${fallbackIdx}`;
}

function detectSectionTitle(text: string, fallbackSection: string): string {
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const clean = line.trim();
    if (/^(?:\d+(?:\.\d+)*\.?\s+[A-Z][A-Za-z0-9\s,'()-]{4,80}|Abstract|Introduction|Conclusions?|Experimental|Results(?:\s+and\s+discussion)?)$/i.test(clean)) {
      return clean;
    }
  }
  return fallbackSection;
}

export function splitIntoSemanticPassages(
  pageText: string,
  targetChars = 950,
  overlapChars = 140
): Array<{ text: string; section_title: string }> {
  const cleaned = cleanPdfText(pageText);
  if (!cleaned) return [];

  // Blank-line boundaries are significant: PDF extraction uses them to separate
  // columns, captions and paragraphs. Never pack text across those boundaries.
  const paragraphs = cleaned
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s*\n\s*/g, " ").replace(/\s+/g, " ").trim())
    .filter((p) => p.length > 0);

  const passages: Array<{ text: string; section_title: string }> = [];
  let currentSection = "Основной текст";

  for (const para of paragraphs) {
    const units = para.length <= targetChars
      ? [para]
      : para.split(/(?<=[.!?])\s+(?=[A-Za-zА-ЯЁа-яё0-9([])/).map((s) => s.trim()).filter(Boolean);
    let bufferUnits: string[] = [];
    let bufferLen = 0;

    for (const unit of units) {
      const maybeSection = detectSectionTitle(unit, "");
      if (maybeSection && unit.length < 110) currentSection = maybeSection;

      if (bufferLen > 0 && bufferLen + 1 + unit.length > targetChars) {
        passages.push({ text: bufferUnits.join(" ").trim(), section_title: currentSection });
        const lastUnit = bufferUnits[bufferUnits.length - 1] ?? "";
        if (lastUnit.length > 0 && lastUnit.length <= overlapChars * 1.6) {
          bufferUnits = [lastUnit, unit];
          bufferLen = lastUnit.length + 1 + unit.length;
        } else {
          bufferUnits = [unit];
          bufferLen = unit.length;
        }
      } else {
        bufferUnits.push(unit);
        bufferLen += (bufferUnits.length > 1 ? 1 : 0) + unit.length;
      }
    }

    if (bufferUnits.length > 0) {
      passages.push({ text: bufferUnits.join(" ").trim(), section_title: currentSection });
    }
  }

  return passages;
}

export function extractFigureCaptionsFromPage(
  sourceId: string,
  fileName: string,
  pagePdf: number,
  pageText: string,
  docRole: string,
  isUploaded: boolean
): EvidenceBlock[] {
  const cleaned = cleanPdfText(pageText);
  const blocks: EvidenceBlock[] = [];
  const seenFig = new Set<string>();

  // Match figure captions like "Figure 6. (a) Hydrogen..." or "Fig. 8 (a) ..."
  const regex = /(?:^|\n)\s*((?:Fig(?:ure)?\.?\s*\d+[a-z]?)(?:\s*[.:]\s*|\s+)[^\n]{15,700}(?:\n(?![A-Z0-9]+\.\s|\d+\.\d+|Table\s*\d+|Fig)[^\n]{10,500}){0,3})/gim;
  for (const match of cleaned.matchAll(regex)) {
    const rawCaption = match[1].replace(/\s+/g, " ").trim();
    const idMatch = rawCaption.match(/^(Fig(?:ure)?\.?\s*\d+[a-z]?)/i);
    if (!idMatch) continue;
    const figNumMatch = idMatch[1].match(/\d+[a-z]?/i);
    const figId = figNumMatch ? `Fig. ${figNumMatch[0]}` : idMatch[1];

    // Skip inline narrative citations like "Figure 6 shows..." when a dedicated caption also exists or keep short description
    const isNarrativeRef = /^Fig(?:ure)?\.?\s*\d+[a-z]?\s+(?:shows|presents|displays|illustrates|depicts|compares|summarizes|gives|is|are|was|were)\b/i.test(
      rawCaption
    );
    const dedupKey = `${sourceId}:${pagePdf}:${figId.toLowerCase()}`;
    if (seenFig.has(dedupKey)) continue;
    if (isNarrativeRef && rawCaption.length < 90) continue;

    seenFig.add(dedupKey);
    const blockId = `${sourceId}_p${String(pagePdf).padStart(3, "0")}_fig_${figId.replace(/[^a-z0-9]/gi, "")}`;
    blocks.push({
      block_id: blockId,
      content_hash: sha1Short(rawCaption),
      block_type: "figure_caption",
      source_id: sourceId,
      file_name: fileName,
      page_pdf: pagePdf,
      section_title: "Подпись к рисунку",
      title: `${figId} (${sourceId}, PDF p. ${pagePdf})`,
      figure_id: figId,
      text: rawCaption,
      normalized_text: normalizeForIndexing(rawCaption),
      document_role: docRole,
      is_user_uploaded: isUploaded,
      extraction_method: isNarrativeRef ? "narrative_figure_context" : "caption_pattern",
      quality_status: isNarrativeRef ? "figure_context" : "figure_caption",
    });
  }

  return blocks;
}

export interface OcrPageStatus {
  detected: number[];
  processed: number[];
  unresolved: number[];
}

export function getOcrPageStatus(
  pages: Array<{ page_pdf: number; text: string; needs_ocr: boolean }>,
  detectedPages: number[]
): OcrPageStatus {
  const processed = detectedPages.filter((pageNo) => {
    const page = pages.find((item) => item.page_pdf === pageNo);
    return Boolean(page && !page.needs_ocr && page.text.replace(/\s+/g, "").length >= 120);
  });
  return {
    detected: [...detectedPages],
    processed,
    unresolved: detectedPages.filter((pageNo) => !processed.includes(pageNo)),
  };
}

export function splitPopplerLayoutColumns(rawPage: string): string {
  const lines = rawPage.replace(/\r/g, "").split("\n");
  const gapPositions: number[] = [];
  for (const line of lines) {
    for (const match of line.matchAll(/ {8,}/g)) {
      const start = match.index ?? -1;
      const end = start + match[0].length;
      if (start >= 0 && line.slice(0, start).trim() && line.slice(end).trim()) {
        gapPositions.push(start);
      }
    }
  }

  if (gapPositions.length < 8) return cleanPdfText(rawPage);
  gapPositions.sort((a, b) => a - b);
  let bestStart = 0;
  let bestEnd = 0;
  let right = 0;
  for (let left = 0; left < gapPositions.length; left++) {
    while (right < gapPositions.length && gapPositions[right] - gapPositions[left] <= 12) right++;
    if (right - left > bestEnd - bestStart) {
      bestStart = left;
      bestEnd = right;
    }
  }
  const cluster = gapPositions.slice(bestStart, bestEnd);
  if (cluster.length < 8) return cleanPdfText(rawPage);
  const splitAt = cluster[Math.floor(cluster.length / 2)];

  const leftLines: string[] = [];
  const rightLines: string[] = [];
  for (const line of lines) {
    const left = line.slice(0, splitAt).trim();
    const rightText = line.slice(splitAt).trim();
    if (left) leftLines.push(left);
    if (rightText) rightLines.push(rightText);
  }
  if (leftLines.length < 5 || rightLines.length < 5) return cleanPdfText(rawPage);

  return cleanPdfText(\`\${leftLines.join("\\n")}\\n\\n\${rightLines.join("\\n")}\`);
}

function extractPagesWithPoppler(
  buffer: Buffer
): Array<{ page_pdf: number; text: string; needs_ocr: boolean }> | null {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-poppler-"));
  const tempPdf = path.join(tempDir, "source.pdf");
  try {
    fs.writeFileSync(tempPdf, buffer);
    const output = execFileSync(
      "pdftotext",
      ["-layout", "-enc", "UTF-8", tempPdf, "-"],
      { encoding: "utf8", maxBuffer: 128 * 1024 * 1024 }
    );
    const rawPages = output.split("\\f");
    if (rawPages.length > 1 && rawPages[rawPages.length - 1].trim() === "") rawPages.pop();
    if (rawPages.length === 0) return null;
    return rawPages.map((raw, index) => {
      const text = splitPopplerLayoutColumns(raw);
      return {
        page_pdf: index + 1,
        text,
        needs_ocr: text.replace(/\\s/g, "").length < 40,
      };
    });
  } catch {
    // Poppler is optional at runtime; fall back to PDF.js on Windows or minimal installs.
    return null;
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function extractPagesWithPdf(
  buffer: Buffer
): Promise<Array<{ page_pdf: number; text: string; needs_ocr: boolean }>> {
  return extractPagesWithPoppler(buffer) ?? await extractPagesWithPdf(buffer);
}

async function extractPagesWithPdfJs(buffer: Buffer): Promise<Array<{ page_pdf: number; text: string; needs_ocr: boolean }>> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
  });
  const doc = await loadingTask.promise;
  const pages: Array<{ page_pdf: number; text: string; needs_ocr: boolean }> = [];

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const textContent = await page.getTextContent();
    const viewportWidth = page.getViewport({ scale: 1 }).width;
    const items = (textContent.items as Array<{ str?: string; transform?: number[]; width?: number }>)
      .map((item) => ({
        str: item.str ?? "",
        x: item.transform?.[4] ?? 0,
        y: item.transform?.[5] ?? 0,
      }))
      .filter((item) => item.str.trim().length > 0);

    // Detect a real two-column layout from the largest horizontal gap between
    // text-item origins. A few centered labels/equations must not create a false column.
    const sortedX = items.map((item) => item.x).sort((a, b) => a - b);
    let splitX: number | null = null;
    let largestGap = 0;
    for (let i = Math.floor(sortedX.length * 0.15); i < Math.ceil(sortedX.length * 0.85) - 1; i++) {
      const gap = sortedX[i + 1] - sortedX[i];
      if (gap > largestGap) {
        largestGap = gap;
        splitX = (sortedX[i] + sortedX[i + 1]) / 2;
      }
    }
    const isTwoColumn = splitX !== null
      && largestGap > viewportWidth * 0.075
      && items.filter((item) => item.x < splitX!).length >= Math.max(10, items.length * 0.2)
      && items.filter((item) => item.x >= splitX!).length >= Math.max(10, items.length * 0.2);

    const columnGroups = isTwoColumn
      ? [
          items.filter((item) => item.x < splitX!),
          items.filter((item) => item.x >= splitX!),
        ]
      : [items];

    const columnTexts: string[] = [];
    for (const columnItems of columnGroups) {
      const columnLines: string[] = [];
      const lineBuckets: Array<{ y: number; items: Array<{ x: number; str: string }> }> = [];
      for (const item of columnItems) {
        const bucket = lineBuckets.find((line) => Math.abs(line.y - item.y) <= 3.5);
        if (bucket) bucket.items.push({ x: item.x, str: item.str });
        else lineBuckets.push({ y: item.y, items: [{ x: item.x, str: item.str }] });
      }

      lineBuckets.sort((left, right) => right.y - left.y);
      for (const line of lineBuckets) {
        line.items.sort((left, right) => left.x - right.x);
        const text = line.items.map((item) => item.str).join(" ").replace(/\s+/g, " ").trim();
        if (text) columnLines.push(text);
      }
      if (columnLines.length > 0) columnTexts.push(columnLines.join("\n"));
    }

    // Preserve a hard boundary between columns. Without it, passage chunking can
    // join the bottom of the left column to the top of the right column, creating
    // apparently fluent but factually corrupted sentences.
    const pageText = cleanPdfText(columnTexts.join("\n\n"));
    pages.push({
      page_pdf: p,
      text: pageText,
      needs_ocr: pageText.replace(/\s+/g, "").length < 120,
    });
  }
  await doc.cleanup();
  await loadingTask.destroy();
  return pages;
}

export class EvidenceStore {
  public legacyChunks: RawChunk[] = [];
  public sources: SourceMeta[] = [];
  public pages = new Map<string, PageContent>();
  public blocks: EvidenceBlock[] = [];
  public tableBlocks: EvidenceBlock[] = [];
  public figureBlocks: EvidenceBlock[] = [];
  public textBlocks: EvidenceBlock[] = [];
  public datasetV1: Record<string, unknown> = {};
  public datasetV2: Record<string, unknown> = {};
  public datasetV3: Record<string, unknown> = {};
  public benchmarkSummary: Record<string, unknown> = {};
  public contextFormatSummary: Record<string, unknown> = {};
  public structuredGenV2Summary: Record<string, unknown> = {};

  constructor() {
    this.reload();
  }

  public reload(): void {
    this.legacyChunks = this.loadRawChunks();
    const baseSources = this.loadBaseSources();
    const uploadedDocs = this.loadUploadedDocs();

    this.sources = [...baseSources, ...uploadedDocs.filter((u) => !baseSources.some((src) => src.source_id.toUpperCase() === u.source.source_id.toUpperCase())).map((u) => u.source)];
    const roleMap = new Map(this.sources.map((s) => [s.source_id, s.role || "corpus"]));

    // 1. Reconstruct base pages from chunks.jsonl and repair encodings
    this.pages = this.buildBasePages(this.legacyChunks);
    for (const uDoc of uploadedDocs) {
      for (const p of uDoc.pages) {
        const key = `${uDoc.source.source_id}:${p.page_pdf}`;
        this.pages.set(key, {
          key,
          source_id: uDoc.source.source_id,
          page_pdf: p.page_pdf,
          file_name: uDoc.source.local_filename,
          text: p.text,
          raw_text: p.text,
          char_count: p.text.length,
          needs_ocr: p.needs_ocr,
        });
      }
    }

    // 2. Build clean semantic text_chunk blocks + figure_caption blocks
    const textBlocks: EvidenceBlock[] = [];
    const figureBlocks: EvidenceBlock[] = [];

    for (const page of this.pages.values()) {
      const role = roleMap.get(page.source_id) ?? "corpus";
      const isUploaded = uploadedDocs.some((u) => u.source.source_id === page.source_id);

      const passages = splitIntoSemanticPassages(page.text);
      passages.forEach((p, idx) => {
        const blockId = `${page.source_id}_p${String(page.page_pdf).padStart(3, "0")}_b${String(idx + 1).padStart(3, "0")}`;
        textBlocks.push({
          block_id: blockId,
          content_hash: sha1Short(p.text),
          block_type: "text_chunk",
          source_id: page.source_id,
          file_name: page.file_name,
          page_pdf: page.page_pdf,
          section_title: p.section_title,
          title: `${page.source_id} · PDF p. ${page.page_pdf} · ${p.section_title}`,
          text: p.text,
          normalized_text: normalizeForIndexing(p.text),
          document_role: role,
          is_user_uploaded: isUploaded,
          extraction_method: isUploaded ? "pdf_layout_semantic_chunk" : "reconstructed_semantic_chunk",
          quality_status: page.needs_ocr ? "low_text_density" : "clean",
        });
      });

      const figs = extractFigureCaptionsFromPage(
        page.source_id,
        page.file_name,
        page.page_pdf,
        page.text,
        role,
        isUploaded
      );
      figureBlocks.push(...figs);
    }

    // Also include Gemini-extracted figure captions from uploaded docs if not already matched
    for (const uDoc of uploadedDocs) {
      for (const fig of uDoc.figures) {
        const dup = figureBlocks.find(
          (f) =>
            f.source_id === uDoc.source.source_id &&
            f.page_pdf === fig.page_pdf &&
            f.figure_id?.toLowerCase() === fig.figure_id.toLowerCase()
        );
        if (!dup && fig.caption.trim()) {
          figureBlocks.push({
            block_id: `${uDoc.source.source_id}_p${String(fig.page_pdf).padStart(3, "0")}_fig_${fig.figure_id.replace(/[^a-z0-9]/gi, "")}`,
            content_hash: sha1Short(fig.caption),
            block_type: "figure_caption",
            source_id: uDoc.source.source_id,
            file_name: uDoc.source.local_filename,
            page_pdf: fig.page_pdf,
            section_title: "Подпись к рисунку",
            title: `${fig.figure_id} (${uDoc.source.source_id}, PDF p. ${fig.page_pdf})`,
            figure_id: fig.figure_id,
            text: cleanPdfText(fig.caption),
            normalized_text: normalizeForIndexing(fig.caption),
            document_role: uDoc.source.role || "uploaded",
            is_user_uploaded: true,
            extraction_method: "gemini_multimodal_pdf",
            quality_status: "figure_caption",
          });
        }
      }
    }

// Merge provisional numerical graph transcriptions into the matching figure evidence.
    if (fs.existsSync(REPORTS_DIR)) {
      const figureFiles = fs.readdirSync(REPORTS_DIR).filter((file) => /^figure.*_structured\.json$/i.test(file)).sort();
      for (const file of figureFiles) {
        const data = this.readJsonSafe(path.join(REPORTS_DIR, file));
        const sourceId = String(data.source_id || "");
        const pagePdf = Number(data.pdf_page || 0);
        const figureId = String(data.figure_id || "");
        if (!sourceId || pagePdf < 1 || !figureId || !Array.isArray(data.series)) continue;

        const xAxis = data.x_axis as { label?: string; unit?: string; values?: number[] } | undefined;
        const yAxis = data.y_axis as { label?: string; unit?: string } | undefined;
        const seriesData = data.series as Array<{ name?: string; points?: number[] }>;
        const xValues = Array.isArray(xAxis?.values) ? xAxis.values : [];
        const xUnit = String(xAxis?.unit || "");
        const yUnit = String(yAxis?.unit || "");
        const seriesLines = seriesData.map((series) => {
          const points = (series.points || []).map((value, index) =>
            `${xValues[index] ?? index + 1} ${xUnit}: ${value} ${yUnit}`
          );
          return `${series.name || "Series"}: ${points.join("; ")}`;
        });
        const dataText = [
          `${figureId}. ${String(data.caption || "")}`,
          `Axes: ${String(xAxis?.label || "x")} (${xUnit}); ${String(yAxis?.label || "y")} (${yUnit}).`,
          `Approximate digitized values: ${seriesLines.join(" | ")}`,
          "These are approximate graph readings, not exact tabulated values.",
        ].join("\n");

        const figureNumber = figureId.match(/\d+/)?.[0];
        const existing = figureBlocks.find((block) =>
          block.source_id === sourceId &&
          block.page_pdf === pagePdf &&
          block.figure_id?.match(/\d+/)?.[0] === figureNumber
        );
        if (existing) {
          existing.text = `${existing.text}\n${dataText}`;
          existing.normalized_text = normalizeForIndexing(existing.text);
          existing.content_hash = sha1Short(existing.text);
          existing.title = `${figureId} · ${String(data.caption || existing.title)}`;
          existing.extraction_method = "PDF text caption + provisional graph-data transcription";
          existing.quality_status = "provisional_digitized";
          existing.validation_passed = false;
          existing.limitations = [
            ...(existing.limitations || []),
            "Approximate graph readings; independent pixel-level digitization is pending.",
          ];
        } else {
          figureBlocks.push({
            block_id: `figdata_${sourceId}_p${pagePdf}_${figureId.replace(/\s+/g, "_")}`,
            content_hash: sha1Short(dataText),
            block_type: "figure_caption",
            source_id: sourceId,
            file_name: String(data.source_file || this.sources.find((source) => source.source_id === sourceId)?.local_filename || ""),
            page_pdf: pagePdf,
            section_title: `График (${figureId})`,
            title: `${figureId} · ${String(data.caption || "")}`,
            figure_id: figureId,
            text: dataText,
            normalized_text: normalizeForIndexing(dataText),
            document_role: roleMap.get(sourceId) ?? "corpus",
            is_user_uploaded: false,
            extraction_method: "provisional graph-data transcription",
            quality_status: "provisional_digitized",
            validation_passed: false,
            limitations: ["Approximate graph readings; independent pixel-level digitization is pending."],
          });
        }
      }
    }

    
    // Merge runtime-digitized charts saved in extracted_charts.json
    for (const chart of this.loadExtractedCharts()) {
      const existing = figureBlocks.find(
        (b) =>
          b.source_id.toUpperCase() === chart.source_id.toUpperCase() &&
          b.page_pdf === chart.page_pdf &&
          (b.figure_id ?? "").toLowerCase() === chart.figure_id.toLowerCase()
      );
      const chartText = [
        `${chart.figure_id}. ${chart.title}`,
        `Оси: X=${chart.x_label} (${chart.x_unit}), Y=${chart.y_label} (${chart.y_unit}).`,
        chart.summary_text,
        ...chart.series.map(
          (s) => `${s.name}: ${s.points.map((pt) => `${pt.x}${chart.x_unit ? ` ${chart.x_unit}` : ""} -> ${pt.y}${chart.y_unit ? ` ${chart.y_unit}` : ""}`).join("; ")}`
        ),
      ].join("\n");
      if (existing) {
        existing.text = `${existing.text}\n${chartText}`;
        existing.normalized_text = normalizeForIndexing(existing.text);
        existing.content_hash = sha1Short(existing.text);
        existing.extraction_method = chart.extraction_method;
        existing.quality_status = "chart_digitized";
      } else {
        figureBlocks.push({
          block_id: `chart_${chart.source_id}_p${chart.page_pdf}_${chart.figure_id.replace(/[^a-z0-9]/gi, "")}`,
          content_hash: sha1Short(chartText),
          block_type: "figure_caption",
          source_id: chart.source_id,
          file_name: this.sources.find((s) => s.source_id === chart.source_id)?.local_filename ?? "",
          page_pdf: chart.page_pdf,
          section_title: `Оцифрованный график (${chart.figure_id})`,
          title: `${chart.figure_id} · ${chart.title}`,
          figure_id: chart.figure_id,
          text: chartText,
          normalized_text: normalizeForIndexing(chartText),
          document_role: roleMap.get(chart.source_id) ?? "corpus",
          is_user_uploaded: false,
          extraction_method: chart.extraction_method,
          quality_status: "chart_digitized",
        });
      }
    }

    // 3. Load curated tables + all 18 Docling tables + uploaded PDF tables
    const tableBlocks = this.loadAllTables(roleMap, uploadedDocs);

    this.textBlocks = textBlocks;
    this.figureBlocks = figureBlocks;
    this.tableBlocks = tableBlocks;
    this.blocks = [...textBlocks, ...tableBlocks, ...figureBlocks];

    this.datasetV1 = this.readJsonSafe(DATASET_V1_PATH);
    this.datasetV2 = this.readJsonSafe(DATASET_V2_PATH);
    this.datasetV3 = this.readJsonSafe(DATASET_V3_PATH);
    this.benchmarkSummary = this.readJsonSafe(path.join(REPORTS_DIR, "retrieval_benchmark_unified.json"));
    this.contextFormatSummary = this.readJsonSafe(path.join(REPORTS_DIR, "context_format_official_summary.json"));
    this.structuredGenV2Summary = this.readJsonSafe(path.join(REPORTS_DIR, "structured_generation_v2_evaluation.json"));
  }

  private loadExtractedCharts(): ChartDataSummary[] {
    if (!fs.existsSync(EXTRACTED_CHARTS_PATH)) return [];
    try {
      const raw = fs.readFileSync(EXTRACTED_CHARTS_PATH, "utf-8");
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as ChartDataSummary[]) : [];
    } catch {
      return [];
    }
  }

  private readJsonSafe(filePath: string): Record<string, unknown> {
    if (!fs.existsSync(filePath)) return {};
    const raw = fs.readFileSync(filePath, "utf-8").replace(/^\uFEFF/, "");
    return JSON.parse(raw) as Record<string, unknown>;
  }

  private loadRawChunks(): RawChunk[] {
    if (!fs.existsSync(CHUNKS_PATH)) return [];
    const raw = fs.readFileSync(CHUNKS_PATH, "utf-8");
    const list: RawChunk[] = [];
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const chunk = JSON.parse(line) as RawChunk;
      if (chunk.text && chunk.text.trim()) {
        list.push(chunk);
      }
    }
    return list;
  }

  private loadBaseSources(): SourceMeta[] {
    if (!fs.existsSync(SOURCES_CSV_PATH)) return [];
    const raw = fs.readFileSync(SOURCES_CSV_PATH, "utf-8").replace(/^\uFEFF/, "");
    return parseCsv(raw).map((r) => ({
      ...(r as unknown as SourceMeta),
      is_user_uploaded: false,
    }));
  }

  private loadUploadedDocs(): UploadedDocRecord[] {
    if (!fs.existsSync(getUploadManifestPath())) return [];
    try {
      const raw = fs.readFileSync(getUploadManifestPath(), "utf-8");
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as UploadedDocRecord[]) : [];
    } catch {
      return [];
    }
  }

  private saveUploadedDocs(docs: UploadedDocRecord[]): void {
    fs.mkdirSync(getUploadPdfDir(), { recursive: true });
    writeJsonAtomically(getUploadManifestPath(), docs);
  }

  private buildBasePages(chunks: RawChunk[]): Map<string, PageContent> {
    const grouped = new Map<string, RawChunk[]>();
    for (const c of chunks) {
      const key = `${c.source_id}:${c.page_pdf}`;
      const list = grouped.get(key) ?? [];
      list.push(c);
      grouped.set(key, list);
    }

    const pages = new Map<string, PageContent>();
    for (const [key, pageChunks] of grouped.entries()) {
      pageChunks.sort((a, b) => a.chunk_index_on_page - b.chunk_index_on_page);
      let fullText = "";
      let currentEnd = 0;
      for (const ch of pageChunks) {
        if (fullText.length === 0) {
          fullText = ch.text;
          currentEnd = ch.char_end;
        } else {
          const overlap = Math.max(0, currentEnd - ch.char_start);
          const slice = overlap < ch.text.length ? ch.text.slice(overlap) : "";
          fullText += slice;
          currentEnd = Math.max(currentEnd, ch.char_end);
        }
      }
      const first = pageChunks[0];
      const cleaned = cleanPdfText(fullText);
      pages.set(key, {
        key,
        source_id: first.source_id,
        page_pdf: Number(first.page_pdf),
        file_name: first.file_name,
        text: cleaned,
        raw_text: fullText.trim(),
        char_count: cleaned.length,
        needs_ocr: cleaned.replace(/\s+/g, "").length < 120,
      });
    }
    return pages;
  }

  private loadAllTables(
    roleMap: Map<string, string>,
    uploadedDocs: UploadedDocRecord[]
  ): EvidenceBlock[] {
    const byTableKey = new Map<string, EvidenceBlock>();
    const sourceFileMap = new Map(this.sources.map((s) => [s.source_id, s.local_filename]));

    // A. Load curated structured tables first (highest precedence when validated)
    if (fs.existsSync(REPORTS_DIR)) {
      const files = fs
        .readdirSync(REPORTS_DIR)
        .filter((f) => /^table.*_structured\.json$/i.test(f))
        .sort();

      for (const file of files) {
        const fullPath = path.join(REPORTS_DIR, file);
        const data = this.readJsonSafe(fullPath);
        const sourceId = data.source_id as string | undefined;
        const page = data.pdf_page as number | undefined;
        const tableId = data.table_id as string | undefined;
        if (!sourceId || page === undefined || !tableId) continue;

        const { markdown, structured_rows } = formatCuratedTableData(data);
        const validation = (data.validation as { passed?: boolean } | undefined) ?? {};
        const title = cleanPdfText(String(data.table_title || data.title || "Без подписи"));
        const tableKey = `${sourceId}:p${Number(page)}:${tableId}`;
        const validationPassed = validation.passed ?? true;
        const fullText = `${tableId} ${title}\n${markdown}`;

        byTableKey.set(tableKey, {
          block_id: `tbl_${sourceId}_p${Number(page)}_${tableId.replace(/\s+/g, "_")}`,
          content_hash: sha1Short(fullText),
          block_type: "table",
          source_id: sourceId,
          file_name: String(data.source_file || data.pdf_file || sourceFileMap.get(sourceId) || ""),
          page_pdf: Number(page),
          section_title: `Таблица (${tableId})`,
          title,
          table_id: tableId,
          table_key: tableKey,
          text: fullText,
          normalized_text: normalizeForIndexing(fullText),
          markdown,
          structured_rows,
          validation_passed: validationPassed,
          validation_issues: validation.passed === true ? [] : ["Курируемая схема: внешняя ячейковая перекрёстная сверка не запускалась"],
          extraction_method: String(data.extraction_method || "Curated JSON"),
          quality_status: "curated",
          limitations: Array.isArray(data.limitations) ? data.limitations.map(String) : [],
          json_path: path.relative(ROOT_DIR, fullPath),
          document_role: roleMap.get(sourceId) ?? "corpus",
          is_user_uploaded: false,
        });
      }
    }

    // B. Load all 18 Docling-extracted tables from A01..A08
    if (fs.existsSync(DOCLING_DIR)) {
      const subdirs = fs
        .readdirSync(DOCLING_DIR)
        .filter((d) => /^A\d+$/i.test(d))
        .sort();

      for (const dir of subdirs) {
        const reportPath = path.join(DOCLING_DIR, dir, `${dir}_report.json`);
        if (!fs.existsSync(reportPath)) continue;
        const report = this.readJsonSafe(reportPath) as unknown as DoclingDocReport;
        for (const entry of report.tables ?? []) {
          const mdRel = entry.table_markdown_file.replace(/\\/g, "/");
          const mdPath = path.join(ROOT_DIR, mdRel);
          if (!fs.existsSync(mdPath)) continue;

          const rawMd = fs.readFileSync(mdPath, "utf-8");
          const parsed = parseDoclingMarkdownTable(rawMd, entry.caption || "");
          const pagePdf = entry.pdf_pages_1_based?.[0] ?? 1;
          const tableId = extractTableIdFromTitle(parsed.title, entry.table_index_in_docling);
          const tableKey = `${entry.source_id}:p${pagePdf}:${tableId}`;

          // Do not overwrite curated validated tables with raw Docling outputs (e.g. A02 Table 2!)
          if (byTableKey.has(tableKey)) continue;

          const markdown = rowsToMarkdown(parsed.title, parsed.headers, parsed.rows);
          const fullText = `${tableId} ${parsed.title}\n${markdown}`;

          byTableKey.set(tableKey, {
            block_id: `tbl_${entry.source_id}_p${pagePdf}_${tableId.replace(/\s+/g, "_")}`,
            content_hash: sha1Short(fullText),
            block_type: "table",
            source_id: entry.source_id,
            file_name: sourceFileMap.get(entry.source_id) || "",
            page_pdf: pagePdf,
            section_title: `Таблица (${tableId})`,
            title: parsed.title,
            table_id: tableId,
            table_key: tableKey,
            text: fullText,
            normalized_text: normalizeForIndexing(fullText),
            markdown,
            structured_rows: { headers: parsed.headers, rows: parsed.rows },
            validation_passed: parsed.passed,
            validation_issues: parsed.issues,
            extraction_method: "Docling + Automated Structural Validator",
            quality_status: parsed.passed ? "auto_validated" : "auto_flagged",
            limitations: parsed.passed
              ? ["Автоматическое извлечение Docling; структурные проверки пройдены."]
              : parsed.issues,
            json_path: mdRel,
            document_role: roleMap.get(entry.source_id) ?? "corpus",
            is_user_uploaded: false,
          });
        }
      }
    }

    // C. Load tables from user-uploaded PDFs
    for (const uDoc of uploadedDocs) {
      for (const tbl of uDoc.tables) {
        const tableKey = `${uDoc.source.source_id}:p${tbl.page_pdf}:${tbl.table_id}`;
        const markdown = rowsToMarkdown(tbl.title, tbl.headers, tbl.rows);
        const fullText = `${tbl.table_id} ${tbl.title}\n${markdown}`;
        const pageRec = uDoc.pages.find((p) => p.page_pdf === tbl.page_pdf);
        const validation = validateTableAgainstPageText(
          tbl.headers,
          tbl.rows,
          pageRec?.text ?? "",
          Boolean(pageRec?.needs_ocr)
        );
        byTableKey.set(tableKey, {
          block_id: `tbl_${uDoc.source.source_id}_p${tbl.page_pdf}_${tbl.table_id.replace(/\s+/g, "_")}`,
          content_hash: sha1Short(fullText),
          block_type: "table",
          source_id: uDoc.source.source_id,
          file_name: uDoc.source.local_filename,
          page_pdf: tbl.page_pdf,
          section_title: `Таблица (${tbl.table_id})`,
          title: tbl.title,
          table_id: tbl.table_id,
          table_key: tableKey,
          text: fullText,
          normalized_text: normalizeForIndexing(fullText),
          markdown,
          structured_rows: { headers: tbl.headers, rows: tbl.rows },
          validation_passed: validation.passed,
          validation_issues: validation.issues,
          extraction_method: tbl.extraction_method,
          quality_status: validation.passed ? "uploaded_extracted" : "uploaded_flagged",
          limitations: validation.issues,
          document_role: uDoc.source.role || "uploaded",
          is_user_uploaded: true,
        });
      }
    }

    return Array.from(byTableKey.values()).sort((a, b) =>
      a.source_id.localeCompare(b.source_id) || a.page_pdf - b.page_pdf
    );
  }

  public getPdfPath(sourceId: string): string | null {
    const src = this.sources.find((s) => s.source_id.toUpperCase() === sourceId.toUpperCase());
    if (!src) return null;
    const uploadCandidate = path.join(getUploadPdfDir(), src.local_filename);
    if (fs.existsSync(uploadCandidate)) return uploadCandidate;
    const corpusCandidate = path.join(ROOT_DIR, "corpus", "data", "pdf", src.local_filename);
    if (fs.existsSync(corpusCandidate)) return corpusCandidate;
    return null;
  }

  public async ingestUploadedPdf(params: {
    originalName: string;
    buffer: Buffer;
    title?: string;
    role?: string;
    sourceId?: string;
    sourceMeta?: Partial<SourceMeta>;
  }): Promise<{
    source: SourceMeta;
    pages_extracted: number;
    ocr_pages: number[];
    ocr_pages_detected: number[];
    ocr_pages_processed: number[];
    ocr_pages_unresolved: number[];
    warnings: string[];
    tables_extracted: number;
    figures_extracted: number;
    blocks_added: number;
    used_gemini_multimodal: boolean;
  }> {
    if (!params.buffer || params.buffer.length === 0) {
      const err = new Error("Передан пустой PDF-файл.") as Error & { code?: string };
      err.code = "PDF_INVALID";
      throw err;
    }
    if (params.buffer.length > 25 * 1024 * 1024) {
      const err = new Error("Размер PDF превышает допустимый предел 25 МБ.") as Error & { code?: string };
      err.code = "PDF_TOO_LARGE";
      throw err;
    }
    if (params.buffer.subarray(0, 5).toString("ascii") !== "%PDF-") {
      const err = new Error("Файл не является корректным PDF (отсутствует сигнатура %PDF-).") as Error & { code?: string };
      err.code = "PDF_INVALID";
      throw err;
    }

    const uploadedDocs = this.loadUploadedDocs();
    const isCorpusSource = Boolean(params.sourceId);
    const pdfSha256 = crypto.createHash("sha256").update(params.buffer).digest("hex");

    if (!isCorpusSource) {
      const dupDoc = uploadedDocs.find(
        (d) => d.source.is_user_uploaded !== false && d.pdf_sha256 === pdfSha256
      );
      if (dupDoc) {
        const err = new Error(
          `Этот PDF уже загружен как ${dupDoc.source.source_id} (${dupDoc.source.local_filename}). Повторная загрузка дубликата отклонена.`
        ) as Error & { code?: string };
        err.code = "PDF_DUPLICATE";
        throw err;
      }
    }

    const existingNums = uploadedDocs
      .map((d) => Number(d.source.source_id.replace(/^U/i, "")))
      .filter((n) => Number.isFinite(n));
    const nextNum = existingNums.length > 0 ? Math.max(...existingNums) + 1 : 1;
    const sourceId = params.sourceId ?? `U${String(nextNum).padStart(2, "0")}`;

    const safeFileName = isCorpusSource
      ? path.basename(params.originalName)
      : `${sourceId}_${path.basename(params.originalName).replace(/[^a-zA-Z0-9._-]/g, "_")}`;

    // Parse the PDF before persisting it so malformed or encrypted files do not leave orphaned uploads.
    let pages: Array<{ page_pdf: number; text: string; needs_ocr: boolean }>;
    try {
      pages = await extractPagesWithPdf(params.buffer);
    } catch (parseErr) {
      const errName = (parseErr as { name?: string })?.name ?? "";
      const errMsg = parseErr instanceof Error ? parseErr.message : String(parseErr);
      if (/password|encrypted/i.test(`${errName} ${errMsg}`)) {
        const err = new Error(
          "Зашифрованный или защищённый паролем PDF не поддерживается для автоматического индексирования."
        ) as Error & { code?: string };
        err.code = "PDF_ENCRYPTED";
        throw err;
      }
      const err = new Error(
        `Повреждённый PDF-файл: не удалось разобрать структуру документа (${errMsg}).`
      ) as Error & { code?: string };
      err.code = "PDF_CORRUPT";
      throw err;
    }
    if (pages.length === 0) {
      const err = new Error("PDF-документ не содержит страниц.") as Error & { code?: string };
      err.code = "PDF_CORRUPT";
      throw err;
    }

    const ocrPagesDetected = pages.filter((p) => p.needs_ocr).map((p) => p.page_pdf);
    let tables: UploadedDocRecord["tables"] = [];
    let figures: UploadedDocRecord["figures"] = [];
    let docTitle = params.title?.trim() || path.basename(params.originalName, ".pdf");
    let usedGeminiMultimodal = false;

    // If Gemini API is configured and PDF is <= 18 MB, use multimodal Gemini for layout OCR + table/figure extraction
    if (
      process.env.RAG_DISABLE_MULTIMODAL_INGESTION !== "1" &&
      isGeminiConfigured() &&
      params.buffer.length <= 18 * 1024 * 1024
    ) {
      try {
        const extracted = await generateStructuredObject<{
          document_title?: string;
          pages?: Array<{ page_pdf: number; ocr_or_clean_text: string }>;
          tables?: Array<{
            page_pdf: number;
            table_id: string;
            title: string;
            headers: string[];
            rows: string[][];
          }>;
          figures?: Array<{
            page_pdf: number;
            figure_id: string;
            caption: string;
          }>;
        }>({
          systemInstruction:
            "Ты — научный парсер PDF-документов. Извлеки метаданные, точные таблицы (без объединения ячеек разных столбцов, сохраняя <, >, ± и единицы) и подписи к рисункам. Если в документе есть сканированные страницы без текстового слоя, выполни точный OCR.",
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: "application/pdf",
                  data: params.buffer.toString("base64"),
                },
              },
              {
                text:
                  ocrPagesDetected.length > 0
                    ? `Обрати особое внимание на сканированные страницы (${ocrPagesDetected.join(", ")}), выполни для них OCR в поле pages. Также извлеки все таблицы и подписи рисунков с точными номерами PDF-страниц (1-based).`
                    : "Извлеки заголовок документа, все таблицы (заголовки и строки точно как в PDF) и подписи к рисункам с 1-based номерами страниц.",
              },
            ],
          },
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              document_title: { type: Type.STRING },
              pages: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    page_pdf: { type: Type.INTEGER },
                    ocr_or_clean_text: { type: Type.STRING },
                  },
                },
              },
              tables: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    page_pdf: { type: Type.INTEGER },
                    table_id: { type: Type.STRING },
                    title: { type: Type.STRING },
                    headers: { type: Type.ARRAY, items: { type: Type.STRING } },
                    rows: {
                      type: Type.ARRAY,
                      items: { type: Type.ARRAY, items: { type: Type.STRING } },
                    },
                  },
                },
              },
              figures: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    page_pdf: { type: Type.INTEGER },
                    figure_id: { type: Type.STRING },
                    caption: { type: Type.STRING },
                  },
                },
              },
            },
          },
          thinkingLevel: ThinkingLevel.LOW,
        });

        usedGeminiMultimodal = true;
        if (extracted.document_title?.trim()) {
          docTitle = extracted.document_title.trim();
        }
        if (Array.isArray(extracted.pages)) {
          for (const gp of extracted.pages) {
            const target = pages.find((p) => p.page_pdf === gp.page_pdf);
            if (target && gp.ocr_or_clean_text?.trim() && target.needs_ocr) {
              const recognizedText = cleanPdfText(gp.ocr_or_clean_text);
              if (recognizedText.replace(/\s+/g, "").length >= 120) {
                target.text = recognizedText;
                target.needs_ocr = false;
              }
            }
          }
        }
        if (Array.isArray(extracted.tables)) {
          tables = extracted.tables
            .filter((t) => Array.isArray(t.headers) && Array.isArray(t.rows) && t.rows.length > 0)
            .map((t, idx) => ({
              page_pdf: Math.max(1, Number(t.page_pdf || 1)),
              table_id: t.table_id?.trim() || `Table ${idx + 1}`,
              title: cleanPdfText(t.title || `Table ${idx + 1}`),
              headers: t.headers.map((h) => cleanPdfText(String(h))),
              rows: t.rows.map((r) => r.map((c) => cleanPdfText(String(c)))),
              extraction_method: "Gemini Multimodal PDF Table Extractor",
            }));
        }
        if (Array.isArray(extracted.figures)) {
          figures = extracted.figures
            .filter((f) => f.caption?.trim())
            .map((f, idx) => ({
              page_pdf: Math.max(1, Number(f.page_pdf || 1)),
              figure_id: f.figure_id?.trim() || `Fig. ${idx + 1}`,
              caption: cleanPdfText(f.caption),
            }));
        }
      } catch (err) {
        console.warn("Gemini multimodal ingestion skipped:", err);
      }
    }

    const source: SourceMeta = {
      ...params.sourceMeta,
      source_id: sourceId,
      short_name: params.sourceMeta?.short_name || docTitle.slice(0, 48),
      local_filename: safeFileName,
      title: params.sourceMeta?.title || docTitle,
      authors: params.sourceMeta?.authors || "Загруженный документ",
      year: params.sourceMeta?.year || String(new Date().getFullYear()),
      publication: params.sourceMeta?.publication || "Пользовательский корпус",
      doi: params.sourceMeta?.doi || "—",
      url: params.sourceMeta?.url || "",
      access: params.sourceMeta?.access || "local_upload",
      role: params.sourceMeta?.role || params.role?.trim() || "uploaded",
      notes: params.sourceMeta?.notes || (
        pages.some((p) => p.needs_ocr)
          ? `OCR не завершён для PDF-страниц: ${pages.filter((p) => p.needs_ocr).map((p) => p.page_pdf).join(", ")}. Эти страницы исключены из надёжного текстового поиска.`
          : usedGeminiMultimodal
          ? "Текстовый слой проверен; мультимодальная обработка таблиц и рисунков выполнена через Gemini."
          : "Извлечён текстовый слой PDF.js; OCR не потребовался."
      ),
      is_user_uploaded: !isCorpusSource,
      ocr_pages: getOcrPageStatus(pages, ocrPagesDetected).processed,
      ingestion_method: usedGeminiMultimodal ? "pdfjs_plus_gemini_multimodal" : "pdfjs_text_layer",
    };

    fs.mkdirSync(getUploadPdfDir(), { recursive: true });
    const persistedPdfPath = path.join(getUploadPdfDir(), safeFileName);
    fs.writeFileSync(persistedPdfPath, params.buffer);

    const nextRecord: UploadedDocRecord = {
      source,
      pages,
      tables,
      figures,
      pdf_sha256: pdfSha256,
      extraction_version: PDF_EXTRACTION_VERSION,
    };
    const existingRecordIndex = uploadedDocs.findIndex(
      (doc) => doc.source.source_id.toUpperCase() === sourceId.toUpperCase()
    );
    if (existingRecordIndex >= 0) uploadedDocs[existingRecordIndex] = nextRecord;
    else uploadedDocs.push(nextRecord);
    try {
      this.saveUploadedDocs(uploadedDocs);
    } catch (error) {
      if (fs.existsSync(persistedPdfPath)) fs.unlinkSync(persistedPdfPath);
      throw error;
    }
    this.reload();

    const blocksAdded = this.blocks.filter((b) => b.source_id === sourceId).length;
    const ocrStatus = getOcrPageStatus(pages, ocrPagesDetected);
    const ocrPagesProcessed = ocrStatus.processed;
    const ocrPagesUnresolved = ocrStatus.unresolved;
    const warnings = ocrPagesUnresolved.length > 0
      ? [`Не удалось подтвердить OCR для страниц: ${ocrPagesUnresolved.join(", ")}. Их содержимое не следует считать извлечённым.`]
      : [];
    return {
      source,
      pages_extracted: pages.length,
      ocr_pages: ocrPagesProcessed,
      ocr_pages_detected: ocrPagesDetected,
      ocr_pages_processed: ocrPagesProcessed,
      ocr_pages_unresolved: ocrPagesUnresolved,
      warnings,
      tables_extracted: tables.length,
      figures_extracted: figures.length,
      blocks_added: blocksAdded,
      used_gemini_multimodal: usedGeminiMultimodal,
    };
  }

  public async extractChartsFromPdfSource(sourceId: string): Promise<{
    source_id: string;
    charts_extracted: number;
    charts: ChartDataSummary[];
  }> {
    if (!isGeminiConfigured()) {
      throw new Error("GEMINI_API_KEY не задан: оцифровка графиков требует мультимодальную модель.");
    }
    const normalizedId = sourceId.toUpperCase();
    const pdfPath = this.getPdfPath(normalizedId);
    if (!pdfPath || !fs.existsSync(pdfPath)) {
      throw new Error(`Исходный PDF для ${normalizedId} не найден.`);
    }
    const buffer = fs.readFileSync(pdfPath);
    if (buffer.length > 20 * 1024 * 1024) {
      throw new Error(`PDF ${normalizedId} превышает 20 МБ для прямой мультимодальной передачи.`);
    }

    const sourceFigs = this.figureBlocks.filter(
      (f) => f.source_id.toUpperCase() === normalizedId
    );
    const pageScores = new Map<number, { score: number; captions: string[] }>();
    for (const fig of sourceFigs) {
      const entry = pageScores.get(fig.page_pdf) ?? { score: 0, captions: [] };
      const textLower = `${fig.figure_id ?? ""} ${fig.title} ${fig.text}`.toLowerCase();
      let s = 1;
      if (/(conversion|burnout|residual|mole fraction|kinetics|rate|temperature|grid independence|effect of)/i.test(textLower)) {
        s += 5;
      }
      if (/(schematic|photograph|experimental setup|physical model|ir thermal camera|contours)/i.test(textLower)) {
        s -= 2;
      }
      entry.score += s + fig.page_pdf * 0.05;
      entry.captions.push(`${fig.figure_id ?? "Fig."}: ${fig.text.slice(0, 260)}`);
      pageScores.set(fig.page_pdf, entry);
    }

    const targetPages = Array.from(pageScores.entries())
      .sort((a, b) => b[1].score - a[1].score || b[0] - a[0])
      .slice(0, 4)
      .map(([p]) => p)
      .sort((a, b) => a - b);

    const hasCommand = (cmd: string): boolean => {
      try {
        execFileSync("which", [cmd], { stdio: "ignore" });
        return true;
      } catch {
        return false;
      }
    };

    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
    let tmpDir: string | null = null;
    try {
      const usePdftoppm = hasCommand("pdftoppm");
      const useGs = !usePdftoppm && hasCommand("gs");
      if ((usePdftoppm || useGs) && targetPages.length > 0) {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `chart-ocr-${normalizedId}-`));
        for (const pageNo of targetPages) {
          const outPng = path.join(tmpDir, `page_${pageNo}.png`);
          try {
            if (usePdftoppm) {
              const prefix = path.join(tmpDir, `page_${pageNo}`);
              execFileSync(
                "pdftoppm",
                ["-f", String(pageNo), "-l", String(pageNo), "-png", "-r", "160", "-singlefile", pdfPath, prefix],
                { stdio: "ignore" }
              );
            } else {
              execFileSync(
                "gs",
                [
                  "-dNOPAUSE",
                  "-dBATCH",
                  "-sDEVICE=png16m",
                  "-r160",
                  `-dFirstPage=${pageNo}`,
                  `-dLastPage=${pageNo}`,
                  `-sOutputFile=${outPng}`,
                  pdfPath,
                ],
                { stdio: "ignore" }
              );
            }
            if (fs.existsSync(outPng)) {
              const capHints = (pageScores.get(pageNo)?.captions ?? []).join(" | ");
              parts.push({
                text: `=== Источник ${normalizedId}, PDF page ${pageNo} ===\nПодписи на странице: ${capHints}`,
              });
              parts.push({
                inlineData: {
                  mimeType: "image/png",
                  data: fs.readFileSync(outPng).toString("base64"),
                },
              });
            }
          } catch {
            // Fall back below if single-page rendering fails
          }
        }
      }

      if (parts.length === 0) {
        parts.push({
          inlineData: {
            mimeType: "application/pdf",
            data: buffer.toString("base64"),
          },
        });
      }

      parts.push({
        text:
          `Для источника ${normalizedId} оцифруй ВСЕ количественные X-Y графики и столбчатые/кривые зависимости на переданных страницах (игнорируй схемы установки и фотографии). ` +
          `Обязательно:\n` +
          `1) Если рисунок содержит несколько панелей (например, Fig. 11(a) и Fig. 11(b), Fig. 12(a) и Fig. 12(b), Fig. 13A и Fig. 13B), выдай КАЖДУЮ панель как отдельный объект в массиве charts с точным figure_id вида "Fig. 11(b)" и точным page_pdf.\n` +
          `2) В каждом графике ОБЯЗАТЕЛЬНО заполни массив series непустыми объектами, а внутри каждой серии — массив points с конкретными числовыми координатами {x, y}, считанными по делениям осей X и Y.\n` +
          `3) Сохраняй точные названия серий из легенды (например, "1 g", "2.5 g", "5 g" или "Experiment", "Simulation") и точные значения в узлах оси X (например, все значения расхода 1, 2, 3, 4, 5). Не оставляй series пустым массивом, если на графике видны кривые или точки.`,
      });

      const extracted = await generateStructuredObject<{
        charts: Array<{
          page_pdf: number;
          figure_id: string;
          title: string;
          x_label: string;
          x_unit: string;
          y_label: string;
          y_unit: string;
          series: Array<{ name: string; points: Array<{ x: string; y: string; note?: string }> }>;
          summary_text: string;
        }>;
      }>({
        systemInstruction:
          "Ты — высокоточный научный дигитайзер графиков. Твоя задача — считывать числовые пары (x, y) с осей и кривых научных графиков в PDF/PNG и возвращать непустые массивы series и points. Никогда не выдумывай несуществующие кривые, но обязательно извлекай видимые значения с точностью до ~1-2% по координатной сетке и делениям осей.",
        contents: { parts },
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            charts: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  page_pdf: { type: Type.INTEGER },
                  figure_id: { type: Type.STRING },
                  title: { type: Type.STRING },
                  x_label: { type: Type.STRING },
                  x_unit: { type: Type.STRING },
                  y_label: { type: Type.STRING },
                  y_unit: { type: Type.STRING },
                  series: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        name: { type: Type.STRING },
                        points: {
                          type: Type.ARRAY,
                          items: {
                            type: Type.OBJECT,
                            properties: {
                              x: { type: Type.STRING },
                              y: { type: Type.STRING },
                              note: { type: Type.STRING },
                            },
                            required: ["x", "y"],
                          },
                        },
                      },
                      required: ["name", "points"],
                    },
                  },
                  summary_text: { type: Type.STRING },
                },
                required: ["page_pdf", "figure_id", "title", "x_label", "y_label", "series", "summary_text"],
              },
            },
          },
          required: ["charts"],
        },
        thinkingLevel: ThinkingLevel.MEDIUM,
      });

      const now = new Date().toISOString();
      const newCharts: ChartDataSummary[] = (extracted.charts ?? []).map((c, idx) => ({
        source_id: normalizedId,
        page_pdf: Math.max(1, Number(c.page_pdf || 1)),
        figure_id: c.figure_id?.trim() || `Fig. ${idx + 1}`,
        title: cleanPdfText(c.title || `Fig. ${idx + 1}`),
        x_label: cleanPdfText(c.x_label || "x"),
        x_unit: cleanPdfText(c.x_unit || ""),
        y_label: cleanPdfText(c.y_label || "y"),
        y_unit: cleanPdfText(c.y_unit || ""),
        series: Array.isArray(c.series)
          ? c.series.map((s) => ({
              name: cleanPdfText(s.name || "series"),
              points: Array.isArray(s.points) ? s.points : [],
            }))
          : [],
        summary_text: cleanPdfText(c.summary_text || ""),
        extraction_method: "Gemini Multimodal Visual Chart Digitizer (page-PNG 160dpi)",
        extracted_at: now,
      }));

      const existing = this.loadExtractedCharts().filter(
        (c) => c.source_id.toUpperCase() !== normalizedId
      );
      writeJsonAtomically(EXTRACTED_CHARTS_PATH, [...existing, ...newCharts]);
      this.reload();

      return {
        source_id: normalizedId,
        charts_extracted: newCharts.length,
        charts: newCharts,
      };
    } finally {
      if (tmpDir && fs.existsSync(tmpDir)) {
        try {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch {
          // ignore cleanup failures
        }
      }
    }
  }

  public async auditPdfBuffer(buffer: Buffer): Promise<Array<{ page_pdf: number; text_characters: number; needs_ocr: boolean }>> {
    const pages = await extractPagesWithPdf(buffer);
    return pages.map((page) => ({
      page_pdf: page.page_pdf,
      text_characters: page.text.length,
      needs_ocr: page.needs_ocr,
    }));
  }

  public async auditBaseCorpusPdfPages(): Promise<Array<{
    source_id: string;
    file_name: string;
    pages_extracted: number;
    pages_with_text: number;
    empty_pages: number[];
    pages_requiring_ocr_review: number[];
    total_extracted_characters: number;
  }>> {
    const results = [];
    for (const source of this.loadBaseSources()) {
      const pdfPath = path.join(ROOT_DIR, "corpus", "data", "pdf", source.local_filename);
      if (!fs.existsSync(pdfPath)) continue;
      const pages = await extractPagesWithPdf(fs.readFileSync(pdfPath));
      results.push({
        source_id: source.source_id,
        file_name: source.local_filename,
        pages_extracted: pages.length,
        pages_with_text: pages.filter((page) => page.text.trim().length > 0).length,
        empty_pages: pages.filter((page) => page.text.trim().length === 0).map((page) => page.page_pdf),
        pages_requiring_ocr_review: pages.filter((page) => page.needs_ocr).map((page) => page.page_pdf),
        total_extracted_characters: pages.reduce((sum, page) => sum + page.text.length, 0),
      });
    }
    return results;
  }

  public async ingestBaseCorpusPdfs(): Promise<Array<{ source_id: string; pages_extracted: number; tables_extracted: number; figures_extracted: number; skipped: boolean }>> {
    const results: Array<{ source_id: string; pages_extracted: number; tables_extracted: number; figures_extracted: number; skipped: boolean }> = [];
    for (const source of this.loadBaseSources()) {
      const pdfPath = path.join(ROOT_DIR, "corpus", "data", "pdf", source.local_filename);
      if (!fs.existsSync(pdfPath)) continue;
      const buffer = fs.readFileSync(pdfPath);
      const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
      const existing = this.loadUploadedDocs().find((doc) => doc.source.source_id.toUpperCase() === source.source_id.toUpperCase());
      const alreadyIndexed = Array.from(this.pages.values()).some((page) => page.source_id.toUpperCase() === source.source_id.toUpperCase());
      const needsLayoutRebuild = Boolean(
        (existing &&
          existing.pdf_sha256 === sha256 &&
          existing.pages.length > 0 &&
          existing.extraction_version !== PDF_EXTRACTION_VERSION) ||
        (!existing && alreadyIndexed && ["A09", "A10", "A11"].includes(source.source_id.toUpperCase()))
      );
      if (existing?.pdf_sha256 === sha256 && existing.pages.length > 0 && !needsLayoutRebuild) {
        results.push({ source_id: source.source_id, pages_extracted: existing.pages.length, tables_extracted: existing.tables.length, figures_extracted: existing.figures.length, skipped: true });
        continue;
      }
      if (alreadyIndexed && !existing && !needsLayoutRebuild) continue;

      // A one-time layout rebuild must be deterministic and must not trigger
      // paid multimodal extraction just because an API key happens to be present.
      const previousMultimodalSetting = process.env.RAG_DISABLE_MULTIMODAL_INGESTION;
      if (needsLayoutRebuild) process.env.RAG_DISABLE_MULTIMODAL_INGESTION = "1";
      let result: Awaited<ReturnType<EvidenceStore["ingestUploadedPdf"]>>;
      try {
        result = await this.ingestUploadedPdf({
          originalName: source.local_filename,
          buffer,
          sourceId: source.source_id,
          sourceMeta: source,
          role: source.role,
        });
      } finally {
        if (previousMultimodalSetting === undefined) delete process.env.RAG_DISABLE_MULTIMODAL_INGESTION;
        else process.env.RAG_DISABLE_MULTIMODAL_INGESTION = previousMultimodalSetting;
      }
      results.push({ source_id: source.source_id, pages_extracted: result.pages_extracted, tables_extracted: result.tables_extracted, figures_extracted: result.figures_extracted, skipped: false });
    }
    return results;
  }

  public deleteUploadedDoc(sourceId: string): boolean {
    const uploadedDocs = this.loadUploadedDocs();
    const target = uploadedDocs.find((d) => d.source.source_id.toUpperCase() === sourceId.toUpperCase());
    if (!target) return false;

    const pdfPath = path.join(getUploadPdfDir(), target.source.local_filename);
    const tombstonePath = `${pdfPath}.deleting`;
    const hadPdf = fs.existsSync(pdfPath);
    if (hadPdf) fs.renameSync(pdfPath, tombstonePath);

    const next = uploadedDocs.filter((d) => d.source.source_id.toUpperCase() !== sourceId.toUpperCase());
    try {
      this.saveUploadedDocs(next);
    } catch (error) {
      if (hadPdf && fs.existsSync(tombstonePath)) {
        fs.renameSync(tombstonePath, pdfPath);
      }
      throw error;
    }

    if (hadPdf && fs.existsSync(tombstonePath)) {
      try {
        fs.unlinkSync(tombstonePath);
      } catch (error) {
        console.warn("Uploaded PDF tombstone cleanup failed:", error);
      }
    }
    this.reload();
    return true;
  }
}
