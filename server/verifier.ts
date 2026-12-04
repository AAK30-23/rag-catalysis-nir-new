import {
  generateStructuredObject,
  isGeminiConfigured,
  ThinkingLevel,
  Type,
} from "./geminiClient";
import type { EvidenceBlock } from "./evidenceStore";
import { generateOllamaJson, getOllamaStatus } from "./ollamaClient";
import { normalizeForIndexing } from "./textNormalization";

export interface CitationCheckItem {
  source_id: string;
  page_pdf: number;
  table_id: string | null;
  valid: boolean;
  check: "exact_table" | "retrieved_page";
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
  unsupported_citations: CitationCheckItem[];
  lines_without_citations: Array<{ line: number; text: string }>;
  all_citations_in_retrieved_evidence: boolean;
  numeric_checks: NumericCheckItem[];
  numeric_issues_count: number;
  inequality_warnings: string[];
  semantic_audit: {
    status: "llm_verified" | "ollama_verified" | "deterministic_only" | "skipped";
    is_faithful: boolean | null;
    cross_source_mixing: boolean | null;
    abstained: boolean;
    issues: string[];
  };
  overall_status: "pass" | "warning" | "fail";
}

const CITATION_REGEX = /\[([AU]\d+),\s*PDF\s*p\.\s*(\d+)(?:,\s*(Table\s*\d+|AutoTable\s*\d+|Fig\.?\s*\d+[a-z]?))?\]/gi;

function stripCitationsForNumericScan(line: string): string {
  return line
    .replace(CITATION_REGEX, " ")
    .replace(/\b(?:Table|Таблица|Fig\.?|Figure|Рисунок|Цикл|Cycle)\s*\d+[a-z]?\b/gi, " ")
    .replace(/\b(?:H2O|H2|NH3|N2O|NOx|O2|N2|CO2|Al2O3|TiO2|SiO2|Ce0\.6Zr0\.4O2|MgAl2O4)\b/g, " ");
}

function normalizeDecimal(s: string): string {
  return s.replace(/,/g, ".").replace(/−/g, "-").trim();
}

