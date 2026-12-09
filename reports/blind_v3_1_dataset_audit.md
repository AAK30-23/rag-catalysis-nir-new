# Blind Test v3.1 — retrospective overlap audit

## Classification

**Blind v3.1 is not an independent holdout.** It remains useful as a historical regression/diagnostic set, but its scores must not be presented as an unbiased estimate of generalization to unseen evidence.

The original audit checked only exact question and key-fact string equality. That was insufficient: new wording and new facts may still point to pages, tables, or exact cells previously used during development.

## Reproducible audit scope

The current audit compares all cases in evaluation_dataset_v2.json and evaluation_dataset_v3.json against evaluation_dataset_blind_v3.json. It checks exact normalized questions and key-fact strings, source/page overlap, source/page/table overlap, repeated row assertions, and exact repeated column/value cells.

Run `npm run audit:evaluation:isolation`. The machine-readable and Markdown outputs are `reports/evaluation_isolation_audit.json` and `reports/evaluation_isolation_audit.md`.

## Findings

| Check | Result |
|---|---:|
| Candidate cases | 12 (10 answerable, 2 abstention controls) |
| Exact duplicate question strings | 0 |
| Exact duplicate key-fact strings | 0 |
| Answerable cases with at least one previously used gold page | **8/10** |
| Answerable cases with at least one previously used gold table | **6/10** |
| Candidate cases reusing an asserted table row | **2** |
| Candidate cases reusing exact row/column/value cells | **1** |

### Page overlaps

| Candidate | Reused evidence page | Prior evaluation cases |
|---|---|---|
| B3-02 | A09 p.4 | D3-01, D3-02 |
| B3-03 | A10 p.5 | D3-11, D3-12 |
| B3-04 | A11 p.3 | D3-23 |
| B3-05 | A09 p.4 | D3-01, D3-02 |
| B3-06 | A03 p.3 | T12 |
| B3-07 | A11 p.4 | D3-17, D3-18 |
| B3-08 | A02 p.9 | T09, T10, T15 |
| B3-09 | A11 p.11 | D3-19, D3-20, D3-21, D3-22, D3-24 |

B3-01 (A01 p.2) and B3-10 (A07 p.3) have no gold-page overlap with the earlier datasets. The two abstention controls have no gold evidence pages.

### Table and row-level overlaps

The six table-overlap cases are B3-03, B3-05, B3-06, B3-07, B3-08 and B3-09.

- **B3-05** repeats the row label `A1, A3, A5, A8` in A09 Table 1 previously asserted by D3-01 and D3-02. The particular `Tin = 468 K` cell is not an exact repeated cell in those assertions, but the row target is reused.
- **B3-09** repeats the exact A11 Table 4 row `1% Pt/Al2O3` previously asserted by D3-24. All three cells are identical: `1 g = 56.626`, `2.5 g = 36.673`, and `5 g = 33.688 kJ/mol`.

## Interpretation

The previously reported v3.1 retrieval and answer scores remain historical measurements on this mixed-overlap regression set. They do **not** establish independent generalization.

Earlier statements that v3.1 had “zero overlap”, comprised “12 completely new cases”, or “confirmed generalization” are withdrawn. The automated test now verifies measured overlap rather than asserting false independence.

## Requirements for a future independent evaluation

1. Add source documents not used to construct or tune v2/v3, preferably new peer-reviewed articles with stable DOI identifiers.
2. Keep the new documents and gold annotations out of prompt, retrieval, reranker and verifier development.
3. Record each source DOI, source-file checksum, page, table/figure identifier and supporting evidence span.
4. Audit exact and structural overlap against every prior evaluation split.
5. Freeze dataset hash, system commit, model identifiers, API configuration and evaluation script before execution.
6. Run once; any later tuning requires a new prospective test set.

Until this is completed, the repository is not ready for independent-generalization claims.
