/**
 * Descoberta gratuita pelo tema "places" do Overture Maps (dados abertos, CDLA-Permissive-2.0 / Apache-2.0).
 *
 * Como funciona, sem servidor próprio nem chave:
 * 1. O catálogo STAC (stac.overturemaps.org) diz qual é a versão mais recente e o retângulo de cada arquivo.
 * 2. De cada arquivo que cruza a área, lemos só o rodapé do GeoParquet (metadados) com requisições Range.
 * 3. As estatísticas de bbox de cada grupo de linhas dizem quais grupos podem ter lugares na área.
 * 4. Só esses grupos são baixados (alguns MB cada), filtrados pelo polígono do município e pelo termo.
 */
import { parquetMetadataAsync, parquetReadObjects, parquetSchema, type AsyncBuffer, type FileMetaData } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import type { BusinessStatus } from "@/lib/domain/score";
import { canonicalInstagramProfile, isPlaceholderSite } from "@/lib/domain/urls";

export const OVERTURE_ATTRIBUTION = "© Overture Maps Foundation — dados sob CDLA-Permissive-2.0 / Apache-2.0";
export const OVERTURE_LICENSE_URL = "https://docs.overturemaps.org/attribution/";
const STAC_ROOT = "https://stac.overturemaps.org/catalog.json";

export interface BBox {
  west: number;
  south: number;
  east: number;
  north: number;
}

export interface OvertureFile {
  url: string;
  byteLength: number;
  bbox: BBox | null;
}

export interface OvertureSource {
  /** Versão do Overture (ex.: 2026-12-16.0). */
  release(): Promise<string>;
  listFiles(): Promise<OvertureFile[]>;
  open(file: { url: string; byteLength: number }): AsyncBuffer;
}

export class OvertureError extends Error {
  constructor(message: string, public transient: boolean) {
    super(message);
  }
}

export const intersects = (a: BBox, b: BBox) => a.west <= b.east && a.east >= b.west && a.south <= b.north && a.north >= b.south;

// ---------------- Acesso HTTP (somente leitura por faixas) ----------------

async function fetchWithRetry(fetchImpl: typeof fetch, url: string, init: RequestInit, timeoutMs: number, tries = 3): Promise<Response> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      if (res.status >= 500 || res.status === 429) throw new OvertureError(`HTTP ${res.status}`, true);
      return res;
    } catch (e) {
      last = e;
      if (e instanceof OvertureError && !e.transient) throw e;
      await new Promise((r) => setTimeout(r, 500 * 2 ** i));
    }
  }
  throw new OvertureError(`Falha de rede ao acessar o Overture: ${(last as Error)?.message ?? "erro"}`, true);
}

/** Buffer remoto que só aceita leitura por faixa (206): nunca baixa o arquivo inteiro por engano. */
export function httpRangeBuffer(url: string, byteLength: number, fetchImpl: typeof fetch = fetch): AsyncBuffer {
  return {
    byteLength,
    async slice(start: number, end?: number) {
      const stop = Math.min(end ?? byteLength, byteLength);
      if (stop <= start) return new ArrayBuffer(0);
      const res = await fetchWithRetry(fetchImpl, url, { headers: { Range: `bytes=${start}-${stop - 1}` } }, 90_000);
      if (res.status !== 206) {
        await res.body?.cancel().catch(() => undefined);
        throw new OvertureError(`O servidor do Overture não aceitou leitura parcial (HTTP ${res.status}).`, res.status >= 500);
      }
      const buf = await res.arrayBuffer();
      if (buf.byteLength !== stop - start) throw new OvertureError("Resposta parcial incompleta do Overture.", true);
      return buf;
    },
  };
}

type StacLink = { rel: string; href: string; latest?: boolean };
type StacItem = { bbox?: number[]; assets?: Record<string, { href?: string; "file:size"?: number }>; properties?: Record<string, unknown> };

