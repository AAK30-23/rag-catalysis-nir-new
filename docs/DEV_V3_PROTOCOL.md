# Dev v3 construction protocol

## Purpose

Create an independently audited development set that broadens both the scientific corpus and the question distribution. Dev v3 is the only dataset used for iterative retrieval/generation tuning in this research cycle.

## Split isolation

- `evaluation_dataset_v2.json` is immutable for this cycle. In particular, do not run, inspect case-level outputs from, or tune against its `blind_test` split.
- Dev v3 must use new question formulations and add new source documents. Rewording the old T01-T15 cases is not sufficient.
- Do not create Blind Test v3 from the same questions used during Dev v3 tuning. Freeze its questions and gold labels separately before final evaluation.
- Every case must have a traceable source/page; table cases also require table IDs and row/column/value assertions where applicable.

## Required coverage

Target at least 24 answerable questions and 4 abstention controls, distributed across:
1. Direct factual retrieval from prose (composition, catalyst, reactor, operating conditions).
2. Numeric retrieval with units, ranges, uncertainty and inequality signs.
3. Table lookup with row/column associations, multi-level headers and missing-value markers.
4. Figure interpretation, separating caption-only questions from questions requiring plotted numeric values.
5. Cross-document comparison with incompatible metrics/conditions explicitly identified.
6. Paraphrase and terminology variation without adding unsupported assumptions.
7. Questions whose answer is absent from the corpus, to test calibrated abstention.

At least 3 newly added scientific PDFs are required. Prefer primary research papers with complementary experimental/numerical scope and accessible full text. Record DOI, publisher URL, license/access status, bibliographic metadata and corpus role in `sources_manifest.csv`.

## Gold-label audit

For each case, two independent passes are required:
1. Extract candidate gold references and values from the paper.
2. Verify the exact PDF page number, table/figure identifier, row, column, value, comparator and unit against the rendered original PDF.

Do not infer gold values from the RAG output, extracted Markdown alone, captions when the question asks for graph coordinates, or another benchmark's labels.

## Evaluation

Run the same Dev v3 cases and candidate budget for:
- clean BM25;
- Gemini Embedding 2 semantic-only;
- BM25 + Gemini Embedding 2 RRF;
- hybrid without reranking;
- hybrid with deterministic reranking.

Record embedding model, cache coverage, vector dimension, API errors, latency and estimated request volume. A missing/partial embedding cache must fail the dense experiment explicitly; it must not silently become a local trigram run.

Report retrieval separately for prose, tables and figures. Report answer quality separately from retrieval, including numeric exactness, unit preservation, citations, table assertions, unsupported claims and abstention. Checklist metrics are diagnostics, not a semantic proof of correctness.

## Current status

The benchmark runners accept an explicit dataset filename. The new dataset file and its gold labels are intentionally not populated until the additional original PDFs are present and independently audited. Never copy the old Dev cases and relabel them as Dev v3.
