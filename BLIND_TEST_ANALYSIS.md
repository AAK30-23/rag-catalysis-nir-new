# One-time Blind Test v2: analysis and decision

**Run:** GitHub Actions #150  
**Configuration:** frozen at commit 2bfc617a524a3fccc7637ac25e8907e18202ead1  
**Date:** 2026-12-05  
**Policy:** this Blind Test v2 was run once. Do not rerun it and do not use its cases to tune this configuration.

## 1. Results

### Retrieval

Seven answerable cases were evaluated. The best measured retrieval method was clean BM25-only:

| Method | Success@1 | Success@3 | Success@5 | MRR@5 | nDCG@5 |
|---|---:|---:|---:|---:|---:|
| BM25 raw (legacy) | 0.1429 | 0.4286 | 0.4286 | 0.2857 | 0.2753 |
| BM25 overfitted legacy | 0.2857 | 0.7143 | 0.7143 | 0.4762 | 0.4896 |
| BM25-only clean | 0.4286 | 0.5714 | 0.8571 | 0.5476 | 0.4859 |
| Semantic-only local subword | 0.1429 | 0.2857 | 0.5714 | 0.2548 | 0.2736 |
| Hybrid RRF without reranking | 0.4286 | 0.5714 | 0.8571 | 0.5476 | 0.4859 |
| Hybrid + deterministic reranking | 0.4286 | 0.4286 | 0.7143 | 0.5000 | 0.4145 |

The dense Gemini semantic backend was disabled because no Gemini API key was configured in CI. The semantic-only baseline therefore used local character-trigram/subword similarity, not neural embeddings.

The deterministic reranker selected on Dev did not generalize: on Blind Test, MRR@5 fell from 0.5476 to 0.5000 and nDCG@5 from 0.4859 to 0.4145 relative to clean BM25.

### End-to-end answer quality

Seven answerable cases were evaluated in extractive/no-Gemini mode:

| Metric | Blind Test result |
|---|---:|
| Mean key-fact coverage | 0.1786 |
| Numeric fact accuracy | 0.1667 |
| Unit preservation | 0.0000 |
| Citation precision | 0.2857 |
| Citation recall | 0.1667 |
| Gold-table citation rate | 0.3333 |
| Table response rate | 0.6667 |
| Table assertion accuracy on annotated cases | 1.0000 |

Only T09 passed the full answer checks. The table assertion metric covers only the subset with row/column annotations; it must not be interpreted as overall table extraction accuracy.

## 2. Interpretation

1. The strong Dev results do not generalize to the frozen Blind Test. The current system is over-specialized to the Dev questions and/or the current evidence ranking and answer synthesis are not robust to question variation.
2. BM25 remains a stronger fallback than the local subword similarity channel. The local channel must not be described as neural semantic retrieval.
3. Deterministic reranking helped Dev but hurt Blind Test. It is not validated as a general improvement.
4. The current extractive answer fallback does not reliably identify relevant evidence for unseen questions, even when a relevant page appears in the top-5 retrieval results.
5. These measurements were produced without Gemini generation or dense embeddings. They do not measure the performance of a configured Gemini-backed deployment.

## 3. Decision

- Preserve these results as the one-time independent evaluation.
- Do not change weights, reranking, query rules, table selection or answer generation based on T01/T05/T09/T11/T13/T14/T15.
- Do not rerun Blind Test v2 after any changes.
- The current product is technically runnable and its API/document lifecycle smoke tests pass, but its answer quality is **not ready to be claimed as high-quality or generalizable**.

## 4. Next research cycle

1. Build a new Dev set from additional questions and, preferably, additional chemistry papers. Keep the current Blind Test v2 frozen and excluded from tuning.
2. Independently audit all new gold pages, table IDs, values, units and expected abstentions against the original PDFs.
3. Configure and benchmark Gemini Embedding 2 on a representative corpus; compare it against clean BM25 with identical candidate budgets.
4. Improve retrieval for text, tables and figures as separate evidence types, rather than allowing one channel to dominate every query.
5. Evaluate a generation-backed answer mode separately from extractive mode, with groundedness and unsupported-claim checks.
6. Create a new Blind Test v3 before the next final evaluation.

## 5. Reproducible artifacts

- `reports/benchmarks/blind_retrieval_ablation_2026-12-05.json`
- `reports/benchmarks/blind_answer_benchmark_2026-12-05.json`
- GitHub Actions run: `47550312427`
