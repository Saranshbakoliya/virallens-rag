"use client";

import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Send,
  ShieldAlert,
  ShieldCheck,
  Table2,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import type { ChatMessage, DocumentSummary, SourceCitation } from "@/lib/api";

interface ChatPanelProps {
  documents: DocumentSummary[];
  selectedDocumentIds: string[];
  onToggleDocumentScope: (documentId: string) => void;
  onClearDocumentScope: () => void;
  messages: ChatMessage[];
  queryInput: string;
  onQueryInputChange: (value: string) => void;
  sending: boolean;
  onSubmitQuery: (event: FormEvent<HTMLFormElement>) => void;
  onOpenCitedDocument: (documentId: string, versionId: string) => void;
}

function CitationCard({
  citation,
  index,
  onOpenCitedDocument,
}: {
  citation: SourceCitation;
  index: number;
  onOpenCitedDocument: (documentId: string, versionId: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/80 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium text-slate-800 hover:text-indigo-700"
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
          )}
          <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-800">
            Source {citation.sourceNumber ?? index + 1}
          </span>
          <span className="truncate">{citation.documentTitle}</span>
          <span className="shrink-0 rounded bg-slate-200/80 px-1.5 py-0.5 text-[11px] text-slate-700">
            v{citation.versionNumber}
          </span>
          {citation.pageNumber !== null && (
            <span className="shrink-0 rounded bg-slate-200/80 px-1.5 py-0.5 text-[11px] text-slate-700">
              p. {citation.pageNumber}
            </span>
          )}
          {citation.sectionTitle && (
            <span className="hidden truncate rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-800 sm:inline">
              {citation.sectionTitle}
            </span>
          )}
          {citation.chunkType === "table" && (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-violet-100 px-1.5 py-0.5 text-[11px] text-violet-800">
              <Table2 className="h-3 w-3" />
              table
            </span>
          )}
        </button>

        <div className="flex items-center gap-2">
          {typeof citation.vectorSimilarity === "number" && (
            <span className="text-[11px] text-slate-500">
              sim {(citation.vectorSimilarity * 100).toFixed(0)}%
            </span>
          )}
          <button
            type="button"
            onClick={() =>
              onOpenCitedDocument(
                citation.documentId,
                citation.documentVersionId
              )
            }
            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
          >
            <ExternalLink className="h-3 w-3" />
            Inspect
          </button>
        </div>
      </div>

      {expanded && (
        <div className="border-t border-slate-200 bg-white px-3 py-2.5">
          <p className="mb-1.5 text-[11px] text-slate-500">
            File: <span className="font-medium text-slate-700">{citation.filename}</span>
            {citation.sectionTitle ? ` · Section: ${citation.sectionTitle}` : ""}
          </p>
          <pre className="max-h-60 overflow-auto rounded-md bg-slate-50 p-2.5 font-mono text-[11px] whitespace-pre-wrap text-slate-800">
            {citation.excerpt}
          </pre>
        </div>
      )}
    </div>
  );
}

export function ChatPanel({
  documents,
  selectedDocumentIds,
  onToggleDocumentScope,
  onClearDocumentScope,
  messages,
  queryInput,
  onQueryInputChange,
  sending,
  onSubmitQuery,
  onOpenCitedDocument,
}: ChatPanelProps) {
  const readyDocuments = documents.filter((d) => d.status === "ready");

  return (
    <>
      {readyDocuments.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 bg-white px-6 py-2.5">
          <span className="mr-1 text-xs font-medium text-slate-500">
            Scope:
          </span>
          <button
            type="button"
            onClick={onClearDocumentScope}
            className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
              selectedDocumentIds.length === 0
                ? "bg-indigo-600 text-white"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            All active docs ({readyDocuments.length})
          </button>
          {readyDocuments.map((doc) => {
            const active = selectedDocumentIds.includes(doc.id);
            return (
              <button
                key={doc.id}
                type="button"
                onClick={() => onToggleDocumentScope(doc.id)}
                className={`max-w-[200px] truncate rounded-full px-2.5 py-1 text-xs font-medium transition ${
                  active
                    ? "bg-indigo-600 text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {doc.title} (v{doc.active_version_number ?? 1})
              </button>
            );
          })}
        </div>
      )}

      <div className="flex-1 space-y-4 overflow-y-auto p-6">
        {messages.length === 0 ? (
          <div className="mx-auto mt-14 max-w-lg rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
            <h3 className="text-base font-semibold text-slate-900">
              Grounded Document Chat
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              Ask questions across your active documents. Answers are strictly
              grounded with clickable citations to document, version, and
              page/section—or the system explicitly abstains if evidence is
              insufficient.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.role === "user") {
              return (
                <div key={msg.id} className="mx-auto flex max-w-3xl justify-end">
                  <div className="max-w-2xl rounded-2xl bg-indigo-600 px-4 py-3 text-sm text-white shadow-sm">
                    <p className="whitespace-pre-wrap">{msg.content}</p>
                  </div>
                </div>
              );
            }

            const isAbstained =
              Boolean(msg.abstained) ||
              msg.content.startsWith(
                "I don't have enough evidence in your active documents"
              );

            return (
              <div key={msg.id} className="mx-auto max-w-3xl">
                <div
                  className={`rounded-2xl border p-4 shadow-sm ${
                    isAbstained
                      ? "border-amber-300 bg-amber-50/70 text-slate-900"
                      : "border-slate-200 bg-white text-slate-800"
                  }`}
                >
                  <div className="mb-2 flex items-center gap-2">
                    {isAbstained ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Abstained — Insufficient Evidence
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Grounded Answer
                      </span>
                    )}
                  </div>

                  <p className="text-sm leading-relaxed whitespace-pre-wrap">
                    {msg.content}
                  </p>

                  {!isAbstained && msg.citations.length > 0 && (
                    <div className="mt-4 border-t border-slate-100 pt-3">
                      <p className="mb-2 text-xs font-semibold tracking-wider text-slate-500 uppercase">
                        Verified Sources ({msg.citations.length})
                      </p>
                      <div className="space-y-2">
                        {msg.citations.map((citation, idx) => (
                          <CitationCard
                            key={`${citation.chunkId}-${idx}`}
                            citation={citation}
                            index={idx}
                            onOpenCitedDocument={onOpenCitedDocument}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {sending && (
          <div className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-500">
            Searching your active documents and verifying citations...
          </div>
        )}
      </div>

      <form
        onSubmit={onSubmitQuery}
        className="border-t border-slate-200 bg-white p-4"
      >
        <div className="mx-auto flex max-w-3xl items-center gap-2">
          <input
            type="text"
            value={queryInput}
            onChange={(e) => onQueryInputChange(e.target.value)}
            placeholder="Ask a question grounded in your active documents..."
            className="flex-1 rounded-xl border border-slate-300 px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
          />
          <button
            type="submit"
            disabled={sending || !queryInput.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Send className="h-4 w-4" />
            Send
          </button>
        </div>
      </form>
    </>
  );
}
