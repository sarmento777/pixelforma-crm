import "server-only";
import { getDb } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { fallbackResolver, ibgeResolver, type RegionResolver } from "@/lib/providers/ibge";
import { makeProvider, type ProviderConfig } from "@/lib/queue/providers";
import { municipioArea, stacSource, type AreaPolygon, type OvertureSource } from "@/lib/providers/overture";
import { runWorker, type OvertureDeps, type WorkerDeps } from "@/lib/queue/worker";
import type { JobRuntime } from "./jobs";
import { cnpjDeps, cnpjEnabled, cnpjPreview, cnpjReady } from "./cnpj";

export function providerConfig(): ProviderConfig {
  const env = getEnv();
  return { placesKey: env.placesKey, placesUses: env.placesUses, placesRetention: env.placesRetention, simulatedProvider: env.simulatedProvider, overtureEnabled: env.overture.enabled, cnpj: { enabled: cnpjEnabled(), ready: cnpjReady() } };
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
  return { providerConfig: providerConfig(), resolver, aiCostPerCallUsd: getEnv().aiCostPerCallUsd, cnpjPreview };
}

let overtureSource: { release: string | undefined; source: OvertureSource } | null = null;
const areas = new Map<string, Promise<AreaPolygon>>();

function overtureDeps(): OvertureDeps | undefined {
  const env = getEnv();
  if (!env.overture.enabled) return undefined;
  if (!overtureSource || overtureSource.release !== env.overture.release) {
    overtureSource = { release: env.overture.release, source: stacSource({ release: env.overture.release }) };
  }
  return {
    source: overtureSource.source,
    minConfidence: env.overture.minConfidence,
    area: (ibge) => {
      let p = areas.get(ibge);
      if (!p) {
        p = municipioArea(ibge).catch((e) => {
          areas.delete(ibge);
          throw e;
        });
        areas.set(ibge, p);
        if (areas.size > 200) areas.delete(areas.keys().next().value!);
      }
      return p;
    },
  };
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
    overture: overtureDeps(),
    cnpj: cnpjDeps(),
  };
}

export async function runWorkerNow(opts: { accountId?: string; deadlineMs?: number; maxUnits?: number } = {}) {
  return runWorker(await workerDeps(), { deadlineMs: opts.deadlineMs ?? 20_000, maxUnits: opts.maxUnits ?? 40, accountId: opts.accountId });
}
