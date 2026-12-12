import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import type { ParsedBlock } from "../types.js";

const require = createRequire(import.meta.url);
const workerPath = require.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs");
pdfjsLib.GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href;

interface RawSpan {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Cell {
  text: string;
  xStart: number;
  xEnd: number;
}

interface LayoutRow {
  y: number;
  height: number;
  cells: Cell[];
}

function median(values: number[], fallback: number): number {
  if (values.length === 0) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted[mid] ?? fallback;
}

function escapeMarkdownCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
}

function buildRowsFromSpans(spans: RawSpan[]): {
  rows: LayoutRow[];
  medianHeight: number;
} {
  if (spans.length === 0) {
    return { rows: [], medianHeight: 11 };
  }

  const medianHeight = median(
    spans.map((s) => s.height).filter((h) => h > 0),
    11
  );
  const lineTolerance = Math.max(3, medianHeight * 0.45);

  const sorted = [...spans].sort((a, b) => {
    if (Math.abs(b.y - a.y) > lineTolerance) {
      return b.y - a.y;
    }
    return a.x - b.x;
  });

  const lineGroups: RawSpan[][] = [];
  for (const span of sorted) {
    const lastGroup = lineGroups[lineGroups.length - 1];
    if (!lastGroup) {
      lineGroups.push([span]);
      continue;
    }
    const groupY = lastGroup[0]!.y;
    if (Math.abs(span.y - groupY) <= lineTolerance) {
      lastGroup.push(span);
    } else {
      lineGroups.push([span]);
    }
  }

  const cellGapThreshold = Math.max(12, medianHeight * 1.15);
  const spaceGapThreshold = Math.max(1.5, medianHeight * 0.18);

  const rows: LayoutRow[] = lineGroups.map((group) => {
    const ordered = [...group].sort((a, b) => a.x - b.x);
    const cells: Cell[] = [];

    for (const item of ordered) {
      const estimatedWidth =
        item.width > 0 ? item.width : item.text.length * item.height * 0.45;
      const itemEnd = item.x + estimatedWidth;
      const prevCell = cells[cells.length - 1];

      if (!prevCell) {
        cells.push({
          text: item.text.trim(),
          xStart: item.x,
          xEnd: itemEnd,
        });
        continue;
      }

      const gap = item.x - prevCell.xEnd;
      if (gap <= cellGapThreshold) {
        const separator = gap > spaceGapThreshold ? " " : "";
        prevCell.text = `${prevCell.text}${separator}${item.text.trim()}`.trim();
        prevCell.xEnd = Math.max(prevCell.xEnd, itemEnd);
      } else {
        cells.push({
          text: item.text.trim(),
          xStart: item.x,
          xEnd: itemEnd,
        });
      }
    }

    return {
      y: ordered[0]!.y,
      height: median(
        ordered.map((o) => o.height),
        medianHeight
      ),
      cells: cells.filter((c) => c.text.length > 0),
    };
  });

  return {
    rows: rows.filter((r) => r.cells.length > 0),
    medianHeight,
  };
}

function isLikelyTableBlock(tableRows: LayoutRow[]): boolean {
  if (tableRows.length < 2) return false;

  const colCounts = tableRows.map((r) => r.cells.length);
  const maxCols = Math.max(...colCounts);
  if (maxCols < 2) return false;

  const allCells = tableRows.flatMap((r) => r.cells);
  const avgCellLen =
    allCells.reduce((acc, c) => acc + c.text.length, 0) /
    Math.max(1, allCells.length);

  // Guard against 2-column prose articles being misclassified as tables
  if (maxCols === 2 && avgCellLen > 85) {
    return false;
  }

  return true;
}

interface ColumnBand {
  xStart: number;
  xEnd: number;
}

