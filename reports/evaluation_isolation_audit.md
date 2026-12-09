# Evaluation dataset isolation audit

- Candidate: blind-v3.1 (12 cases; 10 answerable).
- Prior datasets: v2 and v3.
- Exact duplicate question strings: 0.
- Exact duplicate key-fact strings: 0.
- Answerable cases with at least one reused gold page: **8/10**.
- Answerable cases with at least one reused gold table: **6/10**.
- Cases reusing an asserted table row: **2**.
- Cases reusing exact row/column/value cells: **1** (three exact cells).

| Candidate | Reused page | Prior cases |
|---|---|---|
| B3-02 | A09:p4 | D3-01, D3-02 |
| B3-03 | A10:p5 | D3-11, D3-12 |
| B3-04 | A11:p3 | D3-23 |
| B3-05 | A09:p4 | D3-01, D3-02 |
| B3-06 | A03:p3 | T12 |
| B3-07 | A11:p4 | D3-17, D3-18 |
| B3-08 | A02:p9 | T09, T10, T15 |
| B3-09 | A11:p11 | D3-19, D3-20, D3-21, D3-22, D3-24 |

| Candidate | Reused table | Prior cases |
|---|---|---|
| B3-03 | A10:p5:Table 2 | D3-11, D3-12 |
| B3-05 | A09:p4:Table 1 | D3-01, D3-02 |
| B3-06 | A03:p3:Table 1 | T12 |
| B3-07 | A11:p4:Table 1 | D3-17 |
| B3-08 | A02:p9:Table 3 | T09, T10, T15 |
| B3-09 | A11:p11:Table 4 | D3-22, D3-24 |

B3-05 reuses the A09 Table 1 row label A1, A3, A5, A8 used by D3-01 and D3-02. B3-09 repeats three exact cells in the A11 Table 4 row 1% Pt/Al2O3 used by D3-24: 1 g = 56.626, 2.5 g = 36.673, 5 g = 33.688.

**Conclusion:** v3.1 is a regression/diagnostic set, not an independent blind test. See the detailed retrospective audit and the prospective v3.2 protocol.
