# Runbook: установка, проверка и демонстрация

Актуальная версия проекта — TypeScript / React 19 / Express, универсальный RAG по научным PDF. Текущий корпус: **A01–A16, 16 PDF, 223 страницы**. Последний замороженный набор — **Blind v3.2** (40 кейсов: 30 answerable + 10 abstention controls). Исторический Blind v3.1 не является независимой оценкой.

## 1. Установка и окружение

Требуется Node.js 22+ и npm. Для растеризации страниц PDF в Linux нужны `poppler-utils` и `python3-pil`.

```bash
npm install
cp .env.example .env
```

Для облачной генерации и эмбеддингов задайте `GEMINI_API_KEY` в локальном `.env` или в GitHub Actions Secrets. Не коммитьте ключ и файл `.env`. Ключ не следует вставлять в переписку или логи.

Без ключа приложение может работать в локальном диагностическом режиме, но такой режим **не эквивалентен** облачному benchmark с Gemini Embedding 2.

## 2. Локальная проверка без облачных API

```bash
npm run lint
npm test
npm run build
npm run corpus:check
npm run smoke:test
npm run audit:corpus
npm run audit:evaluation:isolation
npm run audit:isolation:blind:v3_2
npm run audit:gold-table-coverage
npm run audit:bootstrap:dev:v3
npm run benchmark:retrieval:dev:v3
npm run benchmark:answers:dev:v3
ANSWER_TOP_BLOCKS=8 REPORT_OUT_NAME=live_answer_benchmark_dev_v3_top8.json npm run benchmark:answers:dev:v3
ANSWER_TOP_BLOCKS=12 REPORT_OUT_NAME=live_answer_benchmark_dev_v3_top12.json npm run benchmark:answers:dev:v3
ANSWER_TOP_BLOCKS=16 REPORT_OUT_NAME=live_answer_benchmark_dev_v3_top16.json npm run benchmark:answers:dev:v3
npm run experiments:dev:v3
npm run benchmark:retrieval:dev
npm run benchmark:answers:dev
npm run benchmark:answers:controls
```

Основные выходные файлы:
- `corpus_check_report.json` — целостность и текстовый слой PDF;
- `reports/corpus_ingestion_audit.json` — аудит извлечения текста;
- `reports/evaluation_isolation_audit.json` и `reports/blind_v3_2_isolation_audit.json` — проверка изоляции наборов;
- `reports/gold_table_validation_coverage.json` — визуальная проверка эталонных таблиц;
- `reports/live_retrieval_benchmark_dev_v3_dev.json`, `reports/live_answer_benchmark_dev_v3.json` — Dev v3;
- `reports/live_answer_benchmark_dev_v3_top8.json`, `reports/live_answer_benchmark_dev_v3_top12.json` и `reports/live_answer_benchmark_dev_v3_top16.json` — ablation размера контекста ответа;
- `reports/experiments_dev_v3.json` — сравнение вариантов RAG.

## 3. Облачные эксперименты

### Gemini Embedding 2

```bash
npm run embeddings:gemini:build
REQUIRE_GEMINI_EMBEDDINGS=1 npm run benchmark:retrieval:dev:v3
```

В последнем Blind v3.2 прогоне было подтверждено **1,373/1,373 эмбеддингов (100%)** по A01–A16; проверка SHA-256 кэша прошла. Сам файл кэша не коммитится в репозиторий.

### Cloud answer benchmark

Для Dev v3 облачный прогон запускается отдельно:

```bash
RUN_CLOUD_ANSWER_BENCHMARK=1 RUN_SEMANTIC_JUDGE=1 npm run benchmark:answers:dev:v3
```

Основной текстовый endpoint в текущем коде — `gemini-4-hydrogen`, резервный — `gemini-3.5-flash-lite`. При исчерпании дневной квоты или недоступности основной модели резервная модель используется только при явном разрешении `ALLOW_MODEL_FALLBACK=1`. В отчёте необходимо указывать фактически использованные модели и долю fallback.

Бесплатная квота зависит от модели, проекта и тарифа; не следует считать её фиксированной или планировать большой benchmark без проверки актуального лимита. Ошибки `429 RESOURCE_EXHAUSTED`, `503 UNAVAILABLE` и `504 DEADLINE_EXCEEDED` требуют разных действий: квота не восстановится от немедленного повторного запуска, а временную перегрузку можно повторить позднее.

### Blind v3.2 — только зафиксированный результат

Blind v3.2 уже использован как независимый тестовый набор. **Не подбирайте параметры по его результатам и не называйте повторный запуск независимой оценкой.** Для дальнейшей разработки используйте Dev v3.1; после изменений подготовьте новый blind-набор с отдельным аудитом изоляции.

Первый полный прогон завершён в GitHub Actions **run #612**:
https://github.com/AAK30-23/rag-catalysis-nir-new/actions/runs/50389447738

