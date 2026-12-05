# Исследовательский отчёт: Catalysis RAG Workbench

## 1. Цель работы

Создание и экспериментальная оптимизация гибридной Retrieval-Augmented Generation (RAG) системы для поиска и формирования ответов по научно-техническим документам в области катализа и химической технологии.

Проект охватывает выбор программного конвейера, извлечение содержимого PDF, OCR при необходимости, работу с таблицами и рисунками, лексический и семантический поиск, объединение каналов, reranking, формирование ответа, веб-интерфейс и автоматическую оценку на фиксированном наборе задач.

## 2. Текущая реализация

Веб-приложение построено на React, TypeScript, Vite, Node.js и Express.

| Этап | Реализация | Ограничение |
|---|---|---|
| Интерфейс | React + TypeScript + Vite | Требуется ручной runtime smoke test |
| Сервер | Node.js + Express | Требуется проверка развёртывания в целевом окружении |
| PDF | PDF.js text layer | Сам по себе не распознаёт сканы |
| Плотные embeddings | Gemini Embedding 2 при настроенном API и достаточном покрытии кэша | В CI без API ключа этот backend не активен |
| Лексический retrieval | BM25 | Параметры подтверждаются на фиксированном наборе |
| Local fallback | Character-trigram/subword TF-IDF для диагностического semantic-only baseline | Это не нейросетевой embedding |
| Hybrid fusion | RRF для BM25 + доступного Gemini dense semantic channel | При недоступном dense backend система не подмешивает слабый trigram fallback и использует BM25 |
| Reranking | Deterministic multi-signal scoring включён по умолчанию после выигрыша на Dev; Gemini LLM reranker опционален | LLM reranker не является Cross-Encoder |
| Evidence | Текстовые блоки, структурированные таблицы, подписи к рисункам | Универсальность извлечения таблиц и графиков не доказана |
| Verifier | Проверка ссылок, страниц, таблиц, чисел и отдельных признаков согласованности | Не доказывает полную истинность каждого утверждения |
| Evaluation | Retrieval benchmark и отдельный answer benchmark | Retrieval-метрики не являются end-to-end точностью ответов |

## 3. Корпус и датасет

В sources_manifest.csv описаны источники A01–A08. Все восемь оригинальных PDF находятся в corpus/data/pdf/. Автоматическая проверка PDF.js в CI подтвердила 8/8 читаемых файлов, отсутствие пропусков и отсутствие страниц без текстового слоя или с низкой плотностью текста. Общий объём корпуса — 130 PDF-страниц.

Файл evaluation_dataset_v2.json содержит 18 кейсов:
- 8 Dev;
- 7 Blind Test;
- 3 Diagnostic Controls, включая 2 кейса с ожидаемым отказом.

Gold-разметка включает ожидаемые страницы, таблицы и ключевые факты. Перед итоговыми научными выводами она должна быть независимо сверена с оригинальными PDF. Наличие записи в датасете само по себе не доказывает корректность разметки.

## 4. Результаты retrieval ablation на Dev

В CI выполнен воспроизводимый Dev benchmark на 8 answerable-кейсах. В этом прогоне Gemini API не был настроен, поэтому hybrid semantic backend был disabled; основной hybrid-путь использовал BM25 без слабого локального trigram fusion; отдельный semantic-only baseline использовал local_subword_tfidf.

| Метод | Success@1 | Success@3 | Success@5 | Success@10 | MRR@5 | nDCG@5 |
|---|---:|---:|---:|---:|---:|---:|
| BM25 raw (legacy) | 0.375 | 0.875 | 1.000 | 1.000 | 0.6292 | 0.7225 |
| BM25 overfitted (legacy) | 0.625 | 0.750 | 1.000 | 1.000 | 0.7438 | 0.8061 |
| BM25-only (clean evidence blocks) | 0.625 | 1.000 | 1.000 | 1.000 | 0.8125 | 0.8616 |
| Semantic-only (local trigram fallback) | 0.500 | 0.625 | 0.750 | 0.875 | 0.5938 | 0.6327 |
| Hybrid RRF без reranking | 0.625 | 1.000 | 1.000 | 1.000 | 0.8125 | 0.8616 |
| Hybrid + deterministic reranking | **0.750** | **1.000** | **1.000** | **1.000** | **0.8750** | **0.9077** |

Для таблиц в том же Dev-прогоне: 7 кейсов с gold_tables, Hit@1 = 0.7143, Hit@3 = 0.8571, MRR = 0.7857.

Интерпретация:
1. Локальный trigram fallback не следует выдавать за нейросетевую семантику: его semantic-only результаты заметно слабее BM25.
2. Подмешивание локального trigram-сигнала в hybrid ухудшало ранжирование в первом эксперименте. Поэтому при недоступности Gemini dense embeddings основной hybrid-путь отключает этот fallback и остаётся на BM25.
3. После исправления fallback deterministic reranking повысил MRR@5 с 0.8125 до 0.8750 и nDCG@5 с 0.8616 до 0.9077 на Dev; он включён в основной pipeline.
4. Это результат на восьми Dev-кейсах, а не доказательство превосходства на произвольных документах. Blind Test ещё не запускался и должен использоваться один раз после фиксации конфигурации.
5. CI-прогон не проверяет Gemini Embedding 2, поскольку API ключ не передавался. Эффект настоящего dense semantic retrieval ещё нужно измерить отдельно.

