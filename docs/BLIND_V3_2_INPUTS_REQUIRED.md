# Blind v3.2 — remaining execution work

## Current state — 2026-12-09

The prospective dataset is frozen in `evaluation_dataset_blind_v3_2.json`:

- 30 answerable cases (B32-01–B32-30) and 10 abstention controls (B32-31–B32-40).
- Gold evidence locators and spans are recorded for all answerable cases.
- Three table-focused cases include row/column/value assertions.
- All cited gold pages were checked in an AI-assisted visual second pass; B32-24 was corrected to A15 local PDF p.13.
- Source PDF SHA-256 checksums, DOI, page counts and ingestion status are in `reports/blind_v3_2_source_manifest.csv`.
- Isolation audit against Dev v2, Dev v3 and Blind v3.1 reports zero source, question, key-fact, page, table, row or cell overlaps and zero structural errors.
- Frozen dataset SHA-256 and execution parameters are in `docs/BLIND_V3_2_CONFIG.md`.

## Remaining work

1. Obtain independent human/supervisor sign-off of the AI-assisted gold annotation review.
2. Verify that the GitHub Actions secret `GEMINI_API_KEY` is configured. The benchmark must fail closed if it is absent or Gemini embedding coverage is incomplete.
3. Trigger the one-time `[run-blind-v3.2]` workflow only after the above checks. Retrieval and answer benchmarks must run once against the frozen dataset; do not tune against results.
4. Archive the run ID, application commit SHA, actual embedding/generation model identifiers, coverage, backend and report artifacts.

## Interpretation limits

The 30 answerable cases cover three distinct application strata: direct SOFC off-gas (A12–A13), catalytic H₂ combustion/PAR (A14–A15), and adjacent PEFC off-gas (A16). Report these separately. The five in-corpus abstention controls (B32-31–35) and five out-of-corpus source controls (B32-36–40) measure different abstention behaviours and must also be reported separately.

AI-assisted visual review is not equivalent to independent human annotation. Until supervisor sign-off and benchmark execution are complete, do not claim independently measured generalization or report performance metrics.