export async function verifyGroundedAnswer(params: {
  question: string;
  answer: string;
  selectedBlocks: EvidenceBlock[];
  runSemanticJudge?: boolean;
}): Promise<VerificationReport> {
  const { question, answer, selectedBlocks } = params;

  const allowedPages = new Set<string>();
  const allowedTables = new Set<string>();
  const textBySourceKey = new Map<string, string>();

  for (const b of selectedBlocks) {
    const pageKey = `${b.source_id.toUpperCase()}:${b.page_pdf}`;
    allowedPages.add(pageKey);
    const prev = textBySourceKey.get(pageKey) ?? "";
    textBySourceKey.set(pageKey, `${prev}\n${normalizeForIndexing(b.text)}`.trim());

    if (b.block_type === "table" && b.table_id) {
      const tblNorm = b.table_id.replace(/\s+/g, " ").toLowerCase();
      allowedTables.add(`${b.source_id.toUpperCase()}:${b.page_pdf}:${tblNorm}`);
    }
  }

  const citations: CitationCheckItem[] = [];
  const unsupported: CitationCheckItem[] = [];

  for (const match of answer.matchAll(CITATION_REGEX)) {
    const sourceId = match[1].toUpperCase();
    const pagePdf = Number(match[2]);
    const refLabel = match[3] ? match[3].replace(/\s+/g, " ") : null;
    const isTable = Boolean(refLabel && /^(?:Table|AutoTable)/i.test(refLabel));

    const valid = isTable && refLabel
      ? allowedTables.has(`${sourceId}:${pagePdf}:${refLabel.toLowerCase()}`)
      : allowedPages.has(`${sourceId}:${pagePdf}`);

    const item: CitationCheckItem = {
      source_id: sourceId,
      page_pdf: pagePdf,
      table_id: refLabel,
      valid,
      check: isTable ? "exact_table" : "retrieved_page",
    };
    citations.push(item);
    if (!valid) unsupported.push(item);
  }

  const lines = answer.split(/\r?\n/);
  const linesWithoutCitations: Array<{ line: number; text: string }> = [];
  const numericChecks: NumericCheckItem[] = [];
  const inequalityWarnings: string[] = [];

  // Track if a markdown table block has citations inside rows OR on the immediate table footer/header
  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) return;
    if (line.startsWith("#") || /^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(line)) return;
    // Skip pure disclaimer/meta lines
    if (/^(?:Источник|Примечание|Важно|Ограничения):/i.test(line)) return;

    const lineCitations = Array.from(line.matchAll(CITATION_REGEX));
    const isAbstentionLine = /недостаточно данных|не найдено|отсутствуют в корпусе|нет сведений/i.test(line);

    // Fix the old bypass bug: table data rows (excluding separator lines) ARE checked unless the line itself has a citation!
    if (lineCitations.length === 0 && !isAbstentionLine) {
      // Ignore simple markdown table header row if next line is `---`
      const nextLine = (lines[idx + 1] ?? "").trim();
      const isTableHeader = line.includes("|") && /^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(nextLine);
      if (!isTableHeader && line.length > 18) {
        linesWithoutCitations.push({ line: idx + 1, text: line.slice(0, 220) });
      }
    }

    // Numeric & inequality check against cited sources (or all selected blocks if table row cites in header/caption)
    const cleanLineForNums = stripCitationsForNumericScan(line);
    const numMatches = cleanLineForNums.match(/(?:[<>≤≥±−-]\s*)?\d+(?:[.,]\d+)?/g) ?? [];
    const citedPageKeys = lineCitations.map((m) => `${m[1].toUpperCase()}:${Number(m[2])}`);
    const fallbackKeys = citedPageKeys.length > 0 ? citedPageKeys : Array.from(allowedPages);
    const combinedCitedText = fallbackKeys
      .map((k) => textBySourceKey.get(k) ?? "")
      .join("\n")
      .replace(/,/g, ".");

    for (const rawNum of numMatches) {
      const normNum = normalizeDecimal(rawNum.replace(/\s+/g, ""));
      const bareDigits = normNum.replace(/^[<>≤≥±−-]/, "");
      if (!bareDigits || bareDigits.length === 0) continue;

      // Check inequality loss: e.g., evidence has ONLY `<100` or `>95` or `±0.14`, while answer wrote bare `100`
      const hasInequalityInAnswer = /^[<>≤≥±]/.test(normNum);
      const escapedDigits = bareDigits.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const ineqInSourceRegex = new RegExp(`([<>≤≥±])\\s*${escapedDigits}\\b`);
      const sourceIneqMatch = combinedCitedText.match(ineqInSourceRegex);
      const bareExactInSource = new RegExp(`(?<![<>≤≥±0-9.])${escapedDigits}(?![0-9.])`).test(
        combinedCitedText
      );

      if (!hasInequalityInAnswer && sourceIneqMatch && !bareExactInSource) {
        const warn = `Строка ${idx + 1}: в источнике указано «${sourceIneqMatch[1]}${bareDigits}», а в ответе знак «${sourceIneqMatch[1]}» опущен («${rawNum}»).`;
        inequalityWarnings.push(warn);
        numericChecks.push({
          token: rawNum,
          line: idx + 1,
          cited_sources: citedPageKeys,
          status: "missing_inequality_sign",
          note: warn,
        });
        continue;
      }

      const exactInSource =
        combinedCitedText.includes(normNum) ||
        new RegExp(`(?<![0-9.])${escapedDigits}(?![0-9.])`).test(combinedCitedText);

      if (exactInSource) {
        numericChecks.push({
          token: rawNum,
          line: idx + 1,
          cited_sources: citedPageKeys,
          status: "verified_exact",
        });
      } else if (/^-/.test(normNum) || /процентн|разниц|изменен|change|delta/i.test(line)) {
        numericChecks.push({
          token: rawNum,
          line: idx + 1,
          cited_sources: citedPageKeys,
          status: "derived_or_range",
          note: "Расчётная разница / производная величина",
        });
      } else {
        numericChecks.push({
          token: rawNum,
          line: idx + 1,
          cited_sources: citedPageKeys,
          status: "unverified",
          note: "Число не найдено дословно в цитируемом блоке",
        });
      }
    }
  });

  const uniqueMap = new Map<string, [string, number, string | null]>();
  for (const c of citations) {
    const k = `${c.source_id}:${c.page_pdf}:${c.table_id ?? ""}`;
    if (!uniqueMap.has(k)) {
      uniqueMap.set(k, [c.source_id, c.page_pdf, c.table_id]);
    }
  }

  const abstained = /недостаточно данных|в предоставленных фрагментах.*отсутств|не обнаружено.*в корпусе/i.test(
    answer
  );

  // Optional Gemini Semantic Faithfulness Judge
  let semanticAudit: VerificationReport["semantic_audit"] = {
    status: "deterministic_only",
    is_faithful: null,
    cross_source_mixing: null,
    abstained,
    issues: [],
  };

  if ((params.runSemanticJudge ?? true) && selectedBlocks.length > 0) {
    const evidenceText = selectedBlocks
      .map((b) => `[${b.source_id}, PDF p. ${b.page_pdf}${b.table_id ? `, ${b.table_id}` : ""}]\n${b.text}`)
      .join("\n\n---\n\n");
    const judgeSys =
      "Ты — строгий верификатор достоверности научных RAG-ответов. Проверь, все ли числа, катализаторы, условия и выводы в ответе полностью соответствуют приведённым фрагментам, не перепутаны ли статьи или столбцы таблиц и сохранены ли знаки <, >, ±. Верни JSON: {is_faithful, cross_source_mixing, abstained, issues}.";
    const judgePrompt = `ВОПРОС:\n${question}\n\nОТВЕТ СИСТЕМЫ:\n${answer}\n\nИСХОДНЫЕ ФРАГМЕНТЫ:\n${evidenceText}`;

    if (isGeminiConfigured()) {
      try {
        const judge = await generateStructuredObject<{
          is_faithful: boolean;
          cross_source_mixing: boolean;
          abstained: boolean;
          issues: string[];
        }>({
          systemInstruction: judgeSys,
          contents: judgePrompt,
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              is_faithful: { type: Type.BOOLEAN },
              cross_source_mixing: { type: Type.BOOLEAN },
              abstained: { type: Type.BOOLEAN },
              issues: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
          },
          thinkingLevel: ThinkingLevel.LOW,
        });

        semanticAudit = {
          status: "llm_verified",
          is_faithful: judge.is_faithful,
          cross_source_mixing: judge.cross_source_mixing,
          abstained: judge.abstained || abstained,
          issues: Array.isArray(judge.issues) ? judge.issues : [],
        };
      } catch {
        // Keep deterministic audit if judge call fails
      }
    } else {
      const ollama = await getOllamaStatus();
      if (ollama.available && ollama.model) {
        try {
          const judge = await generateOllamaJson<{
            is_faithful?: boolean;
            cross_source_mixing?: boolean;
            abstained?: boolean;
            issues?: string[];
          }>({
            model: ollama.model,
            systemInstruction: judgeSys,
            userPrompt: judgePrompt,
          });
          semanticAudit = {
            status: "ollama_verified",
            is_faithful: judge.is_faithful ?? null,
            cross_source_mixing: judge.cross_source_mixing ?? null,
            abstained: Boolean(judge.abstained) || abstained,
            issues: Array.isArray(judge.issues) ? judge.issues : [],
          };
        } catch {
          // Keep deterministic audit
        }
      }
    }
  }

  const allCitationsValid = (citations.length > 0 || abstained) && unsupported.length === 0;
  const unverifiedNumericCount = numericChecks.filter(
    (n) => n.status === "unverified" || n.status === "missing_inequality_sign"
  ).length;

  let overallStatus: VerificationReport["overall_status"] = "pass";
  if (
    !allCitationsValid ||
    inequalityWarnings.length > 0 ||
    semanticAudit.is_faithful === false ||
    semanticAudit.cross_source_mixing === true
  ) {
    overallStatus = "fail";
  } else if (linesWithoutCitations.length > 0 || unverifiedNumericCount > 0) {
    overallStatus = "warning";
  }

  return {
    citation_count: citations.length,
    unique_citations: Array.from(uniqueMap.values()),
    unsupported_citations: unsupported,
    lines_without_citations: linesWithoutCitations,
    all_citations_in_retrieved_evidence: allCitationsValid,
    numeric_checks: numericChecks,
    numeric_issues_count: unverifiedNumericCount,
    inequality_warnings: inequalityWarnings,
    semantic_audit: semanticAudit,
    overall_status: overallStatus,
  };
}
