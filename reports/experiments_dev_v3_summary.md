# Controlled Scientific Experiments & Ablations (Dev v3, 28 cases)

- Generated: 2026-12-08T10:49:48.551Z
- Corpus: 11 PDFs (A01–A11), 165 unique pages, 946 evidence blocks
- Semantic backend in offline run: `local_subword_tfidf (offline; gemini_configured=false)` (cached Gemini vectors: 0/946)
- Blind Test v2 status: isolated (0 blind_test cases accessed)

## 1. End-to-End Baseline & System Comparison (Dev v3: 24 dev + 4 abstention controls)

| System configuration | Key-Fact Token Cov. | Numeric Token Cov. | Citation Precision | Citation Recall | Gold Table Cited | Abstention Accuracy | Mean Latency (s) |
|---|---:|---:|---:|---:|---:|---:|---:|
| Simple RAG (raw page BM25 across A01-A11, no tables) | 49.4% | 69.5% | 45.8% | 37.5% | 0.0% | 100.0% | 0.0093 |
| Legacy 39-rule Baseline (chunks.jsonl A01-A08, no tables) | 2.4% | 30.5% | 0.0% | 0.0% | 0.0% | 75.0% | 0.0048 |
| Clean Hybrid v2 (tables disabled) | 68.7% | 80.0% | 70.8% | 54.2% | 0.0% | 100.0% | 0.0141 |
| Clean Hybrid v2 (full + validated tables) | 73.5% | 84.2% | 79.2% | 79.2% | 90.9% | 100.0% | 0.013 |

## 2. Retrieval Channel & Reranker Ablation — Cross-Corpus Unscoped (24 Dev v3 cases)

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
| hybrid_deterministic_rerank | 70.8% | 95.8% | 95.8% | 95.8% | 0.8125 | 0.8552 |
| hybrid_pairwise_cross_encoder | 70.8% | 91.7% | 95.8% | 95.8% | 0.8090 | 0.8502 |

## 3. Retrieval Channel & Reranker Ablation — With Source-Intent Scoping (24 Dev v3 cases)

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
| hybrid_deterministic_rerank | 70.8% | 95.8% | 95.8% | 100.0% | 0.8333 | 0.8713 |
| hybrid_pairwise_cross_encoder | 70.8% | 91.7% | 95.8% | 95.8% | 0.8160 | 0.8575 |

### Table Channel Hit Rates (Scoped Dev v3)

| Method | Gold-Table Cases | Hit@1 | Hit@3 | MRR |
|---|---:|---:|---:|---:|
| hybrid_rrf_3.2_0.8 (no rerank) | 11 | 81.8% | 90.9% | 0.8636 |
| hybrid_deterministic_rerank | 11 | 81.8% | 81.8% | 0.8409 |
| hybrid_pairwise_cross_encoder | 11 | 81.8% | 81.8% | 0.8409 |

## 4. Context Budget Sensitivity (Clean Hybrid v2, Top-K Blocks / Tables)

| Budget | Key-Fact Token Cov. | Numeric Token Cov. | Citation Recall | Gold Table Cited | Abstention Accuracy | Mean Latency (s) |
|---|---:|---:|---:|---:|---:|---:|
| topK=4, tables=0 | 60.2% | 77.9% | 54.2% | 0.0% | 100.0% | 0.0135 |
| topK=8, tables=2 | 71.1% | 83.2% | 79.2% | 90.9% | 100.0% | 0.0127 |
| topK=12, tables=4 | 73.5% | 84.2% | 79.2% | 90.9% | 100.0% | 0.0123 |
