# Catalysis RAG Workbench

Исследовательская RAG-система и интерактивное веб-приложение для поиска и проверяемых ответов по научным публикациям о каталитическом сжигании водорода, отходящих газов ТОТЭ (SOFC off-gas) и ЛОС (VOC). Проект включает веб-интерфейс (React 19 + TypeScript), сервер (Node.js + Express), гибридный retrieval, многоуровневую верификацию и воспроизводимые наборы для оценки.

> **Статус:** завершённый локально-воспроизводимый этап разработки на корпусе `A01–A11` и наборе `Dev v3`. Автономные локальные проверки и контролируемые абляции полностью пройдены; облачные прогоны (`Gemini Embedding 2`, облачная LLM-генерация и Gemini OCR на сканах) отделены от оффлайн-метрик и запускаются только при наличии `GEMINI_API_KEY` (например, через workflow `Gemini Dev v3 Experiments`).

## Текущий стек и модули

- **Frontend:** React 19, TypeScript, Vite (`src/`), 5 экранов: Вопросы (Q&A), Search Lab, Корпус и графики, Инспектор доказательств, Бенчмарк (`Audited v2` / `Dev v3`).
- **Backend:** Node.js, Express, TypeScript (`server.ts`, `server/`).
- **PDF и OCR-сигнализация:** PDF.js text layer; страницы с низкой плотностью текста (< 120 непробельных символов) помечаются флагом `needs_ocr` (`detected / processed / unresolved`). При наличии `GEMINI_API_KEY` поддерживается Gemini multimodal OCR и извлечение графиков (`POST /api/corpus/document/:sourceId/extract-charts`).
- **Лексический канал:** BM25 по единым `EvidenceBlocks` (текстовые чанки, структурированные таблицы, подписи к рисункам и оцифрованные графики) с научной нормализацией химических формул (`H₂O → H2O`, `Co₃O₄ → Co3O4`) и двуязычным RU↔EN словарём.
- **Плотный семантический канал и fallback:** `Gemini Embedding 2` (768-мерный кэш `data_processed/embeddings_v2.json`). При отсутствии API-ключа или кэша в основном гибридном поиске используется BM25-only (слабый локальный `character-trigram TF-IDF` не подмешивается автоматически, поскольку абляция показала деградацию MRR@5 при 1:1 смешивании, и оставлен только как диагностический `semantic_only` baseline).
- **Reranking и гейтинг:**
  - `deterministic` (multi-signal scoring с жёстким штрафом за отсутствующие составные катализаторы, например `NiO/ZrO2-CeO2`, `Co3O4/SiC`, `Au/CeO2`, и библиографический шум);
  - `pairwise_cross_encoder` (детерминированный парный скорер близости биграмм, числовых якорей, сущностей и заголовков);
  - `llm_listwise` (опциональный Gemini LLM reranker; не является Cross-Encoder).
- **Верификация и автокоррекция (`server/verifier.ts`):** проверка поддержки всех цитат в контексте (`[A01, PDF p. 9, Table 3]`), проверка числовых утверждений, сравнений (`<`, `>`, `≤`, `≥`), единиц измерения (`ml/min`, `m²/g`, `kJ/mol`, `bar`, `°C`, `wt.%`, `vol.%`), соответствия `строка × столбец` в таблицах (`table_alignment_issues`) и автокоррекция ответа при наличии Gemini API.
- **Защита загрузки PDF (`server/evidenceStore.ts`):** дедупликация по SHA-256 среди пользовательских документов (`409 PDF_DUPLICATE`), отсечение файлов без сигнатуры `%PDF-` (`400 PDF_INVALID`), зашифрованных/битых PDF (`422 PDF_ENCRYPTED / PDF_CORRUPT`), лимит 25 МБ (`413 PDF_TOO_LARGE`), атомарная запись манифеста и валидация извлечённых таблиц против текста страницы (`validateTableAgainstPageText`).

## Требования и запуск

