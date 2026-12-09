# Blind v3.2 annotation log — draft

Date: 2026-12-09
Branch: main

## Current state

- 30 first-pass answerable candidate cases: B32-01–B32-30.
- 10 unsupported-source abstention controls: B32-31–B32-40.
- Every answerable case has a PDF page locator and an evidence span; table cases additionally have table, row, column and value assertions.
- Source PDF SHA-256 values were calculated from the exact PDF bytes stored in the repository. Page counts and text-extraction status come from CI run #509.

## Source strata

- A12–A13: direct SOFC off-gas / SOFC anode off-gas.
- A14–A15: catalytic hydrogen combustion and passive autocatalytic recombination.
- A16: PEFC hydrogen off-gas, an adjacent fuel-cell application.

## Required before freeze

1. A second reviewer must inspect the rendered original PDF pages for every numeric value, unit, table header, row association and figure-derived value. These are first-pass annotations, not independently verified gold.
2. Confirm all local PDF page indices and table locators against rendered pages.
3. Run exact, near-duplicate, key-fact, page, table, row and cell overlap checks against evaluation_dataset_v2.json, evaluation_dataset_v3.json and historical evaluation_dataset_blind_v3.json.
4. Freeze the final dataset as blind-v3.2, record its SHA-256, source checksums, app commit, model/backend settings and metric definitions.
5. Only after freeze, execute retrieval and end-to-end answer benchmarks once. Do not tune on blind outcomes.

## Important limitations

The set is a prospective draft, not a measured benchmark. The ten controls use out-of-corpus source IDs A17–A26; they test source-level abstention, not fine-grained uncertainty for a missing numeric field inside an otherwise indexed paper. Report the direct SOFC stratum separately from adjacent hydrogen-combustion and PEFC strata.
