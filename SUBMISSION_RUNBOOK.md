# Runbook: установка, проверка и демонстрация

Инструкция относится к текущей TypeScript/React/Express версии репозитория. Старые команды Python и Ollama к этой версии не относятся.

## 1. Требования и установка

Требуется Node.js 20+ и npm.

```powershell
npm install
Copy-Item .env.example .env
```

Для генерации Gemini, плотных embeddings и Gemini multimodal extraction укажи GEMINI_API_KEY в локальном .env. Не добавляй .env в Git. Без ключа система работает в ограниченном режиме: BM25 + deterministic ranking; полноценная генерация и dense embeddings недоступны.

## 2. Проверки

```powershell
npm run lint
npm test
npm run build
npm run corpus:check
npm run benchmark:retrieval:dev
npm run benchmark:answers:dev
npm run benchmark:answers:controls
npm run smoke:test
# Только один раз после фиксации конфигурации:
npm run benchmark:retrieval:blind
npm run benchmark:answers:blind
```

Назначение:
- lint — TypeScript type-check через tsc --noEmit;
- test — unit-тесты retrieval, answer evaluator, OCR status, table assertions и atomic manifest persistence;
- build — production-сборка frontend через Vite;
- corpus:check — проверка PDF сигнатур, чтения PDF.js, числа страниц и текстовой плотности;
- benchmark:retrieval:dev — воспроизводимый Dev retrieval ablation, JSON сохраняется в reports/live_retrieval_benchmark_dev.json;
- benchmark:answers:dev — отдельная оценка end-to-end ответов, JSON сохраняется в reports/live_answer_benchmark_dev.json;
- benchmark:answers:controls — отдельная проверка diagnostic_controls, включая ожидаемые отказы.
- smoke:test — runtime/API smoke test, включая загрузку PDF, перезапуск сервера и удаление загруженного файла.

GitHub Actions дополнительно сохраняет артефакты corpus-audit-report, retrieval-benchmark-dev, answer-benchmark-dev и answer-benchmark-controls; также запускает runtime/API lifecycle smoke test. Последний полный успешный прогон — run #150: 17 unit tests, Dev/diagnostic benchmarks, runtime smoke и одноразовый Blind Test прошли. Последний подтверждённый corpus audit: 8/8 PDF, 130 страниц, нет пропущенных файлов и страниц, требующих OCR/low-text review.

## 3. Запуск приложения

Режим разработки:

```powershell
npm run dev
```

Production:

```powershell
npm run build
npm start
```

Открой адрес, который напечатает сервер. По умолчанию используется порт 3000.

## 4. Проверка API и интерфейса

Проверь:
- GET /api/health — состояние сервера, корпус и embeddings;
- GET /api/corpus — документы, страницы, таблицы и рисунки;
- POST /api/search — retrieval и фактически использованные backends;
- POST /api/answer — ответ с evidence и verification;
- POST /api/benchmark/run — retrieval benchmark;
- POST /api/benchmark/answers — end-to-end answer benchmark.

В интерфейсе открой Q&A, Search Lab, Corpus, Inspector и Benchmark. Для каждого сценария сохрани результат и ошибки; наличие кнопки не является доказательством, что сценарий проверен.

## 5. Retrieval и интерпретация

Основной retrieval:
- BM25 по clean EvidenceBlocks;
- Gemini Embedding 2 + RRF, если API настроен и покрытие dense embedding cache достаточно;
- если dense embeddings недоступны, локальный character-trigram fallback не смешивается с BM25, а hybrid-путь работает как BM25;
- deterministic multi-signal reranking включён по умолчанию после выигрыша на Dev ablation;
- Gemini LLM reranking — дополнительный необязательный режим.

Semantic-only benchmark при отсутствии Gemini может использовать character-trigram/subword TF-IDF. Это диагностический baseline, а не neural semantic retrieval.

Последний Dev ablation на 8 кейсах (без Gemini API):
- BM25-only: MRR@5 0.8125, nDCG@5 0.8616;
- semantic-only local trigram: MRR@5 0.5938, nDCG@5 0.6327;
- hybrid RRF без reranking: MRR@5 0.8125, nDCG@5 0.8616;
- hybrid + deterministic reranking: MRR@5 0.8750, nDCG@5 0.9077.

Эти числа относятся только к Dev retrieval и не являются end-to-end answer accuracy.

Последний answer benchmark (8 Dev-кейсов, extractive/no-Gemini режим): key fact coverage, numeric accuracy, unit preservation, citation precision/recall, gold-table citation rate, table response rate и row/column assertion accuracy — 1.00. Это детерминированные проверки по текущей gold-разметке, а не семантический judge. Diagnostic Controls: 2/2 ожидаемых отказа корректны, false-answer rate = 0. Один answerable diagnostic control пока имеет низкое покрытие и требует аудита.

Blind Test v2 уже выполнен один раз в GitHub Actions run #150. Не запускай его повторно и не используй эти семь кейсов для настройки. Результаты: retrieval MRR@5 0.5476 для BM25-only и 0.5000 для deterministic reranking; answer key-fact coverage 0.1786. Подробный анализ — в BLIND_TEST_ANALYSIS.md. Для следующего исследовательского цикла нужен новый Dev-набор и новый Blind Test v3.

## 6. Проверка новых документов и lifecycle

Выполни вручную:
1. Загрузить валидный PDF.
2. Проверить источник, страницы, текстовые блоки, таблицы, рисунки и предупреждения OCR.
3. Выполнить поиск и Q&A по загруженному документу.
4. Перезапустить сервер и проверить сохранность PDF и manifest.
5. Удалить пользовательский документ.
6. Убедиться, что PDF, metadata и evidence-блоки исчезли из корпуса и индексов.
7. Повторно загрузить файл и убедиться, что не появляются дубликаты.

Также отдельно проверить corrupt, encrypted, oversized, duplicate-name и multi-page PDF. Эти сценарии пока не считаются полностью закрытыми только по CI.

## 7. Ограничения извлечения

- PDF.js извлекает текстовый слой, но не выполняет OCR сканов.
- OCR через Gemini зависит от API и должен подтверждаться на сканах.
- Таблицы требуют проверки строк, столбцов, объединённых ячеек и единиц.
- Подпись к рисунку не равна извлечению осей, серий и числовых данных графика.
- Verifier проверяет отдельные признаки, но не доказывает автоматически каждое научное утверждение.

## 8. Перед демонстрацией

- [ ] npm run lint, npm test, npm run build завершились успешно.
- [ ] npm run corpus:check завершился со статусом OK.
- [ ] Приложение запускается на целевом окружении.
- [ ] Проверены Q&A, Search Lab, Corpus, Inspector и Benchmark.
- [ ] Проверена загрузка, перезапуск и удаление тестового PDF.
- [ ] Retrieval и answer metrics представлены отдельно.
- [ ] Blind Test запускается после фиксации конфигурации.
- [ ] Все численные выводы подтверждаются сохранёнными JSON-отчётами.
