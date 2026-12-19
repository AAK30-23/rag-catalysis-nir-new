# Runbook: установка, проверка и демонстрация

Актуальная версия — TypeScript / React 19 / Express, RAG по научным PDF. Корпус: **A01–A16, 16 PDF, 223 страницы**. Измеренные Dev v3 результаты относятся к A01–A11. Независимые Blind v3.2 и v3.3 завершены. Blind v3.3 CI #702 сохранил оба benchmark-артефакта; retrieval использовал локальный subword-TF-IDF (query-time Gemini dense backend disabled), answer benchmark был смешанным: 35/40 fallback на `gemini-3.5-flash-lite` из-за дневной квоты.

## 1. Установка и окружение

Требуется Node.js 22+ и npm. В Linux для рендеринга страниц нужны `poppler-utils` и `python3-pil`.

```bash
npm install
cp .env.example .env
```

Для облачной генерации, эмбеддингов, OCR и оцифровки графиков задайте `GEMINI_API_KEY` в локальном `.env` или GitHub Actions Secrets. Не коммитьте `.env` и не помещайте ключ в отчёты или скриншоты.

Без ключа доступен локальный диагностический режим, но он не эквивалентен облачному benchmark с Gemini Embedding 2.

## 2. Проверка перед демонстрацией

```bash
npm run lint
npm test
npm run build
npm run corpus:check
npm run smoke:test
```

Ожидается: type-check без ошибок, unit/integration tests пройдены, production build собран, корпус из 16 PDF / 223 страниц проходит проверку, API/PDF lifecycle smoke test завершается успешно.

Дополнительные исследовательские проверки:

```bash
npm run audit:corpus
npm run audit:evaluation:isolation
npm run audit:isolation:blind:v3_2
npm run audit:isolation:blind:v3_3
npm run audit:gold-table-coverage
npm run audit:bootstrap:dev:v3
npm run benchmark:retrieval:dev:v3
npm run benchmark:answers:dev:v3
npm run experiments:dev:v3
```

Не запускайте замороженные Blind v3.2/v3.3 повторно для настройки параметров. Для итераций используйте Dev v3 или новый holdout.

## 3. Запуск веб-приложения

```bash
npm run dev
```

Откройте `http://localhost:3000`.

Production-проверка:

```bash
npm run build
npm start
```

Основные API:
- `GET /api/health` — состояние сервера, корпуса и эмбеддингов;
- `GET /api/corpus` — документы, страницы, таблицы и подписи;
- `POST /api/search` — поиск и сравнение retrieval-режимов;
- `POST /api/answer` — ответ с источниками и верификацией;
- `POST /api/ingest/pdf` — загрузка нового PDF;
- `POST /api/corpus/document/:sourceId/extract-charts` — извлечение точек с графиков.

## 4. Результаты и экспериментальные условия

### Dev v3 (24 retrieval cases; A01–A11)

Hybrid + deterministic reranking: Success@1 70.8%, Success@3 95.8%, Success@10 100%, MRR@5 0.8333, nDCG@5 0.8669. Парный bootstrap CI разности MRR с BM25 включает ноль; не утверждать статистически доказанное превосходство.

Cloud answer Dev v3: numeric token coverage 89.47% (85/95), judge faithfulness 23/24, complete answers 11/24. Offline Clean Hybrid v2: key-fact coverage 73.5%, numeric coverage 84.2%, Row×Column accuracy 90.0%, abstention 4/4.

### Blind v3.2 (frozen; workflow #678)

40 cases: 30 answerable + 10 abstention controls; embedding cache 1515/1515. Retrieval на 30 answerable cases:
- BM25 MRR@5 0.5567;
- Gemini semantic-only MRR@5 0.7306 (Success@1/@3/@10 = 53.33% / 90.0% / 100%);
- Hybrid RRF MRR@5 0.6750;
- Hybrid + deterministic rerank MRR@5 0.6344.

Answer benchmark:
- key-fact token coverage 59.55%, strict coverage 8.72%;
- complete answers 13/30 (43.33%);
- citation precision 45.76%, recall 56.67%;
- correct abstentions 7/10 (70%);
- table assertion accuracy 3/3 only on applicable cases.

Важное ограничение: 36/40 cases использовали fallback `gemini-3.5-flash-lite`, четыре завершились детерминированными gate-решениями; semantic judge отключён. Это mixed-backend diagnostic run, не чистая оценка одной модели.

### Blind v3.3 (frozen; measured in CI #702)

40 cases (30 answerable + 10 abstention controls), пять предметных групп, A12–A16. Структурный аудит и визуальная проверка gold pages завершены. Первая попытка CI #688 остановилась из-за allowlist; исправление прошло в CI #697. Повторный запуск CI #702 завершился успешно, retrieval- и answer-артефакты сохранены. Retrieval использовал local subword TF-IDF, поскольку `semantic_backend=disabled`, несмотря на полный cache 1515/1515. Answer benchmark: 2 случая `gemini-4-hydrogen`, 35 fallback `gemini-3.5-flash-lite` из-за дневной квоты, 3 deterministic gates; semantic judge off. Не трактовать результаты как чистый Gemini Embedding 2 / single-model benchmark. Ключевые метрики: retrieval hybrid RRF S@10=100%, MRR@5=0,8750, gold-table Hit@1=3/3; answer key-fact coverage=32,26%, complete=9/30 (30%), citation P/R=88,89%/93,33%, abstention=5/10 (50%).
- `retrieval-benchmark-blind-v3.3`
- `answer-benchmark-blind-v3.3`

Зафиксировать backend, embedding coverage, fallback, sample sizes и метрики. Не менять frozen dataset и не подбирать параметры по v3.3.

## 5. Ручной сценарий демонстрации (5–7 минут)

1. **Показать корпус:** открыть список документов, объяснить, что реестр содержит 16 PDF; измеренный Dev v3 subset — A01–A11.
2. **Поиск:** задать вопрос о диапазоне условий/конверсии в одной из статей; сравнить BM25 и hybrid, открыть найденный фрагмент и страницу PDF.
3. **Проверка источника:** показать citation/source page, evidence block и то, как число связано с единицей и условиями эксперимента.
4. **Таблица:** открыть структурированную таблицу, показать заголовки и выбранную ячейку; пояснить, почему поиск только по тексту может потерять связь строки и столбца.
5. **Ответ:** показать генерацию и verifier; обратить внимание на supported/unsupported claims и неполноту ответа.
6. **Отказ:** задать вопрос о параметре, который в выбранных источниках не исследовался; система должна воздержаться от неподтверждённого ответа.
7. **Ограничения:** кратко показать benchmark metrics и сказать, что retrieval, completeness, citation precision/recall и abstention оцениваются отдельно.

## 6. Безопасность и воспроизводимость

- Не показывайте API-ключ в терминале, файлах, презентации или записи экрана.
- Не представляйте Blind v3.1 как независимый holdout.
- Не смешивайте локальный extractive baseline и облачную генерацию.
- Указывайте фактически использованные модели и fallback-долю.
- Все числовые утверждения в ответах проверяйте по исходной PDF-странице.
