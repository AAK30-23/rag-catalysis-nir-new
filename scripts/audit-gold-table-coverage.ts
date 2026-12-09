import fs from "node:fs";
import path from "node:path";
import { goldTableKey, parseValidatedGoldTables } from "../server/goldTableCoverage";

interface GoldTable {
  source_id: string;
  page_pdf: number;
  table_id: string;
}
interface DatasetCase {
  id: string;
  gold_tables?: GoldTable[];
}
interface Dataset {
  dataset_version?: string;
  cases: DatasetCase[];
}

const root = process.cwd();
const datasets = [
  "evaluation_dataset_v2.json",
  "evaluation_dataset_v3.json",
  "evaluation_dataset_blind_v3.json",
];
const uses = new Map<string, Set<string>>();
const versions: string[] = [];

for (const file of datasets) {
  const dataset = JSON.parse(fs.readFileSync(path.join(root, file), "utf8")) as Dataset;
  versions.push(dataset.dataset_version ?? file);
  for (const item of dataset.cases) {
    for (const table of item.gold_tables ?? []) {
      const key = `${table.source_id.toUpperCase()}:p${Number(table.page_pdf)}:${table.table_id.replace(/\s+/g, " ").trim()}`;
      const owners = uses.get(key) ?? new Set<string>();
      owners.add(item.id);
      uses.set(key, owners);
    }
  }
}

const validationLog = fs.readFileSync(path.join(root, "reports/table_validation_log.md"), "utf8");
const validated = parseValidatedGoldTables(validationLog);

const rows = [...uses.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([table, cases]) => ({
  table,
  case_ids: [...cases].sort(),
  visually_validated: validated.has(table),
}));
const coverage = {
  created_at: new Date().toISOString(),
  datasets,
  dataset_versions: versions,
  unique_gold_tables: rows.length,
  visually_validated_tables: rows.filter((row) => row.visually_validated).length,
  pending_visual_validation_tables: rows.filter((row) => !row.visually_validated).length,
  rows,
};
fs.writeFileSync(
  path.join(root, "reports/gold_table_validation_coverage.json"),
  JSON.stringify(coverage, null, 2) + "\n",
);
if (coverage.pending_visual_validation_tables !== 0 ||
    coverage.visually_validated_tables !== coverage.unique_gold_tables) {
  throw new Error(
    `All evaluation gold tables must be visually verified: ${coverage.visually_validated_tables}/${coverage.unique_gold_tables} passed; ${coverage.pending_visual_validation_tables} pending.`
  );
}

const md = [
  "# Gold-table visual validation coverage",
  "",
  `- Evaluation datasets: ${versions.join(", ")}.`,
  `- Unique gold tables referenced: ${coverage.unique_gold_tables}.`,
  `- Visually validated: ${coverage.visually_validated_tables}.`,
  `- Pending visual validation: ${coverage.pending_visual_validation_tables}.`,
  "",
  "| Gold table | Cases | Visual status |",
  "|---|---|---|",
  ...rows.map((row) => `| ${row.table} | ${row.case_ids.join(", ")} | ${row.visually_validated ? "PASS" : "PENDING"} |`),
  "",
  "PENDING means the table is referenced by an evaluation dataset but is not listed in reports/table_validation_log.md. It must not be treated as visually source-verified.",
  "",
];
fs.writeFileSync(path.join(root, "reports/gold_table_validation_coverage.md"), md.join("\n"));
console.log(JSON.stringify({
  unique_gold_tables: coverage.unique_gold_tables,
  visually_validated_tables: coverage.visually_validated_tables,
  pending_visual_validation_tables: coverage.pending_visual_validation_tables,
  pending: rows.filter((row) => !row.visually_validated).map((row) => row.table),
}, null, 2));
