import type { ParsedBlock } from "../types.js";

function parseCsvRows(input: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const char = input[i]!;
    const next = input[i + 1];

    if (inQuotes) {
      if (char === '"' && next === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (char === "\r" && next === "\n") {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = "";
      i++;
    } else if (char === "\n" || char === "\r") {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }

  row.push(field.trim());
  if (row.some((c) => c.length > 0)) {
    rows.push(row);
  }

  return rows;
}

export function parseCsvBuffer(buffer: Buffer): ParsedBlock[] {
  const text = buffer.toString("utf8").replace(/^\uFEFF/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const commaCount = (firstLine.match(/,/g) ?? []).length;
  const tabCount = (firstLine.match(/\t/g) ?? []).length;
  const delimiter = tabCount > commaCount ? "\t" : ",";

  const rows = parseCsvRows(text, delimiter);
  if (rows.length === 0) {
    return [];
  }

  const colCount = Math.max(...rows.map((r) => r.length));
  const formatRow = (cells: string[]) => {
    const padded = Array.from({ length: colCount }, (_, idx) =>
      (cells[idx] ?? "").replace(/\|/g, "\\|").replace(/\s+/g, " ").trim()
    );
    return `| ${padded.join(" | ")} |`;
  };

  const header = formatRow(rows[0]!);
  const separator = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`;
  const body = rows.slice(1).map(formatRow);

  return [
    {
      type: "table",
      pageNumber: null,
      sectionTitle: "CSV Table",
      content: [header, separator, ...body].join("\n"),
    },
  ];
}
