import "server-only";
import path from "node:path";
import { getEnv } from "@/lib/env";
import { cutoffDate, type CnpjRecord } from "@/lib/cnpj/parse";
import { searchIndex } from "@/lib/cnpj/index-file";
import { sourcesFromEnv } from "@/lib/cnpj/receita";
import { diskUsage, indexPath, maybeAutoUpdate, readMeta, readStatus, syncCnpj, type StoreConfig } from "@/lib/cnpj/store";
import type { CnpjDeps, CnpjSearchPayload } from "@/lib/queue/worker";

export function cnpjConfig(): StoreConfig {
  const env = getEnv();
  return {
    dir: path.resolve(env.cnpj.dir),
    windowDays: env.cnpj.windowDays,
    sources: sourcesFromEnv({ url: env.cnpj.webdavUrl, token: env.cnpj.shareToken }),
  };
}

export function cnpjEnabled() {
  return getEnv().cnpj.enabled;
}

export function cnpjReady() {
  return cnpjEnabled() && !!readMeta(cnpjConfig().dir);
}

const cache = new Map<string, Promise<{ month: string; total: number; records: CnpjRecord[] }>>();

/** Busca no índice local com cache curto (a mesma busca da prévia é reaproveitada pelo job). */
export function cnpjSearch(p: CnpjSearchPayload) {
  const cfg = cnpjConfig();
  const meta = readMeta(cfg.dir);
  if (!meta) return Promise.reject(new Error("Base do CNPJ ainda não foi baixada."));
  const filter = {
    cnaes: p.cnaes ?? [], includeSecondary: !!p.secundaria, since: cutoffDate(p.dias ?? 90),
    uf: p.uf ?? undefined, cityIbge: p.cityIbge ?? undefined, cityName: p.cityName ?? undefined,
  };
  const key = JSON.stringify([meta.indexFile, filter, p.limite ?? 2000]);
  let hit = cache.get(key);
  if (!hit) {
    hit = searchIndex(indexPath(cfg.dir, meta), filter, p.limite ?? 2000).then((r) => ({ month: meta.month, ...r }));
    hit.catch(() => cache.delete(key));
    cache.set(key, hit);
    if (cache.size > 8) cache.delete(cache.keys().next().value!);
    setTimeout(() => cache.delete(key), 30 * 60_000).unref?.();
  }
  return hit;
}

export function cnpjDeps(): CnpjDeps | undefined {
  if (!cnpjEnabled()) return undefined;
  return { search: async (p) => { const r = await cnpjSearch(p); return { month: r.month, records: r.records }; } };
}

export async function cnpjPreview(p: CnpjSearchPayload) {
  if (!cnpjReady()) return null;
  const r = await cnpjSearch(p);
  return { total: r.total, month: r.month };
}

export interface CnpjOverview {
  enabled: boolean;
  meta: ReturnType<typeof readMeta>;
  status: ReturnType<typeof readStatus>;
  diskBytes: number;
  windowDays: number;
  autoUpdate: boolean;
}

export function cnpjOverview(): CnpjOverview {
  const env = getEnv();
  const cfg = cnpjConfig();
  return {
    enabled: env.cnpj.enabled,
    meta: readMeta(cfg.dir),
    status: readStatus(cfg.dir),
    diskBytes: env.cnpj.enabled ? diskUsage(cfg.dir) : 0,
    windowDays: cfg.windowDays,
    autoUpdate: env.cnpj.autoUpdate,
  };
}

/** Inicia (ou continua) a atualização em segundo plano. */
export function startCnpjSync(force = false) {
  if (!cnpjEnabled()) throw new Error("Base do CNPJ desligada (CNPJ_ENABLED).");
  syncCnpj(cnpjConfig(), { force }).catch((e) => console.error(`[cnpj] atualização falhou: ${(e as Error).message.slice(0, 200)}`));
}

/** Chamado ao abrir a tela: atualiza sozinho quando a Receita publicar um mês novo. */
export async function cnpjAutoUpdate() {
  if (!cnpjEnabled() || !getEnv().cnpj.autoUpdate) return "desligado" as const;
  return maybeAutoUpdate(cnpjConfig());
}
