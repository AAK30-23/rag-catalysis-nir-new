# Controlled Scientific Experiments & Ablations (Dev v3, 28 cases)

- Generated: 2026-12-08T17:21:38.447Z
- Corpus: 11 PDFs (A01–A11), 165 unique pages, 946 evidence blocks
- Execution mode: `offline_extractive_and_local_hybrid (GEMINI_API_KEY not configured in local CI environment)`
- Semantic backend: `local_subword_tfidf (offline; gemini_configured=false)` (cached Gemini vectors: 0/946)
- In-memory sparse scan benchmark (N=946, D=0): mean=18.1838 ms/query, p95=18.7641 ms, RAM=0 MB
- Blind Test v2 status: isolated (0 blind_test cases accessed)

## 1. End-to-End baseline & system comparison

| System configuration | Key-Fact Token Cov. | Numeric Token Cov. | Strict Key-Fact Cov. | Row×Col Table Assertion Acc. | Citation Precision | Citation Recall | Gold Table Cited | Abstention Accuracy | Mean Latency (s) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Simple LangChain-style RAG (fixed chunks, vector-only, no tables/rerank) | 20.5% | 47.4% | 1.4% | 0.0% | 29.2% | 22.9% | 0.0% | 100.0% | 0.024 |
| Simple BM25 RAG (raw pages across A01-A11, no tables/rerank) | 49.4% | 69.5% | 6.2% | 0.0% | 45.8% | 37.5% | 0.0% | 100.0% | 0.004 |
| Legacy 39-rule Baseline (chunks.jsonl A01-A08, no tables) | 2.4% | 30.5% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 75.0% | 0.0031 |
| Papers Manual-inspired + Reranking (text+figures hybrid+rerank, no curated tables) | 68.7% | 80.0% | 16.0% | 0.0% | 70.8% | 54.2% | 0.0% | 100.0% | 0.0081 |
| Clean Hybrid (tables disabled) | 68.7% | 80.0% | 16.0% | 0.0% | 70.8% | 54.2% | 0.0% | 100.0% | 0.0075 |
| Clean Hybrid (full + validated tables) | **73.5%** | **84.2%** | **20.1%** | **81.8%** | **79.2%** | **79.2%** | **90.9%** | **100.0%** | **0.0077** |

These are offline/extractive results, not Gemini cloud results. Token coverage is a deterministic checklist; strict key-fact coverage is much lower and is a better warning against over-interpreting partial matches. Row×column accuracy is now calculated over 22 assertions in 11 Dev cases, following completion of D3-24 annotation.

## 2. Retrieval channel and reranker ablation — cross-corpus, unscoped (24 Dev v3 cases)

| Method | S@1 | S@3 | S@5 | S@10 | MRR@5 | nDCG@5 |
|---|---:|---:|---:|---:|---:|---:|
| bm25_raw_legacy_chunks (A01-A08 only) | 0.0% | 0.0% | 0.0% | 0.0% | 0.0000 | 0.0000 |
| bm25_raw_pages (all A01-A11) | 45.8% | 75.0% | 87.5% | 87.5% | 0.6264 | 0.6915 |
| bm25_overfitted_39rules (A01-A08 only) | 0.0% | 0.0% | 0.0% | 0.0% | 0.0000 | 0.0000 |
| bm25_only (evidence blocks) | 50.0% | 87.5% | 91.7% | 95.8% | 0.6681 | 0.7225 |
| semantic_only (local_subword_tfidf) | 25.0% | 54.2% | 75.0% | 83.3% | 0.4389 | 0.5033 |
| hybrid_rrf_5_1 (no rerank) | 41.7% | 79.2% | 95.8% | 95.8% | 0.6160 | 0.7041 |
| hybrid_rrf_3.2_0.8 (no rerank) | 41.7% | 79.2% | 91.7% | 95.8% | 0.6125 | 0.6916 |
| hybrid_rrf_1_1 (no rerank) | 37.5% | 75.0% | 83.3% | 91.7% | 0.5625 | 0.6260 |
| hybrid_deterministic_rerank | **70.8%** | **95.8%** | **95.8%** | **95.8%** | **0.8125** | **0.8552** |
| hybrid_pairwise_cross_encoder | 70.8% | 91.7% | 95.8% | 95.8% | 0.8090 | 0.8502 |

