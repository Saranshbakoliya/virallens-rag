"use client";

import {
  FileText,
  LogOut,
  MessageSquarePlus,
  Trash2,
  Upload,
} from "lucide-react";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { ChatPanel } from "@/components/ChatPanel";
import { DocumentInspector } from "@/components/DocumentInspector";
import {
  ApiError,
  deleteDocument,
  deleteDocumentVersion,
  getConversation,
  getCurrentUser,
  getDocumentDetail,
  getDocumentVersionDetail,
  listConversations,
  listDocuments,
  logout,
  sendChatQuery,
  uploadDocument,
  uploadNewDocumentVersion,
  type ChatMessage,
  type ChunkDetail,
  type ConversationSummary,
  type DocumentDetail,
  type DocumentSummary,
  type DocumentVersionDetail,
  type User,
} from "@/lib/api";

export default function WorkspacePage() {
  const router = useRouter();

  const [user, setUser] = useState<User | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(
    null
  );
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [selectedDocumentIds, setSelectedDocumentIds] = useState<string[]>([]);
  const [queryInput, setQueryInput] = useState("");
  const [sending, setSending] = useState(false);

  const [uploadTitle, setUploadTitle] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadingVersion, setUploadingVersion] = useState(false);

  const [inspectedDocument, setInspectedDocument] =
    useState<DocumentDetail | null>(null);
  const [inspectedVersion, setInspectedVersion] =
    useState<DocumentVersionDetail | null>(null);
  const [inspectedChunks, setInspectedChunks] = useState<ChunkDetail[]>([]);
  const [loadingChunks, setLoadingChunks] = useState(false);

  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);

  const loadWorkspaceData = useCallback(async () => {
    const [docsRes, convsRes] = await Promise.all([
      listDocuments(),
      listConversations(),
    ]);
    setDocuments(docsRes.documents);
    setConversations(convsRes.conversations);
  }, []);

  const refreshInspector = useCallback(
    async (documentId: string, preferredVersionId?: string) => {
      const { document } = await getDocumentDetail(documentId);
      setInspectedDocument(document);

      const targetVersionId =
        preferredVersionId ??
        document.versions.find((v) => v.is_active)?.id ??
        document.versions[0]?.id;

      if (targetVersionId) {
        setLoadingChunks(true);
        try {
          const detail = await getDocumentVersionDetail(
            documentId,
            targetVersionId
          );
          setInspectedVersion(detail.version);
          setInspectedChunks(detail.chunks);
        } finally {
          setLoadingChunks(false);
        }
      } else {
        setInspectedVersion(null);
        setInspectedChunks([]);
      }
    },
    []
  );

  useEffect(() => {
    let active = true;

    async function init() {
      try {
        const { user: me } = await getCurrentUser();
        if (!active) return;
        setUser(me);
        await loadWorkspaceData();
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          router.replace("/login");
          return;
        }
        setBannerError("Failed to load workspace data.");
      } finally {
        if (active) setLoadingAuth(false);
      }
    }

    init();
    return () => {
      active = false;
    };
  }, [loadWorkspaceData, router]);

  // Poll while any document is pending or processing
  useEffect(() => {
    const hasInFlight = documents.some(
      (doc) => doc.status === "pending" || doc.status === "processing"
    );
    if (!hasInFlight) return;

    const timer = setInterval(() => {
      void loadWorkspaceData().then(() => {
        if (inspectedDocument) {
          return refreshInspector(inspectedDocument.id, inspectedVersion?.id);
        }
      });
    }, 2000);

    return () => clearInterval(timer);
  }, [documents, inspectedDocument, inspectedVersion?.id, loadWorkspaceData, refreshInspector]);

  async function handleSelectConversation(conversationId: string) {
    setBannerError(null);
    setInspectedDocument(null);
    setActiveConversationId(conversationId);
    try {
      const data = await getConversation(conversationId);
      setMessages(data.messages);
    } catch (err) {
      setBannerError(
        err instanceof ApiError ? err.message : "Failed to load conversation."
      );
    }
  }

  async function handleFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setBannerError(null);
    setBannerNotice(null);
    setUploading(true);
    try {
      const result = await uploadDocument(file, uploadTitle);
      setUploadTitle("");
      await loadWorkspaceData();
      if (result.supersededPreviousVersion) {
        setBannerNotice(
          `Uploaded "${result.document.title}" v${result.document.version.version_number} and superseded previous version.`
        );
      } else {
        setBannerNotice(
          `Uploaded "${result.document.title}" (v${result.document.version.version_number}) for ingestion.`
        );
      }
      await refreshInspector(result.document.id, result.document.version.id);
    } catch (err) {
      setBannerError(err instanceof ApiError ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  }

  async function handleUploadNewVersion(file: File) {
    if (!inspectedDocument) return;
    setBannerError(null);
    setBannerNotice(null);
    setUploadingVersion(true);
    try {
      const res = await uploadNewDocumentVersion(inspectedDocument.id, file);
      await loadWorkspaceData();
      await refreshInspector(inspectedDocument.id, res.version.id);
      setBannerNotice(
        `Uploaded v${res.version.version_number} for "${inspectedDocument.title}" (previous version marked superseded).`
      );
    } catch (err) {
      setBannerError(
        err instanceof ApiError ? err.message : "Failed to upload new version."
      );
    } finally {
      setUploadingVersion(false);
    }
  }

  async function handleInspectDocument(documentId: string) {
    setBannerError(null);
    try {
      await refreshInspector(documentId);
    } catch (err) {
      setBannerError(
        err instanceof ApiError ? err.message : "Failed to load document."
      );
    }
  }

  async function handleInspectVersion(versionId: string) {
    if (!inspectedDocument) return;
    setBannerError(null);
    setLoadingChunks(true);
    try {
      const detail = await getDocumentVersionDetail(
        inspectedDocument.id,
        versionId
      );
      setInspectedVersion(detail.version);
      setInspectedChunks(detail.chunks);
    } catch (err) {
      setBannerError(
        err instanceof ApiError ? err.message : "Failed to load version chunks."
      );
    } finally {
      setLoadingChunks(false);
    }
  }

  async function handleDeleteDocument(documentId: string) {
    const confirmed = window.confirm(
      "Permanently delete this document, all versions, stored files, chunks, and search index entries? This cannot be undone."
    );
    if (!confirmed) return;

    setBannerError(null);
    setBannerNotice(null);
    try {
      await deleteDocument(documentId);
      setDocuments((prev) => prev.filter((doc) => doc.id !== documentId));
      setSelectedDocumentIds((prev) => prev.filter((id) => id !== documentId));
      if (inspectedDocument?.id === documentId) {
        setInspectedDocument(null);
        setInspectedVersion(null);
        setInspectedChunks([]);
      }
      setBannerNotice("Document and all indexed data permanently deleted.");
    } catch (err) {
      setBannerError(err instanceof ApiError ? err.message : "Delete failed.");
    }
  }

  async function handleDeleteVersion(versionId: string) {
    if (!inspectedDocument) return;
    const confirmed = window.confirm(
      "Permanently delete this version, its stored file, chunks, and search index entries?"
    );
    if (!confirmed) return;

    setBannerError(null);
    setBannerNotice(null);
    try {
      const res = await deleteDocumentVersion(inspectedDocument.id, versionId);
      await loadWorkspaceData();
      if (res.deletedDocument) {
        setSelectedDocumentIds((prev) =>
          prev.filter((id) => id !== inspectedDocument.id)
        );
        setInspectedDocument(null);
        setInspectedVersion(null);
        setInspectedChunks([]);
        setBannerNotice("Final version deleted; parent document removed.");
      } else {
        await refreshInspector(inspectedDocument.id);
        setBannerNotice("Document version permanently deleted.");
      }
    } catch (err) {
      setBannerError(
        err instanceof ApiError ? err.message : "Version delete failed."
      );
    }
  }

  function handleToggleDocumentScope(documentId: string) {
    setSelectedDocumentIds((prev) =>
      prev.includes(documentId)
        ? prev.filter((id) => id !== documentId)
        : [...prev, documentId]
    );
  }

  async function handleSendQuery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = queryInput.trim();
    if (!trimmed || sending) return;

    setBannerError(null);
    setSending(true);
    setQueryInput("");

    const optimisticUserMessage: ChatMessage = {
      id: `temp-${Date.now()}`,
      conversation_id: activeConversationId ?? "pending",
      role: "user",
      content: trimmed,
      citations: [],
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUserMessage]);

    try {
      const res = await sendChatQuery({
        conversationId: activeConversationId ?? undefined,
        query: trimmed,
        documentIds:
          selectedDocumentIds.length > 0 ? selectedDocumentIds : undefined,
      });

      setActiveConversationId(res.conversationId);
      const thread = await getConversation(res.conversationId);
      setMessages(thread.messages);
      await loadWorkspaceData();
    } catch (err) {
      setMessages((prev) =>
        prev.filter((m) => m.id !== optimisticUserMessage.id)
      );
      setQueryInput(trimmed);
      setBannerError(err instanceof ApiError ? err.message : "Query failed.");
    } finally {
      setSending(false);
    }
  }

  async function handleLogout() {
    await logout().catch(() => undefined);
    router.replace("/login");
    router.refresh();
  }

  if (loadingAuth) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50">
        <p className="text-sm text-slate-500">Verifying your session...</p>
      </main>
    );
  }

  if (!user) {
    return null;
  }

  return (
    <div className="flex h-screen flex-col bg-slate-50">
      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-3">
        <div className="flex items-center gap-3">
          <span className="text-base font-semibold text-slate-900">
            ViralLens
          </span>
          <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700">
            Private Workspace
          </span>
        </div>

        <div className="flex items-center gap-4">
          <div className="text-right">
            <p className="text-sm font-medium text-slate-800">{user.name}</p>
            <p className="text-xs text-slate-500">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </header>

      {bannerError && (
        <div className="border-b border-red-200 bg-red-50 px-6 py-2 text-sm text-red-700">
          {bannerError}
        </div>
      )}

      {bannerNotice && (
        <div className="border-b border-emerald-200 bg-emerald-50 px-6 py-2 text-sm text-emerald-800">
          {bannerNotice}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-80 flex-col border-r border-slate-200 bg-white">
          <div className="border-b border-slate-200 p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                Your Documents
              </h2>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-700">
                <Upload className="h-3.5 w-3.5" />
                {uploading ? "Uploading..." : "Upload"}
                <input
                  type="file"
                  accept=".pdf,.docx,.csv,.md,.txt"
                  disabled={uploading}
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>
            </div>

            <input
              type="text"
              value={uploadTitle}
              onChange={(e) => setUploadTitle(e.target.value)}
              placeholder="Optional title (same title = new version)"
              className="mt-2.5 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
            />

            <div className="mt-3 max-h-64 space-y-2 overflow-y-auto">
              {documents.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No documents yet. Upload PDF (with tables), DOCX, CSV, MD, or
                  TXT.
                </p>
              ) : (
                documents.map((doc) => {
                  const isSelected = inspectedDocument?.id === doc.id;
                  return (
                    <div
                      key={doc.id}
                      className={`flex items-start justify-between gap-2 rounded-lg border p-2.5 transition ${
                        isSelected
                          ? "border-indigo-400 bg-indigo-50/50"
                          : "border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleInspectDocument(doc.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-1.5">
                          <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <p className="truncate text-xs font-medium text-slate-800">
                            {doc.title}
                          </p>
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          v{doc.active_version_number ?? 1} active ·{" "}
                          {doc.version_count} ver ·{" "}
                          <span
                            className={
                              doc.status === "ready"
                                ? "text-emerald-700"
                                : doc.status === "failed"
                                  ? "text-red-600"
                                  : "text-amber-600"
                            }
                          >
                            {doc.status ?? "pending"}
                          </span>
                        </p>
                        {doc.status === "ready" && (
                          <p className="mt-0.5 text-[11px] text-slate-400">
                            {doc.chunk_count} chunks ({doc.table_count} tables)
                          </p>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteDocument(doc.id)}
                        aria-label={`Delete ${doc.title}`}
                        className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                Chat Threads
              </h2>
              <button
                type="button"
                onClick={() => {
                  setInspectedDocument(null);
                  setActiveConversationId(null);
                  setMessages([]);
                }}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-50"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                New
              </button>
            </div>

            <div className="mt-3 flex-1 space-y-1 overflow-y-auto">
              {conversations.length === 0 ? (
                <p className="text-xs text-slate-500">No conversations yet.</p>
              ) : (
                conversations.map((conv) => (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => handleSelectConversation(conv.id)}
                    className={`w-full truncate rounded-lg px-2.5 py-2 text-left text-xs transition ${
                      !inspectedDocument && activeConversationId === conv.id
                        ? "bg-indigo-50 font-medium text-indigo-700"
                        : "text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {conv.title}
                  </button>
                ))
              )}
            </div>
          </div>
        </aside>

        <main className="flex min-w-0 flex-1 flex-col">
          {inspectedDocument ? (
            <DocumentInspector
              document={inspectedDocument}
              selectedVersion={inspectedVersion}
              chunks={inspectedChunks}
              loadingChunks={loadingChunks}
              uploadingVersion={uploadingVersion}
              onBackToChat={() => setInspectedDocument(null)}
              onInspectVersion={handleInspectVersion}
              onUploadNewVersion={handleUploadNewVersion}
              onDeleteVersion={handleDeleteVersion}
              onDeleteDocument={() =>
                handleDeleteDocument(inspectedDocument.id)
              }
            />
          ) : (
            <ChatPanel
              documents={documents}
              selectedDocumentIds={selectedDocumentIds}
              onToggleDocumentScope={handleToggleDocumentScope}
              onClearDocumentScope={() => setSelectedDocumentIds([])}
              messages={messages}
              queryInput={queryInput}
              onQueryInputChange={setQueryInput}
              sending={sending}
              onSubmitQuery={handleSendQuery}
              onOpenCitedDocument={(docId, verId) => {
                void refreshInspector(docId, verId);
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}
