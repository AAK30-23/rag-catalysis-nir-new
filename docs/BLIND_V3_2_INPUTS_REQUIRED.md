# Remaining work for the independent Blind v3.2 evaluation

## Current state — 2026-12-09

The A12–A16 source PDFs are already present in `corpus/data/pdf/`; they do not need to be uploaded again. CI run #509 confirmed 16 PDFs / 223 pages in A01–A16, with no missing files or PDF.js text-extraction errors.

A first-pass prospective dataset has been committed as `evaluation_dataset_blind_v3_2_draft.json`:

- 30 answerable questions with gold answers, PDF page references and evidence spans;
- 10 abstention controls, including five unsupported conditions within known sources and five references to out-of-corpus source IDs;
- three table-focused cases with table, row, column and value assertions;
- source checksums, page counts and topic strata in `reports/blind_v3_2_source_manifest.csv`;
- annotation and freeze blockers in `reports/blind_v3_2_annotation_log.md`.

## Source groups

| IDs | Scope | Benchmark treatment |
|---|---|---|
| A12–A13 | SOFC off-gas / SOFC anode off-gas | Primary target stratum |
| A14–A15 | Catalytic H₂ combustion / passive autocatalytic recombination | Adjacent hydrogen-combustion stratum; report separately |
| A16 | PEFC hydrogen off-gas | Adjacent fuel-cell stratum; report separately |

## Remaining required work

1. Conduct a separate visual review of every cited page in the original PDFs. Confirm numeric values, units, formulae, table headers, row associations and evidence spans. The current annotation is first-pass only.
2. Reconcile the page numbers against the local PDF page indices and inspect the three table assertions against the rendered page images.
3. Review the output of `npm run audit:isolation:blind:v3_2`. It compares against Dev v2, Dev v3 and historical Blind v3.1. Resolve all exact/near-duplicate questions, key-fact, page, table, row and cell overlaps before freezing.
4. Confirm the development-history isolation of A12–A16 and preserve the separate topic strata in reporting.
5. Freeze the final dataset as `evaluation_dataset_blind_v3_2.json`, set `dataset_version` to `blind-v3.2`, record its SHA-256, the source checksums, application commit, embedding/generation model identifiers, backend settings, context/retrieval parameters and metric definitions.
6. Run the retrieval and end-to-end answer benchmarks once, using the gated `[run-blind-v3.2]` workflow path. Do not tune against the holdout results.

## Important interpretation limits

The ten current controls are split between unsupported values/conditions within known papers and out-of-corpus source IDs. The direct SOFC stratum must not be merged uncritically with catalytic hydrogen recombination or PEFC off-gas. The draft is not yet a frozen gold set, and no v3.2 benchmark has been executed. Do not report benchmark metrics or independent-generalization claims until the visual review, isolation audit and freeze are complete.
