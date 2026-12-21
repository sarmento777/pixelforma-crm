import { z } from "zod";
import { pgArray, type Queryable } from "@/lib/db/types";
import {
  chainKey, findDuplicate, IMPORT_FIELDS, normalizeRow, parseCsv, suggestMapping,
  type ExistingLeadKey, type Mapping, type NormalizedRow, type ParsedCsv,
} from "@/lib/domain/csv-import";
import { ownDataSource, type FieldSources } from "@/lib/domain/provenance";
import { AppError, asUser, type Ctx } from "./context";
import { recalcLead, normalizeLead } from "./leads";
import { MAX_IMPORT_BYTES, parseImportFile } from "./import-file";

export const MAX_CSV_BYTES = MAX_IMPORT_BYTES;
export const MAX_CSV_ROWS = 20000;

const mappingSchema = z
  .record(z.string(), z.string().max(200))
  .refine((m) => Object.keys(m).every((k) => k in IMPORT_FIELDS), "Campo de destino desconhecido")
  .transform((m) => Object.fromEntries(Object.entries(m).filter(([, v]) => v)));

function previewParsed(parsed: ParsedCsv) {
  if (!parsed.headers.length) throw new AppError("Não encontrei cabeçalho no arquivo.", "invalid");
  return { headers: parsed.headers, sample: parsed.rows.slice(0, 8), total: parsed.rows.length, mapping: suggestMapping(parsed.headers), errors: parsed.errors };
}

export function previewCsv(text: string) {
  if (text.length > MAX_CSV_BYTES) throw new AppError("Arquivo maior que 5 MB.", "invalid");
  return previewParsed(parseCsv(text));
}

/** Prévia de CSV ou XLSX enviado (a conversão acontece no servidor). */
export async function previewImportFile(filename: string, bytes: Uint8Array) {
  return previewParsed(await parseImportFile(filename, bytes));
}

export async function createImport(ctx: Ctx, filename: string, text: string, mappingIn: unknown) {
  return createImportFromParsed(ctx, filename, parseCsv(text), mappingIn);
}

/** Criação a partir de CSV ou XLSX enviado (a conversão acontece no servidor). */
export async function createImportFile(ctx: Ctx, filename: string, bytes: Uint8Array, mappingIn: unknown) {
  return createImportFromParsed(ctx, filename, await parseImportFile(filename, bytes), mappingIn);
}

async function createImportFromParsed(ctx: Ctx, filename: string, parsed: ParsedCsv, mappingIn: unknown) {
  const m = mappingSchema.safeParse(mappingIn);
  if (!m.success) throw new AppError("Mapeamento inválido", "invalid");
  const mapping = m.data as Mapping;
  if (!mapping.name) throw new AppError("Mapeie a coluna de Nome.", "invalid");
  if (parsed.rows.length > MAX_CSV_ROWS) throw new AppError(`Máximo de ${MAX_CSV_ROWS} linhas por importação.`, "invalid");
  for (const col of Object.values(mapping)) if (col && !parsed.headers.includes(col)) throw new AppError(`Coluna não encontrada: ${col}`, "invalid");

  return asUser(ctx, async (q) => {
    const existing = (await q.query<ExistingLeadKey & { city_ibge: string | null; phone_e164: string | null }>(
      "select id, name, city, city_ibge, address, phone_e164 from leads where account_id = $1",
      [ctx.accountId],
    )).map((e) => ({ id: e.id, name: e.name, city: e.city, cityIbge: e.city_ibge, address: e.address, phoneE164: e.phone_e164 }));
    const imp = await q.query<{ id: string }>(
      "insert into imports(account_id, filename, mapping, total, created_by) values ($1, $2, $3::jsonb, $4, $5) returning id",
      [ctx.accountId, filename.slice(0, 200), JSON.stringify(mapping), parsed.rows.length, ctx.userId],
    );
    const importId = imp[0].id;
    const accepted: { rowNumber: number; row: NormalizedRow }[] = [];
    const byExternal = new Set<string>();
    let i = 0;
    for (const raw of parsed.rows) {
      i++;
      const rowNumber = i + 1; // linha 1 = cabeçalho
      const res = normalizeRow(raw, mapping, rowNumber);
      let status = res.normalized ? "valida" : "rejeitada";
      let dupLead: string | null = null;
      let dupRow: number | null = null;
      let reason: string | null = null;
      if (res.normalized) {
        // Com ID externo, a deduplicação é determinística (upsert por conta+origem+ID).
        if (res.normalized.externalId) {
          if (byExternal.has(res.normalized.externalId)) {
            status = "rejeitada";
            res.errors.push(`ID externo repetido no arquivo: ${res.normalized.externalId}`);
          }
          byExternal.add(res.normalized.externalId);
        } else {
          const d = findDuplicate(res.normalized, existing, accepted);
          if (d) {
            status = "possivel_duplicata";
            dupLead = d.leadId ?? null;
            dupRow = d.rowNumber ?? null;
            reason = d.reason;
          }
        }
        if (status !== "rejeitada") accepted.push({ rowNumber, row: res.normalized });
      }
      await q.query(
        `insert into import_rows(import_id, account_id, row_number, raw, normalized, status, errors, duplicate_of, duplicate_row, duplicate_reason)
         values ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7::text[], $8, $9, $10)`,
        [importId, ctx.accountId, rowNumber, JSON.stringify(raw), res.normalized ? JSON.stringify(res.normalized) : null, status,
          pgArray([...res.errors, ...res.warnings.map((w) => `Aviso: ${w}`)]), dupLead, dupRow, reason],
      );
    }
    return importId;
  });
}

