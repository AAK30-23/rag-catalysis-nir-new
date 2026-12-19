# Visual structured-table validation log

**Validation scope:** the original 13 gold tables from Audited v2, Dev v3 and historical Blind v3.1 were visually checked (409 data cells). Three additional gold-table references from Blind v3.2 have now been checked on original rendered pages (24 additional cells). **Cumulative before this update: 16 gold-table references and 433 checked data cells.** A14 Table 1 is intentionally represented by a verified Average-row subset, not a full-table transcription.

| Source | PDF page | Table | Data cells checked | Result |
|---|---:|---|---:|---|
| A01 | 9 | Table 3 | 62 | Pass |
| A01 | 11 | Table 4 | 20 | Pass |
| A02 | 3 | Table 1 | 16 | Pass |
| A02 | 4 | Table 2 | 10 | Pass |
| A02 | 9 | Table 3 | 40 | Pass |
| A03 | 3 | Table 1 | 24 | Pass |
| A09 | 4 | Table 1 | 54 | Pass |
| A10 | 3 | Table 1 | 27 | Pass |
| A10 | 5 | Table 2 | 20 | Pass |
| A11 | 4 | Table 1 | 25 | Pass |
| A11 | 4 | Table 2 | 35 | Pass |
| A11 | 11 | Table 3 | 60 | Pass |
| A11 | 11 | Table 4 | 16 | Pass |
| A14 | 7 | Table 1 (Average-row subset) | 8 | Pass |
| A15 | 3 | Table 1 | 4 | Pass |
| A15 | 6 | Table 3 | 12 | Pass |
| A12 | 4 | Table 1 | 21 | Pass |
| A12 | 10 | Table 2 | 28 | Pass |
| A12 | 10 | Table 3 | 28 | Pass |
| A13 | 3 | Table 1 | 24 | Pass |

## Additional original-page audit evidence

The four previously outstanding Audited v2 gold tables were rendered from the repository PDFs in GitHub Actions run [#489](https://github.com/AAK30-23/rag-catalysis-nir-new/actions/runs/48365337965), artifact `pending-legacy-table-source-pages`, and manually checked against the original page images.

| Rendered page image | SHA-256 | Visual check |
|---|---|---|
| A01_p09.png | `dd2931345ccfc78b5dfa9161120a5aa562c457c0501260da6b1089d467550ec7` | Table 3: 7 cycle-1/2 sample rows × 8 measured conditions plus 6 stored-sample values in cycles 3–5. |
| A01_p11.png | `d67e3a5031beb149451aebe046a8f3f53b878cf03bc03aa9367b87e58c320571` | Table 4: 4 catalyst/sample rows × 5 measured columns; dash retained for missing crystallite-size value. |
| A02_p03.png | `532e7a087a43a4f023fdb3c3164bc535a20b00a18d44f1fccb5ee37cc9fd45a3` | Table 1: 8 catalyst rows × XRF metal loading and TEM particle size; inequality and not-measured markers retained. |
| A02_p04.png | `41e763325280ba8dfbbed98e55414bcc0fd537cbeb3e38d12c886407e5c0aa1f` | Table 2: 5 gas components × SOFC off-gas surrogate and reactor-feed columns; dash retained as a missing/absent marker. |

## Correction history

A09 Table 1 required correction: an earlier transcription assigned numeric values to the wrong column keys after Tin. The Uin, H2, CO, H2O and CO2 fields were remapped to the source PDF column order and checked against all six group rows.

A02 Table 3 and A03 Table 1 were checked from rendered original pages; column associations, displayed values, units and threshold markers were reviewed. A01 Table 3/Table 4 and A02 Table 1/Table 2 were subsequently rendered and checked from the source PDFs as documented above.

## Scope limitations

This is a table-specific validation of the 13 gold tables used by the current evaluation datasets. It does not certify every non-gold table in A01–A11, OCR robustness on arbitrary degraded scans, or the accuracy of all digitized graph points. Graph and OCR validation scopes remain separately documented.

## Blind v3.2 additional gold-table verification

The three table references introduced in Blind v3.2 were transcribed into curated JSON blocks after checking the rendered original PDF pages from the `blind-v3.2-gold-page-images` artifact. A14 Table 1 contains only the Average row required by B32-13; the remaining rows are intentionally omitted and the JSON limitations state that it is a subset. A15 Table 1 (two parameter rows) and A15 Table 3 (all four geometric-property rows) are fully transcribed. These records are available as `reports/table1_A14_structured.json`, `reports/table1_A15_structured.json`, and `reports/table3_A15_structured.json`.


## Blind v3.3 candidate-page table curation (2026-12-19)

Four additional tables were transcribed and visually verified from pages that are disjoint from Blind v3.2 gold/context pages: A12 Table 1 (PDF p.4; 21 cells), A12 Table 2 (PDF p.10; 28 cells), A12 Table 3 (PDF p.10; 28 cells), and A13 Table 1 (PDF p.3; 24 cells). The curated JSON files are `table1_A12_structured.json`, `table2_A12_structured.json`, `table3_A12_structured.json`, and `table1_A13_structured.json`. All 101 data cells were visually checked against original PDF page images. Cumulative validation inventory: 20 gold-table references, 534 checked data cells.
