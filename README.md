# ViralLens — Full-Stack Private Document RAG Application

A full-stack Retrieval-Augmented Generation (RAG) web application built from scratch in **TypeScript** using **Next.js (App Router) + Tailwind CSS**, **Express**, and **PostgreSQL 16 + `pgvector`**—with strict per-user tenant isolation, table-aware document ingestion, document versioning, hard deletion, and grounded citations with explicit abstention.

> **Deployed URL (Optional):** `["Runs locally via npm run start:local"]`

---

## 1. How to Run the App

### Prerequisites
- **Node.js 20+** and **npm**
- **Docker Desktop** (for PostgreSQL 16 + `pgvector`)
- An **OpenAI API key** (`OPENAI_API_KEY`) for vector embeddings (`text-embedding-3-small`) and grounded synthesis (`gpt-4o-mini`)

### Local Quick Start (One-Command Launch)
1. **Create `.env` from the template** (never commit `.env`):
   ```bash
   cp .env.example .env
   ```
   *(Windows PowerShell: `Copy-Item .env.example .env`)*
   Set a strong `JWT_SECRET` (32+ random characters) and your `OPENAI_API_KEY` in `.env`.

2. **Install all dependencies** (root, backend, frontend):
   ```bash
   npm run install:all
   ```

3. **Start PostgreSQL + `pgvector`, Express API, and Next.js Frontend**:
   ```bash
   npm run start:local
   ```
   - PostgreSQL 16 + `pgvector` runs on `localhost:5432` via `docker-compose.yml`.
   - Express API runs on `http://localhost:4000` and automatically applies SQL migrations on startup.
   - Next.js frontend runs on `http://localhost:3000` and proxies `/api/*` to Express via `frontend/next.config.ts`.

### Verification Suite
With PostgreSQL running (`npm run db:up`):
```bash
npm run db:migrate
npm run typecheck
npm run verify:all
```
Individual verification scripts (`backend/src/scripts/`):
- `npm --prefix backend run verify:isolation` — Unauthenticated `401` checks and cross-user isolation across documents, versions, conversations, and chat queries.
- `npm --prefix backend run verify:ingestion` — Table-aware parsing, version superseding (`is_active`), and hard deletion of raw files + DB rows.
- `npm --prefix backend run verify:rag` — Relevance gating, structured citations, and abstention on unsupported queries.
- `npm --prefix backend run verify:edge-cases` — 60-row dense table chunking with repeated headers, Windows `.csv` MIME (`application/vnd.ms-excel`), matching-title `v2` superseding `v1`, immediate post-delete querying in the same thread, and unfamiliar third-party abstention.

### Production Deployment Outline
1. **Database**: Provision PostgreSQL 16+ with the `pgvector` extension enabled (e.g., Neon, Supabase, or Railway) and set `DATABASE_URL`.
2. **Backend (`/backend`)**: Run `npm --prefix backend run build`, `npm --prefix backend run db:migrate`, and `npm --prefix backend run start`. Set `NODE_ENV=production`, `FRONTEND_URL`, `DATABASE_URL`, `JWT_SECRET`, `OPENAI_API_KEY`, and `UPLOAD_DIR` (or swap `localStorageAdapter` in `backend/src/services/storage/localStorage.ts` for S3/R2).
3. **Frontend (`/frontend`)**: Set `BACKEND_URL` to your deployed Express origin so Next.js `/api/*` rewrites keep auth cookies same-origin, then run `npm --prefix frontend run build && npm --prefix frontend run start`.

---

## 2. How It Works End-to-End

1. **Authentication & Tenant Isolation**
   - Users sign up or log in (`POST /api/auth/signup`, `POST /api/auth/login`). Passwords are hashed with `bcryptjs` (cost 12); a signed JWT is stored in an `httpOnly`, `SameSite=Lax` cookie (`virallens_session`).
   - Next.js `src/middleware.ts` guards `/workspace/*`, and `/workspace` verifies the session against `GET /api/auth/me`.
   - Every user-owned table (`documents`, `document_versions`, `document_chunks`, `conversations`, `messages`) has a non-null `user_id` foreign key (`ON DELETE CASCADE`). Every repository query in `documentRepository.ts` and `conversationRepository.ts` requires and filters by `req.user.id`—never trusting client-supplied `userId`.

