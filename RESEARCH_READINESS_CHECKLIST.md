# Research readiness checklist

**Дата актуализации:** 8 декабря 2026 года  
**Источник статуса:** актуальный `main`, CI #456 и сохранённые отчёты. Статус подтверждается выполненными шагами, а не наличием только скриптов или описаний.

## Сводный статус

| Направление | Статус | Подтверждение и оставшиеся действия |
|---|---|---|
| TypeScript, unit tests, frontend build | <span style="color:green">PASS</span> | GitHub Actions #471 завершился успешно на последнем коммите: `npm run lint`, `npm test` (30/30, 0 failures), `npm run build`, PDF render/scan fixture, corpus audit, Dev v3 и legacy benchmarks — без ошибок. Новый тест citation recall по уникальным страницам прошёл. |
| PDF renderer и raster-only fixture | <span style="color:green">PASS</span> | В workflow установлены `poppler-utils` и `python3-pil`. В CI #456 прошли рендер контрольных страниц, создание image-only PDF и проверка его scan detection. |
| Корпус A01–A11 | <span style="color:green">PASS по инвентаризации и текстовому слою</span> | 11 PDF, 165 страниц, 946 EvidenceBlocks. Наличие и извлечение текста проходят автоматические проверки. Это не означает, что каждая страница каждой статьи прошла отдельную ручную проверку OCR. |
| Загрузка PDF и lifecycle | <span style="color:green">PASS</span> | Smoke/unit проверки прошли: сигнатура и целостность PDF, corrupt/oversized rejection, SHA-256 deduplication, атомарное сохранение манифеста, перезапуск и удаление. |
| Структурированные таблицы | <span style="color:green">PASS в аудированном объёме</span> | Семь таблиц A09–A11, 237 ячеек визуально сравнены с оригинальными PDF (`reports/table_validation_log.md`). Это не аудит всех таблиц корпуса. |
| Row × Column assertions Dev v3 | <span style="color:green">PASS по структуре и выполненным assertions</span> | 22 assertions в 11 кейсах Dev v3. Включены D3-24: Table 3, 5.0 LPM и Table 4, 1% Pt/Al2O3. Последний экспериментальный CI пересчитал accuracy: **81.8%**. Метрика применима только к аннотированным ячейкам. |
| Графики | PARTIAL / PROVISIONAL | Существуют предварительные транскрипции A11 Fig. 11–12 и A10 Fig. 13. Аудитор фильтрует PDF page и точное x, требует 5 контрольных точек A11 в пределах ±2 п.п. Gemini chart-audit report пока не создан; извлечение и калибровка остаются незавершёнными. |
| OCR | ONE-PAGE GEMINI SMOKE PASS; GENERALIZATION PENDING | `reports/gemini_ocr_scan_audit.json`: одна растровая страница A10, 1576 символов, контрольные токены 548, 0.25, H2. Подтверждён один пример, но не качество на широком спектре деградированных/перекошенных/рукописных сканов. |
| Retrieval Dev v3 | <span style="color:green">OFFLINE PASS</span>; CLOUD DENSE PENDING | CI #456: deterministic reranking — scoped S@1 70.8%, S@3 95.8%, S@10 100%, MRR@5 0.8333, nDCG@5 0.8713. Semantic baseline — локальный TF-IDF, не Gemini Embedding 2. |
| End-to-end answers Dev v3 | <span style="color:green">OFFLINE PASS</span>; CLOUD LLM PENDING | CI #456: Clean Hybrid с таблицами — key-fact token coverage 73.5%, numeric token coverage 84.2%, strict key-fact coverage 20.1%, citation precision/recall 79.2%/79.2%, gold tables cited 90.9%, row×column assertion accuracy 81.8%, abstention accuracy 100% на 4 controls. Отдельный answer baseline: 15/24 полных ответов (62.5%). Token coverage не является семантической гарантией правильности ответа. |
| Gemini Embedding 2 | IMPLEMENTED; NOT MEASURED | Клиент настроен на `gemini-embedding-2` с размерностью 768; построитель требует фактически измеренные 768 значений и полное покрытие. В репозитории нет подтверждённого отчёта 946/946 и облачных retrieval-метрик. |
| Blind Test v2 | FROZEN HISTORICAL | Исторический blind-набор использован однократно; результаты сохранены в `BLIND_TEST_ANALYSIS.md`. Не использовать для настройки. |
| Blind Test v3.1 | FROZEN; EXECUTED ONCE | GitHub Actions #461 завершился успешно: retrieval и answer benchmark завершены, оба отчёта сохранены. Leakage guard: 0 пересечений с Audited v2/Dev v3. Retrieval: best local subword TF-IDF MRR@5 0.4950/nDCG@5 0.5948; deterministic reranker и BM25 EvidenceBlocks — MRR@5 0.4667. Answers: key-fact token coverage 50%, strict complete rate 30%, numeric token accuracy 64.71%, abstention accuracy 2/2. Strict unique-gold-page citation recall после исправления агрегирования — 30%. Backend local extractive, Gemini cache 0/946. Набор использует тот же корпус, поэтому это page/question hold-out, не unseen-publications test. Не запускать повторно. Подробности: `reports/blind_v3_1_results_audit.md`. |

