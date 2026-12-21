import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { numberToText, cellValueToText, gridToParsed } from "@/lib/domain/spreadsheet";
import { parseImportFile } from "@/lib/server/import-file";
import { AppError } from "@/lib/server/context";

/** Gera um .xlsx de verdade com exceljs (uma linha por array; null = célula vazia). */
async function makeXlsx(rows: unknown[][], sheetName = "Leads"): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);
  for (const r of rows) ws.addRow(r);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

const enc = (s: string) => new TextEncoder().encode(s);

async function expectError(p: Promise<unknown>, msg: string) {
  const err = await p.then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(AppError);
  expect((err as AppError).message).toContain(msg);
}

describe("conversão de números e células", () => {
  it("números viram texto sem notação científica e sem ruído decimal", () => {
    expect(numberToText(4.6)).toBe("4,6");
    expect(numberToText(4)).toBe("4");
    expect(numberToText(0.1 + 0.2)).toBe("0,3");
    expect(numberToText(4310207)).toBe("4310207");
    expect(numberToText(0.0000001)).toBe("0,0000001");
    expect(numberToText(Number.NaN)).toBe("");
  });

  it("fórmulas usam o valor calculado; erros e vazios viram vazio", () => {
    expect(cellValueToText({ formula: "A1&B1", result: "Ijuí" })).toBe("Ijuí");
    expect(cellValueToText({ formula: "1/0", result: { error: "#DIV/0!" } })).toBe("");
    expect(cellValueToText(null)).toBe("");
    expect(cellValueToText(undefined)).toBe("");
    expect(cellValueToText({ richText: [{ text: "Brasa " }, { text: "Smash" }] })).toBe("Brasa Smash");
    expect(cellValueToText({ text: "Site", hyperlink: "https://x.test" })).toBe("Site");
  });

  it("grade vira o formato de parseCsv: cabeçalho aparado, linhas vazias puladas, colunas sem nome ignoradas", () => {
    const p = gridToParsed([
      [" Nome ", "", "Nota"],
      ["Brasa", "lixo", "4,6"],
      ["", "", ""],
      ["Chapa"],
    ]);
    expect(p.headers).toEqual(["Nome", "Nota"]);
    expect(p.rows).toEqual([
      { Nome: "Brasa", Nota: "4,6" },
      { Nome: "Chapa", Nota: "" },
    ]);
  });
});