function renderMarkdownTable(tableRows: LayoutRow[]): string {
  // Cluster columns using horizontal interval overlap so right-aligned numeric
  // cells and left-aligned text cells align into the same column cleanly.
  const allCells = tableRows
    .flatMap((row) => row.cells)
    .sort((a, b) => a.xStart - b.xStart);

  const colBands: ColumnBand[] = [];
  const bandMargin = 10;

  for (const cell of allCells) {
    let matchedIdx = -1;
    let bestOverlapOrDist = Infinity;

    for (let i = 0; i < colBands.length; i++) {
      const band = colBands[i]!;
      const overlaps =
        cell.xStart <= band.xEnd + bandMargin &&
        cell.xEnd >= band.xStart - bandMargin;

      if (overlaps) {
        const bandMid = (band.xStart + band.xEnd) / 2;
        const cellMid = (cell.xStart + cell.xEnd) / 2;
        const dist = Math.abs(bandMid - cellMid);
        if (dist < bestOverlapOrDist) {
          bestOverlapOrDist = dist;
          matchedIdx = i;
        }
      }
    }

    if (matchedIdx === -1) {
      colBands.push({ xStart: cell.xStart, xEnd: cell.xEnd });
    } else {
      const target = colBands[matchedIdx]!;
      target.xStart = Math.min(target.xStart, cell.xStart);
      target.xEnd = Math.max(target.xEnd, cell.xEnd);
    }
  }

  colBands.sort((a, b) => a.xStart - b.xStart);
  const colCount = Math.max(1, colBands.length);

  const matrix: string[][] = tableRows.map((row) => {
    const slots = Array.from({ length: colCount }, () => "");
    for (const cell of row.cells) {
      let bestIdx = 0;
      let bestDist = Infinity;
      const cellMid = (cell.xStart + cell.xEnd) / 2;

      for (let i = 0; i < colBands.length; i++) {
        const band = colBands[i]!;
        const bandMid = (band.xStart + band.xEnd) / 2;
        const overlaps =
          cell.xStart <= band.xEnd + bandMargin &&
          cell.xEnd >= band.xStart - bandMargin;
        const dist = overlaps ? Math.abs(cellMid - bandMid) : Math.abs(cellMid - bandMid) + 1000;
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      slots[bestIdx] = slots[bestIdx]
        ? `${slots[bestIdx]} ${escapeMarkdownCell(cell.text)}`
        : escapeMarkdownCell(cell.text);
    }
    return slots;
  });

  const header = matrix[0]!;
  const separator = Array.from({ length: colCount }, () => "---");
  const body = matrix.slice(1);

  const formatLine = (cells: string[]) => `| ${cells.join(" | ")} |`;

  return [
    formatLine(header),
    formatLine(separator),
    ...body.map(formatLine),
  ].join("\n");
}

export async function parsePdfBuffer(buffer: Buffer): Promise<ParsedBlock[]> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
  });

  const pdfDoc = await loadingTask.promise;
  const blocks: ParsedBlock[] = [];
  let activeSectionTitle: string | null = null;

  try {
    for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      try {
        const textContent = await page.getTextContent();

        const spans: RawSpan[] = [];
        for (const item of textContent.items) {
          if (!("str" in item) || item.str.trim().length === 0) {
            continue;
          }
          const transform = item.transform as number[];
          const x = transform[4] ?? 0;
          const y = transform[5] ?? 0;
          const height =
            item.height > 0 ? item.height : Math.abs(transform[3] ?? 11);

          spans.push({
            text: item.str,
            x,
            y,
            width: item.width ?? 0,
            height,
          });
        }

        const { rows, medianHeight } = buildRowsFromSpans(spans);
        let idx = 0;
        let proseLines: string[] = [];
        let lastProseY: number | null = null;

        const flushProse = () => {
          if (proseLines.length === 0) return;
          const text = proseLines.join(" ").replace(/\s+/g, " ").trim();
          if (text.length > 0) {
            blocks.push({
              type: "text",
              pageNumber: pageNum,
              sectionTitle: activeSectionTitle,
              content: text,
            });
          }
          proseLines = [];
          lastProseY = null;
        };

        while (idx < rows.length) {
          const current = rows[idx]!;

          if (current.cells.length >= 2) {
            const tableCandidate: LayoutRow[] = [current];
            let lookahead = idx + 1;

            while (lookahead < rows.length) {
              const nextRow = rows[lookahead]!;
              const prevRow = tableCandidate[tableCandidate.length - 1]!;
              const verticalGap = prevRow.y - nextRow.y;

              if (
                nextRow.cells.length >= 2 &&
                verticalGap <= medianHeight * 3.2
              ) {
                tableCandidate.push(nextRow);
                lookahead++;
                continue;
              }

              // Handle wrapped single-cell continuation inside dense tables
              const followingRow = rows[lookahead + 1];
              if (
                nextRow.cells.length === 1 &&
                verticalGap <= medianHeight * 1.8 &&
                followingRow &&
                followingRow.cells.length >= 2 &&
                nextRow.y - followingRow.y <= medianHeight * 3.2
              ) {
                tableCandidate.push(nextRow);
                lookahead++;
                continue;
              }

              break;
            }

            if (isLikelyTableBlock(tableCandidate)) {
              flushProse();
              blocks.push({
                type: "table",
                pageNumber: pageNum,
                sectionTitle: activeSectionTitle,
                content: renderMarkdownTable(tableCandidate),
              });
              idx = lookahead;
              continue;
            }
          }

          const lineText = current.cells.map((c) => c.text).join(" ").trim();
          const isHeading =
            current.height >= medianHeight * 1.22 &&
            lineText.length > 0 &&
            lineText.length <= 120;

          if (isHeading) {
            flushProse();
            activeSectionTitle = lineText;
            blocks.push({
              type: "text",
              pageNumber: pageNum,
              sectionTitle: activeSectionTitle,
              content: lineText,
            });
          } else {
            if (
              lastProseY !== null &&
              lastProseY - current.y > medianHeight * 1.75
            ) {
              flushProse();
            }
            proseLines.push(lineText);
            lastProseY = current.y;
          }

          idx++;
        }

        flushProse();
      } finally {
        page.cleanup();
      }
    }
  } finally {
    await pdfDoc.destroy();
  }

  return blocks;
}
