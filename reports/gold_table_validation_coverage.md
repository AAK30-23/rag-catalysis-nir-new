# Gold-table visual validation coverage

- Datasets audited: `audited-v2.0`, `dev-v3.0-draft`, `blind-v3.1`.
- Unique gold tables referenced: **13**.
- Visually verified against rendered original PDF pages: **13/13**.
- Pending: **0**.
- Total visually checked data cells: **409**.

| Gold table | Evaluation cases | Status |
|---|---|---|
| A01:p9 Table 3 | T02, T03, T15 | PASS |
| A01:p11 Table 4 | T04, T05 | PASS |
| A02:p3 Table 1 | T08 | PASS |
| A02:p4 Table 2 | T07, T15 | PASS |
| A02:p9 Table 3 | B3-08, T09, T10, T15 | PASS |
| A03:p3 Table 1 | B3-06, T12 | PASS |
| A09:p4 Table 1 | B3-05, D3-01, D3-02 | PASS |
| A10:p3 Table 1 | D3-09, D3-14 | PASS |
| A10:p5 Table 2 | B3-03, D3-11, D3-12 | PASS |
| A11:p4 Table 1 | B3-07, D3-17 | PASS |
| A11:p4 Table 2 | D3-18 | PASS |
| A11:p11 Table 3 | D3-21, D3-24 | PASS |
| A11:p11 Table 4 | B3-09, D3-22, D3-24 | PASS |

The coverage audit counts only rows with an explicit `Pass` status in the primary validation table of `reports/table_validation_log.md`; entries in pending/review lists are never counted as completed validation.