/** Fonte oficial: catálogo STAC + arquivos públicos no S3 da AWS. */
export function stacSource(opts: { fetchImpl?: typeof fetch; release?: string; root?: string } = {}): OvertureSource {
  const f = opts.fetchImpl ?? fetch;
  const root = opts.root ?? STAC_ROOT;
  let releaseP: Promise<string> | null = null;
  let filesP: Promise<OvertureFile[]> | null = null;
  let loadedAt = 0;
  // Releases novos saem todo mês: o catálogo é relido a cada 12 h.
  const fresh = () => {
    if (Date.now() - loadedAt > 12 * 3600_000) {
      releaseP = null;
      filesP = null;
      loadedAt = Date.now();
    }
  };
  const getJson = async <T>(url: string): Promise<T> => {
    const res = await fetchWithRetry(f, url, { headers: { Accept: "application/json" } }, 20_000);
    if (!res.ok) throw new OvertureError(`Catálogo do Overture respondeu HTTP ${res.status}.`, res.status >= 500);
    return (await res.json()) as T;
  };
  const release = () => {
    fresh();
    return (releaseP ??= (async () => {
      if (opts.release) return opts.release;
      const cat = await getJson<{ latest?: string; links?: StacLink[] }>(root);
      const r = cat.latest ?? cat.links?.find((l) => l.rel === "child" && l.latest)?.href.match(/(\d{4}-\d{2}-\d{2}\.\d+)/)?.[1];
      if (!r || !/^\d{4}-\d{2}-\d{2}\.\d+$/.test(r)) throw new OvertureError("Não foi possível descobrir a versão mais recente do Overture.", false);
      return r;
    })().catch((e) => {
      releaseP = null;
      throw e;
    }));
  };
  const listFiles = () => {
    fresh();
    return (filesP ??= (async () => {
      const rel = await release();
      const base = new URL(root);
      const collUrl = new URL(`/${rel}/places/place/collection.json`, base).toString();
      const coll = await getJson<{ links?: StacLink[] }>(collUrl);
      const itemUrls = (coll.links ?? []).filter((l) => l.rel === "item").map((l) => new URL(l.href, collUrl).toString());
      if (!itemUrls.length) throw new OvertureError("Catálogo do Overture sem arquivos de lugares.", false);
      const out: OvertureFile[] = [];
      for (let i = 0; i < itemUrls.length; i += 4) {
        const items = await Promise.all(itemUrls.slice(i, i + 4).map((u) => getJson<StacItem>(u)));
        for (const it of items) {
          const asset = it.assets?.aws ?? Object.values(it.assets ?? {}).find((a) => a.href?.startsWith("https://"));
          const href = asset?.href;
          const size = Number(asset?.["file:size"] ?? it.properties?.["file:size"]);
          if (!href?.startsWith("https://") || !(size > 0)) continue;
          const b = it.bbox;
          out.push({ url: href, byteLength: size, bbox: b && b.length >= 4 ? { west: b[0], south: b[1], east: b[2], north: b[3] } : null });
        }
      }
      return out;
    })().catch((e) => {
      filesP = null;
      throw e;
    }));
  };
  return { release, listFiles, open: (file) => httpRangeBuffer(file.url, file.byteLength, f) };
}

// ---------------- Planejamento por grupos de linhas ----------------

export interface Chunk {
  url: string;
  byteLength: number;
  rowGroup: number;
  rowStart: number;
  rowEnd: number;
}

const metaCache = new Map<string, Promise<FileMetaData>>();
function metadataFor(source: OvertureSource, file: { url: string; byteLength: number }) {
  let p = metaCache.get(file.url);
  if (!p) {
    p = parquetMetadataAsync(source.open(file), { initialFetchSize: 1 << 20 }).catch((e) => {
      metaCache.delete(file.url);
      throw e;
    });
    metaCache.set(file.url, p);
    if (metaCache.size > 24) metaCache.delete(metaCache.keys().next().value!);
  }
  return p;
}

function statNum(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "bigint") return Number(v);
  return null;
}

/** Retângulo de um grupo de linhas a partir das estatísticas das colunas bbox.*; null = sem estatística (precisa ler). */
export function rowGroupBox(rg: FileMetaData["row_groups"][number]): BBox | null {
  const get = (leaf: string, kind: "min_value" | "max_value") => {
    const col = rg.columns.find((c) => c.meta_data?.path_in_schema.join(".") === `bbox.${leaf}`);
    return statNum(col?.meta_data?.statistics?.[kind]);
  };
  const west = get("xmin", "min_value");
  const east = get("xmax", "max_value");
  const south = get("ymin", "min_value");
  const north = get("ymax", "max_value");
  if (west === null || east === null || south === null || north === null) return null;
  return { west, south, east, north };
}

