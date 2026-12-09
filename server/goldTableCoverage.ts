export interface GoldTableReference {
  source_id: string;
  page_pdf: number;
  table_id: string;
}

export function goldTableKey(table: GoldTableReference): string {
  return `${table.source_id.toUpperCase()}:p${Number(table.page_pdf)}:${table.table_id.replace(/\s+/g, " ").trim()}`;
}

/**
 * Only the primary visual-verification table and explicit Pass rows count.
 * Pending/review queues elsewhere in the document never count as validation.
 */
export function parseValidatedGoldTables(markdown: string): Set<string> {
  const primarySection = markdown.split(/^##\s+Gold tables still requiring visual source-page verification\s*$/im, 1)[0];
  const validated = new Set<string>();
  const rowPattern = /^\|\s*(A\d+)\s*\|\s*(\d+)\s*\|\s*(Table\s+\d+)\s*\|\s*\d+\s*\|\s*Pass(?:\s*\([^|]*\))?\s*\|\s*$/gim;
  for (const match of primarySection.matchAll(rowPattern)) {
    validated.add(`${match[1].toUpperCase()}:p${Number(match[2])}:${match[3].replace(/\s+/g, " ").trim()}`);
  }
  return validated;
}