describe("leitura de .xlsx no servidor", () => {
  it("cabeçalho, zero à esquerda em código, telefone, nota decimal, célula vazia, fórmula e acentos", async () => {
    const bytes = await makeXlsx([
      ["Nome", "Endereço", "Código IBGE", "Telefone", "Nota", "ID externo", "Observações", "Resumo"],
      ["Hamburgueria Açaí Ijuí", "Rua Ó, 1", "4310207", "(55) 99999-0000", 4.6, "00123", null, { formula: '"Ijui"&""', result: "Ijuí" }],
      ["Lanchonete Ponto", "Av. B, 2", 4310207, "+55 11 98888-1001", 3.5, "00456", "obs", { formula: "1+2", result: 3 }],
    ]);
    const p = await parseImportFile("leads.xlsx", bytes);
    expect(p.headers).toEqual(["Nome", "Endereço", "Código IBGE", "Telefone", "Nota", "ID externo", "Observações", "Resumo"]);
    expect(p.rows[0]).toEqual({
      Nome: "Hamburgueria Açaí Ijuí",
      Endereço: "Rua Ó, 1",
      "Código IBGE": "4310207",
      Telefone: "(55) 99999-0000",
      Nota: "4,6",
      "ID externo": "00123",
      Observações: "",
      Resumo: "Ijuí",
    });
    expect(p.rows[1]["Código IBGE"]).toBe("4310207");
    expect(p.rows[1].Telefone).toBe("+55 11 98888-1001");
    expect(p.rows[1].Nota).toBe("3,5");
    expect(p.rows[1].Resumo).toBe("3");
    expect(p.rows[1]["ID externo"]).toBe("00456");
  });

  it("usa a primeira planilha e ignora as demais", async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("Principal").addRow(["Nome"]);
    wb.addWorksheet("Outra").addRow(["Outra coisa"]);
    const p = await parseImportFile("x.xlsx", new Uint8Array(await wb.xlsx.writeBuffer()));
    expect(p.headers).toEqual(["Nome"]);
  });

  it("rejeita o que não é XLSX válido e o que não é CSV, com mensagem em português", async () => {
    await expectError(parseImportFile("modelo.xlsx", enc("Nome;Cidade\nBrasa;Ijuí\n")), "não é uma planilha .xlsx válida");
    // ZIP truncado: recusado já na inspeção do diretório central, antes de descompactar.
    await expectError(parseImportFile("modelo.xlsx", new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 1, 2, 3])), "não é uma planilha .xlsx válida");
    await expectError(parseImportFile("antigo.xls", enc("x")), "Formato não suportado");
    await expectError(parseImportFile("vazio.csv", new Uint8Array()), "está vazio");
    await expectError(parseImportFile("binario.csv", new Uint8Array([0x50, 0x00, 0x4b])), "não é um CSV de texto válido");
  });

  it("CSV com Windows-1252 continua sendo lido (exportações do Excel)", async () => {
    const latin = new Uint8Array([0x4e, 0x6f, 0x6d, 0x65, 0x3b, 0x43, 0x69, 0x64, 0x61, 0x64, 0x65, 0x0a, 0x42, 0x72, 0x61, 0x73, 0x61, 0x3b, 0x49, 0x6a, 0x75, 0xed, 0x0a]);
    const p = await parseImportFile("latin.csv", latin);
    expect(p.headers).toEqual(["Nome", "Cidade"]);
    expect(p.rows[0].Cidade).toBe("Ijuí");
  });
});

describe("proteções do .xlsx", () => {
  it("recusa ZIP que declara conteúdo descompactado grande demais (zip bomb)", async () => {
    const { inspectZip, MAX_XLSX_UNCOMPRESSED_BYTES } = await import("@/lib/server/import-file");
    const bytes = await makeXlsx([["Nome"], ["Brasa"]]);
    expect(inspectZip(bytes).uncompressed).toBeLessThan(MAX_XLSX_UNCOMPRESSED_BYTES);
    // Infla o tamanho declarado da primeira entrada do diretório central.
    const forged = new Uint8Array(bytes);
    const view = new DataView(forged.buffer);
    let cd = -1;
    for (let i = 0; i < forged.length - 4; i++) if (view.getUint32(i, true) === 0x02014b50) { cd = i; break; }
    view.setUint32(cd + 24, MAX_XLSX_UNCOMPRESSED_BYTES + 1, true);
    await expectError(parseImportFile("bomba.xlsx", forged), "grande demais depois de descompactada");
  });

  it("recusa planilha com linhas demais sem percorrer tudo", async () => {
    const { MAX_XLSX_ROWS } = await import("@/lib/server/import-file");
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Leads");
    ws.addRow(["Nome"]);
    for (let i = 0; i < MAX_XLSX_ROWS; i++) ws.addRow([`Lead ${i}`]);
    await expectError(parseImportFile("grande.xlsx", new Uint8Array(await wb.xlsx.writeBuffer())), "Máximo de 20000 linhas");
  });

  it("formatação aplicada até linhas distantes não gera milhares de linhas vazias", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Leads");
    ws.addRow(["Nome", "Telefone"]);
    ws.addRow(["Brasa", "(11) 98888-1001"]);
    ws.getCell("B100000").numFmt = "@"; // só formatação, sem valor
    const p = await parseImportFile("formatada.xlsx", new Uint8Array(await wb.xlsx.writeBuffer()));
    expect(p.rows).toEqual([{ Nome: "Brasa", Telefone: "(11) 98888-1001" }]);
  });
});
