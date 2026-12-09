# Blind v3.2 execution configuration — planned freeze

**Status: frozen configuration; one-time execution pending.**

This file defines the configuration that must be recorded at freeze. Any change after the one-time blind run requires a new prospective version rather than retuning against v3.2.

## Dataset and corpus

- Dataset file: `evaluation_dataset_blind_v3_2.json` (frozen).
- Dataset version: `blind-v3.2`.
- Split: `blind_test`, 40 cases: 30 answerable and 10 abstention controls.
- Corpus: A01–A16; holdout source IDs A12–A16.
- Report strata separately: SOFC off-gas (A12), SOFC anode off-gas (A13), catalytic H₂ combustion (A14), PAR H₂ recombination (A15), PEFC off-gas (A16), plus abstention controls.
- Ingestion for this benchmark: base PDF ingestion with multimodal ingestion disabled; native PDF text and existing structured evidence are used consistently.

## Retrieval configuration

- Dense embedding model: `gemini-embedding-2` (768-dimensional cached vectors).
- Lexical channel: BM25 over EvidenceBlocks.
- Hybrid fusion: Reciprocal Rank Fusion (RRF), (k=60), BM25/dense weights 2.0/2.0 when Gemini embeddings are active.
- Retrieval pool: topK = 20.
- Deterministic reranking: enabled for the hybrid-reranked comparison.
- LLM reranking: disabled in the controlled retrieval ablation so the comparison isolates retrieval and deterministic reranking.
- The frozen retrieval runner requires `GEMINI_API_KEY`, full Gemini embedding coverage and rejects the local TF-IDF fallback.

## End-to-end answer configuration

- Pipeline mode: `clean_hybrid_reranked`.
- Context budget: 12 text/evidence blocks and up to 4 tables.
- Minimum relevance score: 0.22.
- Primary generation model: `gemini-4-hydrogen`; provider fallback: `gemini-3.1-flash-lite`.
- Thinking level: LOW.
- Semantic LLM judge: disabled in the primary benchmark (`RUN_SEMANTIC_JUDGE=0)); deterministic evidence verification remains active.
- The pipeline retains its bounded single repair attempt when the verifier identifies concrete citation, unit, inequality or table-alignment issues.
- The frozen answer runner requires the Gemini cloud API and refuses the local extractive fallback.

## Metrics

Retrieval: Success@1/3/5/10, MRR@5, nDCG@5, Table Hit@1/3 and Table MRR, overall and by application stratum.

End-to-end answers: key-fact coverage, strict key-fact completeness, numeric fact accuracy, unit preservation, citation precision/recall, table row×column assertion accuracy, complete-answer rate, abstention accuracy, false-answer rate, answerable-refusal rate and latency. The ten abstention controls are also reported by their control type.

## Credentials and one-time execution

- Store the API credential only as the repository Actions secret `GEMINI_API_KEY`; never put it in source files, workflow literals or reports.
- The workflow passes this secret only to the gated v3.2 benchmark steps.
- The one-time execution is triggered by a commit message containing `[run-blind-v3.2]`.
- Do not trigger this marker until the final gold dataset, dataset SHA-256, source checksums, visual review log, application commit SHA and this configuration are frozen.
- If the secret is absent or Gemini embedding coverage is incomplete, the runner must fail before producing a benchmark result. A local TF-IDF/extractive run is not accepted as the final independent benchmark.

## Values to append at freeze

- Frozen dataset SHA-256 (verified by Node.js crypto on GitHub Actions): `c44ceab077e84161caaea783ec3fdf91a87bcf1f1df51b50f40c9c960c7a704f`.
- Source PDF SHA-256 manifest: `reports/blind_v3_2_source_manifest.csv`.
- Application code commit SHA (before metadata-only freeze docs): `666d7867910017794a9afed8d569c2603b7b2c31`.
- Preflight attempt: GitHub Actions run `48395795569` failed before retrieval because the runner detected the checksum mismatch and the `GEMINI_API_KEY` secret was absent. No Blind v3.2 question was retrieved or answered.
- Successful one-time benchmark run ID: pending; dispatch again only after the repository secret is configured.
- Gemini embedding coverage: pending.
- Actual generation model used (including any provider fallback): pending.
- Runtime/backend and dependency lock state: GitHub Actions Ubuntu runner; Node.js version and npm lockfile are captured by the workflow; verify actual runner/model values in the resulting benchmark report.

## Runtime integrity controls

Both one-time benchmark runners verify the exact frozen dataset SHA-256 before loading cases. The answer evaluator normalizes Unicode dash variants so numeric ranges such as 57–89% are tokenized consistently.

## Freeze audit note

The dataset was frozen after an AI-assisted visual second pass of all cited gold pages. The independent human/supervisor sign-off remains pending and must be disclosed. The final structural/text isolation audit is rerun by CI against `evaluation_dataset_blind_v3_2.json` and now fails on row-level overlaps as well as page/table/cell overlaps.
