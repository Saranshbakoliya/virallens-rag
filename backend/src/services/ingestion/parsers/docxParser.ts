import mammoth from "mammoth";
import type { ParsedBlock } from "../types.js";

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function htmlTableToMarkdown(tableHtml: string): string | null {
  const rowMatches = tableHtml.match(/<tr[\s\S]*?<\/tr>/gi) ?? [];
  const matrix: string[][] = [];

  for (const rowHtml of rowMatches) {
    const cellMatches = rowHtml.match(/<t[hd][\s\S]*?<\/t[hd]>/gi) ?? [];
    const cells = cellMatches.map((cell) =>
      stripTags(cell).replace(/\|/g, "\\|")
    );
    if (cells.length > 0 && cells.some((c) => c.length > 0)) {
      matrix.push(cells);
    }
  }

  if (matrix.length === 0) {
    return null;
  }

  const colCount = Math.max(...matrix.map((r) => r.length));
  const normalize = (row: string[]) =>
    Array.from({ length: colCount }, (_, idx) => row[idx] ?? "");

  const header = normalize(matrix[0]!);
  const separator = Array.from({ length: colCount }, () => "---");
  const body = matrix.slice(1).map(normalize);

  const fmt = (row: string[]) => `| ${row.join(" | ")} |`;
  return [fmt(header), fmt(separator), ...body.map(fmt)].join("\n");
}

export async function parseDocxBuffer(buffer: Buffer): Promise<ParsedBlock[]> {
  const { value: html } = await mammoth.convertToHtml({ buffer });
  const blocks: ParsedBlock[] = [];

  const tokenRegex = /<table[\s\S]*?<\/table>|<h[1-6][\s\S]*?<\/h[1-6]>|<p[\s\S]*?<\/p>|<li[\s\S]*?<\/li>/gi;
  let currentSection: string | null = null;

  const matches = html.match(tokenRegex) ?? [];
  for (const token of matches) {
    const lower = token.toLowerCase();
    if (lower.startsWith("<table")) {
      const mdTable = htmlTableToMarkdown(token);
      if (mdTable) {
        blocks.push({
          type: "table",
          pageNumber: null,
          sectionTitle: currentSection,
          content: mdTable,
        });
      }
      continue;
    }

    const text = stripTags(token);
    if (!text) continue;

    if (/^<h[1-6]/i.test(lower)) {
      currentSection = text.slice(0, 140);
    }

    blocks.push({
      type: "text",
      pageNumber: null,
      sectionTitle: currentSection,
      content: text,
    });
  }

  if (blocks.length === 0) {
    const fallback = stripTags(html);
    if (fallback) {
      blocks.push({
        type: "text",
        pageNumber: null,
        sectionTitle: null,
        content: fallback,
      });
    }
  }

  return blocks;
}
