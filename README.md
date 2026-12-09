# Catalysis RAG Workbench

Исследовательская RAG-система и интерактивное веб-приложение для поиска и проверяемых ответов по научным публикациям о каталитическом сжигании водорода, отходящих газов ТОТЭ (SOFC off-gas) и ЛОС (VOC). Проект включает веб-интерфейс (React 19 + TypeScript), сервер (Node.js + Express), гибридный retrieval (`BM25 + Gemini Embedding 2 + RRF + Reranking`), многоуровневую верификацию, Gemini OCR / оцифровку графиков и воспроизводимые наборы для оценки (`Audited v2`, `Dev v3`, `Blind Test v3.1`).

> **Статус:** инженерный прототип и основной набор CI-проверок реализованы; CI проверяет 30/30 unit/integration тестов, type-check, production build, PDF corpus audit, API smoke test и Dev v3 experiments. Облачные замеры Gemini и отдельные OCR/graph trials сохранены в `reports/`. **Полная научная готовность не подтверждена:** Blind v3.1 ретроспективно признан набором с пересечениями по страницам и таблицам (см. `reports/evaluation_isolation_audit.md`), независимый holdout и полноценный академический текст НИР ещё не завершены.

## Текущий стек и модули

- **Frontend:** React 19, TypeScript, Vite (`src/`), 5 экранов: Вопросы (Q&A), Search Lab, Корпус и графики, Инспектор доказательств, Бенчмарк (`Audited v2` / `Dev v3`).
- **Backend:** Node.js, Express, TypeScript (`server.ts`, `server/`).
- **PDF, OCR и графики:** PDF.js text layer с флагом `needs_ocr` (< 120 символов); Gemini multimodal OCR (`reports/gemini_ocr_scan_audit.json`); визуальная оцифровка графиков через рендер страниц в 160 DPI PNG с разделением подграфиков (`reports/chart_digitization_audit.json`, эндпоинт `POST /api/corpus/document/:sourceId/extract-charts`).
- **Лексический канал:** BM25 по единым `EvidenceBlocks` (текстовые чанки, структурированные таблицы, подписи к рисункам и оцифрованные графики) с научной нормализацией химических формул (`H₂O → H2O`, `Co₃O₄ → Co3O4`) и двуязычным RU↔EN словарём.
- **Плотный семантический канал и fallback:** `Gemini Embedding 2` (768-мерный кэш `data_processed/embeddings_v2.json`, **968/968** блоков). При отсутствии ключа или исчерпании суточного лимита в основном поиске работает BM25-only (слабый `character-trigram TF-IDF` не подмешивается автоматически из-за подтверждённой деградации MRR@5 при смешивании 1:1).
- **Reranking и гейтинг:** `deterministic` multi-signal (штраф за отсутствующие составные катализаторы и библиографию), `pairwise_cross_encoder`, опциональный Gemini `llm_listwise`.
- **Верификация и автокоррекция (`server/verifier.ts`):** проверка цитат в контексте, чисел, неравенств (`<, >, ≤, ≥`), единиц, выравнивания `строка × столбец`, плюс опциональный Gemini `LLM-as-a-judge` и bounded 1-step self-correction.
- **Защита загрузки PDF (`server/evidenceStore.ts`):** SHA-256 дубликаты (`409 PDF_DUPLICATE`), проверка `%PDF-` (`400 PDF_INVALID`), зашифрованные/битые PDF (`422`), лимит 25 МБ (`413`), атомарная запись манифеста и `validateTableAgainstPageText`.

## Требования и запуск

Требуется Node.js 20+ и npm (для `render-dev-v3-audit-pages.sh` в Linux — `poppler-utils` и `python3-pil`). Ключ `GEMINI_API_KEY` задаётся в `.env` (или в переменных среды Render / GitHub Actions Secrets).

```bash
npm install
cp .env.example .env   # добавьте GEMINI_API_KEY при необходимости
npm run lint           # tsc --noEmit
npm test               # 30 unit/integration тестов (tests/evaluator.test.ts + tests/rag.test.ts)
npm run build          # Vite production build
npm run corpus:check   # аудит 11 PDF (A01–A11, 165 страниц)
npm run smoke:test     # end-to-end API & upload/restart/delete smoke test
npm run dev            # запуск сервера разработки на порту 3000
```

## Корпус и тестовые наборы

- **Корпус (`A01–A11`, 11 PDF, 165 страниц):** `A01, A04, A11` (H₂/воздух), `A02, A03, A09, A10` (SOFC off-gas), `A05–A08` (совместное сжигание ЛОС). `13` эталонных таблиц (`409` ячеек) прошли визуальную сверку (`reports/table_validation_log.md`).
- **`evaluation_dataset_v2.json` (18 кейсов, заморожен):** `8 dev`, `7 blind_test` (исторический прогон: `17.86%` key facts), `3 diagnostic_controls`.
- **`evaluation_dataset_v3.json` (`dev-v3.0-draft`, 28 кейсов):** `24 dev` (`A09–A11`) + `4 diagnostic_controls` (`D3-25..D3-28`), `0 blind_test`.
- **`evaluation_dataset_blind_v3.json` (`blind-v3.1`, 12 кейсов, заморожен):** `10` ответных кейсов по `A01, A02, A03, A07, A09, A10, A11` (`6` с проверкой `Row × Column`) + `2` отказа (`B3-11, B3-12`). Ретроспективный аудит выявил повторное использование gold pages в 8/10 ответных кейсов и gold tables в 6/10; v3.1 — исторический regression-набор, а не независимый holdout (`reports/evaluation_isolation_audit.md`).

