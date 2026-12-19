# Catalysis RAG Workbench

Исследовательская RAG-система и веб-приложение для поиска и проверки информации в научных PDF по каталитическому сжиганию водорода, отходящим газам твердооксидных топливных элементов (SOFC off-gas) и смежным процессам.

**Текущий статус:** основной программный контур и routine CI проверены; реестр содержит **16 PDF (A01–A16), 223 страницы**. Измерения Dev v3 относятся к исходному подкорпусу A01–A11 (24 retrieval-кейса и отдельные answer experiments). Blind v3.2 — независимый holdout на 40 кейсов — имеет завершённые retrieval- и answer-артефакты. Blind v3.3 заморожен, прошёл аудит изоляции и измерен в CI #702 (оба артефакта сохранены). Retrieval: BM25/hybrid/local semantic Success@10 = 100%; hybrid RRF MRR@5 = 0,8750; gold-table Hit@1 = 3/3. Важно: query-time Gemini dense backend не активировался (`semantic_backend=disabled`), поэтому semantic-only был локальным subword-TF-IDF. Answer: 9/30 полных ответов (30%), key-fact coverage 32,26%, корректные отказы 5/10 (50%); 35/40 кейсов использовали fallback `gemini-3.5-flash-lite` из-за дневной квоты, semantic judge выключен. Исторический Blind v3.1 признан regression/diagnostic из-за пересечений по страницам и таблицам.

## Архитектура

- **Frontend:** React 19, TypeScript, Vite; пять рабочих экранов: Q&A, Search Lab, Corpus, Evidence Inspector и Benchmark.
- **Backend:** Node.js, Express, TypeScript.
- **PDF:** PDF.js text layer, определение страниц без текстового слоя, контролируемый Gemini OCR.
- **Evidence model:** единые EvidenceBlocks для текстовых фрагментов, структурированных таблиц, подписей и данных оцифрованных графиков.
- **Retrieval:** BM25 + Gemini Embedding 2 dense retrieval + Reciprocal Rank Fusion (RRF) + deterministic reranking.
- **Answer verification:** проверка наличия цитат в контексте, чисел, единиц, неравенств и связей Row × Column; abstention при недостаточности доказательств.
- **Evaluation:** Dev v3, Blind v3.2 и Blind v3.3; аудит изоляции наборов, retrieval/answer metrics, bootstrap uncertainty и визуальная проверка gold-страниц.

## Быстрый запуск

Требуется Node.js 22+ и npm. В Linux для растеризации PDF нужны `poppler-utils` и `python3-pil`.

```bash
npm install
cp .env.example .env
# при необходимости задайте GEMINI_API_KEY в .env
npm run lint
npm test
npm run build
npm run corpus:check
npm run smoke:test
npm run dev
```

Откройте `http://localhost:3000`. Для локального диагностического режима ключ Gemini не обязателен, однако локальный fallback не эквивалентен облачным экспериментам Gemini Embedding 2 / Gemini generation. Не коммитьте `.env` и не публикуйте API-ключ.

## Основные команды

| Команда | Назначение |
|---|---|
| `npm run lint` | TypeScript type-check |
| `npm test` | unit/integration tests |
| `npm run build` | production frontend build |
| `npm run corpus:check` | проверка 16 PDF / 223 страниц |
| `npm run smoke:test` | API, PDF upload/restart/delete smoke test |
| `npm run audit:corpus` | аудит извлечения исходных PDF |
| `npm run benchmark:retrieval:dev:v3` | Dev v3 retrieval |
| `npm run benchmark:answers:dev:v3` | Dev v3 answer baseline |
| `npm run experiments:dev:v3` | controlled offline experiments |
| `npm run audit:isolation:blind:v3_2` | аудит изоляции Blind v3.2 |
| `npm run audit:isolation:blind:v3_3` | аудит изоляции Blind v3.3 |

## Состав корпуса и наборы оценки

