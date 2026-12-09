#!/usr/bin/env bash
set -euo pipefail

ROOT="corpus/data/pdf"
OUT="reports/visual_audit/blind_v3_2"
mkdir -p "$OUT"

render_page() {
  local source_id="$1"
  local file="$2"
  local page="$3"
  local output="$OUT/${source_id}_p$(printf '%02d' "$page")"
  if [[ ! -f "$ROOT/$file" ]]; then
    echo "Missing source PDF: $ROOT/$file" >&2
    exit 1
  fi
  pdftoppm -f "$page" -l "$page" -png -r 150 -singlefile "$ROOT/$file" "$output"
  echo "Rendered ${source_id} PDF page ${page}"
}

render_page A12 "A12_Heterogeneous and Combined HeterogeneousHomogeneous Combustion Modeling of SOFC Off-Gases.pdf" 1
render_page A13 "A13_Evaluation of monolith catalyst in catalytic combustion.pdf" 1
render_page A14 "A14_2023Kozhukhovaetal.DevelopmentofPtCo_Al2O3bimetalliccatalystanditsevaluationinCHCreaction.pdf" 3
render_page A14 "A14_2023Kozhukhovaetal.DevelopmentofPtCo_Al2O3bimetalliccatalystanditsevaluationinCHCreaction.pdf" 4
render_page A14 "A14_2023Kozhukhovaetal.DevelopmentofPtCo_Al2O3bimetalliccatalystanditsevaluationinCHCreaction.pdf" 6
render_page A14 "A14_2023Kozhukhovaetal.DevelopmentofPtCo_Al2O3bimetalliccatalystanditsevaluationinCHCreaction.pdf" 7
render_page A14 "A14_2023Kozhukhovaetal.DevelopmentofPtCo_Al2O3bimetalliccatalystanditsevaluationinCHCreaction.pdf" 8
render_page A14 "A14_2023Kozhukhovaetal.DevelopmentofPtCo_Al2O3bimetalliccatalystanditsevaluationinCHCreaction.pdf" 13
render_page A14 "A14_2023Kozhukhovaetal.DevelopmentofPtCo_Al2O3bimetalliccatalystanditsevaluationinCHCreaction.pdf" 14
render_page A15 "A15_Passive autocatalytic recombination of hydrogen on a Pt.pdf" 1
render_page A15 "A15_Passive autocatalytic recombination of hydrogen on a Pt.pdf" 2
render_page A15 "A15_Passive autocatalytic recombination of hydrogen on a Pt.pdf" 3
render_page A15 "A15_Passive autocatalytic recombination of hydrogen on a Pt.pdf" 4
render_page A15 "A15_Passive autocatalytic recombination of hydrogen on a Pt.pdf" 5
render_page A15 "A15_Passive autocatalytic recombination of hydrogen on a Pt.pdf" 6
render_page A15 "A15_Passive autocatalytic recombination of hydrogen on a Pt.pdf" 12
render_page A15 "A15_Passive autocatalytic recombination of hydrogen on a Pt.pdf" 13
render_page A16 "A16_Oxidation of Hydrogen Off-gas from a Fuel Cell Using a .pdf" 1
render_page A16 "A16_Oxidation of Hydrogen Off-gas from a Fuel Cell Using a .pdf" 2
render_page A16 "A16_Oxidation of Hydrogen Off-gas from a Fuel Cell Using a .pdf" 3

count=$(find "$OUT" -maxdepth 1 -type f -name '*.png' | wc -l)
if [[ "$count" -ne 20 ]]; then
  echo "Expected 20 rendered pages, found $count" >&2
  exit 1
fi
echo "Rendered $count Blind v3.2 source pages."