## Последние подтверждённые Dev v3 измерения

Экспериментальный отчёт: `reports/experiments_dev_v3_summary.md`, generated 2026-12-08T17:21:38Z, CI #456.

- Корпус: A01–A11, 165 страниц, 946 evidence blocks.
- Execution: offline, `GEMINI_API_KEY` не задан; Gemini cache 0/946; semantic backend `local_subword_tfidf`.
- Clean Hybrid full: 73.5% key-fact token coverage, 84.2% numeric token coverage, 20.1% strict key-fact coverage, 81.8% row×column assertion accuracy, 79.2% citation precision и recall, 90.9% gold-table citation rate, 100% abstention accuracy.
- Answer baseline: 15/24 полных ответов (62.5%); 73.49% key-fact token coverage; 84.21% numeric token coverage; 4/4 корректных abstentions; все 24 ответа с цитатами имели ссылки на выбранные evidence-блоки. Generation backend — local extractive fallback; LLM judge выключен.
- Retrieval: deterministic reranking на scoped Dev v3 — S@1 70.8%, S@3 95.8%, S@10 100%, MRR@5 0.8333, nDCG@5 0.8713.
- RRF с локальным TF-IDF fallback в проверенных весах 1:1, 3.2:0.8 и 5:1 не превзошёл BM25-only.
- Vector scan измерял local sparse fallback (N=946, D=0); это не dense Gemini index и не vector database.

## Оставшиеся этапы

1. Провести ручную финальную ревизию всех 12 Blind v3.1 per-case ответов и доказательств. Строгие показатели и известная поправка citation recall уже внесены в `reports/blind_v3_1_results_audit.md`; датасет не перезапускать.
2. Citation-recall aggregation исправлен для будущих benchmark-версий: recall считается по уникальным gold pages, а повторные ссылки не увеличивают его. Unit test на дублирующиеся ссылки прошёл в CI #471. Для Blind v3.1 сохраняется post-hoc corrected strict recall 30%; исходный artifact остаётся неизменённым для трассируемости.
3. С отдельного разрешения владельца API выполнить workflow `Gemini Dev v3 Experiments` с `GEMINI_API_KEY`: построение 768-мерного индекса 946/946, сравнение BM25/Dense/Hybrid, облачный answer benchmark и LLM-as-a-judge. Этот workflow расходует API credits, поэтому не запускается без соответствующего разрешения.
4. Выполнить Gemini chart audit после улучшения/подтверждения extraction quality. Текущие графические значения остаются provisional.
5. Для исследования переносимости на новые публикации создать отдельный document-level hold-out из статей, которых нет в A01–A11.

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

Команды Blind v3.1 не относятся к циклу обычной отладки. Их запускают один раз на неизменяемой конфигурации.
