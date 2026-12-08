# Blind Test v3.1 — dataset audit and execution policy

**Dataset:** `evaluation_dataset_blind_v3.json`  
**Version:** `blind-v3.1`  
**Status:** frozen evaluation candidate; automated leakage tests are included in the unit-test suite. Retrieval and answer benchmark reports are pending a single execution after Dev tuning is frozen.

## 1. Composition

| Category | Cases | Count |
|---|---|---:|
| Answerable questions | B3-01–B3-10 | 10 |
| Out-of-corpus / unsupported-condition controls | B3-11–B3-12 | 2 |
| **Total** | | **12** |

## 2. Answerable gold pages

| Case | Source | PDF page | Evidence target |
|---|---|---:|---|
| B3-01 | A01 | 3 | Calcination temperature, duration and heating ramp |
| B3-02 | A01 | 5 | Anisotropy of pine-derived SiC thermal conductivity |
| B3-03 | A02 | 5 | Full NH3 and H2 conversion temperatures for Ru catalyst |
| B3-04 | A02 | 6 | NOx selectivity of Ir catalyst at 400 °C |
| B3-05 | A03 | 5 | NH3-TPD peak temperatures for Al2O3 |
| B3-06 | A05 | 3 | Fresh/spent Pd particle-size ranges |
| B3-07 | A06 | 5 | Catalyst-bed temperatures for four aromatic VOCs |
| B3-08 | A06 | 7 | Temperature response to H2 and benzene co-feeding |
| B3-09 | A07 | 15 | Reactor dimensions and catalyst mass |
| B3-10 | A08 | 4 | Catalyst-bed temperature at 2%, 3% and 4% H2 |

B3-11 expects abstention because Rh/TiO2 at 20 bar is not a tested A09 condition. B3-12 expects abstention because Fe2O3/SiO2 is absent from A11 Table 4.

## 3. Gold-answer source-text check

Before the one-time run, the expected answer facts were checked against the indexed PDF.js text blocks for each declared gold page. This is a text-layer consistency check, not an independent visual audit of every page.

| Case | Gold source page | Expected facts found in the page text |
|---|---|---|
| B3-01 | A01, PDF p.3 | 400 °C; 4 h; 3 °C min⁻¹ heating ramp |
| B3-02 | A01, PDF p.5 | Pine-derived SiC; axial conductivity more than 2× radial |
| B3-03 | A02, PDF p.5 | Ru catalyst: full NH₃ conversion at 400 °C; full H₂ conversion at 500 °C |
| B3-04 | A02, PDF p.6 | Ir catalyst: 63% NOₓ selectivity at 400 °C and full NH₃ conversion |
| B3-05 | A03, PDF p.5 | Al₂O₃ NH₃-TPD features near 220, 400 and 550 °C |
| B3-06 | A05, PDF p.3 | Fresh Pd particles 3–6 nm; spent particles 10–40 nm |
| B3-07 | A06, PDF p.5 | Bed temperatures: benzene 839 °C; toluene 545 °C; ethylbenzene 330 °C; xylene 340 °C |
| B3-08 | A06, PDF p.7 | 3% H₂ preheat 200 °C; 10% benzene + 3% H₂ → 900 °C; + 4% H₂ → 950 °C |
| B3-09 | A07, PDF p.15 | Quartz reactor 10 mm inner diameter, 30 cm long; 0.5 g PdPt/Al₂O₃ |
| B3-10 | A08, PDF p.4 | Bed temperatures: 2% H₂ ≈140 °C; 3% ≈200 °C; 4% ≈260 °C |

The two abstention controls were checked against the corpus text and the relevant catalyst/condition descriptions. Neither target combination is supported by the specified source article/table.

## 4. Leakage policy and automated checks

The Blind v3.1 set uses the same source corpus A01–A11 as the RAG application. Its independence is defined at the evaluation-case level:
- none of its answerable gold pages may occur in Audited v2 or Dev v3 gold-page references;
- no exact normalized question may be reused;
- no exact normalized key fact may be reused.

The helper `auditBlindDatasetIsolation` implements these checks. Both Blind v3.1 runner scripts execute this guard before building the benchmark report and terminate if an overlap is found.

The unit test also checks the fixed composition (10 answerable, 2 abstentions) and includes a synthetic fixture proving that the guard detects a reused page, question and key fact. The current Actions run #437 passed the 29-test suite, including this isolation test.

**Scope limitation:** shared source documents are intentionally indexed by the RAG system; this is not a document-level holdout or an external-corpus generalization test. A future study of transfer to unseen publications should add a separate set of PDFs not used in development.

## 5. One-time execution policy

Blind v3.1 is not a Dev/tuning set. Run only after:
1. Dev v3 questions, evidence annotations, retrieval settings and answer-generation configuration are frozen;
2. the exact candidate configuration is recorded;
3. no further parameter or prompt changes are planned based on development performance.

The GitHub Actions workflow contains gated retrieval and answer benchmark steps. They run only when the final commit message contains `[run-blind-test-v3]`. On completion, two artifacts are uploaded:
- `live_retrieval_benchmark_blind_v3.json`;
- `live_answer_benchmark_blind_v3.json`.

The answer benchmark report records the generation backend and embedding status. A local/offline run must be labelled as such; it must not be presented as a Gemini cloud result.

Do not rerun this version after inspecting results. If the system is subsequently modified, create a new blind dataset or a new prospectively defined evaluation protocol.

## 6. Metrics to report

Retrieval: Success@1/3/5/10, MRR@5, nDCG@5, and semantic backend.

Answers: key-fact token coverage, numeric fact token accuracy, complete-answer rate, abstention accuracy, false-answer rate, answerable-refusal rate, citation precision/recall against gold pages, selected-evidence citation support and per-case evidence manifest.

The key-fact matcher is a deterministic token checklist, not a semantic entailment judge. The numeric-token metric excludes digits immediately attached to Latin letters so subscripts in formulas such as H2, NH3 and CO2 are not counted as experimental numbers. Manual review of generated answers and source citations remains necessary before a scientific claim is made.
