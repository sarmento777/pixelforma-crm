import Papa from "papaparse";
import { normalizeBrPhone } from "./phone";
import { canonicalInstagramProfile, classifyWebsite, safeHttpUrl } from "./urls";
import type { BusinessStatus, SiteStatus } from "./score";

export const UFS = [
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI",
  "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO",
] as const;

export const IMPORT_FIELDS = {
  name: { label: "Nome", required: true, aliases: ["nome", "name", "empresa", "estabelecimento", "razao social", "nome fantasia"] },
  address: { label: "Endereço", aliases: ["endereco", "endereço", "address", "logradouro", "rua"] },
  neighborhood: { label: "Bairro", aliases: ["bairro", "neighborhood", "distrito"] },
  city: { label: "Cidade", aliases: ["cidade", "city", "municipio", "município"] },
  cityIbge: { label: "Código IBGE", aliases: ["ibge", "codigo ibge", "código ibge", "cod_ibge", "city_ibge"] },
  uf: { label: "UF", aliases: ["uf", "estado", "state"] },
  phone: { label: "Telefone", aliases: ["telefone", "fone", "phone", "celular", "whatsapp", "tel"] },
  website: { label: "Site", aliases: ["site", "website", "url", "link"] },
  instagram: { label: "Instagram", aliases: ["instagram", "insta", "ig"] },
  rating: { label: "Nota", aliases: ["nota", "rating", "avaliacao", "avaliação"] },
  ratingCount: { label: "Qtde. avaliações", aliases: ["avaliacoes", "avaliações", "qtd avaliacoes", "reviews", "rating_count", "quantidade de avaliacoes"] },
  openingHours: { label: "Horário", aliases: ["horario", "horário", "horarios", "funcionamento"] },
  externalId: { label: "ID externo", aliases: ["id", "id externo", "external_id", "codigo", "código"] },
  notes: { label: "Observações", aliases: ["obs", "observacoes", "observações", "notas", "notes"] },
} as const;

export type ImportField = keyof typeof IMPORT_FIELDS;
export type Mapping = Partial<Record<ImportField, string>>;

export interface ParsedCsv {
  headers: string[];
  rows: Record<string, string>[];
  errors: string[];
}

/** Tudo como texto: preserva zeros à esquerda, acentos e telefones. */
export function parseCsv(text: string): ParsedCsv {
  const clean = text.replace(/^\uFEFF/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const res = Papa.parse<Record<string, string>>(clean, {
    header: true,
    delimiter,
    skipEmptyLines: "greedy",
    dynamicTyping: false,
    transformHeader: (h) => h.trim(),
  });
  return {
    headers: (res.meta.fields ?? []).filter(Boolean),
    rows: res.data,
    errors: res.errors.slice(0, 20).map((e) => `Linha ${(e.row ?? 0) + 2}: ${e.message}`),
  };
}

const norm = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[_\-]+/g, " ").trim();

export function suggestMapping(headers: string[]): Mapping {
  const mapping: Mapping = {};
  for (const [field, def] of Object.entries(IMPORT_FIELDS) as [ImportField, (typeof IMPORT_FIELDS)[ImportField]][]) {
    const hit = headers.find((h) => (def.aliases as readonly string[]).map(norm).includes(norm(h)));
    if (hit) mapping[field] = hit;
  }
  return mapping;
}

export interface NormalizedRow {
  name: string;
  address: string | null;
  neighborhood: string | null;
  city: string | null;
  cityIbge: string | null;
  uf: string | null;
  phoneRaw: string | null;
  phoneE164: string | null;
  phoneIsMobile: boolean | null;
  siteUrl: string | null;
  siteStatus: SiteStatus;
  instagramUrl: string | null;
  rating: number | null;
  ratingCount: number | null;
  openingHours: string | null;
  businessStatus: BusinessStatus;
  externalId: string | null;
  notes: string | null;
}

export interface RowResult {
  rowNumber: number;
  raw: Record<string, string>;
  normalized: NormalizedRow | null;
  errors: string[];
  warnings: string[];
}

function pick(raw: Record<string, string>, mapping: Mapping, f: ImportField): string | null {
  const col = mapping[f];
  if (!col) return null;
  const v = raw[col];
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}

const NO_SITE_MARKERS = ["sem site", "nao tem", "não tem", "nenhum", "inexistente"];

