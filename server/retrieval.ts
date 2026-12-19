import fs from "node:fs";
import path from "node:path";
import {
  embedSingleQuery,
  embedTextsBatch,
  generateStructuredObjectDetailed,
  isGeminiConfigured,
  ThinkingLevel,
  Type,
} from "./geminiClient";
import type { EvidenceBlock, EvidenceStore, PageContent, RawChunk } from "./evidenceStore";
import {
  expandGeneralScientificQuery,
  expandLegacyOverfittedQuery,
  normalizeForIndexing,
  tokenizeNormalized,
} from "./textNormalization";

interface Bm25Doc {
  frequencies: Map<string, number>;
  length: number;
}

interface Bm25Index {
  documents: Bm25Doc[];
  documentFrequencies: Map<string, number>;
  averageLength: number;
}

interface SparseTfIdfVec {
  weights: Map<string, number>;
  norm: number;
}

export interface BlockSearchHit {
  block: EvidenceBlock;
  bm25_rank: number | null;
  bm25_score: number | null;
  semantic_rank: number | null;
  semantic_score: number | null;
  rrf_score: number;
  rerank_score: number;
  rerank_reason?: string;
  matched_terms: string[];
  passed_gate: boolean;
}

export interface LegacyPageHit {
  source_id: string;
  page_pdf: number;
  file_name: string;
  chunk_id: string;
  text: string;
  score: number;
  rank: number;
}

interface EmbeddingCacheFile {
  model: string;
  vectors: Record<string, { content_hash: string; values: number[] }>;
}

const EMBED_CACHE_PATH = path.join(process.cwd(), "data_processed", "embeddings_v2.json");

function buildBm25Index(texts: string[]): Bm25Index {
  const documents: Bm25Doc[] = [];
  const documentFrequencies = new Map<string, number>();
  let totalLength = 0;

  for (const txt of texts) {
    const tokens = tokenizeNormalized(txt);
    const frequencies = new Map<string, number>();
    for (const tok of tokens) {
      frequencies.set(tok, (frequencies.get(tok) ?? 0) + 1);
    }
    documents.push({ frequencies, length: tokens.length });
    totalLength += tokens.length;

    for (const uniq of frequencies.keys()) {
      documentFrequencies.set(uniq, (documentFrequencies.get(uniq) ?? 0) + 1);
    }
  }

  return {
    documents,
    documentFrequencies,
    averageLength: documents.length > 0 ? totalLength / documents.length : 1,
  };
}

function searchBm25(
  queryTokens: string[],
  index: Bm25Index,
  topK: number
): Array<{ position: number; score: number }> {
  if (queryTokens.length === 0 || index.documents.length === 0) return [];
  const N = index.documents.length;
  const k1 = 1.5;
  const b = 0.75;
  const uniqueTokens = Array.from(new Set(queryTokens));
  const scores: Array<{ position: number; score: number }> = [];

  for (let pos = 0; pos < N; pos++) {
    const doc = index.documents[pos];
    let score = 0;
    for (const term of uniqueTokens) {
      const freq = doc.frequencies.get(term) ?? 0;
      if (freq === 0) continue;
      const df = index.documentFrequencies.get(term) ?? 0;
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      const denom = freq + k1 * (1 - b + (b * doc.length) / index.averageLength);
      score += idf * ((freq * (k1 + 1)) / denom);
    }
    if (score > 0) {
      scores.push({ position: pos, score });
    }
  }

  scores.sort((aScore, bScore) => bScore.score - aScore.score);
  return scores.slice(0, topK);
}

function buildCharTrigramVec(text: string): SparseTfIdfVec {
  const clean = normalizeForIndexing(text).toLowerCase().replace(/\s+/g, " ").trim();
  const weights = new Map<string, number>();
  for (let i = 0; i <= clean.length - 3; i++) {
    const tri = clean.slice(i, i + 3);
    weights.set(tri, (weights.get(tri) ?? 0) + 1);
  }
  for (const tok of tokenizeNormalized(text)) {
    const key = `w:${tok}`;
    weights.set(key, (weights.get(key) ?? 0) + 2);
  }
  let sumSq = 0;
  for (const v of weights.values()) sumSq += v * v;
  return { weights, norm: Math.sqrt(sumSq) || 1 };
}

function sparseCosine(a: SparseTfIdfVec, b: SparseTfIdfVec): number {
  let dot = 0;
  const [small, large] = a.weights.size < b.weights.size ? [a.weights, b.weights] : [b.weights, a.weights];
  for (const [k, v] of small.entries()) {
    const other = large.get(k);
    if (other !== undefined) dot += v * other;
  }
  return dot / (a.norm * b.norm);
}

