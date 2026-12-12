import { randomUUID } from "node:crypto";
import path from "node:path";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { env } from "../config/env.js";
import { AppError } from "../lib/errors.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { validateParams } from "../middleware/validate.js";
import {
  addDocumentVersionForUser,
  createDocumentWithVersion,
  deleteDocumentForUser,
  deleteDocumentVersionForUser,
  findDocumentByTitleForUser,
  getDocumentVersionById,
  getDocumentWithVersions,
  listDocumentsByUser,
} from "../repositories/documentRepository.js";
import { enqueueVersionIngestion } from "../services/ingestion/ingestionService.js";
import { localStorageAdapter } from "../services/storage/localStorage.js";

const router = Router();
router.use(requireAuth);

const ALLOWED_EXTENSIONS = new Set([".pdf", ".docx", ".csv", ".md", ".txt"]);
const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/csv",
  "application/csv",
  "application/vnd.ms-excel",
  "text/markdown",
  "text/x-markdown",
  "text/plain",
  "application/octet-stream",
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.MAX_FILE_SIZE_MB * 1024 * 1024,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext) || !ALLOWED_MIME_TYPES.has(file.mimetype)) {
      cb(
        new AppError(
          400,
          "UNSUPPORTED_FILE_TYPE",
          "Only PDF, DOCX, CSV, MD, and TXT files are supported."
        )
      );
      return;
    }
    cb(null, true);
  },
});

const documentIdParamSchema = z.object({
  documentId: z.string().uuid("Invalid document ID"),
});

const versionParamSchema = z.object({
  documentId: z.string().uuid("Invalid document ID"),
  versionId: z.string().uuid("Invalid version ID"),
});

router.get("/", async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const documents = await listDocumentsByUser(userId);
    res.status(200).json({ documents });
  } catch (err) {
    next(err);
  }
});

router.post("/", upload.single("file"), async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const file = req.file;

    if (!file) {
      throw new AppError(400, "FILE_REQUIRED", "A document file is required.");
    }

    const rawTitle =
      typeof req.body?.title === "string" ? req.body.title.trim() : "";
    const title =
      rawTitle.length > 0
        ? rawTitle.slice(0, 200)
        : path.basename(file.originalname, path.extname(file.originalname)) ||
          "Untitled document";

    const requestedDocId =
      typeof req.body?.documentId === "string" &&
      req.body.documentId.trim().length > 0
        ? req.body.documentId.trim()
        : null;

    let targetDocumentId: string;
    let isNewVersion = false;

    if (requestedDocId) {
      const parsedId = z.string().uuid().safeParse(requestedDocId);
      if (!parsedId.success) {
        throw new AppError(400, "VALIDATION_ERROR", "Invalid document ID.");
      }
      const ownedDoc = await getDocumentWithVersions(userId, parsedId.data);
      if (!ownedDoc) {
        throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found.");
      }
      targetDocumentId = ownedDoc.id;
      isNewVersion = true;
    } else {
      const matchingDoc = await findDocumentByTitleForUser(userId, title);
      if (matchingDoc) {
        targetDocumentId = matchingDoc.id;
        isNewVersion = true;
      } else {
        targetDocumentId = randomUUID();
      }
    }

    const ext = path.extname(file.originalname).toLowerCase() || ".bin";
    const originalFilename = path.basename(file.originalname);

    const storageKey = await localStorageAdapter.saveUserFile({
      userId,
      documentId: targetDocumentId,
      extension: ext,
      buffer: file.buffer,
    });

    try {
      if (isNewVersion) {
        const version = await addDocumentVersionForUser({
          userId,
          documentId: targetDocumentId,
          originalFilename,
          mimeType: file.mimetype,
          fileSizeBytes: file.size,
          storageKey,
        });

        if (!version) {
          await localStorageAdapter.deleteFile(storageKey);
          throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found.");
        }

        enqueueVersionIngestion({
          userId,
          versionId: version.id,
          filename: version.original_filename,
          mimeType: version.mime_type,
          storageKey: version.storage_key,
        });

        res.status(202).json({
          document: {
            id: targetDocumentId,
            title,
            version,
          },
          supersededPreviousVersion: true,
        });
        return;
      }

      const created = await createDocumentWithVersion({
        documentId: targetDocumentId,
        userId,
        title,
        originalFilename,
        mimeType: file.mimetype,
        fileSizeBytes: file.size,
        storageKey,
      });

      enqueueVersionIngestion({
        userId,
        versionId: created.version.id,
        filename: created.version.original_filename,
        mimeType: created.version.mime_type,
        storageKey: created.version.storage_key,
      });

      res.status(202).json({
        document: {
          id: created.documentId,
          title,
          version: created.version,
        },
        supersededPreviousVersion: false,
      });
    } catch (dbErr) {
      await localStorageAdapter.deleteFile(storageKey);
      throw dbErr;
    }
  } catch (err) {
    next(err);
  }
});

