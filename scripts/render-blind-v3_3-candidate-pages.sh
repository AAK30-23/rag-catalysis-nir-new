#!/usr/bin/env bash
set -euo pipefail

ROOT="corpus/data/pdf"
OUT="reports/visual_audit/blind_v3_3_candidates"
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
  pdftotext -f "$page" -l "$page" -layout "$ROOT/$file" "$output.txt"
  echo "Rendered and extracted ${source_id} PDF page ${page}"
}

# Candidate pages deliberately exclude every page used as gold or contextual
# evidence in Blind v3.2. Dev v3.1 uses A09-A11, so these A12-A16 pages are
# also disjoint from the development set.
for page in {2..13}; do
  render_page A12 "A12_Heterogeneous and Combined HeterogeneousHomogeneous Combustion Modeling of SOFC Off-Gases.pdf" "$page"
done
for page in {2..8}; do
  render_page A13 "A13_Evaluation of monolith catalyst in catalytic combustion.pdf" "$page"
done
for page in 1 2 5 9 10 11 12 15 16 17 18; do
  render_page A14 "A14_2023Kozhukhovaetal.DevelopmentofPtCo_Al2O3bimetalliccatalystanditsevaluationinCHCreaction.pdf" "$page"
done
for page in 7 8 9 10 11 14 15; do
  render_page A15 "A15_Passive autocatalytic recombination of hydrogen on a Pt.pdf" "$page"
done
render_page A16 "A16_Oxidation of Hydrogen Off-gas from a Fuel Cell Using a .pdf" 4

count=$(find "$OUT" -maxdepth 1 -type f -name '*.png' | wc -l)
if [[ "$count" -ne 38 ]]; then
  echo "Expected 38 candidate pages, found $count" >&2
  exit 1
fi
echo "Rendered $count Blind v3.3 candidate pages."