function denseCosine(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

const NON_CATALYST_SLASH_TOKENS = new Set([
  "ml/min", "m2/g", "kj/mol", "v/v", "w/w", "wt/vol", "mg/ml", "mg/l",
  "mmol/g", "l/min", "h2/air", "h2/co", "co/h2", "o2/n2", "co2/ch4",
  "h2o/h2", "h2/n2", "n2/o2", "ch4/o2", "co/co2", "min-1",
]);

function extractChemicalAndEntityTokens(text: string): string[] {
  const norm = normalizeForIndexing(text);
  const slashMatches =
    norm.match(/\b(?:\([A-Za-z0-9-]+\)|(?:[A-Z][a-z]?\d*-?)+)(?:\/[A-Za-z0-9()-]+)+\b/g) ?? [];
  const entityMatches =
    norm.match(
      /\b(?:[0-9]+(?:\.[0-9]+)?\s*(?:Pt|Pd|Rh|Ru|Ir|Ni|Fe|Cu|Au|Co)[A-Za-z0-9/-]*|Table\s*\d+|Fig\.?\s*\d+|SOFC|VOCs?|BTEX|NH3|NOx|N2O|SiC|Al2O3|TiO2|SiO2|CeO2|ZrO2|Pt|Pd|Rh|Ru|Ir|Ni|Fe|Cu|Au)\b/gi
    ) ?? [];
  const matches = [...slashMatches, ...entityMatches];
  if (matches.length === 0) return [];
  return Array.from(
    new Set(
      matches
        .map((m) => m.toLowerCase().replace(/\s+/g, ""))
        .filter((tok) => !NON_CATALYST_SLASH_TOKENS.has(tok) && !/^\d+(?:\.\d+)?\/min$/.test(tok))
    )
  );
}

function scorePairwiseCrossEncoder(
  query: string,
  queryTokens: string[],
  block: EvidenceBlock,
  queryEntities: string[],
  compoundCatalysts: string[]
): { score: number; reason: string } {
  const docNorm = normalizeForIndexing(`${block.title} ${block.section_title} ${block.text}`).toLowerCase();
  const qNorm = normalizeForIndexing(query).toLowerCase();
  const docTokens = tokenizeNormalized(docNorm);
  const docTokenSet = new Set(docTokens);

  // 1. Exact query bigram/trigram window proximity
  const cleanQWords = Array.from(new Set(queryTokens)).filter((t) => t.length >= 2);
  let bigramHits = 0;
  let totalBigrams = 0;
  for (let i = 0; i < cleanQWords.length - 1; i++) {
    const a = cleanQWords[i];
    const b = cleanQWords[i + 1];
    totalBigrams++;
    const idxA = docNorm.indexOf(a);
    const idxB = docNorm.indexOf(b);
    if (idxA !== -1 && idxB !== -1 && Math.abs(idxA - idxB) <= 90) {
      bigramHits++;
    }
  }
  const proximityScore = totalBigrams > 0 ? bigramHits / totalBigrams : 0;

  // 2. Numeric & unit exact anchor alignment
  const queryNums = qNorm.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
  let numMatched = 0;
  for (const num of queryNums) {
    if (new RegExp(`(?<![0-9.])${num.replace(".", "\\.")}(?![0-9.])`).test(docNorm)) {
      numMatched++;
    }
  }
  const numScore = queryNums.length > 0 ? numMatched / queryNums.length : 0;

  // 3. Entity & compound catalyst match
  let entityHits = 0;
  for (const ent of queryEntities) {
    if (docNorm.includes(ent)) entityHits++;
  }
  const entityScore = queryEntities.length > 0 ? entityHits / queryEntities.length : 0;
  const compoundPresent = compoundCatalysts.length === 0 || compoundCatalysts.some((c) => docNorm.includes(c));

  // 4. Token coverage & title boost
  const matchedCount = cleanQWords.filter((t) => docTokenSet.has(t)).length;
  const tokCoverage = cleanQWords.length > 0 ? matchedCount / Math.min(cleanQWords.length, 10) : 0;
  const titleLower = normalizeForIndexing(block.title).toLowerCase();
  const titleHits = cleanQWords.filter((t) => titleLower.includes(t)).length;
  const titleScore = cleanQWords.length > 0 ? Math.min(1, titleHits / Math.min(cleanQWords.length, 4)) : 0;

  let combined =
    0.34 * tokCoverage +
    0.26 * proximityScore +
    0.20 * entityScore +
    0.12 * numScore +
    0.08 * titleScore;

  if (!compoundPresent) {
    combined = Math.max(0, combined - 0.55);
  }

  return {
    score: Math.max(0, Math.min(1, Number(combined.toFixed(4)))),
    reason: `tok=${matchedCount}/${cleanQWords.length}, prox=${bigramHits}/${totalBigrams}, ent=${entityHits}/${queryEntities.length}`,
  };
}

export class HybridRetriever {
  private store: EvidenceStore;
  private blockBm25Index!: Bm25Index;
  private tableBm25Index!: Bm25Index;
  private legacyChunkBm25Index!: Bm25Index;
  private pageBm25Index!: Bm25Index;
  private pageRecords: PageContent[] = [];
  private localSemanticVecs: SparseTfIdfVec[] = [];
  private denseVectors = new Map<string, { content_hash: string; values: number[] }>();
  private queryEmbeddingCache = new Map<string, number[]>();

  constructor(store: EvidenceStore) {
    this.store = store;
    this.loadEmbeddingCache();
    this.rebuildIndices();
  }

  public rebuildIndices(): void {
    this.blockBm25Index = buildBm25Index(
      this.store.blocks.map((b) => `${b.title} ${b.section_title} ${b.normalized_text}`)
    );
    this.tableBm25Index = buildBm25Index(
      this.store.tableBlocks.map((t) => `${t.table_id ?? ""} ${t.title} ${t.normalized_text}`)
    );
    this.legacyChunkBm25Index = buildBm25Index(this.store.legacyChunks.map((c) => c.text));
    this.pageRecords = Array.from((this.store.pages ?? new Map<string, PageContent>()).values());
    this.pageBm25Index = buildBm25Index(this.pageRecords.map((p) => p.text));
    this.localSemanticVecs = this.store.blocks.map((b) =>
      buildCharTrigramVec(`${b.title} ${b.normalized_text}`)
    );
  }

  private loadEmbeddingCache(): void {
    if (!fs.existsSync(EMBED_CACHE_PATH)) return;
    try {
      const raw = fs.readFileSync(EMBED_CACHE_PATH, "utf-8");
      const parsed = JSON.parse(raw) as EmbeddingCacheFile;
      if (parsed && parsed.vectors && parsed.model === "gemini-embedding-2") {
        for (const [blockId, entry] of Object.entries(parsed.vectors)) {
          this.denseVectors.set(blockId, entry);
        }
      }
    } catch {
      // Ignore corrupt cache
    }
  }

  private saveEmbeddingCache(): void {
    const out: EmbeddingCacheFile = {
      model: "gemini-embedding-2",
      vectors: Object.fromEntries(this.denseVectors.entries()),
    };
    fs.mkdirSync(path.dirname(EMBED_CACHE_PATH), { recursive: true });
    fs.writeFileSync(EMBED_CACHE_PATH, JSON.stringify(out), "utf-8");
  }

  public getEmbeddingStatus(): {
    gemini_configured: boolean;
    cached_blocks: number;
    total_blocks: number;
    coverage_ratio: number;
    per_source: Array<{ source_id: string; cached: number; total: number; ratio: number }>;
  } {
    let validCached = 0;
    const perSourceCounts = new Map<string, { cached: number; total: number }>();

    for (const src of this.store.sources ?? []) {
      perSourceCounts.set(src.source_id, { cached: 0, total: 0 });
    }

    for (const b of this.store.blocks) {
      const counts = perSourceCounts.get(b.source_id) ?? { cached: 0, total: 0 };
      counts.total += 1;
      const entry = this.denseVectors.get(b.block_id);
      if (entry && entry.content_hash === b.content_hash && entry.values.length > 0) {
        validCached++;
        counts.cached += 1;
      }
      perSourceCounts.set(b.source_id, counts);
    }

    const total = this.store.blocks.length;
    const per_source = Array.from(perSourceCounts.entries()).map(([source_id, c]) => ({
      source_id,
      cached: c.cached,
      total: c.total,
      ratio: c.total > 0 ? Number((c.cached / c.total).toFixed(3)) : 0,
    }));

    return {
      gemini_configured: isGeminiConfigured(),
      cached_blocks: validCached,
      total_blocks: total,
      coverage_ratio: total > 0 ? Number((validCached / total).toFixed(3)) : 0,
      per_source,
    };
  }

  public async ensureEmbeddingsForCorpus(
    maxToEmbed = 120,
    sourceIdFilter?: string
  ): Promise<{
    embedded_now: number;
    cached_total: number;
    total_blocks: number;
  }> {
    if (!isGeminiConfigured()) {
      throw new Error("GEMINI_API_KEY не задан — генерация плотных эмбеддингов невозможна.");
    }
    const normalizedFilter = sourceIdFilter?.trim().toUpperCase();
    const missing = this.store.blocks.filter((b) => {
      if (normalizedFilter && b.source_id.toUpperCase() !== normalizedFilter) {
        return false;
      }
      const entry = this.denseVectors.get(b.block_id);
      return !entry || entry.content_hash !== b.content_hash || entry.values.length === 0;
    });

    const batch = missing.slice(0, maxToEmbed);
    if (batch.length > 0) {
      const texts = batch.map(
        (b) => `[${b.source_id}, p.${b.page_pdf}, ${b.block_type}] ${b.title}\n${b.text.slice(0, 900)}`
      );
      const vectors = await embedTextsBatch(texts, "RETRIEVAL_DOCUMENT");
      batch.forEach((b, i) => {
        if (vectors[i] && vectors[i].length > 0) {
          this.denseVectors.set(b.block_id, {
            content_hash: b.content_hash,
            values: vectors[i],
          });
        }
      });
      this.saveEmbeddingCache();
    }

    const status = this.getEmbeddingStatus();
    return {
      embedded_now: batch.length,
      cached_total: status.cached_blocks,
      total_blocks: status.total_blocks,
    };
  }

  /**
   * Raw page-level BM25 across all loaded corpus PDFs (A01-A11) with no query bridge,
   * no structured tables, no semantic vectors, and no reranking (fair Simple RAG baseline).
   */
  public rankRawPageBm25(query: string, topK = 10): LegacyPageHit[] {
    const tokens = tokenizeNormalized(query);
    const hits = searchBm25(tokens, this.pageBm25Index, this.pageRecords.length);
    return hits.slice(0, topK).map((h, idx) => {
      const page = this.pageRecords[h.position];
      return {
        source_id: page.source_id,
        page_pdf: page.page_pdf,
        file_name: page.file_name,
        chunk_id: `${page.source_id}:p${page.page_pdf}:raw_bm25`,
        text: page.text,
        score: h.score,
        rank: idx + 1,
      };
    });
  }

  /**
   * Legacy BM25 raw (page-level) over raw chunks.jsonl for audit baseline comparison.
   */
  public rankLegacyBm25Raw(query: string, topK = 10): LegacyPageHit[] {
    const tokens = tokenizeNormalized(query);
    return this.rankLegacyChunksToPages(tokens, topK);
  }

  /**
   * Legacy 39-rule overfitted BM25 (page-level) retained strictly for audit comparison.
   */
  public rankLegacyOverfittedBm25(query: string, topK = 10): LegacyPageHit[] {
    const { expanded } = expandLegacyOverfittedQuery(query);
    const tokens = tokenizeNormalized(expanded);
    return this.rankLegacyChunksToPages(tokens, topK);
  }

  private rankLegacyChunksToPages(tokens: string[], topK: number): LegacyPageHit[] {
    const hits = searchBm25(tokens, this.legacyChunkBm25Index, this.store.legacyChunks.length);
    const bestByPage = new Map<string, { chunk: RawChunk; score: number }>();
    for (const h of hits) {
      const chunk = this.store.legacyChunks[h.position];
      const key = `${chunk.source_id}:${chunk.page_pdf}`;
      const prev = bestByPage.get(key);
      if (!prev || h.score > prev.score) {
        bestByPage.set(key, { chunk, score: h.score });
      }
    }
    return Array.from(bestByPage.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, topK)
      .map((entry, idx) => ({
        source_id: entry.chunk.source_id,
        page_pdf: Number(entry.chunk.page_pdf),
        file_name: entry.chunk.file_name,
        chunk_id: entry.chunk.chunk_id,
        text: entry.chunk.text,
        score: entry.score,
        rank: idx + 1,
      }));
  }

  /**
   * Clean Hybrid v2 retrieval across unified EvidenceBlocks (text chunks, validated tables, figure captions)
   * + Stage 2 reranking & relevance gating.
   */
  public async searchHybridBlocks(
    query: string,
    options: {
      topK?: number;
      useLlmRerank?: boolean;
      rerankMode?: "deterministic" | "pairwise_cross_encoder" | "llm_listwise" | "none";
      useGeminiEmbeddings?: boolean;
      minRelevanceScore?: number;
      useBm25Channel?: boolean;
      useSemanticChannel?: boolean;
      useDeterministicRerank?: boolean;
      allowLocalSemanticFallback?: boolean;
      sourceIds?: string[];
      blockTypes?: EvidenceBlock["block_type"][];
      disableQueryBridge?: boolean;
      rrfWeightBm25?: number;
      rrfWeightSemantic?: number;
      model?: string;
      allowFallback?: boolean;
    } = {}
  ): Promise<{
    hits: BlockSearchHit[];
    table_hits: BlockSearchHit[];
    bridged_terms: string[];
    semantic_backend: "gemini-embedding-2" | "local_subword_tfidf" | "disabled";
    reranker_backend:
      | "gemini-llm-reranker"
      | "pairwise_cross_encoder"
      | "deterministic_multi_signal"
      | "none";
    reranker_model: string | null;
    reranker_fallback_used: boolean;
    reranker_fallback_reason: string | null;
    reranker_retry_count: number;
  }> {
    const topK = Math.max(1, Math.min(30, options.topK ?? 12));
    const minRelevance = options.minRelevanceScore ?? 0.22;
    const sourceFilter = options.sourceIds?.length ? new Set(options.sourceIds.map((id) => id.toUpperCase())) : null;
    const typeFilter = options.blockTypes?.length ? new Set(options.blockTypes) : null;
    const expanded = options.disableQueryBridge
      ? { tokens: tokenizeNormalized(query), bridgedTerms: [] as string[] }
      : expandGeneralScientificQuery(query);
    const queryTokens = expanded.tokens;
    const bridgedTerms = expanded.bridgedTerms;
    const uniqueQueryTokens = Array.from(new Set(queryTokens));

    // 1. Lexical BM25 channel over all blocks
    const useBm25Channel = options.useBm25Channel ?? true;
    const useSemanticChannel = options.useSemanticChannel ?? true;
    // Dev ablation after disabling the weak local semantic fallback: deterministic reranking improved MRR@5 and nDCG@5.
    // Keep the switch explicit so the benchmark can still measure the no-rerank baseline.
    const explicitMode = options.rerankMode;
    const useDeterministicRerank =
      explicitMode === "none" ? false : options.useDeterministicRerank ?? true;
    const allowLocalSemanticFallback = options.allowLocalSemanticFallback ?? !useBm25Channel;
    const bm25Raw = useBm25Channel
      ? searchBm25(uniqueQueryTokens, this.blockBm25Index, sourceFilter ? this.store.blocks.length : Math.min(80, this.store.blocks.length))
      : [];
    const bm25RankMap = new Map<number, { rank: number; score: number }>();
    bm25Raw.forEach((r, idx) => bm25RankMap.set(r.position, { rank: idx + 1, score: r.score }));

    // 2. Semantic channel (Gemini embedding-2 for cached blocks + optional local fallback for uncached blocks)
    const status = this.getEmbeddingStatus();
    const canUseDense =
      useSemanticChannel &&
      Boolean(options.useGeminiEmbeddings ?? true) &&
      isGeminiConfigured() &&
      status.cached_blocks > 0;

    let semanticBackend: "gemini-embedding-2" | "local_subword_tfidf" | "disabled" =
      !useSemanticChannel || (!canUseDense && !allowLocalSemanticFallback)
        ? "disabled"
        : "local_subword_tfidf";
    const semanticScored: Array<{ pos: number; score: number }> = [];

    if (canUseDense) {
      try {
        let qVec = this.queryEmbeddingCache.get(query);
        if (!qVec) {
          qVec = await embedSingleQuery(query);
          if (qVec.length > 0) this.queryEmbeddingCache.set(query, qVec);
        }
        if (qVec.length > 0) {
          semanticBackend = "gemini-embedding-2";
          const expandedLocalText = `${normalizeForIndexing(query)} ${bridgedTerms.join(" ")}`;
          const qSparse = buildCharTrigramVec(expandedLocalText);
          for (let pos = 0; pos < this.store.blocks.length; pos++) {
            const b = this.store.blocks[pos];
            const entry = this.denseVectors.get(b.block_id);
            const sim =
              entry && entry.content_hash === b.content_hash && entry.values.length > 0
                ? denseCosine(qVec, entry.values)
                : allowLocalSemanticFallback
                ? sparseCosine(qSparse, this.localSemanticVecs[pos]) * 0.75
                : 0;
            semanticScored.push({ pos, score: sim });
          }
        } else {
          semanticBackend = allowLocalSemanticFallback ? "local_subword_tfidf" : "disabled";
        }
      } catch {
        semanticBackend = allowLocalSemanticFallback ? "local_subword_tfidf" : "disabled";
      }
    }

    if (semanticBackend === "local_subword_tfidf") {
      const expandedLocalText = `${normalizeForIndexing(query)} ${bridgedTerms.join(" ")}`;
      const qSparse = buildCharTrigramVec(expandedLocalText);
      for (let pos = 0; pos < this.store.blocks.length; pos++) {
        const sim = sparseCosine(qSparse, this.localSemanticVecs[pos]);
        semanticScored.push({ pos, score: sim });
      }
    }

    semanticScored.sort((a, b) => b.score - a.score);
    const semRankMap = new Map<number, { rank: number; score: number }>();
    semanticScored.slice(0, 80).forEach((s, idx) => {
      semRankMap.set(s.pos, { rank: idx + 1, score: s.score });
    });

    // 3. RRF Fusion (balanced 2:2 when dense neural embeddings active, 3.2:0.8 when local TF-IDF fallback, unless overridden by ablation)
    const rrfK = 60;
    const semanticActive = semanticBackend !== "disabled";
    const defaultBm25W = !useBm25Channel ? 0 : !semanticActive ? 1 : semanticBackend === "gemini-embedding-2" ? 2.0 : 3.2;
    const defaultSemW = !useSemanticChannel || !semanticActive ? 0 : !useBm25Channel ? 1 : semanticBackend === "gemini-embedding-2" ? 2.0 : 0.8;
    const bm25Weight = !useBm25Channel ? 0 : (options.rrfWeightBm25 ?? defaultBm25W);
    const semWeight = !useSemanticChannel || !semanticActive ? 0 : (options.rrfWeightSemantic ?? defaultSemW);

    const queryEntities = extractChemicalAndEntityTokens(query);
    const compoundCatalysts = queryEntities.filter((e) => e.includes("/") && /[a-z]/.test(e));
    const wantsTable = /таблиц|table/i.test(query) || (sourceFilter !== null && /composition|состав смеси|feed composition|GHSV|residence time|burnout|выгорание|rate constant|константа скорости|activation energy|энергия активации/i.test(query));
    const wantsFigure = /рисун|фигур|подпис|график|fig\.?|figure/i.test(query);

    // Dedicated table BM25 channel. Previously tableBm25Index was built but never queried:
    // table candidates had to enter the general top-80 block pool, so a valid table could
    // disappear before the table-specific ranking stage. Keep table retrieval independent.
    const blockPositionById = new Map(this.store.blocks.map((block, index) => [block.block_id, index]));
    const tableBm25Raw = wantsTable
      ? searchBm25(uniqueQueryTokens, this.tableBm25Index, sourceFilter ? this.store.tableBlocks.length : Math.min(12, this.store.tableBlocks.length))
      : [];
    const tableBm25RankMap = new Map<number, { rank: number; score: number }>();
    tableBm25Raw.forEach((hit, idx) => {
      const table = this.store.tableBlocks[hit.position];
      if (!table) return;
      if (sourceFilter && !sourceFilter.has(table.source_id.toUpperCase())) return;
      const blockPosition = blockPositionById.get(table.block_id);
      if (blockPosition !== undefined) {
        tableBm25RankMap.set(blockPosition, { rank: idx + 1, score: hit.score });
      }
    });

    const candidatePositions = sourceFilter
      ? new Set<number>(this.store.blocks.map((block, index) => ({ block, index })).filter(({ block }) => sourceFilter.has(block.source_id.toUpperCase())).map(({ index }) => index))
      : new Set<number>([...bm25RankMap.keys(), ...semRankMap.keys()]);
    for (const pos of tableBm25RankMap.keys()) candidatePositions.add(pos);

    const candidates: BlockSearchHit[] = [];

    for (const pos of candidatePositions) {
      const block = this.store.blocks[pos];
      if (typeFilter && !typeFilter.has(block.block_type)) continue;
      if (sourceFilter && !sourceFilter.has(block.source_id.toUpperCase())) continue;
      const bm25Info = bm25RankMap.get(pos) ?? null;
      const semInfo = semRankMap.get(pos) ?? null;

      let rrf = 0;
      if (bm25Info) rrf += bm25Weight / (rrfK + bm25Info.rank);
      if (semInfo) rrf += semWeight / (rrfK + semInfo.rank);

      // Compute lexical/entity coverage features for deterministic reranking
      const docTokens = new Set(tokenizeNormalized(`${block.title} ${block.normalized_text}`));
      const matchedTerms = uniqueQueryTokens.filter((t) => docTokens.has(t));
      const coverage = uniqueQueryTokens.length > 0 ? matchedTerms.length / Math.min(uniqueQueryTokens.length, 8) : 0;

      const blockTextLower = normalizeForIndexing(`${block.title} ${block.text}`).toLowerCase();
      const blockEntities = new Set(extractChemicalAndEntityTokens(`${block.title} ${block.text}`));
      let entityMatches = 0;
      for (const qe of queryEntities) {
        if (blockEntities.has(qe) || blockTextLower.includes(qe)) {
          entityMatches++;
        }
      }
      const entityBonus = queryEntities.length > 0 ? (entityMatches / queryEntities.length) * 0.25 : 0;

      // Penalize missing explicit chemical entities / catalysts so unseen catalysts trigger abstention cleanly
      let entityPenalty = 0;
      if (sourceFilter && block.block_type === "table") {
        // Within an explicit paper scope, a table need not repeat every compound token from the question.
      } else if (compoundCatalysts.length > 0) {
        const anyCompoundPresent = compoundCatalysts.some((ce) => blockTextLower.includes(ce));
        if (!anyCompoundPresent) entityPenalty -= 0.68;
      } else if (queryEntities.length > 0 && entityMatches === 0 && !(sourceFilter && block.block_type === "table")) {
        entityPenalty -= 0.28;
      }

      // Penalize flagged/corrupted tables and bibliography/References lists so real scientific passages rank first
      let typeBias = 0;
      if (block.block_type === "table") {
        if (block.validation_passed === false) typeBias -= 0.18;
        else if (wantsTable) typeBias += 0.08;
      } else if (block.block_type === "figure_caption" && wantsFigure) {
        typeBias += 0.14;
      } else {
        const crossRefCount = (block.text.match(/\[CrossRef\]/gi) ?? []).length;
        const looksLikeReferences =
          crossRefCount >= 2 ||
          (/^\s*References\b/i.test(block.section_title) && crossRefCount >= 1) ||
          (block.text.match(/\b(?:19|20)\d{2},\s*\d+,\s*\d+[–-]\d+/g) ?? []).length >= 3;
        if (looksLikeReferences) {
          typeBias -= 0.18;
        }
      }

      const maxPossibleRrf = Math.max(0.0001, (bm25Weight + semWeight) / (rrfK + 1));
      const normRrf = rrf / maxPossibleRrf;
      const sourceIntentBonus = sourceFilter ? (block.block_type === "table" ? (wantsTable ? 0.30 : 0.05) : 0.20) : 0;
      const detScore = useDeterministicRerank
        ? Math.max(0, Math.min(1, 0.55 * normRrf + 0.30 * Math.min(1, coverage) + entityBonus + entityPenalty + typeBias + sourceIntentBonus))
        : Math.max(0, Math.min(1, normRrf));

      let finalScore = detScore;
      let rerankReason: string | undefined;
      if (explicitMode === "pairwise_cross_encoder" && useDeterministicRerank) {
        const pair = scorePairwiseCrossEncoder(query, uniqueQueryTokens, block, queryEntities, compoundCatalysts);
        finalScore = Number(Math.max(0, Math.min(1, 0.62 * detScore + 0.38 * pair.score)).toFixed(4));
        rerankReason = pair.reason;
      }

      candidates.push({
        block,
        bm25_rank: bm25Info?.rank ?? null,
        bm25_score: bm25Info?.score ?? null,
        semantic_rank: semInfo?.rank ?? null,
        semantic_score: semInfo?.score ?? null,
        rrf_score: rrf,
        rerank_score: Number(finalScore.toFixed(4)),
        rerank_reason: rerankReason,
        matched_terms: matchedTerms.slice(0, 10),
        passed_gate: finalScore >= minRelevance,
      });
    }

    candidates.sort((a, b) => b.rerank_score - a.rerank_score || b.rrf_score - a.rrf_score);
    let topPool = sourceFilter ? candidates : candidates.slice(0, Math.max(topK, 16));
    let rerankerBackend:
      | "gemini-llm-reranker"
      | "pairwise_cross_encoder"
      | "deterministic_multi_signal"
      | "none" = !useDeterministicRerank
      ? "none"
      : explicitMode === "pairwise_cross_encoder"
      ? "pairwise_cross_encoder"
      : "deterministic_multi_signal";

    // 4. Optional Stage 2 Gemini LLM-based reranker over top-14 candidates
    let rerankerModel: string | null = null;
    let rerankerFallbackUsed = false;
    let rerankerFallbackReason: string | null = null;
    let rerankerRetryCount = 0;

    const wantsLlmRerank =
      explicitMode === "llm_listwise" || (explicitMode === undefined && Boolean(options.useLlmRerank));
    if (useDeterministicRerank && wantsLlmRerank && isGeminiConfigured() && topPool.length > 0) {
      try {
        const poolToScore = topPool.slice(0, 14);
        const formattedCandidates = poolToScore
          .map(
            (c, idx) =>
              `[${idx}] id=${c.block.block_id} (${c.block.source_id}, p.${c.block.page_pdf}, ${c.block.block_type})\n${c.block.title}\n${c.block.text.slice(0, 750)}`
          )
          .join("\n\n---\n\n");

        const rerankedRes = await generateStructuredObjectDetailed<{
          scores: Array<{ index: number; relevance: number; reason: string }>;
        }>({
          systemInstruction:
            "Ты — LLM-реранкер для научного RAG по катализу. Оцени релевантность каждого кандидата вопросу по шкале от 0.0 (совершенно не относится к вопросу или другой катализатор/реакция) до 1.0 (прямой ответ или точная таблица/подпись для ответа). Будь строгим к нерелевантным таблицам.",
          contents: `ВОПРОС: ${query}\n\nКАНДИДАТЫ:\n${formattedCandidates}`,
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              scores: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    index: { type: Type.INTEGER },
                    relevance: { type: Type.NUMBER },
                    reason: { type: Type.STRING },
                  },
                },
              },
            },
          },
          thinkingLevel: ThinkingLevel.LOW,
          model: options.model,
          allowFallback: options.allowFallback,
        });

        rerankerModel = rerankedRes.model;
        rerankerFallbackUsed = rerankedRes.usedFallback;
        rerankerFallbackReason = rerankedRes.fallbackReason;
        rerankerRetryCount = rerankedRes.retryCount;

        const reranked = rerankedRes.data;
        if (Array.isArray(reranked.scores) && reranked.scores.length > 0) {
          rerankerBackend = "gemini-llm-reranker";
          const byIdx = new Map(reranked.scores.map((s) => [s.index, s]));
          topPool = poolToScore.map((c, idx) => {
            const s = byIdx.get(idx);
            if (!s) return c;
            const blended = Math.max(0, Math.min(1, 0.78 * s.relevance + 0.22 * c.rerank_score));
            return {
              ...c,
              rerank_score: Number(blended.toFixed(4)),
              rerank_reason: s.reason,
              passed_gate: blended >= Math.max(minRelevance, 0.28),
            };
          });
          topPool.sort((a, b) => b.rerank_score - a.rerank_score);
        }
      } catch (err) {
        console.warn("LLM reranker fallback to deterministic:", err);
      }
    }

    // Separate dedicated table channel with strict relevance gating (fixes unconditional A02 Table 3 injection!)
    const tablePool = candidates
      .filter((c) => c.block.block_type === "table")
      .map((c) => {
        const llmMatched = topPool.find((tp) => tp.block.block_id === c.block.block_id);
        const base = llmMatched ?? c;
        const tableRank = tableBm25RankMap.get(blockPositionById.get(c.block.block_id) ?? -1);
        // A small reciprocal-rank contribution lets the dedicated table channel
        // rescue a relevant table without overriding strong entity/evidence signals.
        const tableChannelBoost = tableRank ? 0.18 / tableRank.rank : 0;
        const combinedScore = Number(Math.min(1, base.rerank_score + tableChannelBoost).toFixed(4));
        return {
          ...base,
          rerank_score: combinedScore,
          passed_gate: base.passed_gate || combinedScore >= minRelevance,
        };
      })
      .filter((t) => t.passed_gate && (sourceFilter !== null || t.bm25_score === null || t.bm25_score >= 2.2 || tableBm25RankMap.has(blockPositionById.get(t.block.block_id) ?? -1)) && (t.block.validation_passed !== false || t.block.quality_status === "curated"))
      .sort((a, b) => b.rerank_score - a.rerank_score || b.rrf_score - a.rrf_score);

    return {
      hits: topPool.slice(0, topK),
      table_hits: tablePool.slice(0, 4),
      bridged_terms: bridgedTerms,
      semantic_backend: semanticBackend,
      reranker_backend: rerankerBackend,
      reranker_model: rerankerModel,
      reranker_fallback_used: rerankerFallbackUsed,
      reranker_fallback_reason: rerankerFallbackReason,
      reranker_retry_count: rerankerRetryCount,
    };
  }

  public benchmarkVectorScan(iterations = 200): {
    total_blocks: number;
    dense_cached_blocks: number;
    dimensions: number;
    cache_file_bytes: number;
    estimated_dense_ram_mb: number;
    scan_backend: "dense_float_cosine" | "local_sparse_tfidf";
    iterations: number;
    mean_scan_ms: number;
    p95_scan_ms: number;
    throughput_qps: number;
  } {
    const denseEntries: number[][] = [];
    for (const b of this.store.blocks) {
      const entry = this.denseVectors.get(b.block_id);
      if (entry && entry.content_hash === b.content_hash && entry.values.length > 0) {
        denseEntries.push(entry.values);
      }
    }
    const cacheBytes = fs.existsSync(EMBED_CACHE_PATH) ? fs.statSync(EMBED_CACHE_PATH).size : 0;
    const dims = denseEntries[0]?.length ?? 0;
    const durations: number[] = [];

    if (denseEntries.length > 0 && dims > 0) {
      const probe = denseEntries[0];
      for (let it = 0; it < iterations; it++) {
        const t0 = performance.now();
        let best = -1;
        for (let i = 0; i < denseEntries.length; i++) {
          const score = denseCosine(probe, denseEntries[i]);
          if (score > best) best = score;
        }
        durations.push(performance.now() - t0);
      }
      durations.sort((a, b) => a - b);
      const meanMs = durations.reduce((s, v) => s + v, 0) / durations.length;
      const p95Ms = durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.95))];
      return {
        total_blocks: this.store.blocks.length,
        dense_cached_blocks: denseEntries.length,
        dimensions: dims,
        cache_file_bytes: cacheBytes,
        estimated_dense_ram_mb: Number(((denseEntries.length * dims * 8) / (1024 * 1024)).toFixed(3)),
        scan_backend: "dense_float_cosine",
        iterations,
        mean_scan_ms: Number(meanMs.toFixed(4)),
        p95_scan_ms: Number(p95Ms.toFixed(4)),
        throughput_qps: meanMs > 0 ? Math.round(1000 / meanMs) : 0,
      };
    }

    const qSparse = this.localSemanticVecs[0] ?? buildCharTrigramVec("hydrogen catalytic combustion");
    for (let it = 0; it < iterations; it++) {
      const t0 = performance.now();
      let best = -1;
      for (let i = 0; i < this.localSemanticVecs.length; i++) {
        const score = sparseCosine(qSparse, this.localSemanticVecs[i]);
        if (score > best) best = score;
      }
      durations.push(performance.now() - t0);
    }
    durations.sort((a, b) => a - b);
    const meanMs = durations.reduce((s, v) => s + v, 0) / durations.length;
    const p95Ms = durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.95))];
    return {
      total_blocks: this.store.blocks.length,
      dense_cached_blocks: 0,
      dimensions: 0,
      cache_file_bytes: cacheBytes,
      estimated_dense_ram_mb: 0,
      scan_backend: "local_sparse_tfidf",
      iterations,
      mean_scan_ms: Number(meanMs.toFixed(4)),
      p95_scan_ms: Number(p95Ms.toFixed(4)),
      throughput_qps: meanMs > 0 ? Math.round(1000 / meanMs) : 0,
    };
  }
}
