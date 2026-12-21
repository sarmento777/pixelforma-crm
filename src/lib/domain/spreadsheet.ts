import type { ParsedCsv } from "./csv-import";

const pad = (n: number) => String(n).padStart(2, "0");

/** Número da planilha → texto em pt-BR, sem notação científica e sem casas decimais de ruído de ponto flutuante. */
export function numberToText(n: number): string {
  if (!Number.isFinite(n)) return "";
  if (Number.isInteger(n) && Math.abs(n) < 1e21) return n.toFixed(0);
  let s = String(Number(n.toPrecision(15)));
  if (s.includes("e")) s = n.toFixed(15).replace(/\.?0+$/, "");
  return s.replace(".", ",");
}

/**
 * Valor de célula do ExcelJS → texto. Fórmulas usam o valor calculado (`result`).
 * Células vazias, erros (#N/A etc.) e valores ausentes viram "".
 */
export function cellValueToText(value: unknown, depth = 0): string {
  if (value === null || value === undefined || depth > 4) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number") return numberToText(value);
  if (typeof value === "boolean") return value ? "VERDADEIRO" : "FALSO";
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    return `${pad(value.getUTCDate())}/${pad(value.getUTCMonth() + 1)}/${value.getUTCFullYear()}`;
  }
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    if ("error" in o) return "";
    if ("result" in o) return cellValueToText(o.result, depth + 1);
    if (Array.isArray(o.richText)) {
      return o.richText.map((part) => cellValueToText((part as { text?: unknown }).text, depth + 1)).join("");
    }
    if ("text" in o) return cellValueToText(o.text, depth + 1);
  }
  return "";
}

/**
 * Grade de texto (linha 0 = cabeçalho) → mesmo formato de `parseCsv`.
 * Colunas sem cabeçalho são ignoradas; linhas totalmente vazias são puladas.
 */
export function gridToParsed(grid: string[][]): ParsedCsv {
  const [headerRow = [], ...body] = grid;
  const errors: string[] = [];
  const cols: { index: number; name: string }[] = [];
  headerRow.forEach((cell, index) => {
    const name = cell.trim();
    if (!name) return;
    if (cols.some((c) => c.name === name)) errors.push(`Coluna repetida no cabeçalho: ${name} (usando a última)`);
    cols.push({ index, name });
  });
  const headers = [...new Set(cols.map((c) => c.name))];
  const rows: Record<string, string>[] = [];
  for (const cells of body) {
    if (cells.every((c) => !c.trim())) continue;
    const rec: Record<string, string> = {};
    for (const col of cols) rec[col.name] = cells[col.index] ?? "";
    rows.push(rec);
  }
  return { headers, rows, errors: errors.slice(0, 20) };
}
