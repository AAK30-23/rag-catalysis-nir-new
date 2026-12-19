import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Database,
  FileSearch,
  FlaskConical,
  Play,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { EvidenceDrawer } from "./components/EvidenceDrawer";
import { MarkdownEvidenceView } from "./components/MarkdownEvidenceView";
import type {
  AnswerResponse,
  BenchmarkResponse,
  CleanBlockHit,
  CorpusResponse,
  DocumentPageInspectionResponse,
  IngestPdfResponse,
  LiveBenchmarkReport,
  AnswerBenchmarkReport,
  SearchResponse,
  SelectedEvidenceItem,
} from "./types";

type TabId = "qa" | "search" | "corpus" | "inspector" | "benchmark";

const PRESET_QUESTIONS = [
  {
    id: "U03_DIAG",
    label: "Какие металлы эффективны для сжигания водорода? (статья A04, стр. 17)",
    question:
      "Какие металлы наиболее эффективны для каталитического сжигания водорода и какова их типичная загрузка?",
  },
  {
    id: "T07",
    label: "Состав отходящего газа топливного элемента (статья A02, табл. 2)",
    question:
      "Согласно таблице 2 исследования влияния активного металла на сжигание отходящего газа твёрдооксидного топливного элемента, укажи состав (а) модельной смеси отходящего газа и (б) потока на входе в реактор для N₂, H₂, NH₃, H₂O и O₂.",
  },
  {
    id: "T09",
    label: "Температура достижения 50% конверсии H₂ и NH₃ (статья A02, табл. 3)",
    question:
      "Сравни по таблице 3 исследования отходящего газа твёрдооксидного топливного элемента температуры достижения 50% конверсии для H₂ и NH₃ у катализаторов Pt/Al₂O₃ и Pd/Al₂O₃.",
  },
  {
    id: "T04",
    label: "Конверсия водорода при двух расходах газа (статья A01, табл. 4)",
    question:
      "Какая конверсия указана для катализатора 0.5Pt/pine-freeze drying при смеси 1 об.% H₂/воздух и расходах 200 и 600 мл/мин? Рассчитай изменение в процентных пунктах.",
  },
  {
    id: "T14",
    label: "Температуры окисления ароматических соединений (статья A06, стр. 6)",
    question:
      "Для бензола, толуола, этилбензола и ксилола извлеки температуры достижения 50% конверсии, указанные для свежего и отработанного Pd/Al₂O₃ в статье о совместном сжигании летучих органических соединений с водородом.",
  },
  {
    id: "U01_ABSTAIN",
    label: "Проверка того, что система не придумывает отсутствующие сведения",
    question:
      "Какая температура достижения 50% конверсии CO (T50) указана для катализатора Au/CeO₂ при давлении 10 бар в исследовании Weissenberger?",
  },
];

function pct(val: number | undefined): string {
  if (val === undefined || Number.isNaN(val)) return "—";
  return `${(val * 100).toFixed(1)}%`;
}

