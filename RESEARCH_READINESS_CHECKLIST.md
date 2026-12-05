# Research readiness checklist

This file is a status ledger, not a claim that the research is complete. A direction is marked complete only after its acceptance check has been executed and the evidence is committed.

Last reviewed: 2026-12-05
Current branch: main

## Status

| Direction | Status | Evidence / remaining acceptance check |
|---|---|---|
| CI and code quality | PASS | GitHub Actions run #136 passed dependency install, TypeScript type-check, 17 unit tests, frontend build, 8-PDF corpus audit, runtime API/upload lifecycle smoke test, Dev retrieval benchmark, Dev answer benchmark, diagnostic abstention benchmark and artifact uploads. |
| PDF ingestion | PARTIAL | CI smoke test verifies valid 12-page PDF upload, invalid-signature rejection, indexing, PDF retrieval, restart persistence and deletion in an isolated upload directory. Encrypted, oversized, duplicate-name, corrupt-but-signature-valid PDFs and duplicate reindexing still need separate tests. Manifest writes are atomic and delete uses rollback-safe tombstoning. |
| OCR | PARTIAL | OCR pages are now reported as detected / processed / unresolved; a page is not marked processed until usable text is returned. Current OCR relies on configured Gemini multimodal processing. No independent OCR engine/fallback has been validated on a representative scan set. |
| Tables | PARTIAL | Row/column assertions are implemented and added for T02, T03, T07, T09 and T10. T08 and T12, other important tables, merged cells, multi-page tables and independent extraction accuracy still need auditing. |
| Figures and plots | PARTIAL | Figure caption extraction now retains up to three continuation lines and has a regression test. This improves caption completeness, but axes, units, series, points and curves are not yet extracted or tested against figure-level gold annotations. |
| Corpus completeness | PASS (PDF parsing audit) | All 8 original PDFs are committed. CI run #81 parsed all 8 PDFs, found no missing files and no pages requiring OCR/low-text review. Total 130 pages; A04 is 32 pages. corpus_check_report.json is refreshed and committed. |
| Answer evaluation | DEV BASELINE PASS; INDEPENDENT AUDIT PENDING | CI run #136 reports 1.00 mean key-fact coverage, numeric accuracy, unit preservation, citation precision/recall, gold-table citation rate, table response rate and annotated table assertion accuracy across 8 Dev cases in extractive/no-Gemini mode. Diagnostic controls: correct abstention 1.00 on 2 expected refusals, false-answer rate 0. These are deterministic checks against curated gold facts, not a semantic entailment judge; independent gold audit remains required. |
| Retrieval experiments | DEV ABLATION PASS; BLIND TEST PENDING | CI run #136 generated the current 8-case Dev ablation artifact. BM25-only: MRR@5 0.8125 / nDCG@5 0.8616; semantic-only local trigram: 0.5938 / 0.6327; hybrid RRF without dense embeddings: same as BM25; hybrid + deterministic reranking: MRR@5 0.8750 / nDCG@5 0.9077. Dense Gemini embeddings were unavailable in CI, so their effect is unmeasured. Deterministic reranking is enabled by default based on Dev results; Blind Test is prepared as a one-time guarded run after configuration freeze; it must not be repeated or used for tuning. |
| Final lifecycle verification | PARTIAL PASS | CI runtime smoke test covers upload → index → search/Q&A → restart → persistence → delete, plus invalid PDF rejection. Reindex-without-duplicates and full manual UI smoke tests remain. |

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
npm run benchmark:retrieval:dev
npm run benchmark:answers:dev
npm run benchmark:answers:controls
npm run smoke:test
```

The latest corpus audit returned `OK`: 8/8 PDFs and 130 pages, with no missing or low-text pages. The committed corpus_check_report.json records A04 as 32 pages.
