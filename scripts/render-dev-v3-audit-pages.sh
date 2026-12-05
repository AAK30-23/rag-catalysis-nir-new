#!/usr/bin/env bash
set -euo pipefail

if ! command -v pdftoppm >/dev/null 2>&1; then
  sudo apt-get update
  sudo apt-get install -y poppler-utils
fi

OUT="reports/visual_audit"
mkdir -p "$OUT"

render_page() {
  local source_id="$1"
  local page="$2"
  local pdf="$3"
  local name="$4"
  pdftoppm -f "$page" -l "$page" -png -r 140 -singlefile "$pdf" "$OUT/$name"
  echo "Rendered $source_id PDF p.$page -> $OUT/$name.png"
}

render_page A09 4 "corpus/data/pdf/A09_Arumugam_2025_Catalytic_and_gas_phase_combustion.pdf" "A09_p04"
render_page A09 5 "corpus/data/pdf/A09_Arumugam_2025_Catalytic_and_gas_phase_combustion.pdf" "A09_p05"
render_page A09 7 "corpus/data/pdf/A09_Arumugam_2025_Catalytic_and_gas_phase_combustion.pdf" "A09_p07"
render_page A09 8 "corpus/data/pdf/A09_Arumugam_2025_Catalytic_and_gas_phase_combustion.pdf" "A09_p08"
render_page A09 9 "corpus/data/pdf/A09_Arumugam_2025_Catalytic_and_gas_phase_combustion.pdf" "A09_p09"
render_page A10 3 "corpus/data/pdf/A10_Numerical_investigation_on_the_exhaust_gas_combustion.pdf" "A10_p03"
render_page A10 4 "corpus/data/pdf/A10_Numerical_investigation_on_the_exhaust_gas_combustion.pdf" "A10_p04"
render_page A10 5 "corpus/data/pdf/A10_Numerical_investigation_on_the_exhaust_gas_combustion.pdf" "A10_p05"
render_page A10 7 "corpus/data/pdf/A10_Numerical_investigation_on_the_exhaust_gas_combustion.pdf" "A10_p07"
render_page A11 2 "corpus/data/pdf/A11_Impact_of_Catalyst_Quantity_on_Premixed_Ultralean_Hydrogen.pdf" "A11_p02"
render_page A11 3 "corpus/data/pdf/A11_Impact_of_Catalyst_Quantity_on_Premixed_Ultralean_Hydrogen.pdf" "A11_p03"
render_page A11 4 "corpus/data/pdf/A11_Impact_of_Catalyst_Quantity_on_Premixed_Ultralean_Hydrogen.pdf" "A11_p04"
render_page A11 10 "corpus/data/pdf/A11_Impact_of_Catalyst_Quantity_on_Premixed_Ultralean_Hydrogen.pdf" "A11_p10"
render_page A11 11 "corpus/data/pdf/A11_Impact_of_Catalyst_Quantity_on_Premixed_Ultralean_Hydrogen.pdf" "A11_p11"

# Build an image-only PDF from a real scientific page to exercise the scan/OCR path.
if ! python3 -c "import PIL" >/dev/null 2>&1; then
  sudo apt-get update
  sudo apt-get install -y python3-pil
fi
python3 - <<'PY'
from PIL import Image
image = Image.open("reports/visual_audit/A10_p03.png").convert("RGB")
image.save("reports/visual_audit/A10_p03_scan_fixture.pdf", "PDF", resolution=140)
print("Created raster-only OCR fixture from original A10 PDF p.3")
PY