export async function getImport(ctx: Ctx, id: string) {
  if (!z.string().uuid().safeParse(id).success) throw new AppError("Importação não encontrada", "not_found");
  return asUser(ctx, async (q) => {
    const imp = await q.query("select * from imports where id = $1 and account_id = $2", [id, ctx.accountId]);
    if (!imp[0]) throw new AppError("Importação não encontrada", "not_found");
    const rows = await q.query(
      `select r.*, l.name as dup_name, l.address as dup_address, l.city as dup_city
       from import_rows r left join leads l on l.id = r.duplicate_of
       where r.import_id = $1 and r.account_id = $2 order by r.row_number`,
      [id, ctx.accountId],
    );
    return { import: imp[0], rows };
  });
}

export async function resolveDuplicate(ctx: Ctx, importId: string, rowNumber: number, action: "mesclar" | "nova_unidade" | "ignorar") {
  if (!["mesclar", "nova_unidade", "ignorar"].includes(action)) throw new AppError("Ação inválida", "invalid");
  return asUser(ctx, async (q) => {
    const r = await q.query<{ status: string; duplicate_of: string | null }>(
      "select status, duplicate_of from import_rows where import_id = $1 and row_number = $2 and account_id = $3",
      [importId, rowNumber, ctx.accountId],
    );
    if (!r[0]) throw new AppError("Linha não encontrada", "not_found");
    if (r[0].status !== "possivel_duplicata") throw new AppError("Linha já resolvida", "conflict");
    if (action === "mesclar" && !r[0].duplicate_of) throw new AppError("Duplicata dentro do arquivo: escolha nova unidade ou ignorar.", "invalid");
    const status = action === "ignorar" ? "ignorada" : action === "mesclar" ? "possivel_duplicata" : "valida";
    await q.query(
      `update import_rows set status = $4, duplicate_reason = case when $5 = 'mesclar' then 'mesclar' else duplicate_reason end
       where import_id = $1 and row_number = $2 and account_id = $3`,
      [importId, rowNumber, ctx.accountId, status, action],
    );
  });
}

const COLS: [keyof NormalizedRow, string][] = [
  ["name", "name"], ["address", "address"], ["neighborhood", "neighborhood"], ["city", "city"], ["cityIbge", "city_ibge"],
  ["uf", "uf"], ["phoneRaw", "phone_raw"], ["phoneE164", "phone_e164"], ["phoneIsMobile", "phone_is_mobile"],
  ["siteUrl", "site_url"], ["siteStatus", "site_status"], ["instagramUrl", "instagram_url"], ["rating", "rating"],
  ["ratingCount", "rating_count"], ["openingHours", "opening_hours"], ["notes", "notes"],
];
const OVERRIDE_KEY: Record<string, string> = { phone_raw: "phone", phone_e164: "phone", phone_is_mobile: "phone" };

function csvSources(n: NormalizedRow): FieldSources {
  const s: FieldSources = { name: ownDataSource("csv") };
  if (n.address) s.address = ownDataSource("csv");
  if (n.city || n.cityIbge) s.city = ownDataSource("csv");
  if (n.phoneRaw) s.phone = ownDataSource("csv");
  if (n.siteUrl || n.siteStatus !== "desconhecido") s.website = ownDataSource("csv");
  if (n.instagramUrl) s.instagram = ownDataSource("csv");
  if (n.rating !== null) s.rating = ownDataSource("csv");
  if (n.ratingCount !== null) s.ratingCount = ownDataSource("csv");
  if (n.openingHours) s.openingHours = ownDataSource("csv");
  return s;
}

