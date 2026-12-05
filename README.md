# Catalysis RAG Workbench

Исследовательский RAG-прототип для поиска и ответов по научным публикациям о катализе и химической технологии. Проект содержит веб-интерфейс (React + TypeScript), сервер (Node.js + Express), гибридный retrieval и инструменты проверки evidence.

> **Статус:** исследовательский прототип. Наличие отдельных модулей не означает, что универсальное извлечение текста, таблиц и графиков или end-to-end точность уже доказаны.

## Текущий стек

- Frontend: React 19, TypeScript, Vite.
- Backend: Node.js, Express, TypeScript (tsx).
- PDF text layer: PDF.js.
- Generation and dense embeddings: Google Gemini API (@google/genai).
- Lexical retrieval: BM25.
- Dense retrieval: Gemini Embedding 2, если embeddings доступны.
- Local fallback: character-trigram similarity. Это диагностический sparse/subword baseline, а не нейросетевой embedding; в основном hybrid-поиске он не подмешивается автоматически.
- Hybrid fusion: Reciprocal Rank Fusion (RRF) с Gemini Embedding 2; если плотные эмбеддинги недоступны, основной поиск честно переключается на BM25-only.
- Reranking: deterministic multi-signal scoring включён после выигрыша на Dev, но одноразовый Blind Test v2 показал ухудшение относительно BM25-only. Обобщение reranker не подтверждено. Gemini LLM-based reranking — отдельный необязательный этап. LLM reranking is not a Cross-Encoder.
- Evidence: unified blocks for text, tables and figure captions; verifier checks source/page/table references and selected consistency signals.
- Evaluation: fixed JSON dataset and retrieval benchmark.

## Требования

Node.js 20+ и npm. Gemini API key нужен для генерации, dense embeddings и Gemini-based extraction/reranking. Без ключа приложение может работать в ограниченном extractive/fallback режиме; это не эквивалент полноценной LLM-генерации. Ollama для текущего проекта не требуется.

## Установка и запуск

В корне репозитория:

    npm install
    npm run lint
    npm test
    npm run build
    npm run corpus:check
    npm run benchmark:retrieval:dev
    npm run benchmark:answers:dev
    npm run benchmark:answers:controls
    npm run smoke:test

Создай локальный файл окружения на основе примера:

    cp .env.example .env

В Windows PowerShell:

    Copy-Item .env.example .env

Добавь ключ в .env:

    GEMINI_API_KEY=your_key
    PORT=3000

Запуск в режиме разработки:

    npm run dev

