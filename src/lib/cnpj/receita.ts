/**
 * Acesso aos dados abertos do CNPJ no servidor da Receita Federal (compartilhamento WebDAV público).
 * O endereço mudou em 2026; a ordem de tentativa e o token podem ser trocados por variáveis de ambiente.
 */
import { createWriteStream, existsSync, renameSync, statSync, unlinkSync } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export interface WebDavSource {
  /** URL do diretório que contém as pastas AAAA-MM. */
  base: string;
  token: string;
}

/** Compartilhamentos públicos conhecidos (o primeiro que responder é usado). */
export const DEFAULT_SOURCES: WebDavSource[] = [
  { base: "https://arquivos.receitafederal.gov.br/public.php/webdav", token: "YggdBLfdninEJX9" },
  { base: "https://arquivos.receitafederal.gov.br/public.php/webdav/Dados/Cadastros/CNPJ", token: "gn672Ad4CF8N6TK" },
];

export function sourcesFromEnv(env: { url?: string; token?: string }): WebDavSource[] {
  if (env.token) return [{ base: (env.url || DEFAULT_SOURCES[0].base).replace(/\/+$/, ""), token: env.token }, ...DEFAULT_SOURCES];
  return DEFAULT_SOURCES;
}

export class ReceitaError extends Error {}

export interface RemoteFile {
  name: string;
  size: number | null;
  etag: string | null;
}

const auth = (s: WebDavSource) => `Basic ${Buffer.from(`${s.token}:`).toString("base64")}`;

/** Extrai entradas de uma resposta PROPFIND (multistatus), sem depender do prefixo de namespace. */
export function parsePropfind(xml: string): { href: string; size: number | null; etag: string | null }[] {
  const out: { href: string; size: number | null; etag: string | null }[] = [];
  const blocks = xml.split(/<(?:\w+:)?response[\s>]/i).slice(1);
  for (const b of blocks) {
    const tag = (name: string) => b.match(new RegExp(`<(?:\\w+:)?${name}[^>]*>([^<]*)</(?:\\w+:)?${name}>`, "i"))?.[1]?.trim() ?? null;
    const href = tag("href");
    if (!href) continue;
    const len = tag("getcontentlength");
    out.push({ href: decodeURIComponent(href), size: len && /^\d+$/.test(len) ? Number(len) : null, etag: tag("getetag")?.replace(/"/g, "") ?? null });
  }
  return out;
}

async function propfind(fetchImpl: typeof fetch, s: WebDavSource, path: string): Promise<string> {
  const url = `${s.base}/${path}`.replace(/\/+$/, "") + "/";
  const res = await fetchImpl(url, { method: "PROPFIND", headers: { Authorization: auth(s), Depth: "1" }, signal: AbortSignal.timeout(30_000) });
  if (res.status !== 207 && !res.ok) throw new ReceitaError(`Servidor da Receita respondeu HTTP ${res.status}.`);
  return res.text();
}

export interface Listing {
  source: WebDavSource;
  month: string;
  files: RemoteFile[];
}

/** Descobre o mês mais recente publicado e a lista de arquivos .zip dele. */
export async function latestListing(sources: WebDavSource[], fetchImpl: typeof fetch = fetch): Promise<Listing> {
  let last: unknown;
  for (const s of sources) {
    try {
      const months = parsePropfind(await propfind(fetchImpl, s, ""))
        .map((e) => e.href.match(/(\d{4}-\d{2})\/?$/)?.[1])
        .filter((m): m is string => !!m)
        .sort();
      const month = months.at(-1);
      if (!month) throw new ReceitaError("Nenhum mês publicado encontrado.");
      const files = parsePropfind(await propfind(fetchImpl, s, month))
        .map((e) => ({ name: e.href.match(/\/([^/]+\.zip)$/i)?.[1] ?? "", size: e.size, etag: e.etag }))
        .filter((f) => f.name);
      if (!files.some((f) => /^Estabelecimentos\d*\.zip$/i.test(f.name))) throw new ReceitaError(`Mês ${month} sem arquivos de estabelecimentos.`);
      return { source: s, month, files };
    } catch (e) {
      last = e;
    }
  }
  throw new ReceitaError(`Não foi possível acessar os dados abertos do CNPJ: ${(last as Error)?.message ?? "erro"}`);
}

export const fileUrl = (l: Listing, name: string) => `${l.source.base}/${l.month}/${encodeURIComponent(name)}`;

/**
 * Baixa um arquivo com retomada (Range) para `dest`. Escreve em `dest.part` e renomeia no fim.
 * Para se ficar 90 s sem receber dados.
 */
export async function downloadFile(
  l: Listing, file: RemoteFile, dest: string,
  opts: { fetchImpl?: typeof fetch; onProgress?: (bytes: number) => void; signal?: AbortSignal } = {},
): Promise<void> {
  const f = opts.fetchImpl ?? fetch;
  if (existsSync(dest) && (file.size === null || statSync(dest).size === file.size)) return;
  const part = `${dest}.part`;
  for (let attempt = 0; attempt < 6; attempt++) {
    const offset = existsSync(part) ? statSync(part).size : 0;
    if (file.size !== null && offset === file.size) break;
    if (file.size !== null && offset > file.size) unlinkSync(part);
    const ctrl = new AbortController();
    let timer = setTimeout(() => ctrl.abort(), 90_000);
    const kick = () => {
      clearTimeout(timer);
      timer = setTimeout(() => ctrl.abort(), 90_000);
    };
    opts.signal?.addEventListener("abort", () => ctrl.abort(), { once: true });
    try {
      const headers: Record<string, string> = { Authorization: auth(l.source), "Accept-Encoding": "identity" };
      if (offset > 0) headers.Range = `bytes=${offset}-`;
      const res = await f(fileUrl(l, file.name), { headers, signal: ctrl.signal });
      if (offset > 0 && res.status === 200) {
        // Servidor ignorou o Range: recomeça do zero.
        unlinkSync(part);
      } else if (!(res.status === 200 || res.status === 206)) {
        throw new ReceitaError(`Download de ${file.name}: HTTP ${res.status}`);
      }
      if (!res.body) throw new ReceitaError(`Download de ${file.name} sem conteúdo.`);
      let done = res.status === 206 ? offset : 0;
      const body = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream<Uint8Array>);
      body.on("data", (chunk: Buffer) => {
        done += chunk.length;
        kick();
        opts.onProgress?.(done);
      });
      await pipeline(body, createWriteStream(part, { flags: res.status === 206 ? "a" : "w" }));
      clearTimeout(timer);
      if (file.size === null || statSync(part).size === file.size) break;
    } catch (e) {
      clearTimeout(timer);
      if (opts.signal?.aborted) throw new ReceitaError("Download cancelado.");
      if (attempt === 5) throw e instanceof ReceitaError ? e : new ReceitaError(`Falha ao baixar ${file.name}: ${(e as Error).message}`);
      await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
    }
  }
  if (file.size !== null && statSync(part).size !== file.size) throw new ReceitaError(`Download incompleto de ${file.name}.`);
  renameSync(part, dest);
}
