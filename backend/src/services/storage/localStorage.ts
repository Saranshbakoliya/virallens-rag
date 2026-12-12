import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { env } from "../../config/env.js";

export interface StorageAdapter {
  saveUserFile(params: {
    userId: string;
    documentId: string;
    extension: string;
    buffer: Buffer;
  }): Promise<string>;
  deleteFile(storageKey: string): Promise<void>;
  readFile(storageKey: string): Promise<Buffer>;
}

const baseUploadDir = path.resolve(process.cwd(), env.UPLOAD_DIR);

function resolveSafePath(storageKey: string): string {
  const normalized = path.normalize(storageKey).replace(/^(\.\.(\/|\\|$))+/, "");
  const resolved = path.resolve(baseUploadDir, normalized);
  if (!resolved.startsWith(baseUploadDir + path.sep) && resolved !== baseUploadDir) {
    throw new Error("Invalid storage key path");
  }
  return resolved;
}

export const localStorageAdapter: StorageAdapter = {
  async saveUserFile({ userId, documentId, extension, buffer }) {
    const safeExt = extension.replace(/[^a-z0-9.]/gi, "").toLowerCase();
    const storageKey = path.posix.join(
      userId,
      documentId,
      `${randomUUID()}${safeExt}`
    );
    const targetPath = resolveSafePath(storageKey);
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, buffer);
    return storageKey;
  },

  async deleteFile(storageKey) {
    const targetPath = resolveSafePath(storageKey);
    await fs.rm(targetPath, { force: true });
  },

  async readFile(storageKey) {
    const targetPath = resolveSafePath(storageKey);
    return fs.readFile(targetPath);
  },
};