/** Lista os grupos de linhas que podem conter lugares dentro do retângulo. */
export async function planArea(source: OvertureSource, area: BBox): Promise<Chunk[]> {
  const files = (await source.listFiles()).filter((f) => !f.bbox || intersects(f.bbox, area));
  const chunks: Chunk[] = [];
  for (const file of files) {
    const md = await metadataFor(source, file);
    let start = 0;
    md.row_groups.forEach((rg, i) => {
      const n = Number(rg.num_rows);
      const box = rowGroupBox(rg);
      if (!box || intersects(box, area)) chunks.push({ url: file.url, byteLength: file.byteLength, rowGroup: i, rowStart: start, rowEnd: start + n });
      start += n;
    });
  }
  return chunks;
}

// ---------------- Leitura ----------------

export interface OvertureRecord {
  id: string;
  bbox?: { xmin: number; xmax: number; ymin: number; ymax: number } | null;
  names?: { primary?: string | null } | null;
  basic_category?: string | null;
  taxonomy?: { primary?: string | null; hierarchy?: string[] | null; alternates?: string[] | null } | null;
  confidence?: number | null;
  websites?: string[] | null;
  socials?: string[] | null;
  emails?: string[] | null;
  phones?: string[] | null;
  addresses?: { freeform?: string | null; locality?: string | null; postcode?: string | null; region?: string | null; country?: string | null }[] | null;
  operating_status?: string | null;
}

const WANTED = ["id", "bbox", "names", "basic_category", "taxonomy", "confidence", "websites", "socials", "emails", "phones", "addresses", "operating_status"];

const rowCache = new Map<string, Promise<OvertureRecord[]>>();

/** Lê um grupo de linhas (com cache curto em memória, útil quando cidades vizinhas compartilham grupos). */
export async function readChunk(source: OvertureSource, chunk: Chunk): Promise<OvertureRecord[]> {
  const key = `${chunk.url}#${chunk.rowGroup}`;
  let p = rowCache.get(key);
  if (!p) {
    p = (async () => {
      const file = source.open(chunk);
      const md = await metadataFor(source, chunk);
      const top = new Set(parquetSchema(md).children.map((c) => c.element.name));
      const columns = WANTED.filter((c) => top.has(c));
      if (!columns.includes("id") || !columns.includes("bbox")) throw new OvertureError("Formato do arquivo do Overture mudou (faltam id/bbox).", false);
      const rows = (await parquetReadObjects({ file, metadata: md, columns, rowStart: chunk.rowStart, rowEnd: chunk.rowEnd, compressors })) as OvertureRecord[];
      return rows;
    })().catch((e) => {
      rowCache.delete(key);
      throw e instanceof OvertureError ? e : new OvertureError(`Erro ao ler dados do Overture: ${(e as Error).message}`, true);
    });
    rowCache.set(key, p);
    if (rowCache.size > 6) rowCache.delete(rowCache.keys().next().value!);
  }
  return p;
}

export function recordPoint(r: OvertureRecord): { lat: number; lng: number } | null {
  const b = r.bbox;
  if (!b || ![b.xmin, b.xmax, b.ymin, b.ymax].every((v) => typeof v === "number" && Number.isFinite(v))) return null;
  return { lng: (b.xmin + b.xmax) / 2, lat: (b.ymin + b.ymax) / 2 };
}

// ---------------- Filtro pelo termo ----------------

export const ascii = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

interface TermRule {
  test: RegExp;
  categories: string[];
  names: string[];
}

const TERM_RULES: TermRule[] = [
  { test: /hamburg|burg(u)?er|smash/, categories: ["burger"], names: ["burger", "burguer", "hamburg", "smash"] },
  { test: /lanch/, categories: ["burger", "fast_food", "sandwich", "snack", "hot_dog"], names: ["lanche", "lancheria", "burger", "burguer", "x-"] },
  { test: /pizz/, categories: ["pizza"], names: ["pizz"] },
  { test: /acai|açaí/, categories: ["acai"], names: ["acai"] },
];

