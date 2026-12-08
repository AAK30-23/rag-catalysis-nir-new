# Research readiness checklist

Status ledger based exclusively on reproducible runs executed on `main`.
Last reviewed: 2026-12-08

## Status

| Direction | Status | Measured evidence / remaining check |
|---|---|---|
| CI and code quality | PASS | `npm run lint` (`tsc --noEmit`), `npm test` (26/26 tests across `tests/evaluator.test.ts` and `tests/rag.test.ts`), `npm run build` (`vite build`), `npm run corpus:check`, `npm run smoke:test` all pass cleanly. |
| Corpus completeness (A01–A11) | PASS | All 11 manifest PDFs (`A01–A11`, 165 pages, 43k–155k chars/PDF) present in `corpus/data/pdf/` and verified by PDF.js (`reports/corpus_ingestion_audit.json`, `corpus_check_report.json`); 0 missing, 0 parse errors. |
| PDF upload & lifecycle hardening | PASS | Tested in `tests/rag.test.ts` & `scripts/smoke-test.ts`: valid upload (`U01`), SHA-256 user-upload duplicate rejection (`409 PDF_DUPLICATE`), corrupt `%PDF-` (`422 PDF_CORRUPT`), encrypted stub (`422`), missing signature (`400 PDF_INVALID`), >25 MB (`413 PDF_TOO_LARGE`), atomic manifest persistence across server restart, and clean `DELETE`. |
| Tables & ingestion validation | PASS (audited scope) | 7 structured tables (`A09 Table 1`, `A10 Tables 1–2`, `A11 Tables 1–4`, **237 cells total**) passed visual cell-by-cell check (`reports/table_validation_log.md`), plus `validateTableAgainstPageText` runtime check for uploaded PDFs and verifier `Row × Column` swap detection (`tests/rag.test.ts`). |
| Figures & plot digitization | PARTIAL (provisional) | Figure caption extraction (multi-line continuation) + provisional digitizations for `A11 Fig. 11(b), 12(b)` and `A10 Fig. 13` with explicit **±2 p.p.** tolerance (`reports/figure_validation_log.md`). On-demand Gemini chart extraction integrated via `POST /api/corpus/document/:sourceId/extract-charts`. Pixel-coordinate uncertainty calibration remains manual/Gemini-dependent. |
| OCR detection & scan handling | LOCAL PASS; CLOUD PENDING | PDF.js `needs_ocr` (<120 non-space chars) cleanly tracks `detected / processed / unresolved` (`tests/evaluator.test.ts`). Real Gemini OCR recognition accuracy on `A10_p03_scan_fixture.pdf` requires `GEMINI_API_KEY` + `poppler-utils` (`npm run ocr:gemini:audit` in CI). |
| Retrieval ablations (Dev v3 & v2) | LOCAL PASS; CLOUD EMBEDDING PENDING | `npm run experiments:dev:v3` (`24 dev` cases): `bm25_raw_pages` S@1=`45.8%` (MRR@5=`0.6264`) → `bm25_only` S@1=`58.3%` (`0.7569`) → `RRF 1:1` local fallback `0.6819` (proves weak local TF-IDF hurts 1:1 mixing) → `hybrid_deterministic_rerank` **S@1=`70.8%`, S@3=`95.8%`, S@10=`100.0%`, MRR@5=`0.8333`, nDCG@5=`0.8713`**; `pairwise_cross_encoder` S@1=`70.8%`, MRR@5=`0.8160`. Live `gemini-embedding-2` ablation requires `GEMINI_API_KEY`. |
| End-to-end answers & baselines (Dev v3) | LOCAL PASS; CLOUD LLM PENDING | On Dev v3 (28 cases, offline extractive): `Legacy 39-rule`=`2.4%` facts / `0%` citations; `Simple RAG`=`49.4%` facts / `37.5%` citation recall; `Clean Hybrid (no tables)`=`68.7%` facts / `54.2%` citation recall; `Clean Hybrid (full)`=**`73.5%` key-fact tokens, `84.2%` numeric tokens, `79.2%` citation precision/recall, `90.9%` gold tables, `100%` abstention (4/4)**. Live Gemini answer + LLM judge run requires `GEMINI_API_KEY`. |
| Blind Test discipline | ISOLATED | `evaluation_dataset_v2.json` remains frozen at 18 cases; historical Blind Test v2 (17.86% key facts) is never used for Dev v3 tuning. Independent **Blind Test v3** should be run once after cloud Gemini runs. |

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
npm run benchmark:retrieval:dev
npm run benchmark:answers:dev
npm run benchmark:answers:controls
```
