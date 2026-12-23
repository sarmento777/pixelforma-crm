import { z } from "zod";
import { pgArray, num, numOrNull, type Queryable } from "@/lib/db/types";
import { normalizeBrPhone } from "@/lib/domain/phone";
import { allows, ownDataSource, type FieldSources, type LeadField } from "@/lib/domain/provenance";
import { computeScore, type ScoreConfig, type ScoreReason, type BusinessStatus, type SiteStatus, type WhatsappStatus } from "@/lib/domain/score";
import { canonicalInstagramProfile, classifyWebsite, safeHttpUrl } from "@/lib/domain/urls";
import { UFS } from "@/lib/domain/csv-import";
import { AppError, asUser, type Ctx } from "./context";
import { loadSettings } from "./settings";

export const STAGES = ["novo", "contatado", "respondeu", "reuniao", "proposta", "fechado", "perdido"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABEL: Record<Stage, string> = {
  novo: "Novo",
  contatado: "Contatado",
  respondeu: "Respondeu",
  reuniao: "Reunião",
  proposta: "Proposta",
  fechado: "Fechado",
  perdido: "Perdido",
};

export interface LeadRow {
  id: string;
  account_id: string;
  provider: string;
  external_id: string | null;
  name: string;
  address: string | null;
  neighborhood: string | null;
  city: string | null;
  city_ibge: string | null;
  uf: string | null;
  lat: number | null;
  lng: number | null;
  phone_raw: string | null;
  phone_e164: string | null;
  phone_is_mobile: boolean | null;
  whatsapp_status: WhatsappStatus;
  whatsapp_consent: "nao_registrada" | "autorizado" | "recusado";
  whatsapp_consent_at: string | null;
  whatsapp_consent_note: string | null;
  rating: number | null;
  rating_count: number | null;
  site_status: SiteStatus;
  site_url: string | null;
  instagram_url: string | null;
  opening_hours: string | null;
  business_status: BusinessStatus;
  maps_url: string | null;
  stage: Stage;
  do_not_contact: boolean;
  dnc_reason: string | null;
  next_followup_at: string | null;
  score: number;
  score_band: "quente" | "morno" | "frio";
  score_reasons: ScoreReason[];
  field_sources: FieldSources;
  manual_overrides: string[];
  notes: string | null;
  cnpj: string | null;
  email: string | null;
  /** AAAA-MM-DD */
  opened_at: string | null;
  cnae: string | null;
  created_at: string;
  updated_at: string;
}

/** Coluna date -> "AAAA-MM-DD" (os drivers devolvem Date à meia-noite UTC ou string). */
function dateOnly(v: unknown): string | null {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

export function normalizeLead(r: Record<string, unknown>): LeadRow {
  return {
    ...(r as unknown as LeadRow),
    rating: numOrNull(r.rating),
    rating_count: numOrNull(r.rating_count),
    lat: numOrNull(r.lat),
    lng: numOrNull(r.lng),
    score: num(r.score),
    uf: r.uf ? String(r.uf).trim() : null,
    field_sources: (r.field_sources ?? {}) as FieldSources,
    score_reasons: (r.score_reasons ?? []) as ScoreReason[],
    manual_overrides: (r.manual_overrides ?? []) as string[],
    cnpj: (r.cnpj as string | null) ?? null,
    email: (r.email as string | null) ?? null,
    opened_at: dateOnly(r.opened_at),
    cnae: (r.cnae as string | null) ?? null,
  };
}

export function scoreFor(lead: Pick<LeadRow, "site_status" | "rating" | "rating_count" | "whatsapp_status" | "business_status" | "field_sources">, cfg: ScoreConfig) {
  const blocked: ("rating" | "ratingCount" | "siteStatus")[] = [];
  if (!allows(lead.field_sources, "rating", "score")) blocked.push("rating");
  if (!allows(lead.field_sources, "ratingCount", "score")) blocked.push("ratingCount");
  if (!allows(lead.field_sources, "website", "score")) blocked.push("siteStatus");
  return computeScore(
    {
      siteStatus: lead.site_status,
      rating: lead.rating,
      ratingCount: lead.rating_count,
      whatsappStatus: lead.whatsapp_status,
      businessStatus: lead.business_status,
      unavailableForScore: blocked,
    },
    cfg,
  );
}

export async function recalcLead(q: Queryable, accountId: string, leadId: string, cfg?: ScoreConfig) {
  const config = cfg ?? (await loadSettings(q, accountId)).score;
  const rows = await q.query("select * from leads where id = $1 and account_id = $2", [leadId, accountId]);
  if (!rows[0]) throw new AppError("Lead não encontrado", "not_found");
  const lead = normalizeLead(rows[0]);
  const s = scoreFor(lead, config);
  await q.query("update leads set score = $3, score_band = $4, score_reasons = $5::jsonb where id = $1 and account_id = $2", [
    leadId, accountId, s.score, s.band, JSON.stringify(s.reasons),
  ]);
  return s;
}

export async function recomputeAllScores(q: Queryable, accountId: string, cfg: ScoreConfig) {
  const rows = await q.query("select * from leads where account_id = $1", [accountId]);
  for (const r of rows) {
    const lead = normalizeLead(r);
    const s = scoreFor(lead, cfg);
    await q.query("update leads set score = $3, score_band = $4, score_reasons = $5::jsonb where id = $1 and account_id = $2", [
      lead.id, accountId, s.score, s.band, JSON.stringify(s.reasons),
    ]);
  }
}

// ---------------- Listagem com filtros no servidor ----------------

export const leadFiltersSchema = z.object({
  q: z.string().max(100).optional(),
  uf: z.enum(UFS).optional(),
  city: z.string().regex(/^\d{7}$/).optional(),
  band: z.enum(["quente", "morno", "frio"]).optional(),
  scoreMin: z.coerce.number().int().min(0).max(100).optional(),
  stage: z.enum(STAGES).optional(),
  ratingMin: z.coerce.number().min(0).max(5).optional(),
  ratingMax: z.coerce.number().min(0).max(5).optional(),
  reviewsMin: z.coerce.number().int().min(0).optional(),
  site: z.enum(["site_proprio", "rede_social", "ausencia_verificada", "desconhecido"]).optional(),
  whatsapp: z.enum(["desconhecido", "provavel", "confirmado", "nao_whatsapp"]).optional(),
  status: z.enum(["ativo", "temporariamente_fechado", "permanentemente_fechado", "desconhecido"]).optional(),
  dnc: z.enum(["sim", "nao"]).optional(),
  /** "Mais chances de fechar": só contatáveis em aberto, maior score primeiro. */
  chances: z.enum(["1"]).optional(),
  sort: z.enum(["score", "name", "rating", "rating_count", "created_at", "next_followup_at", "city"]).default("score"),
  dir: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(5).max(500).default(25),
});
export type LeadFilters = z.infer<typeof leadFiltersSchema>;

export function parseFilters(sp: Record<string, string | string[] | undefined>): LeadFilters {
  const flat: Record<string, string> = {};
  for (const [k, v] of Object.entries(sp)) {
    const val = Array.isArray(v) ? v[0] : v;
    if (val !== undefined && val !== "") flat[k] = val;
  }
  const r = leadFiltersSchema.safeParse(flat);
  return r.success ? r.data : leadFiltersSchema.parse({});
}

export function buildLeadWhere(accountId: string, f: LeadFilters): { where: string; params: unknown[] } {
  const params: unknown[] = [accountId];
  const c: string[] = ["account_id = $1"];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  if (f.q) c.push(`(name ilike ${p(`%${f.q.replace(/[%_\\]/g, (m) => "\\" + m)}%`)} or coalesce(neighborhood,'') ilike $${params.length} or coalesce(city,'') ilike $${params.length})`);
  if (f.uf) c.push(`uf = ${p(f.uf)}`);
  if (f.city) c.push(`city_ibge = ${p(f.city)}`);
  if (f.band) c.push(`score_band = ${p(f.band)}`);
  if (f.scoreMin !== undefined) c.push(`score >= ${p(f.scoreMin)}`);
  if (f.stage) c.push(`stage = ${p(f.stage)}`);
  if (f.ratingMin !== undefined) c.push(`rating >= ${p(f.ratingMin)}`);
  if (f.ratingMax !== undefined) c.push(`rating <= ${p(f.ratingMax)}`);
  if (f.reviewsMin !== undefined) c.push(`rating_count >= ${p(f.reviewsMin)}`);
  if (f.site) c.push(`site_status = ${p(f.site)}`);
  if (f.whatsapp) c.push(`whatsapp_status = ${p(f.whatsapp)}`);
  if (f.status) c.push(`business_status = ${p(f.status)}`);
  else c.push(`business_status <> 'permanentemente_fechado'`); // ocultos por padrão
  if (f.dnc === "sim") c.push("do_not_contact");
  if (f.dnc === "nao") c.push("not do_not_contact");
  if (f.chances) {
    // Quem ainda pode virar cliente: contatável, em aberto, com algum ponto de score e um jeito de falar com a empresa.
    c.push("not do_not_contact", "stage not in ('fechado', 'perdido')", "score > 0", "(phone_e164 is not null or instagram_url is not null or email is not null)");
  }
  return { where: c.join(" and "), params };
}

/**
 * Ordem da listagem. Em "Mais chances de fechar": score, depois quem já respondeu/avançou no funil,
 * depois quem tem telefone e mais avaliações.
 */
export function leadOrder(f: LeadFilters): string {
  if (f.chances) {
    return `score desc, case stage when 'proposta' then 0 when 'reuniao' then 1 when 'respondeu' then 2 when 'contatado' then 3 else 4 end, (phone_e164 is not null) desc, rating_count desc nulls last, id`;
  }
  return `${f.sort} ${f.dir} nulls last, id`;
}

export async function listLeads(ctx: Ctx, f: LeadFilters) {
  const { where, params } = buildLeadWhere(ctx.accountId, f);
  const order = leadOrder(f);
  return asUser(ctx, async (q) => {
    const total = await q.query<{ n: number }>(`select count(*)::int as n from leads where ${where}`, params);
    const rows = await q.query(`select * from leads where ${where} order by ${order} limit ${f.pageSize} offset ${(f.page - 1) * f.pageSize}`, params);
    return { total: num(total[0]?.n), rows: rows.map(normalizeLead) };
  });
}

/** Todos os resultados do filtro (para exportação). */
export async function listAllLeads(ctx: Ctx, f: LeadFilters, cap = 20000) {
  const { where, params } = buildLeadWhere(ctx.accountId, f);
  return asUser(ctx, async (q) =>
    (await q.query(`select * from leads where ${where} order by ${leadOrder(f)} limit ${cap}`, params)).map(normalizeLead),
  );
}

export async function getLeadDetail(ctx: Ctx, id: string) {
  if (!z.string().uuid().safeParse(id).success) throw new AppError("Lead não encontrado", "not_found");
  return asUser(ctx, async (q) => {
    const rows = await q.query("select * from leads where id = $1 and account_id = $2", [id, ctx.accountId]);
    if (!rows[0]) throw new AppError("Lead não encontrado", "not_found");
    const evidence = await q.query("select * from lead_evidence where lead_id = $1 and account_id = $2 order by position, created_at", [id, ctx.accountId]);
    const interactions = await q.query("select * from interactions where lead_id = $1 and account_id = $2 order by occurred_at desc, created_at desc limit 200", [id, ctx.accountId]);
    const versions = await q.query("select * from message_versions where lead_id = $1 and account_id = $2 order by created_at desc limit 100", [id, ctx.accountId]);
    return { lead: normalizeLead(rows[0]), evidence, interactions, versions };
  });
}

// ---------------- Criação e edição manual ----------------

export const leadInputSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome").max(200),
  address: z.string().trim().max(300).nullish(),
  neighborhood: z.string().trim().max(120).nullish(),
  city: z.string().trim().max(120).nullish(),
  city_ibge: z.string().regex(/^\d{7}$/, "Código IBGE com 7 dígitos").nullish().or(z.literal("")),
  uf: z.enum(UFS).nullish().or(z.literal("")),
  phone: z.string().trim().max(40).nullish(),
  site_url: z.string().trim().max(300).nullish(),
  site_status: z.enum(["site_proprio", "rede_social", "ausencia_verificada", "desconhecido"]).optional(),
  instagram_url: z.string().trim().max(200).nullish(),
  rating: z.coerce.number().min(0).max(5).nullish(),
  rating_count: z.coerce.number().int().min(0).nullish(),
  opening_hours: z.string().trim().max(500).nullish(),
  business_status: z.enum(["ativo", "temporariamente_fechado", "permanentemente_fechado", "desconhecido"]).optional(),
  maps_url: z.string().trim().max(500).nullish(),
  whatsapp_status: z.enum(["desconhecido", "provavel", "confirmado", "nao_whatsapp"]).optional(),
  notes: z.string().max(5000).nullish(),
});
export type LeadInput = z.infer<typeof leadInputSchema>;