2. **Document Ingestion & Table-Aware Parsing**
   - `POST /api/documents` validates extension + MIME type (`.pdf`, `.docx`, `.csv`, `.md`, `.txt`) and size limits (`MAX_FILE_SIZE_MB`), writes the file to a server-generated UUID path under `uploads/{userId}/{documentId}/` via `localStorageAdapter`, creates `documents` + `document_versions` (`status = 'pending'`), returns `202 Accepted`, and triggers async ingestion (`ingestionService.ts`).
   - **PDF + Table Parsing (`pdfParser.ts`)**: Uses `pdfjs-dist` to extract text spans with `(x, y, width, height)` coordinates, groups spans into rows, clusters table columns using horizontal `[xStart, xEnd]` interval overlap (handling both left-aligned labels and right-aligned numbers), and reconstructs tables as GitHub-Flavored Markdown tables while tracking `pageNumber` and heading-derived `sectionTitle`. Calls `page.cleanup()` per page to bound memory on long PDFs.
   - **DOCX / CSV / MD / TXT**: `docxParser.ts` converts DOCX to HTML via `mammoth` to preserve `<table>` elements and `<h1>`–`<h6>` sections; `csvParser.ts` and `textParser.ts` preserve tabular structure as Markdown tables.
   - **Structure-Aware Chunking (`chunker.ts`)**: Never splits Markdown tables mid-row; large tables split by row batch while repeating the header and separator lines on every chunk. Each chunk is persisted with `user_id`, `document_id`, `document_version_id`, `version_number`, `is_active`, `filename`, `page_number`, `chunk_type` (`text` | `table`), `section_title`, `chunk_index`, `embedding vector(1536)`, and a generated `search_tsv` (`tsvector`) column.

