import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import type { Ctx } from "@/lib/server/context";
import { controlJob, createDiscoveryJob, getJob } from "@/lib/server/jobs";
import { setDoNotContact, updateLead } from "@/lib/server/leads";
import { fallbackResolver } from "@/lib/providers/ibge";
import { areaFromGeoJson, memorySource, OvertureError } from "@/lib/providers/overture";
import { simulatedProvider } from "@/lib/providers/places";
import { runWorker, type WorkerDeps } from "@/lib/queue/worker";
import { AREA_GEOJSON, FIXTURE, URL_A } from "../overture-fixture";
import { setup } from "../helpers";

const rt = {
  providerConfig: { placesKey: "", placesUses: [], placesRetention: { locationDays: 30, contentDays: 0 }, simulatedProvider: false, overtureEnabled: true },
  resolver: fallbackResolver,
  aiCostPerCallUsd: 0.004,
};
const ijui = { provider: "overture", scope: "cidade", uf: "RS", cityIbge: "4310207", cityName: "Ijuí", term: "hamburgueria" };

function deps(db: Database, over: Partial<NonNullable<WorkerDeps["overture"]>> = {}): WorkerDeps {
  return {
    db, provider: () => simulatedProvider(), resolver: fallbackResolver, aiCostPerCallUsd: 0.004, placesUses: [], placesRetention: { locationDays: 30, contentDays: 0 }, random: () => 0.5,
    overture: { source: memorySource([{ url: URL_A, bytes: FIXTURE }]), area: async () => areaFromGeoJson(AREA_GEOJSON), minConfidence: 0.5, ...over },
  };
}

type LeadRow = { id: string; name: string; provider: string; external_id: string; phone_e164: string | null; instagram_url: string | null; site_status: string; city: string; city_ibge: string; uf: string; rating: number | null; score: number; field_sources: Record<string, { source: string; expiresAt: string | null }> };
async function leads(db: Database, accountId: string) {
  return db.system((q) => q.query<LeadRow>("select * from leads where account_id = $1 order by name", [accountId]));
}

