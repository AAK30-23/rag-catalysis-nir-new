# Research readiness checklist

**Last reviewed:** 2026-12-19  
**Branch:** `main`  
**Latest routine CI:** #684 — PASS  
**Repository:** [rag-catalysis-nir-new](https://github.com/AAK30-23/rag-catalysis-nir-new)

This ledger distinguishes verified implementation, measured benchmark results, and work that remains incomplete. A successful CI run is not, by itself, evidence of answer quality.

## 1. Verified implementation and infrastructure

| Direction | Status | Evidence and scope |
|---|---|---|
| TypeScript, tests, frontend build | PASS | CI #684: type-check, unit tests and frontend build passed. |
| Corpus presence and PDF parsing | PASS for registered corpus | 16 PDFs A01–A16, 223 PDF pages; corpus check and API/PDF lifecycle smoke test passed in routine CI. This does not mean every page has full OCR or multimodal extraction. |
| Upload and document lifecycle | PASS | Smoke tests cover valid upload, duplicate SHA-256, corrupt/encrypted/invalid PDFs, size limit, manifest persistence and deletion. |
| Evidence and retrieval architecture | IMPLEMENTED | Text evidence, BM25, Gemini Embedding 2 dense retrieval, RRF, deterministic reranking, structured table evidence and answer verification are implemented. |
| Table validation | PARTIAL / VERIFIED SUBSET | Earlier 13 gold tables / 409 cells were visually checked. Additional structured tables for A12–A15 were added and their source pages were visually checked. Do not claim exhaustive validation of every table in all 16 PDFs. |
| Figure digitization | VERIFIED SUBSET | 23 charts were digitized in A10/A11; 5 reference points from A11 Figures 11(b)/12(b) were within ±2 percentage points (MAE 0.8 p.p.). This is a limited validation sample, not a general accuracy guarantee. |
| OCR | VERIFIED CONTROLLED FIXTURE | Raster-only A10 fixture was detected as requiring OCR; Gemini OCR recovered the checked tokens. This does not establish robustness on arbitrary degraded scans. |
| Blind v3.2 isolation and visual review | PASS | 40 cases (30 answerable, 10 abstention controls), A12–A16. Structural isolation audit passed; 20 source-page images were rendered and reviewed. One-time cloud benchmark was previously run with mixed model fallback and showed limited answer quality. |
| Blind v3.3 preparation | FROZEN; FIRST BENCHMARK PENDING | 40 cases (30 answerable, 10 abstention controls), A12–A16. Structural isolation audit passed; 38-page candidate pool rendered; 15 distinct gold pages inspected at full resolution; four structured tables curated, two used by gold-table cases. No v3.3 benchmark result is yet recorded. |
| Routine CI | PASS | CI #684 passed type-check, tests, dataset-isolation audits, gold-table coverage audit, Dev v3 baselines, corpus check, smoke test and PDF source-page audit. |

## 2. Measured research results — keep datasets and modes separate

### Dev v3 retrieval (24 answerable cases; Gemini Embedding 2 cloud embeddings)

| Method | Success@1 | Success@3 | Success@10 | MRR@5 | nDCG@5 |
|---|---:|---:|---:|---:|---:|
| Local subword/TF-IDF semantic | 37.5% | 70.8% | 91.7% | 0.5764 | 0.6345 |
| BM25 | 58.3% | 95.8% | 95.8% | 0.7569 | 0.8107 |
| Gemini semantic | 70.8% | 87.5% | 95.8% | 0.8021 | 0.8281 |
| Hybrid RRF | 66.7% | 91.7% | 95.8% | 0.8021 | 0.8321 |
| Hybrid + deterministic reranking | 70.8% | 95.8% | 100.0% | 0.8333 | 0.8669 |

The bootstrap interval for the hybrid-vs-BM25 MRR difference includes zero. Report this as a promising observed result, not statistically established superiority.

### Dev v3 answer quality

- Offline controlled experiment, full Clean Hybrid v2: 73.5% key-fact token coverage, 84.2% numeric token coverage, 90.0% row×column table assertion accuracy, 100% abstention accuracy (4/4).
- Cloud answer experiment: 89.5% numeric token coverage (85/95), 23/24 judge faithfulness decisions positive, and 11/24 answers complete (45.8%). Faithfulness is not completeness; table header strict match was limited.
- Context-size ablation (local extractive mode): top-16 was best among tested top-8/top-12/top-16 configurations on Dev v3, with 85.54% key-fact coverage, 92.63% numeric coverage and 17/24 complete answers. Do not compare this directly with the cloud answer run.

### Blind v3.2 answer benchmark

The one-time benchmark is diagnostic, not a clean single-model comparison: Gemini quota/availability caused model fallback and deterministic fallback for some cases. Recorded results included 53.93% key-fact coverage, 7.61% strict key-fact coverage, 11/30 complete answers (36.67%), citation precision 50.51% and citation recall 56.67%. Do not present this as a pure single-model Gemini result.

### Historical Blind v3.1

Reclassified as regression/diagnostic due to overlap with Dev evidence. It is not independent-generalization evidence.

## 3. Immediate finalization blockers

1. **Finish the already-started Blind v3.2 workflow #678.** It is building/resuming the Gemini Embedding 2 cache. Check its final conclusion and artifacts. Do not repeat paid calls if Gemini quota errors recur.
2. **Run Blind v3.3 once, if the cached embeddings and API quota allow it.** Its dataset is frozen. Do not tune against its questions/results; preserve the first run as the independent measurement. If the API is unavailable, report the benchmark as blocked and retain the local Dev results rather than inventing a result.
3. **Produce one final, internally consistent results table.** Separate Dev, Blind v3.2 and Blind v3.3; separate local extraction from cloud generation; state sample sizes and fallback models.
4. **Update the academic draft and final report.** Replace stale statements about the active corpus (11 PDFs / 165 pages / 968 blocks) with the current 16-PDF / 223-page registry where describing the current product. Retain the 11-PDF Dev v3 subset only where describing the historical measured experiment. Add explicit limitations and benchmark conditions.
5. **Final product verification.** Run the documented clean-install, build, tests, corpus check and smoke test. Confirm the UI can load the corpus and demonstrate retrieval, citations, tables and abstention.
6. **Submission package.** Finalize the written report, result charts/tables, presentation, run instructions and short defence/demo script. Supervisor and department formatting requirements must still be confirmed by the student.

## 4. Stop criteria for the submission deadline

The NIR is ready for submission when:
- the application builds and the documented smoke tests pass;
- all reported metrics point to committed reports/artifacts and identify their dataset/backend;
- the blind-set status is described truthfully, including any API quota limitation;
- the academic text matches the implemented system and corpus scope;
- limitations are explicit and no unmeasured improvement is claimed;
- the report, presentation and reproducibility instructions are present.

A perfect answer-quality score is **not** a stop criterion. The research contribution is the implemented and evaluated evidence-grounded RAG pipeline and the measured analysis of its limitations.

## 5. Reproducible verification commands

```bash
npm install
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
npm run audit:isolation:blind:v3_3
npm run audit:gold-table-coverage
npm run audit:bootstrap:dev:v3
```
