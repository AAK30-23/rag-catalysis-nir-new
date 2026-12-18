export type BlockType = "text_chunk" | "table" | "figure_caption";

export interface EmbeddingStatus {
  gemini_configured: boolean;
  cached_blocks: number;
  total_blocks: number;
  coverage_ratio: number;
  per_source?: Array<{ source_id: string; cached: number; total: number; ratio: number }>;
}

export interface SourceInfo {
  source_id: string;
  short_name: string;
  local_filename: string;
  title: string;
  authors: string;
  year: string;
  publication: string;
  doi: string;
  url: string;
  role: string;
  notes: string;
  chunk_count: number;
  page_count: number;
  table_count: number;
  available_pages: number[];
  has_pdf_file: boolean;
  is_user_uploaded?: boolean;
  ocr_pages?: number[];
  ingestion_method?: string;
}

export interface TableBlockInfo {
  block_id: string;
  table_key: string;
  source_id: string;
  file_name: string;
  page_pdf: number;
  table_id: string;
  title: string;
  extraction_method: string;
  quality_status: string;
  validation_passed: boolean | null;
  validation_issues: string[];
  limitations: string[];
  markdown: string;
  json_path: string;
  structured_rows: {
    headers: string[];
    rows: string[][];
  };
}

export interface FigureBlockInfo {
  block_id: string;
  source_id: string;
  file_name: string;
  page_pdf: number;
  figure_id: string;
  title: string;
  text: string;
  extraction_method: string;
  quality_status: string;
}

export interface CorpusResponse {
  llm_backend: {
    mode: "cloud" | "extractive";
    model: string | null;
  };
  embeddings_available: boolean;
  embeddings: EmbeddingStatus;
  stats: {
    pdf_count: number;
    unique_pages: number;
    chunk_count: number;
    text_chunk_count: number;
    table_count: number;
    validated_table_count: number;
    figure_count: number;
  };
  sources: SourceInfo[];
  tables: TableBlockInfo[];
  figures: FigureBlockInfo[];
}

export interface NumericCheckItem {
  token: string;
  line: number;
  cited_sources: string[];
  status: "verified_exact" | "derived_or_range" | "missing_inequality_sign" | "unverified";
  note?: string;
}

export interface VerificationReport {
  citation_count: number;
  unique_citations: Array<[string, number, string | null]>;
  unsupported_citations: Array<{
    source_id: string;
    page_pdf: number;
    table_id: string | null;
    valid: boolean;
    check: string;
  }>;
  lines_without_citations: Array<{ line: number; text: string }>;
  all_citations_in_retrieved_evidence: boolean;
  numeric_checks: NumericCheckItem[];
  numeric_issues_count: number;
  inequality_warnings: string[];
  table_alignment_issues?: string[];
  unit_issues?: string[];
  semantic_audit: {
    status: "llm_verified" | "deterministic_only" | "skipped";
    is_faithful: boolean | null;
    cross_source_mixing: boolean | null;
    abstained: boolean;
    issues: string[];
    judge_model?: string | null;
    judge_fallback_used?: boolean;
  };
  overall_status: "pass" | "warning" | "fail";
}

export interface SelectedEvidenceItem {
  block_id: string;
  block_type: BlockType;
  source_id: string;
  page_pdf: number;
  file_name: string;
  section_title: string;
  title: string;
  table_id?: string;
  table_key?: string;
  figure_id?: string;
  rank: number;
  rrf_score: number;
  rerank_score: number;
  rerank_reason?: string;
  bm25_rank: number | null;
  semantic_rank: number | null;
  validation_passed?: boolean | null;
  quality_status?: string;
  document_role: string;
  snippet: string;
  full_text: string;
  markdown?: string;
}

export interface PipelineEvidenceManifest {
  query: string;
  pipeline_mode: "clean_hybrid_reranked" | "legacy_baseline" | "simple_raw_bm25";
  semantic_backend: string;
  reranker_backend: string;
  reranker_model?: string | null;
  reranker_fallback_used?: boolean;
  reranker_fallback_reason?: string | null;
  reranker_retry_count?: number;
  bridged_terms: string[];
  selected_blocks: SelectedEvidenceItem[];
  rejected_tables_count: number;
  context_chars: number;
}

