import React from "react";
import { ExternalLink, FileText, Table as TableIcon, X } from "lucide-react";
import type { DocumentPageInspectionResponse, SelectedEvidenceItem } from "../types";

function blockTypeLabel(value: string): string {
  if (value === "text_chunk") return "Текстовый фрагмент";
  if (value === "table") return "Таблица";
  if (value === "figure_caption") return "Подпись к рисунку";
  return "Фрагмент статьи";
}
function tableIdLabel(value: string | null): string {
  if (!value) return "";
  return value.replace(/^AutoTable\s*/i, "табл. ").replace(/^Table\s*/i, "табл. ").replace(/^Fig\.?\s*/i, "рис. ");
}

interface EvidenceDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  target: { sourceId: string; pagePdf: number; tableId: string | null } | null;
  matchedSelectedBlock: SelectedEvidenceItem | null;
  pageInspection: DocumentPageInspectionResponse | null;
  loading: boolean;
  onInspectPdf: (sourceId: string, pagePdf: number) => void;
}

export const EvidenceDrawer: React.FC<EvidenceDrawerProps> = ({
  isOpen,
  onClose,
  target,
  matchedSelectedBlock,
  pageInspection,
  loading,
  onInspectPdf,
}) => {
  if (!isOpen || !target) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/35 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-slate-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <p className="font-mono text-xs uppercase tracking-wide text-slate-500">
              Подробности найденного фрагмента
            </p>
            <h3 className="mt-1 text-base font-semibold text-slate-900">
              {target.sourceId} · PDF стр. {target.pagePdf}
              {target.tableId ? ` · ${tableIdLabel(target.tableId)}` : ""}
            </h3>
            {pageInspection?.source && (
              <p className="mt-0.5 text-xs text-slate-600 line-clamp-1">
                {pageInspection.source.title}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onInspectPdf(target.sourceId, target.pagePdf);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Сверить со статьёй
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Закрыть окно"
              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {matchedSelectedBlock && (
            <section className="rounded-md border border-blue-200 bg-blue-50/40 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <span className="font-semibold text-slate-900">
                  Найденный фрагмент №{matchedSelectedBlock.rank} · {blockTypeLabel(matchedSelectedBlock.block_type)}
                </span>
                <span className="font-mono tabular-nums" title="Внутренняя оценка того, насколько фрагмент подходит к вопросу. Это не вероятность правильности ответа.">
                  Оценка соответствия: {matchedSelectedBlock.rerank_score.toFixed(3)}
                </span>
              </div>
              {matchedSelectedBlock.rerank_reason && (
                <p className="mt-1.5 text-xs text-blue-900">
                  Почему фрагмент оказался выше в списке: {matchedSelectedBlock.rerank_reason}
                </p>
              )}
              <pre className="mt-3 whitespace-pre-wrap rounded border border-slate-200 bg-white p-3 font-mono text-xs leading-relaxed text-slate-800">
                {matchedSelectedBlock.full_text}
              </pre>
            </section>
          )}

          <section>
            <div className="mb-2 flex items-center justify-between">
              <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                <FileText className="h-3.5 w-3.5" />
                Извлечённый текст и таблицы со страницы {target.pagePdf}
              </h4>
              {pageInspection?.page && (
                <span className="font-mono text-xs text-slate-500 tabular-nums">
                  {pageInspection.page.char_count} символов
                </span>
              )}
            </div>

            {loading ? (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500">
                Загрузка извлечённого содержимого страницы...
              </div>
            ) : pageInspection?.blocks && pageInspection.blocks.length > 0 ? (
              <div className="space-y-3">
                {pageInspection.blocks.map((blk) => (
                  <div
                    key={blk.block_id}
                    className="rounded-md border border-slate-200 bg-slate-50/60 p-3.5"
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-slate-900">
                        {blk.block_type === "table" && (
                          <TableIcon className="mr-1 inline h-3.5 w-3.5 text-teal-700" />
                        )}
                        {blk.title}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        {blockTypeLabel(blk.block_type)}
                      </span>
                    </div>
                    <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-slate-700">
                      {blk.markdown || blk.text}
                    </pre>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500">
                Из этой страницы ({target.sourceId}, стр. {target.pagePdf}) пока не удалось извлечь текст.
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
