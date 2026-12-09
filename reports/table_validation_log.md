# Independent structured-table validation log

All nine structured tables below were visually compared with the rendered original PDF page. Values, row order, column order, units, and missing-value markers were checked.

| Source | PDF page | Table | Cells checked | Result |
|---|---:|---|---:|---|
| A02 | 9 | Table 3 | 40 | Pass (visual rendered-page review) |\n| A03 | 3 | Table 1 | 24 | Pass (visual rendered-page review) |\n| A09 | 4 | Table 1 | 54 | Pass |
| A10 | 3 | Table 1 | 27 | Pass |
| A10 | 5 | Table 2 | 20 | Pass |
| A11 | 4 | Table 1 | 25 | Pass |
| A11 | 4 | Table 2 | 35 | Pass |
| A11 | 11 | Table 3 | 60 | Pass |
| A11 | 11 | Table 4 | 16 | Pass |

**Total: 301 data cells checked across 9 tables.**

A09 Table 1 required a correction: the original transcription had the numeric values assigned to the wrong column keys after Tin. The Uin, H2, CO, H2O and CO2 fields have been remapped to the original PDF column order and rechecked against all six group rows.

A02 Table 3 and A03 Table 1 were additionally checked against the committed rendered-page images: all displayed data rows, column associations, values, units and threshold markers were visually reviewed. This validation applies only to these nine tables. It does not certify OCR, all other tables in A01-A11, or graph digitization.

## Gold tables still requiring visual source-page verification

The historical Audited v2 evaluation set also contains gold-table references that are not yet included in this visual validation log:

| Source | PDF page | Table | Historical cases using the table | Status |
|---|---:|---|---|---|
| A01 | 9 | Table 3 | T02, T03, T15 | Not yet visually verified |
| A01 | 11 | Table 4 | T04, T05 | Not yet visually verified |
| A02 | 3 | Table 1 | T08 | Not yet visually verified |
| A02 | 4 | Table 2 | T07, T15 | Not yet visually verified |

These tables are not counted among the 9 visually audited tables / 301 checked data cells. Any scores from historical v2 cases that depend on these table labels must be treated with this annotation limitation.
