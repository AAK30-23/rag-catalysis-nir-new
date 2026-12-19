# Research readiness checklist

**Last reviewed:** 2026-12-19  
**Branch:** `main`  
**Latest routine CI:** #687 — PASS  
**Repository:** [rag-catalysis-nir-new](https://github.com/AAK30-23/rag-catalysis-nir-new)

This ledger distinguishes verified implementation, measured benchmark results, and work that remains incomplete. A successful CI run is not, by itself, evidence of answer quality.

## 1. Verified implementation and infrastructure

| Direction | Status | Evidence and scope |
|---|---|---|
| TypeScript, tests, frontend build | PASS | CI #687: type-check, unit tests and frontend build passed. |
| Corpus presence and PDF parsing | PASS for registered corpus | 16 PDFs A01–A16, 223 PDF pages; corpus check and API/PDF lifecycle smoke test passed in routine CI. This does not mean every page has full OCR or multimodal extraction. |
| Upload and document lifecycle | PASS | Smoke tests cover valid upload, duplicate SHA-256, corrupt/encrypted/invalid PDFs, size limit, manifest persistence and deletion. |
| Evidence and retrieval architecture | IMPLEMENTED | Text evidence, BM25, Gemini Embedding 2 dense retrieval, RRF, deterministic reranking, structured table evidence and answer verification are implemented. |
| Table validation | PARTIAL / VERIFIED SUBSET | Earlier 13 gold tables / 409 cells were visually checked. Additional structured tables for A12–A15 were added and their source pages were visually checked. Do not claim exhaustive validation of every table in all 16 PDFs. |
| Figure digitization | VERIFIED SUBSET | 23 charts were digitized in A10/A11; 5 reference points from A11 Figures 11(b)/12(b) were within ±2 percentage points (MAE 0.8 p.p.). This is a limited validation sample, not a general accuracy guarantee. |
| OCR | VERIFIED CONTROLLED FIXTURE | Raster-only A10 fixture was detected as requiring OCR; Gemini OCR recovered the checked tokens. This does not establish robustness on arbitrary degraded scans. |
| Blind v3.2 isolation, visual review and benchmark | COMPLETE; MIXED BACKEND | 40 cases (30 answerable, 10 abstention controls), A12–A16. Structural isolation audit passed; workflow #678 completed. Embeddings 1515/1515. Retrieval and answer artifacts saved; answer run used fallback model for 36/40 cases and disabled semantic judge. Metrics are recorded below. |
| Blind v3.3 preparation and first run | COMPLETE; MIXED BACKEND / DENSE QUERY DISABLED | 40 cases (30 answerable, 10 abstention controls), A12–A16. Structural isolation passed; 38 candidate pages rendered; 15 gold pages inspected; four tables curated, two used in gold cases. CI #702 completed and produced retrieval + answer artifacts. Retrieval used local subword TF-IDF because `semantic_backend=disabled` despite 1515/1515 cached document embeddings. Answer generation used `gemini-3.5-flash-lite` fallback in 35/40 cases due to daily quota; semantic judge off. Metrics and caveats are documented below. |
| Routine CI | PASS | CI #687 passed type-check, tests, dataset-isolation audits, gold-table coverage audit, Dev v3 baselines, corpus check, smoke test and PDF source-page audit. |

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

Workflow #678 completed with a full Gemini Embedding 2 cache (1515/1515 blocks). Retrieval on 30 answerable cases: BM25 MRR@5 0.5567; semantic-only 0.7306 (Success@1 53.33%, Success@3 90.0%, Success@10 100.0%); hybrid RRF 0.6750; hybrid + deterministic rerank 0.6344. Table retrieval hit@1 was 3/3 applicable cases.

The answer benchmark is mixed-backend, not a clean single-model comparison: 36/40 cases used fallback `gemini-3.5-flash-lite`, four ended in deterministic gates, and semantic judge was disabled. Actual metrics: 59.55% key-fact coverage, 8.72% strict key-fact coverage, 13/30 complete answers (43.33%), citation precision 45.76%, citation recall 56.67%, and 7/10 correct abstentions (70.0%). Table assertion accuracy was 3/3 only on applicable cases. Do not present this as a pure single-model Gemini result.

### Historical Blind v3.1

Reclassified as regression/diagnostic due to overlap with Dev evidence. It is not independent-generalization evidence.

## 3. Immediate finalization blockers

1. **Do not rerun the frozen Blind v3.3 set for tuning.** CI #702 produced both artifacts. The dense query channel did not activate and the answer benchmark was fallback-heavy due to daily quota. Preserve this as a limitation; use Dev v3 or a new holdout for any further tuning.
2. **Keep the final results table consistent.** Dev v3, Blind v3.2 and Blind v3.3 must remain separate; separate local extraction from cloud generation and disclose fallback models.
3. **Final product verification.** Confirm latest CI passes; review build, tests, corpus check and smoke test outputs. If practical, perform a clean local launch and verify retrieval, citations, tables and abstention in the UI.
4. **Submission package.** Finalize report, presentation, run instructions and a short defence/demo script. Supervisor and department formatting requirements must still be confirmed by the student.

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


### Blind v3.3 — completed CI #702

- Retrieval (30 answerable): BM25 S@1/S@3/S@10 = 73.33%/100%/100%, MRR@5 = 0.8611, nDCG@5 = 0.8972; local subword-TF-IDF semantic-only = 83.33%/93.33%/100%, MRR@5 = 0.8789, nDCG@5 = 0.9006; hybrid RRF = 76.67%/96.67%/100%, MRR@5 = 0.8750, nDCG@5 = 0.9072; deterministic rerank = 73.33%/100%/100%, MRR@5 = 0.8611, nDCG@5 = 0.8972. Gold table retrieval Hit@1 = 3/3.
- **Dense backend caveat:** retrieval artifact reports `semantic_backend=disabled` and `semantic_only_backend=local_subword_tfidf`; cached Gemini document embeddings were complete (1515/1515), but query-time Gemini dense retrieval was not active. Do not label these as Gemini Embedding 2 retrieval results.
- Answer (40 total): key-fact coverage 32.26%, strict coverage 0%, complete answers 9/30 (30%), citation precision/recall 88.89%/93.33%, correct abstentions 5/10 (50%), table assertions 3/3 only on applicable cases. Models: `gemini-4-hydrogen` 2, fallback `gemini-3.5-flash-lite` 35 (all `daily_quota_exhausted`), deterministic gates 3; semantic judge disabled. This is not a clean single-model run.