Требуется Node.js 20+ и npm. Ключ `GEMINI_API_KEY` в локальном `.env` (или секретах окружения) нужен только для облачной генерации, плотных эмбеддингов Gemini Embedding 2, Gemini OCR и оцифровки графиков. Без ключа приложение работает в честном детерминированном/extractive режиме.

```bash
npm install
cp .env.example .env   # добавьте GEMINI_API_KEY при необходимости
npm run lint           # tsc --noEmit
npm test               # 26 unit/integration тестов (tests/evaluator.test.ts + tests/rag.test.ts)
npm run build          # Vite production build
npm run corpus:check   # аудит 11 PDF (A01–A11, 165 страниц)
npm run smoke:test     # end-to-end API & upload/restart/delete smoke test
npm run dev            # запуск сервера разработки на порту 3000
```

## Корпус публикаций (11 PDF, 165 страниц)

В `sources_manifest.csv` и `corpus/data/pdf/` собраны все 11 оригинальных открытых PDF (`npm run corpus:check` → `OK`, 11/11 файлов, 165 уникальных страниц, 0 пропусков, 0 битых файлов):

- **SOFC off-gas (целевая область):** `A02` (Weissenberger 2022), `A03` (Weissenberger 2025), `A09` (Arumugam 2025), `A10` (Yanyi 2024).
- **Каталитическое сжигание H₂/воздух и обзор:** `A01` (Arzac 2016), `A04` (Kozhukhova 2021, обзор 32 стр.), `A11` (Mondal 2025, смежный ультрабедный packed-bed режим 2% H₂/air).
- **Совместное сжигание ЛОС (VOC + H₂):** `A05`, `A06`, `A07` (Ullah 2024), `A08` (Munsif 2024).

## Тестовые наборы и протокол оценки

1. **`evaluation_dataset_v2.json` (18 кейсов, заморожен):** `8 dev` (`T01–T15`), `7 blind_test` (использован однократно, исключён из настройки), `3 diagnostic_controls` (`U01_ABSTAIN`, `U02_ABSTAIN`, `U03_DIAG`).
2. **`evaluation_dataset_v3.json` (`dev-v3.0-draft`, 28 кейсов, источники A09–A11):** `24 dev` + `4 diagnostic_controls` (`D3-25..D3-28`, включая несуществующие `Au/CeO2`, `Sr2FeMoO6`, `Co3O4/SiC`, `CH4` в A09 Case A1), `0 blind_test`.
   - 7 структурированных таблиц (`A09 Table 1`, `A10 Tables 1–2`, `A11 Tables 1–4`, всего **237 ячеек**) прошли построчную визуальную сверку с PDF (`reports/table_validation_log.md`).
   - Графики `A11 Fig. 11(b), 12(b)` и `A10 Fig. 13` имеют предварительную разметку (`quality_status: provisional_digitized`) с явно задокументированным допуском **±2 п.п.** (`reports/figure_validation_log.md`).

## Воспроизводимые бенчмарки и контролируемые эксперименты

```bash
npm run audit:corpus                 # PDF.js аудит страниц A01–A11 -> reports/corpus_ingestion_audit.json
npm run benchmark:retrieval:dev:v3   # retrieval ablation на Dev v3 -> reports/live_retrieval_benchmark_dev_v3_dev.json
npm run benchmark:answers:dev:v3     # answer benchmark на Dev v3 -> reports/live_answer_benchmark_dev_v3.json
npm run experiments:dev:v3           # полный цикл сравнений: Simple RAG vs Legacy vs Hybrid + RRF/Top-K абляции
npm run benchmark:retrieval:dev      # исторический retrieval benchmark на v2 Dev (8 кейсов)
npm run benchmark:answers:dev        # исторический answer benchmark на v2 Dev (8 кейсов)
npm run benchmark:answers:controls   # диагностические отказы v2
```

### Основные измеренные результаты (локальный оффлайн-прогон без `GEMINI_API_KEY`)

