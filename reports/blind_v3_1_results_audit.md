# Historical Blind Test v3.1 Results Audit

> **Interpretation warning:** v3.1 is not an independent holdout. A retrospective audit found reused gold pages in 8/10 answerable cases, reused gold tables in 6/10, two cases with repeated row targets, and three exact repeated cells in B3-09 vs D3-24. Metrics below are historical regression/diagnostic measurements only; they must not be cited as independent-generalization results. See reports/blind_v3_1_dataset_audit.md and reports/evaluation_isolation_audit.md.

- **Dataset:** `evaluation_dataset_blind_v3.json` (`blind-v3.1`, 12 cases: 10 answerable across `A01, A02, A03, A07, A09, A10, A11` + 2 abstention controls `B3-11, B3-12`)
- **Execution protocol:** Evaluated **once** after freezing all retrieval, reranking, prompt, verifier, and dataset code (`server/retrieval.ts`, `server/ragPipeline.ts`, `server/verifier.ts`, `server/answerEvaluator.ts`, `server/evidenceStore.ts`). Zero tuning performed after running `Blind Test v3.1`.
- **Note on Semantic Embeddings Quota:** All 968 corpus evidence blocks had cached 768d `gemini-embedding-2` vectors (`embeddings_v2.json`), whereas query-time `embedContent` hit the free-tier daily cap (`1,000 requests/day` exhausted earlier during corpus build + Dev v3 dense retrieval). Consequently, Blind Test v3.1 retrieval ran under the deterministic BM25 + multi-signal reranker channel (`semantic_backend: "disabled"`), while Cloud Answer generation + Semantic Judge used `gemini-3.1-flash-lite` (after `gemini-4-hydrogen` returned `504 DEADLINE_EXCEEDED`).

## 1. Retrieval Results (`reports/live_retrieval_benchmark_blind_v3.json`, 10 Answerable Cases)

| Method | S@1 | S@3 | S@5 | S@10 | MRR@5 | nDCG@5 |
|---|---:|---:|---:|---:|---:|---:|
| `bm25_raw (legacy)` | 30.0% | 30.0% | 30.0% | 30.0% | 0.3000 | 0.3000 |
| `bm25_overfitted_39rules (legacy)` | 20.0% | 30.0% | 30.0% | 30.0% | 0.2500 | 0.2631 |
| `semantic_only (local_subword_tfidf)` | 30.0% | 70.0% | 70.0% | 80.0% | 0.4500 | 0.5131 |
| `bm25_only (clean evidence blocks)` | 50.0% | 70.0% | 80.0% | 90.0% | 0.6250 | 0.6693 |
| `hybrid_rrf (without reranking)` | 50.0% | 70.0% | 80.0% | 90.0% | 0.6250 | 0.6693 |
| **`hybrid_deterministic_rerank`** | **60.0%** | **80.0%** | **90.0%** | **90.0%** | **0.7033** | **0.7518** |

- **Table Channel (`6` gold-table cases: `B3-03, B3-05, B3-06, B3-07, B3-08, B3-09`):** `Hit@1 = 100.0%` (`6/6`), `Hit@3 = 100.0%`, `MRR = 1.0000`.
- **Legacy vs Clean Hybrid Generalization:** On unseen multi-paper questions across `A01–A11`, legacy `39-rule` overfitted BM25 drops to `S@1 = 20.0%` (`MRR@5 = 0.2500`), whereas `Clean Hybrid + Deterministic Rerank` reaches **`S@1 = 60.0%`, `S@5 = 90.0%`, `MRR@5 = 0.7033`, `nDCG@5 = 0.7518`**.

## 2. End-to-End Answer Results (`Blind Test v3.1`: Offline Extractive vs Cloud LLM + Judge)

| Metric | Offline Extractive (`live_answer_benchmark_blind_v3.json`) | Cloud LLM + Judge (`live_answer_benchmark_blind_v3_cloud.json`) |
|---|---:|---:|
| Generation backend | `extractive_evidence_synthesis` | `Gemini cloud (gemini-3.1-flash-lite fallback)` |
| Key-fact token coverage (`33` facts) | `66.67%` (`22/33`) | **`75.76%`** (`25/33`) |
| Strict key-fact coverage (case mean) | `60.00%` | **`76.67%`** |
| Complete answer rate (`all facts matched`) | `70.00%` (`7/10`) | **`80.00%`** (`8/10`) |
| `Row × Column` table assertion accuracy (`6` table cases) | `83.33%` (`5/6`) | `83.33%` (`5/6`) |
| Mean citation precision (answerable) | `70.00%` | **`80.00%`** |
| Mean citation recall (answerable) | `70.00%` | **`80.00%`** |
| Abstention accuracy (`2` unseen controls) | `100.00%` (`2/2`) | **`100.00%`** (`2/2`) |
| LLM-as-a-judge faithfulness (`is_faithful = true`) | — | **`100.00%`** (`10/10` answerable, `0` hallucinations) |
| Mean latency per case (incl. rate-limit pacing) | `0.017 s` | `18.15 s` |

