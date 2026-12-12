"use client";

import { ArrowLeft, Layers, Table2, Trash2, Upload } from "lucide-react";
import { type ChangeEvent } from "react";
import type { ChunkDetail, DocumentDetail, DocumentVersionDetail } from "@/lib/api";

interface DocumentInspectorProps {
  document: DocumentDetail;
  selectedVersion: DocumentVersionDetail | null;
  chunks: ChunkDetail[];
  loadingChunks: boolean;
  uploadingVersion: boolean;
  onBackToChat: () => void;
  onInspectVersion: (versionId: string) => void;
  onUploadNewVersion: (file: File) => void;
  onDeleteVersion: (versionId: string) => void;
  onDeleteDocument: () => void;
}

function formatBytes(raw: string): string {
  const bytes = Number(raw);
  if (!Number.isFinite(bytes) || bytes < 1024) return `${raw} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DocumentInspector({
  document,
  selectedVersion,
  chunks,
  loadingChunks,
  uploadingVersion,
  onBackToChat,
  onInspectVersion,
  onUploadNewVersion,
  onDeleteVersion,
  onDeleteDocument,
}: DocumentInspectorProps) {
  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) {
      onUploadNewVersion(file);
    }
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-slate-50">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBackToChat}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Chat
          </button>
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {document.title}
            </h2>
            <p className="text-xs text-slate-500">
              {document.versions.length} version(s) · Only the active version is
              queried during RAG retrieval
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700">
            <Upload className="h-3.5 w-3.5" />
            {uploadingVersion ? "Uploading..." : "Upload New Version"}
            <input
              type="file"
              accept=".pdf,.docx,.csv,.md,.txt"
              disabled={uploadingVersion}
              onChange={handleFileChange}
              className="hidden"
            />
          </label>
          <button
            type="button"
            onClick={onDeleteDocument}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete Document
          </button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-6 overflow-y-auto p-6 lg:grid-cols-12">
        <section className="space-y-3 lg:col-span-5">
          <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
            Version History
          </h3>
          {document.versions.map((ver) => {
            const isSelected = selectedVersion?.id === ver.id;
            return (
              <div
                key={ver.id}
                className={`rounded-xl border p-4 transition ${
                  isSelected
                    ? "border-indigo-400 bg-indigo-50/40"
                    : "border-slate-200 bg-white"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        v{ver.version_number}
                      </span>
                      {ver.is_active ? (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                          Active
                        </span>
                      ) : (
                        <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                          Superseded
                        </span>
                      )}
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          ver.status === "ready"
                            ? "bg-indigo-100 text-indigo-800"
                            : ver.status === "failed"
                              ? "bg-red-100 text-red-800"
                              : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {ver.status}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-xs font-medium text-slate-700">
                      {ver.original_filename}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {formatBytes(ver.file_size_bytes)} · {ver.chunk_count}{" "}
                      chunks ({ver.table_count} tables)
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {new Date(ver.created_at).toLocaleString()}
                    </p>
                  </div>
                </div>

                {ver.error_message && (
                  <p className="mt-2 rounded-md bg-red-50 px-2.5 py-1.5 text-xs text-red-700">
                    {ver.error_message}
                  </p>
                )}

                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onInspectVersion(ver.id)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Layers className="h-3 w-3" />
                    Inspect Chunks
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteVersion(ver.id)}
                    className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="h-3 w-3" />
                    Hard Delete
                  </button>
                </div>
              </div>
            );
          })}
        </section>

        <section className="space-y-3 lg:col-span-7">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
              {selectedVersion
                ? `Parsed Chunks · v${selectedVersion.version_number} (${
                    selectedVersion.is_active ? "Active" : "Superseded"
                  })`
                : "Select a version to inspect chunks"}
            </h3>
          </div>

          {loadingChunks ? (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
              Loading chunks...
            </div>
          ) : !selectedVersion ? (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
              Click &ldquo;Inspect Chunks&rdquo; on any version to verify parsed
              text, preserved Markdown tables, and chunk metadata.
            </div>
          ) : chunks.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
              No chunks indexed yet (status: {selectedVersion.status}).
            </div>
          ) : (
            <div className="space-y-3">
              {chunks.map((chunk) => (
                <div
                  key={chunk.id}
                  className="rounded-xl border border-slate-200 bg-white p-4"
                >
                  <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                      #{chunk.chunk_index}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium ${
                        chunk.chunk_type === "table"
                          ? "bg-violet-100 text-violet-800"
                          : "bg-sky-100 text-sky-800"
                      }`}
                    >
                      {chunk.chunk_type === "table" && (
                        <Table2 className="h-3 w-3" />
                      )}
                      {chunk.chunk_type}
                    </span>
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-600">
                      v{chunk.version_number} ·{" "}
                      {chunk.is_active ? "active" : "superseded"}
                    </span>
                    {chunk.page_number !== null && (
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-600">
                        Page {chunk.page_number}
                      </span>
                    )}
                    {chunk.section_title && (
                      <span className="max-w-xs truncate rounded bg-amber-50 px-2 py-0.5 text-amber-800">
                        {chunk.section_title}
                      </span>
                    )}
                    <span className="ml-auto text-slate-400">
                      ~{chunk.token_count} tok
                    </span>
                  </div>
                  <pre className="overflow-x-auto rounded-lg bg-slate-50 p-3 font-mono text-xs whitespace-pre-wrap text-slate-800">
                    {chunk.content}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
