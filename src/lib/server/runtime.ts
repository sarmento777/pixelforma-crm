import "server-only";
import { getDb } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { fallbackResolver, ibgeResolver, type RegionResolver } from "@/lib/providers/ibge";
import { makeProvider, type ProviderConfig } from "@/lib/queue/providers";
import { runWorker, type WorkerDeps } from "@/lib/queue/worker";
import type { JobRuntime } from "./jobs";

export function providerConfig(): ProviderConfig {
  const env = getEnv();
  return { placesKey: env.placesKey, placesUses: env.placesUses, placesRetention: env.placesRetention, simulatedProvider: env.simulatedProvider };
}

/** Resolver do IBGE com reserva offline; o provedor simulado usa zonas fictícias para subdividir. */
const resolver: RegionResolver = {
  municipios: ibgeResolver.municipios,
  subdivisions: async (id) => {
    const real = await ibgeResolver.subdivisions(id);
    return real.length ? real : getEnv().mode === "local" ? fallbackResolver.subdivisions(id) : [];
  },
};

export function jobRuntime(): JobRuntime {
  return { providerConfig: providerConfig(), resolver, aiCostPerCallUsd: getEnv().aiCostPerCallUsd };
}

export async function workerDeps(): Promise<WorkerDeps> {
  const env = getEnv();
  const cfg = providerConfig();
  return {
    db: await getDb(),
    provider: (id) => makeProvider(id, cfg),
    resolver,
    aiCostPerCallUsd: env.aiCostPerCallUsd,
    placesUses: env.placesUses,
    placesRetention: env.placesRetention,
  };
}

export async function runWorkerNow(opts: { accountId?: string; deadlineMs?: number; maxUnits?: number } = {}) {
  return runWorker(await workerDeps(), { deadlineMs: opts.deadlineMs ?? 20_000, maxUnits: opts.maxUnits ?? 40, accountId: opts.accountId });
}