const FOOD = ["food_and_drink", "restaurant", "eatery", "food", "eat_and_drink", "fast_food", "bar", "cafe"];

export interface TermMatcher {
  (r: OvertureRecord): boolean;
}

/**
 * Casa pela categoria (taxonomy/basic_category) ou pelo nome. Por nome, só aceita lugares de comida
 * quando a categoria é conhecida (evita "Novo Hamburgo Imóveis" numa busca por hamburgueria).
 */
export function termMatcher(term: string): TermMatcher {
  const t = ascii(term.trim());
  const rule = TERM_RULES.find((r) => r.test.test(t));
  const cats = rule?.categories ?? [t.replace(/\s+/g, "_")];
  const names = rule?.names ?? [t];
  return (r) => {
    const labels = [r.basic_category, r.taxonomy?.primary, ...(r.taxonomy?.hierarchy ?? []), ...(r.taxonomy?.alternates ?? [])]
      .filter((x): x is string => !!x)
      .map((x) => x.toLowerCase());
    if (labels.some((l) => cats.some((c) => l.includes(c)))) return true;
    const name = ascii(r.names?.primary ?? "");
    if (!name || !names.some((n) => name.includes(n))) return false;
    return labels.length === 0 || labels.some((l) => FOOD.some((f) => l.includes(f)));
  };
}

// ---------------- Conversão para o formato do CRM ----------------

export function mapOperatingStatus(s: string | null | undefined): BusinessStatus {
  const v = (s ?? "").toLowerCase();
  if (v === "open" || v === "operating") return "ativo";
  if (v.includes("temporar")) return "temporariamente_fechado";
  if (v.includes("closed")) return "permanentemente_fechado";
  return "desconhecido";
}

export interface OverturePlace {
  id: string;
  name: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  businessStatus: BusinessStatus;
  mapsUrl: string | null;
  phone: string | null;
  website: string | null;
  instagram: string | null;
  confidence: number | null;
  category: string | null;
}

