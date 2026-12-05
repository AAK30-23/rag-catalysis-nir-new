# Dev v3 dataset audit — initial draft

- Dataset: `evaluation_dataset_v3.json`
- Version: `dev-v3.0-draft`
- Cases: 28 total; 24 answerable Dev; 4 out-of-corpus abstention controls; 0 blind-test cases.
- Added source IDs: A09, A10, A11.
- Blind Test v2: unchanged and excluded from development tuning.

## Source-page coverage

| Case range | Source | PDF pages used | Evidence types |
|---|---|---:|---|
| D3-01–D3-08 | A09 | 4, 5, 7, 8, 9 | Experimental conditions, XPS, catalytic conversion, low/high-FUR behavior, homogeneous ignition |
| D3-09–D3-16 | A10 | 3, 4, 5, 7 | Feed composition, reactor geometry, validation table, grid, channel-resolved burnout |
| D3-17–D3-24 | A11 | 3, 4, 11 | Catalyst samples, GHSV/residence, graph readings, kinetic constants, activation energy |

## Structured table audit

- A09 Table 1 — visually checked; pressure and inlet-temperature sequences retained as ordered lists, and H2/CO/H2O/CO2 column order verified.
- A10 Tables 1 and 2 — visually checked feed conditions and experiment/simulation validation.
- A11 Tables 1–4 — visually checked catalyst samples, GHSV/residence time, reaction rate constants and activation energies.

A11 Figures 11 and 12 also have provisional numerical transcriptions stored in `reports/figure11_A11_structured.json` and `reports/figure12_A11_structured.json`; they are approximate visual readings with ±2 percentage-point provisional tolerance, not independently pixel-digitized. All seven table JSON files now have `validation.passed=true`, with checked-cell counts recorded in their reports. D3-19 and D3-20 contain approximate graph readings and must be scored with an explicit tolerance.

## Remaining checks before freezing Dev v3

1. Compare PDF.js extracted pages and source page text for A09–A11.
2. Visually verify every row/column/unit in the seven structured tables.
3. Inspect Figure 11 and Figure 12 images and document digitization tolerance.
4. Verify OCR behavior on at least one genuine scan; the three new PDFs are not a substitute for a scan-specific OCR test.
5. Run Gemini Embedding 2 with a configured API key, confirm 100% 768-dimensional cache coverage, and record API errors/latency.
6. Run retrieval and answer-quality evaluations only on Dev v3; do not inspect or tune against Blind Test v2.
