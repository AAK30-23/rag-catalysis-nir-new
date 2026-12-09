import fs from "node:fs";
import path from "node:path";
import { EvidenceStore, type ChartDataSummary } from "../server/evidenceStore";
import { isGeminiConfigured } from "../server/geminiClient";

interface GoldPointCheck {
  id: string;
  source_id: string;
  page_pdf: number;
  figure_id: string;
  subpanel_letter: "a" | "b";
  series_hint: "1 g" | "2.5" | "5 g";
  x_match: string;
  expected_y: number;
  tolerance_pp: number;
}

const GOLD_VISUAL_CHECKS: GoldPointCheck[] = [
  { id: "A11_F11b_1g", source_id: "A11", page_pdf: 11, figure_id: "11", subpanel_letter: "b", series_hint: "1 g", x_match: "5", expected_y: 76, tolerance_pp: 2 },
  { id: "A11_F11b_2.5g", source_id: "A11", page_pdf: 11, figure_id: "11", subpanel_letter: "b", series_hint: "2.5", x_match: "5", expected_y: 93, tolerance_pp: 2 },
  { id: "A11_F11b_5g", source_id: "A11", page_pdf: 11, figure_id: "11", subpanel_letter: "b", series_hint: "5 g", x_match: "5", expected_y: 99, tolerance_pp: 2 },
  { id: "A11_F12b_1g", source_id: "A11", page_pdf: 11, figure_id: "12", subpanel_letter: "b", series_hint: "1 g", x_match: "5", expected_y: 82, tolerance_pp: 2 },
  { id: "A11_F12b_2.5g", source_id: "A11", page_pdf: 11, figure_id: "12", subpanel_letter: "b", series_hint: "2.5", x_match: "5", expected_y: 99, tolerance_pp: 2 },
];

function evaluatePoint(charts: ChartDataSummary[], check: GoldPointCheck) {
  const allFigCandidates = charts.filter(
    (c) =>
      c.source_id.toUpperCase() === check.source_id &&
      (new RegExp(`\\b${check.figure_id}\\b`).test(c.figure_id) ||
        new RegExp(`Fig(?:ure)?\\.?\\s*${check.figure_id}\\b`, "i").test(c.title))
  );
  const subpanelRe = new RegExp(`(?:${check.figure_id}|fig(?:ure)?\\.?\\s*${check.figure_id})\\s*\\(?${check.subpanel_letter}\\)?`, "i");
  const subpanelCandidates = allFigCandidates.filter((c) => subpanelRe.test(c.figure_id));
  const candidates = subpanelCandidates.length > 0 ? subpanelCandidates : allFigCandidates;

  for (const chart of candidates) {
    const matchingSeries = chart.series.filter((s) => {
      const name = s.name.trim().toLowerCase();
      if (check.series_hint === "2.5") return /(?:^|[^0-9.])2\.5(?:\s*g)?(?:\b|$)/i.test(name);
      if (check.series_hint === "1 g") return /(?:^|[^0-9.])1(?:\.0)?(?:\s*g)(?:\b|$)/i.test(name);
      if (check.series_hint === "5 g") return /(?:^|[^0-9.])5(?:\.0)?(?:\s*g)(?:\b|$)/i.test(name);
      return false;
    });
    for (const ser of matchingSeries) {
      for (const pt of ser.points) {
        if (String(pt.x).trim() === check.x_match || String(pt.x).trim().startsWith(`${check.x_match} `)) {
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

  const report = {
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
  console.log(JSON.stringify({ report_path: "reports/chart_digitization_audit.json", summary: report.summary, sources: report.sources }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
