import type { ChunkInput, ParsedBlock } from "./types.js";

const MAX_TEXT_CHARS = 1600;
const TEXT_OVERLAP_CHARS = 200;
const MAX_TABLE_CHARS = 1800;

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function splitLongText(text: string): string[] {
  if (text.length <= MAX_TEXT_CHARS) {
    return [text];
  }

  const pieces: string[] = [];
  let start = 0;

  while (start < text.length) {
    let end = Math.min(text.length, start + MAX_TEXT_CHARS);

    if (end < text.length) {
      const sentenceBreak = text.lastIndexOf(". ", end);
      const spaceBreak = text.lastIndexOf(" ", end);
      if (sentenceBreak > start + MAX_TEXT_CHARS * 0.5) {
        end = sentenceBreak + 1;
      } else if (spaceBreak > start + MAX_TEXT_CHARS * 0.5) {
        end = spaceBreak;
      }
    }

    const slice = text.slice(start, end).trim();
    if (slice.length > 0) {
      pieces.push(slice);
    }

    if (end >= text.length) {
      break;
    }

    start = Math.max(end - TEXT_OVERLAP_CHARS, start + 1);
  }

  return pieces;
}

function splitLargeMarkdownTable(tableMarkdown: string): string[] {
  if (tableMarkdown.length <= MAX_TABLE_CHARS) {
    return [tableMarkdown];
  }

  const lines = tableMarkdown.split("\n").filter((l) => l.trim().length > 0);
  if (lines.length <= 2) {
    return splitLongText(tableMarkdown);
  }

  const headerLine = lines[0]!;
  const separatorLine = lines[1]!;
  const headerPrefix = `${headerLine}\n${separatorLine}`;
  const dataRows = lines.slice(2);

  const chunks: string[] = [];
  let currentRows: string[] = [];
  let currentLen = headerPrefix.length;

  for (const row of dataRows) {
    // Guard against abnormally wide single rows exceeding embedding limits
    const safeRow =
      row.length > 6000 ? `${row.slice(0, 6000)}... [truncated]` : row;

    if (
      currentRows.length > 0 &&
      currentLen + safeRow.length + 1 > MAX_TABLE_CHARS
    ) {
      chunks.push([headerPrefix, ...currentRows].join("\n"));
      currentRows = [safeRow];
      currentLen = headerPrefix.length + safeRow.length + 1;
    } else {
      currentRows.push(safeRow);
      currentLen += safeRow.length + 1;
    }
  }

  if (currentRows.length > 0) {
    chunks.push([headerPrefix, ...currentRows].join("\n"));
  }

  return chunks;
}

export function chunkParsedBlocks(blocks: ParsedBlock[]): ChunkInput[] {
  const chunks: ChunkInput[] = [];
  let chunkIndex = 0;

  let textAccumulator = "";
  let textPage: number | null = null;
  let textSection: string | null = null;

  const flushText = () => {
    const trimmed = textAccumulator.trim();
    if (!trimmed) {
      textAccumulator = "";
      return;
    }

    for (const piece of splitLongText(trimmed)) {
      chunks.push({
        chunkIndex: chunkIndex++,
        pageNumber: textPage,
        chunkType: "text",
        sectionTitle: textSection,
        content: piece,
        tokenCount: estimateTokens(piece),
      });
    }

    textAccumulator = "";
  };

  for (const block of blocks) {
    const content = block.content.trim();
    if (!content) continue;

    if (block.type === "table") {
      flushText();
      for (const tablePiece of splitLargeMarkdownTable(content)) {
        chunks.push({
          chunkIndex: chunkIndex++,
          pageNumber: block.pageNumber,
          chunkType: "table",
          sectionTitle: block.sectionTitle,
          content: tablePiece,
          tokenCount: estimateTokens(tablePiece),
        });
      }
      continue;
    }

    const contextChanged =
      textAccumulator.length > 0 &&
      (block.pageNumber !== textPage || block.sectionTitle !== textSection);

    if (
      contextChanged ||
      (textAccumulator.length > 0 &&
        textAccumulator.length + content.length + 2 > MAX_TEXT_CHARS)
    ) {
      flushText();
    }

    if (textAccumulator.length === 0) {
      textPage = block.pageNumber;
      textSection = block.sectionTitle;
      textAccumulator = content;
    } else {
      textAccumulator = `${textAccumulator}\n\n${content}`;
    }
  }

  flushText();
  return chunks;
}
