import {
  generateStructuredObjectDetailed,
  isGeminiConfigured,
  ThinkingLevel,
  Type,
} from "./geminiClient";
import type { EvidenceBlock } from "./evidenceStore";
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
  table_alignment_issues: string[];
  unit_issues: string[];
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

const CITATION_REGEX = /\[([AU]\d+),\s*PDF\s*p\.\s*(\d+)(?:,\s*(Table\s*\d+|AutoTable\s*\d+|Fig\.?\s*\d+[a-z]?))?\]/gi;

function stripCitationsForNumericScan(line: string): string {
  return line
    .replace(CITATION_REGEX, " ")
    .replace(/\b(?:Table|Таблица|Fig\.?|Figure|Рисунок|Цикл|Cycle)\s*\d+[a-z]?\b/gi, " ")
    .replace(/\b(?:H2O|H2|NH3|N2O|NOx|O2|N2|CO2|Al2O3|TiO2|SiO2|CeO2|ZrO2|Ce0\.6Zr0\.4O2|MgAl2O4)\b/g, " ");
}

function normalizeDecimal(s: string): string {
  return s.replace(/,/g, ".").replace(/−/g, "-").trim();
}

function normalizeUnitToken(u: string): string {
  const lower = normalizeForIndexing(u).toLowerCase().replace(/\s+/g, "");
  if (lower === "°c" || lower === "c" || lower === "℃") return "°c";
  if (lower === "ppm") return "ppm";
  if (lower === "об.%" || lower === "vol%" || lower === "vol.%") return "vol%";
  if (lower === "мас.%" || lower === "wt%" || lower === "wt.%") return "wt%";
  if (lower === "%") return "%";
  if (lower === "нм" || lower === "nm") return "nm";
  if (lower === "м2/г" || lower === "m2/g" || lower === "m2g-1") return "m2/g";
  if (lower === "мл/мин" || lower === "ml/min") return "ml/min";
  if (lower === "кпа" || lower === "kpa") return "kpa";
  if (lower === "кдж/моль" || lower === "kj/mol") return "kj/mol";
  return lower;
}

const HEADER_CONCEPT_RULES: Array<{ tag: string; regex: RegExp; label: string }> = [
  { tag: "h2", regex: /\bh2\b|водород/i, label: "H₂" },
  { tag: "nh3", regex: /\bnh3\b|аммиак/i, label: "NH₃" },
  { tag: "nox", regex: /\bnox\b|\bno\b/i, label: "NOx" },
  { tag: "n2o", regex: /\bn2o\b/i, label: "N₂O" },
  { tag: "xrf", regex: /\bxrf\b|wt\.?%|мас\.%|массов|loading|содержан/i, label: "XRF / мас.%" },
  { tag: "bet", regex: /\bbet\b|sbet|surface area|удельн.*поверх/i, label: "BET (м²/г)" },
  { tag: "tem", regex: /\btem\b|particle size|размер частиц/i, label: "TEM (нм)" },
  { tag: "surrogate", regex: /surrogate|модельн/i, label: "Модельная смесь" },
  { tag: "feed", regex: /\bfeed\b|inlet|на входе/i, label: "Поток на входе" },
  { tag: "fresh", regex: /\bfresh\b|свеж|-f\b/i, label: "Свежий" },
  { tag: "spent", regex: /\bspent\b|отработан|-s\b/i, label: "Отработанный" },
];

function extractHeaderConcepts(text: string): Set<string> {
  const norm = normalizeForIndexing(text).replace(/_/g, " ");
  const found = new Set<string>();
  for (const r of HEADER_CONCEPT_RULES) {
    if (r.regex.test(norm)) found.add(r.tag);
  }
  return found;
}

