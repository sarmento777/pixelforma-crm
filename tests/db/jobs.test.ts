import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import type { Ctx } from "@/lib/server/context";
import { controlJob, createDiscoveryJob, createMessageJob, getJob } from "@/lib/server/jobs";
import { createLead } from "@/lib/server/leads";
import { fallbackResolver } from "@/lib/providers/ibge";
import { ProviderError, simulatedProvider, type DiscoveryProvider } from "@/lib/providers/places";
import { backoffMs, claimUnit, processUnit, reserveBudget, runWorker, type WorkerDeps } from "@/lib/queue/worker";
import { simulatedGenerator } from "@/lib/ai/generate";
import { setup } from "../helpers";

const rt = {
  providerConfig: { placesKey: "", placesUses: [], placesRetention: { locationDays: 30, contentDays: 0 }, simulatedProvider: true, overtureEnabled: false },
  resolver: fallbackResolver,
  aiCostPerCallUsd: 0.004,
};
const city = { provider: "simulado", scope: "cidade", uf: "SP", cityIbge: "3550308", cityName: "São Paulo", term: "hamburgueria" };

function deps(db: Database, provider: DiscoveryProvider = simulatedProvider()): WorkerDeps {
  return { db, provider: () => provider, resolver: fallbackResolver, generator: simulatedGenerator(), aiCostPerCallUsd: 0.004, placesUses: [], placesRetention: { locationDays: 30, contentDays: 0 }, random: () => 0.5 };
}

async function count(db: Database, accountId: string) {
  const r = await db.system((q) => q.query<{ n: number }>("select count(*)::int as n from leads where account_id = $1", [accountId]));
  return Number(r[0].n);
}