### Одноразовый Blind Test v2

После фиксации конфигурации выполнен один независимый прогон на 7 кейсах. Результат хуже Dev:

| Метод | Success@5 | MRR@5 | nDCG@5 |
|---|---:|---:|---:|
| BM25-only clean | 0.8571 | 0.5476 | 0.4859 |
| Hybrid + deterministic reranking | 0.7143 | 0.5000 | 0.4145 |

Детерминированный reranker, улучшивший Dev, не обобщился на Blind Test. Gemini dense backend был отключён, поэтому это сравнение BM25 и текущего локального fallback/ранжирования, а не проверка Gemini embeddings.

Blind Test v2 зафиксирован и не используется для настройки. Полный анализ: BLIND_TEST_ANALYSIS.md. Отдельный answer benchmark и runtime lifecycle smoke test добавлены в CI; их первые результаты нужно интерпретировать отдельно от retrieval.

## 5. Оценка ответов и evidence

Отдельный answer benchmark проверяет покрытие key facts, точность числовых фактов и единиц, citation precision/recall, ссылки на gold tables, наличие табличного ответа и корректность abstention на контрольных кейсах.

Для T02, T03, T07, T09 и T10 добавлены row/column-level table assertions. Они проверяют наличие значения в ожидаемой строке и под ожидаемым заголовком столбца. Это не является универсальной оценкой всех таблиц: T08, T12, merged cells, многостраничные таблицы и другие макеты требуют дальнейшего независимого аудита.

Dev answer benchmark в CI run #136 выполнен на 8 answerable-кейсах в extractive-режиме без Gemini API:

| Метрика | Результат |
|---|---:|
| Key fact coverage | 1.000 |
| Numeric fact accuracy | 1.000 |
| Unit preservation | 1.000 |
| Citation precision / recall | 1.000 / 1.000 |
| Gold table citation rate | 1.000 |
| Table response rate | 1.000 |
| Row/column table assertion accuracy (аннотированные кейсы) | 1.000 |

Отдельный прогон Diagnostic Controls: 2/2 ожидаемых отказа корректны, false-answer rate = 0; один answerable control кейс имеет низкое покрытие фактов и требует отдельного аудита.

Эти 100% относятся к автоматическому сопоставлению ответа с текущими key_facts и gold-ссылками в восьми Dev-кейсах. Это не LLM-as-a-judge, не семантическое доказательство entailment и не результат на новых документах.

На одноразовом Blind Test v2 (7 кейсов) answer benchmark показал key-fact coverage 0.1786, numeric accuracy 0.1667, unit preservation 0, citation precision 0.2857, citation recall 0.1667, gold-table citation rate 0.3333 и table response rate 0.6667. Только T09 прошёл полные проверки. Это подтверждает, что текущие Dev-результаты не переносятся на новые вопросы.

Детерминированные проверки key facts не доказывают семантическое следование каждого предложения из процитированного фрагмента. Для этого нужен отдельный аудит groundedness и unsupported claims.

## 6. Неполные направления

- OCR: статус страниц detected / processed / unresolved учитывается честно. Текущая OCR-обработка опирается на Gemini multimodal; независимый OCR engine не прошёл проверку на репрезентативном наборе сканов.
- Таблицы: row/column assertions покрывают только часть кейсов. Универсальная точность извлечения не доказана.
- Графики: извлечение подписей теперь сохраняет до трёх строк продолжения и покрыто regression test. Оси, единицы, серии и числовые точки/кривые всё ещё не извлекаются надёжно.
- Lifecycle: CI smoke test подтверждает upload → index → search/Q&A → restart → persistence → delete и отклонение PDF с неверной сигнатурой. Повторная индексация без дубликатов и отдельные edge cases ещё требуют проверки.
- Runtime UI: CI проверяет TypeScript, 17 unit tests, frontend build, PDF corpus audit, API/upload lifecycle smoke test, Dev retrieval/answer benchmarks и diagnostic abstention. Он не заменяет ручной smoke test всех экранов в пользовательском окружении.
- Blind Test: не запускался после последней настройки retrieval.

## 7. Принцип принятия архитектурных решений

Выбор LangChain, отдельной векторной базы, OCR, Cross-Encoder или другого инструмента не делается ради самого наличия технологии. Для каждого варианта формулируется гипотеза, задаётся сопоставимый эксперимент и измеряется эффект. Решение принимается по качеству, воспроизводимости, задержке и стоимости.

## 8. Корректный статус продукта

Текущая версия — технически работающий исследовательский веб-прототип с корпусом из восьми оригинальных PDF, BM25/hybrid retrieval, deterministic reranking, evidence-модулями, воспроизводимыми benchmark runners и API lifecycle smoke test. GitHub Actions run #150 прошёл полностью: 18 unit tests, TypeScript, frontend build, PDF audit, runtime smoke, Dev retrieval/answer, diagnostic abstention и одноразовый Blind Test. Однако Blind Test v2 показал низкое обобщение: продукт пока нельзя представлять как высококачественную или готовую к промышленному использованию RAG-систему.

Нельзя пока заявлять, что система полностью завершена, универсально извлекает графики и таблицы или доказала высокую end-to-end точность ответов. Для такого вывода остаются независимый Blind Test, проверка Gemini dense embeddings, полноценный аудит таблиц и графиков, OCR-тесты и lifecycle/runtime smoke tests.
