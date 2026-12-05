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
    npm run corpus:check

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

В sources_manifest.csv описаны источники A01–A08. На момент подготовки документации в corpus/data/pdf/ находятся семь исходных PDF: A01, A02, A03, A05, A06, A07 и A08. Исходный PDF A04 отсутствует, хотя его подготовленные Docling-артефакты и evidence могут присутствовать в обработанных данных. Поэтому корпус нельзя описывать как восемь доступных оригинальных PDF. Команда `npm run corpus:check` проверяет фактическое состояние и завершится с ошибкой, пока A04 отсутствует или повреждён. Восстанови A04 из легального источника и повтори аудит.

evaluation_dataset_v2.json содержит 18 кейсов: 8 dev, 7 blind_test и 3 diagnostic_controls, включая два кейса с ожидаемым отказом. Gold-разметку нужно независимо контролировать по оригинальным источникам. Не подстраивай систему под blind_test: используй dev для разработки, blind_test — для независимой итоговой оценки.

## Что измеряет benchmark

Доступны два независимых прогона:

- `POST /api/benchmark/run` — retrieval benchmark: сравнивает page retrieval для raw BM25, legacy expanded BM25 и clean hybrid retrieval; отдельно оценивает retrieval курируемых таблиц. Метрики: Success@k, MRR@5 и nDCG@5.
- `POST /api/benchmark/answers` — end-to-end answer benchmark: запускает полный RAG на каждом выбранном кейсе и отдельно оценивает key-fact coverage, numeric fact accuracy, сохранение единиц, citation precision/recall, ссылку на ожидаемую таблицу, наличие табличного ответа и поведение отказа. В интерфейсе оба прогона находятся во вкладке «Бенчмарк».

Answer benchmark использует текущие строки `key_facts` как детерминированный чек-лист совпадений, а не как полноценную семантическую оценку истинности. Единицы проверяются только там, где они явно записаны в gold-факте. Проверка таблиц подтверждает ссылку на нужную таблицу и наличие Markdown-таблицы. Дополнительно row/column-level `table_assertions` теперь размечены для T02, T03, T07, T09 и T10: они проверяют значение в строке с заданной меткой и под ожидаемым заголовком столбца. T08 и T12, а также остальные некурируемые таблицы, ещё требуют независимой разметки. Эта метрика рассчитывается только для кейсов с assertions и не является универсальной оценкой точности всех таблиц.

Citation precision/recall проверяют соответствие source/page/table gold-разметке, но не доказывают семантическое следование предложения из цитируемого фрагмента. Отказы оцениваются отдельно: correct abstention rate, false-answer rate на кейсах без ответа и answerable-refusal rate на кейсах, где ответ должен быть найден.

Для итеративной настройки используй `dev`. `blind_test` запускай только после фиксации конфигурации, как независимую итоговую проверку. End-to-end прогон вызывает генерацию для каждого кейса и может расходовать Gemini API; запускай его осознанно.

## Методика развития

Каждое архитектурное изменение оформляй как эксперимент: требование и проблема → гипотеза → одно изменение → прогон на неизменном dev-наборе → сравнение метрик и latency/cost → проверка на blind_test после фиксации решения → оставить или откатить изменение.

Не внедряй Cross-Encoder, отдельную vector DB, новый OCR или framework только ради наличия технологии. Сначала сформулируй альтернативы и сравни их на подходящем наборе.

## Ограничения текущего прототипа

- PDF.js извлекает текстовый слой; сканированные страницы требуют отдельного OCR-механизма. Gemini multimodal extraction зависит от API и должна проходить контроль качества.
- Извлечение таблиц и рисунков не доказано как универсальное на произвольных научных PDF. Подпись к графику не равна извлечённым числовым данным графика.
- Gemini Embedding 2 — плотный embedding backend. Character-trigram fallback не следует называть нейросетевой семантической моделью.
- Gemini reranker — LLM-based reranking, не Cross-Encoder.
- Verifier проверяет отдельные признаки и ссылки, но не доказывает автоматически истинность каждого научного утверждения и связь значения с правильной строкой/столбцом/условием.
- Retrieval benchmark не равен end-to-end answer benchmark.
- Загрузку новых PDF нужно отдельно проверять на сохранение после перезапуска, переиндексацию, OCR, сложные таблицы и ссылки на исходные страницы.

Подробная инструкция по проверке — SUBMISSION_RUNBOOK.md. Сводка реализации и ограничений — FINAL_RESEARCH_REPORT.md.
