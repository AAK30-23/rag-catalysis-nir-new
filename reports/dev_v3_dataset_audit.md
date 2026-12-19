# Dev v3 dataset audit

- Dataset: `evaluation_dataset_v3.json`
- Version: `dev-v3.1-draft`
- Cases: 28 total — 24 answerable Dev cases, 4 abstention diagnostic controls, 0 blind cases.
- Development corpus extension: A09, A10 and A11.
- Historical Blind Test v2 remains frozen and excluded from tuning against Dev v3.

## Source and page coverage

| Case range | Source | PDF pages | Main evidence |
|---|---|---:|---|
| D3-01–D3-08 | A09 | 4, 5, 7, 8, 9 | Experimental conditions, XPS, H2/CO conversion, FUR behavior, homogeneous ignition |
| D3-09–D3-16 | A10 | 3, 4, 5, 7 | Feed composition, burner geometry, experiment/simulation comparison, grid, channel-resolved burnout |
| D3-17–D3-24 | A11 | 3, 4, 10, 11 | Catalyst properties, GHSV/residence time, graph readings, reaction rates, activation energy and reaction-control discussion |

## Structured table audit

Seven structured tables were independently compared with the original PDF pages and logged in `reports/table_validation_log.md`:

| Source | PDF page | Table | Cells visually checked |
|---|---:|---|---:|
| A09 | 4 | Table 1 | 54 |
| A10 | 3 | Table 1 | 27 |
| A10 | 5 | Table 2 | 20 |
| A11 | 4 | Table 1 | 25 |
| A11 | 4 | Table 2 | 35 |
| A11 | 11 | Table 3 | 60 |
| A11 | 11 | Table 4 | 16 |
| **Total** | | **7 tables** | **237** |

A09 Table 1 was corrected and rechecked to preserve the original order of pressure, inlet-temperature/velocity and gas-composition columns.

## Row × Column assertions

The dataset currently contains **22 row × column assertions in 11 Dev cases**:
- D3-01, D3-02;
- D3-09, D3-11, D3-12, D3-14;
- D3-17, D3-18, D3-21, D3-22, D3-24.

A structural test verifies that every assertion points to a table listed in the same case's `gold_tables` and specifies a non-empty row label, column header and expected value. This test checks annotation structure; it does not independently prove every assertion's scientific correctness.

D3-24 now has two additional assertions: Table 3, row 5.0 LPM, with rate constants across 1 g, 2.5 g and 5 g for 1% Pt/Al2O3; and Table 4, row 1% Pt/Al2O3, with activation energies across the same catalyst loadings. The referenced source tables were already included in the 237-cell visual validation.

## Figures and approximate evidence

- A11 Figures 11 and 12 are represented in `reports/figure11_A11_structured.json` and `reports/figure12_A11_structured.json`.
- Gold graph readings in Dev cases D3-19 and D3-20 are approximate visual readings and must not be interpreted as exact tabular values.
- `reports/figure_validation_log.md` records the approximate values and their visual review. The live Gemini chart digitization audit is a separate, pending evaluation.

## Dev v3 benchmark protocol

The Dev v3 runner verifies the expected split composition before executing: 24 Dev cases, 4 diagnostic controls, zero blind cases. It supports iterative tuning and controlled ablations. The current saved experiment summary is an **offline** run:
- `GEMINI_API_KEY` was not configured in the CI benchmark environment;
- semantic backend was `local_subword_tfidf`;
- Gemini embedding cache coverage was 0/1,376;
- the measured in-memory scan used a local sparse fallback, not a dense vector index.

The experiment report is `reports/experiments_dev_v3_summary.md`. Its token-coverage metrics must not be described as proof of full semantic correctness. Cloud Gemini embedding and answer-generation measurements remain separate pending experiments.


## Dev v3.1 source disambiguation update (2026-12-19)

