import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import type { Ctx } from "@/lib/server/context";
import { createLead, deleteLeadsByFilter, listAllLeads, listLeads, moveStage, parseFilters, setDoNotContact } from "@/lib/server/leads";
import { setup } from "../helpers";

/** Leads fictícios com scores diferentes (site ausente verificado + nota + avaliações sobem o score). */
async function seed(ctx: Ctx) {
  const ids: Record<string, string> = {};
  const mk = async (name: string, extra: Record<string, unknown>) => (ids[name] = await createLead(ctx, { name, city: "Ijuí", city_ibge: "4310207", uf: "RS", ...extra }));
  await mk("Alfa Burger", { phone: "(55) 99999-0001", site_status: "ausencia_verificada", rating: 4.8, rating_count: 400 });
  await mk("Beta Lanches", { phone: "(55) 99999-0002", site_status: "ausencia_verificada", rating: 4.6, rating_count: 200 });
  await mk("Gama Grill", { phone: "(55) 99999-0003", site_status: "ausencia_verificada", rating: 4.6, rating_count: 200 });
  await mk("Delta Sem Contato", { site_status: "ausencia_verificada", rating: 4.9, rating_count: 500 });
  await mk("Epsilon Bloqueado", { phone: "(55) 99999-0005", site_status: "ausencia_verificada", rating: 4.9, rating_count: 500 });
  await mk("Zeta Perdido", { phone: "(55) 99999-0006", site_status: "ausencia_verificada", rating: 4.9, rating_count: 500 });
  await mk("Eta Zero", { phone: "(55) 99999-0007", site_status: "site_proprio", site_url: "https://eta.test" });
  await setDoNotContact(ctx, ids["Epsilon Bloqueado"], true, "Pediu para não receber contato");
  await moveStage(ctx, ids["Zeta Perdido"], "perdido");
  await moveStage(ctx, ids["Gama Grill"], "respondeu");
  return ids;
}

describe("lista de leads: mais chances, limite por página e exclusão em lote", () => {
  let db: Database;
  let a: Ctx;
  let b: Ctx;
  beforeEach(async () => {
    ({ db, a, b } = await setup());
  });

  it("“Mais chances de fechar” mostra só contatáveis em aberto, por score e avanço no funil", async () => {
    await seed(a);
    const { rows, total } = await listLeads(a, parseFilters({ chances: "1" }));
    const names = rows.map((r) => r.name);
    expect(names).not.toContain("Delta Sem Contato"); // sem telefone, Instagram nem e-mail
    expect(names).not.toContain("Epsilon Bloqueado"); // Não contatar
    expect(names).not.toContain("Zeta Perdido"); // perdido
    expect(rows.every((r) => r.score > 0)).toBe(true);
    expect(total).toBe(rows.length);
    // Ordem por score decrescente…
    const scores = rows.map((r) => r.score);
    expect([...scores].sort((x, y) => y - x)).toEqual(scores);
    // …e, no empate, quem já respondeu vem antes. “Eta Zero” (já tem site, score 0) fica de fora.
    const s = Object.fromEntries(rows.map((r) => [r.name, r.score]));
    expect(s["Gama Grill"]).toBe(s["Beta Lanches"]);
    expect(names.indexOf("Gama Grill")).toBeLessThan(names.indexOf("Beta Lanches"));
    expect(names).not.toContain("Eta Zero");
    // A exportação segue a mesma ordem.
    expect((await listAllLeads(a, parseFilters({ chances: "1" }))).map((r) => r.name)).toEqual(names);
  });

  it("limita a quantidade por página (até 500)", async () => {
    await seed(a);
    expect((await listLeads(a, parseFilters({ pageSize: "5" }))).rows).toHaveLength(5);
    expect(parseFilters({ pageSize: "500" }).pageSize).toBe(500);
    expect(parseFilters({ pageSize: "5000" }).pageSize).toBe(25); // inválido volta ao padrão
  });

  it("exclui só a página visível ou todo o filtro, sem tocar em outra conta", async () => {
    await seed(a);
    await createLead(b, { name: "Alfa Burger da conta B", city: "Ijuí", uf: "RS" });
    const page = parseFilters({ pageSize: "5", sort: "name", dir: "asc" });
    const first = (await listLeads(a, page)).rows.map((r) => r.id);
    await expect(deleteLeadsByFilter(a, page, "pagina", 4)).rejects.toThrow(/A lista mudou/);
    expect((await deleteLeadsByFilter(a, page, "pagina", 5)).deleted).toBe(5);
    const left = (await listLeads(a, parseFilters({}))).rows.map((r) => r.id);
    expect(left).toHaveLength(2);
    expect(left.some((id) => first.includes(id))).toBe(false);

    expect((await deleteLeadsByFilter(a, parseFilters({}), "filtro", 2)).deleted).toBe(2);
    expect((await listLeads(a, parseFilters({}))).total).toBe(0);
    expect((await listLeads(b, parseFilters({}))).total).toBe(1);
  });

  it("depois de excluir, quem era “Não contatar” continua bloqueado ao voltar", async () => {
    const ids = await seed(a);
    const f = parseFilters({ q: "Epsilon" });
    expect((await deleteLeadsByFilter(a, f, "filtro", 1)).deleted).toBe(1);
    const again = await createLead(a, { name: "Epsilon Bloqueado", city: "Ijuí", city_ibge: "4310207", uf: "RS", phone: "(55) 99999-0005" });
    expect(again).not.toBe(ids["Epsilon Bloqueado"]);
    const row = await db.system((q) => q.query<{ do_not_contact: boolean }>("select do_not_contact from leads where id = $1", [again]));
    expect(row[0].do_not_contact).toBe(true);
  });

  it("recusa exclusão sem itens ou acima do limite", async () => {
    await expect(deleteLeadsByFilter(a, parseFilters({}), "filtro", 0)).rejects.toThrow(/Nada para excluir/);
    await expect(deleteLeadsByFilter(a, parseFilters({}), "filtro", 20001)).rejects.toThrow(/20.000/);
  });
});
