import ExcelJS from "exceljs";
import { parseCsv, type ParsedCsv } from "@/lib/domain/csv-import";
import { cellValueToText, gridToParsed } from "@/lib/domain/spreadsheet";
import { AppError } from "./context";

/** Limite de upload para CSV e XLSX. */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
/** Limites do conteúdo descompactado do .xlsx (proteção contra "zip bomb"). */
export const MAX_XLSX_UNCOMPRESSED_BYTES = 60 * 1024 * 1024;
export const MAX_XLSX_ENTRIES = 2000;
/** Limites da grade lida: linhas (cabeçalho + 20 mil) e colunas. */
export const MAX_XLSX_ROWS = 20001;
export const MAX_XLSX_COLUMNS = 200;

const isZip = (b: Uint8Array) => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

/**
 * Lê o diretório central do ZIP e soma os tamanhos descompactados declarados, sem descompactar nada.
 * Recusa arquivos com conteúdo declarado grande demais, entradas demais ou ZIP64 (não usado por
 * planilhas desse porte). É uma barreira prévia; os limites de linhas/colunas abaixo complementam.
 */
export function inspectZip(b: Uint8Array): { entries: number; uncompressed: number } {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  // Fim do diretório central (EOCD): assinatura 0x06054b50 nos últimos 22 + 65535 bytes.
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new AppError("Este arquivo não é uma planilha .xlsx válida.", "invalid");
  const entries = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (entries === 0xffff || cdOffset === 0xffffffff) throw new AppError("Planilha em formato não suportado (ZIP64).", "invalid");
  if (entries > MAX_XLSX_ENTRIES) throw new AppError("Planilha com estrutura grande demais.", "invalid");
  let p = cdOffset;
  let uncompressed = 0;
  for (let n = 0; n < entries; n++) {
    if (p + 46 > b.length || view.getUint32(p, true) !== 0x02014b50) throw new AppError("Este arquivo não é uma planilha .xlsx válida.", "invalid");
    const size = view.getUint32(p + 24, true);
    if (size === 0xffffffff) throw new AppError("Planilha em formato não suportado (ZIP64).", "invalid");
    uncompressed += size;
    if (uncompressed > MAX_XLSX_UNCOMPRESSED_BYTES) {
      throw new AppError("Planilha grande demais depois de descompactada. Divida a lista em arquivos menores.", "invalid");
    }
    p += 46 + view.getUint16(p + 28, true) + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
  }
  return { entries, uncompressed };
}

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
  inspectZip(bytes);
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

  // actualRowCount conta só linhas com valor; rowCount pode ir até a última linha só formatada.
  if (sheet.actualRowCount > MAX_XLSX_ROWS) {
    throw new AppError(`Máximo de ${MAX_XLSX_ROWS - 1} linhas por importação. Divida a lista.`, "invalid");
  }
  const lastCol = Math.min(sheet.actualColumnCount ? sheet.columnCount : 0, MAX_XLSX_COLUMNS);
  const grid: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = [];
    for (let c = 1; c <= lastCol; c++) cells.push(cellValueToText(row.getCell(c).value));
    grid.push(cells);
  });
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