const FIELD_OF: Record<string, LeadField | null> = {
  name: "name", address: "address", neighborhood: "neighborhood", city: "city", city_ibge: "city", uf: "city",
  phone: "phone", site_url: "website", site_status: "website", instagram_url: "instagram", rating: "rating",
  rating_count: "ratingCount", opening_hours: "openingHours", business_status: "businessStatus", maps_url: "mapsUrl",
  whatsapp_status: null, notes: null,
};

function toColumns(input: Partial<LeadInput>): Record<string, unknown> {
  const cols: Record<string, unknown> = {};
  const nz = (v: unknown) => (v === "" || v === undefined ? null : v);
  for (const k of ["name", "address", "neighborhood", "city", "opening_hours", "notes"] as const) if (k in input) cols[k] = nz(input[k]);
  if ("city_ibge" in input) cols.city_ibge = nz(input.city_ibge);
  if ("uf" in input) cols.uf = nz(input.uf);
  if ("rating" in input) cols.rating = input.rating ?? null;
  if ("rating_count" in input) cols.rating_count = input.rating_count ?? null;
  if ("business_status" in input && input.business_status) cols.business_status = input.business_status;
  if ("whatsapp_status" in input && input.whatsapp_status) cols.whatsapp_status = input.whatsapp_status;
  if ("phone" in input) {
    const ph = normalizeBrPhone(input.phone ?? null);
    cols.phone_raw = ph?.raw ?? null;
    cols.phone_e164 = ph?.e164 ?? null;
    cols.phone_is_mobile = ph?.isMobile ?? null;
    if (input.whatsapp_status === undefined && ph?.isMobile) cols.whatsapp_status_if_unknown = "provavel";
  }
  if ("site_url" in input) {
    const url = input.site_url ? safeHttpUrl(input.site_url.startsWith("http") ? input.site_url : `https://${input.site_url}`) : null;
    if (input.site_url && !url) throw new AppError("URL do site inválida", "invalid");
    cols.site_url = url;
    if (!input.site_status) cols.site_status = url ? classifyWebsite(url) : "desconhecido";
  }
  if (input.site_status) cols.site_status = input.site_status;
  if ("instagram_url" in input) {
    const ig = input.instagram_url ? canonicalInstagramProfile(input.instagram_url) : null;
    if (input.instagram_url && !ig) throw new AppError("Informe uma URL de perfil do Instagram válida (ex.: instagram.com/usuario)", "invalid");
    cols.instagram_url = ig;
  }
  if ("maps_url" in input) {
    const u = input.maps_url ? safeHttpUrl(input.maps_url) : null;
    if (input.maps_url && !u) throw new AppError("Link do Maps inválido", "invalid");
    cols.maps_url = u;
  }
  return cols;
}

