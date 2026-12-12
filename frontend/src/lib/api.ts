export interface User {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

export type VersionStatus = "pending" | "processing" | "ready" | "failed";

export interface DocumentSummary {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  active_version_id: string | null;
  active_version_number: number | null;
  original_filename: string | null;
  file_size_bytes: string | null;
  status: VersionStatus | null;
  error_message: string | null;
  version_count: number;
  chunk_count: number;
  table_count: number;
}

export interface DocumentVersionDetail {
  id: string;
  document_id: string;
  version_number: number;
  original_filename: string;
  mime_type: string;
  file_size_bytes: string;
  status: VersionStatus;
  error_message: string | null;
  is_active: boolean;
  chunk_count: number;
  table_count: number;
  created_at: string;
  updated_at: string;
}

export interface DocumentDetail {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  versions: DocumentVersionDetail[];
}

export interface ChunkDetail {
  id: string;
  document_id: string;
  document_version_id: string;
  version_number: number;
  is_active: boolean;
  filename: string;
  chunk_index: number;
  page_number: number | null;
  chunk_type: "text" | "table";
  section_title: string | null;
  content: string;
  token_count: number;
}

export interface ConversationSummary {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface SourceCitation {
  sourceNumber?: number;
  chunkId: string;
  documentId: string;
  documentVersionId: string;
  documentTitle: string;
  filename: string;
  versionNumber: number;
  pageNumber: number | null;
  sectionTitle?: string | null;
  chunkType: "text" | "table";
  excerpt: string;
  score: number;
  vectorSimilarity?: number | null;
  keywordRank?: number;
  cited?: boolean;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  citations: SourceCitation[];
  abstained?: boolean;
  created_at: string;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const isFormData = init?.body instanceof FormData;
  const headers = new Headers(init?.headers);
  if (!isFormData && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: "include",
  });

  const data = (await res.json().catch(() => ({}))) as {
    error?: { code?: string; message?: string };
  };

  if (!res.ok) {
    throw new ApiError(
      res.status,
      data.error?.code ?? "API_ERROR",
      data.error?.message ?? `Request failed (${res.status})`
    );
  }

  return data as T;
}

export async function signup(payload: {
  name: string;
  email: string;
  password: string;
}): Promise<{ user: User }> {
  return apiFetch("/api/auth/signup", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function login(payload: {
  email: string;
  password: string;
}): Promise<{ user: User }> {
  return apiFetch("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function logout(): Promise<{ ok: boolean }> {
  return apiFetch("/api/auth/logout", {
    method: "POST",
  });
}

export async function getCurrentUser(): Promise<{ user: User }> {
  return apiFetch("/api/auth/me");
}

export async function listDocuments(): Promise<{ documents: DocumentSummary[] }> {
  return apiFetch("/api/documents");
}

export async function getDocumentDetail(
  documentId: string
): Promise<{ document: DocumentDetail }> {
  return apiFetch(`/api/documents/${documentId}`);
}

export async function getDocumentVersionDetail(
  documentId: string,
  versionId: string
): Promise<{
  document: { id: string; title: string };
  version: DocumentVersionDetail;
  chunks: ChunkDetail[];
}> {
  return apiFetch(`/api/documents/${documentId}/versions/${versionId}`);
}

export async function uploadDocument(file: File, title?: string) {
  const formData = new FormData();
  formData.append("file", file);
  if (title && title.trim().length > 0) {
    formData.append("title", title.trim());
  }
  return apiFetch<{
    document: { id: string; title: string; version: DocumentVersionDetail };
    supersededPreviousVersion: boolean;
  }>("/api/documents", {
    method: "POST",
    body: formData,
  });
}

export async function uploadNewDocumentVersion(documentId: string, file: File) {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<{
    version: DocumentVersionDetail;
    supersededPreviousVersion: boolean;
  }>(`/api/documents/${documentId}/versions`, {
    method: "POST",
    body: formData,
  });
}

export async function deleteDocument(documentId: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/documents/${documentId}`, {
    method: "DELETE",
  });
}

export async function deleteDocumentVersion(
  documentId: string,
  versionId: string
): Promise<{
  ok: boolean;
  documentId: string;
  versionId: string;
  deletedDocument: boolean;
}> {
  return apiFetch(`/api/documents/${documentId}/versions/${versionId}`, {
    method: "DELETE",
  });
}

export async function listConversations(): Promise<{
  conversations: ConversationSummary[];
}> {
  return apiFetch("/api/conversations");
}

export async function getConversation(conversationId: string): Promise<{
  conversation: ConversationSummary;
  messages: ChatMessage[];
}> {
  return apiFetch(`/api/conversations/${conversationId}`);
}

export async function sendChatQuery(payload: {
  conversationId?: string;
  query: string;
  documentIds?: string[];
}): Promise<{
  conversationId: string;
  abstained: boolean;
  message: ChatMessage;
  sources: SourceCitation[];
}> {
  return apiFetch("/api/chat/query", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}