- Dataset version bumped to `dev-v3.1-draft`; case count and split membership are unchanged (24 answerable + 4 diagnostic controls).
- Questions referring to Arumugam et al. now specify the publication year 2025. This disambiguates A09 (2025) from A12 (2023), which shares the same first author and previously caused cross-paper retrieval in D3-01 and other A09 questions.
- This is a Dev-only clarification; no Blind v3.2 questions, answers, or gold evidence were changed.


## Dev v3.1 measured results (CI run #621, 2026-12-19)

- Run: https://github.com/AAK30-23/rag-catalysis-nir-new/actions/runs/50487320685 (success).
- The dedicated table BM25 channel is now queried independently of the general block top-80 pool. The benchmark source resolver also treats a year in a question as a hard bibliographic filter; this prevents the 2025 Arumugam paper A09 from being confused with the 2023 Arumugam paper A12.
- Page retrieval on 24 Dev cases: BM25 Success@1/@3/@5/@10 = 58.3% / 95.8% / 95.8% / 100%; hybrid deterministic rerank = 66.7% / 95.8% / 95.8% / 100%, MRR@5 = 0.7986, nDCG@5 = 0.8432.
- Dedicated table retrieval on 11 gold-table cases: Hit@1 = 72.7%, Hit@3 = 90.9%, MRR = 0.803. Previous measured values were 63.6%, 81.8% and 0.7121 respectively.
- Local extractive answer baseline: key-fact token coverage 74.70%, numeric token coverage 85.26%, complete answer rate 62.5% (15/24), abstention accuracy 100% (4/4). Gemini API and semantic judge were not active; embedding coverage was 0/1,376.
- Blind v3.2 was not changed or used for tuning. The Dev v3.1 results are not a replacement for an independent blind evaluation.


## Dev v3.1 answer-context ablation and multi-page synthesis (CI run #627)

- CI: https://github.com/AAK30-23/rag-catalysis-nir-new/actions/runs/50488349006 (success).
- Extractive fallback now considers all retrieved evidence blocks from the primary source paper, including adjacent PDF pages, while excluding evidence from other sources. Scientific ratio notation `R H2` and `R CO` is normalized to `RH2` and `RCO` so token retrieval and sentence selection can match PDF text where spaces were inserted by extraction.
- Default context-size ablation: top-8 = key-fact 81.93%, numeric 90.53%, complete 66.67%; top-12 = 84.34%, 92.63%, 66.67%; top-16 = 85.54%, 92.63%, 70.83%. The benchmark default is updated to top-16 (pipeline maximum).
- At top-16, 17/24 answerable cases are complete, numeric token coverage is 88/95, and 24/24 answerable-case citations are supported by selected evidence. Abstention accuracy remains 4/4. These are deterministic local/extractive metrics, not a semantic judge or Gemini cloud-generation score.


## Dev v3.1 latest local result after ratio normalization and top-16 context (CI run #627)

- Run: https://github.com/AAK30-23/rag-catalysis-nir-new/actions/runs/50488349006 (success).
- The benchmark default now uses 16 retrieved evidence blocks (the pipeline maximum). The separate top-8/top-12/top-16 ablation measured key-fact coverage of 81.93% / 84.34% / 85.54%, numeric coverage of 90.53% / 92.63% / 92.63%, and complete-answer rates of 66.67% / 66.67% / 70.83% respectively.
- At top-16: 17/24 complete answers, 88/95 numeric tokens matched, 24/24 answerable-case citations supported by selected evidence, and 4/4 diagnostic abstentions correct.
- The normalization of spaced `R H2` / `R CO` notation improved D3-06 from 0/2 to 2/2 matched key facts. The overall key-fact coverage is 84.34% at the earlier top-12 setting and 85.54% at top-16.
- This is still an offline local-extractive benchmark: no Gemini Embedding 2 vectors, cloud answer model, or semantic judge were active. The deterministic coverage score is not a semantic correctness metric.
