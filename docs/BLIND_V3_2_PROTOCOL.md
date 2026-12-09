# Prospective Blind Test v3.2 protocol

## Purpose

Create a final evaluation set that can support a defensible claim about retrieval and answer generation on evidence not previously used for system development or prompt/reranker tuning.

Blind v3.1 is retained as a regression set only. It is not an independent holdout because 8/10 answerable cases reuse pages and 6/10 reuse tables from earlier evaluation datasets.

## Source-document policy

- Prefer at least 5 new peer-reviewed source documents (new corpus IDs A12+), with DOI or another persistent bibliographic identifier.
- Do not select documents used to design Dev v2/v3 cases, debug extraction, tune prompts, ranking, or manual special-case rules.
- Record every source DOI, full citation, publisher URL, source PDF SHA-256, page count and ingestion result.
- The RAG system may index the new documents because retrieval requires a searchable corpus. The held-out property applies to evaluation questions, gold evidence annotations and answers being withheld from development/tuning.

## Case design

Recommended initial target: 30 answerable cases plus 10 out-of-corpus or unsupported-entity abstention controls, distributed across the new articles. Include:
- prose/methodology questions;
- numerical operating conditions and units;
- structured table row/column questions;
- figure/curve interpretation only where numeric gold points can be manually annotated;
- unsupported claims that must trigger abstention.

Avoid building the entire set from one table or one paper. Each answerable case must include source ID, PDF page, evidence span and optional table/figure identifiers. Table cases must include row label and each expected column/value pair.

## Annotation and quality control

1. One annotator drafts the questions and gold answers while recording the source page and exact supporting evidence.
2. A second review pass verifies every numeric value, unit, formula, table header and row association against the rendered source page.
3. Mark ambiguity explicitly; exclude cases whose answer cannot be uniquely supported.
4. Maintain an annotation log. Never infer missing values from neighboring rows or secondary sources.

## Isolation checks

Compare the new set against every prior evaluation dataset and development artifact:
- normalized exact and near-duplicate question text;
- normalized key facts and numerical values;
- source-page IDs and source checksums;
- table IDs, row labels and exact column/value cells;
- figure IDs and manually annotated coordinates.

Any overlap must be removed or justified before freezing. A document-level independent holdout must not reuse source documents from prior development/evaluation sets.

## Freeze and execution

Before final evaluation, commit the dataset JSON and SHA-256, source manifest/checksums, annotation log, evaluation code/configuration, application commit SHA, model identifiers, cloud generation/judge settings and planned metrics/acceptance criteria.

Run retrieval and answer benchmarks once on the frozen set. Do not tune after inspecting blind outcomes. If a change is required, preserve the run as historical and create a new prospective blind version.

## Reporting

Report Success@k, MRR, nDCG, answer completeness/key-fact coverage, numeric and unit correctness, citation precision/recall/support, row-by-column accuracy, abstention precision/recall, latency and failure modes. Do not reduce overall performance to a single judge-faithfulness percentage.

## Current status

**Status as of 2026-12-09: frozen prospective holdout; benchmark execution pending.**

- The repository contains the five prospective source PDFs A12–A16: 58 pages in total. The CI corpus audit #509 confirmed all 16 PDFs / 223 pages in A01–A16, with no missing files or PDF.js text-extraction errors.
- Frozen dataset: `evaluation_dataset_blind_v3_2.json`, containing 30 answerable cases (B32-01–B32-30) and 10 abstention controls (B32-31–B32-40).
- Each answerable case has a PDF page locator and a supporting evidence span. Three table-focused cases include row/column/value assertions.
- SHA-256 and Git blob fingerprints for A12–A16 are recorded in `reports/blind_v3_2_source_manifest.csv`.
- The five abstention controls B32-31–B32-35 test unsupported conditions inside known papers; B32-36–B32-40 test source IDs absent from the corpus.
- The prospective isolation audit passed in GitHub Actions after the B32-24 page correction: 0 prior source-ID overlaps, 0 exact/near-duplicate questions, 0 exact key-fact overlaps, 0 gold-page/table/cell overlaps and 0 schema/page-range validation errors. The audit compared against Dev v2, Dev v3 and historical Blind v3.1.
- The benchmark runners and a one-time GitHub Actions gate are prepared, but the gate is deliberately not triggered while the dataset is still a draft.

**Freeze completed with a disclosed limitation:** an AI-assisted visual second pass checked all cited gold pages, including the three table assertions; B32-24 was corrected from A15 PDF p.12 to p.13. The ten abstention controls were reviewed against their stated unsupported conditions/source coverage. Dataset SHA-256 and frozen configuration are recorded in `docs/BLIND_V3_2_CONFIG.md`. The audit found no exact/near-duplicate questions, key-fact overlaps or page/table/row/cell overlaps. This is not an independent human annotator sign-off; supervisor review remains advisable. No retrieval or end-to-end v3.2 benchmark result exists yet. Independent generalization is therefore **not measured**.
