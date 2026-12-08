# Research readiness checklist

**Дата актуализации:** 8 декабря 2026 года  
**Источник статуса:** содержимое `main`, сохранённые отчёты и GitHub Actions. Статус не повышается на основании только добавленного скрипта или декларации в README.

## Сводный статус

| Направление | Статус | Подтверждение и оставшиеся действия |
|---|---|---|
| TypeScript, unit tests, frontend build | <span style="color:green">PASS в проверенных шагах</span> | В GitHub Actions #437 на текущей серии изменений `npm run lint`, `npm test` (29/29, 0 failures) и `npm run build` завершились успешно. Полный workflow на момент последней проверки ещё выполнял аудит корпуса; окончательный зелёный статус всего CI фиксируется только после завершения всех шагов. |
| PDF renderer в GitHub Actions | FIX APPLIED; RUN VERIFYING | Перед рендерингом добавлена установка `poppler-utils`, предоставляющего `pdftoppm`. Нужно подтвердить успешные шаги render, scan fixture и оставшиеся проверки в полном CI. |
| Корпус A01–A11 | PASS по инвентаризации и текстовому слою | 11 PDF, 165 страниц; проверки наличия/читаемости проходят. Отчёт `reports/corpus_ingestion_audit.json` не является доказательством полноты визуального OCR. |
| Загрузка PDF и lifecycle | PASS в smoke/unit проверках | Проверяются сигнатура, повреждённые/слишком большие PDF, SHA-256-дубликаты, атомарность манифеста, перезапуск и удаление. |
| Структурированные таблицы | PASS в ограниченном аудированном объёме | Семь таблиц A09–A11, 237 ячеек визуально сравнены с оригинальными PDF (`reports/table_validation_log.md`). Это не эквивалентно аудиту всех таблиц корпуса. |
| Row × Column assertions Dev v3 | STRUCTURALLY TESTED | 20 assertions в 10 кейсах Dev v3; тест проверяет, что assertion ссылается на gold table и содержит строку, заголовок столбца и значение. D3-24 имеет две gold-table ссылки, но пока не имеет row×column assertions. Структурный тест не подменяет визуальную проверку источника. |
| Графики | PARTIAL / PROVISIONAL | Существуют предварительные транскрипции A11 Fig. 11–12 и A10 Fig. 13. Аудитор исправлен: использует PDF p.11, точное сопоставление x и требует все 5 контрольных точек A11 в пределах ±2 п.п. Реальный Gemini chart-audit report пока не сохранён. |
| OCR | ONE-PAGE GEMINI SMOKE PASS; GENERALIZATION PENDING | `reports/gemini_ocr_scan_audit.json` подтверждает распознавание одной растровой страницы A10: 1576 символов, контрольные токены 548, 0.25, H2. Это не оценка качества на разных сканерах, перекосах, шуме или рукописном материале. |
| Retrieval Dev v3 | OFFLINE PASS; CLOUD DENSE PENDING | Офлайн retrieval абляции сохранены в `reports/experiments_dev_v3_summary.md`. Лучший локальный режим — deterministic reranking: scoped S@1 70.8%, S@3 95.8%, S@10 100%, MRR@5 0.8333. Семантический канал — локальный TF-IDF fallback, не Gemini Embedding 2. |
| End-to-end answers Dev v3 | OFFLINE PASS; CLOUD LLM PENDING | Clean Hybrid с таблицами: key-fact token coverage 73.5%, numeric token coverage 84.2%, strict key-fact coverage 20.1%, citation precision/recall 79.2%/79.2%, gold tables cited 90.9%, row×column assertion accuracy 90.0%, abstention accuracy 100% на 4 controls. Токенное покрытие не следует трактовать как семантическую точность полных ответов. |
| Gemini Embedding 2 | IMPLEMENTED; NOT MEASURED | Клиент настроен на `gemini-embedding-2` с размерностью 768; скрипт построения требует фактически измеренные 768 значений и полное покрытие. В репозитории пока нет подтверждённого `gemini_embedding2_corpus_audit.json` на 946/946 и облачного retrieval-отчёта. |
| Blind Test v2 | FROZEN HISTORICAL | Исторический blind-набор использован однократно; его результаты сохранены в `BLIND_TEST_ANALYSIS.md`. Не использовать для настройки. |
| Blind Test v3.1 | FROZEN CANDIDATE; ONE-TIME RUN PENDING | 10 answerable + 2 abstention controls. Новые эталонные страницы не пересекаются со страницами Audited v2/Dev v3; точные вопросы и key facts дополнительно проверяются leakage guard. Автотест изоляции и тест на обнаружение искусственных пересечений добавлены. Отчёты retrieval/answer появятся только после однократного финального CI запуска. Набор использует тот же корпус документов и не является внешним набором новых публикаций. |

## Что подтверждено измерениями

Последний сохранённый offline experiment report: `reports/experiments_dev_v3_summary.md`.

- Корпус: A01–A11, 165 страниц, 946 EvidenceBlocks.
- В офлайн-запуске: Gemini API не настроен, кэш векторов Gemini 0/946, semantic backend `local_subword_tfidf`.
- Clean Hybrid full: 73.5% key-fact token coverage, 84.2% numeric token coverage, 20.1% strict key-fact coverage, 79.2% citation precision и recall, 90.9% gold-table citation rate.
- Retrieval с source-intent scoping: deterministic reranking S@1=70.8%, S@3=95.8%, S@10=100%, MRR@5=0.8333, nDCG@5=0.8713.
- Простое смешивание BM25 и слабого локального TF-IDF в проверенных RRF-весах 1:1, 3.2:0.8 и 5:1 не превзошло BM25-only.
- Успешный OCR smoke test ограничен одной искусственно растеризованной страницей реальной научной публикации.

## Рекомендуемый порядок завершения

1. Дождаться успешного полного GitHub Actions после установки Poppler: PDF render, scan fixture, corpus audit, Dev v3 benchmarks, scientific experiments и upload artifacts.
2. Зафиксировать финальную конфигурацию Dev v3 и выполнить одноразовый офлайн Blind v3.1 retrieval + answer benchmark. Не использовать результаты blind для последующей настройки.
3. Отдельно с разрешения владельца API выполнить workflow `Gemini Dev v3 Experiments` с `GEMINI_API_KEY`: построение 768-мерного индекса 946/946 и облачные retrieval/answer замеры. Этот workflow расходует API credits; он не запускается автоматически.
4. Для проверки облачной конфигурации после настройки понадобится новый независимый blind-набор или отдельный заранее определённый протокол. Нельзя перенастраивать систему по результатам Blind v3.1, а затем объявлять тот же тест независимой проверкой новой конфигурации.

## Повторяемые команды без API

```bash
npm run lint
npm test
npm run build
npm run corpus:check
npm run smoke:test
npm run audit:corpus
npm run benchmark:retrieval:dev:v3
npm run benchmark:answers:dev:v3
npm run experiments:dev:v3
```

Одноразовые команды Blind v3.1 не относятся к циклу обычной отладки. Они запускаются только на зафиксированной конфигурации и не должны повторяться после просмотра результатов.
