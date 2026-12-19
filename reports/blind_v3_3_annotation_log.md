# Blind v3.3 annotation log

## Dataset status

- Version: `blind-v3.3`
- Cases: 40 total (30 answerable; 10 abstention controls).
- Candidate source IDs: A12–A16.
- Dev v3.1 uses A09–A11; no source overlap.
- Blind v3.2 also uses A12–A16, but every v3.3 gold page is disjoint from all v3.2 gold and contextual pages.
- Candidate pages were rendered from the original PDFs at 150 dpi; the corresponding PDF text layer was exported separately.
- Four structured tables were independently curated and visually verified: A12 Table 1 (PDF p.4), A12 Table 2 and Table 3 (PDF p.10), A13 Table 1 (PDF p.3). The v3.3 gold-table cases use A12 Table 1 and A13 Table 1; the other two tables extend corpus coverage.
- Full candidate page pool and manifest are available in CI artifact `blind-v3.3-candidate-page-images`.

## Visual review of gold evidence pages

The following original PDF pages were checked at full resolution before annotation:
- A12: PDF p.4, p.9, p.10.
- A13: PDF p.3, p.4, p.5, p.6.
- A14: PDF p.5, p.9, p.10, p.12.
- A15: PDF p.9, p.10, p.11.
- A16: PDF p.4.

Answerable cases preserve exact units and source-page evidence spans. The two gold-table cases include explicit row/column cell assertions. Abstention controls have no gold page, table, key fact, or gold answer by design; each control reason documents why the requested quantity is not reported or the condition was not tested.

## Isolation policy

The v3.3 dataset is compared against evaluation_dataset_v2.json, evaluation_dataset_v3.json, evaluation_dataset_blind_v3.json and evaluation_dataset_blind_v3_2.json. Shared source IDs A12–A16 with Blind v3.2 are expected; exact/near questions, key facts, gold pages, tables, rows and exact cells must not overlap. The near-duplicate question Jaccard threshold is 0.78.

## Benchmark policy

Do not tune retrieval, reranking, extraction or answer generation against Blind v3.3 after the first measured run. Any post-run remediation must be evaluated on Dev v3.1 or a newly frozen blind version. The first run is a baseline only; record the exact model/backend and embedding coverage.
