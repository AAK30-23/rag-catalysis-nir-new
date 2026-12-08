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

## 3. Одноразовая независимая оценка Blind v3.1

`evaluation_dataset_blind_v3.json` содержит 10 вопросов с ожидаемым ответом и два контрольных вопроса с ожидаемым abstention. Эталонные страницы не пересекаются со страницами Audited v2 и Dev v3; вопросы и key facts дополнительно проходят автоматическую проверку на точные совпадения.

**Запускайте Blind v3.1 только после завершения настройки Dev и заморозки конфигурации. Не меняйте параметры, промпты, reranking и правила поиска по результатам blind-теста и не запускайте этот же набор повторно.**

Одноразовый запуск в GitHub Actions подготовлен через CI commit marker `[run-blind-test-v3]`. Он запускает:
- `npm run benchmark:retrieval:blind:v3`;
- `npm run benchmark:answers:blind:v3`;
- загрузку двух отчётов в артефакты GitHub Actions.

Локальные команды (не используйте для повторных прогонов после просмотра результатов):

```bash
npm run benchmark:retrieval:blind:v3
npm run benchmark:answers:blind:v3
```

Скрипты перед запуском проверяют версию датасета, состав 10+2 и отсутствие точных пересечений страниц, вопросов и key facts с Audited v2 и Dev v3. Важно: Blind v3.1 использует те же исходные публикации A01–A11, поэтому это hold-out вопросов/страниц внутри общего корпуса, а не тест на полностью новых статьях.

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
