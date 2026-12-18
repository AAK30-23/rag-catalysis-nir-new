# Blind v3.2 annotation log — draft

Date: 2026-12-09
Branch: main

## Current state

- 30 first-pass answerable candidate cases: B32-01–B32-30.
- 10 abstention controls: B32-31–B32-40.
- B32-31–B32-35 are unsupported operating conditions/numeric requests within known source documents A12–A16.
- B32-36–B32-40 refer to source IDs A22–A26 that are absent from the A01–A16 corpus.
- Every answerable case has a local PDF page locator and an evidence span. Three table-focused cases include table, row, column and value assertions.
- The AI-assisted visual second pass has been completed for all cited gold pages. The CI artifact also includes five contextual pages, for 20 rendered pages total; the 15 distinct cited gold pages are A12 p.1, A13 p.1, A14 p.4/p.6/p.7/p.8/p.14, A15 p.3/p.4/p.5/p.6/p.13, and A16 p.1/p.2/p.3.
- B32-28 was narrowed to the explicit Fig. 1(a) caption on A16 PDF p.3. The prose on PDF p.2 conflicts on H₂ concentration; flow rate from p.2 was removed from the gold answer to avoid combining inconsistent statements.
- B32-24 locator correction: the foam/plate/pellet conversion ranges are stated in the A15 Conclusions on local PDF p.13 (printed journal p.1386), not local PDF p.12. The p.12 image contains CFD temperature profiles and does not support the conversion-range answer. The p.13 image confirms the corrected evidence.
- PDF page locators are recorded as 1-based local PDF page indices (not printed journal page numbers). Current checked locators include A14 Table 1 on PDF p.7 and start-up characteristics on PDF p.8; A15 Table 1 on PDF p.3, CFD mesh parameters and durability-test setup on PDF p.4, Pt particle-size comparison on PDF p.5, Table 3 on PDF p.6, and conversion ranges on PDF p.13; A16 pulse timing on PDF p.1 and humid-feed values on PDF p.2. The visual second pass covers every cited gold page listed above; five additional contextual pages were rendered for cross-checking.
- SHA-256 values were calculated from the exact PDF bytes in the repository. Page counts and text-extraction status are from CI corpus audit #509.

## Source strata

- A12–A13: direct SOFC off-gas / SOFC anode off-gas.
- A14–A15: catalytic hydrogen combustion and passive autocatalytic recombination.
- A16: PEFC hydrogen off-gas, an adjacent fuel-cell application.

## Visual review artifact

The CI workflow renders 20 source pages (15 cited gold pages plus 5 contextual pages) at 150 DPI and uploads them as the private, temporary artifact `blind-v3.2-gold-page-images` when the commit message contains `[export-blind-v3.2-pages]`. The artifact is intended only for manual visual verification; it is not benchmark output.

## Freeze checklist

- [x] 30 answerable cases and 10 abstention controls are present.
- [x] Every answerable case has a PDF page locator and supporting evidence span.
- [x] All cited gold pages were visually checked in the AI-assisted second pass.
- [x] All three table assertions were checked against rendered original pages.
- [x] Ten abstention controls were reviewed and split into in-corpus unsupported conditions and out-of-corpus source controls.
- [x] B32-24 page locator corrected to A15 PDF p.13.
- [x] Structural/text isolation audit found no overlaps or validation errors.
- [x] Frozen dataset SHA-256 and execution configuration recorded.
- [ ] Independent human/supervisor sign-off of the gold annotations.
- [ ] One-time retrieval and end-to-end benchmark execution.
## Important limitations

This is a prospective draft, not a measured benchmark. The five unsupported-condition controls test fine-grained abstention within known papers; the five out-of-corpus controls test source-level abstention. These are different tasks and must be reported separately. The A12–A13 direct SOFC stratum must be distinguished from A14–A15 catalytic H₂ combustion/PAR and A16 PEFC off-gas. No v3.2 benchmark has been executed.

- AI-assisted visual second pass completed for every cited gold page in all 30 answerable cases; the rendered artifact contains 20 pages total, including five contextual pages: A12 p.1; A13 p.1; A14 p.4, p.6, p.7, p.8, p.14; A15 p.3, p.4, p.5, p.6, p.13; A16 p.1, p.2, p.3. All three table assertions were checked against the rendered original pages.
- B32-24 was corrected from A15 local PDF p.12 to p.13 (printed journal p.1386). The corrected page image confirms the conclusion values: foam 57–89%, plates 50–87%, pellets 37–78%.
- The ten abstention controls were reviewed against the stated source coverage and tested conditions: B32-31–35 request unsupported values/conditions within A12–A16; B32-36–40 reference absent source IDs A22–A26. The two control types must remain separately reported.
- Visual verification is an AI-assisted second pass, not a separate human annotator's sign-off. Supervisor/independent human approval remains a research-quality limitation to disclose.

- Benchmark execution trigger: `test: run frozen Blind v3.2 Gemini benchmarks [run-blind-v3.2]` (commit `5cd86733505aa805adf4b9cf3b8d7aa1d38bfb03`). Awaiting the GitHub Actions run and artifact verification; no benchmark result is claimed here.
