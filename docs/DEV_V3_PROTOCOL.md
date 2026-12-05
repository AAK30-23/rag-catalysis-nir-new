# Dev v3 construction protocol

## Purpose

Create an independently audited development set that broadens both the scientific corpus and the question distribution. Dev v3 is the only dataset used for iterative retrieval/generation tuning in this research cycle.

## Split isolation

- `evaluation_dataset_v2.json` is immutable for this cycle. In particular, do not run, inspect case-level outputs from, or tune against its `blind_test` split.
- Dev v3 must use new question formulations and add new source documents. Rewording the old T01-T15 cases is not sufficient.
- Do not create Blind Test v3 from the same questions used during Dev v3 tuning. Freeze its questions and gold labels separately before final evaluation.
- Every case must have a traceable source/page; table cases also require table IDs and row/column/value assertions where applicable.

## Required coverage

Target at least 24 answerable questions and 4 abstention controls, distributed across:
1. Direct factual retrieval from prose (composition, catalyst, reactor, operating conditions).
2. Numeric retrieval with units, ranges, uncertainty and inequality signs.
3. Table lookup with row/column associations, multi-level headers and missing-value markers.
4. Figure interpretation, separating caption-only questions from questions requiring plotted numeric values.
5. Cross-document comparison with incompatible metrics/conditions explicitly identified.
6. Paraphrase and terminology variation without adding unsupported assumptions.
7. Questions whose answer is absent from the corpus, to test calibrated abstention.

At least 3 newly added scientific PDFs are required. Prefer primary research papers with complementary experimental/numerical scope and accessible full text. Record DOI, publisher URL, license/access status, bibliographic metadata and corpus role in `sources_manifest.csv`.

## Candidate additional papers for the expanded corpus

These are candidates, not yet admitted into the corpus. Check full PDF integrity, publication metadata and overlap with the existing A01-A08 before assigning permanent source IDs.

1. Arumugam, Doll & Mantzaras (2025), *Catalytic and gas-phase combustion of SOFC off-gases over platinum surfaces: an experimental and numerical investigation at pressures up to 8 bar*, Combustion and Flame 276, 114167. DOI: https://doi.org/10.1016/j.combustflame.2025.114167. Open-access author manuscript: https://www.dora.lib4ri.ch/psi/islandora/object/psi%3A69646/datastream/PDF/Arumugam-2025-Catalytic_and_gas-phase_combustion_of-%28published_version%29.pdf. High-priority addition: experimental Pt-coated channel-flow reactor, H2/CO/H2O/CO2 mixtures, pressure and temperature effects, Raman/PLIF evidence.
2. Yanyi et al. (2024), *Numerical investigation on the exhaust gas combustion of an SOFC in a catalytic multichannel burner*, Frontiers in Energy Research 12, 1322956. DOI: https://doi.org/10.3389/fenrg.2024.1322956. Open PDF: https://www.frontiersin.org/journals/energy-research/articles/10.3389/fenrg.2024.1322956/pdf. Useful for multichannel geometry, spatial/thermal effects and numerical H2/CO burnout.
3. Mondal et al. (2025), *Impact of Catalyst Quantity on Premixed Ultralean Hydrogen/Air Combustion in a Packed Bed Reactor*, Energy & Fuels 39, 9121–9133. DOI: https://doi.org/10.1021/acs.energyfuels.5c00576. Open-access CC-BY PDF: https://pubs.acs.org/doi/pdf/10.1021/acs.energyfuels.5c00576. Useful complementary primary experimental study for catalyst loading, ultralean H2/air mixtures and packed-bed operation.
4. Optional adjacent-scope paper: *Selective Catalytic Combustion of Hydrogen under Aerobic Conditions on Na2WO4/SiO2* (2024), Angewandte Chemie International Edition 63, e202412932. DOI: https://doi.org/10.1002/anie.202412932. Useful for selectivity and mixed H2/hydrocarbon feeds; keep explicitly tagged as adjacent chemistry, not a direct SOFC off-gas analogue.

## Gold-label audit

For each case, two independent passes are required:
1. Extract candidate gold references and values from the paper.
2. Verify the exact PDF page number, table/figure identifier, row, column, value, comparator and unit against the rendered original PDF.

Do not infer gold values from the RAG output, extracted Markdown alone, captions when the question asks for graph coordinates, or another benchmark's labels.

## Evaluation

Run the same Dev v3 cases and candidate budget for:
- clean BM25;
- Gemini Embedding 2 semantic-only;
- BM25 + Gemini Embedding 2 RRF;
- hybrid without reranking;
- hybrid with deterministic reranking.

Record embedding model, cache coverage, vector dimension, API errors, latency and estimated request volume. A missing/partial embedding cache must fail the dense experiment explicitly; it must not silently become a local trigram run.

Report retrieval separately for prose, tables and figures. Report answer quality separately from retrieval, including numeric exactness, unit preservation, citations, table assertions, unsupported claims and abstention. Checklist metrics are diagnostics, not a semantic proof of correctness.

## Current status

The benchmark runners accept an explicit dataset filename. The new dataset file and its gold labels are intentionally not populated until the additional original PDFs are present and independently audited. Never copy the old Dev cases and relabel them as Dev v3.
