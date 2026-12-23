/**
 * Índice local do CNPJ: uma linha JSON (gzip) por estabelecimento ativo aberto na janela configurada.
 * É montado a partir dos .zip da Receita e substitui os arquivos brutos (que são apagados depois).
 */
import { createReadStream, createWriteStream, existsSync, renameSync, statSync, unlinkSync } from "node:fs";
import { createGunzip, createGzip } from "node:zlib";
import { once } from "node:events";
import type { Readable, Writable } from "node:stream";
import yauzl from "yauzl";
import { displayName, matchRecord, normalizeCity, parseEstabelecimento, splitCsvLine, titleCase, type CnpjFilter, type CnpjRecord } from "./parse";

/** Abre o primeiro arquivo dentro de um .zip como stream. */
export async function openZipEntry(zipPath: string): Promise<Readable> {
  const zip = await yauzl.openPromise(zipPath, { lazyEntries: true, autoClose: true });
  return new Promise((resolve, reject) => {
    zip.on("error", reject);
    zip.on("entry", (entry: yauzl.Entry) => {
      if (entry.fileName.endsWith("/")) return zip.readEntry();
      zip.openReadStream(entry, (err, stream) => (err || !stream ? reject(err ?? new Error("zip vazio")) : resolve(stream)));
    });
    zip.on("end", () => reject(new Error(`Arquivo vazio: ${zipPath}`)));
    zip.readEntry();
  });
}

/** Linhas de um stream em ISO-8859-1 (codificação dos arquivos da Receita) ou UTF-8. */
export async function* lines(stream: Readable, encoding: "latin1" | "utf-8" = "latin1"): AsyncGenerator<string> {
  const dec = new TextDecoder(encoding);
  let rest = "";
  for await (const chunk of stream) {
    const text = rest + dec.decode(chunk as Buffer, { stream: true });
    const parts = text.split(/\r?\n/);
    rest = parts.pop() ?? "";
    for (const p of parts) if (p) yield p;
  }
  rest += dec.decode();
  if (rest) yield rest;
}

/**
 * Lê o n-ésimo campo sem dividir a linha inteira (os campos vêm sempre entre aspas e separados por ";").
 * Serve só de pré-filtro barato: a linha aceita passa depois pela leitura completa.
 */
export function quickField(line: string, n: number): string | null {
  let pos = 1;
  for (let k = 0; k < n; k++) {
    const j = line.indexOf('";"', pos);
    if (j < 0) return null;
    pos = j + 3;
  }
  const end = line.indexOf('"', pos);
  return end < 0 ? null : line.slice(pos, end);
}

async function write(out: Writable, s: string) {
  if (!out.write(s)) await once(out, "drain");
}

async function close(out: Writable) {
  out.end();
  await once(out, "finish");
}

export interface BuildInput {
  estabelecimentos: string[];
  empresas: string[];
  municipios: string | null;
  /** Mapa "UF|NOME_NORMALIZADO" -> município do IBGE (opcional). */
  ibge: Map<string, { id: string; nome: string }> | null;
  since: string;
  dest: string;
  onProgress?: (msg: string) => void;
}

export interface BuildResult {
  records: number;
  ibgeMatched: number;
}

/** Lê Municipios.zip: código da Receita -> nome. */
export async function readMunicipios(zip: string): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  for await (const line of lines(await openZipEntry(zip))) {
    const [code, name] = splitCsvLine(line);
    if (code && name) m.set(code.trim(), name.trim());
  }
  return m;
}