export function toOverturePlace(r: OvertureRecord): OverturePlace {
  const name = r.names?.primary?.trim() || "(sem nome)";
  const a = r.addresses?.[0];
  // A região vem como código ISO (ex.: "BR-RS"); no Brasil, mostramos só a UF.
  const region = a?.region ? String(a.region).replace(/^BR-/i, "") : null;
  const address = a ? [a.freeform, a.locality, region].filter((x) => x && String(x).trim()).join(", ") || null : null;
  const pt = recordPoint(r);
  const sites = (r.websites ?? []).filter((u) => !isPlaceholderSite(u));
  const links = [...sites, ...(r.socials ?? [])];
  const instagram = links.map((u) => canonicalInstagramProfile(u)).find((u): u is string => !!u) ?? null;
  const website = sites.find((u) => !/instagram\.com|facebook\.com|fb\.com/i.test(u)) ?? sites[0] ?? null;
  const phone = (r.phones ?? []).find((p) => p.replace(/\D/g, "").startsWith("55")) ?? (r.phones ?? [])[0] ?? null;
  const query = address ? `${name}, ${address}` : pt ? `${pt.lat},${pt.lng}` : name;
  return {
    id: r.id,
    name,
    address,
    lat: pt?.lat ?? null,
    lng: pt?.lng ?? null,
    businessStatus: mapOperatingStatus(r.operating_status),
    mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`,
    phone,
    website,
    instagram,
    confidence: typeof r.confidence === "number" ? r.confidence : null,
    category: r.taxonomy?.primary ?? r.basic_category ?? null,
  };
}

// ---------------- Área (polígono do município) ----------------

/** Multipolígono em [lng, lat]: polígono -> anéis (o primeiro é o contorno, os demais são buracos). */
export interface AreaPolygon {
  bbox: BBox;
  polygons: number[][][][];
}

function inRing(lng: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function pointInArea(lng: number, lat: number, area: AreaPolygon): boolean {
  const b = area.bbox;
  if (lng < b.west || lng > b.east || lat < b.south || lat > b.north) return false;
  return area.polygons.some((poly) => poly.length > 0 && inRing(lng, lat, poly[0]) && !poly.slice(1).some((hole) => inRing(lng, lat, hole)));
}

/** Converte GeoJSON (FeatureCollection, Feature ou geometria) em AreaPolygon. */
export function areaFromGeoJson(gj: unknown): AreaPolygon {
  const polygons: number[][][][] = [];
  const visit = (g: unknown) => {
    const o = g as { type?: string; features?: unknown[]; geometry?: unknown; coordinates?: unknown; geometries?: unknown[] };
    if (!o || typeof o !== "object") return;
    if (o.type === "FeatureCollection") o.features?.forEach(visit);
    else if (o.type === "Feature") visit(o.geometry);
    else if (o.type === "GeometryCollection") o.geometries?.forEach(visit);
    else if (o.type === "Polygon") polygons.push(o.coordinates as number[][][]);
    else if (o.type === "MultiPolygon") (o.coordinates as number[][][][]).forEach((p) => polygons.push(p));
  };
  visit(gj);
  const pts = polygons.flatMap((p) => p[0] ?? []);
  if (!pts.length) throw new OvertureError("Contorno do município vazio ou em formato inesperado.", false);
  const lngs = pts.map((p) => p[0]);
  const lats = pts.map((p) => p[1]);
  return { polygons, bbox: { west: Math.min(...lngs), east: Math.max(...lngs), south: Math.min(...lats), north: Math.max(...lats) } };
}

/** Contorno oficial do município (IBGE, API de malhas v3). */
export async function municipioArea(ibge: string, fetchImpl: typeof fetch = fetch): Promise<AreaPolygon> {
  if (!/^\d{7}$/.test(ibge)) throw new OvertureError("Código IBGE inválido.", false);
  const url = `https://servicodados.ibge.gov.br/api/v3/malhas/municipios/${ibge}?formato=application/vnd.geo+json&qualidade=intermediaria`;
  const res = await fetchWithRetry(fetchImpl, url, { headers: { Accept: "application/vnd.geo+json, application/json" } }, 20_000);
  if (!res.ok) throw new OvertureError(`IBGE não devolveu o contorno do município (HTTP ${res.status}).`, res.status >= 500 || res.status === 404 ? res.status >= 500 : true);
  return areaFromGeoJson(await res.json());
}

// ---------------- Busca completa (usada pelo script de teste e pelos testes) ----------------

export interface SearchOptions {
  minConfidence: number;
  includeClosed?: boolean;
}

export function acceptRecord(r: OvertureRecord, area: AreaPolygon, match: TermMatcher, opts: SearchOptions): boolean {
  const pt = recordPoint(r);
  if (!pt || !pointInArea(pt.lng, pt.lat, area)) return false;
  if (!opts.includeClosed && mapOperatingStatus(r.operating_status) === "permanentemente_fechado") return false;
  if (typeof r.confidence === "number" && r.confidence < opts.minConfidence) return false;
  return match(r);
}

export async function searchArea(source: OvertureSource, area: AreaPolygon, term: string, opts: SearchOptions): Promise<{ chunks: number; places: OverturePlace[] }> {
  const chunks = await planArea(source, area.bbox);
  const match = termMatcher(term);
  const places: OverturePlace[] = [];
  for (const c of chunks) for (const r of await readChunk(source, c)) if (acceptRecord(r, area, match, opts)) places.push(toOverturePlace(r));
  return { chunks: chunks.length, places };
}

/** Fonte para testes: arquivos locais (bytes já em memória). */
export function memorySource(files: { url: string; bytes: ArrayBuffer; bbox?: BBox | null }[], release = "teste"): OvertureSource {
  return {
    release: async () => release,
    listFiles: async () => files.map((f) => ({ url: f.url, byteLength: f.bytes.byteLength, bbox: f.bbox ?? null })),
    open: (file) => {
      const f = files.find((x) => x.url === file.url);
      if (!f) throw new OvertureError("Arquivo inexistente", false);
      return { byteLength: f.bytes.byteLength, slice: async (s: number, e?: number) => f.bytes.slice(s, e) };
    },
  };
}