Открой адрес, указанный сервером (по умолчанию http://localhost:3000).

Production-проверка:

    npm run build
    npm start

Не коммить .env и не помещай API-ключ в клиентский код.

## Структура

- src/ — React UI и компоненты.
- server.ts — Express/Vite entry point и API routes.
- server/evidenceStore.ts — загрузка корпуса, PDF ingestion и единая структура evidence.
- server/retrieval.ts — BM25, dense/fallback retrieval, RRF и reranking.
- server/ragPipeline.ts — сбор контекста и генерация ответа.
- server/verifier.ts — аудит источников, страниц и отдельных признаков согласованности ответа.
- server/evaluator.ts — retrieval benchmark.
- evaluation_dataset_v2.json — фиксированный набор тестовых кейсов.
- corpus/data/pdf/ — исходные PDF, доступные в репозитории.
- data_processed/ — подготовленные данные и кэши.
- reports/ — экспериментальные отчёты и артефакты.

## Корпус и тестовый набор

В sources_manifest.csv описаны источники A01–A08. Все восемь оригинальных PDF теперь находятся в `corpus/data/pdf/`, включая восстановленный A04. Проверка `npm run corpus:check` выполняется в CI после сборки: последний успешный аудит подтвердил 8 из 8 файлов, отсутствие пропусков и успешное чтение всех PDF через PDF.js. Скрипт также фиксирует страницы без текстового слоя и страницы с низкой плотностью текста; статус OK не заменяет независимую проверку точности таблиц и рисунков.

evaluation_dataset_v2.json содержит 18 кейсов: 8 dev, 7 blind_test и 3 diagnostic_controls, включая два кейса с ожидаемым отказом. Gold-разметку нужно независимо контролировать по оригинальным источникам. Не подстраивай систему под blind_test: используй dev для разработки, blind_test — для независимой итоговой оценки.

## Что измеряет benchmark

Доступны два независимых прогона:

- `POST /api/benchmark/run` — retrieval benchmark: сравнивает legacy raw/expanded BM25 и четыре clean-варианта на одном EvidenceBlocks-корпусе: BM25-only, semantic-only, hybrid RRF без reranking и hybrid с deterministic reranking. Для каждого варианта считает Success@k, MRR@5 и nDCG@5; отдельно оценивает retrieval курируемых таблиц. Команда `npm run benchmark:retrieval:dev` запускает воспроизводимый Dev-прогон и сохраняет JSON в `reports/live_retrieval_benchmark_dev.json`.
- `POST /api/benchmark/answers` — end-to-end answer benchmark: запускает полный RAG на каждом выбранном кейсе и отдельно оценивает key-fact coverage, numeric fact accuracy, сохранение единиц, citation precision/recall, ссылку на ожидаемую таблицу, наличие табличного ответа и поведение отказа. В интерфейсе оба прогона находятся во вкладке «Бенчмарк».

Answer benchmark использует текущие строки `key_facts` как детерминированный чек-лист совпадений, а не как полноценную семантическую оценку истинности. Единицы проверяются только там, где они явно записаны в gold-факте. Проверка таблиц подтверждает ссылку на нужную таблицу и наличие Markdown-таблицы. Дополнительно row/column-level `table_assertions` теперь размечены для T02, T03, T07, T09 и T10: они проверяют значение в строке с заданной меткой и под ожидаемым заголовком столбца. T08 и T12, а также остальные некурируемые таблицы, ещё требуют независимой разметки. Эта метрика рассчитывается только для кейсов с assertions и не является универсальной оценкой точности всех таблиц.

Citation precision/recall проверяют соответствие source/page/table gold-разметке, но не доказывают семантическое следование предложения из цитируемого фрагмента. Отказы оцениваются отдельно: correct abstention rate, false-answer rate на кейсах без ответа и answerable-refusal rate на кейсах, где ответ должен быть найден.

Для итеративной настройки используй `dev`. Blind Test v2 уже выполнен один раз и считается использованным: не запускай его повторно и не подстраивай код под эти семь кейсов. Его результаты: retrieval MRR@5 0.5476 для BM25-only и 0.5000 для deterministic reranking; answer key-fact coverage 0.1786. Подробности — в BLIND_TEST_ANALYSIS.md. Следующая независимая оценка требует нового Dev-набора и Blind Test v3. End-to-end прогон с Gemini может расходовать API; CI baseline выполняется в extractive/no-Gemini режиме.

## Методика развития

Каждое архитектурное изменение оформляй как эксперимент: требование и проблема → гипотеза → одно изменение → прогон на неизменном dev-наборе → сравнение метрик и latency/cost → проверка на blind_test после фиксации решения → оставить или откатить изменение.

Не внедряй Cross-Encoder, отдельную vector DB, новый OCR или framework только ради наличия технологии. Сначала сформулируй альтернативы и сравни их на подходящем наборе.

## Последняя независимая оценка

На Dev (8 кейсов) extractive/no-Gemini answer benchmark достиг 1.00 по детерминированным key-fact, numeric, unit, citation и table checks. На Blind Test v2 (7 кейсов) key-fact coverage упал до 0.1786, numeric accuracy — до 0.1667, citation recall — до 0.1667. Следовательно, текущие Dev-результаты не обобщаются на новые вопросы. Это главный открытый результат исследования, а не причина скрывать Blind Test.

Полный разбор и решения следующего цикла: BLIND_TEST_ANALYSIS.md.

## Ограничения текущего прототипа

- PDF.js извлекает текстовый слой; сканированные страницы требуют отдельного OCR-механизма. Gemini multimodal extraction зависит от API и должна проходить контроль качества.
- Извлечение таблиц и рисунков не доказано как универсальное на произвольных научных PDF. Подпись к графику не равна извлечённым числовым данным графика.
- Gemini Embedding 2 — плотный embedding backend. Character-trigram fallback не следует называть нейросетевой семантической моделью.
- Gemini reranker — LLM-based reranking, не Cross-Encoder.
- Verifier проверяет отдельные признаки и ссылки, но не доказывает автоматически истинность каждого научного утверждения и связь значения с правильной строкой/столбцом/условием.
- Retrieval benchmark не равен end-to-end answer benchmark.
- Загрузку новых PDF нужно отдельно проверять на сохранение после перезапуска, переиндексацию, OCR, сложные таблицы и ссылки на исходные страницы.

Подробная инструкция по проверке — SUBMISSION_RUNBOOK.md. Сводка реализации и ограничений — FINAL_RESEARCH_REPORT.md.


## Dev v3 evaluation (A09-A11)

The new scientific development set is stored in `evaluation_dataset_v3.json` (24 answerable cases and 4 diagnostic abstention controls). It is separate from `evaluation_dataset_v2.json`; the frozen Blind Test v2 is not used for Dev v3 tuning.

- Protocol and reproducible commands: [docs/DEV_V3_PROTOCOL.md](docs/DEV_V3_PROTOCOL.md)
- Independent table review: [reports/table_validation_log.md](reports/table_validation_log.md)
- UI manual checklist: [docs/UI_MANUAL_CHECKLIST.md](docs/UI_MANUAL_CHECKLIST.md)

Local baseline commands:

```bash
npm run audit:corpus
npm run benchmark:retrieval:dev:v3
npm run benchmark:answers:dev:v3
npm run audit:scan-fixture
```

The real Gemini Embedding 2, cloud-answer and optional Gemini OCR runs are available through the manual [Gemini Dev v3 Experiments workflow](.github/workflows/gemini-experiments.yml). It requires the repository Actions secret `GEMINI_API_KEY`.
