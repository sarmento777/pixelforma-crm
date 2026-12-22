import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import type { Ctx } from "@/lib/server/context";
import { createDiscoveryJob, estimateDiscoveryJob, getJob } from "@/lib/server/jobs";
import { getLeadDetail, setDoNotContact } from "@/lib/server/leads";
import { generateForLeadCore } from "@/lib/server/messages";
import { simulatedGenerator } from "@/lib/ai/generate";
import { buildIndex, searchIndex } from "@/lib/cnpj/index-file";
import { cutoffDate } from "@/lib/cnpj/parse";
import { fallbackResolver } from "@/lib/providers/ibge";
import { simulatedProvider } from "@/lib/providers/places";
import { runWorker, type CnpjSearchPayload, type WorkerDeps } from "@/lib/queue/worker";
import { setup } from "../helpers";
import { CNPJ_FIXTURES, IBGE_TEST } from "../cnpj-fixture";

let indexFile = "";
beforeAll(async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "cnpj-db-"));
  indexFile = path.join(dir, "indice.ndjson.gz");
  const z = (n: string) => path.join(CNPJ_FIXTURES, n);
  await buildIndex({ estabelecimentos: [z("Estabelecimentos0.zip")], empresas: [z("Empresas0.zip")], municipios: z("Municipios.zip"), ibge: IBGE_TEST, since: "20260101", dest: indexFile });
});

const search = async (p: CnpjSearchPayload) => {
  const r = await searchIndex(indexFile, {
    cnaes: p.cnaes ?? [], includeSecondary: !!p.secundaria, since: cutoffDate(p.dias ?? 90, new Date("2026-12-21T12:00:00Z")),
    uf: p.uf ?? undefined, cityIbge: p.cityIbge ?? undefined, cityName: p.cityName ?? undefined,
  }, p.limite ?? 2000);
  return { month: "2026-12", ...r };
};

const rt = {
  providerConfig: { placesKey: "", placesUses: [], placesRetention: { locationDays: 30, contentDays: 0 }, simulatedProvider: false, overtureEnabled: false, cnpj: { enabled: true, ready: true } },
  resolver: fallbackResolver,
  aiCostPerCallUsd: 0.004,
  cnpjPreview: async (p: CnpjSearchPayload) => { const r = await search(p); return { total: r.total, month: r.month }; },
};
const ijui = { provider: "cnpj", scope: "cidade", uf: "RS", cityIbge: "4310207", cityName: "Ijuí", term: "Lanchonetes e hamburguerias", cnaes: ["5611203"], dias: 90, limite: 100 };

function deps(db: Database, sliceMs?: number): WorkerDeps {
  return {
    db, provider: () => simulatedProvider(), resolver: fallbackResolver, aiCostPerCallUsd: 0.004, placesUses: [], placesRetention: { locationDays: 30, contentDays: 0 },
    cnpj: { search, sliceMs },
  };
}

type Row = { id: string; name: string; provider: string; cnpj: string; email: string | null; opened_at: unknown; cnae: string; city: string; city_ibge: string; neighborhood: string; phone_e164: string; site_status: string; field_sources: Record<string, { source: string }> };
const leads = (db: Database, accountId: string) => db.system((q) => q.query<Row>("select * from leads where account_id = $1 order by name", [accountId]));

describe("descoberta de novas empresas pelo CNPJ", () => {
  let db: Database;
  let a: Ctx;
  let b: Ctx;
  beforeEach(async () => {
    ({ db, a, b } = await setup());
  });

  it("mostra a prévia e importa as empresas novas da cidade, sem custo", async () => {
    const est = await estimateDiscoveryJob(a, ijui, rt);
    expect(est.preview).toEqual({ total: 3, month: "2026-12" });
    expect(est.free).toBe(true);
    const id = await createDiscoveryJob(a, ijui, { capUsd: 0, confirmed: false }, rt);
    await runWorker(deps(db), { deadlineMs: 20000 });
    const j = await getJob(a, id);
    expect(j.job.status).toBe("concluido");
    expect(Number(j.job.results_unique)).toBe(3);
    const rows = await leads(db, a.accountId);
    expect(rows.map((r) => r.name)).toEqual(["Açaí da Praça", "Brasa Nova Burger", "Fulano de Tal"]);
    const brasa = rows[1];
    expect(brasa).toMatchObject({ provider: "cnpj", cnpj: "11111111000100", email: "contato@brasanova.test", cnae: "5611203", city: "Ijuí", city_ibge: "4310207", neighborhood: "Centro", phone_e164: "+5555999990001", site_status: "desconhecido" });
    expect(brasa.field_sources.cnpj.source).toBe("receita");
    expect(brasa.field_sources.website).toBeUndefined();
    expect(await leads(db, b.accountId)).toEqual([]);
  });

  it("a data de abertura vira fato para a IA (não fica mais em 'Dados insuficientes')", async () => {
    await createDiscoveryJob(a, ijui, { capUsd: 0, confirmed: false }, rt);
    await runWorker(deps(db), { deadlineMs: 20000 });
    const brasa = (await leads(db, a.accountId))[1];
    const detail = await getLeadDetail(a, brasa.id);
    expect(detail.lead.opened_at).toBe("2026-11-20");
    const out = await db.system((q) => generateForLeadCore(q, a.accountId, brasa.id, "whatsapp", "amigavel", { userId: null, generator: simulatedGenerator() }));
    const v = out.version as { status: string; body: string; evidence_ids: string[] };
    expect(v.status).not.toBe("dados_insuficientes");
    expect(v.evidence_ids).toContain("fato:abertura");
    expect(v.body).toMatch(/abriram recentemente/);
  });

  it("Brasil inteiro com atividade secundária, limite e retomada por fatias", async () => {
    const p = { ...ijui, scope: "brasil", uf: undefined, cityIbge: undefined, cityName: undefined, secundaria: true, limite: 3 };
    await expect(createDiscoveryJob(a, p, { capUsd: 0, confirmed: false }, rt)).rejects.toThrow(/Confirme/);
    const id = await createDiscoveryJob(a, p, { capUsd: 0, confirmed: true }, rt);
    await runWorker(deps(db, 0), { maxUnits: 1 });
    const est = await estimateDiscoveryJob(a, p, rt);
    expect(est.preview?.total).toBe(4);
    await runWorker(deps(db, 0), { maxUnits: 10 });
    expect((await getJob(a, id)).job.status).toBe("concluido");
    const rows = await leads(db, a.accountId);
    expect(rows).toHaveLength(3); // limite
    expect(rows.map((r) => r.name)).not.toContain("Cantina Teste");
  });

  it("reimportar não duplica e mantém o Não contatar", async () => {
    await createDiscoveryJob(a, ijui, { capUsd: 0, confirmed: false }, rt);
    await runWorker(deps(db), { deadlineMs: 20000 });
    const first = await leads(db, a.accountId);
    await setDoNotContact(a, first[0].id, true, "Pediu para não receber contato");
    await createDiscoveryJob(a, ijui, { capUsd: 0, confirmed: false }, rt);
    await runWorker(deps(db), { deadlineMs: 20000 });
    const again = await leads(db, a.accountId);
    expect(again).toHaveLength(3);
    const dnc = await db.system((q) => q.query<{ do_not_contact: boolean }>("select do_not_contact from leads where id = $1", [first[0].id]));
    expect(dnc[0].do_not_contact).toBe(true);
  });

  it("exige ao menos um CNAE", async () => {
    await expect(createDiscoveryJob(a, { ...ijui, cnaes: [] }, { capUsd: 0, confirmed: false }, rt)).rejects.toThrow(/CNAE/);
  });
});