export interface AnswerResponse {
  question: string;
  generation_method:
    | "cloud_llm"
    | "extractive_evidence_synthesis"
    | "context_only"
    | "abstention_low_relevance"
    | "abstention_unsupported_entity";
  model: string;
  requested_model?: string;
  fallback_used?: boolean;
  fallback_reason?: string | null;
  retry_count?: number;
  reranker_model?: string | null;
  judge_model?: string | null;
  elapsed_seconds: number;
  answer: string | null;
  verification: VerificationReport | null;
  correction_attempts?: number;
  manifest: PipelineEvidenceManifest;
  context_markdown: string;
  notices: string[];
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

export interface CleanBlockHit {
  rank: number;
  block_id: string;
  block_type: BlockType;
  source_id: string;
  page_pdf: number;
  file_name: string;
  section_title: string;
  title: string;
  table_id?: string;
  table_key?: string;
  figure_id?: string;
  bm25_rank: number | null;
  bm25_score: number | null;
  semantic_rank: number | null;
  semantic_score: number | null;
  rrf_score: number;
  rerank_score: number;
  rerank_reason?: string;
  matched_terms: string[];
  passed_gate: boolean;
  validation_passed?: boolean | null;
  text: string;
  markdown?: string;
}

export interface SearchResponse {
  query: string;
  semantic_backend: string;
  reranker_backend: string;
  bridged_terms: string[];
  legacy_overfitted_added_terms: string[];
  bm25_raw: LegacyPageHit[];
  bm25_overfitted_legacy: LegacyPageHit[];
  clean_hybrid_v2: CleanBlockHit[];
  table_hits: CleanBlockHit[];
}

export interface DocumentPageInspectionResponse {
  source: SourceInfo;
  page_pdf: number;
  available_pages: number[];
  has_pdf_file: boolean;
  page: {
    key: string;
    source_id: string;
    page_pdf: number;
    file_name: string;
    text: string;
    raw_text: string;
    char_count: number;
    needs_ocr: boolean;
  } | null;
  blocks: Array<{
    block_id: string;
    block_type: BlockType;
    section_title: string;
    title: string;
    text: string;
    table_id?: string;
    figure_id?: string;
    validation_passed?: boolean | null;
    validation_issues?: string[];
    markdown?: string;
  }>;
}

export interface EvalCaseV2 {
  id: string;
  split: "dev" | "blind_test" | "diagnostic_controls";
  difficulty: number;
  question: string;
  gold_pages: Array<{ source_id: string; page_pdf: number }>;
  gold_tables: Array<{ source_id: string; page_pdf: number; table_id: string }>;
  expected_behavior: "answer" | "abstain";
  key_facts: string[];
  audit_note?: string;
}

export interface LiveBenchmarkReport {
  run_at: string;
  split_filter: string;
  semantic_backend: string;
  semantic_only_backend: string;
  cases_total: number;
  answerable_cases: number;
  summary_by_method: Array<{
    method: string;
    cases_evaluated: number;
    success_at_1: number;
    success_at_3: number;
    success_at_5: number;
    success_at_10: number;
    mrr_at_5: number;
    ndcg_at_5: number;
  }>;
  table_retrieval_summary: {
    cases_with_gold_tables: number;
    hit_at_1: number;
    hit_at_3: number;
    mrr: number;
  };
  per_case: Array<{
    id: string;
    split: string;
    question: string;
    expected_behavior: string;
    gold_pages: Array<{ source_id: string; page_pdf: number }>;
    ranks: {
      bm25_raw: number | null;
      legacy_overfitted_bm25: number | null;
      bm25_only: number | null;
      semantic_only: number | null;
      hybrid_rrf: number | null;
      hybrid_reranked: number | null;
      clean_hybrid_v2: number | null;
    };
    top_clean_pages: Array<{ source_id: string; page_pdf: number }>;
    gold_table_rank: number | null;
  }>;
}

export interface BenchmarkResponse {
  dataset_v1: {
    dataset_name?: string;
    dataset_version?: string;
    case_count?: number;
  };
  dataset_v2: {
    dataset_name: string;
    dataset_version: string;
    status: string;
    cases: EvalCaseV2[];
  };
  dataset_v3?: {
    dataset_name: string;
    dataset_version: string;
    status: string;
    cases: EvalCaseV2[];
  };
  retrieval_benchmark: {
    corpus?: { chunk_count: number; unique_pages: number; source_count: number };
    page_retrieval_summary?: Array<{
      method: string;
      number_of_cases: number;
      success_at_1: number;
      success_at_3: number;
      success_at_5: number;
      success_at_10: number;
      mrr_at_5: number;
      ndcg_at_5: number;
    }>;
  };
  context_format_experiment: {
    model?: string;
    summary_by_variant?: Record<
      string,
      {
        runs: number;
        numeric_correct: number;
        normalized_citations_correct: number;
        valid_json: number;
        full_passes_normalized: number;
        mean_seconds: number;
      }
    >;
  };
  structured_gen_v2: {
    model?: string;
    summary?: {
      runs: number;
      valid_json: number;
      answers_fully_correct: number;
      citations_correct: number;
      full_passes: number;
      mean_elapsed_seconds: number;
    };
  };
}

export interface IngestPdfResponse {
  status: string;
  source: SourceInfo;
  pages_extracted: number;
  ocr_pages: number[];
  ocr_pages_detected: number[];
  ocr_pages_processed: number[];
  ocr_pages_unresolved: number[];
  warnings: string[];
  tables_extracted: number;
  figures_extracted: number;
  blocks_added: number;
  used_gemini_multimodal: boolean;
  embeddings: EmbeddingStatus;
}


export interface AnswerBenchmarkReport {
  run_at: string;
  split_filter: string;
  dataset_version: string;
  cases_total: number;
  answerable_cases: number;
  abstention_cases: number;
  summary: {
    answer_case_count: number;
    mean_key_fact_coverage: number | null;
    mean_numeric_fact_accuracy: number | null;
    mean_unit_preservation: number | null;
    mean_citation_precision: number | null;
    mean_citation_recall: number | null;
    gold_table_citation_rate: number | null;
    table_response_rate: number | null;
    table_assertion_accuracy: number | null;
    abstention_case_count: number;
    correct_abstention_rate: number | null;
    false_answer_rate: number | null;
    answerable_refusal_rate: number | null;
    mean_elapsed_seconds: number;
  };
  limitations: string[];
  per_case: Array<{
    id: string;
    split: string;
    expected_behavior: string;
    actual_behavior: "answer" | "abstain";
    correct_abstention: boolean | null;
    key_fact_coverage: number | null;
    numeric_fact_accuracy: number | null;
    unit_preservation: number | null;
    citation_precision: number;
    citation_recall: number;
    gold_table_cited: boolean | null;
    table_response_present: boolean | null;
    table_assertion_accuracy: number | null;
    elapsed_seconds: number;
    generation_method: string;
    verification_status: string | null;
    fact_checks: Array<{ fact: string; matched: boolean; numeric: boolean; unit: string | null }>;
    answer_excerpt: string;
  }>;
}
