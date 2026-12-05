# Manual UI verification checklist

The repository's React application has five primary tabs. This checklist is for a real browser session against the updated branch/deployment; CI's frontend build does not replace visual interaction testing.

## Before testing

- Start the updated main branch with the normal project start command.
- Confirm the server startup log reports successful A09-A11 PDF ingestion or an idempotent skip.
- Confirm the API reports 11 corpus sources and the new documents have page counts 11, 11 and 13.
- Keep browser DevTools Console and Network open.

## 1. Q&A — Вопрос–Ответ

- Ask a direct A09 question about pressure levels and check that the answer cites A09, PDF p.4.
- Ask an A10 question comparing experimental and simulated H2 burnout; check Table 2 citation and units.
- Ask an A11 question about GHSV/residence time; check the 3 LPM row and units.
- Ask a Figure 11/12 question; the answer must state that graph values are approximate and not independently verified.
- Click every citation and verify the evidence drawer opens the correct PDF page/table.
- Check that an absent-corpus question is answered with a clear abstention rather than invented values.
- Check both extractive fallback and cloud generation only when the latter is explicitly enabled.

## 2. Лаборатория поиска

- Search for 1.0% Pt/Al2O3 3 LPM GHSV residence time.
- Search for SOFC multichannel burner 17 channels H2 burnout.
- Search for Figure 11 hydrogen conversion 5 LPM.
- Confirm results include A09-A11 when relevant and distinguish table/figure evidence from prose.
- Confirm the backend label says local_subword_tfidf when Gemini embeddings are not indexed; it must not be described as Gemini.

## 3. Корпус и таблицы

- Confirm source selector lists A01-A11 and A04 is present.
- Filter A09, A10 and A11 separately.
- Check A09 Table 1, A10 Tables 1–2 and A11 Tables 1–4.
- All seven A09-A11 structured tables must show VALIDATED; their cells, row/column associations, units and missing-value markers have been visually checked against the original PDFs.
- Switch to figures; A11 Figures 11–12 must show APPROX / PROVISIONAL and retain the PDF-page citation.
- Check the visible graph data includes axis labels, units and the flow-rate series.

## 4. Инспекция PDF

- Open A09 p.4, A10 p.5 and A11 p.11.
- Verify the viewer page number matches the PDF page number, not the printed journal page.
- Check previous/next page navigation and source switching.
- Open a citation from the Q&A drawer and ensure the same page is displayed.

## 5. Benchmark

- Confirm Dev v3 contains 24 answerable cases and a separate diagnostic-control split of 4 cases.
- Blind Test v2 must remain a separate frozen evaluation and must not be used for Dev v3 tuning.
- Run Dev v3 and check that the report identifies the dataset/split and semantic backend.
- Run diagnostic controls separately; inspect whether the pipeline abstains rather than inventing answers.
- Compare UI metrics with the CI artifacts from the same main commit; the local answer baseline uses deterministic extractive generation and does not certify cloud-answer quality.

## 6. Upload and responsive behavior

- Upload a small test PDF only if a disposable test file is available; confirm progress, result summary and corpus refresh.
- Confirm upload errors are visible and do not crash the page.
- Repeat at desktop width and a narrower tablet/mobile width; check horizontal overflow, clipped controls, unreadable tables and drawer close behavior.
- Confirm no uncaught errors or failed API requests remain in DevTools.

Record the browser, viewport, commit SHA and any failed checklist item in the research log. Do not mark the UI review complete until all five tabs and the upload flow have been exercised.