export async function createLead(ctx: Ctx, raw: unknown) {
  const parsed = leadInputSchema.safeParse(raw);
  if (!parsed.success) throw new AppError(parsed.error.issues[0]?.message ?? "Dados inválidos", "invalid");
  const cols = toColumns(parsed.data);
  const ifUnknown = cols.whatsapp_status_if_unknown;
  delete cols.whatsapp_status_if_unknown;
  if (ifUnknown && !cols.whatsapp_status) cols.whatsapp_status = ifUnknown;
  const sources: FieldSources = {};
  for (const k of Object.keys(parsed.data)) {
    const f = FIELD_OF[k];
    if (f) sources[f] = ownDataSource("manual");
  }
  return asUser(ctx, async (q) => {
    const keys = Object.keys(cols);
    const rows = await q.query<{ id: string }>(
      `insert into leads(account_id, provider, field_sources, ${keys.join(", ")})
       values ($1, 'manual', $2::jsonb, ${keys.map((_, i) => `$${i + 3}`).join(", ")}) returning id`,
      [ctx.accountId, JSON.stringify(sources), ...keys.map((k) => cols[k])],
    );
    await recalcLead(q, ctx.accountId, rows[0].id);
    return rows[0].id;
  });
}

/** Edição manual: marca campos como corrigidos para que atualizações do provedor os preservem. */
export async function updateLead(ctx: Ctx, id: string, raw: unknown) {
  const parsed = leadInputSchema.partial().safeParse(raw);
  if (!parsed.success) throw new AppError(parsed.error.issues[0]?.message ?? "Dados inválidos", "invalid");
  const cols = toColumns(parsed.data);
  const ifUnknown = cols.whatsapp_status_if_unknown;
  delete cols.whatsapp_status_if_unknown;
  const keys = Object.keys(cols);
  if (!keys.length) return;
  return asUser(ctx, async (q) => {
    const cur = await q.query("select * from leads where id = $1 and account_id = $2", [id, ctx.accountId]);
    if (!cur[0]) throw new AppError("Lead não encontrado", "not_found");
    const lead = normalizeLead(cur[0]);
    const overrides = new Set(lead.manual_overrides);
    const sources = { ...lead.field_sources };
    for (const k of Object.keys(parsed.data)) {
      if (k === "notes") continue;
      overrides.add(k === "phone" ? "phone" : k);
      const f = FIELD_OF[k];
      if (f) sources[f] = ownDataSource("manual");
    }
    if (ifUnknown && lead.whatsapp_status === "desconhecido" && !cols.whatsapp_status) cols.whatsapp_status = ifUnknown;
    const ks = Object.keys(cols);
    await q.query(
      `update leads set ${ks.map((k, i) => `${k} = $${i + 5}`).join(", ")}, manual_overrides = $3::text[], field_sources = $4::jsonb
       where id = $1 and account_id = $2`,
      [id, ctx.accountId, pgArray([...overrides]), JSON.stringify(sources), ...ks.map((k) => cols[k])],
    );
    await q.query(
      "insert into interactions(account_id, lead_id, kind, note, created_by) values ($1, $2, 'edicao', $3, $4)",
      [ctx.accountId, id, `Campos editados: ${Object.keys(parsed.data).join(", ")}`, ctx.userId],
    );
    await recalcLead(q, ctx.accountId, id);
  });
}

