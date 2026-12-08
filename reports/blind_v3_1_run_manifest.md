# Blind Test v3.1 — one-time execution manifest

**Purpose:** record the frozen offline candidate and the one authorized CI execution of Blind v3.1.

## Frozen inputs

- Repository branch: `main`
- Blind dataset: `evaluation_dataset_blind_v3.json`
- Blind version: `blind-v3.1`
- Blind dataset blob SHA at freeze: `fa83efadfd725ea9523a750063ae799b0fa3aea0`
- Dev dataset: `evaluation_dataset_v3.json`
- Dev dataset blob SHA at freeze: `3a66f009e2f593b84e0e9bfb5d9d05a84d2a8ed4`
- Frozen candidate implementation commit: `c0cf60d0078cc2b028189e8abf36337398a1da4d`
- Last full green verification before this trigger: CI #456, commit `808264573c4adbd1a622a4994c9ab76c55957ac5`
- Latest source-text and leakage audit document: `reports/blind_v3_1_dataset_audit.md`

## Execution configuration

- Retrieval: existing `HybridRetriever` and `runLiveRetrievalBenchmark`, top-level benchmark protocol as committed.
- Answers: topBlocks=12, topTables=4, minRelevanceScore=0.22, semantic judge disabled.
- Expected answerable cases: 10.
- Expected abstention controls: 2.
- Total cases: 12.
- Cloud Gemini generation: disabled.
- Gemini embeddings: not expected; the CI environment does not supply `GEMINI_API_KEY`.
- Numeric answer metric excludes digits attached to Latin formula symbols (e.g. H2, NH3, CO2).
- Citation precision/recall are evaluated against gold pages; citation support against selected evidence is also reported.

## One-time policy

This commit contains no changes to retrieval, answer-generation, ranking or prompt configuration. It only records the frozen protocol and carries the CI marker `[run-blind-test-v3]`.

The CI workflow runs the Blind v3.1 retrieval and answer benchmarks only when that marker appears in the commit message. After reviewing the output, do not rerun this dataset and do not tune the system based on its answers. Any later system changes require a new blind set or a prospectively defined test protocol.

**Expected outputs:**
- `reports/live_retrieval_benchmark_blind_v3.json`
- `reports/live_answer_benchmark_blind_v3.json`

The GitHub Actions artifacts and committed report files should be the sole basis for reporting the one-time Blind v3.1 results.
