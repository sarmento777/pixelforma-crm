/**
 * Base local do CNPJ: download mensal, índice e limpeza automática dos arquivos antigos.
 *
 * Pasta (padrão .data/cnpj):
 *   downloads/AAAA-MM/*.zip   arquivos brutos da Receita (apagados depois que o índice fica pronto)
 *   indice-AAAA-MM.ndjson.gz  índice usado nas buscas (só o do mês mais recente fica)
 *   meta.json                 mês, data e tamanho do índice atual
 *   status.json               andamento da atualização (para a tela)
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { normalizeCity, cutoffDate } from "./parse";
import { buildIndex, fileSize } from "./index-file";
import { downloadFile, latestListing, type Listing, type WebDavSource } from "./receita";

export interface CnpjMeta {
  month: string;
  builtAt: string;
  records: number;
  ibgeMatched: number;
  windowDays: number;
  since: string;
  indexFile: string;
  sizeBytes: number;
}

export type CnpjPhase = "parado" | "verificando" | "baixando" | "indexando" | "concluido" | "erro";

export interface CnpjStatus {
  phase: CnpjPhase;
  month?: string;
  message?: string;
  bytesDone?: number;
  bytesTotal?: number;
  filesDone?: number;
  filesTotal?: number;
  startedAt?: string;
  updatedAt: string;
  lastCheckAt?: string;
  latestMonth?: string;
  latestBytes?: number;
  error?: string;
  pid?: number;
}

export interface StoreConfig {
  dir: string;
  windowDays: number;
  sources: WebDavSource[];
  fetchImpl?: typeof fetch;
  /** Mapa IBGE (UF|NOME -> código); injetável em testes. */
  ibge?: () => Promise<Map<string, { id: string; nome: string }> | null>;
}

const metaPath = (dir: string) => path.join(dir, "meta.json");
const statusPath = (dir: string) => path.join(dir, "status.json");

function readJson<T>(p: string): T | null {
  try {
    return JSON.parse(readFileSync(p, "utf8")) as T;
  } catch {
    return null;
  }
}

export function readMeta(dir: string): CnpjMeta | null {
  const m = readJson<CnpjMeta>(metaPath(dir));
  return m && existsSync(path.join(dir, m.indexFile)) ? m : null;
}

export function indexPath(dir: string, meta: CnpjMeta) {
  return path.join(dir, meta.indexFile);
}

export function readStatus(dir: string): CnpjStatus {
  return readJson<CnpjStatus>(statusPath(dir)) ?? { phase: "parado", updatedAt: new Date(0).toISOString() };
}

function writeStatus(dir: string, patch: Partial<CnpjStatus>) {
  mkdirSync(dir, { recursive: true });
  const cur = readStatus(dir);
  writeFileSync(statusPath(dir), JSON.stringify({ ...cur, ...patch, updatedAt: new Date().toISOString(), pid: process.pid }, null, 2));
}

/** Uma atualização em andamento (outro processo ou este) com sinal de vida recente. */
export function isBusy(dir: string): boolean {
  const s = readStatus(dir);
  return (s.phase === "verificando" || s.phase === "baixando" || s.phase === "indexando") && Date.now() - Date.parse(s.updatedAt) < 3 * 60_000;
}

/** Espaço ocupado pela base (índice + downloads em andamento). */
export function diskUsage(dir: string): number {
  let total = 0;
  const walk = (d: string) => {
    if (!existsSync(d)) return;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else total += statSync(p).size;
    }
  };
  walk(dir);
  return total;
}

/** Apaga downloads e índices que não são do mês atual. Não mexe no índice em uso. */
export function cleanup(dir: string, keepMonth: string | null, keepIndex: string | null) {
  const dl = path.join(dir, "downloads");
  if (existsSync(dl)) for (const m of readdirSync(dl)) if (m !== keepMonth) rmSync(path.join(dl, m), { recursive: true, force: true });
  if (existsSync(dir)) for (const f of readdirSync(dir)) if (/^indice-.*\.ndjson\.gz(\.tmp|\.etapa1\.gz)?$/.test(f) && f !== keepIndex) rmSync(path.join(dir, f), { force: true });
}