async function mergeInto(q: Queryable, accountId: string, leadId: string, n: NormalizedRow) {
  const cur = await q.query("select * from leads where id = $1 and account_id = $2", [leadId, accountId]);
  if (!cur[0]) return;
  const lead = normalizeLead(cur[0]);
  const overrides = new Set(lead.manual_overrides);
  const sets: string[] = [];
  const params: unknown[] = [leadId, accountId];
  for (const [k, col] of COLS) {
    const v = n[k];
    if (v === null || v === undefined || (col === "site_status" && v === "desconhecido")) continue;
    if (overrides.has(OVERRIDE_KEY[col] ?? col)) continue; // correção manual preservada
    params.push(v);
    sets.push(`${col} = $${params.length}`);
  }
  params.push(JSON.stringify({ ...csvSources(n), ...Object.fromEntries(Object.entries(lead.field_sources).filter(([f]) => overrides.has(f))) }));
  sets.push(`field_sources = field_sources || $${params.length}::jsonb`);
  await q.query(`update leads set ${sets.join(", ")} where id = $1 and account_id = $2`, params);
}

export async function commitImport(ctx: Ctx, importId: string) {
  return asUser(ctx, async (q) => {
    const imp = await q.query<{ status: string }>("select status from imports where id = $1 and account_id = $2 for update", [importId, ctx.accountId]);
    if (!imp[0]) throw new AppError("Importação não encontrada", "not_found");
    if (imp[0].status !== "revisao") throw new AppError("Importação já concluída", "conflict");
    const rows = await q.query<{ row_number: number; status: string; normalized: NormalizedRow; duplicate_of: string | null; duplicate_reason: string | null }>(
      "select row_number, status, normalized, duplicate_of, duplicate_reason from import_rows where import_id = $1 and account_id = $2 order by row_number",
      [importId, ctx.accountId],
    );
    const pending = rows.filter((r) => r.status === "possivel_duplicata" && r.duplicate_reason !== "mesclar");
    if (pending.length) throw new AppError(`Revise ${pending.length} possível(is) duplicata(s) antes de importar.`, "conflict");
    let created = 0;
    let merged = 0;
    for (const r of rows) {
      const n = r.normalized;
      if (r.status === "possivel_duplicata" && r.duplicate_reason === "mesclar" && r.duplicate_of) {
        await mergeInto(q, ctx.accountId, r.duplicate_of, n);
        await recalcLead(q, ctx.accountId, r.duplicate_of);
        await q.query("update import_rows set status = 'mesclada', lead_id = $3 where import_id = $1 and row_number = $2", [importId, r.row_number, r.duplicate_of]);
        merged++;
        continue;
      }
      if (r.status !== "valida") continue;
      const cols = COLS.map(([, c]) => c);
      const vals = COLS.map(([k]) => n[k]);
      const ins = await q.query<{ id: string; inserted: boolean }>(
        `insert into leads(account_id, provider, external_id, chain_key, field_sources, whatsapp_status, ${cols.join(", ")})
         values ($1, 'csv', $2, $3, $4::jsonb, $5, ${cols.map((_, i) => `$${i + 6}`).join(", ")})
         on conflict (account_id, provider, external_id) where external_id is not null do update set
           ${cols.map((c) => `${c} = case when '${OVERRIDE_KEY[c] ?? c}' = any(leads.manual_overrides) then leads.${c} else coalesce(excluded.${c}, leads.${c}) end`).join(", ")}
         returning id, (xmax = 0) as inserted`,
        [ctx.accountId, n.externalId, chainKey(n.name), JSON.stringify(csvSources(n)), n.phoneIsMobile ? "provavel" : "desconhecido", ...vals],
      );
      await recalcLead(q, ctx.accountId, ins[0].id);
      if (ins[0].inserted) created++;
      else merged++;
      await q.query("update import_rows set status = 'importada', lead_id = $3 where import_id = $1 and row_number = $2", [importId, r.row_number, ins[0].id]);
    }
    await q.query("update imports set status = 'concluida' where id = $1", [importId]);
    return { created, merged, rejected: rows.filter((r) => r.status === "rejeitada").length, ignored: rows.filter((r) => r.status === "ignorada").length };
  });
}
