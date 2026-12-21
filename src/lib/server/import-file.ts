import ExcelJS from "exceljs";
import { parseCsv, type ParsedCsv } from "@/lib/domain/csv-import";
import { cellValueToText, gridToParsed } from "@/lib/domain/spreadsheet";
import { AppError } from "./context";

/** Limite de upload para CSV e XLSX. */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

const isZip = (b: Uint8Array) => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

/**
 * Lê o arquivo enviado (CSV ou XLSX) no servidor e devolve o mesmo formato de `parseCsv`.
 * A extensão define o formato esperado e o conteúdo é conferido antes de qualquer leitura.
 */
export async function parseImportFile(name: string, bytes: Uint8Array): Promise<ParsedCsv> {
  if (bytes.byteLength > MAX_IMPORT_BYTES) throw new AppError("Arquivo maior que 5 MB.", "invalid");
  if (bytes.byteLength === 0) throw new AppError("O arquivo está vazio.", "invalid");
  const lower = name.toLowerCase();
  if (lower.endsWith(".xlsx")) return parseXlsx(bytes);
  if (lower.endsWith(".csv")) return parseCsvBytes(bytes);
  throw new AppError("Formato não suportado. Envie um arquivo .csv ou .xlsx.", "invalid");
}

async function parseXlsx(bytes: Uint8Array): Promise<ParsedCsv> {
  if (!isZip(bytes)) throw new AppError("Este arquivo não é uma planilha .xlsx válida.", "invalid");
  const wb = new ExcelJS.Workbook();
  let sheet: ExcelJS.Worksheet | undefined;
  try {
    // exceljs tipa o argumento como Buffer; o conteúdo já foi conferido como ZIP acima.
    await wb.xlsx.load(Buffer.from(bytes) as unknown as Parameters<typeof wb.xlsx.load>[0]);
    sheet = wb.worksheets[0];
  } catch {
    throw new AppError("Não consegui abrir esta planilha. Verifique se o arquivo não está corrompido nem protegido por senha.", "invalid");
  }
  if (!sheet || sheet.rowCount === 0) throw new AppError("A primeira planilha do arquivo está vazia.", "invalid");

  const grid: string[][] = [];
  for (let r = 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const cells: string[] = [];
    for (let c = 1; c <= sheet.columnCount; c++) cells.push(cellValueToText(row.getCell(c).value));
    grid.push(cells);
  }
  return gridToParsed(grid);
}

function parseCsvBytes(bytes: Uint8Array): ParsedCsv {
  if (bytes.indexOf(0) !== -1) throw new AppError("Este arquivo não é um CSV de texto válido.", "invalid");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Exportações do Excel em Windows costumam ser Windows-1252.
    text = new TextDecoder("windows-1252").decode(bytes);
  }
  return parseCsv(text);
}
