-- Store version_number, is_active, and filename directly on chunks for explicit
-- metadata inspection and fast active-only filtering.

ALTER TABLE document_chunks
  ADD COLUMN IF NOT EXISTS version_number INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS filename TEXT NOT NULL DEFAULT '';

-- Backfill existing chunks from their parent document_versions row
UPDATE document_chunks dc
SET
  version_number = dv.version_number,
  is_active = dv.is_active,
  filename = dv.original_filename
FROM document_versions dv
WHERE dv.id = dc.document_version_id;

CREATE INDEX IF NOT EXISTS idx_document_chunks_user_active
  ON document_chunks (user_id, is_active, document_id);