// ---------------- Pipeline, notas, follow-up, Não contatar ----------------

export async function moveStage(ctx: Ctx, id: string, stage: string, note?: string) {
  const s = z.enum(STAGES).safeParse(stage);
  if (!s.success) throw new AppError("Etapa inválida", "invalid");
  return asUser(ctx, async (q) => {
    const cur = await q.query<{ stage: string }>("select stage from leads where id = $1 and account_id = $2 for update", [id, ctx.accountId]);
    if (!cur[0]) throw new AppError("Lead não encontrado", "not_found");
    if (cur[0].stage === s.data) return;
    await q.query("update leads set stage = $3 where id = $1 and account_id = $2", [id, ctx.accountId, s.data]);
    await q.query(
      "insert into interactions(account_id, lead_id, kind, from_stage, to_stage, note, created_by) values ($1, $2, 'etapa', $3, $4, $5, $6)",
      [ctx.accountId, id, cur[0].stage, s.data, note ?? null, ctx.userId],
    );
  });
}

export async function addNote(ctx: Ctx, id: string, note: string) {
  const n = z.string().trim().min(1).max(5000).safeParse(note);
  if (!n.success) throw new AppError("Nota vazia", "invalid");
  return asUser(ctx, async (q) => {
    const r = await q.query("insert into interactions(account_id, lead_id, kind, note, created_by) select $1, id, 'nota', $3, $4 from leads where id = $2 and account_id = $1 returning id", [
      ctx.accountId, id, n.data, ctx.userId,
    ]);
    if (!r[0]) throw new AppError("Lead não encontrado", "not_found");
  });
}