## Основные измеренные результаты

- **Настоящий `Gemini Embedding 2` на Dev v3 (`24 dev`, `reports/live_retrieval_benchmark_dev_v3_gemini_dense.json`):**
  - `semantic_only (gemini-embedding-2)`: **S@1=`70.83%`, MRR@5=`0.8021`, nDCG@5=`0.8281`** (против TF-IDF S@1=`37.5%`, MRR@5=`0.5764`).
  - `hybrid_deterministic_rerank`: **S@1=`70.83%`, S@3=`95.83%`, S@10=`100.0%`, MRR@5=`0.8333`, nDCG@5=`0.8669`**, `Table Hit@1 = 90.91%`.
- **Сравнение систем на Dev v3 (`reports/experiments_dev_v3_summary.md`, 28 кейсов оффлайн):**
  - `Legacy 39-rule`=`2.4%` фактов, `Simple LangChain RAG`=`20.5%`, `Simple BM25 RAG`=`49.4%`, `Clean Hybrid (без таблиц)`=`68.7%`, **`Clean Hybrid v2 (полный)`=`73.5%` key-fact токенов, `84.2%` числовых токенов, `90.0%` `Row × Column`, `79.2%` citation P/R, `100%` отказ (`4/4`)**.
- **Облачные ответы + Semantic Judge на Dev v3 (`reports/live_answer_benchmark_dev_v3_cloud.json`):**
  - **`89.47%` (`85/95`) числовых токенов**, **`95.8%` (`23/24`) достоверность по `LLM-as-a-judge`**, `100%` (`4/4`) отказ, `90.9%` gold-таблиц.
- **Gemini OCR и оцифровка графиков:**
  - `A10_p03_scan_fixture.pdf` (растровый скан, 0 символов PDF.js): **Gemini OCR прошёл (`1474` знака, токены `548`, `0.25`, `H2` — 3/3)** (`reports/gemini_ocr_scan_audit.json`).
  - Оцифровка графиков (`A11` 15 графиков, `A10` 8 графиков): на 5 золотых точках `Fig. 11(b)` / `12(b)` — **5/5 (100%) в пределах ±2 п.п., MAE = 0.8 п.п.** (`reports/chart_digitization_audit.json`).
- **Исторический regression-набор `Blind Test v3.1` (`reports/blind_v3_1_results_audit.md`, 12 кейсов с пересечениями):**
  - **Retrieval:** `Hybrid + Rerank` **S@1=`60.0%`, S@3=`80.0%`, S@5=`90.0%`, MRR@5=`0.7033`, Table Hit@1=`100%`**.
  - **Offline Extractive:** `66.67%` фактов, **`70.0%` (`7/10`)** полных ответов, **`83.33%` (`5/6`)** `Row × Column`, **`100%` (`2/2`)** отказ.
  - **Cloud LLM + Semantic Judge:** **`75.76%`** key-fact токенов, **`80.0%` (`8/10`)** полных ответов, **`83.33%` (`5/6`)** `Row × Column`, **`80.0% / 80.0%`** citation P/R, **`100%` (`2/2`)** отказ, **`100%` (`10/10`) `is_faithful = true` (0 галлюцинаций)**.

Полный академический черновик НИР: [docs/ACADEMIC_NIR_DRAFT.md](docs/ACADEMIC_NIR_DRAFT.md). Входные PDF, необходимые для независимого Blind v3.2: [список документов A12–A16](docs/BLIND_V3_2_INPUTS_REQUIRED.md). Научная рамка и предварительный обзор литературы: [docs/LITERATURE_REVIEW_AND_RESEARCH_FRAMEWORK.md](docs/LITERATURE_REVIEW_AND_RESEARCH_FRAMEWORK.md). Кандидаты новых независимых источников A12+: [docs/PROSPECTIVE_SOURCE_CANDIDATES_A12_A16.md](docs/PROSPECTIVE_SOURCE_CANDIDATES_A12_A16.md). Статистическая неопределённость Dev v3: [bootstrap report](reports/dev_v3_bootstrap_uncertainty.md). Подробности: [Аудит пересечений](reports/evaluation_isolation_audit.md), [FINAL_RESEARCH_REPORT.md](FINAL_RESEARCH_REPORT.md), [RESEARCH_READINESS_CHECKLIST.md](RESEARCH_READINESS_CHECKLIST.md), [SUBMISSION_RUNBOOK.md](SUBMISSION_RUNBOOK.md), [docs/DEV_V3_PROTOCOL.md](docs/DEV_V3_PROTOCOL.md), [reports/blind_v3_1_results_audit.md](reports/blind_v3_1_results_audit.md).