describe("fila durável e orçamento", () => {
  let db: Database;
  let a: Ctx;
  beforeEach(async () => {
    ({ db, a } = await setup());
  });

  it("processa job de cidade e registra resultados únicos", async () => {
    const id = await createDiscoveryJob(a, city, { capUsd: 1, confirmed: false }, rt);
    await runWorker(deps(db), { deadlineMs: 20000 });
    const j = await getJob(a, id);
    expect(j.job.status).toMatch(/concluido/);
    expect(Number(j.job.results_unique)).toBe(await count(db, a.accountId));
    expect(Number(j.job.spent_usd)).toBeGreaterThan(0);
    expect(Number(j.job.spent_usd)).toBeLessThanOrEqual(Number(j.job.reserved_usd));
  });

  it("retomar um job interrompido não duplica leads", async () => {
    const id = await createDiscoveryJob(a, { ...city, scope: "estado", cityIbge: undefined, cityName: undefined }, { capUsd: 5, confirmed: true }, rt);
    // Simula queda: unidade reivindicada, lease vencido, sem conclusão.
    const unit = await claimUnit(db, { perJobConcurrency: 2 });
    expect(unit).not.toBeNull();
    await processUnit(deps(db), unit!); // processa uma unidade inteira
    const after1 = await count(db, a.accountId);
    // Reprocessa a mesma unidade como se o worker tivesse caído antes de marcar "concluída".
    await db.system((q) => q.query("update job_units set status = 'em_andamento', locked_until = now() - interval '1 minute', checkpoint = '{}' where id = $1", [unit!.id]));
    await runWorker(deps(db), { deadlineMs: 30000 });
    const j = await getJob(a, id);
    expect(j.job.status).toMatch(/concluido/);
    const total = await count(db, a.accountId);
    const distinct = await db.system((q) => q.query<{ n: number }>("select count(distinct external_id)::int as n from leads where account_id = $1", [a.accountId]));
    expect(total).toBe(Number(distinct[0].n));
    expect(total).toBeGreaterThanOrEqual(after1);
  });

  it("consumidores concorrentes não reservam acima do teto", async () => {
    const id = await createDiscoveryJob(a, city, { capUsd: 0.1, confirmed: false }, rt);
    await db.system((q) => q.query("update jobs set status = 'em_andamento' where id = $1", [id]));
    const attempts = await Promise.all(Array.from({ length: 40 }, () => db.system((q) => reserveBudget(q, id, 0.035))));
    expect(attempts.filter(Boolean).length).toBe(2); // 2 × 0,035 = 0,07 ≤ 0,10 < 0,105
    const j = await getJob(a, id);
    expect(Number(j.job.reserved_usd)).toBeLessThanOrEqual(0.1);
    // A restrição do banco também barra escrita direta acima do teto.
    await expect(db.system((q) => q.query("update jobs set reserved_usd = 1 where id = $1", [id]))).rejects.toThrow(/jobs_reserved_within_cap/);
  });

  it("pausa antes de ultrapassar o teto e retoma após ampliar com confirmação", async () => {
    const id = await createDiscoveryJob(a, { ...city, scope: "estado", cityIbge: undefined, cityName: undefined }, { capUsd: 0.05, confirmed: true }, rt);
    await runWorker(deps(db), { deadlineMs: 20000 });
    let j = await getJob(a, id);
    expect(j.job.status).toBe("pausado");
    expect(Number(j.job.reserved_usd)).toBeLessThanOrEqual(0.05);
    await expect(controlJob(a, id, "ampliar", { capUsd: 5 })).rejects.toThrow("Confirme");
    await controlJob(a, id, "ampliar", { capUsd: 5, confirmed: true });
    await runWorker(deps(db), { deadlineMs: 30000 });
    j = await getJob(a, id);
    expect(j.job.status).toMatch(/concluido/);
  });

  it("exige confirmação para busca estadual", async () => {
    await expect(createDiscoveryJob(a, { ...city, scope: "estado" }, { capUsd: 1, confirmed: false }, rt)).rejects.toThrow("Confirme");
  });

  it("erro transitório: backoff com jitter, Retry-After e conclusão com falhas", async () => {
    expect(backoffMs(1, () => 0.5)).toBe(1000);
    expect(backoffMs(3, () => 0.5)).toBe(4000);
    expect(backoffMs(1, () => 0.1, 30000)).toBe(30000);
    let calls = 0;
    const flaky: DiscoveryProvider = { ...simulatedProvider(), textSearch: async () => { calls++; throw new ProviderError("HTTP 503", true, { status: 503, retryAfterMs: 0 }); } };
    const id = await createDiscoveryJob(a, city, { capUsd: 1, confirmed: false }, rt);
    for (let i = 0; i < 6; i++) {
      await db.system((q) => q.query("update job_units set next_run_at = now() where job_id = $1", [id]));
      await runWorker(deps(db, flaky), { deadlineMs: 5000 });
    }
    const j = await getJob(a, id);
    expect(calls).toBe(4); // max_attempts
    expect(j.job.status).toBe("concluido_com_falhas");
    expect(j.failures[0].last_error).toContain("503");
  });

  it("chamada sem resposta fica como incerta e entra no gasto", async () => {
    const lost: DiscoveryProvider = { ...simulatedProvider(), textSearch: async () => { throw new ProviderError("Falha de rede", true, { uncertain: true }); } };
    const id = await createDiscoveryJob(a, city, { capUsd: 1, confirmed: false }, rt);
    await runWorker(deps(db, lost), { deadlineMs: 5000, maxUnits: 1 });
    const j = await getJob(a, id);
    expect(j.calls.find((c) => c.status === "incerto")?.n).toBe(1);
    expect(Number(j.job.spent_usd)).toBeCloseTo(0.035);
  });

  it("cancelar preserva resultados já concluídos", async () => {
    const id = await createDiscoveryJob(a, { ...city, scope: "estado", cityIbge: undefined, cityName: undefined }, { capUsd: 5, confirmed: true }, rt);
    await runWorker(deps(db), { maxUnits: 1 });
    const before = await count(db, a.accountId);
    await controlJob(a, id, "cancelar");
    await runWorker(deps(db));
    const j = await getJob(a, id);
    expect(j.job.status).toBe("cancelado");
    expect(await count(db, a.accountId)).toBe(before);
    expect(before).toBeGreaterThan(0);
    expect(j.progress.by.cancelada).toBeGreaterThan(0);
  });

  it("lote de mensagens: só leads quentes elegíveis, sem Não contatar", async () => {
    const hot = await createLead(a, { name: "Quente Burger", city: "SP", rating: 4.8, rating_count: 300, site_status: "ausencia_verificada", whatsapp_status: "confirmado" });
    const dnc = await createLead(a, { name: "Bloqueado Burger", city: "SP", phone: "(11) 97777-1234", rating: 4.8, rating_count: 300, site_status: "ausencia_verificada", whatsapp_status: "confirmado" });
    await createLead(a, { name: "Frio Burger" });
    const { setDoNotContact } = await import("@/lib/server/leads");
    await setDoNotContact(a, dnc, true, "teste");
    const id = await createMessageJob(a, { channel: "whatsapp", tone: "amigavel" }, 1, rt);
    await runWorker(deps(db), { deadlineMs: 10000 });
    const j = await getJob(a, id);
    expect(j.job.status).toBe("concluido");
    expect(j.progress.total).toBe(1);
    const versions = await db.system((q) => q.query<{ lead_id: string }>("select lead_id from message_versions where account_id = $1", [a.accountId]));
    expect(versions.map((v) => v.lead_id)).toEqual([hot]);
  });
});
