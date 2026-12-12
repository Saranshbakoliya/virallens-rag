# CLAUDE.md — ViralLens RAG Engineering Rules & Invariants

## 1. Tech Stack & Repository Layout
- **Language**: TypeScript end-to-end (`strict: true`, `noUncheckedIndexedAccess: true` on backend).
- **Frontend (`/frontend`)**: Next.js (App Router) + Tailwind CSS.
- **Backend (`/backend`)**: Express + PostgreSQL 16 + `pgvector` (`pg` driver + versioned SQL migrations).
- **AI Provider**: OpenAI (`gpt-4o-mini` for grounded generation/streaming, `text-embedding-3-small` 1536-dim embeddings) behind clean provider interfaces (`LLMProvider`, `EmbeddingProvider`).
- **Build From Scratch**: Do NOT introduce ready-made "chat with your docs" wrappers, SaaS starter kits, or opaque RAG frameworks (e.g., LangChain/LlamaIndex). Keep ingestion, chunking, retrieval, prompting, and streaming explicit and inspectable.

## 2. Architecture Invariants
1. **Same-Origin Cookie Proxy**: Next.js rewrites `/api/*` to `BACKEND_URL` (`http://localhost:4000` in dev) so Express `httpOnly` auth cookies remain first-party without CORS token leakage.
2. **Single-Database Hybrid Retrieval**: Store relational metadata, `vector(1536)` embeddings (HNSW), and `tsvector` full-text indices in PostgreSQL. Retrieval uses Reciprocal Rank Fusion (RRF) over cosine similarity and `ts_rank_cd`.
3. **Structure-Aware Document Parsing**:
   - Supported v1 formats: `.pdf`, `.docx`, `.csv`, `.md`, `.txt`.
   - PDF extraction uses coordinate-aware `pdfjs-dist` to reconstruct tables as Markdown tables and preserve `page_number`.
   - Never split Markdown tables mid-row; large tables split by row batches while repeating header rows.
4. **Non-Blocking Ingestion**: Uploads save via `StorageAdapter`, create a `documents` row (`status = 'pending'`), return `202 Accepted`, and process asynchronously (`pending` -> `processing` -> `ready` | `failed`).
5. **Swappable Boundaries**: Keep file storage (`StorageAdapter`) and AI calls (`LLMProvider`, `EmbeddingProvider`) behind interfaces so S3/R2 or another LLM can be swapped without rewriting routes.

## 3. Security & Tenant Isolation Rules
1. **Strict Per-User Ownership**:
   - Every `documents`, `document_chunks`, `conversations`, and `messages` record MUST belong to a `user_id` (`NOT NULL REFERENCES users(id) ON DELETE CASCADE`).
   - Every read, search, update, and delete SQL query MUST scope by `user_id = $1` using `req.user.id` from the verified JWT session.
   - NEVER trust a client-supplied `userId` in request bodies, query params, or headers.
2. **Authentication**:
   - Hash passwords with `bcryptjs` (cost >= 12) or `argon2`.
   - Store JWTs strictly in `httpOnly`, `SameSite=Lax`, `Secure` (in production) cookies. Never store tokens in `localStorage` or `sessionStorage`.
   - Protect all `/api/documents`, `/api/conversations`, and `/api/chat` routes with `requireAuth` middleware.
3. **Input & Upload Safety**:
   - Validate all env vars and request payloads/params with `zod`.
   - Enforce file size limits (`MAX_FILE_SIZE_MB`) and allowlisted extensions + MIME types on upload.
   - Generate server-side UUIDs for stored filenames; never construct disk paths from raw `originalname` (prevent path traversal).
   - Use parameterized SQL queries (`$1, $2, ...`) everywhere—zero string interpolation in SQL.
4. **Secrets Hygiene**:
   - Never commit `.env` files, API keys, JWT secrets, or uploaded user documents.
   - Never log raw `Authorization` headers, cookies, passwords, or `OPENAI_API_KEY`.

## 4. Anti-Hallucination & Grounding Rules
1. **Context-Only Answering**: The system prompt MUST instruct the LLM to answer strictly from the retrieved `<context>` chunks and never rely on outside/prior knowledge to fill gaps about the user's documents.
2. **Relevance Gate (Abstention)**: If zero retrieved chunks meet `RAG_SIMILARITY_THRESHOLD` (or the user has no `ready` documents), short-circuit before calling the chat completion model and return a clear message stating that no relevant evidence was found in the uploaded documents.
3. **Mandatory Inline Citations**: Every factual claim or number taken from documents MUST include an inline citation formatted as `[filename, p. X]` (or `[filename]` for non-paginated formats).
4. **No Fabricated Data**: Explicitly instruct the model never to invent table cells, totals, dates, quotes, or citations. If a table or excerpt is incomplete or ambiguous, say so explicitly.
5. **Verifiable UI Sources**: Return the exact retrieved chunk metadata (`documentId`, `filename`, `pageNumber`, `chunkType`, `excerpt`, `score`) alongside the streamed response so users can inspect every cited source.

## 5. Out of Scope for v1
- Scanned/image-only PDF OCR
- Redis / BullMQ background queues
- S3 / R2 object storage
- OAuth / SSO / magic links / email verification
- Multi-user workspaces, RBAC, or document sharing
- Cross-encoder rerankers or multi-hop agentic RAG

## 6. Common Commands
- Start local Postgres + pgvector: `docker compose up -d`
- Run frontend + backend dev servers: `npm run dev`
- Run database migrations: `npm run db:migrate`
- Typecheck both apps: `npm run typecheck`
- Build both apps: `npm run build`