- **Corpus registry:** A01–A16, 16 PDF, 223 страницы.
- **Measured Dev v3 subset:** A01–A11, 11 PDF, 165 страниц, 968 evidence blocks; Dev retrieval — 24 answerable cases.
- **Blind v3.1:** исторический набор с пересечениями (8/10 gold-page и 6/10 gold-table overlap), используется только для regression/diagnostic.
- **Blind v3.2:** 40 cases (30 answerable + 10 abstention controls), A12–A16; structural isolation passed; workflow #678 completed.
- **Blind v3.3:** 40 cases (30 answerable + 10 abstention controls), A12–A16; no question/fact/page/table/cell overlap with previous datasets; candidate pages rendered and 15 gold pages inspected at full resolution. CI #702 completed with retrieval and answer artifacts. Retrieval dense query backend was disabled; semantic-only used local subword TF-IDF. Answer generation used fallback `gemini-3.5-flash-lite` for 35/40 cases due to daily quota. Metrics and limitations are in the final report.

## Измеренные результаты

**Dev v3 retrieval (24 answerable cases, Gemini Embedding 2):**

| Method | Success@1 | Success@3 | Success@10 | MRR@5 | nDCG@5 |
|---|---:|---:|---:|---:|---:|
| BM25 | 58.3% | 95.8% | 95.8% | 0.7569 | 0.8107 |
| Gemini semantic | 70.8% | 87.5% | 95.8% | 0.8021 | 0.8281 |
| Hybrid RRF | 66.7% | 91.7% | 95.8% | 0.8021 | 0.8321 |
| Hybrid + deterministic rerank | 70.8% | 95.8% | 100.0% | 0.8333 | 0.8669 |

Парный bootstrap-интервал разности MRR hybrid vs BM25 включает ноль; статистически доказанное превосходство не заявляется.

**Dev v3 answer quality:**
- Offline Clean Hybrid v2: key-fact token coverage 73.5%, numeric token coverage 84.2%, row×column table assertion accuracy 90.0%, abstention 4/4.
- Cloud answer benchmark: numeric token coverage 89.47% (85/95), judge faithfulness 23/24, complete answers 11/24 (45.8%). Faithfulness и completeness — разные метрики.

**Blind v3.2 — frozen independent holdout:**
- Retrieval, 30 answerable cases: BM25 MRR@5 0.5567; Gemini semantic-only 0.7306 (Success@1 53.33%, Success@3 90.0%, Success@10 100%); hybrid RRF 0.6750; hybrid + deterministic rerank 0.6344.
- Answer: key-fact coverage 59.55%, strict coverage 8.72%, complete answers 13/30 (43.33%), citation precision 45.76%, recall 56.67%, correct abstentions 7/10 (70%).
- Backend was mixed: 36/40 cases used fallback `gemini-3.5-flash-lite`, four deterministic gates; semantic judge disabled. Embeddings 1515/1515. Table assertion accuracy 3/3 only on applicable cases. This is not a clean single-model Gemini benchmark.

## Documentation and reports

- [Final research report](FINAL_RESEARCH_REPORT.md)
- [Academic NIR draft](docs/ACADEMIC_NIR_DRAFT.md)
- [Research readiness checklist](RESEARCH_READINESS_CHECKLIST.md)
- [Submission runbook](SUBMISSION_RUNBOOK.md)
- [Blind v3.3 annotation log](reports/blind_v3_3_annotation_log.md)
- [Dev v3 bootstrap uncertainty](reports/dev_v3_bootstrap_uncertainty.md)
- [Literature review and research framework](docs/LITERATURE_REVIEW_AND_RESEARCH_FRAMEWORK.md)

## API endpoints

- `GET /api/health` — server and corpus status.
- `GET /api/corpus` — corpus documents and structured evidence.
- `POST /api/search` — retrieval and mode comparison.
- `POST /api/answer` — evidence-grounded answer and verification.
- `POST /api/ingest/pdf` — ingest a new PDF.
- `POST /api/corpus/document/:sourceId/extract-charts` — chart digitization.
- `GET /api/benchmark`, `POST /api/benchmark/run`, `POST /api/benchmark/answers` — benchmark endpoints.

## Limitations

The system is a research prototype, not an autonomous scientific authority. Retrieval quality does not guarantee a complete answer. Cloud models may fall back under quota or availability errors; benchmark reports must record actual models and settings. OCR and chart digitization were validated on limited fixtures/reference points, not on all possible scientific PDFs. Human verification against the source paper remains necessary.