function cellContainsNumber(cell: string, bareDigits: string): boolean {
  const normCell = normalizeForIndexing(cell).replace(/,/g, ".");
  const esc = bareDigits.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![0-9.])${esc}(?![0-9.])`).test(normCell);
}

export async function verifyGroundedAnswer(params: {
  question: string;
  answer: string;
  selectedBlocks: EvidenceBlock[];
  runSemanticJudge?: boolean;
  model?: string;
  allowFallback?: boolean;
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
  const tableAlignmentIssues: string[] = [];
  const unitIssues: string[] = [];

  const selectedTables = selectedBlocks.filter(
    (b) =>
      b.block_type === "table" &&
      b.validation_passed !== false &&
      b.structured_rows &&
      b.structured_rows.rows.length > 0
  );

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) return;
    if (line.startsWith("#") || /^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(line)) return;
    if (/^(?:Источник|Примечание|Важно|Ограничения):/i.test(line)) return;

    const lineCitations = Array.from(line.matchAll(CITATION_REGEX));
    const isAbstentionLine = /недостаточно данных|не найдено|отсутств|нет сведений/i.test(line);

    if (lineCitations.length === 0 && !isAbstentionLine) {
      const nextLine = (lines[idx + 1] ?? "").trim();
      const isTableHeader = line.includes("|") && /^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(nextLine);
      if (!isTableHeader && (line.length > 18 || /\d/.test(line))) {
        linesWithoutCitations.push({ line: idx + 1, text: line.slice(0, 220) });
      }
    }

    const cleanLineForNums = stripCitationsForNumericScan(line);
    const numMatches = cleanLineForNums.match(/(?:[<>≤≥±−-]\s*)?\d+(?:[.,]\d+)?/g) ?? [];
    const citedPageKeys = lineCitations.map((m) => `${m[1].toUpperCase()}:${Number(m[2])}`);
    const fallbackKeys = citedPageKeys.length > 0 ? citedPageKeys : Array.from(allowedPages);
    const combinedCitedText = fallbackKeys
      .map((k) => textBySourceKey.get(k) ?? "")
      .join("\n")
      .replace(/,/g, ".");

    // Unit consistency checks for (number + unit) pairs
    const unitPairRegex = /(\d+(?:[.,]\d+)?)\s*(%|мас\.%|об\.%|wt\.?%|vol\.?%|ppm|°C|℃|нм|nm|м²\/г|m2\/g|мл\/мин|ml\/min|кПа|kPa|кДж\/моль|kJ\/mol)/gi;
    for (const um of cleanLineForNums.matchAll(unitPairRegex)) {
      const val = normalizeDecimal(um[1]);
      const ansUnit = normalizeUnitToken(um[2]);
      const escVal = val.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const sameValWithAnsUnit = new RegExp(
        `${escVal}\\s*(?:%|мас\\.%|об\\.%|wt\\.?%|vol\\.?%|ppm|°C|℃|nm|нм|m2\\/g|м²\\/г|ml\\/min|мл\\/мин|kPa|кПа|kJ\\/mol|кДж\\/моль)?`,
        "gi"
      );
      if (ansUnit === "%" || ansUnit === "vol%" || ansUnit === "wt%") {
        const ppmInSource = new RegExp(`(?<![0-9.])${escVal}\\s*ppm\\b`, "i").test(combinedCitedText);
        const pctInSource = new RegExp(`(?<![0-9.])${escVal}\\s*(?:%|vol%|wt%|об\\.%|мас\\.%)`, "i").test(combinedCitedText);
        if (ppmInSource && !pctInSource) {
          unitIssues.push(
            `Строка ${idx + 1}: для значения «${val}» указана единица «${um[2]}», тогда как в источнике это «ppm».`
          );
        }
      } else if (ansUnit === "ppm") {
        const pctInSource = new RegExp(`(?<![0-9.])${escVal}\\s*%`, "i").test(combinedCitedText);
        const ppmInSource = new RegExp(`(?<![0-9.])${escVal}\\s*ppm\\b`, "i").test(combinedCitedText);
        if (pctInSource && !ppmInSource) {
          unitIssues.push(
            `Строка ${idx + 1}: для значения «${val}» указано «ppm», тогда как в источнике это «%».`
          );
        }
      }
      void sameValWithAnsUnit;
    }

    // Table Row x Column x Catalyst Alignment Verification
    const citedTableBlocks = selectedTables.filter((tb) => {
      if (lineCitations.length === 0) return false;
      return lineCitations.some((lc) => {
        const sid = lc[1].toUpperCase();
        const pg = Number(lc[2]);
        const tid = lc[3]?.replace(/\s+/g, " ").toLowerCase();
        if (tb.source_id.toUpperCase() !== sid || tb.page_pdf !== pg) return false;
        if (tid && tb.table_id) return tb.table_id.toLowerCase() === tid;
        // Without explicit Table N tag, only map if there is no plain text chunk on the same page
        const hasTextChunkOnSamePage = selectedBlocks.some(
          (b) => b.block_type === "text_chunk" && b.source_id.toUpperCase() === sid && b.page_pdf === pg
        );
        return !hasTextChunkOnSamePage;
      });
    });

    const lineNorm = normalizeForIndexing(line).toLowerCase();
    const isDerivedCalculation = /разниц|изменен|минус|отработанный минус|п\.п\./i.test(line);

    if (citedTableBlocks.length > 0 && !isAbstentionLine && !line.includes("|") && numMatches.length > 0) {
      for (const tb of citedTableBlocks) {
        const sr = tb.structured_rows!;
        // Find rows whose key identifier (column 0) appears verbatim in this line
        const matchingRows = sr.rows.filter((r) => {
          const rowKey = normalizeForIndexing(String(r[0] ?? "")).toLowerCase().trim();
          if (rowKey.length < 2) return false;
          const escKey = rowKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          return new RegExp(`(?<![a-z0-9а-яё])${escKey}(?![a-z0-9а-яё])`, "i").test(lineNorm);
        });

        // Only verify row-column alignment when the line talks about ONE unambiguous row
        if (matchingRows.length === 1) {
          const targetRow = matchingRows[0];
          const rowLabel = targetRow[0];
          const lineConcepts = extractHeaderConcepts(line);
          const headerConceptsPerCol = sr.headers.map((h) => extractHeaderConcepts(h));

          for (const rawNum of numMatches) {
            const normNum = normalizeDecimal(rawNum.replace(/\s+/g, ""));
            const bareDigits = normNum.replace(/^[<>≤≥±−-]/, "");
            if (!bareDigits) continue;

            const matchingColsInRow: number[] = [];
            for (let c = 1; c < targetRow.length; c++) {
              if (cellContainsNumber(String(targetRow[c] ?? ""), bareDigits)) {
                matchingColsInRow.push(c);
              }
            }

            if (matchingColsInRow.length === 0) {
              // Check if this number actually belongs to a DIFFERENT row in the same table
              const otherRow = sr.rows.find(
                (r) => r !== targetRow && r.slice(1).some((cell) => cellContainsNumber(String(cell), bareDigits))
              );
              if (otherRow && !isDerivedCalculation) {
                tableAlignmentIssues.push(
                  `Строка ${idx + 1}: значение «${rawNum}» отсутствует в строке таблицы для «${rowLabel}» (${tb.source_id}, ${tb.table_id ?? "Table"}), но встречается в строке «${otherRow[0]}».`
                );
              }
            } else if (lineConcepts.size === 1) {
              // Line mentions ONE unambiguous column concept (e.g. only H2, NOT NH3):
              const [expectedConcept] = Array.from(lineConcepts);
              const expectedColIndices: number[] = [];
              for (let c = 1; c < sr.headers.length; c++) {
                if (headerConceptsPerCol[c].has(expectedConcept)) {
                  expectedColIndices.push(c);
                }
              }
              if (expectedColIndices.length > 0) {
                const hitsExpectedCol = matchingColsInRow.some((c) => expectedColIndices.includes(c));
                if (!hitsExpectedCol) {
                  const actualHeader = sr.headers[matchingColsInRow[0]] ?? `col ${matchingColsInRow[0]}`;
                  const expectedHeader = sr.headers[expectedColIndices[0]] ?? expectedConcept;
                  tableAlignmentIssues.push(
                    `Строка ${idx + 1}: для «${rowLabel}» значение «${rawNum}» относится к столбцу «${actualHeader}», а не к «${expectedHeader}» (${tb.source_id}, ${tb.table_id ?? "Table"}).`
                  );
                }
              }
            }
          }
        }
      }
    }

    for (const rawNum of numMatches) {
      const normNum = normalizeDecimal(rawNum.replace(/\s+/g, ""));
      const bareDigits = normNum.replace(/^[<>≤≥±−-]/, "");
      if (!bareDigits || bareDigits.length === 0) continue;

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
        // Check whether this number exists in a DIFFERENT retrieved page instead of the cited one
        const otherPageMatch =
          citedPageKeys.length > 0
            ? Array.from(textBySourceKey.entries()).find(
                ([pageKey, txt]) =>
                  !citedPageKeys.includes(pageKey) &&
                  new RegExp(`(?<![0-9.])${escapedDigits}(?![0-9.])`).test(txt.replace(/,/g, "."))
              )
            : undefined;
        numericChecks.push({
          token: rawNum,
          line: idx + 1,
          cited_sources: citedPageKeys,
          status: "unverified",
          note: otherPageMatch
            ? `Число не найдено в цитируемом блоке, но встречается на ${otherPageMatch[0].replace(":", " PDF p. ")} (возможна ошибка ссылки)`
            : "Число не найдено дословно в цитируемом блоке",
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

  const nonEmptyContentLines = lines.filter((l) => l.trim().length > 0).length;
  const hasAbstentionPhrase = /недостаточно данных|в предоставленных фрагментах.*отсутств|не обнаружено.*в корпусе/i.test(
    answer
  );
  // Genuine abstention means the response is a refusal rather than factual lines with a stray disclaimer at the end
  const abstained = hasAbstentionPhrase && nonEmptyContentLines <= 3 && numericChecks.length === 0;

  // Optional Gemini Semantic Faithfulness Judge
  let semanticAudit: VerificationReport["semantic_audit"] = {
    status: "deterministic_only",
    is_faithful: null,
    cross_source_mixing: null,
    abstained,
    issues: [],
  };

  if ((params.runSemanticJudge ?? true) && isGeminiConfigured() && selectedBlocks.length > 0) {
    const evidenceText = selectedBlocks
      .map((b) => `[${b.source_id}, PDF p. ${b.page_pdf}${b.table_id ? `, ${b.table_id}` : ""}]\n${b.text}`)
      .join("\n\n---\n\n");
    const judgeSys =
      "Ты — строгий верификатор достоверности научных RAG-ответов. Проверь, все ли числа, катализаторы, условия и выводы в ответе полностью соответствуют приведённым фрагментам, не перепутаны ли статьи или столбцы таблиц и сохранены ли знаки <, >, ±. Верни JSON: {is_faithful, cross_source_mixing, abstained, issues}.";
    const judgePrompt = `ВОПРОС:\n${question}\n\nОТВЕТ СИСТЕМЫ:\n${answer}\n\nИСХОДНЫЕ ФРАГМЕНТЫ:\n${evidenceText}`;

    try {
      const judgeRes = await generateStructuredObjectDetailed<{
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
        model: params.model,
        allowFallback: params.allowFallback,
      });
      const judge = judgeRes.data;

      semanticAudit = {
        status: "llm_verified",
        is_faithful: judge.is_faithful,
        cross_source_mixing: judge.cross_source_mixing,
        abstained: judge.abstained || abstained,
        issues: Array.isArray(judge.issues) ? judge.issues : [],
        judge_model: judgeRes.model,
        judge_fallback_used: judgeRes.usedFallback,
      };
    } catch {
      // Keep deterministic audit if judge call fails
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
    tableAlignmentIssues.length > 0 ||
    unitIssues.length > 0 ||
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
    table_alignment_issues: tableAlignmentIssues,
    unit_issues: unitIssues,
    semantic_audit: semanticAudit,
    overall_status: overallStatus,
  };
}