## 3. Retrieval ablation — with source-intent scoping (24 Dev v3 cases)

| Method | S@1 | S@3 | S@5 | S@10 | MRR@5 | nDCG@5 |
|---|---:|---:|---:|---:|---:|---:|
| bm25_raw_legacy_chunks (A01-A08 only) | 0.0% | 0.0% | 0.0% | 0.0% | 0.0000 | 0.0000 |
| bm25_raw_pages (all A01-A11) | 45.8% | 75.0% | 87.5% | 87.5% | 0.6264 | 0.6915 |
| bm25_overfitted_39rules (A01-A08 only) | 0.0% | 0.0% | 0.0% | 0.0% | 0.0000 | 0.0000 |
| bm25_only (evidence blocks) | 58.3% | 95.8% | 95.8% | 95.8% | 0.7569 | 0.8107 |
| semantic_only (local_subword_tfidf) | 37.5% | 70.8% | 87.5% | 91.7% | 0.5764 | 0.6345 |
| hybrid_rrf_5_1 (no rerank) | 54.2% | 91.7% | 95.8% | 95.8% | 0.7188 | 0.7836 |
| hybrid_rrf_3.2_0.8 (no rerank) | 54.2% | 91.7% | 95.8% | 95.8% | 0.7257 | 0.7891 |
| hybrid_rrf_1_1 (no rerank) | 50.0% | 91.7% | 95.8% | 95.8% | 0.6819 | 0.7565 |
| hybrid_deterministic_rerank | **70.8%** | **95.8%** | **95.8%** | **100.0%** | **0.8333** | **0.8713** |
| hybrid_pairwise_cross_encoder | 70.8% | 91.7% | 95.8% | 95.8% | 0.8160 | 0.8575 |

### Table-channel hit rates (scoped Dev v3)

| Method | Gold-table cases | Hit@1 | Hit@3 | MRR |
|---|---:|---:|---:|---:|
| hybrid_rrf_3.2_0.8 (no rerank) | 11 | 81.8% | 90.9% | 0.8636 |
| hybrid_deterministic_rerank | 11 | 81.8% | 81.8% | 0.8409 |
| hybrid_pairwise_cross_encoder | 11 | 81.8% | 81.8% | 0.8409 |

## 4. Context-budget sensitivity (Clean Hybrid, top-K blocks/tables)

| Budget | Key-Fact Token Cov. | Numeric Token Cov. | Row×Col Table Assertion Acc. | Citation Recall | Gold Table Cited | Abstention Accuracy | Mean Latency (s) |
|---|---:|---:|---:|---:|---:|---:|---:|
| topK=4, tables=0 | 60.2% | 77.9% | 0.0% | 54.2% | 0.0% | 100.0% | 0.007 |
| topK=8, tables=2 | 71.1% | 83.2% | 81.8% | 79.2% | 90.9% | 100.0% | 0.0066 |
| topK=12, tables=4 | 73.5% | 84.2% | 81.8% | 79.2% | 90.9% | 100.0% | 0.007 |

## 5. Interpretation and limitations

1. Deterministic reranking gives the strongest retrieval ranking on this Dev v3 set: scoped MRR@5=0.8333 and nDCG@5=0.8713.
2. The local TF-IDF fallback is weaker than BM25 by itself; mixing it with BM25 under tested RRF weights did not improve over BM25-only.
3. Adding curated tables increases key-fact token coverage from 68.7% to 73.5% and citation recall from 54.2% to 79.2% in the offline answer comparison.
4. Strict complete-fact coverage is 20.1%, much lower than 73.5% token coverage. A token checklist does not establish semantic entailment.
5. The vector scan benchmark used a sparse local fallback (D=0 dense vectors), not a vector database and not Gemini dense embeddings.
6. All experiment results in this report were generated without `GEMINI_API_KEY`; semantic retrieval used `local_subword_tfidf` and the embedding cache coverage was 0/946. Cloud Gemini Embedding 2, cloud generation and LLM-as-a-judge remain separate pending experiments.
