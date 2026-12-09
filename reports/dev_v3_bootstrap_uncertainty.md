# Dev v3 — bootstrap uncertainty analysis

- Method: case-cluster percentile bootstrap, 10,000 resamples, 95% intervals, deterministic seed.
- Retrieval and answer sample: 24 answerable Dev v3 questions; numeric metrics have 23 non-empty denominators.
- This interval estimates sampling variation within the existing development set. It does not correct tuning or source overlap.

## Retrieval metrics

| Method | Metric | Estimate | 95% bootstrap CI | n |
|---|---|---:|---:|---:|
| BM25 | Success@1 | 58.33% | [37.50%; 79.17%] | 24 |
| BM25 | MRR@5 | 0.7569 | [0.6319; 0.8750] | 24 |
| Gemini Embedding 2 semantic-only | Success@1 | 70.83% | [50.00%; 87.50%] | 24 |
| Gemini Embedding 2 semantic-only | MRR@5 | 0.8021 | [0.6667; 0.9167] | 24 |
| Hybrid RRF | MRR@5 | 0.8021 | [0.6771; 0.9167] | 24 |
| Hybrid + deterministic reranking | Success@1 | 70.83% | [54.17%; 87.50%] | 24 |
| Hybrid + deterministic reranking | Success@10 | 100.00% | [100.00%; 100.00%] | 24 |
| Hybrid + deterministic reranking | MRR@5 | 0.8333 | [0.7083; 0.9375] | 24 |

## Paired retrieval differences

| Comparison | Metric | Difference | 95% paired bootstrap CI | n |
|---|---|---:|---:|---:|
| Hybrid rerank − BM25 | Success@1 | +12.50 п.п. | [−8.33; +33.33] п.п. | 24 |
| Hybrid rerank − BM25 | Success@10 | +4.17 п.п. | [0; +12.50] п.п. | 24 |
| Hybrid rerank − BM25 | MRR@5 | +0.0764 | [−0.0417; +0.1944] | 24 |
| Hybrid rerank − Gemini semantic-only | MRR@5 | +0.0313 | [0; +0.0833] | 24 |
| Hybrid rerank − Hybrid RRF | MRR@5 | +0.0313 | [0; +0.0833] | 24 |

The paired 95% interval for hybrid-reranking MRR improvement over BM25 includes zero. The point estimate is positive, but this sample does not support a clear statistical superiority claim.

## Answer metrics

| Backend / metric | Estimate | 95% bootstrap CI | n |
|---|---:|---:|---:|
| Cloud complete-answer rate | 45.83% | [25.00%; 66.67%] | 24 |
| Local extractive complete-answer rate | 62.50% | [41.67%; 83.33%] | 24 |
| Cloud case-macro key-fact token coverage | 58.40% | [40.76%; 75.42%] | 24 |
| Local case-macro key-fact token coverage | 74.10% | [59.30%; 87.64%] | 24 |
| Cloud numeric token coverage | 89.47% | [81.11%; 95.96%] | 23 |
| Local extractive numeric token coverage | 84.21% | [74.34%; 93.18%] | 23 |
| Cloud LLM-as-a-judge faithfulness | 95.83% | [87.50%; 100.00%] | 24 |
| Cloud − local complete-answer rate | −16.67 п.п. | [−33.33; −4.17] п.п. | 24 paired |

Cloud answers had higher numeric-token coverage in these runs but lower complete-answer rate than local extractive answers. This is a comparison of two distinct generation backends/configurations, not a controlled one-factor experiment.

## Interpretation limits

- Dev v3 includes only 24 answerable questions from A09–A11; intervals are descriptive.
- The bootstrap does not correct for tuning, benchmark construction, reused sources, annotation error or Gemini model/API stochasticity.
- Key-fact and numeric coverage use case-cluster resampling to retain all facts within a sampled question.
- Retrieval intervals use first relevant rank; nDCG intervals are omitted because committed per-case JSON does not retain complete method-specific ranked lists.
- No p-values or formal superiority claims are produced.
