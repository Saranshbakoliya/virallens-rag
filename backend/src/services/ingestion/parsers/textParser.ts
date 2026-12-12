import type { ParsedBlock } from "../types.js";

function isPipeTableRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.length >= 3;
}

function isPipeSeparator(line: string): boolean {
  const trimmed = line.trim();
  return /^\|(\s*:?-+:?\s*\|)+$/.test(trimmed);
}

export function parseTextBuffer(buffer: Buffer): ParsedBlock[] {
  const text = buffer.toString("utf8").replace(/^\uFEFF/, "");
  const lines = text.split(/\r?\n/);

  const blocks: ParsedBlock[] = [];
  let currentSection: string | null = null;
  let proseBuffer: string[] = [];

  const flushProse = () => {
    const joined = proseBuffer.join("\n").trim();
    if (joined.length > 0) {
      blocks.push({
        type: "text",
        pageNumber: null,
        sectionTitle: currentSection,
        content: joined,
      });
    }
    proseBuffer = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    // Markdown table block detection
    if (
      isPipeTableRow(trimmed) &&
      i + 1 < lines.length &&
      isPipeSeparator(lines[i + 1]!)
    ) {
      flushProse();
      const tableLines = [trimmed, lines[i + 1]!.trim()];
      let j = i + 2;
      while (j < lines.length && isPipeTableRow(lines[j]!)) {
        tableLines.push(lines[j]!.trim());
        j++;
      }
      blocks.push({
        type: "table",
        pageNumber: null,
        sectionTitle: currentSection,
        content: tableLines.join("\n"),
      });
      i = j;
      continue;
    }

    const headingMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch) {
      flushProse();
      currentSection = headingMatch[1]!.trim().slice(0, 140);
      proseBuffer.push(trimmed);
      i++;
      continue;
    }

    if (trimmed.length === 0) {
      flushProse();
    } else {
      proseBuffer.push(line);
    }

    i++;
  }

  flushProse();
  return blocks;
}
