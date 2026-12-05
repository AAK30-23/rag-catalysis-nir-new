# Research readiness checklist

This file is a status ledger, not a claim that the research is complete. A direction is marked complete only after its acceptance check has been executed and the evidence is committed.

Last reviewed: 2026-12-05
Current branch: main

## Status

| Direction | Status | Evidence / remaining acceptance check |
|---|---|---|
| CI and code quality | PASS for retrieval-ablation code | GitHub Actions run #43 passed dependency install, TypeScript type-check, 13 unit tests (including isolated BM25/semantic/RRF/reranking tests), frontend build and source PDF corpus audit. Benchmark-runner and artifact-upload commits were added after that run and still need a fresh Actions run. |
| PDF ingestion | PARTIAL | Upload now checks the PDF signature, parses before persisting, and rolls back a persisted file if metadata save fails. Still needs end-to-end tests for valid, corrupt, encrypted, oversized, duplicate-name and multi-page PDFs. |
| OCR | PARTIAL | OCR pages are now reported as detected / processed / unresolved; a page is not marked processed until usable text is returned. Current OCR relies on configured Gemini multimodal processing. No independent OCR engine/fallback has been validated on a representative scan set. |
| Tables | PARTIAL | Row/column assertions are implemented and added for T02, T03, T07, T09 and T10. T08 and T12, other important tables, merged cells, multi-page tables and independent extraction accuracy still need auditing. |
| Figures and plots | NOT COMPLETE | The current pipeline extracts figure captions. It does not yet reliably extract plot series, axes, units, points or curves and test them against figure-level gold annotations. |
| Corpus completeness | PASS (PDF parsing audit) | All 8 original PDFs are committed. CI run #37 executed `npm run corpus:check`: expected 8, found 8, no missing files, no low-text/OCR-review pages, overall status OK. The generated report still needs to be refreshed and committed with exact page counts. |
| Answer evaluation | PARTIAL | Deterministic key-fact, numeric/unit, citation, table and abstention checks exist. They do not prove semantic entailment of every claim by its cited passage. Unit coverage is limited by the units explicitly present in gold facts. |
| Retrieval experiments | IMPLEMENTED, BASELINE MEASURED; RE-RUN AFTER FALLBACK FIX | CI run #65 generated an 8-case Dev ablation and artifact. Before the fallback fix, clean BM25-only reached MRR@5 0.8125 / nDCG@5 0.8616, while local trigram-only reached 0.5938 / 0.6327; hybrid RRF and deterministic reranking were weaker. The main hybrid path now disables local trigram fusion when dense embeddings are unavailable. On the corrected Dev run, deterministic reranking improved MRR@5 from 0.8125 to 0.8750 and nDCG@5 from 0.8616 to 0.9077, so it is enabled by default; LLM reranking remains optional. Blind Test is still required after configuration freeze. |
| Final lifecycle verification | NOT RUN | Need end-to-end checks for upload → index → query → restart → persistence → delete → reindex, plus UI smoke tests and a reproducible final benchmark report. |

## Acceptance criteria before calling the NIR product complete

1. All manifest PDFs exist, parse successfully, and have an audited PDF page count. Low-text/scanned pages are either OCR-processed or explicitly excluded with an error status.
2. A new unseen PDF can be uploaded without per-document code or coordinate hacks. Its extracted text, tables, figure evidence, metadata and warnings are visible in the UI.
3. OCR is tested on a small committed/redistributable scan fixture set. Every page has an explicit extraction status.
4. Important table cases have independently verified row/column/value/unit annotations. A swapped value or wrong catalyst/condition must fail the evaluator.
5. Figure benchmark cases verify at least axes, units, series identity and representative values; captions alone do not count as plot understanding.
6. Answer benchmark checks key facts, numeric values, units, citations and abstention separately. Unsupported claims and incorrect row/column associations must fail.
7. Retrieval comparison includes BM25-only, semantic-only, hybrid fusion and reranking variants, with identical frozen Dev/Blind Test definitions and recorded backend/latency/cost.
8. Lifecycle tests prove uploaded files and metadata survive restart, deletion removes both, and reindexing does not duplicate evidence.
9. Final reports contain only measurements produced by committed, reproducible runs. Blind Test is used after configuration freeze, not for iterative tuning.

## Current reproducible checks

```powershell
npm install
npm test
npm run lint
npm run build
npm run corpus:check
```

The last completed corpus audit returned `OK` (8/8 PDFs, no missing or low-text pages). The committed `corpus_check_report.json` must be regenerated from the latest run so it contains A04's exact page count.