/** Mapa de municípios do IBGE para relacionar os códigos da Receita. */
export async function ibgeMap(fetchImpl: typeof fetch = fetch): Promise<Map<string, { id: string; nome: string }> | null> {
  try {
    const res = await fetchImpl("https://servicodados.ibge.gov.br/api/v1/localidades/municipios?view=nivelado", { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) return null;
    const rows = (await res.json()) as Record<string, string | number>[];
    const m = new Map<string, { id: string; nome: string }>();
    for (const r of rows) m.set(`${r["UF-sigla"]}|${normalizeCity(String(r["municipio-nome"]))}`, { id: String(r["municipio-id"]), nome: String(r["municipio-nome"]) });
    return m.size > 5000 ? m : null;
  } catch {
    return null;
  }
}

let running: Promise<CnpjMeta | null> | null = null;

/** Confere se há mês novo publicado (leve: só a listagem). */
export async function checkLatest(cfg: StoreConfig): Promise<Listing> {
  const l = await latestListing(cfg.sources, cfg.fetchImpl);
  const bytes = l.files.filter(wanted).reduce((a, f) => a + (f.size ?? 0), 0);
  writeStatus(cfg.dir, { lastCheckAt: new Date().toISOString(), latestMonth: l.month, latestBytes: bytes });
  return l;
}

const wanted = (f: { name: string }) => /^(Estabelecimentos\d*|Empresas\d*|Municipios)\.zip$/i.test(f.name);

/**
 * Baixa o mês mais recente (retomando downloads parciais), monta o índice, troca o índice em uso
 * e apaga os arquivos brutos e os meses antigos. Só uma execução por vez.
 */
export function syncCnpj(cfg: StoreConfig, opts: { force?: boolean } = {}): Promise<CnpjMeta | null> {
  if (running) return running;
  if (isBusy(cfg.dir) && readStatus(cfg.dir).pid !== process.pid) return Promise.resolve(readMeta(cfg.dir));
  running = (async () => {
    // Cede a vez antes de qualquer trabalho: assim o "finally" abaixo sempre roda depois da atribuição
    // de `running` (senão um erro síncrono deixaria a promessa rejeitada presa e travaria as próximas tentativas).
    await Promise.resolve();
    try {
      writeStatus(cfg.dir, { phase: "verificando", message: "Consultando a Receita Federal", startedAt: new Date().toISOString(), error: undefined });
      const listing = await checkLatest(cfg);
      const current = readMeta(cfg.dir);
      if (current && current.month === listing.month && current.windowDays === cfg.windowDays && !opts.force) {
        cleanup(cfg.dir, null, current.indexFile);
        writeStatus(cfg.dir, { phase: "concluido", month: current.month, message: "A base já está na versão mais recente." });
        return current;
      }
      const files = listing.files.filter(wanted);
      const dlDir = path.join(cfg.dir, "downloads", listing.month);
      mkdirSync(dlDir, { recursive: true });
      cleanup(cfg.dir, listing.month, current?.indexFile ?? null);
      const total = files.reduce((a, f) => a + (f.size ?? 0), 0);
      let before = 0;
      for (const [k, file] of files.entries()) {
        const dest = path.join(dlDir, file.name);
        writeStatus(cfg.dir, { phase: "baixando", month: listing.month, message: `Baixando ${file.name}`, filesDone: k, filesTotal: files.length, bytesDone: before, bytesTotal: total });
        let lastWrite = 0;
        await downloadFile(listing, file, dest, {
          fetchImpl: cfg.fetchImpl,
          onProgress: (b) => {
            if (Date.now() - lastWrite > 2000) {
              lastWrite = Date.now();
              writeStatus(cfg.dir, { bytesDone: before + b });
            }
          },
        });
        before += file.size ?? fileSize(dest);
      }
      writeStatus(cfg.dir, { phase: "indexando", message: "Montando o índice local", filesDone: files.length, bytesDone: total });
      const since = cutoffDate(cfg.windowDays);
      const indexFile = `indice-${listing.month}.ndjson.gz`;
      const pick = (re: RegExp) => files.filter((f) => re.test(f.name)).map((f) => path.join(dlDir, f.name)).sort();
      const res = await buildIndex({
        estabelecimentos: pick(/^Estabelecimentos\d*\.zip$/i),
        empresas: pick(/^Empresas\d*\.zip$/i),
        municipios: pick(/^Municipios\.zip$/i)[0] ?? null,
        ibge: await (cfg.ibge ?? (() => ibgeMap(cfg.fetchImpl)))(),
        since,
        dest: path.join(cfg.dir, indexFile),
        onProgress: (message) => writeStatus(cfg.dir, { message }),
      });
      const meta: CnpjMeta = {
        month: listing.month, builtAt: new Date().toISOString(), records: res.records, ibgeMatched: res.ibgeMatched,
        windowDays: cfg.windowDays, since, indexFile, sizeBytes: fileSize(path.join(cfg.dir, indexFile)),
      };
      writeFileSync(metaPath(cfg.dir), JSON.stringify(meta, null, 2));
      // Índice novo em uso: apaga os .zip deste mês e tudo o que for de meses anteriores.
      cleanup(cfg.dir, null, indexFile);
      writeStatus(cfg.dir, { phase: "concluido", month: listing.month, message: `Base de ${listing.month} pronta: ${res.records.toLocaleString("pt-BR")} empresas.` });
      return meta;
    } catch (e) {
      try {
        writeStatus(cfg.dir, { phase: "erro", error: (e as Error).message.slice(0, 300), message: "A atualização falhou. Os arquivos já baixados são aproveitados na próxima tentativa." });
      } catch {
        // pasta sem permissão de gravação: o erro original segue para quem chamou
      }
      throw e;
    } finally {
      running = null;
    }
  })();
  return running;
}

/**
 * Atualização automática: se já existe uma base e a Receita publicou um mês novo, atualiza em segundo plano.
 * A primeira base nunca é baixada sozinha (o usuário confirma o tamanho antes).
 */
export async function maybeAutoUpdate(cfg: StoreConfig, intervalMs = 6 * 3600_000): Promise<"atualizando" | "em_dia" | "sem_base" | "ocupado" | "erro"> {
  const meta = readMeta(cfg.dir);
  if (!meta) return "sem_base";
  if (running || isBusy(cfg.dir)) return "ocupado";
  const st = readStatus(cfg.dir);
  if (st.lastCheckAt && Date.now() - Date.parse(st.lastCheckAt) < intervalMs) {
    if (!st.latestMonth || st.latestMonth <= meta.month) return "em_dia";
  } else {
    try {
      const l = await checkLatest(cfg);
      if (l.month <= meta.month) return "em_dia";
    } catch {
      return "erro";
    }
  }
  syncCnpj(cfg).catch(() => undefined);
  return "atualizando";
}