function sourceRoleLabel(role: string): string {
  const value = role.trim().toLowerCase();
  if (value === "core") return "Основной источник по теме";
  if (value === "core / adjacent") return "Основной и смежный источник";
  if (value === "background / adjacent") return "Обзорный и смежный источник";
  if (value === "adjacent") return "Источник по смежной теме";
  if (value === "uploaded") return "Документ, добавленный пользователем";
  return "Дополнительный источник";
}
function semanticBackendLabel(value: string): string {
  if (!value || value === "disabled") return "не применялся в этом запуске";
  if (/gemini/i.test(value)) return "нейросетевой поиск по смыслу (модель Gemini)";
  if (/local_subword_tfidf/i.test(value)) return "упрощённый локальный поиск по смысловой близости (без нейросетевой модели)";
  return "включён";
}
function rerankerBackendLabel(value: string): string {
  if (!value || value === "none") return "не выполнялась";
  if (value === "pairwise_cross_encoder") return "модель отдельно сравнивает каждый найденный фрагмент с вопросом";
  if (value === "deterministic_multi_signal") return "программа повторно сортирует фрагменты по заданным признакам";
  if (value === "gemini-llm-reranker") return "языковая модель повторно оценивает соответствие фрагментов вопросу";
  return "выполнялась";
}
function blockTypeLabel(value: string): string {
  if (value === "text_chunk") return "Текстовый фрагмент";
  if (value === "table") return "Таблица";
  if (value === "figure_caption") return "Подпись или описание рисунка";
  return "Фрагмент документа";
}
const BRIDGED_TERM_TRANSLATIONS: Record<string, string> = {
  metal: "металл",
  metals: "металлы",
  efficient: "эффективный",
  efficiency: "эффективность",
  active: "активный",
  activity: "активность",
  catalysis: "катализ",
  catalytic: "каталитический",
  combustion: "сжигание",
  oxidation: "окисление",
  afterburning: "дожигание",
  hydrogen: "водород",
  h2: "водород (H₂)",
};
function bridgedTermsLabel(terms: string[]): string {
  return terms
    .map((term) => {
      const translation = BRIDGED_TERM_TRANSLATIONS[term.toLowerCase()];
      return translation ? `${translation} (${term})` : term;
    })
    .join(", ");
}
function tableIdLabel(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .replace(/^AutoTable\s*/i, "табл. ")
    .replace(/^Table\s*/i, "табл. ")
    .replace(/^Fig\.?\s*/i, "рис. ")
    .replace(/^Figure\s*/i, "рис. ");
}
function extractionMethodLabel(value: string): string {
  const labels: Record<string, string> = {
    narrative_figure_context: "Описание рисунка в тексте статьи",
    caption_pattern: "Извлечение подписи к рисунку",
    pdf_layout_semantic_chunk: "Извлечение текста с учётом расположения на странице",
    reconstructed_semantic_chunk: "Восстановление текстовых фрагментов из PDF",
    gemini_multimodal_pdf: "Извлечение по тексту и изображению PDF",
    "PDF text caption + provisional graph-data transcription": "Подпись из PDF и предварительное считывание данных графика",
    "provisional graph-data transcription": "Предварительное считывание данных графика",
    "Docling + Automated Structural Validator": "Извлечение таблицы и автоматическая проверка её структуры",
    "Gemini Multimodal PDF Table Extractor": "Извлечение таблицы с помощью модели Gemini",
    "Gemini Multimodal Visual Chart Digitizer (page-PNG 160dpi)": "Оцифровка графика по изображению страницы",
    "Curated JSON": "Подготовленные структурированные данные",
  };
  return labels[value] ?? "Обработка документа";
}
function splitLabel(value: string): string {
  if (value === "dev") return "для настройки";
  if (value === "blind_test") return "для независимой итоговой проверки";
  if (value === "diagnostic_controls") return "дополнительная проверка";
  if (value === "all") return "все вопросы";
  return "дополнительная проверка";
}
function behaviorLabel(value: string): string {
  if (value === "answer") return "ответить";
  if (value === "abstain") return "сообщить, что данных недостаточно";
  return value;
}
function retrievalMethodLabel(value: string): string {
  const labels: Record<string, string> = {
    "bm25_raw (legacy)": "Прежний поиск по словам на уровне страниц",
    "bm25_overfitted_39rules (legacy)": "Прежний поиск по словам с 39 ручными правилами",
    "bm25_only (clean evidence blocks)": "Поиск по словам в отдельных фрагментах",
    "semantic_only (clean evidence blocks)": "Поиск по смыслу",
    "hybrid_rrf (without reranking)": "Объединённый поиск без повторной сортировки",
    "hybrid_deterministic_rerank": "Объединённый поиск с повторной сортировкой",
  };
  return labels[value] ?? "Дополнительный вариант поиска";
}
function auditStatusLabel(value: string): string {
  const labels: Record<string, string> = {
    pass: "проверка пройдена",
    passed: "проверка пройдена",
    warning: "есть замечания",
    fail: "проверка не пройдена",
    failed: "проверка не пройдена",
    error: "ошибка проверки",
    disabled: "проверка не выполнялась",
    skipped: "проверка пропущена",
    unavailable: "проверка недоступна",
    llm_verified: "смысловая проверка языковой моделью выполнена",
    deterministic_only: "выполнены автоматические проверки ссылок и чисел; смысловая проверка не проводилась",
  };
  return labels[value?.toLowerCase()] ?? "результат проверки не определён";
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>("qa");
  const [expertMode, setExpertMode] = useState(false);
  const [corpus, setCorpus] = useState<CorpusResponse | null>(null);
  const [benchmark, setBenchmark] = useState<BenchmarkResponse | null>(null);

  // Q&A state
  const [question, setQuestion] = useState("");
  const [pipelineMode, setPipelineMode] = useState<
    "clean_hybrid_reranked" | "legacy_baseline" | "simple_raw_bm25"
  >("clean_hybrid_reranked");
  const [topBlocks, setTopBlocks] = useState(8);
  const [topTables, setTopTables] = useState(1);
  const [minRelevanceScore, setMinRelevanceScore] = useState(0.22);
  const [contextOnly, setContextOnly] = useState(false);
  const [qaLoading, setQaLoading] = useState(false);
  const [qaResult, setQaResult] = useState<AnswerResponse | null>(null);
  const [qaError, setQaError] = useState<string | null>(null);
  const [showRawContext, setShowRawContext] = useState(false);

  // Embedding index action state
  const [indexingEmbeddings, setIndexingEmbeddings] = useState(false);
  const [embeddingMsg, setEmbeddingMsg] = useState<string | null>(null);

  // Search lab state
  const [searchQuery, setSearchQuery] = useState(
    "Какие металлы наиболее эффективны для каталитического сжигания водорода?"
  );
  const [searchUseLlmRerank, setSearchUseLlmRerank] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchResult, setSearchResult] = useState<SearchResponse | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Corpus & Upload state
  const [corpusSourceFilter, setCorpusSourceFilter] = useState("ALL");
  const [corpusBlockView, setCorpusBlockView] = useState<"tables" | "figures">("tables");
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [uploadReport, setUploadReport] = useState<IngestPdfResponse | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // PDF & Page Inspector state
  const [inspectSourceId, setInspectSourceId] = useState("A01");
  const [inspectPagePdf, setInspectPagePdf] = useState(9);
  const [inspectData, setInspectData] = useState<DocumentPageInspectionResponse | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  // Evidence Drawer state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTarget, setDrawerTarget] = useState<{
    sourceId: string;
    pagePdf: number;
    tableId: string | null;
  } | null>(null);
  const [drawerPageData, setDrawerPageData] = useState<DocumentPageInspectionResponse | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);

  // Live Benchmark runner state
  const [benchmarkDataset, setBenchmarkDataset] = useState<
    "evaluation_dataset_v3.json" | "evaluation_dataset_v2.json"
  >("evaluation_dataset_v3.json");
  const [benchmarkSplit, setBenchmarkSplit] = useState<
    "all" | "dev" | "blind_test" | "diagnostic_controls"
  >("dev");
  const [liveBenchLoading, setLiveBenchLoading] = useState(false);
  const [liveBenchReport, setLiveBenchReport] = useState<LiveBenchmarkReport | null>(null);
  const [liveBenchError, setLiveBenchError] = useState<string | null>(null);
  const [answerBenchReport, setAnswerBenchReport] = useState<AnswerBenchmarkReport | null>(null);
  const [answerBenchLoading, setAnswerBenchLoading] = useState(false);
  const [answerBenchSplit, setAnswerBenchSplit] = useState<"dev" | "blind_test" | "diagnostic_controls" | "all">("dev");
  const [answerBenchError, setAnswerBenchError] = useState<string | null>(null);
  const [extractingCharts, setExtractingCharts] = useState(false);
  const [chartExtractMsg, setChartExtractMsg] = useState<string | null>(null);

  const loadCorpus = async () => {
    try {
      const r = await fetch("/api/corpus");
      if (r.ok) {
        const data = (await r.json()) as CorpusResponse;
        setCorpus(data);
      }
    } catch {
      // Ignore transient load error
    }
  };

  useEffect(() => {
    loadCorpus();
    fetch("/api/benchmark")
      .then((r) => r.json())
      .then((data: BenchmarkResponse) => setBenchmark(data))
      .catch(() => {});
  }, []);

  const loadInspectionPage = async (sourceId: string, pagePdf: number) => {
    setInspectLoading(true);
    try {
      const r = await fetch(`/api/document/${encodeURIComponent(sourceId)}/page/${pagePdf}`);
      if (r.ok) {
        const data = (await r.json()) as DocumentPageInspectionResponse;
        setInspectData(data);
      }
    } finally {
      setInspectLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === "inspector") {
      loadInspectionPage(inspectSourceId, inspectPagePdf);
    }
  }, [activeTab, inspectSourceId, inspectPagePdf]);

  const runAnswer = async (overrideQuestion?: string) => {
    const q = (overrideQuestion ?? question).trim();
    if (!q) return;
    if (overrideQuestion) {
      setQuestion(overrideQuestion);
      setActiveTab("qa");
    }
    setQaLoading(true);
    setQaError(null);
    try {
      const resp = await fetch("/api/answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: q,
          topBlocks,
          topTables,
          minRelevanceScore,
          contextOnly,
          mode: pipelineMode,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Ошибка запроса");
      setQaResult(data as AnswerResponse);
    } catch (err) {
      setQaError(err instanceof Error ? err.message : "Не удалось подготовить ответ");
    } finally {
      setQaLoading(false);
    }
  };

    const runSearch = async () => {
    const q = searchQuery.trim();
    if (!q) return;
    setSearchLoading(true);
    setSearchError(null);
    try {
      const resp = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: q,
          topK: 8,
          useLlmRerank: searchUseLlmRerank,
          minRelevanceScore,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Ошибка поиска");
      setSearchResult(data as SearchResponse);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : "Ошибка поиска");
    } finally {
      setSearchLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === "search" && searchResult === null && !searchLoading) {
      runSearch();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  const handleUploadPdf = async (file: File) => {
    setUploadingPdf(true);
    setUploadError(null);
    setUploadReport(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const resp = await fetch("/api/ingest/pdf", {
        method: "POST",
        body: formData,
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Ошибка загрузки PDF");
      setUploadReport(data as IngestPdfResponse);
      await loadCorpus();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Не удалось обработать PDF");
    } finally {
      setUploadingPdf(false);
    }
  };

  const handleDeleteUploadedDoc = async (sourceId: string) => {
    const resp = await fetch(`/api/corpus/document/${encodeURIComponent(sourceId)}`, {
      method: "DELETE",
    });
    if (resp.ok) {
      await loadCorpus();
    }
  };

  const handleIndexEmbeddings = async () => {
    setIndexingEmbeddings(true);
    setEmbeddingMsg(null);
    try {
      const resp = await fetch("/api/index/embeddings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ maxBlocks: 160 }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Ошибка индексации");
      setEmbeddingMsg(
        `Проиндексировано сейчас: ${data.embedded_now}, всего кэш: ${data.cached_total}/${data.total_blocks}`
      );
      await loadCorpus();
    } catch (err) {
      setEmbeddingMsg(err instanceof Error ? err.message : "Ошибка индексации");
    } finally {
      setIndexingEmbeddings(false);
    }
  };

  const openCitationDrawer = async (
    sourceId: string,
    pagePdf: number,
    tableId: string | null
  ) => {
    setDrawerTarget({ sourceId, pagePdf, tableId });
    setDrawerOpen(true);
    setDrawerLoading(true);
    setDrawerPageData(null);
    try {
      const r = await fetch(`/api/document/${encodeURIComponent(sourceId)}/page/${pagePdf}`);
      if (r.ok) {
        setDrawerPageData((await r.json()) as DocumentPageInspectionResponse);
      }
    } finally {
      setDrawerLoading(false);
    }
  };

  const jumpToInspector = (sourceId: string, pagePdf: number) => {
    setInspectSourceId(sourceId);
    setInspectPagePdf(pagePdf);
    setActiveTab("inspector");
  };

  const handleExtractCharts = async (sourceId: string) => {
    setExtractingCharts(true);
    setChartExtractMsg(null);
    try {
      const resp = await fetch(`/api/corpus/${encodeURIComponent(sourceId)}/extract-charts`, {
        method: "POST",
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Ошибка оцифровки графиков");
      setChartExtractMsg(`Извлечено графиков из ${sourceId}: ${data.charts_extracted}`);
      await loadCorpus();
    } catch (err) {
      setChartExtractMsg(err instanceof Error ? err.message : "Ошибка оцифровки графиков");
    } finally {
      setExtractingCharts(false);
    }
  };

  const runLiveBenchmark = async () => {
    setLiveBenchLoading(true);
    setLiveBenchError(null);
    try {
      const resp = await fetch("/api/benchmark/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ split: benchmarkSplit, datasetFile: benchmarkDataset }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Ошибка запуска проверки");
      setLiveBenchReport(data as LiveBenchmarkReport);
    } catch (err) {
      setLiveBenchError(err instanceof Error ? err.message : "Ошибка проверки качества");
    } finally {
      setLiveBenchLoading(false);
    }
  };

  const runAnswerBenchmarkUI = async () => {
    setAnswerBenchLoading(true);
    setAnswerBenchError(null);
    try {
      const resp = await fetch("/api/benchmark/answers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ split: answerBenchSplit, datasetFile: benchmarkDataset }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Ошибка при проверке ответов");
      setAnswerBenchReport(data as AnswerBenchmarkReport);
    } catch (err) {
      setAnswerBenchError(err instanceof Error ? err.message : "Ошибка оценки ответов");
    } finally {
      setAnswerBenchLoading(false);
    }
  };

  const matchedDrawerBlock: SelectedEvidenceItem | null =
    drawerTarget && qaResult
      ? qaResult.manifest.selected_blocks.find(
          (b) =>
            b.source_id.toUpperCase() === drawerTarget.sourceId.toUpperCase() &&
            b.page_pdf === drawerTarget.pagePdf &&
            (!drawerTarget.tableId ||
              (b.table_id ?? "").toLowerCase() === drawerTarget.tableId.toLowerCase())
        ) ?? null
      : null;

  const filteredTables = (corpus?.tables ?? []).filter(
    (t) => corpusSourceFilter === "ALL" || t.source_id === corpusSourceFilter
  );
  const filteredFigures = (corpus?.figures ?? []).filter(
    (f) => corpusSourceFilter === "ALL" || f.source_id === corpusSourceFilter
  );

  const navTabs: Array<{ id: TabId; label: string; icon: React.ReactNode }> = [
    { id: "qa", label: "Вопрос–Ответ", icon: <FlaskConical className="h-4 w-4" /> },
    { id: "search", label: "Методы поиска (для разработчика)", icon: <Search className="h-4 w-4" /> },
    { id: "corpus", label: "Корпус и таблицы", icon: <Database className="h-4 w-4" /> },
    { id: "inspector", label: "Сравнение с оригиналом", icon: <FileSearch className="h-4 w-4" /> },
    { id: "benchmark", label: "Проверка системы (для разработчика)", icon: <BarChart3 className="h-4 w-4" /> },
  ];

  const selectedSourceInfo = corpus?.sources.find((s) => s.source_id === inspectSourceId);
  const availablePages = selectedSourceInfo?.available_pages ?? [1];
  const sourceTitle = (sourceId: string) => corpus?.sources.find((source) => source.source_id === sourceId)?.title ?? sourceId;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900">
      {/* Single 1-row 3-zone Workbench Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-300 bg-slate-900 text-white">
              <FlaskConical className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-tight text-slate-950">
                Поиск по научным статьям о катализаторах
              </h1>
              <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                {corpus
                  ? `${corpus.stats.pdf_count} документов · ${corpus.stats.unique_pages} страниц · ${corpus.stats.table_count} таблиц`
                  : "Загрузка библиотеки документов..."}
              </p>
            </div>
          </div>

          <nav className="order-3 hidden w-full flex-wrap items-center gap-1 border-t border-slate-100 pt-2 lg:flex">
            {navTabs.filter((tab) => expertMode || tab.id === "qa" || tab.id === "corpus").map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition ${
                    active
                      ? "bg-slate-900 text-white"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  {tab.icon}
                  {tab.id === "corpus"
                    ? "Документы"
                    : tab.id === "qa"
                      ? "Задать вопрос"
                      : tab.id === "search"
                        ? "Методы поиска"
                        : tab.id === "inspector"
                          ? "Сверка с PDF"
                          : "Проверка качества"}
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={() => {
              setExpertMode((value) => {
                if (value) setActiveTab("qa");
                return !value;
              });
            }}
            title="Основной режим предназначен для повседневной работы с документами. Дополнительные инструменты открывают экспериментальные настройки поиска и проверки качества, которые нужны разработчику."
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
          >
            {expertMode ? "Скрыть дополнительные инструменты" : "Дополнительные инструменты"}
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab("corpus");
              setTimeout(() => fileInputRef.current?.click(), 80);
            }}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white shadow-xs transition hover:bg-blue-800"
          >
            <Upload className="h-3.5 w-3.5" />
            Загрузить PDF
          </button>
        </div>

        {/* Mobile/tablet secondary nav */}
        <div className="flex gap-1 overflow-x-auto border-t border-slate-100 px-4 py-1.5 lg:hidden">
          {navTabs.filter((tab) => expertMode || tab.id === "qa" || tab.id === "corpus").map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium ${
                activeTab === tab.id
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {tab.icon}
              {tab.id === "corpus" ? "Документы" : tab.id === "qa" ? "Задать вопрос" : tab.label}
            </button>
          ))}
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-5 py-6">
        {/* ================= TAB 1: QUESTION & ANSWERING ================= */}
        {activeTab === "qa" && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Left column: Query Workbench & Pipeline Controls */}
            <aside className="space-y-4 lg:col-span-4">
              <div className="rounded-lg border border-slate-200 bg-white p-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Задать вопрос по научным документам
                  </h2>
                  <span className="font-mono text-[11px] text-slate-500">
                    {corpus?.llm_backend.mode === "cloud"
                      ? "Ответ с помощью языковой модели"
                      : "Ответ на основе найденных фрагментов"}
                  </span>
                </div>

                <textarea
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  rows={4}
                  placeholder="Например: при какой температуре достигается 99% конверсии водорода на Pt/Al₂O₃?"
                  className="mt-2.5 w-full rounded-md border border-slate-300 bg-slate-50/50 p-2.5 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                />

                <p className="mt-2 text-[11px] leading-relaxed text-slate-500">Задайте вопрос обычными словами. Например, спросите об условиях эксперимента, составе газа, температуре или эффективности катализатора. Система ищет сведения только в статьях, добавленных в библиотеку, а не во всём интернете. Если подтверждения в этих статьях нет, она должна сообщить, что данных недостаточно. Ответ будет сопровождаться ссылками на статьи и страницы.</p>

                <div className="mt-3 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={qaLoading}
                    onClick={() => runAnswer()}
                    className="inline-flex flex-1 items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-xs font-medium text-white transition hover:bg-blue-800 disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {qaLoading ? "Поиск и проверка ответа..." : "Найти ответ в документах"}
                  </button>
                </div>

                {expertMode && <div className="mt-4 space-y-3 border-t border-slate-100 pt-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600" title="Выберите, как программа будет искать подходящие места в статьях. Комбинированный поиск обычно подходит для обычной работы.">
                      Способ поиска материалов
                    </label>
                    <div className="mt-1 grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        title="Основной способ: объединяет поиск по точным словам и поиск по смыслу, затем уточняет порядок найденных фрагментов."
                        onClick={() => setPipelineMode("clean_hybrid_reranked")}
                        className={`rounded border px-2 py-1.5 text-left text-[11px] font-medium ${
                          pipelineMode === "clean_hybrid_reranked"
                            ? "border-blue-600 bg-blue-50 text-blue-800"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        Комбинированный поиск
                      </button>
                      <button
                        type="button"
                        title="Старый экспериментальный вариант: к запросу добавляются английские слова по 39 правилам, вручную составленным для прежних тестовых вопросов. Метод сохранён только для сравнения и не является основным."
                        onClick={() => setPipelineMode("legacy_baseline")}
                        className={`rounded border px-2 py-1.5 text-left text-[11px] font-medium ${
                          pipelineMode === "legacy_baseline"
                            ? "border-amber-600 bg-amber-50 text-amber-900"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        Экспериментальный поиск с ручными переводами
                      </button>
                      <button
                        type="button"
                        title="Ищет фрагменты по совпадению слов и терминов с вопросом."
                        onClick={() => setPipelineMode("simple_raw_bm25")}
                        className={`rounded border px-2 py-1.5 text-left text-[11px] font-medium ${
                          pipelineMode === "simple_raw_bm25"
                            ? "border-slate-700 bg-slate-100 text-slate-900"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        Поиск по совпадению слов
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[11px] text-slate-500" title="Сколько отдельных текстовых отрывков из статей программа передаст для подготовки ответа. Большее число может добавить полезные сведения, но также увеличить количество лишнего текста.">Количество текстовых фрагментов</label>
                      <input
                        type="number"
                        min={2}
                        max={16}
                        value={topBlocks}
                        onChange={(e) => setTopBlocks(Number(e.target.value))}
                        className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono text-xs tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500" title="Сколько таблиц программа дополнительно проверит и сможет использовать в ответе. Ноль отключает отдельный поиск таблиц.">Максимум таблиц для ответа</label>
                      <input
                        type="number"
                        min={0}
                        max={6}
                        value={topTables}
                        onChange={(e) => setTopTables(Number(e.target.value))}
                        className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono text-xs tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500" title="Минимальная внутренняя оценка того, насколько найденный фрагмент подходит к вопросу. Это не вероятность правильности ответа. Чем выше значение, тем меньше фрагментов пройдёт отбор.">Минимальная оценка соответствия</label>
                      <input
                        type="number"
                        step={0.05}
                        min={0}
                        max={0.9}
                        value={minRelevanceScore}
                        onChange={(e) => setMinRelevanceScore(Number(e.target.value))}
                        className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono text-xs tabular-nums"
                      />
                    </div>
                  </div>
                  <p className="text-[10px] leading-relaxed text-slate-500">По умолчанию программа использует 8 текстовых фрагментов, дополнительно проверяет 1 таблицу и отбирает фрагменты с оценкой не ниже 0,22. Эти значения выбраны разработчиком как начальные настройки, а не взяты из статей. Если увеличить число фрагментов или таблиц, в ответ может попасть больше сведений, но также больше лишней информации. Если повысить минимальную оценку, отбор станет строже и часть подходящих фрагментов может не попасть в ответ. Для обычной работы рекомендуется оставить значения по умолчанию.</p>

                  <label className="flex items-center gap-2 text-xs text-slate-700" title="Показывает только найденные места в статьях и не составляет связный ответ. Это удобно, если вы хотите самостоятельно проверить источник.">
                    <input
                      type="checkbox"
                      checked={contextOnly}
                      onChange={(e) => setContextOnly(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    Найти только подтверждающие фрагменты
                  </label>
                </div>}
              </div>

              {/* Preset diagnostic & benchmark queries */}
              {expertMode && <div className="rounded-lg border border-slate-200 bg-white p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500" title="Это заранее составленные разработчиком примеры. Они проверяют, находит ли система нужные сведения и умеет ли сообщить об их отсутствии, вместо того чтобы придумывать ответ.">
                    Тестовые вопросы для проверки системы
                  </h3>
                  <a href="/scenario-guide.html" target="_blank" rel="noreferrer" className="text-[11px] font-medium text-blue-700 underline decoration-blue-200 underline-offset-2 hover:text-blue-900">Справка по проверочным вопросам</a>
                </div>
                <div className="mt-2.5 space-y-1.5">
                  {PRESET_QUESTIONS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => runAnswer(preset.question)}
                      className="block w-full rounded-md border border-slate-200 bg-slate-50/50 px-3 py-2 text-left text-xs text-slate-800 transition hover:border-blue-300 hover:bg-blue-50/40"
                    >
                      <span className="font-medium text-slate-900">{preset.label}</span>
                      <span className="mt-0.5 block truncate text-[11px] text-slate-500">
                        {preset.question}
                      </span>
                    </button>
                  ))}
                </div>
              </div>}

              {/* Embedding Cache Status */}
              {expertMode && corpus && (
                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <div className="flex items-center justify-between">
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      <Cpu className="h-3.5 w-3.5" />
                      Подготовка поиска по смыслу
                    </h3>
                    <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                      {corpus.embeddings.cached_blocks}/{corpus.embeddings.total_blocks} (
                      {pct(corpus.embeddings.coverage_ratio)})
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                    {corpus.embeddings_available
                      ? "Доступны нейросетевые числовые представления текста. Они позволяют сравнивать смысл вопроса и фрагментов; готовые представления сохраняются, чтобы не вычислять их повторно."
                      : "Поиск по смыслу работает в упрощённом локальном режиме: программа сравнивает слова и их части, а не использует полноценную нейросетевую модель."}
                  </p>
                  {corpus.embeddings_available && corpus.embeddings.coverage_ratio < 1 && (
                    <button
                      type="button"
                      disabled={indexingEmbeddings}
                      onClick={handleIndexEmbeddings}
                      className="mt-2.5 w-full rounded border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-800 hover:bg-blue-100 disabled:opacity-50"
                    >
                      {indexingEmbeddings
                        ? "Подготовка числовых представлений текста..."
                        : "Подготовить поиск по смыслу для оставшихся фрагментов"}
                    </button>
                  )}
                  {embeddingMsg && (
                    <p className="mt-1.5 font-mono text-[11px] text-slate-600">{embeddingMsg}</p>
                  )}
                </div>
              )}
            </aside>

            {/* Right column: Grounded Answer + Multi-level Verification + Evidence Manifest */}
            <section className="space-y-4 lg:col-span-8">
              {qaError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
                  <AlertTriangle className="mr-1.5 inline h-4 w-4" />
                  {qaError}
                </div>
              )}

              {!qaResult && !qaLoading && !qaError && (
                <div className="flex min-h-64 flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center">
                  <FileSearch className="h-9 w-9 text-slate-400" />
                  <h3 className="mt-3 text-sm font-semibold text-slate-800">Здесь появится ответ на ваш вопрос</h3>
                  <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-500">Введите вопрос слева и нажмите «Найти ответ в документах». Система изучит статьи, подберёт подходящие фрагменты и покажет ссылки на страницы, подтверждающие ответ.</p>
                </div>
              )}

              {qaResult && (
                <>
                  {/* Main Answer Panel */}
                  <div className="rounded-lg border border-slate-200 bg-white p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                        <span className="font-semibold text-slate-900">
                          Способ поиска: {qaResult.manifest.pipeline_mode === "clean_hybrid_reranked" ? "комбинированный поиск" : qaResult.manifest.pipeline_mode === "simple_raw_bm25" ? "поиск по словам" : "старый поиск с добавлением слов"}
                        </span>
                        <span>·</span>
                        {expertMode && <><span title="Служебное название модели, использованной для составления ответа.">Модель ответа: {qaResult.model}</span>
                        <span>·</span>
                        <span title="Какой механизм поиска по смыслу использовался при обработке вопроса.">{semanticBackendLabel(qaResult.manifest.semantic_backend)}</span>
                        <span>·</span>
                        <span className="font-mono tabular-nums">{qaResult.elapsed_seconds} с</span></>}
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowRawContext((v) => !v)}
                        className="rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                      >
                        {showRawContext ? "Скрыть найденные фрагменты" : `Показать найденные подтверждения (${qaResult.manifest.context_chars} знаков)`}
                      </button>
                    </div>

                    {qaResult.notices.length > 0 && (
                      <div className="mt-3 rounded border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
                        {qaResult.notices.map((n, idx) => (
                          <p key={idx}>{n}</p>
                        ))}
                      </div>
                    )}

                    <div className="mt-4">
                      {qaResult.answer ? (
                        <MarkdownEvidenceView
                          text={qaResult.answer}
                          onCitationClick={openCitationDrawer}
                        />
                      ) : (
                        <p className="text-xs text-slate-500">
                          Выбран режим «Найти только подтверждающие фрагменты»: система покажет подходящие места в статьях, но не будет составлять связный ответ.
                        </p>
                      )}
                    </div>

                    {showRawContext && (
                      <pre className="mt-4 max-h-80 overflow-auto rounded-md border border-slate-200 bg-slate-950 p-3.5 font-mono text-[11px] leading-relaxed text-slate-100">
                        {qaResult.context_markdown}
                      </pre>
                    )}
                  </div>

                  {/* Multi-level Verification Panel */}
                  {expertMode && qaResult.verification && (
                    <div className="rounded-lg border border-slate-200 bg-white p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
                          {qaResult.verification.overall_status === "pass" ? (
                            <ShieldCheck className="h-4 w-4 text-emerald-600" />
                          ) : (
                            <ShieldAlert className="h-4 w-4 text-amber-600" />
                          )}
                          Проверка ответа по исходным статьям
                        </h3>
                        <span
                          className={`rounded px-2 py-0.5 font-mono text-[11px] font-semibold uppercase ${
                            qaResult.verification.overall_status === "pass"
                              ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                              : qaResult.verification.overall_status === "warning"
                              ? "bg-amber-50 text-amber-800 ring-1 ring-amber-200"
                              : "bg-rose-50 text-rose-700 ring-1 ring-rose-200"
                          }`}
                        >
                          {auditStatusLabel(qaResult.verification.overall_status)}
                        </span>
                      </div>

                      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <div className="rounded border border-slate-200 bg-slate-50/50 p-2.5">
                          <div className="text-[11px] text-slate-500" title="Количество ссылок на статьи и страницы, приведённых в ответе.">Ссылки на источники</div>
                          <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                            {qaResult.verification.citation_count} ·{" "}
                            {qaResult.verification.all_citations_in_retrieved_evidence ? "Проверено" : "Есть замечания"}
                          </div>
                        </div>
                        <div className="rounded border border-slate-200 bg-slate-50/50 p-2.5">
                          <div className="text-[11px] text-slate-500" title="Количество строк ответа, для которых не указана статья или страница-подтверждение.">Фрагменты ответа без ссылок</div>
                          <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                            {qaResult.verification.lines_without_citations.length}
                          </div>
                        </div>
                        <div className="rounded border border-slate-200 bg-slate-50/50 p-2.5">
                          <div className="text-[11px] text-slate-500" title="Проверяется, встречаются ли числовые значения в указанных источниках и сохранены ли знаки сравнения, например ≥ или ≤.">Числа и знаки сравнения</div>
                          <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                            {qaResult.verification.numeric_issues_count} /{" "}
                            {qaResult.verification.numeric_checks.length}
                          </div>
                        </div>
                        <div className="rounded border border-slate-200 bg-slate-50/50 p-2.5">
                          <div className="text-[11px] text-slate-500">Дополнительная смысловая проверка</div>
                          <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900">
                            {auditStatusLabel(qaResult.verification.semantic_audit.status)}
                          </div>
                        </div>
                      </div>

                      {qaResult.verification.inequality_warnings.length > 0 && (
                        <div className="mt-3 rounded border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
                          {qaResult.verification.inequality_warnings.map((w, i) => (
                            <p key={i}>{w}</p>
                          ))}
                        </div>
                      )}

                      {(qaResult.verification.table_alignment_issues?.length ?? 0) > 0 && (
                        <div className="mt-3 rounded border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
                          <p className="font-medium">Возможная ошибка в сопоставлении значения с заголовками строки и столбца таблицы. Проверьте, что число относится к нужному веществу, катализатору и условию эксперимента:</p>
                          {qaResult.verification.table_alignment_issues!.map((w, i) => (
                            <p key={i}>{w}</p>
                          ))}
                        </div>
                      )}

                      {(qaResult.verification.unit_issues?.length ?? 0) > 0 && (
                        <div className="mt-3 rounded border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
                          <p className="font-medium">В ответе и статье используются разные единицы измерения:</p>
                          {qaResult.verification.unit_issues!.map((w, i) => (
                            <p key={i}>{w}</p>
                          ))}
                        </div>
                      )}

                      {qaResult.verification.lines_without_citations.length > 0 && (
                        <div className="mt-3 rounded border border-amber-200 bg-amber-50/60 p-2.5 text-xs text-amber-900">
                          <p className="font-medium">
                            Части ответа (в том числе значения из таблиц) без ссылки на статью или страницу:
                          </p>
                          <ul className="mt-1 list-disc pl-4 font-mono text-[11px]">
                            {qaResult.verification.lines_without_citations.slice(0, 5).map((l) => (
                              <li key={l.line}>
                                стр. {l.line}: {l.text}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Retrieved & Gated Evidence Blocks */}
                  <div className="rounded-lg border border-slate-200 bg-white p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                        Фрагменты статей, на которых основан ответ ({qaResult.manifest.selected_blocks.length})
                      </h3>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                        Повторная сортировка: {rerankerBackendLabel(qaResult.manifest.reranker_backend)} · Таблиц отклонено при автоматической проверке: {qaResult.manifest.rejected_tables_count}
                      </span>
                    </div>

                    {expertMode && qaResult.manifest.bridged_terms.length > 0 && (
                      <p className="mt-1.5 font-mono text-[11px] text-slate-500">
                        Английские соответствия, добавленные к запросу:{" "}
                        {bridgedTermsLabel(qaResult.manifest.bridged_terms)}
                      </p>
                    )}

                    {qaResult.manifest.selected_blocks.length === 0 ? (
                      <p className="mt-3 text-xs text-slate-500">
                        Ни один найденный фрагмент не набрал минимальную оценку соответствия ({minRelevanceScore}). Попробуйте уточнить вопрос или изменить порог в дополнительных настройках.
                      </p>
                    ) : (
                      <div className="mt-3 divide-y divide-slate-100 rounded-md border border-slate-200">
                        {qaResult.manifest.selected_blocks.map((blk) => (
                          <div
                            key={blk.block_id}
                            className="flex flex-col justify-between gap-2 p-3 hover:bg-slate-50/70 sm:flex-row sm:items-start"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 text-xs">
                                <span className="font-mono font-semibold text-slate-900">
                                  #{blk.rank} {sourceTitle(blk.source_id)} · PDF, стр. {blk.page_pdf}
                                  {blk.table_id ? ` · ${tableIdLabel(blk.table_id)}` : ""}
                                </span>
                                <span className="text-slate-400">·</span>
                                <span className="font-mono text-[11px] text-slate-600">
                                  {blk.block_type === "text_chunk" ? "Текстовый фрагмент" : blk.block_type === "table" ? "Таблица" : "Подпись к рисунку"}
                                </span>
                                <span className="text-slate-400">·</span>
                                <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                                  порядок в поиске: {blk.rank}
                                </span>
                              </div>
                              <p className="mt-1 text-xs font-medium text-slate-800">{blk.title}</p>
                              <p className="mt-1 text-xs leading-relaxed text-slate-600 line-clamp-2">
                                {blk.snippet}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                openCitationDrawer(
                                  blk.source_id,
                                  blk.page_pdf,
                                  blk.table_id ?? null
                                )
                              }
                              className="shrink-0 rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-blue-700 hover:border-blue-300 hover:bg-blue-50"
                            >
                              Сверить со статьёй
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </section>
          </div>
        )}

        {/* ================= TAB 2: RETRIEVAL LAB ================= */}
        {activeTab === "search" && (
          <div className="space-y-5">
            <div className="rounded-lg border border-slate-200 bg-white p-5">
              <h2 className="text-sm font-semibold text-slate-900">
                Сравнение методов поиска (дополнительный раздел)
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                В этом разделе разработчик может сравнить три метода поиска на одном вопросе. Первые три блока показывают результаты каждого метода. Отдельно ниже отображаются таблицы, найденные специальным поиском по табличным данным. Для повседневной работы этот раздел не нужен — задайте вопрос на главной странице.
              </p>

              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && runSearch()}
                  className="flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
                <label className="inline-flex items-center gap-2 rounded-md border border-slate-200 px-3 py-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={searchUseLlmRerank}
                    onChange={(e) => setSearchUseLlmRerank(e.target.checked)}
                    title="После основного поиска языковая модель ещё раз сравнит найденные фрагменты с вопросом и попробует поставить более подходящие выше. Это может увеличить время обработки."
                  />
                  Дополнительно пересортировать найденное с помощью языковой модели
                </label>
                <button
                  type="button"
                  disabled={searchLoading}
                  onClick={runSearch}
                  className="inline-flex items-center justify-center gap-1.5 rounded-md bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  <Search className="h-3.5 w-3.5" />
                  {searchLoading ? "Поиск..." : "Сравнить способы поиска"}
                </button>
              </div>

              {searchError && (
                <p className="mt-2 text-xs text-rose-700">{searchError}</p>
              )}

              {searchResult && (
                <details className="mt-3 border-t border-slate-100 pt-3 text-[11px] text-slate-600">
                  <summary className="cursor-pointer font-medium text-slate-700">Как система обработала запрос?</summary>
                  <div className="mt-2 space-y-1.5 leading-relaxed">
                    <p><b>Поиск по смыслу:</b> {semanticBackendLabel(searchResult.semantic_backend)}. Этот способ ищет не только одинаковые слова, но и близкие по значению формулировки. {searchResult.semantic_backend === "disabled" ? "В этом запуске поиск по смыслу не выполнялся, поэтому сравнение методов неполное. Такое состояние возникает, если этот способ отключён в настройках либо недоступна нейросетевая модель и не подготовлены данные, необходимые для сравнения смысла." : ""}</p>
                    <p><b>Повторная сортировка:</b> {rerankerBackendLabel(searchResult.reranker_backend)}. Она не ищет новые документы, а меняет порядок уже найденных фрагментов, чтобы наиболее подходящие оказались выше.</p>
                    <p><b>Перевод терминов для поиска:</b> поскольку статьи написаны на английском, система может дополнить русский запрос английскими научными терминами. Это общий словарь соответствий, подготовленный разработчиком, а не 39 специальных правил из второго метода. Список ниже показывает, какие именно слова были добавлены к этому запросу.</p>
                    <p className="font-mono text-[10px] text-slate-500">{searchResult.bridged_terms.length > 0 ? searchResult.bridged_terms.join(", ") : "Для этого запроса дополнительные слова не добавлялись."}</p>
                  </div>
                </details>
              )}
            </div>

            {searchResult && (
              <div className="space-y-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                  <h3 className="text-xs font-semibold text-slate-800">Три метода поиска</h3>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-600">Первый ищет совпадения слов, второй использует заранее заданные переводы отдельных терминов, третий объединяет поиск по словам и по смыслу. Сравнение показывает, какие фрагменты находит каждый метод.</p>
                </div>
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
                {/* Col 1: BM25 Raw */}
                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Метод 1. Поиск по совпадению слов
                  </h3>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-500">Ищет совпадения между словами вопроса и словами в статье. Особенно полезен для точных химических названий, формул, обозначений веществ и числовых параметров.</p>
                  <div className="mt-3 space-y-2">
                    {searchResult.bm25_raw.length === 0 ? (
                      <p className="rounded border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-500">
                        Совпадений нет: этот вариант ищет только исходные слова вопроса и не добавляет английские соответствия, поэтому русский запрос может не найти англоязычную статью.
                      </p>
                    ) : (
                      searchResult.bm25_raw.map((hit) => (
                        <div
                          key={hit.chunk_id}
                          className="rounded border border-slate-200 p-2.5 text-xs"
                        >
                          <div className="flex justify-between font-mono font-semibold text-slate-900">
                            <span>
                              #{hit.rank} {sourceTitle(hit.source_id)} · стр. {hit.page_pdf}
                            </span>
                            <span className="tabular-nums" title="Внутренняя оценка совпадения слов. Это не вероятность и не процент; значения разных методов напрямую не сравниваются.">{hit.score.toFixed(2)}</span>
                          </div>
                          <p className="mt-1 text-[11px] text-slate-600 line-clamp-3">{hit.text}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Col 2: Legacy 39-rule Overfitted BM25 */}
                <div className="rounded-lg border border-amber-200 bg-white p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-amber-800">
                    Метод 2. Поиск с ручным добавлением переводов
                  </h3>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-500">К некоторым русским словам добавляются заранее записанные английские соответствия. Список из 39 правил разработчик вручную составил на раннем этапе проекта по уже известным проверочным вопросам. Это не универсальный словарь и не правила из научных статей: такой способ мог подстраиваться под знакомые вопросы и хуже работать с новыми. В основной версии системы он не используется и показан только для сравнения.</p>
                  <details className="mt-2 text-[11px] text-slate-600">
                    <summary className="cursor-pointer font-medium">Какие английские соответствия добавлены к запросу?</summary>
                    <p className="mt-1 break-words font-mono text-[10px]">{searchResult.legacy_overfitted_added_terms.length > 0 ? searchResult.legacy_overfitted_added_terms.join(", ") : "Для этого вопроса ни одно из 39 правил не сработало."}</p>
                  </details>
                  <div className="mt-3 space-y-2">
                    {searchResult.bm25_overfitted_legacy.map((hit) => (
                      <div
                        key={hit.chunk_id}
                        className="rounded border border-amber-100 bg-amber-50/30 p-2.5 text-xs"
                      >
                        <div className="flex justify-between font-mono font-semibold text-slate-900">
                          <span>
                            #{hit.rank} {sourceTitle(hit.source_id)} · стр. {hit.page_pdf}
                          </span>
                          <span className="tabular-nums" title="Внутренняя оценка совпадения слов. Это не вероятность и не процент; значения разных методов напрямую не сравниваются.">{hit.score.toFixed(2)}</span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-600 line-clamp-3">{hit.text}</p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Col 3: Clean Hybrid v2 Blocks */}
                <div className="rounded-lg border border-blue-200 bg-white p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-blue-800">
                    Метод 3. Комбинированный поиск
                  </h3>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-500">Сначала объединяет результаты поиска по совпадению слов и поиска по смыслу. Затем повторно оценивает найденные фрагменты и располагает наиболее подходящие выше. Это основной способ, используемый при подготовке ответов.</p>
                  <div className="mt-3 space-y-2">
                    {searchResult.clean_hybrid_v2.map((hit: CleanBlockHit) => (
                      <div
                        key={hit.block_id}
                        onClick={() =>
                          openCitationDrawer(hit.source_id, hit.page_pdf, hit.table_id ?? null)
                        }
                        className="cursor-pointer rounded border border-blue-100 bg-blue-50/30 p-2.5 text-xs transition hover:border-blue-300"
                      >
                        <div className="flex justify-between font-mono font-semibold text-slate-900">
                          <span>
                            #{hit.rank} {sourceTitle(hit.source_id)} · стр. {hit.page_pdf}
                          </span>
                          <span className="tabular-nums" title="Внутренняя оценка соответствия фрагмента вопросу. Это не вероятность правильности ответа.">{hit.rerank_score.toFixed(3)}</span>
                        </div>
                        <div className="mt-0.5 text-[10px] text-slate-500">
                          {blockTypeLabel(hit.block_type)} · {hit.passed_gate ? "прошёл автоматическую проверку соответствия" : "не прошёл автоматическую проверку соответствия"}
                        </div>
                        <p className="mt-1 text-[11px] text-slate-700 line-clamp-3">{hit.text}</p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Col 4: Gated Tables */}
                <div className="rounded-lg border border-teal-200 bg-white p-4 xl:col-span-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-teal-800">
                    Отдельно найденные таблицы
                  </h3>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-500">Это не четвёртый метод. Таблицы ищутся отдельно от обычных текстовых фрагментов, потому что важны не только слова, но и правильная связь заголовков столбцов со значениями в строках. Найденные таблицы дополнительно проверяются на соответствие вопросу.</p>
                  <div className="mt-3 space-y-2">
                    {searchResult.table_hits.length === 0 ? (
                      <p className="rounded border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500">
                        Подходящие таблицы по этому вопросу не найдены или их оценка соответствия оказалась ниже установленного порога.
                      </p>
                    ) : (
                      searchResult.table_hits.map((t) => (
                        <div
                          key={t.block_id}
                          onClick={() =>
                            openCitationDrawer(t.source_id, t.page_pdf, t.table_id ?? null)
                          }
                          className="cursor-pointer rounded border border-teal-100 bg-teal-50/30 p-2.5 text-xs transition hover:border-teal-300"
                        >
                          <div className="flex justify-between font-mono font-semibold text-slate-900">
                            <span>
                              {sourceTitle(t.source_id)} · стр. {t.page_pdf} · {tableIdLabel(t.table_id)}
                            </span>
                            <span className="tabular-nums" title="Внутренняя оценка соответствия найденной таблицы вопросу. Это не вероятность правильности ответа.">{t.rerank_score.toFixed(3)}</span>
                          </div>
                          <p className="mt-1 text-[11px] font-medium text-slate-800 line-clamp-2">
                            {t.title}
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================= TAB 3: CORPUS, PDF UPLOAD & ALL TABLES ================= */}
        {activeTab === "corpus" && corpus && (
          <div className="space-y-6">
            {/* Incremental PDF Ingestion Card */}
            <section className="rounded-lg border border-slate-200 bg-white p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Добавить научную статью в библиотеку документов
                  </h2>
                  <p className="mt-1 text-xs text-slate-600">
                    Система прочитает PDF-файл, извлечёт текст, таблицы и подписи к рисункам. Если страница содержит только изображение скана, будет предпринята попытка распознать текст. После обработки документ появится в библиотеке и станет доступен для поиска.
                  </p>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleUploadPdf(f);
                    e.target.value = "";
                  }}
                />
                <button
                  type="button"
                  disabled={uploadingPdf}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {uploadingPdf ? "Обработка документа..." : "Выбрать PDF до 25 МБ"}
                </button>
              </div>

              {uploadError && (
                <p className="mt-3 rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  {uploadError}
                </p>
              )}

              {uploadReport && (
                <div className={`mt-3 rounded border p-3 text-xs ${
                  uploadReport.ocr_pages_unresolved.length > 0
                    ? "border-amber-300 bg-amber-50 text-amber-950"
                    : "border-emerald-200 bg-emerald-50/70 text-emerald-900"
                }`}>
                  {uploadReport.ocr_pages_unresolved.length > 0 ? (
                    <AlertTriangle className="mr-1.5 inline h-4 w-4 text-amber-700" />
                  ) : (
                    <CheckCircle2 className="mr-1.5 inline h-4 w-4 text-emerald-700" />
                  )}
                  Добавлен источник <strong className="font-mono">{uploadReport.source.source_id}</strong> (
                  {uploadReport.source.title}): страниц {uploadReport.pages_extracted}, блоков{" "}
                  {uploadReport.blocks_added} фрагментов текста, таблиц {uploadReport.tables_extracted}, рисунков{" "}
                  {uploadReport.figures_extracted}. Распознавание текста потребовалось на страницах{" "}
                  {uploadReport.ocr_pages_detected.length > 0 ? uploadReport.ocr_pages_detected.join(", ") : "не потребовалось"}; успешно обработан{" "}
                  {uploadReport.ocr_pages_processed.length > 0 ? uploadReport.ocr_pages_processed.join(", ") : "0"}.
                  {uploadReport.ocr_pages_unresolved.length > 0 && (
                    <p className="mt-2 font-semibold">
                      Не удалось распознать текст на страницах: {uploadReport.ocr_pages_unresolved.join(", ")}.
                      Эти страницы следует проверить вручную: текст мог быть извлечён не полностью.
                    </p>
                  )}
                  {uploadReport.warnings.map((warning, index) => (
                    <p key={index} className="mt-1">{warning}</p>
                  ))}
                </div>
              )}
            </section>

            {/* Sources Registry */}
            <section className="rounded-lg border border-slate-200 bg-white p-5">
              <h2 className="text-sm font-semibold text-slate-900">
                Список статей ({corpus.sources.length})
              </h2>
              <div className="mt-3 overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50 text-left text-slate-600">
                    <tr>
                      <th className="px-3 py-2 font-semibold" title="Внутренний номер статьи в библиотеке документов.">Код</th>
                      <th className="px-3 py-2 font-semibold">Название и авторы</th>
                      <th className="px-3 py-2 font-semibold" title="Показывает, насколько статья близка к основной теме исследования.">Роль статьи в библиотеке</th>
                      <th className="px-3 py-2 font-semibold" title="Количество страниц, извлечённых текстовых фрагментов и таблиц.">Страниц · фрагментов · таблиц</th>
                      <th className="px-3 py-2 font-semibold">Действия</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {corpus.sources.map((src) => (
                      <tr key={src.source_id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 font-mono font-semibold text-slate-900">
                          {src.source_id}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-medium text-slate-900">{src.title}</div>
                          <div className="text-[11px] text-slate-500">
                            {src.authors} ({src.year}) · {src.local_filename}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600">
                          {sourceRoleLabel(src.role)}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-700 tabular-nums">
                          {src.page_count} · {src.chunk_count} · {src.table_count}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                jumpToInspector(src.source_id, src.available_pages[0] ?? 1)
                              }
                              className="rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50"
                            >
                              Посмотреть страницу
                            </button>
                            {src.is_user_uploaded && (
                              <button
                                type="button"
                                onClick={() => handleDeleteUploadedDoc(src.source_id)}
                                title="Удалить загруженный документ"
                                className="rounded border border-rose-200 p-1 text-rose-700 hover:bg-rose-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Tables & Figure Captions Explorer */}
            <section className="rounded-lg border border-slate-200 bg-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCorpusBlockView("tables")}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                      corpusBlockView === "tables"
                        ? "bg-slate-900 text-white"
                        : "border border-slate-200 text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    Все таблицы ({corpus.stats.table_count} · проверено{" "}
                    {corpus.stats.validated_table_count})
                  </button>
                  <button
                    type="button"
                    onClick={() => setCorpusBlockView("figures")}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                      corpusBlockView === "figures"
                        ? "bg-slate-900 text-white"
                        : "border border-slate-200 text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    Подписи рисунков ({corpus.stats.figure_count})
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {expertMode && corpusBlockView === "figures" && corpusSourceFilter !== "ALL" && (
                    <button
                      type="button"
                      disabled={extractingCharts}
                      onClick={() => handleExtractCharts(corpusSourceFilter)}
                      className="rounded-md border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-800 hover:bg-blue-100 disabled:opacity-50"
                    >
                      {extractingCharts
                        ? "Оцифровка графиков..."
                        : `Оцифровать графики (${corpusSourceFilter})`}
                    </button>
                  )}
                  <select
                    value={corpusSourceFilter}
                    onChange={(e) => setCorpusSourceFilter(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800"
                  >
                    <option value="ALL">Все источники ({corpus.sources.length})</option>
                    {corpus.sources.map((s) => (
                      <option key={s.source_id} value={s.source_id}>
                        {s.title} ({s.source_id})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">Здесь собраны таблицы и описания рисунков, извлечённые из статей. Это помогает находить числовые значения и сохранять связь между значением, названием столбца, веществом, катализатором и условиями эксперимента. Открывать этот список для обычного вопроса необязательно — он нужен для просмотра и проверки исходных данных.</p>
              {chartExtractMsg && (
                <p className="mt-2 font-mono text-xs text-slate-700">{chartExtractMsg}</p>
              )}

              {corpusBlockView === "tables" ? (
                <div className="mt-4 space-y-4">
                  {filteredTables.map((tbl) => (
                    <div
                      key={tbl.block_id}
                      className="rounded-md border border-slate-200 bg-slate-50/40 p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-mono text-xs font-semibold text-slate-900">
                            {sourceTitle(tbl.source_id)} · PDF, стр. {tbl.page_pdf} · {tableIdLabel(tbl.table_id)}
                          </div>
                          <div className="mt-0.5 text-xs font-medium text-slate-800">
                            {tbl.title}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 font-mono text-[11px]">
                          <span className="text-slate-500">{extractionMethodLabel(tbl.extraction_method)}</span>
                          <span
                            className={`rounded px-2 py-0.5 font-semibold ${
                              tbl.validation_passed !== false
                                ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                                : "bg-amber-50 text-amber-800 ring-1 ring-amber-200"
                            }`}
                          >
                            {tbl.validation_passed !== false ? "Проверено" : "Требует проверки"}
                          </span>
                        </div>
                      </div>

                      {tbl.validation_issues.length > 0 && (
                        <div className="mt-2 rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                          Что требует проверки: {tbl.validation_issues.join("; ")}
                        </div>
                      )}

                      {tbl.structured_rows.headers.length > 0 && (
                        <div className="mt-3 overflow-x-auto rounded border border-slate-200 bg-white">
                          <table className="min-w-full divide-y divide-slate-200 text-xs">
                            <thead className="bg-slate-50">
                              <tr>
                                {tbl.structured_rows.headers.map((h, i) => (
                                  <th key={i} className="px-2.5 py-1.5 text-left font-semibold text-slate-700">
                                    {h}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {tbl.structured_rows.rows.slice(0, 12).map((r, rIdx) => (
                                <tr key={rIdx}>
                                  {r.map((cell, cIdx) => (
                                    <td key={cIdx} className="px-2.5 py-1.5 font-mono text-[11px] text-slate-800 tabular-nums">
                                      {cell}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                  {filteredFigures.map((fig) => (
                    <div
                      key={fig.block_id}
                      className="rounded-md border border-slate-200 bg-slate-50/40 p-3.5 text-xs"
                    >
                      <div className="flex justify-between font-mono font-semibold text-slate-900">
                        <span>
                          {sourceTitle(fig.source_id)} · PDF, стр. {fig.page_pdf} · {tableIdLabel(fig.figure_id)}
                        </span>
                        <span className="text-[11px] font-normal text-slate-500">
                          {extractionMethodLabel(fig.extraction_method)}
                        </span>
                      </div>
                      <p className="mt-1.5 leading-relaxed text-slate-700">{fig.text}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* ================= TAB 4: PDF & PAGE INSPECTOR ================= */}
        {activeTab === "inspector" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={inspectSourceId}
                  onChange={(e) => {
                    const nextSrc = e.target.value;
                    setInspectSourceId(nextSrc);
                    const info = corpus?.sources.find((s) => s.source_id === nextSrc);
                    setInspectPagePdf(info?.available_pages[0] ?? 1);
                  }}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900"
                >
                  {(corpus?.sources ?? []).map((s) => (
                    <option key={s.source_id} value={s.source_id}>
                      {s.title} ({s.source_id})
                    </option>
                  ))}
                </select>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      const idx = availablePages.indexOf(inspectPagePdf);
                      if (idx > 0) setInspectPagePdf(availablePages[idx - 1]);
                    }}
                    className="rounded border border-slate-200 p-1.5 hover:bg-slate-50"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <select
                    value={inspectPagePdf}
                    onChange={(e) => setInspectPagePdf(Number(e.target.value))}
                    className="rounded border border-slate-300 px-2.5 py-1.5 font-mono text-xs tabular-nums"
                  >
                    {availablePages.map((p) => (
                      <option key={p} value={p}>
                        PDF, стр. {p}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      const idx = availablePages.indexOf(inspectPagePdf);
                      if (idx >= 0 && idx < availablePages.length - 1) {
                        setInspectPagePdf(availablePages[idx + 1]);
                      }
                    }}
                    className="rounded border border-slate-200 p-1.5 hover:bg-slate-50"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {selectedSourceInfo && (
                <div className="text-xs text-slate-500">
                  {selectedSourceInfo.title}
                </div>
              )}
            </div>

            <p className="rounded-lg border border-blue-100 bg-blue-50/60 px-4 py-3 text-xs leading-relaxed text-blue-900">Здесь можно проверить качество чтения статьи программой. Слева показаны извлечённые текст, таблицы и подписи к рисункам; справа — та же страница исходного документа. Сравните их, если нужно убедиться, что программа не пропустила числа, формулы, строки таблицы или подписи.</p>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              {/* Left: text and tables extracted from the PDF page */}
              <div className="space-y-4 lg:col-span-6">
                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Что система извлекла со страницы {selectedSourceInfo?.title ?? inspectSourceId}, PDF стр. {inspectPagePdf}
                  </h3>
                  {inspectLoading ? (
                    <p className="mt-4 text-xs text-slate-500">Загрузка...</p>
                  ) : inspectData?.blocks && inspectData.blocks.length > 0 ? (
                    <div className="mt-3 space-y-3">
                      {inspectData.blocks.map((b) => (
                        <div key={b.block_id} className="rounded border border-slate-200 bg-slate-50/50 p-3">
                          <div className="flex justify-between font-mono text-[11px] text-slate-600">
                            <span className="font-semibold text-slate-900">{b.title}</span>
                            <span>{blockTypeLabel(b.block_type)}</span>
                          </div>
                          <pre className="mt-2 whitespace-pre-wrap font-mono text-xs leading-relaxed text-slate-800">
                            {b.markdown || b.text}
                          </pre>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-4 text-xs text-slate-500">На этой странице не удалось извлечь текст, таблицы или подписи к рисункам.</p>
                  )}
                </div>
              </div>

              {/* Right: Embedded PDF Preview */}
              <div className="rounded-lg border border-slate-200 bg-white p-4 lg:col-span-6">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Исходная страница статьи
                </h3>
                {inspectData?.has_pdf_file || selectedSourceInfo?.has_pdf_file ? (
                  <iframe
                    key={`${inspectSourceId}-${inspectPagePdf}`}
                    title={`PDF ${inspectSourceId}`}
                    src={`/api/pdf/${encodeURIComponent(inspectSourceId)}#page=${inspectPagePdf}`}
                    className="mt-3 h-[720px] w-full rounded border border-slate-200 bg-slate-100"
                  />
                ) : (
                  <div className="mt-3 rounded-md border border-amber-200 bg-amber-50/60 p-5 text-xs leading-relaxed text-amber-900">
                    Исходный бинарный PDF для источника <strong className="font-mono">{inspectSourceId}</strong> отсутствует в локальном каталоге{" "}
                    в локальной библиотеке нет исходного файла этой статьи. Доступны только ранее извлечённые текст и таблицы.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ================= TAB 5: LIVE BENCHMARK & AUDITED V2 SUITE ================= */}
        {activeTab === "benchmark" && (
          <div className="space-y-6">
            {/* End-to-end answer benchmark */}
            <section className="rounded-lg border border-indigo-200 bg-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Проверка качества готовых ответов
                  </h2>
                  <p className="mt-1 max-w-3xl text-xs text-slate-600">
                    Эта проверка имитирует обычную работу пользователя: для каждого вопроса система заново ищет информацию в статьях и составляет ответ. Затем программа сравнивает его с заранее подготовленным правильным результатом: проверяет обязательные факты, числа, единицы измерения, ссылки на страницы и таблицы, а также отказ от ответа, если сведений в статьях нет. Для текущей настройки используйте основные вопросы; независимый набор оставляйте для заключительной проверки.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={benchmarkDataset}
                    onChange={(e) => {
                      const nextDs = e.target.value as "evaluation_dataset_v3.json" | "evaluation_dataset_v2.json";
                      setBenchmarkDataset(nextDs);
                      if (nextDs === "evaluation_dataset_v3.json" && answerBenchSplit === "blind_test") {
                        setAnswerBenchSplit("dev");
                      }
                      if (nextDs === "evaluation_dataset_v3.json" && benchmarkSplit === "blind_test") {
                        setBenchmarkSplit("dev");
                      }
                    }}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium"
                  >
                    <option value="evaluation_dataset_v3.json">Вопросы для разработки и настройки (28 вопросов, статьи A01–A11)</option>
                    <option value="evaluation_dataset_v2.json">Ранее использовавшийся набор вопросов (18 вопросов)</option>
                  </select>
                  <select
                    value={answerBenchSplit}
                    onChange={(e) => setAnswerBenchSplit(e.target.value as "dev" | "blind_test" | "diagnostic_controls" | "all")}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium"
                  >
                    <option value="dev">
                      {benchmarkDataset === "evaluation_dataset_v3.json" ? "Основные вопросы для настройки (24)" : "Основные вопросы прежнего набора (8)"}
                    </option>
                    <option value="diagnostic_controls">
                      {benchmarkDataset === "evaluation_dataset_v3.json" ? "Дополнительные контрольные вопросы (4)" : "Дополнительные контрольные вопросы прежнего набора (3)"}
                    </option>
                    {benchmarkDataset === "evaluation_dataset_v2.json" && (
                      <option value="blind_test">Независимая итоговая проверка прежнего набора (7 вопросов)</option>
                    )}
                    <option value="all">Все вопросы набора</option>
                  </select>
                  <button
                    type="button"
                    disabled={answerBenchLoading}
                    onClick={runAnswerBenchmarkUI}
                    className="inline-flex items-center gap-1.5 rounded-md bg-indigo-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-800 disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {answerBenchLoading ? "Генерация ответов..." : "Оценить ответы"}
                  </button>
                </div>
              </div>

              {answerBenchError && <p className="mt-3 text-xs text-rose-700">{answerBenchError}</p>}
              {answerBenchReport && (
                <div className="mt-4 space-y-4 border-t border-slate-100 pt-4">
                  <div className="flex flex-wrap gap-x-4 text-xs text-slate-500">
                    <span>Какие вопросы проверялись: {splitLabel(answerBenchReport.split_filter)}</span>
                    <span>·</span>
                    <span>Вопросов: {answerBenchReport.cases_total}</span>
                    <span>·</span>
                    <span>Среднее время: {answerBenchReport.summary.mean_elapsed_seconds.toFixed(2)} с/кейс</span>
                    <span>·</span>
                    <span>Версия набора вопросов: {answerBenchReport.dataset_version}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8">
                    {[
                      ["Факты", answerBenchReport.summary.mean_key_fact_coverage],
                      ["Числа", answerBenchReport.summary.mean_numeric_fact_accuracy],
                      ["Единицы", answerBenchReport.summary.mean_unit_preservation],
                      ["Точность ссылок", answerBenchReport.summary.mean_citation_precision],
                      ["Полнота ссылок", answerBenchReport.summary.mean_citation_recall],
                      ["Правильный отказ", answerBenchReport.summary.correct_abstention_rate],
                      ["Ложный ответ", answerBenchReport.summary.false_answer_rate],
                      ["Ошибочный отказ при наличии ответа", answerBenchReport.summary.answerable_refusal_rate],
                    ].map(([label, value]) => (
                      <div key={String(label)} className="rounded border border-slate-200 p-2.5">
                        <div className="text-[10px] text-slate-500">{label}</div>
                        <div className="mt-1 font-mono text-sm font-semibold tabular-nums">
                          {typeof value === "number" ? pct(value) : "не рассчитывалось"}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                    <div className="rounded border border-slate-200 p-2.5 text-xs">
                      Доля ответов со ссылкой на нужную таблицу: <strong>{answerBenchReport.summary.gold_table_citation_rate === null ? "не рассчитывалось" : pct(answerBenchReport.summary.gold_table_citation_rate)}</strong>
                    </div>
                    <div className="rounded border border-slate-200 p-2.5 text-xs">
                      Ответ таблицей: <strong>{answerBenchReport.summary.table_response_rate === null ? "не рассчитывалось" : pct(answerBenchReport.summary.table_response_rate)}</strong>
                    </div>
                    <div className="rounded border border-slate-200 p-2.5 text-xs">
                      Точность сведений в строках таблиц: <strong>{answerBenchReport.summary.table_assertion_accuracy === null ? "нет эталонных данных для сравнения" : pct(answerBenchReport.summary.table_assertion_accuracy)}</strong>
                    </div>
                  </div>
                  <div className="overflow-x-auto rounded border border-slate-200">
                    <table className="min-w-full divide-y divide-slate-200 text-xs">
                      <thead className="bg-slate-50 text-left text-slate-600">
                        <tr>
                          <th className="px-3 py-2">Вопрос</th>
                          <th className="px-3 py-2">Ожидалось / получено</th>
                          <th className="px-3 py-2">Факты</th>
                          <th className="px-3 py-2">Числа</th>
                          <th className="px-3 py-2">Единицы</th>
                          <th className="px-3 py-2">Точность / полнота ссылок</th>
                          <th className="px-3 py-2">Таблица</th>
                          <th className="px-3 py-2">Время</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono text-[11px] tabular-nums">
                        {answerBenchReport.per_case.map((item) => (
                          <tr key={item.id} className="align-top hover:bg-slate-50">
                            <td className="px-3 py-2 font-semibold">{item.id}</td>
                            <td className="px-3 py-2">{behaviorLabel(item.expected_behavior)} / {behaviorLabel(item.actual_behavior)}</td>
                            <td className="px-3 py-2">{item.key_fact_coverage === null ? "—" : pct(item.key_fact_coverage)}</td>
                            <td className="px-3 py-2">{item.numeric_fact_accuracy === null ? "—" : pct(item.numeric_fact_accuracy)}</td>
                            <td className="px-3 py-2">{item.unit_preservation === null ? "—" : pct(item.unit_preservation)}</td>
                            <td className="px-3 py-2">{pct(item.citation_precision)} / {pct(item.citation_recall)}</td>
                            <td className="px-3 py-2">{item.gold_table_cited === null ? "—" : item.gold_table_cited ? "ссылка есть" : "ссылки нет"}</td>
                            <td className="px-3 py-2">{item.elapsed_seconds.toFixed(2)} с</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <details className="rounded border border-amber-200 bg-amber-50/50 p-3">
                    <summary className="cursor-pointer text-xs font-semibold text-amber-900">Ограничения интерпретации метрик</summary>
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-[11px] text-amber-900">
                      {answerBenchReport.limitations.map((limitation) => <li key={limitation}>{limitation}</li>)}
                    </ul>
                  </details>
                </div>
              )}
            </section>

            {/* Live Reproducible Benchmark Runner */}
            <section className="rounded-lg border border-slate-200 bg-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Сравнение методов поиска на одинаковых вопросах
                  </h2>
                  <p className="mt-1 text-xs text-slate-600">
                    Все способы поиска проверяются на одних и тех же вопросах и статьях. Это позволяет сравнить, как часто каждый способ находит страницу с правильным ответом и насколько высоко она оказывается в списке. Раздел предназначен для исследования и настройки системы, а не для повседневной работы с вопросами.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={benchmarkSplit}
                    onChange={(e) =>
                      setBenchmarkSplit(
                        e.target.value as "all" | "dev" | "blind_test" | "diagnostic_controls"
                      )
                    }
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium"
                  >
                    <option value="all">Все вопросы ({benchmarkDataset === "evaluation_dataset_v3.json" ? "28" : "18"})</option>
                    <option value="dev">Вопросы для настройки системы</option>
                    {benchmarkDataset === "evaluation_dataset_v2.json" && (
                      <option value="blind_test">Независимая итоговая проверка прежнего набора</option>
                    )}
                    <option value="diagnostic_controls">Дополнительные проверочные вопросы</option>
                  </select>
                  <button
                    type="button"
                    disabled={liveBenchLoading}
                    onClick={runLiveBenchmark}
                    className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {liveBenchLoading ? "Запуск..." : "Запустить оценку сейчас"}
                  </button>
                </div>
              </div>

              {liveBenchError && (
                <p className="mt-3 text-xs text-rose-700">{liveBenchError}</p>
              )}

              {liveBenchReport && (
                <div className="mt-4 space-y-5 border-t border-slate-100 pt-4">
                  <div className="flex flex-wrap gap-x-4 text-xs text-slate-500">
                    <span>Какие вопросы проверялись: {splitLabel(liveBenchReport.split_filter)}</span>
                    <span>·</span>
                    <span>Поиск по смыслу: {semanticBackendLabel(liveBenchReport.semantic_backend)}</span>
                    <span>·</span>
                    <span>Самостоятельный поиск по смыслу: {semanticBackendLabel(liveBenchReport.semantic_only_backend)}</span>
                    <span>·</span>
                    <span className="font-mono tabular-nums">
                      Нужная таблица на первом месте: {pct(liveBenchReport.table_retrieval_summary.hit_at_1)} · в первых трёх:{" "}
                      {pct(liveBenchReport.table_retrieval_summary.hit_at_3)} · средняя оценка позиции:{" "}
                      {liveBenchReport.table_retrieval_summary.mrr.toFixed(3)}
                    </span>
                  </div>

                  <div className="overflow-x-auto rounded border border-slate-200">
                    <table className="min-w-full divide-y divide-slate-200 text-xs">
                      <thead className="bg-slate-50 text-left text-slate-600">
                        <tr>
                          <th className="px-3 py-2 font-semibold">Способ поиска</th>
                          <th className="px-3 py-2 font-semibold">Вопросов</th>
                          <th title="Доля вопросов, для которых нужная страница оказалась первой." className="px-3 py-2 font-semibold">Нужная страница — 1-я</th>
                          <th title="Доля вопросов, для которых нужная страница попала в первые три результата." className="px-3 py-2 font-semibold">В первых 3</th>
                          <th title="Доля вопросов, для которых нужная страница попала в первые пять результатов." className="px-3 py-2 font-semibold">В первых 5</th>
                          <th title="Доля вопросов, для которых нужная страница попала в первые десять результатов." className="px-3 py-2 font-semibold">В первых 10</th>
                          <th title="Показатель выше, если нужная страница находится ближе к началу списка." className="px-3 py-2 font-semibold">Положение нужной страницы</th>
                          <th title="Оценивает, насколько правильно упорядочены первые пять результатов." className="px-3 py-2 font-semibold">Качество порядка</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                        {liveBenchReport.summary_by_method.map((row) => (
                          <tr key={row.method} className="hover:bg-slate-50">
                            <td className="px-3 py-2 font-sans font-medium text-slate-900">
                              {retrievalMethodLabel(row.method)}
                            </td>
                            <td className="px-3 py-2">{row.cases_evaluated}</td>
                            <td className="px-3 py-2">{pct(row.success_at_1)}</td>
                            <td className="px-3 py-2">{pct(row.success_at_3)}</td>
                            <td className="px-3 py-2">{pct(row.success_at_5)}</td>
                            <td className="px-3 py-2">{pct(row.success_at_10)}</td>
                            <td className="px-3 py-2">{row.mrr_at_5.toFixed(3)}</td>
                            <td className="px-3 py-2">{row.ndcg_at_5.toFixed(3)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="overflow-x-auto rounded border border-slate-200">
                    <table className="min-w-full divide-y divide-slate-200 text-xs">
                      <thead className="bg-slate-50 text-left text-slate-600">
                        <tr>
                          <th className="px-3 py-2 font-semibold">Вопрос и тип проверки</th>
                          <th className="px-3 py-2 font-semibold">Страницы с правильным ответом</th>
                          <th className="px-3 py-2 font-semibold">Прежний поиск по словам</th>
                          <th className="px-3 py-2 font-semibold">Поиск с 39 ручными правилами</th>
                          <th className="px-3 py-2 font-semibold">Поиск по словам</th>
                          <th className="px-3 py-2 font-semibold">Поиск по смыслу</th>
                          <th className="px-3 py-2 font-semibold">Объединённый поиск</th>
                          <th className="px-3 py-2 font-semibold">После повторной сортировки</th>
                          <th className="px-3 py-2 font-semibold">Место нужной таблицы</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono text-[11px] tabular-nums">
                        {liveBenchReport.per_case.map((c) => (
                          <tr key={c.id} className="hover:bg-slate-50">
                            <td className="px-3 py-2">
                              <span className="font-semibold text-slate-900">Вопрос {c.id}</span>{" "}
                              <span className="text-slate-500">({splitLabel(c.split)})</span>
                              <p className="mt-1 max-w-xs whitespace-normal font-sans text-[10px] leading-relaxed text-slate-600">{c.question}</p>
                            </td>
                            <td className="px-3 py-2 text-slate-700">
                              {c.gold_pages.map((g) => `${g.source_id}, PDF стр. ${g.page_pdf}`).join("; ")}
                            </td>
                            <td className="px-3 py-2">{c.ranks.bm25_raw ?? "не найдена"}</td>
                            <td className="px-3 py-2">{c.ranks.legacy_overfitted_bm25 ?? "не найдена"}</td>
                            <td className="px-3 py-2">{c.ranks.bm25_only ?? "не найдена"}</td>
                            <td className="px-3 py-2">{c.ranks.semantic_only ?? "не найдена"}</td>
                            <td className="px-3 py-2">{c.ranks.hybrid_rrf ?? "не найдена"}</td>
                            <td className={`px-3 py-2 font-semibold ${
                              c.ranks.hybrid_reranked !== null && c.ranks.hybrid_reranked <= 3
                                ? "text-emerald-700"
                                : "text-amber-700"
                            }`}>{c.ranks.hybrid_reranked ?? "не найдена"}</td>
                            <td className="px-3 py-2">{c.gold_table_rank ?? "не найдена"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </section>

            {/* Dataset v2 Reference & Archived Historical Baseline Audit */}
            {benchmark && (
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <details className="rounded-lg border border-slate-200 bg-white p-5">
                  <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-slate-500">Исторические результаты прежней версии системы</summary>
                  <div className="mt-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Результаты прежней версии
                  </h3>
                  <p className="mt-1 text-xs text-slate-600">
                    Эти результаты оставлены только для истории и сравнения с прежней версией программы. Они не показывают качество текущей версии. Проверка была небольшой — всего пять ответов.
                  </p>
                  {benchmark.structured_gen_v2?.summary && (
                    <div className="mt-3 grid grid-cols-3 gap-2 font-mono text-xs tabular-nums">
                      <div className="rounded border border-slate-200 p-2.5">
                        <div className="text-[11px] text-slate-500">Ответ в требуемом формате</div>
                        <div className="font-semibold">
                          {benchmark.structured_gen_v2.summary.valid_json}/
                          {benchmark.structured_gen_v2.summary.runs}
                        </div>
                      </div>
                      <div className="rounded border border-slate-200 p-2.5">
                        <div className="text-[11px] text-slate-500">Полностью верные ответы</div>
                        <div className="font-semibold text-amber-700">
                          {benchmark.structured_gen_v2.summary.full_passes}/
                          {benchmark.structured_gen_v2.summary.runs}
                        </div>
                      </div>
                      <div className="rounded border border-slate-200 p-2.5">
                        <div className="text-[11px] text-slate-500">Среднее время ответа</div>
                        <div className="font-semibold">
                          {benchmark.structured_gen_v2.summary.mean_elapsed_seconds} с
                        </div>
                      </div>
                    </div>
                  )}
                  </div>
                </details>

                <div className="rounded-lg border border-slate-200 bg-white p-5">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Вопросы, используемые для проверки системы{" "}
                    {benchmarkDataset === "evaluation_dataset_v3.json"
                      ? `${benchmark.dataset_v3?.cases?.length ?? 0} вопросов для настройки`
                      : `${benchmark.dataset_v2?.cases?.length ?? 0} вопросов прежнего набора`}
                  </h3>
                  <div className="mt-3 max-h-72 space-y-2 overflow-y-auto pr-1">
                    {((benchmarkDataset === "evaluation_dataset_v3.json"
                      ? benchmark.dataset_v3?.cases
                      : benchmark.dataset_v2?.cases) ?? []
                    ).map((tc) => (
                      <div
                        key={tc.id}
                        className="flex items-start justify-between gap-2 rounded border border-slate-200 p-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-mono text-[11px] font-semibold text-slate-900">
                            Тип вопроса: {splitLabel(tc.split)} · Ожидаемое поведение: {behaviorLabel(tc.expected_behavior)}
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-600 line-clamp-2">
                            {tc.question}
                          </p>
                          {tc.audit_note && (
                            <p className="mt-0.5 text-[10px] text-blue-700">{tc.audit_note}</p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => runAnswer(tc.question)}
                          className="shrink-0 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50"
                        >
                          Проверить
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      <EvidenceDrawer
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        target={drawerTarget}
        matchedSelectedBlock={matchedDrawerBlock}
        pageInspection={drawerPageData}
        loading={drawerLoading}
        onInspectPdf={jumpToInspector}
      />
    </div>
  );
}
