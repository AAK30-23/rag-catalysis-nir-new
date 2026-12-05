# Протокол retrieval benchmark текущего приложения

## Назначение

Текущий benchmark находится в TypeScript-сервере: `server/evaluator.ts`. Он использует неизменяемый набор `evaluation_dataset_v2.json` и сравнивает поиск доказательных страниц для одних и тех же вопросов.

Это оценка retrieval, а не оценка правильности сгенерированного ответа. End-to-end качество ответов оценивается отдельно через `server/answerEvaluator.ts`.

## Доступные конфигурации в текущем коде

1. **BM25 raw (legacy)** — лексический поиск по старым чанкам без расширения запроса.
2. **BM25 overfitted (legacy)** — исторический BM25 с набором ручных правил расширения.
3. **BM25-only (clean)** — BM25 по тем же EvidenceBlocks, что используются гибридным поиском.
4. **Semantic-only (clean)** — semantic channel по тем же EvidenceBlocks без BM25. Если Gemini embeddings недоступны, это диагностический character-trigram fallback, а не neural semantic retrieval.
5. **Hybrid RRF** — объединение BM25 и Gemini dense semantic channel. Если плотные эмбеддинги не готовы или недоступны, основной hybrid-путь не подмешивает слабый trigram fallback и работает как BM25-only.
6. **Hybrid + deterministic reranking** — основной production-кандидат с дополнительными признаками (совпадение терминов/сущностей, тип блока, качество таблицы и т. д.). Он включён по умолчанию после выигрыша на Dev ablation; окончательное решение требует однократной проверки на Blind Test после фиксации конфигурации.

В основном hybrid semantic channel использует Gemini Embedding 2, если API настроен и покрытие кэша достигает установленного порога. Если dense backend недоступен, основной путь не сливает с BM25 локальную character-trigram близость, а отключает semantic channel и использует BM25. Отдельный semantic-only baseline всё ещё запускает character-trigram/subword TF-IDF для диагностического сравнения. Это не нейросетевая семантическая модель. Отчёт отдельно фиксирует backend hybrid-пути и semantic-only baseline.

Опциональный Gemini LLM-reranker доступен в интерактивном поиске, но текущий live retrieval benchmark намеренно его не включает: это сохраняет воспроизводимость и исключает вариативность внешней генерации из основного сравнения.

Все четыре clean-варианта используют одинаковый корпус EvidenceBlocks, запросы, candidate budget и gold-разметку. Параметры переключают только каналы и этап deterministic reranking. Семантические query embeddings кэшируются в рамках процесса, чтобы повторные варианты одного вопроса не создавали повторные запросы к API. Benchmark отдельно фиксирует backend hybrid-пути и semantic-only baseline. Dev-прогон выполнен в CI на 8 кейсах; актуальный успешный прогон — workflow run #150, JSON-артефакт сохраняется в GitHub Actions.

## Метрики

Для каждой answerable-задачи рассчитываются:
- Success@1, @3, @5, @10;
- MRR@5;
- nDCG@5.

Дублирующиеся страницы удаляются с сохранением первого ранга. Эталонные страницы сравниваются по паре `source_id + page_pdf`.

Для кейсов с gold_tables дополнительно считается отдельный табличный retrieval: Hit@1, Hit@3 и MRR.

Контрольные abstention-кейсы перечисляются отдельно. Retrieval benchmark сам по себе не оценивает корректность отказа.

## Разбиение датасета

Текущий `evaluation_dataset_v2.json` содержит:
- 8 Dev;
- 7 Blind Test;
- 3 Diagnostic Controls, включая 2 ожидаемых отказа.

Используй Dev для итеративной разработки. Blind Test запускай только после фиксации алгоритма и параметров. Gold-разметка должна быть проверена по оригинальному PDF, а не только по автоматически извлечённому тексту.

## Запуск

В PowerShell из корня репозитория:

```powershell
npm install
npm run lint
npm test
npm run build
npm run dev
```

В интерфейсе открой вкладку «Бенчмарк» и запусти retrieval benchmark. API endpoint: `POST /api/benchmark/run`. Для воспроизводимого локального Dev-прогона без UI используй `npm run benchmark:retrieval:dev`; JSON сохраняется в `reports/live_retrieval_benchmark_dev.json`.

Для оценки сгенерированных ответов используется отдельный endpoint `POST /api/benchmark/answers` и CLI-команда `npm run benchmark:answers:dev`. Diagnostic abstention cases запускаются через `npm run benchmark:answers:controls`.

## Ограничения текущих результатов

- Все восемь оригинальных PDF проходят автоматический PDF.js corpus audit; точность извлечения каждого содержимого всё ещё требует выборочной ручной проверки.
- Эталонные страницы в датасете требуют независимого аудита по PDF.
- Сравнение включает исторический overfitted baseline, поэтому его нельзя трактовать как универсальную альтернативу.
- Dev ablation измерена на 8 кейсах, но этого недостаточно для обобщения. Gemini dense backend не был активен в CI; его влияние ещё нужно проверить с API ключом.
- Метрики поиска не доказывают корректность чисел, единиц, табличных связей или научных выводов.
- Результаты зависят от состава текущего корпуса и не доказывают превосходство метода на всех научных PDF.

## Следующий обязательный эксперимент

После фиксации текущей конфигурации выполнить `npm run benchmark:retrieval:blind` и `npm run benchmark:answers:blind` один раз и сохранить отчёты. В GitHub Actions запуск защищён маркером `[run-blind-test]` в сообщении коммита; не повторять после просмотра результатов. Отдельно запустить benchmark с настроенным Gemini Embedding 2, чтобы измерить настоящий dense semantic channel и сравнить его с BM25. LLM reranking можно исследовать отдельно как недетерминированный/платный эксперимент, но он не входит в основной воспроизводимый ablation. Не подбирать параметры по Blind Test.