export function normalizeRow(raw: Record<string, string>, mapping: Mapping, rowNumber: number): RowResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const name = pick(raw, mapping, "name");
  if (!name) errors.push("Nome ausente");
  if (name && name.length > 200) errors.push("Nome com mais de 200 caracteres");

  let uf = pick(raw, mapping, "uf");
  if (uf) {
    uf = uf.toUpperCase();
    if (!(UFS as readonly string[]).includes(uf)) {
      errors.push(`UF inválida: ${uf}`);
      uf = null;
    }
  }
  let cityIbge = pick(raw, mapping, "cityIbge");
  if (cityIbge && !/^\d{7}$/.test(cityIbge)) {
    warnings.push(`Código IBGE ignorado (precisa ter 7 dígitos): ${cityIbge}`);
    cityIbge = null;
  }

  const phoneIn = pick(raw, mapping, "phone");
  const phone = normalizeBrPhone(phoneIn);
  if (phone && !phone.valid) warnings.push(`Telefone não reconhecido, mantido como original: ${phone.raw}`);

  const websiteIn = pick(raw, mapping, "website");
  let siteUrl: string | null = null;
  let siteStatus: SiteStatus = "desconhecido";
  if (websiteIn) {
    if (NO_SITE_MARKERS.includes(norm(websiteIn))) {
      siteStatus = "ausencia_verificada";
    } else {
      siteUrl = safeHttpUrl(websiteIn.startsWith("http") ? websiteIn : `https://${websiteIn}`);
      siteStatus = siteUrl ? classifyWebsite(siteUrl) : "desconhecido";
      if (!siteUrl) warnings.push(`Site inválido ignorado: ${websiteIn}`);
    }
  }

  const igIn = pick(raw, mapping, "instagram");
  const instagramUrl = canonicalInstagramProfile(igIn);
  if (igIn && !instagramUrl) warnings.push(`Instagram não é uma URL de perfil válida: ${igIn}`);
  if (siteStatus === "site_proprio" && siteUrl && canonicalInstagramProfile(siteUrl)) siteStatus = "rede_social";

  let rating: number | null = null;
  const ratingIn = pick(raw, mapping, "rating");
  if (ratingIn) {
    const r = Number(ratingIn.replace(",", "."));
    if (Number.isFinite(r) && r >= 0 && r <= 5) rating = Math.round(r * 10) / 10;
    else warnings.push(`Nota fora de 0–5 ignorada: ${ratingIn}`);
  }
  let ratingCount: number | null = null;
  const countIn = pick(raw, mapping, "ratingCount");
  if (countIn) {
    const c = Number(countIn.replace(/\./g, "").replace(/\s/g, ""));
    if (Number.isInteger(c) && c >= 0) ratingCount = c;
    else warnings.push(`Quantidade de avaliações inválida ignorada: ${countIn}`);
  }

  if (errors.length) return { rowNumber, raw, normalized: null, errors, warnings };
  return {
    rowNumber,
    raw,
    errors,
    warnings,
    normalized: {
      name: name!,
      address: pick(raw, mapping, "address"),
      neighborhood: pick(raw, mapping, "neighborhood"),
      city: pick(raw, mapping, "city"),
      cityIbge,
      uf,
      phoneRaw: phone?.raw ?? null,
      phoneE164: phone?.e164 ?? null,
      phoneIsMobile: phone?.isMobile ?? null,
      siteUrl,
      siteStatus,
      instagramUrl,
      rating,
      ratingCount,
      openingHours: pick(raw, mapping, "openingHours"),
      businessStatus: "desconhecido",
      externalId: pick(raw, mapping, "externalId"),
      notes: pick(raw, mapping, "notes"),
    },
  };
}

// ---------------- Deduplicação ----------------

export interface ExistingLeadKey {
  id: string;
  name: string;
  city: string | null;
  cityIbge: string | null;
  address: string | null;
  phoneE164: string | null;
}

export const normalizeName = (s: string) =>
  norm(s).replace(/\b(hamburgueria|lanchonete|burger|burguer|lanches|ltda|me|eireli)\b/g, " ").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

const normAddr = (s: string | null) =>
  s ? norm(s).replace(/\b(rua|r|av|avenida|al|alameda|travessa|tv|n|numero|nº)\b\.?/g, " ").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim() : "";

const sameCity = (a: { city: string | null; cityIbge: string | null }, b: { city: string | null; cityIbge: string | null }) =>
  (a.cityIbge && b.cityIbge ? a.cityIbge === b.cityIbge : !!a.city && !!b.city && norm(a.city) === norm(b.city));

export interface DuplicateMatch {
  kind: "existente" | "arquivo";
  leadId?: string;
  rowNumber?: number;
  reason: string;
}

/**
 * Possível duplicata quando: mesmo telefone; ou mesmo nome na mesma cidade com endereço igual/ausente.
 * Mesmo nome na mesma cidade com endereços diferentes = unidade distinta de rede (não é duplicata).
 */
export function findDuplicate(
  row: NormalizedRow,
  existing: ExistingLeadKey[],
  previousRows: { rowNumber: number; row: NormalizedRow }[],
): DuplicateMatch | null {
  const key = normalizeName(row.name);
  const addr = normAddr(row.address);
  const check = (o: { name: string; city: string | null; cityIbge: string | null; address: string | null; phoneE164: string | null }) => {
    if (row.phoneE164 && o.phoneE164 && row.phoneE164 === o.phoneE164) return "Mesmo telefone";
    if (normalizeName(o.name) === key && sameCity(row, o)) {
      const oa = normAddr(o.address);
      if (!addr || !oa) return "Mesmo nome e cidade (endereço ausente)";
      if (oa === addr) return "Mesmo nome, cidade e endereço";
    }
    return null;
  };
  for (const e of existing) {
    const reason = check(e);
    if (reason) return { kind: "existente", leadId: e.id, reason };
  }
  for (const p of previousRows) {
    const reason = check({ ...p.row, phoneE164: p.row.phoneE164 });
    if (reason) return { kind: "arquivo", rowNumber: p.rowNumber, reason };
  }
  return null;
}

export function chainKey(name: string): string {
  return normalizeName(name);
}