export async function buildIndex(input: BuildInput): Promise<BuildResult> {
  const munis = input.municipios ? await readMunicipios(input.municipios) : new Map<string, string>();
  const tmp = `${input.dest}.etapa1.gz`;
  const out1 = createGzip();
  const file1 = createWriteStream(tmp);
  out1.pipe(file1);
  const needName = new Set<string>();
  let kept = 0;
  // Sinal de vida a cada 500 mil linhas: a tela mostra o andamento e não acha que travou.
  const mi = (n: number) => (n / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 });
  for (const [k, zip] of input.estabelecimentos.entries()) {
    const label = `Lendo estabelecimentos (${k + 1}/${input.estabelecimentos.length})`;
    input.onProgress?.(label);
    let n = 0;
    for await (const line of lines(await openZipEntry(zip))) {
      if (++n % 500_000 === 0) input.onProgress?.(`${label} · ${mi(n)} mi de linhas · ${kept.toLocaleString("pt-BR")} empresas recentes até agora`);
      // ~55% das linhas são de empresas baixadas/inaptas e a maioria é antiga: descarta sem dividir a linha.
      if (line.charCodeAt(0) === 34) {
        const sit = quickField(line, 5);
        if (sit !== null && sit !== "02") continue;
        const ini = quickField(line, 10);
        if (ini !== null && /^\d{8}$/.test(ini) && ini < input.since) continue;
      }
      const r = parseEstabelecimento(splitCsvLine(line), { since: input.since });
      if (!r) continue;
      if (!r.fantasia) needName.add(r.c.slice(0, 8));
      await write(out1, JSON.stringify(r) + "\n");
      kept++;
    }
  }
  await close(out1);
  await once(file1, "close").catch(() => undefined);

  const razao = new Map<string, string>();
  for (const [k, zip] of input.empresas.entries()) {
    const label = `Lendo razões sociais (${k + 1}/${input.empresas.length})`;
    input.onProgress?.(label);
    let n = 0;
    for await (const line of lines(await openZipEntry(zip))) {
      if (++n % 1_000_000 === 0) input.onProgress?.(`${label} · ${mi(n)} mi de linhas`);
      const semi = line.indexOf(";");
      const basico = line.slice(0, semi).replace(/"/g, "");
      if (!needName.has(basico)) continue;
      razao.set(basico, splitCsvLine(line)[1] ?? "");
    }
  }

  input.onProgress?.(`Montando o índice (${kept.toLocaleString("pt-BR")} empresas)`);
  const out2 = createGzip();
  const file2 = createWriteStream(`${input.dest}.tmp`);
  out2.pipe(file2);
  let records = 0;
  let ibgeMatched = 0;
  for await (const line of lines(createReadStream(tmp).pipe(createGunzip()), "utf-8")) {
    const r = JSON.parse(line) as ReturnType<typeof parseEstabelecimento> & object;
    const n = displayName(r.fantasia, razao.get(r.c.slice(0, 8)));
    if (!n) continue;
    const raw = munis.get(r.m) ?? null;
    const hit = raw && input.ibge ? input.ibge.get(`${r.uf}|${normalizeCity(raw)}`) : undefined;
    const i = hit?.id ?? null;
    // Nome oficial do IBGE (com acentos) quando relacionado; senão o da Receita.
    const cn = hit?.nome ?? (raw ? titleCase(raw) : null);
    if (i) ibgeMatched++;
    const rec: CnpjRecord = { c: r.c, n, d: r.d, p: r.p, s: r.s, uf: r.uf, m: r.m, i, cn, e: r.e, b: r.b, cep: r.cep, t: r.t, em: r.em };
    await write(out2, JSON.stringify(rec) + "\n");
    records++;
  }
  await close(out2);
  await once(file2, "close").catch(() => undefined);
  unlinkSync(tmp);
  renameSync(`${input.dest}.tmp`, input.dest);
  return { records, ibgeMatched };
}

/** Busca no índice. Resultados mais recentes primeiro, até `limit`. */
export async function searchIndex(file: string, f: CnpjFilter, limit: number): Promise<{ total: number; records: CnpjRecord[] }> {
  if (!existsSync(file)) throw new Error("Índice do CNPJ não encontrado.");
  const ufNeedle = f.uf ? `"uf":"${f.uf}"` : null;
  const found: CnpjRecord[] = [];
  for await (const line of lines(createReadStream(file).pipe(createGunzip()), "utf-8")) {
    // Pré-filtro barato antes do JSON.parse.
    if (ufNeedle && !line.includes(ufNeedle)) continue;
    if (f.cnaes.length && !f.cnaes.some((c) => line.includes(c))) continue;
    const r = JSON.parse(line) as CnpjRecord;
    if (matchRecord(r, f)) found.push(r);
  }
  found.sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : a.c.localeCompare(b.c)));
  return { total: found.length, records: found.slice(0, limit) };
}

export const fileSize = (p: string) => (existsSync(p) ? statSync(p).size : 0);
