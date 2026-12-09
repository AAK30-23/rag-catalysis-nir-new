# Inputs required to complete the independent Blind v3.2 evaluation

The system code and evaluation protocol are prepared. The original PDFs for A12–A16 are now present in `corpus/data/pdf/`. GitHub Actions run #509 verified 16 PDFs / 223 pages with no missing files or PDF.js text-extraction errors. The remaining work is source-level verification, independent gold annotation, overlap/isolation audit, dataset freeze, and one-time v3.2 benchmark execution. A12–A16 are candidate holdout sources because A01–A11 were used in earlier work, but each new source still needs a development-history check.

## Candidate papers to provide

| Proposed corpus ID | Paper | DOI | Preferred PDF source |
|---|---|---|---|
| A12 | Arumugam & Mantzaras, *Heterogeneous and Combined Heterogeneous/Homogeneous Combustion Modeling of SOFC Off-Gases* (J. Phys. Chem. A, 2023) | 10.1021/acs.jpca.2c07049 | [PubMed Central full text](https://pmc.ncbi.nlm.nih.gov/articles/PMC9841986/) |
| A13 | *Evaluation of monolith catalyst in catalytic combustion of anode off-gas for solid oxide fuel cell system* (Catalysis Today, 2023) | 10.1016/j.cattod.2023.02.009 | [Publisher article](https://www.sciencedirect.com/science/article/pii/S0920586123000354) |
| A14 | Kozhukhova et al., *Development of Pt–Co/Al2O3 bimetallic catalyst and its evaluation in catalytic hydrogen combustion reaction* (Int. J. Hydrogen Energy, 2024) | 10.1016/j.ijhydene.2023.09.119 | [North-West University repository](https://repository.nwu.ac.za/items/c9299f85-804e-4791-b65b-9e8a413b6a73) |
| A15 | Musavuli et al., *Passive autocatalytic recombination of hydrogen on a Pt/Al2O3-coated metal foam: Experimental evaluation and CFD modelling* (Int. J. Hydrogen Energy, 2024) | 10.1016/j.ijhydene.2024.11.116 | [North-West University repository PDF](https://repository.nwu.ac.za/server/api/core/bitstreams/2759a5ba-c8bd-4746-b97b-f38c85b9844d/content) |
| A16 | *Oxidation of Hydrogen Off-gas from a Fuel Cell Using a Microstructured Reactor with Hydrophobic Pt-Al2O3 Catalyst Coating* (Energy Procedia, 2014) | 10.1016/j.egypro.2014.12.322 | [Publisher open-access article](https://www.sciencedirect.com/science/article/pii/S1876610214033517) |

The papers are not identical in scope. A12–A13 directly address SOFC anode/off-gas; A14–A15 address catalytic hydrogen combustion or recombination; A16 concerns PEFC off-gas and is a related fuel-cell application. Their benchmark results must be grouped and interpreted separately by topic.

## Remaining annotation and verification work

- Verify each source's bibliographic metadata, DOI, PDF checksum, page count and text extraction report.
- Review candidate evidence pages visually, especially tables, formulas and figures; PDF.js extraction alone is not a visual accuracy audit.
- Create 30 answerable questions and 10 unsupported/out-of-corpus controls distributed across A12–A16 and their topic groups.
- For each answerable case, record exact PDF page, evidence span, table/figure ID, row label, column header, value and unit.
- Conduct a second verification pass against the rendered original pages and retain an annotation log. Ambiguous cases must be excluded rather than guessed.
- Run exact and structural overlap checks against v2, v3, v3.1 and development artifacts.
- Freeze dataset SHA-256, source checksums, application commit, model/backend settings and metrics before running the benchmark once.

## Execution sequence

1. Validate metadata and source checksums; confirm PDF readability.
2. Index the documents with the frozen ingestion and EvidenceBlocks pipeline.
3. Create 30 answerable questions and 10 abstention controls across source documents and evidence types.
4. Manually verify each gold page, answer span, table row/column/value and selected graph point against the original PDF.
5. Run structural and near-duplicate isolation checks against v2/v3/v3.1.
6. Freeze the source manifest, dataset hash, application commit, model/backend settings and evaluation scripts.
7. Run the independent retrieval and answer benchmark once; then update the NIR with the results.

Until the source PDFs and manual gold annotations are available, Blind v3.2 must remain **not executed** and the project must not claim independent generalization.
