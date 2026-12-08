import fs from "node:fs";
import path from "node:path";
import { EvidenceStore, type ChartDataSummary } from "../server/evidenceStore";
import { isGeminiConfigured } from "../server/geminiClient";

interface GoldPointCheck {
  id: string;
  source_id: string;
  page_pdf: number;
  figure_id: string;
  series_hint: string;
  x_match: string;
  expected_y: number;
  tolerance_pp: number;
}

const GOLD_VISUAL_CHECKS: GoldPointCheck[] = [
  { id: "A11_F11b_1g", source_id: "A11", page_pdf: 11, figure_id: "11", series_hint: "1 g", x_match: "5", expected_y: 76, tolerance_pp: 2 },
  { id: "A11_F11b_2.5g", source_id: "A11", page_pdf: 11, figure_id: "11", series_hint: "2.5", x_match: "5", expected_y: 93, tolerance_pp: 2 },
  { id: "A11_F11b_5g", source_id: "A11", page_pdf: 11, figure_id: "11", series_hint: "5 g", x_match: "5", expected_y: 99, tolerance_pp: 2 },
  { id: "A11_F12b_1g", source_id: "A11", page_pdf: 11, figure_id: "12", series_hint: "1 g", x_match: "5", expected_y: 82, tolerance_pp: 2 },
  { id: "A11_F12b_2.5g", source_id: "A11", page_pdf: 11, figure_id: "12", series_hint: "2.5", x_match: "5", expected_y: 99, tolerance_pp: 2 },
];

function evaluatePoint(charts: ChartDataSummary[], check: GoldPointCheck) {
  const candidates = charts.filter(
    (c) =>
      c.source_id.toUpperCase() === check.source_id &&
      Number(c.page_pdf) === check.page_pdf &&
      (c.figure_id.includes(check.figure_id) || c.title.includes(check.figure_id))
  );
  for (const chart of candidates) {
    const matchingSeries = chart.series.filter((s) => {
      const name = s.name.toLowerCase();
      if (check.series_hint === "2.5") return name.includes("2.5");
      if (check.series_hint === "1 g") return /(?:^|\b)1(?:\.0)?\s*g\b/.test(name) || name.includes("1g");
      if (check.series_hint === "5 g") return /(?:^|\b)5(?:\.0)?\s*g\b/.test(name) || name.includes("5g");
      return name.includes(check.series_hint);
    });
    for (const ser of matchingSeries) {
      for (const pt of ser.points) {
        const xValue = Number(String(pt.x).replace(/[^0-9.+\\-]/g, ""));
        if (Number.isFinite(xValue) && Math.abs(xValue - Number(check.x_match)) < 1e-8) {
          const val = Number(String(pt.y).replace(/[^0-9.\-]/g, ""));
          if (Number.isFinite(val)) {
            const absDiff = Number(Math.abs(val - check.expected_y).toFixed(2));
            return {
              ...check,
              matched_figure_id: chart.figure_id,
              matched_series: ser.name,
              extracted_x: pt.x,
              extracted_y: val,
              abs_error_pp: absDiff,
              within_tolerance: absDiff <= check.tolerance_pp,
            };
          }
        }
      }
    }
  }
  return {
    ...check,
    matched_figure_id: null,
    matched_series: null,
    extracted_x: null,
    extracted_y: null,
    abs_error_pp: null,
    within_tolerance: false,
  };
}

async function main() {
  process.env.RAG_DISABLE_MULTIMODAL_INGESTION = "1";
  if (!isGeminiConfigured()) {
    throw new Error("GEMINI_API_KEY is required for live chart digitization audit.");
  }

  const store = new EvidenceStore();
  await store.ingestBaseCorpusPdfs();

  const a11Res = await store.extractChartsFromPdfSource("A11");
  const a10Res = await store.extractChartsFromPdfSource("A10");

  const checks = GOLD_VISUAL_CHECKS.map((chk) => evaluatePoint(a11Res.charts, chk));
  const matchedChecks = checks.filter((c) => c.extracted_y !== null);
  const withinTol = checks.filter((c) => c.within_tolerance);

  const passed = checks.length === GOLD_VISUAL_CHECKS.length && withinTol.length === GOLD_VISUAL_CHECKS.length;
  const report = {
    passed,
    validation_status: passed ? "PASS" : "FAIL",
    created_at: new Date().toISOString(),
    method: "Live Gemini Multimodal Visual Chart Digitizer (provisional) on original PDFs A11 and A10",
    tolerance_policy: "±2.0 percentage points against visually audited ground truth on A11 Fig. 11(b) & Fig. 12(b)",
    sources: [
      {
        source_id: "A11",
        charts_extracted: a11Res.charts_extracted,
        figures: a11Res.charts.map((c) => ({
          figure_id: c.figure_id,
          page_pdf: c.page_pdf,
          x_label: c.x_label,
          y_label: c.y_label,
          series_count: c.series.length,
        })),
      },
      {
        source_id: "A10",
        charts_extracted: a10Res.charts_extracted,
        figures: a10Res.charts.map((c) => ({
          figure_id: c.figure_id,
          page_pdf: c.page_pdf,
          x_label: c.x_label,
          y_label: c.y_label,
          series_count: c.series.length,
        })),
      },
    ],
    gold_point_checks: checks,
    summary: {
      total_gold_points: checks.length,
      points_recovered: matchedChecks.length,
      points_within_2pp: withinTol.length,
      recovery_rate: Number((matchedChecks.length / checks.length).toFixed(4)),
      accuracy_within_2pp: Number((withinTol.length / checks.length).toFixed(4)),
      mean_abs_error_pp:
        matchedChecks.length > 0
          ? Number(
              (
                matchedChecks.reduce((s, c) => s + (c.abs_error_pp ?? 0), 0) /
                matchedChecks.length
              ).toFixed(2)
            )
          : null,
    },
    charts_sample: {
      A11: a11Res.charts.slice(0, 8),
      A10: a10Res.charts.slice(0, 6),
    },
  };

  const outPath = path.join(process.cwd(), "reports", "chart_digitization_audit.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ report_path: "reports/chart_digitization_audit.json", passed: report.passed, summary: report.summary, sources: report.sources }, null, 2));
  if (!passed) {
    throw new Error(`Chart digitization audit failed: ${withinTol.length}/${GOLD_VISUAL_CHECKS.length} gold points were within ±2 percentage points.`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
