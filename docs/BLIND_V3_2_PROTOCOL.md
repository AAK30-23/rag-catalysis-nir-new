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

**Status as of 2026-12-09: source PDFs available; independent benchmark not yet executed.** The repository now contains A12–A16 PDFs. GitHub Actions run #509 (`5c8b911`) completed successfully; its corpus audit used PDF.js text-layer extraction across the expanded corpus, and the corpus check reported 16 PDFs / 223 pages with no missing files or parse errors. This confirms file presence and text extraction only; it does not validate every table/figure visually or provide gold annotations. No frozen `blind-v3.2` dataset, source-page evidence annotations, second-pass annotation log, or v3.2 benchmark report exists yet. Blind v3.1 remains a regression set and must not be substituted. Therefore independent generalization is still **not measured**.
