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
- Local fallback: character-trigram similarity. Это резервный sparse/subword сигнал, а не нейросетевой embedding.
- Hybrid fusion: Reciprocal Rank Fusion (RRF).
- Reranking: deterministic multi-signal scoring; optional Gemini LLM-based reranking. LLM reranking is not a Cross-Encoder.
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
- evaluation_dataset_v2.json — прежний фиксированный набор, включая замороженный Blind Test v2.
- evaluation_dataset_v3.json — расширенный Dev v3: 24 вопроса по A09–A11 и 4 контрольных вопроса для проверки отказа; статус draft до независимой проверки извлечения.
- corpus/data/pdf/ — исходные PDF, доступные в репозитории.
- data_processed/ — подготовленные данные и кэши.
- reports/ — экспериментальные отчёты и артефакты.

## Корпус и тестовый набор

В sources_manifest.csv описаны источники A01–A08. На момент подготовки документации в corpus/data/pdf/ находятся семь исходных PDF: A01, A02, A03, A05, A06, A07 и A08. Исходный PDF A04 отсутствует, хотя его подготовленные Docling-артефакты и evidence могут присутствовать в обработанных данных. Поэтому корпус нельзя описывать как восемь доступных оригинальных PDF; восстанови A04 из легального источника и проверь соответствие манифесту.

evaluation_dataset_v2.json содержит 18 кейсов: 8 dev, 7 blind_test и 3 diagnostic_controls, включая два кейса с ожидаемым отказом. Gold-разметку нужно независимо контролировать по оригинальным источникам. Не подстраивай систему под blind_test: используй dev для разработки, blind_test — для независимой итоговой оценки.

## Что измеряет benchmark

POST /api/benchmark/run запускает retrieval benchmark. По умолчанию используется evaluation_dataset_v3.json и split=dev. Для явного выбора прежнего набора передай dataset_version=v2; запуск split=blind_test для v2 заблокирован в development endpoint. Скрипт scripts/run-retrieval-benchmark.ts также принимает только dev или diagnostic_controls. Benchmark сравнивает page retrieval для raw BM25, legacy expanded BM25 и clean hybrid retrieval; отдельно оценивается retrieval курируемых таблиц.

Он не запускает генерацию и не оценивает end-to-end правильность ответа, цитат или отказа. Диагностические abstain-кейсы перечисляются в отчёте, но не превращаются в оценку качества отказа. Для полноценной оценки RAG нужен отдельный answer benchmark с проверкой ключевых фактов, структурированных значений, citation grounding и abstention.

Метрики retrieval: Success@k, MRR@5 и nDCG@5. Они не заменяют метрики генерации.

## Методика развития

Каждое архитектурное изменение оформляй как эксперимент: требование и проблема → гипотеза → одно изменение → прогон на неизменном dev-наборе → сравнение метрик и latency/cost → проверка на blind_test после фиксации решения → оставить или откатить изменение.

Не внедряй Cross-Encoder, отдельную vector DB, новый OCR или framework только ради наличия технологии. Сначала сформулируй альтернативы и сравни их на подходящем наборе.

## Команды Dev v3\n\n- `npm run lint` — проверка TypeScript.\n- `npm test` — unit tests, включая изоляцию Dev v3.\n- `npm run benchmark:retrieval:dev:v3` — retrieval benchmark только на Dev v3.\n- `npm run benchmark:abstention:dev:v3` — отдельный diagnostic retrieval прогон контрольных вопросов.\n- `npm run benchmark:answers:dev:v3` — answer/abstention benchmark по Dev v3; при наличии GEMINI_API_KEY облачный запуск требует явного `RUN_CLOUD_ANSWER_BENCHMARK=1`. Семантический судья включается отдельно через `RUN_SEMANTIC_JUDGE=1`.\n- `npm run embeddings:gemini:build` — построение настоящих Gemini Embedding 2 для всего корпуса; требует GEMINI_API_KEY. Команда завершится ошибкой, если покрытие не достигнет 100%.\n- `npm run audit:corpus` — PDF.js-аудит всех оригинальных PDF A01–A11.\n- `bash scripts/render-dev-v3-audit-pages.sh` — рендер оригинальных страниц и создание image-only scan fixture из A10 p.3.\n- `npm run audit:scan-fixture` — проверка обнаружения страницы без текстового слоя.\n- `npm run ocr:gemini:audit` — реальный Gemini OCR smoke test на scan fixture; требует GEMINI_API_KEY.\n\nAnswer benchmark сохраняет key-fact token coverage, numeric token coverage, полноту ответов, точность отказов, ссылки на evidence и отчёт verifier. Автоматическое совпадение key facts — диагностическая метрика, не полноценная семантическая оценка.\n\nВсе семь структурированных таблиц A09–A11 имеют `validation.passed=true`: заголовки, строки, столбцы, единицы и маркеры пропусков сверены с изображениями оригинальных страниц PDF. Числовые транскрипции Figure 11 и Figure 12 в A11 индексируются как `provisional_digitized`: значения приблизительные, с допуском ±2 процентных пункта, и требуют независимой pixel-level оцифровки.\n\n## Ограничения текущего прототипа

- PDF.js извлекает текстовый слой; сканированные страницы требуют отдельного OCR-механизма. Gemini multimodal extraction зависит от API и должна проходить контроль качества.
- Извлечение таблиц и рисунков не доказано как универсальное на произвольных научных PDF. Подпись к графику не равна извлечённым числовым данным графика.
- Gemini Embedding 2 — плотный embedding backend. Character-trigram fallback не следует называть нейросетевой семантической моделью.
- Gemini reranker — LLM-based reranking, не Cross-Encoder.
- Verifier проверяет отдельные признаки и ссылки, но не доказывает автоматически истинность каждого научного утверждения и связь значения с правильной строкой/столбцом/условием.
- Retrieval benchmark не равен end-to-end answer benchmark.
- Загрузку новых PDF нужно отдельно проверять на сохранение после перезапуска, переиндексацию, OCR, сложные таблицы и ссылки на исходные страницы.

Все 165 страниц текущего корпуса имеют текстовый слой; естественных scan-only страниц не обнаружено. Для контролируемой проверки OCR создаётся растровая копия реальной научной страницы A10 p.3. Manual GitHub Actions workflow Gemini Dev v3 Experiments выполняет реальную индексацию Embedding 2, Dev retrieval и answer benchmark; для него нужно добавить repository secret GEMINI_API_KEY. OCR-вызов включается отдельным параметром workflow, поскольку расходует API credits.\n\nПодробная инструкция по проверке — SUBMISSION_RUNBOOK.md. Сводка реализации и ограничений — FINAL_RESEARCH_REPORT.md.