describe("descoberta pelo Overture (dados abertos)", () => {
  let db: Database;
  let a: Ctx;
  let b: Ctx;
  beforeEach(async () => {
    ({ db, a, b } = await setup());
  });

  it("cria job gratuito, importa só hamburguerias da cidade e registra a origem", async () => {
    const id = await createDiscoveryJob(a, ijui, { capUsd: 0, confirmed: false }, rt);
    await runWorker(deps(db), { deadlineMs: 20000 });
    const j = await getJob(a, id);
    expect(j.job.status).toBe("concluido");
    expect(Number(j.job.budget_cap_usd)).toBe(0);
    expect(Number(j.job.spent_usd)).toBe(0);
    expect(j.calls).toEqual([]);
    const rows = await leads(db, a.accountId);
    expect(rows.map((r) => r.name)).toEqual(["Brasa Fictícia Burger", "Lanches X-Burguer Fictício", "Smash do Teste"]);
    expect(Number(j.job.results_unique)).toBe(3);
    const brasa = rows[0];
    expect(brasa).toMatchObject({ provider: "overture", external_id: "fixture-0010", phone_e164: "+5555999990010", city: "Ijuí", city_ibge: "4310207", uf: "RS", rating: null });
    expect(brasa.instagram_url).toContain("instagram.com/brasaficticia");
    expect(brasa.field_sources.phone).toMatchObject({ source: "overture", expiresAt: null });
    // Nota e avaliações não vêm do Overture: ficam sem registro (desconhecido, não "ausente").
    expect(brasa.field_sources.rating).toBeUndefined();
    expect(rows.find((r) => r.name.startsWith("Smash"))!.site_status).toBe("site_proprio");
    // Isolamento: a outra conta não vê nada.
    expect(await leads(db, b.accountId)).toEqual([]);
  });

  it("reexecutar não duplica e preserva correções manuais e o Não contatar", async () => {
    await createDiscoveryJob(a, ijui, { capUsd: 0, confirmed: false }, rt);
    await runWorker(deps(db), { deadlineMs: 20000 });
    const before = await leads(db, a.accountId);
    const brasa = before[0];
    await updateLead(a, brasa.id, { name: "Brasa (nome corrigido)" });
    await setDoNotContact(a, before[1].id, true, "Pediu para não receber contato");
    await createDiscoveryJob(a, ijui, { capUsd: 0, confirmed: false }, rt);
    await runWorker(deps(db), { deadlineMs: 20000 });
    const after = await leads(db, a.accountId);
    expect(after).toHaveLength(3);
    expect(after.find((r) => r.id === brasa.id)!.name).toBe("Brasa (nome corrigido)");
    const dnc = await db.system((q) => q.query<{ do_not_contact: boolean }>("select do_not_contact from leads where id = $1", [before[1].id]));
    expect(dnc[0].do_not_contact).toBe(true);
  });

  it("devolve a unidade à fila com checkpoint e retoma sem reler o que já fez", async () => {
    const id = await createDiscoveryJob(a, ijui, { capUsd: 0, confirmed: false }, rt);
    let reads = 0;
    const src = memorySource([{ url: URL_A, bytes: FIXTURE }]);
    const counting = { ...src, open: (f: { url: string; byteLength: number }) => { reads++; return src.open(f); } };
    // Fatia zero: planeja e processa um grupo; como não sobra grupo, conclui. Força o caso com plano artificial de 2 grupos.
    await db.system((q) => q.query("update job_units set checkpoint = $2::jsonb where job_id = $1", [id, JSON.stringify({
      plan: [
        { url: URL_A, byteLength: FIXTURE.byteLength, rowGroup: 0, rowStart: 0, rowEnd: 1 },
        { url: URL_A, byteLength: FIXTURE.byteLength, rowGroup: 1, rowStart: 1, rowEnd: 8 },
      ],
      next: 0, found: 0, inserted: 0, release: "teste",
    })]));
    await runWorker(deps(db, { source: counting, sliceMs: 0 }), { maxUnits: 1 });
    let unit = await db.system((q) => q.query<{ status: string; attempts: number; checkpoint: { next: number } }>("select status, attempts, checkpoint from job_units where job_id = $1", [id]));
    expect(unit[0]).toMatchObject({ status: "pendente", attempts: 0 });
    expect(unit[0].checkpoint.next).toBe(1);
    await runWorker(deps(db, { source: counting, sliceMs: 0 }), { maxUnits: 5 });
    unit = await db.system((q) => q.query("select status, attempts, checkpoint from job_units where job_id = $1", [id]));
    expect(unit[0].status).toBe("concluida");
    expect((await getJob(a, id)).job.status).toBe("concluido");
    expect((await leads(db, a.accountId)).length).toBe(3);
    expect(reads).toBeGreaterThan(0);
  });

  it("falha de rede vira retentativa; erro permanente falha a unidade", async () => {
    const id = await createDiscoveryJob(a, ijui, { capUsd: 0, confirmed: false }, rt);
    await runWorker(deps(db, { area: async () => { throw new OvertureError("Falha de rede ao acessar o Overture: timeout", true); } }), { maxUnits: 1 });
    let u = await db.system((q) => q.query<{ status: string; last_error: string }>("select status, last_error from job_units where job_id = $1", [id]));
    expect(u[0].status).toBe("pendente");
    expect(u[0].last_error).toMatch(/rede/);
    await db.system((q) => q.query("update job_units set next_run_at = now(), attempts = max_attempts where job_id = $1", [id]));
    await runWorker(deps(db, { area: async () => { throw new OvertureError("Contorno do município vazio", false); } }), { maxUnits: 1 });
    u = await db.system((q) => q.query("select status, last_error from job_units where job_id = $1", [id]));
    expect(u[0].status).toBe("falhou");
  });

  it("job pausado não continua lendo", async () => {
    const id = await createDiscoveryJob(a, ijui, { capUsd: 0, confirmed: false }, rt);
    await controlJob(a, id, "pausar");
    await runWorker(deps(db), { deadlineMs: 5000 });
    expect(await leads(db, a.accountId)).toEqual([]);
    await controlJob(a, id, "retomar");
    await runWorker(deps(db), { deadlineMs: 20000 });
    expect((await leads(db, a.accountId)).length).toBe(3);
  });

  it("busca estadual exige confirmação", async () => {
    await expect(createDiscoveryJob(a, { ...ijui, scope: "estado", cityIbge: undefined, cityName: undefined }, { capUsd: 0, confirmed: false }, rt)).rejects.toThrow(/Confirme/);
    const id = await createDiscoveryJob(a, { ...ijui, scope: "estado", cityIbge: undefined, cityName: undefined }, { capUsd: 0, confirmed: true }, rt);
    const j = await getJob(a, id);
    expect(j.progress.total).toBe(3); // municípios de RS no resolver offline
  });
});
