import "server-only";
import { existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getEnv } from "@/lib/env";
import { cutoffDate, type CnpjRecord } from "@/lib/cnpj/parse";
import { searchIndex } from "@/lib/cnpj/index-file";
import { sourcesFromEnv } from "@/lib/cnpj/receita";
import { diskUsage, indexPath, isBusy, maybeAutoUpdate, readMeta, readStatus, syncCnpj, type StoreConfig } from "@/lib/cnpj/store";
import type { CnpjDeps, CnpjSearchPayload } from "@/lib/queue/worker";

const DEFAULT_DIR = ".data/cnpj";
/** Arquivo local (fora do Git) para escolher a pasta da base, ex.: {"pasta": "D:\\PixelForma\\cnpj"}. */
const LOCAL_CONFIG = ".data/cnpj-config.json";

/** Pasta da base: CNPJ_DATA_DIR > .data/cnpj-config.json > .data/cnpj. */
export function cnpjDir(): string {
  const env = getEnv();
  if (env.cnpj.dir) return path.resolve(env.cnpj.dir);
  try {
    const cfg = JSON.parse(readFileSync(path.resolve(LOCAL_CONFIG), "utf8")) as { pasta?: string };
    if (cfg.pasta && cfg.pasta.trim()) return path.resolve(cfg.pasta.trim());
  } catch {
    // sem arquivo de configuração
  }
  return path.resolve(DEFAULT_DIR);
}

/** Garante que a pasta existe e aceita gravação; erro em português com a causa provável. */
export function checkWritable(dir: string) {
  try {
    mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.teste-${process.pid}`);
    writeFileSync(probe, "ok");
    unlinkSync(probe);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EPERM" || code === "EACCES") {
      throw new Error(`O Windows não deixou o CRM criar ou gravar em ${dir} (sem permissão). Escolha uma pasta dentro de outra que você já usa nesse disco, ou outro disco.`);
    }
    if (code === "ENOENT") throw new Error(`O disco ou caminho de ${dir} não existe.`);
    throw new Error(`Não foi possível usar ${dir}: ${(e as Error).message}`);
  }
}

/** Troca a pasta da base (grava .data/cnpj-config.json). Só aceita caminho absoluto e gravável. */
export function setCnpjDir(pasta: string) {
  const p = pasta.trim();
  if (!p || !path.isAbsolute(p)) throw new Error("Informe um caminho completo, ex.: D:\\PixelForma\\cnpj");
  if (getEnv().cnpj.dir) throw new Error("A pasta está fixada por CNPJ_DATA_DIR no .env.local.");
  if (isBusy(cnpjDir())) throw new Error("Espere a atualização em andamento terminar para trocar de pasta.");
  const dir = path.resolve(p);
  checkWritable(dir);
  mkdirSync(path.dirname(path.resolve(LOCAL_CONFIG)), { recursive: true });
  writeFileSync(path.resolve(LOCAL_CONFIG), JSON.stringify({ pasta: dir }, null, 2));
}

export function cnpjConfig(): StoreConfig {
  const env = getEnv();
  return {
    dir: cnpjDir(),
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
  dir: string;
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
    dir: cfg.dir,
    windowDays: cfg.windowDays,
    autoUpdate: env.cnpj.autoUpdate,
  };
}

/** Inicia (ou continua) a atualização em segundo plano. */
export function startCnpjSync(force = false) {
  if (!cnpjEnabled()) throw new Error("Base do CNPJ desligada (CNPJ_ENABLED).");
  checkWritable(cnpjDir());
  // Se a base mudou de pasta, libera o espaço da pasta padrão antiga (só arquivos do próprio CRM).
  const def = path.resolve(DEFAULT_DIR);
  if (cnpjDir() !== def && existsSync(def)) rmSync(def, { recursive: true, force: true });
  syncCnpj(cnpjConfig(), { force }).catch((e) => console.error(`[cnpj] atualização falhou: ${(e as Error).message.slice(0, 200)}`));
}

/** Chamado ao abrir a tela: atualiza sozinho quando a Receita publicar um mês novo. */
export async function cnpjAutoUpdate() {
  if (!cnpjEnabled() || !getEnv().cnpj.autoUpdate) return "desligado" as const;
  return maybeAutoUpdate(cnpjConfig());
}
