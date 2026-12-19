import React from "react";

interface MarkdownEvidenceViewProps {
  text: string;
  onCitationClick: (sourceId: string, pagePdf: number, tableId: string | null) => void;
}

const CITATION_SPLIT_REGEX =
  /(\[[AU]\d+,\s*PDF\s*p\.\s*\d+(?:,\s*(?:Table\s*\d+|AutoTable\s*\d+|Fig\.?\s*\d+[a-z]?))?\])/gi;

const CITATION_CAPTURE_REGEX =
  /^\[([AU]\d+),\s*PDF\s*p\.\s*(\d+)(?:,\s*(Table\s*\d+|AutoTable\s*\d+|Fig\.?\s*\d+[a-z]?))?\]$/i;

export const MarkdownEvidenceView: React.FC<MarkdownEvidenceViewProps> = ({
  text,
  onCitationClick,
}) => {
  const renderInline = (segment: string, keyPrefix: string) => {
    const parts = segment.split(CITATION_SPLIT_REGEX);
    return parts.map((part, idx) => {
      const m = part.match(CITATION_CAPTURE_REGEX);
      if (m) {
        const sourceId = m[1].toUpperCase();
        const pagePdf = Number(m[2]);
        const tableId = m[3] ? m[3].replace(/\s+/g, " ") : null;
        return (
          <button
            key={`${keyPrefix}-c-${idx}`}
            type="button"
            onClick={() => onCitationClick(sourceId, pagePdf, tableId)}
            title={`Открыть подтверждение: ${sourceId}, PDF стр. ${pagePdf}${tableId ? `, ${tableId.replace(/^AutoTable\s*/i, "табл. ").replace(/^Table\s*/i, "табл. ").replace(/^Fig\.?\s*/i, "рис. ")}` : ""}`}
            className="mx-0.5 inline-flex items-center rounded border border-blue-200 bg-blue-50/80 px-1.5 py-0.5 font-mono text-[11px] font-medium text-blue-700 transition hover:border-blue-400 hover:bg-blue-100"
          >
            {`[${sourceId}, стр. ${pagePdf}${tableId ? `, ${tableId.replace(/^AutoTable\s*/i, "табл. ").replace(/^Table\s*/i, "табл. ").replace(/^Fig\.?\s*/i, "рис. ")}` : ""}]`}
          </button>
        );
      }
      const boldParts = part.split(/(\*\*[^*]+\*\*)/g);
      return boldParts.map((bp, bIdx) =>
        bp.startsWith("**") && bp.endsWith("**") ? (
          <strong key={`${keyPrefix}-b-${idx}-${bIdx}`} className="font-semibold text-slate-950">
            {bp.slice(2, -2)}
          </strong>
        ) : (
          <span key={`${keyPrefix}-t-${idx}-${bIdx}`}>{bp}</span>
        )
      );
    });
  };

  const lines = text.split(/\r?\n/);
  const nodes: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Markdown table block
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+(?:\|[\s:-]+)+\|?\s*$/.test(lines[i + 1]) &&
      lines[i + 1].includes("---")
    ) {
      const splitPipe = (raw: string) =>
        raw
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((s) => s.trim());

      const headers = splitPipe(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim() !== "") {
        rows.push(splitPipe(lines[i]));
        i++;
      }

      nodes.push(
        <div
          key={`tbl-${i}`}
          className="my-3 overflow-x-auto rounded-md border border-slate-200 bg-white"
        >
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50">
              <tr>
                {headers.map((h, hIdx) => (
                  <th
                    key={hIdx}
                    className="px-3 py-2 text-left font-semibold tracking-tight text-slate-700"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r, rIdx) => (
                <tr key={rIdx} className="hover:bg-slate-50/70">
                  {r.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      className="px-3 py-2 font-mono text-[12px] text-slate-800 tabular-nums"
                    >
                      {renderInline(cell, `cell-${i}-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    if (line.startsWith("### ")) {
      nodes.push(
        <h5 key={`h3-${i}`} className="mt-3 mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
          {renderInline(line.slice(4), `h3-${i}`)}
        </h5>
      );
    } else if (line.startsWith("## ") || line.startsWith("# ")) {
      const content = line.startsWith("## ") ? line.slice(3) : line.slice(2);
      nodes.push(
        <h4 key={`h2-${i}`} className="mt-4 mb-2 text-sm font-semibold text-slate-900">
          {renderInline(content, `h2-${i}`)}
        </h4>
      );
    } else if (/^[-*]\s+/.test(line.trim())) {
      const content = line.trim().replace(/^[-*]\s+/, "");
      nodes.push(
        <div key={`li-${i}`} className="mb-1.5 flex items-start gap-2.5 text-sm leading-relaxed text-slate-800">
          <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-sm bg-blue-600" />
          <div className="min-w-0 flex-1">{renderInline(content, `li-${i}`)}</div>
        </div>
      );
    } else if (line.trim() === "") {
      nodes.push(<div key={`sp-${i}`} className="h-2" />);
    } else {
      nodes.push(
        <p key={`p-${i}`} className="text-sm leading-relaxed text-slate-800">
          {renderInline(line, `p-${i}`)}
        </p>
      );
    }
    i++;
  }

  return <div className="space-y-0.5">{nodes}</div>;
};