export async function setFollowup(ctx: Ctx, id: string, when: string | null, note?: string) {
  const date = when ? new Date(when) : null;
  if (date && Number.isNaN(date.getTime())) throw new AppError("Data inválida", "invalid");
  return asUser(ctx, async (q) => {
    const r = await q.query("update leads set next_followup_at = $3 where id = $1 and account_id = $2 returning id", [id, ctx.accountId, date?.toISOString() ?? null]);
    if (!r[0]) throw new AppError("Lead não encontrado", "not_found");
    await q.query("insert into interactions(account_id, lead_id, kind, note, created_by) values ($1, $2, 'followup', $3, $4)", [
      ctx.accountId, id, date ? `Follow-up agendado para ${date.toISOString()}${note ? ` — ${note}` : ""}` : "Follow-up removido", ctx.userId,
    ]);
  });
}

export async function setDoNotContact(ctx: Ctx, id: string, value: boolean, reason?: string) {
  return asUser(ctx, async (q) => {
    const cur = await q.query("select * from leads where id = $1 and account_id = $2", [id, ctx.accountId]);
    if (!cur[0]) throw new AppError("Lead não encontrado", "not_found");
    const lead = normalizeLead(cur[0]);
    const keys = await q.query<{ kind: string; value: string }>("select k.kind, k.value from leads l, lead_dnc_keys(l) k where l.id = $1", [id]);
    if (value) {
      for (const k of keys) {
        await q.query("insert into dnc_registry(account_id, kind, value, reason) values ($1, $2, $3, $4) on conflict do nothing", [ctx.accountId, k.kind, k.value, reason ?? null]);
      }
      await q.query("update leads set do_not_contact = true, dnc_reason = $3, dnc_at = now() where id = $1 and account_id = $2", [id, ctx.accountId, reason ?? null]);
    } else {
      for (const k of keys) await q.query("delete from dnc_registry where account_id = $1 and kind = $2 and value = $3", [ctx.accountId, k.kind, k.value]);
      await q.query("update leads set do_not_contact = false, dnc_reason = null, dnc_at = null where id = $1 and account_id = $2", [id, ctx.accountId]);
    }
    await q.query("insert into interactions(account_id, lead_id, kind, note, created_by) values ($1, $2, 'nao_contatar', $3, $4)", [
      ctx.accountId, id, value ? `Marcado como Não contatar${reason ? `: ${reason}` : ""}` : "Removida a marcação Não contatar", ctx.userId,
    ]);
    void lead;
  });
}

