# Blind Test v3.1 — superseded execution manifest

> **Status: superseded and not valid as an independent holdout.** A retrospective source/page/table audit found material overlap with Dev v2/v3. Keep historical metadata for traceability only. Do not use this file to claim independent generalization.

## Current identity

- Repository branch: main
- Dataset: evaluation_dataset_blind_v3.json
- Dataset version: blind-v3.1
- Dataset blob SHA at retrospective audit: 384c69849a8e96b3949cf45c88d20081ba2ceb75
- Historical run metadata below referred to an earlier dataset revision and does not describe the current file.

## Historical execution metadata

- Earlier recorded dataset SHA: fa83efadfd725ea9523a750063ae799b0fa3aea0
- Earlier candidate implementation commit: c0cf60d0078cc2b028189e8abf36337398a1da4d
- Earlier CI reference: #456, commit 808264573c4adbd1a622a4994c9ab76c55957ac5
- Historical protocol: topBlocks=12, topTables=4, minRelevanceScore=0.22; semantic judge disabled in CI; cloud answer results were recorded separately.
- Historical results: reports/blind_v3_1_results_audit.md.

## Correct interpretation

The v3.1 benchmark is retained as a regression/diagnostic set with known overlap, not as an independent blind test. Routine CI no longer runs its retrieval or answer benchmark. CI now runs the retrospective overlap audit.

A future independent holdout must use a newly curated and prospectively frozen set with source checksums and page/table/row/cell-level isolation checks. See docs/BLIND_V3_2_PROTOCOL.md.
