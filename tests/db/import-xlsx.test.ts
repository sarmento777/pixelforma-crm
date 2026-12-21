import { beforeAll, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import type { Ctx } from "@/lib/server/context";
import { commitImport, createImportFile, getImport, previewImportFile } from "@/lib/server/imports";
import { listLeads, parseFilters } from "@/lib/server/leads";
import { setup } from "../helpers";

async function planilha(): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Leads");
  ws.addRow(["Nome", "Cidade", "UF", "Código IBGE", "Telefone", "Nota", "Avaliações"]);
  ws.addRow(["Brasa XLSX", "São Paulo", "SP", 3550308, "(11) 98888-1001", 4.7, 312]);
  ws.addRow(["Chapa XLSX", "São Paulo", "SP", "3550308", "11 3333-4004", 3.5, 80]);
  ws.addRow(["", "Ijuí", "RS", "4310207", "(55) 99999-0000", 4.2, 10]); // sem nome: rejeitada
  ws.addRow([null, null, null, null, null, null, null]); // linha vazia: ignorada
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

describe("importação de .xlsx ponta a ponta (até commitImport)", () => {
  let a: Ctx;
  beforeAll(async () => {
    ({ a } = await setup());
  });

  it("prévia, mapeamento, revisão e commit preservam telefone, IBGE e nota", async () => {
    const bytes = await planilha();
    const pv = await previewImportFile("leads.xlsx", bytes);
    expect(pv.total).toBe(3);
    expect(pv.mapping).toMatchObject({ name: "Nome", city: "Cidade", uf: "UF", cityIbge: "Código IBGE", phone: "Telefone", rating: "Nota", ratingCount: "Avaliações" });

    const id = await createImportFile(a, "leads.xlsx", bytes, pv.mapping);
    const imp = await getImport(a, id);
    const st = (n: number) => imp.rows.find((r) => r.row_number === n)!.status;
    expect(st(2)).toBe("valida");
    expect(st(3)).toBe("valida");
    expect(st(4)).toBe("rejeitada");
    expect(imp.rows.some((r) => r.row_number === 5)).toBe(false);

    const res = await commitImport(a, id);
    expect(res).toMatchObject({ created: 2, rejected: 1 });

    const { rows } = await listLeads(a, parseFilters({ q: "XLSX", pageSize: "100" }));
    const brasa = rows.find((r) => r.name === "Brasa XLSX")!;
    expect(brasa.phone_e164).toBe("+5511988881001");
    expect(brasa.city_ibge).toBe("3550308");
    expect(brasa.rating).toBe(4.7);
    expect(brasa.rating_count).toBe(312);
    const chapa = rows.find((r) => r.name === "Chapa XLSX")!;
    expect(chapa.phone_e164).toBe("+551133334004");
    expect(chapa.rating).toBe(3.5);
  });
});