export async function setWhatsappConsent(ctx: Ctx, id: string, consent: "autorizado" | "recusado" | "nao_registrada", note: string | null, confirmChannel: boolean) {
  if (!["autorizado", "recusado", "nao_registrada"].includes(consent)) throw new AppError("Valor inválido", "invalid");
  return asUser(ctx, async (q) => {
    const r = await q.query(
      `update leads set whatsapp_consent = $3, whatsapp_consent_at = case when $3 = 'nao_registrada' then null else now() end,
        whatsapp_consent_note = $4,
        whatsapp_status = case when $5 then 'confirmado' else whatsapp_status end
       where id = $1 and account_id = $2 returning id`,
      [id, ctx.accountId, consent, note, confirmChannel],
    );
    if (!r[0]) throw new AppError("Lead não encontrado", "not_found");
    await q.query("insert into interactions(account_id, lead_id, kind, channel, note, created_by) values ($1, $2, 'consentimento', 'whatsapp', $3, $4)", [
      ctx.accountId, id, `Autorização WhatsApp: ${consent}${confirmChannel ? " (canal confirmado)" : ""}${note ? ` — ${note}` : ""}`, ctx.userId,
    ]);
    await recalcLead(q, ctx.accountId, id);
  });
}

// ---------------- Dashboard e pipeline ----------------

