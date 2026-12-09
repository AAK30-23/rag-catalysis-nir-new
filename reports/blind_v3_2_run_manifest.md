# Blind v3.2 one-time benchmark run manifest

- Status: preflight failed before retrieval; no benchmark cases were queried or generated.
- Failed workflow run: `48395795569`.
- Preflight finding 1: runner-computed dataset SHA-256 is `c44ceab077e84161caaea783ec3fdf91a87bcf1f1df51b50f40c9c960c7a704f`; the earlier manually computed hash was incorrect and has been replaced in both runners and configuration.
- Preflight finding 2: `GEMINI_API_KEY` is not configured as a GitHub Actions repository secret (`GEMINI_API_KEY` was empty; embedding requirement was disabled).
- Branch: `main`.
- Frozen dataset: `evaluation_dataset_blind_v3_2.json`.
- Dataset SHA-256: `c9c19b6d0b83b6f7d35590a864bcc2d1226eb1ecc672005e32ded44a83aa262d`.
- Application code commit: `666d7867910017794a9afed8d569c2603b7b2c31`.
- Frozen configuration: `docs/BLIND_V3_2_CONFIG.md`.
- Retrieval: Gemini Embedding 2; BM25 + dense hybrid RRF; topK=20; deterministic reranking enabled; LLM reranking disabled.
- Answer generation: `clean_hybrid_reranked`; context up to 12 evidence blocks and 4 tables; minimum relevance 0.22; semantic LLM judge disabled.
- Dataset was not used for tuning. No benchmark outcomes were inspected before dispatch.
- Workflow run ID: `48395795569` (preflight failure; no benchmark output).
- Gemini embedding coverage: pending.
- Actual embedding/generation model identifiers: pending.
- Retrieval metrics/report artifact: pending.
- End-to-end answer metrics/report artifact: pending.
- Independent human/supervisor gold-set sign-off: pending; visual review was AI-assisted and this limitation must be disclosed.