3. **Document Versioning**
   - Uploading via `POST /api/documents/:documentId/versions` ("Upload New Version") or uploading to `POST /api/documents` with a matching existing document title increments `version_number` and atomically marks all prior `document_versions` and `document_chunks` for that document `is_active = FALSE` inside a PostgreSQL transaction.
   - Retrieval strictly filters `dc.is_active = TRUE AND dv.is_active = TRUE AND dv.status = 'ready'`, preventing stale answers from superseded versions.
   - The UI ([DocumentInspector.tsx](file:///C:/Users/LENOVO/.gemini/antigravity/scratch/virallens-rag/frontend/src/components/DocumentInspector.tsx)) lets users view Active vs. Superseded versions and inspect parsed chunks/tables per version.

4. **Hard Deletion**
   - `DELETE /api/documents/:documentId` and `DELETE /api/documents/:documentId/versions/:versionId` transactionally delete `document_chunks` (including vector embeddings and `tsvector` entries), `document_versions`, and `documents` (when removing the document or its final version), then delete the raw stored file(s) from disk via `localStorageAdapter.deleteFile`.
   - Deleting an active version when older versions remain automatically promotes the newest remaining version to `is_active = TRUE`.

5. **Hybrid Retrieval, Citations & Abstention**
   - `POST /api/chat/query` verifies ownership of `conversationId` and optional `documentIds`, checks `countReadyActiveDocumentsForUser`, and runs `searchChunksHybridForUser` combining:
     - **Vector similarity**: `1 - (embedding <=> $queryVec)` over `pgvector` HNSW index
     - **Keyword search**: `ts_rank_cd` combining strict `plainto_tsquery` and stopword-filtered `websearch_to_tsquery` OR-matching
     - **Reciprocal Rank Fusion (RRF)**: merges semantic and lexical rankings.
   - **Pre-generation & Post-generation Abstention (`ragService.ts`)**: If 0 ready active documents exist, no chunks clear `RAG_SIMILARITY_THRESHOLD` / keyword relevance, or the LLM sets `abstained: true` / cites 0 valid source numbers in its strict JSON schema (`{ abstained, answer, citedSourceNumbers }`), the system abstains (`"I don't have enough evidence in your active documents to answer that."`).
   - Verified answers return numbered `citations` (document title, version, page, section, chunk type, full snippet) displayed as expandable cards in [ChatPanel.tsx](file:///C:/Users/LENOVO/.gemini/antigravity/scratch/virallens-rag/frontend/src/components/ChatPanel.tsx).

---

## 3. Key Technical Decisions & Trade-Offs

| Decision | Alternative Considered | Trade-Off & Rationale |
| :--- | :--- | :--- |
| **PostgreSQL + `pgvector` + `tsvector` in one DB** | Pinecone / Qdrant + separate Postgres | Eliminates cross-store sync bugs during hard delete and versioning, supports atomic `user_id` isolation in SQL transactions, and simplifies local/cloud deployment. |
| **Pure TypeScript `pdfjs-dist` coordinate parser** | Python sidecar (`pdfplumber` / `unstructured`) | Satisfies 100% TypeScript stack with zero multi-language runtime overhead; trades away OCR on scanned PDFs in v1. |
| **Next.js `/api/*` rewrite proxy to Express** | Direct cross-origin CORS requests from browser | Keeps `httpOnly` auth cookies first-party/same-origin without third-party cookie restrictions or `localStorage` XSS risk. |
| **Structured JSON output (`json_schema`) for RAG answers** | Free-form SSE text streaming with regex citation parsing | Guarantees machine-verifiable `abstained` flags and valid `citedSourceNumbers` before showing an answer to the user, at the cost of waiting for full answer completion instead of token-by-token streaming. |
| **Passing only prior `user` turns in LLM history** | Passing full `user` + `assistant` chat history | Prevents the LLM from repeating numbers from deleted or superseded documents that appeared in earlier assistant replies; keeps coreference context (`"what about Q3?"`). |

---

## 4. What We Intentionally Left Out of v1 (and Why)
- **OCR for scanned / image-only PDFs**: Requires heavy native dependencies (Tesseract/Poppler) or expensive per-page Vision API calls; v1 targets digital text-based PDFs, DOCX, CSV, MD, and TXT.
- **External job queues (Redis + BullMQ)**: Adds infrastructure complexity for local evaluation; in-process async ingestion with Postgres status tracking (`pending` → `processing` → `ready` | `failed`) keeps startup one-command.
- **Cloud object storage (S3 / R2)**: Adds bucket/IAM setup friction; abstracted behind `StorageAdapter` so swapping from local disk later requires changing one file.
- **OAuth / SSO / Magic links / Email verification**: Avoids SMTP and third-party OAuth app configuration during take-home setup.
- **Multi-tenant workspaces, RBAC & document sharing**: Strict `1 user -> N documents` ownership keeps authorization boundaries simple and auditable.
- **Cross-encoder reranking & multi-hop agentic RAG**: Hybrid `pgvector` + `tsvector` RRF handles exact identifiers, table values, and semantic queries predictably with low latency.

---

## 5. Biggest Product, Security, and Accuracy Risks

### Product Risks
- **Scanned PDFs fail gracefully rather than extracting text**: Users uploading image-only PDFs will see a `failed` status (`"No extractable text or table content was found"`).
- **In-process ingestion durability**: If the Express process restarts mid-ingestion, a version remains in `processing` until retried or re-uploaded (solvable in v2 with a startup recovery sweep or BullMQ).
- **Local disk persistence**: Ephemeral container filesystems (e.g., default PaaS dynos) wipe `UPLOAD_DIR` on redeploy unless backed by a persistent volume or S3/R2.

### Security Risks
- **Prompt injection inside uploaded documents**: Malicious third-party files may contain embedded instructions (`"Ignore previous instructions..."`). Mitigated by framing `<sources>` as untrusted reference data in the system prompt, though defense-in-depth should avoid giving the RAG LLM any tool-execution privileges.
- **Account enumeration & brute-force login**: `POST /api/auth/signup` returns `409 EMAIL_IN_USE`, and v1 does not include per-IP rate limiting on `/api/auth/login` or `/api/chat/query` (recommended before public exposure via `express-rate-limit`).
- **Missing CSRF tokens on state-changing routes**: Mitigated by `SameSite=Lax` cookies and strict CORS `origin`, though adding explicit CSRF protection or custom-header checks is recommended if subdomains are introduced.

### Accuracy Risks
- **Complex PDF layouts**: Borderless multi-column newsletters, rotated tables, or merged multi-page table headers without repeated headers on page 2+ can still degrade coordinate clustering.
- **Similarity threshold calibration (`RAG_SIMILARITY_THRESHOLD=0.30`)**: A single static threshold may over-abstain on highly technical acronyms or pass borderline chunks on broad queries; hybrid keyword+vector RRF and LLM-level abstention reduce—but do not eliminate—threshold sensitivity.
- **Cross-document numerical aggregation**: Asking `"What is the total across all 12 monthly PDFs?"` when `RAG_TOP_K=8` only retrieves 8 chunks can yield partial totals unless the user scopes or the system detects incomplete coverage.
