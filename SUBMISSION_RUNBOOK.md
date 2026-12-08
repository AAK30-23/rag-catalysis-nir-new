# Runbook: установка, проверка и демонстрация

Инструкция относится к текущей TypeScript / React 19 / Express версии `Catalysis RAG Workbench`. Корпус содержит A01–A11; контрольные наборы — Audited v2, Dev v3 и замороженный кандидат Blind v3.1.

## 1. Установка и окружение

Требуется Node.js 22 (Node.js 20+ совместим с приложением) и npm.

```bash
npm install
cp .env.example .env
```

Для облачной генерации, Gemini Embedding 2, OCR и оцифровки графиков нужна переменная `GEMINI_API_KEY`. Не добавляйте ключ в Git или отчёты. Облачные вызовы могут расходовать API credits. Без ключа приложение использует доступные локальные retrieval/extractive fallback-режимы; они не эквивалентны Gemini-моделям.

Для PDF-рендеринга локально установите Poppler (`pdftoppm`), а для scan fixture также Python 3 и Pillow. В GitHub Actions `poppler-utils` устанавливается workflow автоматически.

## 2. Обычная локальная проверка (без API)

```bash
npm run lint                       # TypeScript type-check
npm test                           # 29 tests in the current test suite
npm run build                      # Vite production build
npm run corpus:check               # presence/integrity of A01–A11 PDF corpus
npm run smoke:test                 # API/upload/restart/delete smoke test
npm run audit:corpus               # per-page PDF.js text-layer audit
npm run benchmark:retrieval:dev:v3 # Dev v3 retrieval ablation
npm run benchmark:answers:dev:v3   # Dev v3 offline/extractive answer benchmark
npm run experiments:dev:v3         # architecture, retrieval and context-budget experiments
npm run benchmark:retrieval:dev    # historical Audited v2 dev retrieval
npm run benchmark:answers:dev      # historical Audited v2 dev answers
npm run benchmark:answers:controls # historical Audited v2 abstention controls
```

Команды `benchmark:*:dev:v3` и `experiments:dev:v3` — это циклы настройки. Их результаты необходимо маркировать по фактическому backend: локальный TF-IDF fallback не следует обозначать как Gemini semantic search.

## 3. Blind v3.1 — выполнен однократно

`evaluation_dataset_blind_v3.json` содержит 10 вопросов с ожидаемым ответом и два контрольных вопроса с ожидаемым abstention. Эталонные страницы, нормализованные вопросы и key facts не пересекаются с Audited v2 и Dev v3. Автоматический leakage guard успешно прошёл как в unit tests, так и при запуске benchmark.

**Blind v3.1 уже выполнен один раз. Не запускайте его повторно и не используйте результаты для настройки системы.** Однократный запуск: [GitHub Actions #461](https://github.com/AAK30-23/rag-catalysis-nir-new/actions/runs/48118111549), commit `76ae0bcb5155ee7d4913b8f3fc5f62cb097f2d85`.

Результаты и ручной аудит:
- `reports/blind_v3_1_results_audit.md` — retrieval/answer метрики, разбор кейсов, исправление некорректного citation recall.
- `reports/blind_v3_1_dataset_audit.md` — состав и правила независимости.
- `reports/blind_v3_1_run_manifest.md` — зафиксированная версия кандидата и параметры прогона.

Важные результаты: best local subword TF-IDF MRR@5=0.4950; deterministic reranking/BM25 EvidenceBlocks MRR@5=0.4667; strict complete-answer rate 30%; abstention accuracy 2/2. Это offline extractive benchmark, а не Gemini cloud run. Blind v3.1 использует тот же корпус A01–A11, поэтому это hold-out вопросов/страниц, не тест на полностью новых публикациях.

Скрипты и workflow сохранены для последующих версий. Для будущего независимого тестирования создайте новый dataset/version и исправьте citation-recall aggregation прежде, чем выполнять следующий one-time run.

## 4. Облачный прогон Gemini (требует API credits)

В репозитории есть отдельный GitHub Actions workflow `Gemini Dev v3 Experiments`. Он использует secret `GEMINI_API_KEY`; перед запуском проверьте наличие ключа и разрешение на расходы API.

При локальном запуске из корня проекта:

```bash
# 1. Построить Gemini Embedding 2 cache по evidence blocks
npm run embeddings:gemini:build

# 2. Требовать именно облачные 768-мерные векторы — локальный fallback не принимается
REQUIRE_GEMINI_EMBEDDINGS=1 npm run benchmark:retrieval:dev:v3

# 3. Облачная генерация ответов; включение LLM judge задаётся отдельно
RUN_CLOUD_ANSWER_BENCHMARK=1 RUN_SEMANTIC_JUDGE=1 npm run benchmark:answers:dev:v3

# 4. Один растровый OCR smoke test
bash scripts/render-dev-v3-audit-pages.sh
npm run audit:scan-fixture
npm run ocr:gemini:audit

# 5. По отдельному решению — облачная проверка оцифровки графиков
npm run audit:charts:gemini
```

Скрипт построения embedding cache проверяет фактическую размерность векторов (768) и полное покрытие корпуса. Он не подставляет размерность по умолчанию. Индексирование — это не показатель качества retrieval; для этого нужен следующий сравнительный benchmark.

## 5. Запуск веб-приложения

```bash
npm run dev      # development server
npm run build
npm start        # production server
```

Основные API:
- `GET /api/health` — состояние сервера, корпуса и векторного кэша;
- `GET /api/corpus` — источники, страницы, таблицы и рисунки;
- `POST /api/search` — сравнительный поиск;
- `POST /api/answer` — ответ с манифестом доказательств, citations и diagnostics;
- `POST /api/ingest/pdf` — загрузка пользовательского PDF;
- `POST /api/corpus/document/:sourceId/extract-charts` — облачная оцифровка графиков через Gemini;
- `GET /api/benchmark`, `POST /api/benchmark/run`, `POST /api/benchmark/answers` — доступные через API benchmark-функции приложения.

## 6. Сценарии демонстрации интерфейса

1. **Q&A:** сравнить Simple BM25 и Hybrid; проверить источники, страницы, числовые значения, единицы и диагностические статусы.
2. **Search Lab:** сравнить BM25, hybrid и reranking на одном запросе.
3. **Корпус:** загрузить PDF, проверить duplicate/corrupt rejection и удаление пользовательского документа.
4. **Инспектор:** сопоставить исходную PDF-страницу с текстовым блоком или структурированной таблицей.
5. **Бенчмарк:** запускать Dev-наборы при настройке. Blind v3.1 не использовать как интерактивный tuning set.