- **Сравнение систем на Dev v3 (24 `dev` + 4 `diagnostic_controls`, `reports/experiments_dev_v3_summary.md`):**
  - `Legacy 39-rule Baseline (chunks.jsonl A01–A08)`: покрытие фактов `2.4%`, citation recall `0.0%`, отказ `75.0%` (старый индекс не видит `A09–A11`).
  - `Simple RAG (raw page BM25 по всем A01–A11, без таблиц)`: покрытие фактов `49.4%`, числовых токенов `69.5%`, citation precision `45.8%`, citation recall `37.5%`, gold-таблицы `0.0%`, отказ `100.0%`.
  - `Clean Hybrid v2 (без таблиц, topK=12)`: покрытие фактов `68.7%`, числовых токенов `80.0%`, citation precision `70.8%`, citation recall `54.2%`, отказ `100.0%`.
  - `Clean Hybrid v2 (полный с валидированными таблицами, topK=12, topTables=4)`: покрытие фактов **`73.5%`**, числовых токенов **`84.2%`** (`80/95`), citation precision **`79.2%`**, citation recall **`79.2%`**, gold-таблицы **`90.9%`**, отказ **`100.0%`** (`4/4`).
- **Абляция каналов поиска (Dev v3, 24 кейса, со scoping по автору/статье и без него):**
  - Cross-corpus (без scoping): `BM25 raw pages` S@1=`45.8%` (MRR@5=`0.6264`) → `BM25 evidence blocks` S@1=`50.0%` (`0.6681`) → `local semantic only` S@1=`25.0%` (`0.4389`) → `RRF 1:1` со слабой локальной семантикой S@1=`37.5%` (`0.5625`, деградация!) → `Hybrid + Deterministic Rerank` **S@1=`70.8%`, S@3=`95.8%`, MRR@5=`0.8125`, nDCG@5=`0.8552`**; `Pairwise Cross-Encoder` S@1=`70.8%`, MRR@5=`0.8090`.
  - Со source-intent scoping: `Hybrid + Deterministic Rerank` достигает **S@1=`70.8%`, S@3=`95.8%`, S@10=`100.0%`, MRR@5=`0.8333`, nDCG@5=`0.8713`**; `Table Hit@1 = 81.8%`, `MRR = 0.8409`.
- **Исторический Blind Test v2 (одноразовый прогон, без Gemini):** на `evaluation_dataset_v2.json` зафиксировано падение key-fact coverage с `100%` (Dev v2) до `17.86%`, что показало переобучение старых 39 правил и послужило основанием для создания `Dev v3` и нового цикла архитектуры.

## Что требует облачного запуска с `GEMINI_API_KEY`

Для финального облачного эксперимента (через `.github/workflows/gemini-experiments.yml` или локально с `.env`):
1. `npm run embeddings:gemini:build` + `REQUIRE_GEMINI_EMBEDDINGS=1 npm run benchmark:retrieval:dev:v3` — прямое сравнение `gemini-embedding-2` (768d) против BM25 на 100% покрытии кэша.
2. `RUN_CLOUD_ANSWER_BENCHMARK=1 npm run benchmark:answers:dev:v3` — оценка облачной LLM-генерации + LLM-as-a-judge.
3. `bash scripts/render-dev-v3-audit-pages.sh && npm run audit:scan-fixture && npm run ocr:gemini:audit` — проверка Gemini OCR точности на растровом скане `A10_p03_scan_fixture.pdf` (в текущем контейнере без `poppler-utils`/`GEMINI_API_KEY` проверяется детектор `needs_ocr` в unit-тестах и аудите).
4. Формирование и одноразовый запуск независимого **Blind Test v3** после фиксации всех параметров.

Подробности: [FINAL_RESEARCH_REPORT.md](FINAL_RESEARCH_REPORT.md), [RESEARCH_READINESS_CHECKLIST.md](RESEARCH_READINESS_CHECKLIST.md), [SUBMISSION_RUNBOOK.md](SUBMISSION_RUNBOOK.md), [docs/DEV_V3_PROTOCOL.md](docs/DEV_V3_PROTOCOL.md), [reports/experiments_dev_v3_summary.md](reports/experiments_dev_v3_summary.md).
