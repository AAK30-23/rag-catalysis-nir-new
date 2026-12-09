# Runbook: установка, проверка и демонстрация

Инструкция относится к актуальной TypeScript / React 19 / Express версии `Catalysis RAG Workbench` (корпус `A01–A11`, наборы `Audited v2`, `Dev v3` и исторический regression-набор `Blind Test v3.1`).

## 1. Установка и окружение

Требуется Node.js 20+ и npm. Для рендеринга растровых страниц PDF (`scripts/render-dev-v3-audit-pages.sh`) в Linux требуются `poppler-utils` и `python3-pil`.

```bash
npm install
cp .env.example .env
```

В `.env` (или в переменных окружения Render / GitHub Actions Secrets) задайте `GEMINI_API_KEY=...` для облачной LLM-генерации, `Gemini Embedding 2`, Gemini OCR, семантического судьи и оцифровки графиков. Не коммитьте `.env` в Git. Без ключа система честно работает в локальном extractive/детерминированном режиме.

## 2. Полный локальный контрольный прогон (без расхода API)

```bash
npm run lint                         # tsc --noEmit (0 ошибок)
npm test                             # 30/30 тестов (tests/evaluator.test.ts + tests/rag.test.ts)
npm run build                        # production-сборка Vite
npm run corpus:check                 # аудит 11 PDF A01–A11 (165 стр.) -> corpus_check_report.json
npm run smoke:test                   # API/upload/restart/delete smoke test
npm run audit:corpus                 # постраничный аудит текстового слоя -> reports/corpus_ingestion_audit.json
npm run benchmark:retrieval:dev:v3   # Dev v3 retrieval ablation -> reports/live_retrieval_benchmark_dev_v3_dev.json
npm run benchmark:answers:dev:v3     # Dev v3 answer benchmark -> reports/live_answer_benchmark_dev_v3.json
npm run experiments:dev:v3           # Simple RAG vs Legacy vs Hybrid + RRF/Top-K -> reports/experiments_dev_v3.json
npm run audit:evaluation:isolation   # audit page/table/row/cell overlaps in historical v3.1
npm run audit:gold-table-coverage    # require every evaluation gold table to have a visual Pass record
npm run audit:bootstrap:dev:v3       # 95% case-bootstrap uncertainty for Dev v3
npm run benchmark:retrieval:dev      # Audited v2 Dev retrieval (8 кейсов)
npm run benchmark:answers:dev        # Audited v2 Dev answers (8 кейсов)
npm run benchmark:answers:controls   # Audited v2 diagnostic_controls (3 кейса)
```

## 3. Облачный прогон с `GEMINI_API_KEY` (вручную или GitHub Actions `Gemini Dev v3 Experiments`)

```bash
# 1. Сборка 768-мерного кэша Gemini Embedding 2 по всем блокам A01–A11 (968/968)
npm run embeddings:gemini:build
REQUIRE_GEMINI_EMBEDDINGS=1 npm run benchmark:retrieval:dev:v3

# 2. Облачный answer benchmark + LLM-as-a-judge (Dev v3)
RUN_CLOUD_ANSWER_BENCHMARK=1 RUN_SEMANTIC_JUDGE=1 npm run benchmark:answers:dev:v3

# 3. Тест OCR на растровом скане A10_p03_scan_fixture.pdf (требуются poppler-utils и python3-pil)
bash scripts/render-dev-v3-audit-pages.sh
npm run audit:scan-fixture
npm run ocr:gemini:audit

# 4. Аудит извлечения числовых точек графиков Gemini
npx tsx scripts/audit-chart-digitization.ts
```

> Примечание о бесплатном ключе Gemini API: суточная квота `gemini-embedding-2` ограничена `1,000` запросов в день (`968` блоков корпуса занимают `61` batch-запрос), а при временной перегрузке `gemini-4-hydrogen` (`503`/`504`) клиент автоматически переключается на `gemini-3.1-flash-lite`.

## 4. Запуск веб-приложения

```bash
# Разработка (порт 3000)
npm run dev

# Production
npm run build
npm start
```

Основные API-эндпоинты:
- `GET /api/health` — статус сервера, корпуса, кэша `Gemini Embedding 2` и покрытия по источникам;
- `GET /api/corpus` — список источников, страниц, таблиц и рисунков/графиков;
- `POST /api/search` — сравнительный поиск (`simple_raw_bm25`, `legacy_baseline`, `clean_hybrid_v2`, `pairwise_cross_encoder`);
- `POST /api/answer` — ответ с манифестом доказательств, верификацией (цитаты, числа, единицы, `Row × Column`) и автокоррекцией;
- `POST /api/ingest/pdf` — загрузка нового PDF (проверки `%PDF-`, 25 МБ, SHA-256 дубликат `409`, corrupt/encrypted `422`);
- `POST /api/corpus/document/:sourceId/extract-charts` — оцифровка графиков через Gemini (`160 DPI PNG`);
- `GET /api/benchmark`, `POST /api/benchmark/run`, `POST /api/benchmark/answers` — прогоны `Audited v2` и `Dev v3`.

> **Важно о Blind v3.1:** этот исторический набор имеет подтверждённые пересечения с Dev v2/v3. Его результаты предназначены только для регрессионной диагностики и не являются независимой оценкой обобщающей способности. Не запускайте его как финальный blind benchmark.

## 5. Сценарии ручной проверки интерфейса перед сдачей

1. **Вкладка «Вопросы» (Q&A):** сравнить ответы в режимах `Hybrid + Reranker` и `Simple BM25`; проверить карточку верификации (цитаты, числа, единицы, `Строка × Столбец`, попытки автокоррекции) и отказ на вопросе с несуществующим катализатором (`NiO/ZrO2-CeO2` или `Au/CeO2 10 bar`).
2. **Вкладка «Search Lab»:** выполнить запрос и сверить выдачу BM25 vs Hybrid / Pairwise Cross-Encoder.
3. **Вкладка «Корпус и графики»:** загрузить новый PDF, проверить отклонение дубликата (`409`) и битого файла (`422`), проверить кнопку оцифровки графиков и удаление пользовательского документа.
4. **Вкладка «Инспектор»:** просмотреть исходную страницу PDF рядом с текстом и таблицей.
5. **Вкладка «Бенчмарк»:** переключить набор на `Dev v3 (A09–A11, 28 кейсов)`, запустить Retrieval и Answer Benchmark, убедиться в консистентности метрик.
