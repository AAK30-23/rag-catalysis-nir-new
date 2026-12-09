# Research readiness checklist

Status ledger based exclusively on reproducible runs executed on `main`.
Last reviewed: 2026-12-09

## Status

| Direction | Status | Measured evidence / remaining check |
|---|---|---|
| CI and code quality | PASS | `npm run lint` (`tsc --noEmit`), `npm test` (**30/30 tests** across `tests/evaluator.test.ts` and `tests/rag.test.ts`), `npm run build` (`vite build`), `npm run corpus:check`, `npm run smoke:test` all pass cleanly. `.github/workflows/ci.yml` installs `poppler-utils` and `python3-pil`, runs `Dev v3` baselines and the page/table/row/cell isolation audit; historical Blind v3.1 answer/retrieval runs are excluded from routine CI. |
| Corpus completeness (A01–A16) | PASS for PDF presence/text extraction | All 16 manifest PDFs (`A01–A16`, 223 pages) are present and passed the PDF.js corpus check on 2026-12-09; 0 missing files and 0 parse errors. The detailed multimodal ingestion/embedding audit and historical Dev v3 metrics still describe the original A01–A11 subset. A12–A16 have not yet received independent gold annotations or a frozen benchmark. |
| PDF upload & lifecycle hardening | PASS | Tested in `tests/rag.test.ts` & `scripts/smoke-test.ts`: valid upload (`U01`), SHA-256 duplicate rejection (`409 PDF_DUPLICATE`), corrupt `%PDF-` (`422 PDF_CORRUPT`), encrypted stub (`422`), missing signature (`400 PDF_INVALID`), >25 MB (`413 PDF_TOO_LARGE`), atomic manifest persistence across server restart, and clean `DELETE`. |
| Tables & ingestion validation | PASS (all evaluation gold tables) | 13 unique gold tables across `A01–A03`, `A09–A11` (**409 data cells**) with 0 pending tables passed visual cell-by-cell check (`reports/table_validation_log.md`), plus `validateTableAgainstPageText` runtime check and verifier `Row × Column` swap detection. |
| Figures & plot digitization | PASS (within documented ±2 p.p. tolerance) | Gemini Visual Chart Digitizer (`160 DPI PNG` + multi-panel splitting) extracted **15 charts in `A11`** and **8 charts in `A10`** (`reports/chart_digitization_audit.json`). Visual gold-point verification (`A11 Fig. 11(b) & 12(b)`): **5/5 (100%) within ±2 p.p., MAE = 0.8 p.p.** |
| OCR detection & scan handling | PASS (controlled raster fixture) | PDF.js `needs_ocr` (<120 chars) cleanly tracks `detected / processed / unresolved`; `reports/scan_fixture_detection_audit.json` passed (`0` chars detected); live Gemini OCR on `A10_p03_scan_fixture.pdf` (`reports/gemini_ocr_scan_audit.json`) passed (`used_gemini_multimodal: true`, `1474` chars, tokens `548`, `0.25`, `H2` found `3/3`). Degraded archival scans remain outside tested scope. |
| Gemini Embedding 2 & Retrieval (Dev v3) | PASS | **968/968 blocks (100%, 768d)** indexed (`reports/gemini_embedding2_corpus_audit.json`, `0.735 ms/query` vector scan). Live `gemini-embedding-2` Dev v3 benchmark (`reports/live_retrieval_benchmark_dev_v3_gemini_dense.json`): `semantic_only` improves from `S@1=37.5%` (TF-IDF) to **`S@1=70.83%`, `MRR@5=0.8021`**; `hybrid_deterministic_rerank` reaches **`S@1=70.83%`, `S@3=95.83%`, `S@10=100.0%`, `MRR@5=0.8333`, `nDCG@5=0.8669`**, `Table Hit@1 = 90.91%`. |
| Dev v3 bootstrap uncertainty | PASS (descriptive only) | Case-cluster percentile bootstrap, 10,000 resamples, 95% CIs, and paired retrieval differences are recorded in `reports/dev_v3_bootstrap_uncertainty.md`. The hybrid-vs-BM25 MRR difference is +0.0764 with CI [−0.0417; +0.1944], which includes zero; no formal superiority claim is made. |
| End-to-end answers & Judge (Dev v3) | PASS with completeness limitation | Offline `Clean Hybrid v2 (full)` (`reports/experiments_dev_v3.json`): `73.5%` key facts, `84.2%` numeric tokens, `90.0%` `Row × Column`, `100%` abstention (`4/4`). Cloud LLM + Judge (`reports/live_answer_benchmark_dev_v3_cloud.json`): **`89.5%` (`85/95`) numeric tokens, `95.8%` (`23/24`) judge faithfulness, `100%` (`4/4`) abstention**; however, only **`11/24` (`45.8%`) cloud answers were complete**. Faithfulness is not completeness. |
| Blind v3.1 independence | FAIL / reclassified | Retrospective audit: 8/10 answerable cases reuse a gold page, 6/10 reuse a gold table, 2 cases reuse a table-row target and B3-09 repeats 3 exact cells from D3-24. v3.1 is a regression/diagnostic set, not independent-generalization evidence. |
| Blind v3.2 prospective holdout | DRAFT / NOT FROZEN | First-pass 30 answerable + 10 abstention controls across A12–A16; source SHA-256 manifest and page/evidence spans committed. Automated isolation audit passed against v2/v3/v3.1 with zero source, exact/near-duplicate question, key-fact, page, table or cell overlaps; separate visual second-pass review and one-time retrieval/answer benchmark are still pending. No v3.2 metrics or independent-generalization claim yet. |

## Academic document status

| Artifact | Status | Remaining work |
|---|---|---|
| `docs/ACADEMIC_NIR_DRAFT.md` | Expanded working draft | A12–A16 bibliography and corpus-scope caveat added. Still requires independently annotated/frozen evaluation, final results, supervisor-approved title/novelty and department formatting. |
| `docs/LITERATURE_REVIEW_AND_RESEARCH_FRAMEWORK.md` | Working literature review | Expand database search and screening protocol; verify final bibliography metadata and align with departmental requirements. |

## Outstanding research-readiness blockers

- Complete the visual second-pass review of all 30 Blind v3.2 answerable cases, including the table cells, and resolve the automated isolation audit before freezing.
- Freeze Blind v3.2 with its dataset hash, source checksums, application commit and model/backend settings; then run retrieval and answer evaluation once without tuning against holdout questions or results.
- Expand graph gold-point verification and OCR robustness checks; current evidence covers five graph points and one controlled raster scan.
- Academic NIR draft now exists at `docs/ACADEMIC_NIR_DRAFT.md` and the literature framework is at `docs/LITERATURE_REVIEW_AND_RESEARCH_FRAMEWORK.md`. Submission readiness still requires department formatting, supervisor-approved novelty/conclusions, a more comprehensive domain-specific bibliography and insertion of results from the independent A12+ holdout.
- Verify a clean environment installation and API quota/error fallback scenarios.

## Reproducible local verification suite

```bash
npm run lint
npm test
npm run build
npm run corpus:check
npm run smoke:test
npm run audit:corpus
npm run benchmark:retrieval:dev:v3
npm run benchmark:answers:dev:v3
npm run experiments:dev:v3
npm run audit:evaluation:isolation
npm run audit:isolation:blind:v3_2
npm run audit:gold-table-coverage
npm run audit:bootstrap:dev:v3
npm run benchmark:retrieval:dev
npm run benchmark:answers:dev
npm run benchmark:answers:controls
```
