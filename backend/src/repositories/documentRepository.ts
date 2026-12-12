import { query, withTransaction } from "../db/pool.js";
import type { ChunkInput } from "../services/ingestion/types.js";

export type VersionStatus = "pending" | "processing" | "ready" | "failed";

export interface DocumentListItem {
  id: string;
  user_id: string;
  title: string;
  created_at: Date;
  updated_at: Date;
  active_version_id: string | null;
  active_version_number: number | null;
  original_filename: string | null;
  mime_type: string | null;
  file_size_bytes: string | null;
  status: VersionStatus | null;
  error_message: string | null;
  version_count: number;
  chunk_count: number;
  table_count: number;
}

export interface DocumentVersionRow {
  id: string;
  document_id: string;
  user_id: string;
  version_number: number;
  original_filename: string;
  mime_type: string;
  file_size_bytes: string;
  storage_key: string;
  status: VersionStatus;
  error_message: string | null;
  is_active: boolean;
  chunk_count: number;
  table_count: number;
  created_at: Date;
  updated_at: Date;
}

export interface DocumentDetail {
  id: string;
  user_id: string;
  title: string;
  created_at: Date;
  updated_at: Date;
  versions: DocumentVersionRow[];
}

export interface ChunkPreviewRow {
  id: string;
  document_id: string;
  document_version_id: string;
  user_id: string;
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

export interface ScopedSearchHit {
  chunk_id: string;
  document_id: string;
  document_version_id: string;
  document_title: string;
  original_filename: string;
  version_number: number;
  page_number: number | null;
  chunk_type: "text" | "table";
  section_title: string | null;
  content: string;
  rank_score: number;
}

export async function listDocumentsByUser(
  userId: string
): Promise<DocumentListItem[]> {
  const { rows } = await query<DocumentListItem>(
    `SELECT
       d.id,
       d.user_id,
       d.title,
       d.created_at,
       d.updated_at,
       av.id AS active_version_id,
       av.version_number AS active_version_number,
       av.original_filename,
       av.mime_type,
       av.file_size_bytes::text AS file_size_bytes,
       av.status,
       av.error_message,
       COALESCE(vc.version_count, 0)::int AS version_count,
       COALESCE(cc.chunk_count, 0)::int AS chunk_count,
       COALESCE(cc.table_count, 0)::int AS table_count
     FROM documents d
     LEFT JOIN LATERAL (
       SELECT dv.*
       FROM document_versions dv
       WHERE dv.document_id = d.id
         AND dv.user_id = $1
       ORDER BY dv.is_active DESC, dv.version_number DESC
       LIMIT 1
     ) av ON TRUE
     LEFT JOIN LATERAL (
       SELECT COUNT(*) AS version_count
       FROM document_versions dv2
       WHERE dv2.document_id = d.id
         AND dv2.user_id = $1
     ) vc ON TRUE
     LEFT JOIN LATERAL (
       SELECT
         COUNT(*) AS chunk_count,
         COUNT(*) FILTER (WHERE dc.chunk_type = 'table') AS table_count
       FROM document_chunks dc
       WHERE dc.document_version_id = av.id
         AND dc.user_id = $1
     ) cc ON TRUE
     WHERE d.user_id = $1
     ORDER BY d.updated_at DESC`,
    [userId]
  );

  return rows;
}

export async function findDocumentByTitleForUser(
  userId: string,
  title: string
): Promise<{ id: string; title: string } | null> {
  const { rows } = await query<{ id: string; title: string }>(
    `SELECT id, title
     FROM documents
     WHERE user_id = $1 AND LOWER(TRIM(title)) = LOWER(TRIM($2))
     LIMIT 1`,
    [userId, title]
  );
  return rows[0] ?? null;
}

export async function getDocumentWithVersions(
  userId: string,
  documentId: string
): Promise<DocumentDetail | null> {
  const { rows: docRows } = await query<{
    id: string;
    user_id: string;
    title: string;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT id, user_id, title, created_at, updated_at
     FROM documents
     WHERE id = $1 AND user_id = $2
     LIMIT 1`,
    [documentId, userId]
  );

  const doc = docRows[0];
  if (!doc) {
    return null;
  }

  const { rows: versions } = await query<DocumentVersionRow>(
    `SELECT
       dv.id,
       dv.document_id,
       dv.user_id,
       dv.version_number,
       dv.original_filename,
       dv.mime_type,
       dv.file_size_bytes::text AS file_size_bytes,
       dv.storage_key,
       dv.status,
       dv.error_message,
       dv.is_active,
       COALESCE(cc.chunk_count, 0)::int AS chunk_count,
       COALESCE(cc.table_count, 0)::int AS table_count,
       dv.created_at,
       dv.updated_at
     FROM document_versions dv
     LEFT JOIN LATERAL (
       SELECT
         COUNT(*) AS chunk_count,
         COUNT(*) FILTER (WHERE dc.chunk_type = 'table') AS table_count
       FROM document_chunks dc
       WHERE dc.document_version_id = dv.id
         AND dc.user_id = $2
     ) cc ON TRUE
     WHERE dv.document_id = $1 AND dv.user_id = $2
     ORDER BY dv.version_number DESC`,
    [documentId, userId]
  );

  return { ...doc, versions };
}

export async function getDocumentVersionById(
  userId: string,
  documentId: string,
  versionId: string
): Promise<{
  document: { id: string; title: string };
  version: DocumentVersionRow;
  chunks: ChunkPreviewRow[];
} | null> {
  const { rows } = await query<
    DocumentVersionRow & { document_title: string }
  >(
    `SELECT
       dv.id,
       dv.document_id,
       dv.user_id,
       dv.version_number,
       dv.original_filename,
       dv.mime_type,
       dv.file_size_bytes::text AS file_size_bytes,
       dv.storage_key,
       dv.status,
       dv.error_message,
       dv.is_active,
       COALESCE(cc.chunk_count, 0)::int AS chunk_count,
       COALESCE(cc.table_count, 0)::int AS table_count,
       dv.created_at,
       dv.updated_at,
       d.title AS document_title
     FROM document_versions dv
     INNER JOIN documents d ON d.id = dv.document_id
     LEFT JOIN LATERAL (
       SELECT
         COUNT(*) AS chunk_count,
         COUNT(*) FILTER (WHERE dc.chunk_type = 'table') AS table_count
       FROM document_chunks dc
       WHERE dc.document_version_id = dv.id
         AND dc.user_id = $3
     ) cc ON TRUE
     WHERE dv.id = $1
       AND dv.document_id = $2
       AND dv.user_id = $3
       AND d.user_id = $3
     LIMIT 1`,
    [versionId, documentId, userId]
  );

  const row = rows[0];
  if (!row) {
    return null;
  }

  const { rows: chunks } = await query<ChunkPreviewRow>(
    `SELECT
       id,
       document_id,
       document_version_id,
       user_id,
       version_number,
       is_active,
       filename,
       chunk_index,
       page_number,
       chunk_type,
       section_title,
       content,
       token_count
     FROM document_chunks
     WHERE document_version_id = $1 AND user_id = $2
     ORDER BY chunk_index ASC
     LIMIT 500`,
    [versionId, userId]
  );

  const { document_title, ...version } = row;
  return {
    document: { id: row.document_id, title: document_title },
    version,
    chunks,
  };
}

export async function createDocumentWithVersion(params: {
  documentId: string;
  userId: string;
  title: string;
  originalFilename: string;
  mimeType: string;
  fileSizeBytes: number;
  storageKey: string;
}): Promise<{ documentId: string; version: DocumentVersionRow }> {
  return withTransaction(async (client) => {
    await client.query(
      `INSERT INTO documents (id, user_id, title)
       VALUES ($1, $2, $3)`,
      [params.documentId, params.userId, params.title]
    );

    const { rows } = await client.query<DocumentVersionRow>(
      `INSERT INTO document_versions (
         document_id,
         user_id,
         version_number,
         original_filename,
         mime_type,
         file_size_bytes,
         storage_key,
         status,
         is_active
       )
       VALUES ($1, $2, 1, $3, $4, $5, $6, 'pending', TRUE)
       RETURNING
         id,
         document_id,
         user_id,
         version_number,
         original_filename,
         mime_type,
         file_size_bytes::text AS file_size_bytes,
         storage_key,
         status,
         error_message,
         is_active,
         0::int AS chunk_count,
         0::int AS table_count,
         created_at,
         updated_at`,
      [
        params.documentId,
        params.userId,
        params.originalFilename,
        params.mimeType,
        params.fileSizeBytes,
        params.storageKey,
      ]
    );

    const version = rows[0];
    if (!version) {
      throw new Error("Failed to insert initial document version");
    }

    return { documentId: params.documentId, version };
  });
}

export async function addDocumentVersionForUser(params: {
  userId: string;
  documentId: string;
  originalFilename: string;
  mimeType: string;
  fileSizeBytes: number;
  storageKey: string;
}): Promise<DocumentVersionRow | null> {
  return withTransaction(async (client) => {
    const { rows: docRows } = await client.query<{ id: string }>(
      `SELECT id
       FROM documents
       WHERE id = $1 AND user_id = $2
       FOR UPDATE`,
      [params.documentId, params.userId]
    );

    if (!docRows[0]) {
      return null;
    }

    const { rows: maxRows } = await client.query<{ next_version: number }>(
      `SELECT COALESCE(MAX(version_number), 0)::int + 1 AS next_version
       FROM document_versions
       WHERE document_id = $1 AND user_id = $2`,
      [params.documentId, params.userId]
    );

    const nextVersion = maxRows[0]?.next_version ?? 1;

    // Supersede all prior versions and their chunks atomically
    await client.query(
      `UPDATE document_versions
       SET is_active = FALSE, updated_at = NOW()
       WHERE document_id = $1 AND user_id = $2 AND is_active = TRUE`,
      [params.documentId, params.userId]
    );

    await client.query(
      `UPDATE document_chunks
       SET is_active = FALSE
       WHERE document_id = $1 AND user_id = $2 AND is_active = TRUE`,
      [params.documentId, params.userId]
    );

    const { rows } = await client.query<DocumentVersionRow>(
      `INSERT INTO document_versions (
         document_id,
         user_id,
         version_number,
         original_filename,
         mime_type,
         file_size_bytes,
         storage_key,
         status,
         is_active
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', TRUE)
       RETURNING
         id,
         document_id,
         user_id,
         version_number,
         original_filename,
         mime_type,
         file_size_bytes::text AS file_size_bytes,
         storage_key,
         status,
         error_message,
         is_active,
         0::int AS chunk_count,
         0::int AS table_count,
         created_at,
         updated_at`,
      [
        params.documentId,
        params.userId,
        nextVersion,
        params.originalFilename,
        params.mimeType,
        params.fileSizeBytes,
        params.storageKey,
      ]
    );

    await client.query(
      `UPDATE documents SET updated_at = NOW() WHERE id = $1 AND user_id = $2`,
      [params.documentId, params.userId]
    );

    return rows[0] ?? null;
  });
}

export async function markVersionProcessing(
  userId: string,
  versionId: string
): Promise<boolean> {
  const { rows } = await query<{ id: string }>(
    `UPDATE document_versions
     SET status = 'processing', error_message = NULL, updated_at = NOW()
     WHERE id = $1 AND user_id = $2
     RETURNING id`,
    [versionId, userId]
  );
  return Boolean(rows[0]);
}

export async function markVersionFailed(
  userId: string,
  versionId: string,
  errorMessage: string
): Promise<void> {
  await query(
    `UPDATE document_versions
     SET status = 'failed', error_message = $3, updated_at = NOW()
     WHERE id = $1 AND user_id = $2`,
    [versionId, userId, errorMessage.slice(0, 1000)]
  );
}

export async function saveVersionChunksAndMarkReady(params: {
  userId: string;
  versionId: string;
  chunks: ChunkInput[];
  embeddings: (number[] | null)[];
}): Promise<boolean> {
  return withTransaction(async (client) => {
    const { rows: versionRows } = await client.query<{
      id: string;
      document_id: string;
      version_number: number;
      original_filename: string;
      is_active: boolean;
    }>(
      `SELECT id, document_id, version_number, original_filename, is_active
       FROM document_versions
       WHERE id = $1 AND user_id = $2
       FOR UPDATE`,
      [params.versionId, params.userId]
    );

    const version = versionRows[0];
    if (!version) {
      return false;
    }

    await client.query(
      `DELETE FROM document_chunks
       WHERE document_version_id = $1 AND user_id = $2`,
      [params.versionId, params.userId]
    );

    for (let i = 0; i < params.chunks.length; i++) {
      const chunk = params.chunks[i]!;
      const vector = params.embeddings[i] ?? null;
      const vectorLiteral = vector ? `[${vector.join(",")}]` : null;

      await client.query(
        `INSERT INTO document_chunks (
           document_id,
           document_version_id,
           user_id,
           version_number,
           is_active,
           filename,
           chunk_index,
           page_number,
           chunk_type,
           section_title,
           content,
           token_count,
           embedding
         )
         VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::vector
         )`,
        [
          version.document_id,
          version.id,
          params.userId,
          version.version_number,
          version.is_active,
          version.original_filename,
          chunk.chunkIndex,
          chunk.pageNumber,
          chunk.chunkType,
          chunk.sectionTitle,
          chunk.content,
          chunk.tokenCount,
          vectorLiteral,
        ]
      );
    }

    await client.query(
      `UPDATE document_versions
       SET status = 'ready', error_message = NULL, updated_at = NOW()
       WHERE id = $1 AND user_id = $2`,
      [params.versionId, params.userId]
    );

    return true;
  });
}

export async function deleteDocumentForUser(
  userId: string,
  documentId: string
): Promise<{ deleted: boolean; storageKeys: string[] }> {
  return withTransaction(async (client) => {
    const { rows: versionRows } = await client.query<{ storage_key: string }>(
      `SELECT storage_key
       FROM document_versions
       WHERE document_id = $1 AND user_id = $2`,
      [documentId, userId]
    );

    // Explicitly hard-delete chunks, versions, and parent document
    await client.query(
      `DELETE FROM document_chunks
       WHERE document_id = $1 AND user_id = $2`,
      [documentId, userId]
    );

    await client.query(
      `DELETE FROM document_versions
       WHERE document_id = $1 AND user_id = $2`,
      [documentId, userId]
    );

    const { rows: deletedRows } = await client.query<{ id: string }>(
      `DELETE FROM documents
       WHERE id = $1 AND user_id = $2
       RETURNING id`,
      [documentId, userId]
    );

    if (!deletedRows[0]) {
      return { deleted: false, storageKeys: [] };
    }

    return {
      deleted: true,
      storageKeys: versionRows.map((v) => v.storage_key),
    };
  });
}

export async function deleteDocumentVersionForUser(
  userId: string,
  documentId: string,
  versionId: string
): Promise<{
  deleted: boolean;
  deletedDocument: boolean;
  storageKey: string | null;
}> {
  return withTransaction(async (client) => {
    const { rows: targetRows } = await client.query<{
      id: string;
      storage_key: string;
      is_active: boolean;
    }>(
      `SELECT id, storage_key, is_active
       FROM document_versions
       WHERE id = $1 AND document_id = $2 AND user_id = $3
       FOR UPDATE`,
      [versionId, documentId, userId]
    );

    const target = targetRows[0];
    if (!target) {
      return { deleted: false, deletedDocument: false, storageKey: null };
    }

    await client.query(
      `DELETE FROM document_chunks
       WHERE document_version_id = $1 AND user_id = $2`,
      [versionId, userId]
    );

    await client.query(
      `DELETE FROM document_versions
       WHERE id = $1 AND document_id = $2 AND user_id = $3`,
      [versionId, documentId, userId]
    );

    const { rows: remainingRows } = await client.query<{ id: string }>(
      `SELECT id
       FROM document_versions
       WHERE document_id = $1 AND user_id = $2
       ORDER BY version_number DESC
       LIMIT 1`,
      [documentId, userId]
    );

    const fallbackVersion = remainingRows[0];
    if (!fallbackVersion) {
      await client.query(
        `DELETE FROM documents
         WHERE id = $1 AND user_id = $2`,
        [documentId, userId]
      );
      return {
        deleted: true,
        deletedDocument: true,
        storageKey: target.storage_key,
      };
    }

    if (target.is_active) {
      await client.query(
        `UPDATE document_versions
         SET is_active = TRUE, updated_at = NOW()
         WHERE id = $1 AND user_id = $2`,
        [fallbackVersion.id, userId]
      );
      await client.query(
        `UPDATE document_chunks
         SET is_active = TRUE
         WHERE document_version_id = $1 AND user_id = $2`,
        [fallbackVersion.id, userId]
      );
    }

    await client.query(
      `UPDATE documents SET updated_at = NOW() WHERE id = $1 AND user_id = $2`,
      [documentId, userId]
    );

    return {
      deleted: true,
      deletedDocument: false,
      storageKey: target.storage_key,
    };
  });
}

export async function verifyUserOwnsDocuments(
  userId: string,
  documentIds: string[]
): Promise<boolean> {
  if (documentIds.length === 0) {
    return true;
  }
  const uniqueIds = Array.from(new Set(documentIds));
  const { rows } = await query<{ count: string }>(
    `SELECT COUNT(*)::text AS count
     FROM documents
     WHERE user_id = $1 AND id = ANY($2::uuid[])`,
    [userId, uniqueIds]
  );
  return Number(rows[0]?.count ?? 0) === uniqueIds.length;
}

export interface HybridSearchHit {
  chunk_id: string;
  document_id: string;
  document_version_id: string;
  document_title: string;
  original_filename: string;
  version_number: number;
  page_number: number | null;
  chunk_type: "text" | "table";
  section_title: string | null;
  content: string;
  vector_similarity: number | null;
  keyword_rank: number;
  rrf_score: number;
}

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "can", "could", "did",
  "do", "does", "for", "from", "had", "has", "have", "how", "in", "is", "it",
  "me", "of", "on", "or", "should", "tell", "that", "the", "their", "them",
  "there", "these", "they", "this", "to", "was", "were", "what", "when",
  "where", "which", "who", "why", "will", "with", "would", "you", "your",
]);

function buildOrWebsearchQuery(queryText: string): string {
  const tokens = queryText
    .toLowerCase()
    .replace(/[^a-z0-9_.\s-]/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

  const unique = Array.from(new Set(tokens)).slice(0, 12);
  return unique.length > 0 ? unique.join(" OR ") : queryText;
}

export async function countReadyActiveDocumentsForUser(
  userId: string,
  documentIds?: string[]
): Promise<number> {
  const hasFilterDocs = Boolean(documentIds && documentIds.length > 0);
  const params: unknown[] = [userId];
  const docFilterClause = hasFilterDocs ? "AND d.id = ANY($2::uuid[])" : "";
  if (hasFilterDocs) {
    params.push(documentIds);
  }

  const { rows } = await query<{ count: string }>(
    `SELECT COUNT(DISTINCT d.id)::text AS count
     FROM documents d
     INNER JOIN document_versions dv ON dv.document_id = d.id
     WHERE d.user_id = $1
       AND dv.user_id = $1
       AND dv.is_active = TRUE
       AND dv.status = 'ready'
       ${docFilterClause}`,
    params
  );

  return Number(rows[0]?.count ?? 0);
}

export async function searchChunksHybridForUser(params: {
  userId: string;
  queryText: string;
  queryEmbedding: number[] | null;
  limit: number;
  documentIds?: string[];
}): Promise<HybridSearchHit[]> {
  const hasFilterDocs = Boolean(params.documentIds && params.documentIds.length > 0);
  const orQuery = buildOrWebsearchQuery(params.queryText);
  const candidatePoolSize = Math.max(params.limit * 3, 18);

  if (params.queryEmbedding) {
    const vectorLiteral = `[${params.queryEmbedding.join(",")}]`;
    const queryParams: unknown[] = [
      params.userId,
      params.queryText,
      orQuery,
      vectorLiteral,
      candidatePoolSize,
      params.limit,
    ];
    const docFilterClause = hasFilterDocs ? "AND d.id = ANY($7::uuid[])" : "";
    if (hasFilterDocs) {
      queryParams.push(params.documentIds);
    }

    const { rows } = await query<HybridSearchHit>(
      `WITH base_chunks AS (
         SELECT
           dc.id AS chunk_id,
           dc.document_id,
           dc.document_version_id,
           d.title AS document_title,
           dv.original_filename,
           dv.version_number,
           dc.page_number,
           dc.chunk_type,
           dc.section_title,
           dc.content,
           dc.embedding,
           dc.search_tsv
         FROM document_chunks dc
         INNER JOIN document_versions dv ON dv.id = dc.document_version_id
         INNER JOIN documents d ON d.id = dc.document_id
         WHERE dc.user_id = $1
           AND dv.user_id = $1
           AND d.user_id = $1
           AND dc.is_active = TRUE
           AND dv.is_active = TRUE
           AND dv.status = 'ready'
           ${docFilterClause}
       ),
       keyword_candidates AS (
         SELECT
           chunk_id,
           GREATEST(
             ts_rank_cd(search_tsv, plainto_tsquery('english', $2)) * 2.0,
             ts_rank_cd(search_tsv, websearch_to_tsquery('english', $3))
           )::float8 AS keyword_rank,
           ROW_NUMBER() OVER (
             ORDER BY GREATEST(
               ts_rank_cd(search_tsv, plainto_tsquery('english', $2)) * 2.0,
               ts_rank_cd(search_tsv, websearch_to_tsquery('english', $3))
             ) DESC
           ) AS k_rank
         FROM base_chunks
         WHERE search_tsv @@ plainto_tsquery('english', $2)
            OR search_tsv @@ websearch_to_tsquery('english', $3)
         LIMIT $5
       ),
       vector_candidates AS (
         SELECT
           chunk_id,
           (1.0 - (embedding <=> $4::vector))::float8 AS vector_similarity,
           ROW_NUMBER() OVER (ORDER BY embedding <=> $4::vector ASC) AS v_rank
         FROM base_chunks
         WHERE embedding IS NOT NULL
         ORDER BY embedding <=> $4::vector ASC
         LIMIT $5
       ),
       fused AS (
         SELECT
           COALESCE(k.chunk_id, v.chunk_id) AS chunk_id,
           v.vector_similarity,
           COALESCE(k.keyword_rank, 0.0)::float8 AS keyword_rank,
           (
             COALESCE(1.0 / (60.0 + k.k_rank), 0.0) +
             COALESCE(1.0 / (60.0 + v.v_rank), 0.0)
           )::float8 AS rrf_score
         FROM keyword_candidates k
         FULL OUTER JOIN vector_candidates v ON v.chunk_id = k.chunk_id
       )
       SELECT
         bc.chunk_id,
         bc.document_id,
         bc.document_version_id,
         bc.document_title,
         bc.original_filename,
         bc.version_number,
         bc.page_number,
         bc.chunk_type,
         bc.section_title,
         bc.content,
         f.vector_similarity,
         f.keyword_rank,
         f.rrf_score
       FROM fused f
       INNER JOIN base_chunks bc ON bc.chunk_id = f.chunk_id
       ORDER BY f.rrf_score DESC
       LIMIT $6`,
      queryParams
    );

    return rows;
  }

  // Keyword-only fallback when embeddings are unavailable
  const queryParams: unknown[] = [
    params.userId,
    params.queryText,
    orQuery,
    params.limit,
  ];
  const docFilterClause = hasFilterDocs ? "AND d.id = ANY($5::uuid[])" : "";
  if (hasFilterDocs) {
    queryParams.push(params.documentIds);
  }

  const { rows } = await query<HybridSearchHit>(
    `SELECT
       dc.id AS chunk_id,
       dc.document_id,
       dc.document_version_id,
       d.title AS document_title,
       dv.original_filename,
       dv.version_number,
       dc.page_number,
       dc.chunk_type,
       dc.section_title,
       dc.content,
       NULL::float8 AS vector_similarity,
       GREATEST(
         ts_rank_cd(dc.search_tsv, plainto_tsquery('english', $2)) * 2.0,
         ts_rank_cd(dc.search_tsv, websearch_to_tsquery('english', $3))
       )::float8 AS keyword_rank,
       (1.0 / (60.0 + ROW_NUMBER() OVER (
         ORDER BY GREATEST(
           ts_rank_cd(dc.search_tsv, plainto_tsquery('english', $2)) * 2.0,
           ts_rank_cd(dc.search_tsv, websearch_to_tsquery('english', $3))
         ) DESC
       )))::float8 AS rrf_score
     FROM document_chunks dc
     INNER JOIN document_versions dv ON dv.id = dc.document_version_id
     INNER JOIN documents d ON d.id = dc.document_id
     WHERE dc.user_id = $1
       AND dv.user_id = $1
       AND d.user_id = $1
       AND dc.is_active = TRUE
       AND dv.is_active = TRUE
       AND dv.status = 'ready'
       AND (
         dc.search_tsv @@ plainto_tsquery('english', $2)
         OR dc.search_tsv @@ websearch_to_tsquery('english', $3)
       )
       ${docFilterClause}
     ORDER BY keyword_rank DESC
     LIMIT $4`,
    queryParams
  );

  return rows;
}

export async function searchChunksByKeywordForUser(params: {
  userId: string;
  queryText: string;
  limit: number;
  documentIds?: string[];
}): Promise<ScopedSearchHit[]> {
  const hits = await searchChunksHybridForUser({
    userId: params.userId,
    queryText: params.queryText,
    queryEmbedding: null,
    limit: params.limit,
    documentIds: params.documentIds,
  });

  return hits.map((h) => ({
    chunk_id: h.chunk_id,
    document_id: h.document_id,
    document_version_id: h.document_version_id,
    document_title: h.document_title,
    original_filename: h.original_filename,
    version_number: h.version_number,
    page_number: h.page_number,
    chunk_type: h.chunk_type,
    section_title: h.section_title,
    content: h.content,
    rank_score: h.keyword_rank,
  }));
}
