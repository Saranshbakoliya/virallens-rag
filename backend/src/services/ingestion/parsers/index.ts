import path from "node:path";
import type { ParsedBlock } from "../types.js";
import { parseCsvBuffer } from "./csvParser.js";
import { parseDocxBuffer } from "./docxParser.js";
import { parsePdfBuffer } from "./pdfParser.js";
import { parseTextBuffer } from "./textParser.js";

export async function parseDocumentBuffer(params: {
  filename: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<ParsedBlock[]> {
  const ext = path.extname(params.filename).toLowerCase();

  if (ext === ".pdf" || params.mimeType === "application/pdf") {
    return parsePdfBuffer(params.buffer);
  }

  if (
    ext === ".docx" ||
    params.mimeType ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    return parseDocxBuffer(params.buffer);
  }

  if (
    ext === ".csv" ||
    params.mimeType === "text/csv" ||
    params.mimeType === "application/csv"
  ) {
    return parseCsvBuffer(params.buffer);
  }

  if (ext === ".md" || ext === ".txt" || params.mimeType.startsWith("text/")) {
    return parseTextBuffer(params.buffer);
  }

  throw new Error(`Unsupported document format: ${ext || params.mimeType}`);
}
