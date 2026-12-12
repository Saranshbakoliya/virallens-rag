import {
  markVersionFailed,
  markVersionProcessing,
  saveVersionChunksAndMarkReady,
} from "../../repositories/documentRepository.js";
import { openaiEmbeddingProvider } from "../ai/openaiProvider.js";
import { localStorageAdapter } from "../storage/localStorage.js";
import { chunkParsedBlocks } from "./chunker.js";
import { parseDocumentBuffer } from "./parsers/index.js";

export interface IngestionJob {
  userId: string;
  versionId: string;
  filename: string;
  mimeType: string;
  storageKey: string;
}

export async function ingestDocumentVersion(job: IngestionJob): Promise<void> {
  try {
    const stillExists = await markVersionProcessing(job.userId, job.versionId);
    if (!stillExists) {
      return;
    }

    const buffer = await localStorageAdapter.readFile(job.storageKey);
    const blocks = await parseDocumentBuffer({
      filename: job.filename,
      mimeType: job.mimeType,
      buffer,
    });

    const chunks = chunkParsedBlocks(blocks);
    if (chunks.length === 0) {
      throw new Error(
        "No extractable text or table content was found in this file."
      );
    }

    let embeddings: (number[] | null)[];
    if (openaiEmbeddingProvider.isConfigured()) {
      const vectors = await openaiEmbeddingProvider.embedTexts(
        chunks.map((c) => c.content)
      );
      embeddings = vectors;
    } else {
      console.warn(
        `[ingestion] OPENAI_API_KEY not configured; indexing version ${job.versionId} with full-text search only.`
      );
      embeddings = chunks.map(() => null);
    }

    await saveVersionChunksAndMarkReady({
      userId: job.userId,
      versionId: job.versionId,
      chunks,
      embeddings,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Document ingestion failed.";
    console.error(
      `[ingestion] Failed for version ${job.versionId}:`,
      message
    );
    await markVersionFailed(job.userId, job.versionId, message).catch(
      () => undefined
    );
  }
}

export function enqueueVersionIngestion(job: IngestionJob): void {
  setImmediate(() => {
    void ingestDocumentVersion(job);
  });
}
