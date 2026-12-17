import type { EvidenceBlock } from "./evidenceStore";
import { normalizeForIndexing, tokenizeNormalized } from "./textNormalization";

const TABLE_INTENT_PATTERNS = [
  /таблиц|table|row|column|строк|столбц/i,
  /состав|composition|концентрац|concentration|содержан|content|дол[яи]|fraction/i,
  /температур|temperature|давлен|pressure|расход|flow rate|объ[её]м|volume/i,
  /конверс|conversion|селектив|selectivity|выход|yield|активност|activity/i,
  /загрузк|loading|массов|weight|wt\s*%|мольн|mole|объёмн|vol\s*%/i,
  /удельн.*поверхност|surface area|площад.*поверхност|порист|porosity|диаметр|diameter/i,
  /сравн|compare|разниц|difference|изменен|change|максим|миним|highest|lowest|maximum|minimum/i,
  /сколько|каков[аоы]?|какое значение|what (?:is|was)|how much|how many/i,
];

const LOW_INFORMATION_TOKENS = new Set([
  "каков", "какова", "каковы", "какое", "какой", "какая", "сколько",
  "what", "which", "how", "much", "many", "table", "таблица", "таблицу",
  "значение", "значения", "показатель", "показатели", "данные",
]);

/** Detect questions whose answer is commonly represented by structured numeric rows/columns. */
export function isTableOrientedQuery(query: string): boolean {
  const clean = query.trim();
  if (!clean || /рисунк|figure|график|plot|chart/i.test(clean)) return false;
  return TABLE_INTENT_PATTERNS.some((pattern) => pattern.test(clean));
}

/** Score query-specific overlap with a table without relying on fixed paper IDs or benchmark questions. */
export function scoreTableEvidence(query: string, block: EvidenceBlock): number {
  const structured = block.structured_rows;
  const tableText = [
    block.table_id ?? "",
    block.title,
    block.section_title,
    block.text,
    ...(structured?.headers ?? []),
    ...(structured?.rows.flat() ?? []),
  ].join(" ");
  const queryTokens = Array.from(new Set(tokenizeNormalized(normalizeForIndexing(query))))
    .filter((token) => token.length >= 2 && !LOW_INFORMATION_TOKENS.has(token));
  const evidenceNorm = normalizeForIndexing(tableText).toLowerCase();
  const meaningful = queryTokens.filter((token) => evidenceNorm.includes(token.toLowerCase()));
  const lexicalCoverage = queryTokens.length > 0 ? meaningful.length / queryTokens.length : 0;

  const queryNumbers = query.match(/\d+(?:[.,]\d+)?\s*(?:°\s*C|°C|%|ppm|bar|kPa|MPa|ml\/min|мл\/мин|LPM|л\/мин)?/gi) ?? [];
  const evidenceNormCompact = evidenceNorm.replace(/\s+/g, "");
  const matchedNumbers = queryNumbers.filter((value) =>
    evidenceNormCompact.includes(normalizeForIndexing(value).toLowerCase().replace(/\s+/g, ""))
  );
  const numericCoverage = queryNumbers.length > 0 ? matchedNumbers.length / queryNumbers.length : 0;

  const asksComposition = /состав|composition|концентрац|concentration|дол[яи]|fraction/i.test(query);
  const hasComponentRows = Boolean(structured?.rows.some((row) =>
    row.some((cell) => /\b(?:H2|H2O|N2|O2|NH3|CO2|CO|CH4|Ar|He)\b/i.test(cell))
  ));
  const structureBonus = structured && structured.headers.length > 1 && structured.rows.length > 0 ? 0.2 : 0;
  const compositionBonus = asksComposition && hasComponentRows ? 0.25 : 0;
  return Number(Math.min(1, lexicalCoverage * 0.65 + numericCoverage * 0.25 + structureBonus + compositionBonus).toFixed(4));
}
