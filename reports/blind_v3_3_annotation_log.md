# Blind v3.3 annotation log

## Dataset status

- Version: `blind-v3.3`
- Cases: 40 total (30 answerable; 10 abstention controls).
- Candidate source IDs: A12–A16.
- Dev v3.1 uses A09–A11; no source overlap.
- Blind v3.2 also uses A12–A16, but every v3.3 gold page is disjoint from all v3.2 gold and contextual pages.
- Candidate pages were rendered from the original PDFs at 150 dpi; the corresponding PDF text layer was exported separately.
- Four structured tables were independently curated and visually verified: A12 Table 1 (PDF p.4), A12 Table 2 and Table 3 (PDF p.10), A13 Table 1 (PDF p.3). The v3.3 gold-table cases use A12 Table 1 and A13 Table 1; the other two tables extend corpus coverage.
- Full candidate page pool and manifest are available in CI artifact `blind-v3.3-candidate-page-images`.

## Visual review of gold evidence pages

The following original PDF pages were checked at full resolution before annotation:
- A12: PDF p.4, p.9, p.10.
- A13: PDF p.3, p.4, p.5, p.6.
- A14: PDF p.5, p.9, p.10, p.12.
- A15: PDF p.9, p.10, p.11.
- A16: PDF p.4.

Answerable cases preserve exact units and source-page evidence spans. The two gold-table cases include explicit row/column cell assertions. Abstention controls have no gold page, table, key fact, or gold answer by design; each control reason documents why the requested quantity is not reported or the condition was not tested.

## Isolation policy

The v3.3 dataset is compared against evaluation_dataset_v2.json, evaluation_dataset_v3.json, evaluation_dataset_blind_v3.json and evaluation_dataset_blind_v3_2.json. Shared source IDs A12–A16 with Blind v3.2 are expected; exact/near questions, key facts, gold pages, tables, rows and exact cells must not overlap. The near-duplicate question Jaccard threshold is 0.78.

## Benchmark policy

Do not tune retrieval, reranking, extraction or answer generation against Blind v3.3 after the first measured run. Any post-run remediation must be evaluated on Dev v3.1 or a newly frozen blind version. The first run is a baseline only; record the exact model/backend and embedding coverage.
## Freeze decision and structural isolation result

Blind v3.3 was frozen for its first measurement on 2026-12-19 after CI run #660 passed the structural/text isolation audit:
https://github.com/AAK30-23/rag-catalysis-nir-new/actions/runs/50490310675

- 40 cases: 30 answerable and 10 abstention controls.
- 38-page candidate pool across A12–A16; all gold pages are within the pool.
- The 20 gold/context pages used by Blind v3.2 are excluded.
- Exact question overlaps: 0; near-duplicate questions at Jaccard ≥ 0.78: 0; within-candidate near duplicates: 0.
- Exact key-fact overlaps: 0; gold-page overlaps: 0; gold-table, row-assertion and exact-cell overlaps: 0.
- Shared source IDs A12–A16 are intentional; independence is enforced at page, question, fact and table-cell level.

The permanent audit outputs are reports/blind_v3_3_isolation_audit.json and reports/blind_v3_3_isolation_audit.md. This is a structural/text audit plus the separate visual page review above; it cannot prove the absence of every possible semantic relationship.

## Original-page visual verification — CI run #667

The full 38-page candidate pool was rendered from the original A12–A16 PDFs at 150 dpi and inspected in the artifact `blind-v3.3-candidate-page-images`:
https://github.com/AAK30-23/rag-catalysis-nir-new/actions/runs/50494536180

All 15 distinct gold pages were then inspected individually at full resolution. The gold evidence is visibly present and page numbering matches the PDF-local page references:

- **A12 p.4:** Table 1 confirms Tad = 1386.7 K (case 1) and 1584.6 K (case 3); adjacent prose confirms inlet velocity 1 m/s at 1 bar and GHSV 92,000 h−1.
- **A12 p.9:** prose confirms 99.5% H2 conversion at x = 0.99 mm for normal inlet H2O and x = 0.44 mm for H2O*.
- **A12 p.10:** prose confirms 99.5% CO conversion at x = 1.20 mm for normal CO2 and x = 0.60 mm for CO2*; R27 rises from 6.33 × 10−5 to 1.14 × 10−4 mol·cm−2·s−1 and R27/R26 from 30 to 540.
- **A13 p.3:** Table 1 confirms catalyst C (400 CPSI): Pd 0.56 wt%, Pt 0.12 wt%, BET surface 26 m2/g, metal dispersion 17.6%, metal specific surface 0.49 m2/g. The same page confirms reactor dimensions 25.4/22.0/600 mm, total feed 403.0 mL/min, and reduction at 400 °C for 60 min in 10% H2/N2.
- **A13 p.4:** Fig. 4 and its discussion confirm the approximately 0.1% CO2 increase when O2/2CH4 changes from 20 to 15. Fig. 5 provides the GHSV comparison.
- **A13 p.5:** the discussion below Fig. 6 confirms CH4 not detected at 5,000 h−1, approximately 0.12% at 10,000 h−1 and approximately 0.14% at 20,000 h−1.
- **A13 p.6:** prose confirms catalyst D CH4 combustion onset at 300 °C and no unburned CH4 detected at 400 °C; the 5-kW experiment confirms CO2 3.18% at O2/C = 15 and 3.05% at O2/C = 12.
- **A14 p.5:** text confirms average TEM particle sizes 1.29 ± 0.24 nm (Pt) and 1.25 ± 0.25 nm (Pt-Co), plus the 1.5 nm distribution peak shares of 72% and 75%.
- **A14 p.9:** text confirms Pt-Co stabilization at about 400 s and 288/273 °C before/after the stability test; post-test particle sizes and peak-share changes are also stated. The same page confirms Co-catalyst maxima 73.9 °C at 13 min 25 s (2 wt%) and 30.1 °C at 9 min 27 s (0.2 wt%).
- **A14 p.10:** Fig. 7 and adjacent text confirm 2 wt% Co particle size changes from 2.12 ± 0.27 nm to 8.61 ± 0.82 nm after 1 h CHC.
- **A14 p.12:** prose confirms maximum combustion temperature 525 °C at 8 m/s and 439 °C at 12 m/s.
- **A15 p.9:** prose confirms H2 conversion 88.7%→77.9% and average steady-state temperature 36→61 °C as inlet H2 rises from 2 to 6 vol% at 2 m/s; equivalent-feed comparisons 80.2% and 57.0%; most uniform profiles at 7.5 m/s; maximum/average temperatures 393/252 °C; Al-foam conductivity 237 W/m/K; and constant H2 flow 138 mL/min.
- **A15 p.10:** text confirms CFD maximum-temperature overprediction of approximately 120 °C at 6 vol% H2.
- **A15 p.11:** text confirms maximum catalyst temperature 293 °C in the 4 vol% H2 simulation.
- **A16 p.4:** FTIR text and Fig. 4 confirm the hydrophobic-catalyst absorption peak near 1249 cm−1, attributed to C-F groups, with FAS grafted on the catalyst surface.

No gold-page mismatch was found during visual verification. The 23 non-gold pages in the candidate pool were also included in the contact-sheet review to confirm that the rendered files correspond to the intended source pages. This review verifies the cited source evidence; it is not a benchmark result and was not used to tune the RAG system.