Ключевые результаты:
- Retrieval, 30 answerable cases: Gemini semantic-only Success@1/@3/@5 = **60.0% / 96.7% / 100%**; hybrid deterministic rerank = **60.0% / 83.3% / 93.3%**; hybrid RRF = **50.0% / 86.7% / 96.7%**.
- Dedicated table retrieval in the first run: **0/3** gold tables. After that measurement, three verified curated table blocks were added for A14 Table 1 (Average-row subset), A15 Table 1 and A15 Table 3. CI integration tests now verify that source-scoped retrieval selects these exact tables. The frozen Blind v3.2 score remains the pre-fix baseline; do not rerun it and present the result as an independent test. Validate the fix on Dev/new blind data.
- Answer benchmark: key-fact token coverage **53.93%**, strict key-fact coverage **7.61%**, complete answer rate **36.67% (11/30)**, mean citation precision **50.51%**, mean citation recall **56.67%**, table assertion accuracy **0%**.
- Основная модель достигла дневной Free Tier квоты; 35 кейсов выполнены через fallback `gemini-3.5-flash-lite`, один — основной моделью, четыре — детерминированными gates. Это смешанный прогон, а не оценка одной модели.
- В отчёте есть несогласованность метрики отказов: общий показатель показывает 40%, а per-stratum evaluator — 70%. До исправления классификатора этот показатель нельзя использовать как окончательный.
- Semantic judge в этом прогоне отключён.

Артефакты Retrieval и Answer Benchmark доступны во вкладке Actions указанного запуска. Сами результаты также зафиксированы в `reports/blind_v3_2_annotation_log.md`.


### Dev v3.1 — текущая локальная контрольная оценка

После исправления выделенного BM25-канала таблиц и разрешения неоднозначности автора по году публикации Dev-набор обновлён до `dev-v3.1-draft`. Число кейсов не изменилось: 24 answerable + 4 diagnostic controls. Девять вопросов об Arumugam уточнены годом публикации 2025, чтобы отличать A09 (2025) от A12 (2023).

CI run #621 завершился успешно: https://github.com/AAK30-23/rag-catalysis-nir-new/actions/runs/50487320685

Результаты локального режима (без Gemini API и без семантического судьи):
- Page retrieval, 24 Dev cases: BM25 Success@1/@3/@5/@10 = **58.3% / 95.8% / 95.8% / 100%**; hybrid deterministic rerank = **66.7% / 95.8% / 95.8% / 100%**, MRR@5 **0.7986**, nDCG@5 **0.8432**.
- Dedicated table retrieval, 11 gold-table cases: Hit@1 **72.7%**, Hit@3 **90.9%**, MRR **0.803**. До исправлений было 63.6% / 81.8% / 0.7121.
- Extractive answer baseline with the selected default top-16 context: key-fact token coverage **85.54%**, numeric token coverage **92.63%**, complete answer rate **70.83% (17/24)**, abstention accuracy **100% (4/4)**, all 24 answerable-case citations supported by selected evidence.
- Context-size ablation: top-8 = **81.93%** key facts / **90.53%** numeric / **66.67%** complete; top-12 = **84.34%** / **92.63%** / **66.67%**; top-16 = **85.54%** / **92.63%** / **70.83%**. The default is **16 evidence blocks**, the maximum supported by the focused-context pipeline.
- The Dev v3.1 answer baseline and both context-size ablations are available in the artifacts of CI run #627. Backend: `local_subword_tfidf`; Gemini Embedding 2 cache **0/1,376**; generation used local extractive synthesis. These results demonstrate the deterministic/local pipeline, not cloud Gemini semantic performance or full semantic correctness.

Blind v3.2 remains frozen and unchanged. These Dev v3.1 measurements are for development only; the new table-search logic must be evaluated on a newly frozen blind set before making final generalization claims.

### OCR и графики

```bash
bash scripts/render-dev-v3-audit-pages.sh
npm run audit:scan-fixture
npm run ocr:gemini:audit
npx tsx scripts/audit-chart-digitization.ts
```

OCR scan audit обнаруживает растровую страницу без текстового слоя; само обнаружение **не доказывает**, что OCR распознал её содержимое правильно. Для заявления о качестве OCR нужен отдельный отчёт с эталонной транскрипцией и метриками.

## 4. Запуск веб-приложения

```bash
npm run dev
npm run build
npm start
```

Основные API:
- `GET /api/health` — состояние сервера, корпуса и эмбеддингов;
- `GET /api/corpus` — документы, страницы, таблицы и подписи к рисункам;
- `POST /api/search` — поиск и сравнение retrieval-режимов;
- `POST /api/answer` — ответ с манифестом доказательств и верификацией;
- `POST /api/ingest/pdf` — загрузка нового PDF;
- `POST /api/corpus/document/:sourceId/extract-charts` — извлечение точек с графиков;
- `GET /api/benchmark`, `POST /api/benchmark/run`, `POST /api/benchmark/answers` — benchmark endpoints.

## 5. Ручная проверка интерфейса

1. **Q&A:** проверить ответ, источники и цитаты, числовые значения и единицы; отдельно проверить отказ при неподдерживаемом веществе или условии.
2. **Search Lab:** сравнить BM25, semantic и hybrid retrieval; проверять не только страницу, но и попадание нужной таблицы.
3. **Корпус:** загрузить новый PDF, проверить дубликат и некорректный файл; убедиться, что новый документ появляется в корпусе.
4. **Инспектор:** сверить извлечённый текст, таблицу и figure caption с оригинальной страницей PDF.
5. **Бенчмарк:** для итераций использовать Dev v3.1. Blind v3.2 оставить только для отчёта о первом замороженном прогоне.
