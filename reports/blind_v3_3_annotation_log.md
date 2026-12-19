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
## Freeze decision and structural isolation result

Blind v3.3 was frozen for its first measurement on 2026-12-19 after CI run #660 passed the structural/text isolation audit:
https://github.com/AAK30-23/rag-catalysis-nir-new/actions/runs/50490310675

- 40 cases: 30 answerable and 10 abstention controls.
- 38-page candidate pool across A12–A16; all gold pages are within the pool.
- The 20 gold/context pages used by Blind v3.2 are excluded.
- Exact question overlaps: 0; near-duplicate questions at Jaccard ≥ 0.78: 0; within-candidate near duplicates: 0.
- Exact key-fact overlaps: 0; gold-page overlaps: 0; gold-table, row-assertion and exact-cell overlaps: 0.
- Shared source IDs A12–A16 are intentional; independence is enforced at page, question, fact and table-cell level.

The permanent audit outputs are reports/blind_v3_3_isolation_audit.json and reports/blind_v3_3_isolation_audit.md. This is a structural/text audit plus the separate visual page review above; it cannot prove the absence of every possible semantic relationship.
