# Blind Test v3.1 Dataset Audit

- **Dataset file:** `evaluation_dataset_blind_v3.json`
- **Dataset version:** `blind-v3.1`
- **Total cases:** `12` (`10` answerable `B3-01..B3-10`, `2` out-of-corpus abstention controls `B3-11..B3-12`)
- **Corpus coverage:** 7 articles spanning `A01, A02, A03, A07, A09, A10, A11` (all `split: "blind_test"`)
- **Zero-overlap guarantee:** Verified deterministically by unit test in `tests/evaluator.test.ts` (`"Blind Test v3.1 has 12 cases and zero overlap with Dev v2 or Dev v3"`): **0 overlapping questions** and **0 overlapping `key_facts` strings** with either `evaluation_dataset_v2.json` (18 cases) or `evaluation_dataset_v3.json` (28 cases).

## Upgrade from Draft `blind-v3.0` to Non-Overlapping `blind-v3.1`

During pre-freeze auditing, 6 draft cases in `blind-v3.0` were identified as overlapping with Dev v2/v3 questions, tables, or `key_facts` (including `CO2 29.39%` from `A10 Table 1` overlapping `D3-09`). All overlapping draft items were replaced prior to executing the frozen benchmark so that **every single case in `blind-v3.1` tests previously unseen facts, table rows, or abstention targets**:

| Case ID | Source & Page | Table Target | Verified Ground-Truth Facts / Focus |
|---|---|---|---|
| `B3-01` | `A01`, PDF p. 2 | — | SiC monolith wet etching acid mixture: `HNO3`, `HF`, molar ratio `2/3`, `48 h` |
| `B3-02` | `A09`, PDF p. 4 | — | CFD staggered mesh `1040 × 84` and laminar inlet Reynolds range `585–780` |
| `B3-03` | `A10`, PDF p. 5 | `Table 2` | `CO burnout rate (%)`: Exp `98.07 ± 0.28`, Sim `97.72`, rel. error `-0.36%` |
| `B3-04` | `A11`, PDF p. 3 | — | IR thermal camera `FLIR A320` (`320 × 240`, `250 mm`) and mass spectrometer `QMS400` |
| `B3-05` | `A09`, PDF p. 4 | `Table 1` | Inlet temperature `Tin = 468 K` for Case `A1` (`A1, A3, A5, A8` group row) |
| `B3-06` | `A03`, PDF p. 3 | `Table 1` | Support-effect Ir catalysts: `Ir/SiO2` (`BET 87.0 m²/g`, `TEM 3.72 nm`), `Ir/TiO2` (`36.9 m²/g`, `1.60 nm`) |
| `B3-07` | `A11`, PDF p. 4 | `Table 1` | `0.5% Pt/Al2O3`: average pore radius `53.3 Å`, total pore volume `0.247 cc/g` |
| `B3-08` | `A02`, PDF p. 9 | `Table 3` | Light-off `T50` (`H2 / NH3`): `Rh/Al2O3` (`243 / 244 °C`), `Ru/Al2O3` (`303 / 266 °C`) |
| `B3-09` | `A11`, PDF p. 11 | `Table 4` | Activation energy `Ea` for `1% Pt/Al2O3`: `56.626`, `36.673`, `33.688 kJ/mol` (`1, 2.5, 5 g`) |
| `B3-10` | `A07`, PDF p. 3 | — | Spent `Pd/Al2O3` XRD PdO peaks at `2θ = 33.8°` and `54.7°`, planes `(101)` and `(112)` (JCPDF 85-0713) |
| `B3-11` | `A09` control | — | **Abstain:** `Rh/TiO2` at `20 bar` absent from `A09` |
| `B3-12` | `A11` control | — | **Abstain:** `Fe2O3/SiO2` at `5 g` absent from `A11` |

## Row × Column Table Assertions

Six answerable cases (`B3-03, B3-05, B3-06, B3-07, B3-08, B3-09`) include structured `table_assertions` verified against `gold_tables` and the original PDFs, enabling strict row-by-column cell verification instead of bag-of-numbers matching.

## Freeze Policy

`Blind Test v3.1` was frozen prior to single-shot execution. Neither retrieval scoring, reranker weights, prompts, nor dataset labels were modified during or after running `Blind Test v3.1`.
