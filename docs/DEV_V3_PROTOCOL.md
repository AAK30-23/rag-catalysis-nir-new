# Dev v3 protocol

## Scope and split isolation

Dev v3 is a development dataset built around three additional scientific PDFs:
- A09: Arumugam et al. (2025), SOFC off-gas combustion over Pt-coated channel surfaces, DOI 10.1016/j.combustflame.2025.114167.
- A10: Yanyi et al. (2024), numerical SOFC exhaust-gas combustion in a catalytic multichannel burner, DOI 10.3389/fenrg.2024.1322956.
- A11: Mondal et al. (2025), ultralean H2/air combustion in a packed-bed reactor, DOI 10.1021/acs.energyfuels.5c00576.

A09 and A10 are directly relevant to SOFC off-gas; A11 is deliberately tagged adjacent because it studies a 2 vol.% H2/air feed rather than SOFC off-gas.

The dataset contains 24 answerable Dev questions and 4 out-of-corpus abstention controls. It does not contain blind-test questions. The frozen `evaluation_dataset_v2.json` and its Blind Test v2 must not be used for tuning, error analysis, prompt changes or parameter selection.

## Gold-label status

The page references and candidate gold values are a draft requiring independent verification against the original PDFs. PDF.js text extraction is not equivalent to visual verification. No table is treated as fully validated until row, column, unit and cell associations have been independently checked and recorded.

Nine structured tables have now passed visual cell-level comparison against their original PDF pages: A02 Table 3 (40 data cells), A03 Table 1 (24), A09 Table 1 (54), A10 Tables 1-2 (47), and A11 Tables 1-4 (136), 301 data cells total. The checks cover row/column associations, units and missing-value markers. See `reports/table_validation_log.md`. Approximate graph-derived values and their limitations are documented in `reports/figure_validation_log.md`. Other tables in A01-A11 remain outside this validation scope. In particular, four legacy Audited v2 gold-table targets (A01 Table 3 p.9, A01 Table 4 p.11, A02 Table 1 p.3, A02 Table 2 p.4) still need visual source-page verification.

Figure-derived values in D3-19 and D3-20 are approximate visual readings, not exact tabulated measurements. First-pass series transcriptions are stored in `reports/figure11_A11_structured.json` and `reports/figure12_A11_structured.json`, indexed into figure evidence with `quality_status=provisional_digitized`, and must not be presented as exact. Live Gemini chart digitization (`reports/chart_digitization_audit.json`, 15 charts in `A11` + 8 in `A10`) achieved `5/5 (100%)` gold point recovery within the documented `±2` percentage-point tolerance (`MAE = 0.8` p.p.).

## Corpus ingestion

The source manifest is the authority for base corpus metadata. At server startup, `EvidenceStore.ingestBaseCorpusPdfs()` processes manifest PDFs that are not already represented by the legacy page corpus. The operation is idempotent using a SHA-256 file hash and stores extracted page text, optional Gemini OCR/table/figure output, and the source metadata in `data_processed/uploaded_docs/uploaded_manifest.json`.

PDF.js text-layer coverage must be established by the corpus audit report on the current `main` commit. Low text density is only a scan/OCR warning signal; it does not establish OCR correctness. A raster-only OCR fixture is generated from original A10 PDF p.3 by `scripts/render-dev-v3-audit-pages.sh`. Running `npm run ocr:gemini:audit` with `GEMINI_API_KEY` verified the actual Gemini multimodal OCR path on that image-only page (`reports/gemini_ocr_scan_audit.json`, `1474` chars, tokens `548`, `0.25`, `H2` found `3/3`). This validates a controlled raster scan fixture, not naturally degraded archival scans. Without the key, PDF.js only flags low-text pages; it does not perform OCR.

## Reproducible commands

```bash
npm install
npm run lint
npm test
npm run audit:corpus
npm run build
```

Gemini Embedding 2:
```bash
npm run embeddings:gemini:build
REQUIRE_GEMINI_EMBEDDINGS=1 npm run benchmark:retrieval:dev:v3
```

For a local Windows PowerShell run, use the following order. The PDF.js audit and retrieval/answer runners set RAG_DISABLE_MULTIMODAL_INGESTION=1 internally, so they do not unexpectedly invoke paid PDF parsing. Only the explicit embedding, cloud-answer and OCR commands use Gemini.

```powershell
$env:GEMINI_API_KEY = "YOUR_KEY"
npm run audit:corpus
npm run embeddings:gemini:build
$env:REQUIRE_GEMINI_EMBEDDINGS = "1"
npm run benchmark:retrieval:dev:v3
$env:RUN_CLOUD_ANSWER_BENCHMARK = "1"
$env:RUN_SEMANTIC_JUDGE = "1"
npm run benchmark:answers:dev:v3
```

The embedding build requires a local `.env` or environment variable with `GEMINI_API_KEY`. Never commit the key or the generated embedding cache. The manual GitHub Actions workflow Gemini Dev v3 Experiments runs the real Embedding 2 indexing, strict dense retrieval and cloud answer benchmark. It requires a repository Actions secret named GEMINI_API_KEY. Its optional OCR input is separately enabled because it also consumes API credits. The workflow first creates the PDF.js manifest without a key, then reuses it so multimodal PDF ingestion is not repeated during embedding indexing. The build fails if any evidence block lacks a valid 768-dimensional Gemini Embedding 2 vector. Local character-trigram fallback is not accepted as a dense embedding result.

Dev v3 and historical Blind v3.1 regression diagnostics:
```bash
npm run benchmark:retrieval:dev:v3
npm run benchmark:abstention:dev:v3
npm run benchmark:answers:dev:v3
npm run audit:evaluation:isolation
```

Reports are written under `reports/`. The answer benchmark records deterministic key-fact token coverage, numeric token coverage, citation support against selected evidence, verifier diagnostics and abstention success. Key-fact matching is a diagnostic rather than a semantic proof. If a Gemini key is configured, explicitly set `RUN_CLOUD_ANSWER_BENCHMARK=1` to permit cloud generation; set `RUN_SEMANTIC_JUDGE=1` when a separate LLM verifier call is desired. The retrieval benchmark itself does not evaluate answer factuality, table-cell exactness, citation support or calibrated abstention. Retrospective audit later found page/table overlap in historical `blind-v3.1` (8/10 answerable cases reuse gold pages; 6/10 reuse gold tables). It is now classified as a regression/diagnostic set, not an independent holdout. See `reports/evaluation_isolation_audit.md` and `docs/BLIND_V3_2_PROTOCOL.md`.

## CI

The standard GitHub Actions workflow checks TypeScript, unit tests (28/28), PDF.js ingestion across A01-A11, installs `poppler-utils` and `python3-pil`, renders original pages, verifies raster-only scan detection, runs local retrieval and answer baselines on `Dev v3`; historical Blind v3.1 is excluded from routine CI due to known evidence overlap, and builds the frontend. It does not call Gemini or spend API credits. The separate manually dispatched Gemini Dev v3 Experiments workflow uses the repository secret GEMINI_API_KEY for real embeddings and cloud answers; the OCR call is an explicit optional input.