router.post(
  "/:documentId/versions",
  validateParams(documentIdParamSchema),
  upload.single("file"),
  async (req, res, next) => {
    try {
      const userId = req.user!.id;
      const { documentId } = req.params as z.infer<typeof documentIdParamSchema>;
      const file = req.file;

      if (!file) {
        throw new AppError(400, "FILE_REQUIRED", "A document file is required.");
      }

      const existing = await getDocumentWithVersions(userId, documentId);
      if (!existing) {
        throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found.");
      }

      const ext = path.extname(file.originalname).toLowerCase() || ".bin";
      const storageKey = await localStorageAdapter.saveUserFile({
        userId,
        documentId,
        extension: ext,
        buffer: file.buffer,
      });

      try {
        const version = await addDocumentVersionForUser({
          userId,
          documentId,
          originalFilename: path.basename(file.originalname),
          mimeType: file.mimetype,
          fileSizeBytes: file.size,
          storageKey,
        });

        if (!version) {
          await localStorageAdapter.deleteFile(storageKey);
          throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found.");
        }

        enqueueVersionIngestion({
          userId,
          versionId: version.id,
          filename: version.original_filename,
          mimeType: version.mime_type,
          storageKey: version.storage_key,
        });

        res.status(202).json({ version, supersededPreviousVersion: true });
      } catch (dbErr) {
        await localStorageAdapter.deleteFile(storageKey);
        throw dbErr;
      }
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  "/:documentId",
  validateParams(documentIdParamSchema),
  async (req, res, next) => {
    try {
      const userId = req.user!.id;
      const { documentId } = req.params as z.infer<typeof documentIdParamSchema>;
      const document = await getDocumentWithVersions(userId, documentId);

      if (!document) {
        throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found.");
      }

      res.status(200).json({ document });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  "/:documentId/versions/:versionId",
  validateParams(versionParamSchema),
  async (req, res, next) => {
    try {
      const userId = req.user!.id;
      const { documentId, versionId } = req.params as z.infer<
        typeof versionParamSchema
      >;
      const result = await getDocumentVersionById(userId, documentId, versionId);

      if (!result) {
        throw new AppError(
          404,
          "DOCUMENT_VERSION_NOT_FOUND",
          "Document version not found."
        );
      }

      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  "/:documentId",
  validateParams(documentIdParamSchema),
  async (req, res, next) => {
    try {
      const userId = req.user!.id;
      const { documentId } = req.params as z.infer<typeof documentIdParamSchema>;
      const { deleted, storageKeys } = await deleteDocumentForUser(
        userId,
        documentId
      );

      if (!deleted) {
        throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found.");
      }

      await Promise.all(
        storageKeys.map((key) => localStorageAdapter.deleteFile(key))
      );

      res.status(200).json({ ok: true, id: documentId });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  "/:documentId/versions/:versionId",
  validateParams(versionParamSchema),
  async (req, res, next) => {
    try {
      const userId = req.user!.id;
      const { documentId, versionId } = req.params as z.infer<
        typeof versionParamSchema
      >;

      const result = await deleteDocumentVersionForUser(
        userId,
        documentId,
        versionId
      );

      if (!result.deleted) {
        throw new AppError(
          404,
          "DOCUMENT_VERSION_NOT_FOUND",
          "Document version not found."
        );
      }

      if (result.storageKey) {
        await localStorageAdapter.deleteFile(result.storageKey);
      }

      res.status(200).json({
        ok: true,
        documentId,
        versionId,
        deletedDocument: result.deletedDocument,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