export async function dashboardStats(ctx: Ctx) {
  return asUser(ctx, async (q) => {
    const totals = await q.query<{ band: string; n: number }>(
      "select score_band as band, count(*)::int as n from leads where account_id = $1 and business_status <> 'permanentemente_fechado' group by score_band",
      [ctx.accountId],
    );
    const top = await q.query(
      "select * from leads where account_id = $1 and business_status <> 'permanentemente_fechado' and not do_not_contact order by score desc, rating_count desc nulls last limit 10",
      [ctx.accountId],
    );
    const followups = await q.query(
      "select * from leads where account_id = $1 and next_followup_at is not null and next_followup_at < now() + interval '2 days' order by next_followup_at limit 8",
      [ctx.accountId],
    );
    const stages = await q.query<{ stage: string; n: number }>("select stage, count(*)::int as n from leads where account_id = $1 group by stage", [ctx.accountId]);
    const pins = await q.query(
      "select id, name, lat, lng, score, score_band, provider, field_sources from leads where account_id = $1 and lat is not null and lng is not null and business_status <> 'permanentemente_fechado' limit 500",
      [ctx.accountId],
    );
    const byBand = { quente: 0, morno: 0, frio: 0 } as Record<string, number>;
    for (const t of totals) byBand[t.band] = num(t.n);
    return {
      total: Object.values(byBand).reduce((a, b) => a + b, 0),
      byBand,
      top: top.map(normalizeLead),
      followups: followups.map(normalizeLead),
      stages: Object.fromEntries(stages.map((s) => [s.stage, num(s.n)])),
      pins: pins.map((p) => ({ ...p, lat: num(p.lat), lng: num(p.lng), score: num(p.score) })) as {
        id: string; name: string; lat: number; lng: number; score: number; score_band: string; provider: string; field_sources: FieldSources;
      }[],
    };
  });
}

export async function pipelineBoard(ctx: Ctx, f: { q?: string; showDnc?: boolean }) {
  return asUser(ctx, async (q) => {
    const params: unknown[] = [ctx.accountId];
    let extra = "";
    if (f.q) {
      params.push(`%${f.q}%`);
      extra += ` and name ilike $${params.length}`;
    }
    if (!f.showDnc) extra += " and not do_not_contact";
    const rows = await q.query(
      `select * from leads where account_id = $1 and business_status <> 'permanentemente_fechado' ${extra} order by score desc, updated_at desc limit 600`,
      params,
    );
    return rows.map(normalizeLead);
  });
}

/** Exclusão definitiva (direito de eliminação). Remove histórico, evidências e versões em cascata. */
/**
 * Exclui em lote os leads do filtro atual: só os da página visível ou todos os do filtro.
 * `expected` é a quantidade que o usuário viu na tela; se mudou nesse meio-tempo, nada é apagado.
 * O registro de "Não contatar" (dnc_registry) continua valendo para quem voltar numa importação.
 */
export async function deleteLeadsByFilter(ctx: Ctx, f: LeadFilters, scope: "pagina" | "filtro", expected: number) {
  if (!Number.isInteger(expected) || expected < 1) throw new AppError("Nada para excluir.", "invalid");
  if (expected > 20000) throw new AppError("No máximo 20.000 leads por vez. Refine os filtros.", "invalid");
  const { where, params } = buildLeadWhere(ctx.accountId, f);
  return asUser(ctx, async (q) => {
    const sql =
      scope === "pagina"
        ? `select id from leads where ${where} order by ${leadOrder(f)} limit ${f.pageSize} offset ${(f.page - 1) * f.pageSize}`
        : `select id from leads where ${where} limit 20001`;
    const ids = (await q.query<{ id: string }>(sql, params)).map((r) => r.id);
    if (ids.length !== expected) {
      throw new AppError(`A lista mudou (agora são ${ids.length.toLocaleString("pt-BR")} leads). Recarregue a página e confira antes de excluir.`, "conflict");
    }
    const del = await q.query<{ id: string }>("delete from leads where account_id = $1 and id = any($2::uuid[]) returning id", [ctx.accountId, ids]);
    return { deleted: del.length };
  });
}

export async function deleteLead(ctx: Ctx, id: string) {
  return asUser(ctx, async (q) => {
    const r = await q.query("delete from leads where id = $1 and account_id = $2 returning id", [id, ctx.accountId]);
    if (!r[0]) throw new AppError("Lead não encontrado", "not_found");
  });
}
