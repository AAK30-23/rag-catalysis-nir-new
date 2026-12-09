#!/usr/bin/env bash
set -euo pipefail

if command -v pdftoppm >/dev/null 2>&1; then
  PDF_RENDERER="pdftoppm"
elif command -v gs >/dev/null 2>&1; then
  PDF_RENDERER="gs"
else
  echo "Neither pdftoppm nor gs is installed." >&2
  exit 1
fi

OUT="reports/visual_audit"
mkdir -p "$OUT"

render_page() {
  local source_id="$1"
  local page="$2"
  local pdf="$3"
  local name="$4"
  if [ "$PDF_RENDERER" = "pdftoppm" ]; then
    pdftoppm -f "$page" -l "$page" -png -r 140 -singlefile "$pdf" "$OUT/$name"
  else
    gs -dNOPAUSE -dBATCH -sDEVICE=png16m -r140 -dFirstPage="$page" -dLastPage="$page" -sOutputFile="$OUT/$name.png" "$pdf" >/dev/null 2>&1
  fi
  echo "Rendered $source_id PDF p.$page -> $OUT/$name.png"
}

render_page A01 9 "corpus/data/pdf/A01_Arzac_2016_SiC_monoliths.pdf" "A01_p09"
render_page A01 11 "corpus/data/pdf/A01_Arzac_2016_SiC_monoliths.pdf" "A01_p11"
render_page A02 3 "corpus/data/pdf/A02_Weissenberger_2022_active_metal_SOFC_offgas.pdf" "A02_p03"
render_page A02 4 "corpus/data/pdf/A02_Weissenberger_2022_active_metal_SOFC_offgas.pdf" "A02_p04"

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
if python3 -c "import PIL" >/dev/null 2>&1; then
  python3 - <<'PY'
from PIL import Image
image = Image.open("reports/visual_audit/A10_p03.png").convert("RGB")
image.save("reports/visual_audit/A10_p03_scan_fixture.pdf", "PDF", resolution=140)
print("Created raster-only OCR fixture via PIL from original A10 PDF p.3")
PY
elif command -v gs >/dev/null 2>&1; then
  gs -dNOPAUSE -dBATCH -sDEVICE=jpeg -dJPEGQ=92 -r140 -dFirstPage=3 -dLastPage=3 \
    -sOutputFile="$OUT/A10_p03_scan.jpg" \
    "corpus/data/pdf/A10_Numerical_investigation_on_the_exhaust_gas_combustion.pdf" >/dev/null 2>&1
  node - "$OUT/A10_p03_scan.jpg" "$OUT/A10_p03_scan_fixture.pdf" <<'NODE'
const fs = require("node:fs");
const jpg = fs.readFileSync(process.argv[2]);
let w = 0, h = 0, i = 2;
while (i + 8 < jpg.length) {
  if (jpg[i] !== 0xff) { i++; continue; }
  const marker = jpg[i + 1];
  if (marker === 0xc0 || marker === 0xc2) {
    h = jpg.readUInt16BE(i + 5);
    w = jpg.readUInt16BE(i + 7);
    break;
  }
  const len = jpg.readUInt16BE(i + 2);
  i += 2 + len;
}
if (!w || !h) throw new Error("Could not read JPEG dimensions");
const pw = ((w * 72) / 140).toFixed(2);
const ph = ((h * 72) / 140).toFixed(2);
const content = Buffer.from(`q\n${pw} 0 0 ${ph} 0 0 cm\n/Im0 Do\nQ\n`, "ascii");
const objs = [
  Buffer.from("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"),
  Buffer.from("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n"),
  Buffer.from(`3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`),
  Buffer.concat([
    Buffer.from(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`),
    jpg,
    Buffer.from("\nendstream\nendobj\n"),
  ]),
  Buffer.concat([
    Buffer.from(`5 0 obj\n<< /Length ${content.length} >>\nstream\n`),
    content,
    Buffer.from("endstream\nendobj\n"),
  ]),
];
const parts = [Buffer.from("%PDF-1.4\n")];
const offsets = [0];
let pos = parts[0].length;
for (const o of objs) {
  offsets.push(pos);
  parts.push(o);
  pos += o.length;
}
const xrefPos = pos;
const xrefLines = [`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`];
for (let k = 1; k < offsets.length; k++) {
  xrefLines.push(`${String(offsets[k]).padStart(10, "0")} 00000 n \n`);
}
parts.push(Buffer.from(xrefLines.join("") + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`));
fs.writeFileSync(process.argv[3], Buffer.concat(parts));
fs.unlinkSync(process.argv[2]);
console.log("Created raster-only OCR fixture via gs+DCTDecode from original A10 PDF p.3");
NODE
else
  echo "Neither python3-pil nor gs is available to generate the raster PDF fixture." >&2
  exit 1
fi