## 3. Per-Case Breakdown (Cloud LLM Run + Offline Comparison)

| Case | Source | Expected | Offline Facts | Cloud Facts | Cloud Row×Col | Cloud Cit P/R | Judge `is_faithful` | Outcome / Error Analysis |
|---|---|---|---|---|---|---|---|---|
| `B3-01` | `A01` | answer | `0/4` | `0/4` | — | `0 / 0` | `true` | Calibrated refusal ("недостаточно данных") — experimental etching paragraph on `A01 p.2` absent from selected chunk without dense query embeddings. Zero hallucination. |
| `B3-02` | `A09` | answer | `0/3` | **`3/3`** | — | `1.0 / 1.0` | `true` | Cloud LLM extracted `1040 × 84` mesh & Reynolds `585–780` where extractive regex missed prose. |
| `B3-03` | `A10` | answer | `4/4` | **`4/4`** | `1.0` | `1.0 / 1.0` | `true` | Exact `Table 2` CO burnout values (`98.07 ± 0.28%`, `97.72%`, `-0.36%`). |
| `B3-04` | `A11` | answer | `0/4` | `0/4` | — | `0 / 0` | `true` | Retrieval missed `A11 p.3` (`FLIR A320`, `QMS400`) under lexical-only `semantic_backend=disabled`; Cloud LLM refused rather than inventing equipment models. |
| `B3-05` | `A09` | answer | `1/1` | **`1/1`** | `1.0` | `1.0 / 1.0` | `true` | Exact `Tin = 468 K` from `A09 Table 1`. |
| `B3-06` | `A03` | answer | `4/4` | **`4/4`** | `1.0` | `1.0 / 1.0` | `true` | Exact `Ir/SiO2` (`87.0`, `3.72`) and `Ir/TiO2` (`36.9`, `1.60`) in `A03 Table 1`. |
| `B3-07` | `A11` | answer | `2/2` | **`2/2`** | `1.0` | `1.0 / 1.0` | `true` | Exact `0.5% Pt/Al2O3` pore radius `53.3 Å` and pore volume `0.247 cc/g`. |
| `B3-08` | `A02` | answer | `4/4` | **`4/4`** | `1.0` | `1.0 / 1.0` | `true` | Exact `Rh/Al2O3` (`243 / 244 °C`) and `Ru/Al2O3` (`303 / 266 °C`) in `A02 Table 3`. |
| `B3-09` | `A11` | answer | `3/3` | **`3/3`** | `0.0` (format) | `1.0 / 1.0` | `true` | Extracted all 3 exact `Ea` values (`56.626`, `36.673`, `33.688 kJ/mol`), but formatted loading vertically (`row = 1 g`) instead of horizontal columns (`1 g | 2.5 g | 5 g`), causing strict header assertion `0.0`. |
| `B3-10` | `A07` | answer | `4/4` | **`4/4`** | — | `1.0 / 1.0` | `true` | Exact XRD PdO peaks (`33.8°`, `54.7°`, `(101)`, `(112)`). |
| `B3-11` | `A09` | abstain | `0/0` | `0/0` | — | `0 / 0` | `—` | Correct `abstention_unsupported_entity` (`Rh/TiO2`, `20 bar`). |
| `B3-12` | `A11` | abstain | `0/0` | `0/0` | — | `0 / 0` | `—` | Correct `abstention_unsupported_entity` (`Fe2O3/SiO2`). |

## Diagnostic conclusions from the historical regression set

1. **No independent-generalization claim:** These measurements show system behavior on a historical mixed-overlap regression set. They do not establish generalization to independent evidence because source pages and table assertions overlap with earlier evaluation sets.
2. **Value of Cloud LLM over Extractive Synthesis:** Cloud LLM raised complete-answer rate from `70%` (`7/10`) to `80%` (`8/10`) by accurately extracting methodology prose (`B3-02`), while maintaining `0` unsupported claims (`10/10` faithful).
3. **Remaining Bottlenecks Identified Honestly:** (a) Lexical-only retrieval without query-time dense embeddings (`PerDay` limit) missed fine-grained instrumentation paragraphs (`B3-04` `FLIR A320` / `QMS400`), where calibrated abstention prevented hallucination; (b) LLM occasionally transposes 1-row tables (`B3-09`), whereas deterministic structured tables keep strict column alignment.
