import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import type { Ctx } from "@/lib/server/context";
import { addNote, createLead, deleteLead, getLeadDetail, listAllLeads, listLeads, moveStage, parseFilters, setDoNotContact, updateLead } from "@/lib/server/leads";
import { createDiscoveryJob, getJob, controlJob, listJobs } from "@/lib/server/jobs";
import { createImport, getImport } from "@/lib/server/imports";
import { generateMessage } from "@/lib/server/messages";
import { fallbackResolver } from "@/lib/providers/ibge";
import { setup } from "../helpers";

const rt = {
  providerConfig: { placesKey: "", placesUses: [], placesRetention: { locationDays: 30, contentDays: 0 }, simulatedProvider: true, overtureEnabled: false },
  resolver: fallbackResolver,
  aiCostPerCallUsd: 0.004,
};

describe("isolamento entre contas", () => {
  let db: Database;
  let a: Ctx;
  let b: Ctx;
  let leadB: string;
  let jobB: string;
  let importB: string;

  beforeAll(async () => {
    ({ db, a, b } = await setup());
    leadB = await createLead(b, { name: "Segredo da Conta B", city: "Rio", uf: "RJ", phone: "(21) 98888-0000", rating: 4.9, rating_count: 500, site_status: "ausencia_verificada" });
    await addNote(b, leadB, "nota privada de B");
    await generateMessage(b, leadB, "whatsapp", "amigavel");
    jobB = await createDiscoveryJob(b, { provider: "simulado", scope: "cidade", uf: "SP", cityIbge: "3550308", cityName: "São Paulo", term: "hamburgueria" }, { capUsd: 1, confirmed: false }, rt);
    importB = await createImport(b, "b.csv", "Nome;Cidade\nLanchonete B;Niterói\n", { name: "Nome", city: "Cidade" });
    await createLead(a, { name: "Lead da Conta A" });
  });

  it("pela aplicação: A não lê, altera nem lista dados de B", async () => {
    await expect(getLeadDetail(a, leadB)).rejects.toThrow("não encontrado");
    await expect(updateLead(a, leadB, { name: "hack" })).rejects.toThrow("não encontrado");
    await expect(moveStage(a, leadB, "fechado")).rejects.toThrow("não encontrado");
    await expect(addNote(a, leadB, "x")).rejects.toThrow("não encontrado");
    await expect(setDoNotContact(a, leadB, true)).rejects.toThrow("não encontrado");
    await expect(deleteLead(a, leadB)).rejects.toThrow("não encontrado");
    await expect(generateMessage(a, leadB, "whatsapp", "amigavel")).rejects.toThrow("não encontrado");
    await expect(getJob(a, jobB)).rejects.toThrow("não encontrado");
    await expect(controlJob(a, jobB, "cancelar")).rejects.toThrow("não encontrado");
    await expect(getImport(a, importB)).rejects.toThrow("não encontrada");
    expect((await listJobs(a)).length).toBe(0);
    const list = await listLeads(a, parseFilters({}));
    expect(list.rows.map((r) => r.name)).toEqual(["Lead da Conta A"]);
    const exp = await listAllLeads(a, parseFilters({}));
    expect(exp.some((r) => r.name.includes("Conta B"))).toBe(false);
  });

  it("um contexto forjado (accountId de B com usuário A) não passa pelo RLS", async () => {
    const forged: Ctx = { db, userId: a.userId, accountId: b.accountId };
    await expect(getLeadDetail(forged, leadB)).rejects.toThrow("não encontrado");
    const list = await listLeads(forged, parseFilters({}));
    expect(list.total).toBe(0);
    await expect(createLead(forged, { name: "intrusão" })).rejects.toThrow(/row-level security|violates/);
  });

  it("pelo banco: RLS bloqueia leitura e escrita em todas as tabelas da outra conta", async () => {
    const tables = ["leads", "interactions", "message_versions", "jobs", "job_units", "imports", "import_rows", "account_settings", "lead_evidence", "provider_calls", "usage_counters", "dnc_registry"];
    await db.asUser(a.userId, async (q) => {
      for (const t of tables) {
        const r = await q.query<{ n: number }>(`select count(*)::int as n from ${t} where account_id = $1`, [b.accountId]);
        expect(Number(r[0].n), t).toBe(0);
      }
      const upd = await q.query("update leads set name = 'x' where id = $1 returning id", [leadB]);
      expect(upd.length).toBe(0);
      const del = await q.query("delete from interactions where account_id = $1 returning id", [b.accountId]);
      expect(del.length).toBe(0);
      const acc = await q.query("select * from accounts where id = $1", [b.accountId]);
      expect(acc.length).toBe(0);
    });
    await expect(
      db.asUser(a.userId, (q) => q.query("insert into interactions(account_id, lead_id, kind) values ($1, $2, 'nota')", [b.accountId, leadB])),
    ).rejects.toThrow(/row-level security/);
    // Sanidade: B enxerga os próprios dados.
    const own = await db.asUser(b.userId, (q) => q.query<{ n: number }>("select count(*)::int as n from interactions where account_id = $1", [b.accountId]));
    expect(Number(own[0].n)).toBeGreaterThan(0);
  });

  it("anônimo não tem acesso", async () => {
    await expect(
      db.system(async (q) => {
        await q.query("set local role anon");
        return q.query("select * from leads");
      }),
    ).rejects.toThrow(/permission denied/);
  });

  it("exclusão remove histórico, versões e evidências em cascata", async () => {
    const id = await createLead(b, { name: "Para excluir", rating: 4.5, rating_count: 200, site_status: "ausencia_verificada" });
    await addNote(b, id, "x");
    await generateMessage(b, id, "whatsapp", "direto");
    await deleteLead(b, id);
    const left = await db.system((q) => q.query<{ n: number }>("select (select count(*) from interactions where lead_id = $1) + (select count(*) from message_versions where lead_id = $1) as n", [id]));
    expect(Number(left[0].n)).toBe(0);
  });
});
