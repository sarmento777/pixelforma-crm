import { num, type Database, type Queryable } from "@/lib/db/types";
import { normalizeBrPhone } from "@/lib/domain/phone";
import { ownDataSource, placesFieldSource, type FieldSources, type LeadField, type PlacesRetentionPolicy } from "@/lib/domain/provenance";
import { classifyWebsite } from "@/lib/domain/urls";
import { chainKey } from "@/lib/domain/csv-import";
import type { Generator } from "@/lib/ai/generate";
import type { Channel, Tone } from "@/lib/ai/facts";
import { ProviderError, type DiscoveryProvider, type PlaceResult } from "@/lib/providers/places";
import type { RegionResolver } from "@/lib/providers/ibge";
import { acceptRecord, OvertureError, planArea, readChunk, termMatcher, toOverturePlace, type AreaPolygon, type Chunk, type OvertureSource } from "@/lib/providers/overture";
import { recalcLead } from "@/lib/server/leads";
import type { CnpjRecord } from "@/lib/cnpj/parse";
import { generateForLeadCore } from "@/lib/server/messages";

export interface WorkerDeps {
  db: Database;
  provider: (id: string) => DiscoveryProvider;
  resolver: RegionResolver;
  generator?: Generator;
  aiCostPerCallUsd: number;
  placesUses: string[];
  placesRetention: PlacesRetentionPolicy;
  random?: () => number;
  overture?: OvertureDeps;
  cnpj?: CnpjDeps;
}

export interface CnpjSearchPayload {
  term: string; cityIbge: string | null; cityName: string | null; uf: string | null;
  cnaes?: string[]; dias?: number; limite?: number; secundaria?: boolean;
}

export interface CnpjDeps {
  /** Busca no índice local; devolve os registros (mais recentes primeiro) e o mês da base. */
  search(p: CnpjSearchPayload): Promise<{ month: string; records: CnpjRecord[] }>;
  sliceMs?: number;
}

export interface OvertureDeps {
  source: OvertureSource;
  area(ibge: string): Promise<AreaPolygon>;
  minConfidence: number;
  /** Tempo máximo de uma passada antes de devolver a unidade à fila com checkpoint. */
  sliceMs?: number;
}

export interface WorkerOptions {
  maxUnits?: number;
  deadlineMs?: number;
  accountId?: string;
  perJobConcurrency?: number;
}

const LEASE_SECONDS = 120;
const MAX_PAGES = 3;

class BudgetExceeded extends Error {}
class JobStopped extends Error {}

export interface UnitRow {
  id: string;
  job_id: string;
  account_id: string;
  unit_key: string;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
  checkpoint: { page?: number; token?: string | null; found?: number; inserted?: number; plan?: Chunk[]; next?: number; release?: string; total?: number };
}

interface JobRow {
  id: string;
  account_id: string;
  kind: "descoberta" | "mensagens";
  provider: string;
  status: string;
}

/** Backoff exponencial com "full jitter"; respeita Retry-After quando informado. */
export function backoffMs(attempt: number, random: () => number, retryAfterMs?: number): number {
  const exp = Math.min(5 * 60_000, 2000 * 2 ** Math.max(0, attempt - 1));
  const jitter = Math.floor(random() * exp);
  return retryAfterMs !== undefined ? Math.max(retryAfterMs, jitter) : jitter;
}

/** Recupera unidades com lease vencido e marca chamadas sem resposta como incertas (contadas no gasto). */
export async function recoverStale(db: Database) {
  await db.system(async (q) => {
    await q.query(
      "update job_units set status = 'pendente', locked_until = null, next_run_at = now(), updated_at = now() where status = 'em_andamento' and locked_until < now()",
    );
    await q.query(
      `with c as (
         update provider_calls set status = 'incerto', finished_at = now(), error = 'Sem resposta registrada (processo interrompido)'
         where status = 'pendente' and started_at < now() - interval '3 minutes' returning job_id, cost_usd)
       update jobs j set spent_usd = least(j.reserved_usd, j.spent_usd + s.total), updated_at = now()
       from (select job_id, sum(cost_usd) as total from c where job_id is not null group by job_id) s where j.id = s.job_id`,
    );
  });
}

export async function claimUnit(db: Database, opts: { accountId?: string; perJobConcurrency: number }): Promise<UnitRow | null> {
  return db.system(async (q) => {
    const rows = await q.query<UnitRow>(
      `with cand as (
         select u.id from job_units u join jobs j on j.id = u.job_id
         where u.status = 'pendente' and u.next_run_at <= now()
           and j.status in ('aguardando', 'em_andamento')
           and ($1::uuid is null or u.account_id = $1::uuid)
           and (select count(*) from job_units r where r.job_id = u.job_id and r.status = 'em_andamento') < $2
         order by u.created_at, u.unit_key
         limit 1
         for update of u skip locked)
       update job_units u set status = 'em_andamento', attempts = u.attempts + 1,
         locked_until = now() + make_interval(secs => ${LEASE_SECONDS}), updated_at = now()
       from cand where u.id = cand.id
       returning u.*`,
      [opts.accountId ?? null, opts.perJobConcurrency],
    );
    if (!rows[0]) return null;
    await q.query("update jobs set status = 'em_andamento', updated_at = now() where id = $1 and status = 'aguardando'", [rows[0].job_id]);
    return rows[0];
  });
}

/** Reserva atômica: falha se ultrapassar o teto ou se o job não estiver em andamento. */
export async function reserveBudget(q: Queryable, jobId: string, usd: number): Promise<boolean> {
  const r = await q.query(
    `update jobs set reserved_usd = reserved_usd + $2, updated_at = now()
     where id = $1 and status = 'em_andamento' and reserved_usd + $2 <= budget_cap_usd returning id`,
    [jobId, usd],
  );
  return r.length > 0;
}

async function reserveOrStop(db: Database, jobId: string, usd: number) {
  const ok = await db.system((q) => reserveBudget(q, jobId, usd));
  if (ok) return;
  const st = await db.system((q) => q.query<{ status: string }>("select status from jobs where id = $1", [jobId]));
  if (st[0]?.status !== "em_andamento") throw new JobStopped();
  throw new BudgetExceeded();
}

// ---------------- Upsert idempotente de lugares ----------------

/** Lugar vindo de um provedor; instagram é opcional (o Google não fornece). */
export type ProviderPlace = PlaceResult & {
  instagram?: string | null;
  cnpj?: string | null;
  email?: string | null;
  /** AAAA-MM-DD */
  openedAt?: string | null;
  cnae?: string | null;
};

const PLACE_COLUMNS: { col: string; field: LeadField; override: string; get: (p: ProviderPlace) => unknown }[] = [
  { col: "name", field: "name", override: "name", get: (p) => p.name },
  { col: "address", field: "address", override: "address", get: (p) => p.address },
  { col: "neighborhood", field: "neighborhood", override: "neighborhood", get: (p) => p.neighborhood },
  { col: "lat", field: "location", override: "location", get: (p) => p.lat },
  { col: "lng", field: "location", override: "location", get: (p) => p.lng },
  { col: "phone_raw", field: "phone", override: "phone", get: (p) => p.phone },
  { col: "phone_e164", field: "phone", override: "phone", get: (p) => normalizeBrPhone(p.phone)?.e164 ?? null },
  { col: "phone_is_mobile", field: "phone", override: "phone", get: (p) => normalizeBrPhone(p.phone)?.isMobile ?? null },
  { col: "site_url", field: "website", override: "site_url", get: (p) => p.website },
  { col: "site_status", field: "website", override: "site_status", get: (p) => (p.website ? classifyWebsite(p.website) : "desconhecido") },
  { col: "rating", field: "rating", override: "rating", get: (p) => p.rating },
  { col: "rating_count", field: "ratingCount", override: "rating_count", get: (p) => p.ratingCount },
  { col: "opening_hours", field: "openingHours", override: "opening_hours", get: (p) => p.hours },
  { col: "business_status", field: "businessStatus", override: "business_status", get: (p) => p.businessStatus },
  { col: "maps_url", field: "mapsUrl", override: "maps_url", get: (p) => p.mapsUrl },
  { col: "instagram_url", field: "instagram", override: "instagram_url", get: (p) => p.instagram },
  { col: "cnpj", field: "cnpj", override: "cnpj", get: (p) => p.cnpj },
  { col: "cnae", field: "cnpj", override: "cnae", get: (p) => p.cnae },
  { col: "email", field: "email", override: "email", get: (p) => p.email },
  { col: "opened_at", field: "openedAt", override: "opened_at", get: (p) => p.openedAt },
];

/**
 * Insere ou atualiza por (conta, provedor, ID externo). Campos corrigidos manualmente são preservados.
 * Campos sem permissão de retenção não são gravados.
 */
export async function upsertPlace(
  q: Queryable,
  args: {
    accountId: string; providerId: string; simulated: boolean; place: ProviderPlace;
    city: { name: string | null; ibge: string | null; uf: string | null }; uses: string[]; retention: PlacesRetentionPolicy;
    /** Dados abertos (ex.: Overture): todos os usos, sem expiração. */
    openSource?: "overture" | "receita";
    /** Campos que o provedor não fornece: não são gravados (desconhecido ≠ ausência). */
    skipFields?: LeadField[];
  },
): Promise<{ id: string; inserted: boolean }> {
  const { place: p } = args;
  const sources: FieldSources = {};
  const cols: string[] = [];
  const vals: unknown[] = [];
  for (const c of PLACE_COLUMNS) {
    if (c.get(p) === undefined || args.skipFields?.includes(c.field)) continue;
    const src = args.openSource ? ownDataSource(args.openSource) : args.simulated ? ownDataSource("simulado") : placesFieldSource(c.field, args.uses, args.retention);
    if (!src && c.col !== "name") continue;
    if (src) sources[c.field] = src;
    cols.push(c.col);
    vals.push(src ? c.get(p) : c.col === "name" ? "(nome não retido)" : null);
  }
  const mobile = normalizeBrPhone(p.phone)?.isMobile;
  const base = [args.accountId, args.providerId, p.id, args.city.name, args.city.ibge, args.city.uf, JSON.stringify(sources), chainKey(p.name), mobile ? "provavel" : "desconhecido"];
  const offset = base.length;
  const rows = await q.query<{ id: string; inserted: boolean }>(
    `insert into leads(account_id, provider, external_id, city, city_ibge, uf, field_sources, chain_key, whatsapp_status, ${cols.join(", ")})
     values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, ${cols.map((_, i) => `$${i + offset + 1}`).join(", ")})
     on conflict (account_id, provider, external_id) where external_id is not null do update set
       ${cols
         .map((c) => {
           const ov = PLACE_COLUMNS.find((x) => x.col === c)!.override;
           return `${c} = case when '${ov}' = any(leads.manual_overrides) then leads.${c} else excluded.${c} end`;
         })
         .join(", ")},
       field_sources = excluded.field_sources || (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each(leads.field_sources) as e(k, v) where v->>'source' = 'manual'),
       whatsapp_status = case when leads.whatsapp_status = 'desconhecido' then excluded.whatsapp_status else leads.whatsapp_status end
     returning id, (xmax = 0) as inserted`,
    [...base, ...vals],
  );
  await recalcLead(q, args.accountId, rows[0].id);
  return rows[0];
}

// ---------------- Processamento das unidades ----------------

const OVERTURE_SKIP: LeadField[] = ["neighborhood", "rating", "ratingCount", "openingHours"];

/**
 * Overture: planeja os grupos de linhas da cidade uma vez (checkpoint) e processa um grupo por vez.
 * Cada grupo é gravado na mesma transação do checkpoint; ao estourar a fatia de tempo, a unidade volta à fila.
 */
async function processOverture(deps: WorkerDeps, unit: UnitRow, job: JobRow) {
  const ov = deps.overture;
  if (!ov) throw new ProviderError("Provedor Overture desligado (OVERTURE_ENABLED=false).", false);
  const payload = unit.payload as { term?: string; text: string; cityIbge: string | null; cityName: string | null; uf: string | null };
  if (!payload.cityIbge) throw new ProviderError("Cidade sem código IBGE.", false);
  const started = Date.now();
  const slice = ov.sliceMs ?? 15_000;
  const wrap = (e: unknown) => (e instanceof OvertureError ? new ProviderError(e.message, e.transient) : e);
  try {
    const area = await ov.area(payload.cityIbge);
    const cp = { ...unit.checkpoint, next: unit.checkpoint.next ?? 0, found: unit.checkpoint.found ?? 0, inserted: unit.checkpoint.inserted ?? 0 };
    if (!cp.plan) {
      cp.plan = await planArea(ov.source, area.bbox);
      cp.release = await ov.source.release();
      await deps.db.system((q) => q.query("update job_units set checkpoint = $2::jsonb, updated_at = now() where id = $1", [unit.id, JSON.stringify(cp)]));
    }
    const match = termMatcher(payload.term ?? payload.text.split(" em ")[0]);
    while (cp.next < cp.plan.length) {
      const st = await deps.db.system((q) => q.query<{ status: string }>("select status from jobs where id = $1", [job.id]));
      if (st[0]?.status !== "em_andamento") throw new JobStopped();
      const records = await readChunk(ov.source, cp.plan[cp.next]);
      const places = records.filter((r) => acceptRecord(r, area, match, { minConfidence: ov.minConfidence })).map(toOverturePlace);
      await deps.db.system(async (q) => {
        let inserted = 0;
        for (const op of places) {
          const place: ProviderPlace = { ...op, neighborhood: null, rating: null, ratingCount: null, hours: null };
          const r = await upsertPlace(q, {
            accountId: job.account_id, providerId: "overture", simulated: false, place, openSource: "overture", skipFields: OVERTURE_SKIP,
            city: { name: payload.cityName, ibge: payload.cityIbge, uf: payload.uf }, uses: deps.placesUses, retention: deps.placesRetention,
          });
          if (r.inserted) inserted++;
        }
        cp.next++;
        cp.found += places.length;
        cp.inserted += inserted;
        await q.query("update job_units set checkpoint = $2::jsonb, updated_at = now() where id = $1", [unit.id, JSON.stringify(cp)]);
        if (inserted) await q.query("update jobs set results_unique = results_unique + $2 where id = $1", [job.id, inserted]);
      });
      if (cp.next < cp.plan.length && Date.now() - started > slice) return { status: "pendente" as const, result: { found: cp.found, inserted: cp.inserted, progress: `${cp.next}/${cp.plan.length}` } };
    }
    return { status: "concluida" as const, result: { found: cp.found, inserted: cp.inserted, chunks: cp.plan.length, release: cp.release } };
  } catch (e) {
    throw wrap(e);
  }
}

const CNPJ_SKIP: LeadField[] = ["location", "rating", "ratingCount", "openingHours", "website", "businessStatus"];

export function cnpjToPlace(r: CnpjRecord): ProviderPlace {
  const city = r.cn;
  const address = [r.e, city, r.uf].filter(Boolean).join(", ") || null;
  const d = `${r.d.slice(0, 4)}-${r.d.slice(4, 6)}-${r.d.slice(6, 8)}`;
  return {
    id: r.c, name: r.n, address, neighborhood: r.b, lat: null, lng: null, businessStatus: "desconhecido",
    mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address ? `${r.n}, ${address}` : r.n)}`,
    phone: r.t[0] ?? null, website: null, rating: null, ratingCount: null, hours: null,
    cnpj: r.c, cnae: r.p, email: r.em, openedAt: d,
  };
}

/**
 * CNPJ: varre o índice local uma vez (com cache) e grava em lotes de 100, cada lote com o checkpoint.
 * Devolve a vez à fila ao estourar a fatia de tempo e renova o lease enquanto trabalha.
 */
async function processCnpj(deps: WorkerDeps, unit: UnitRow, job: JobRow) {
  const cn = deps.cnpj;
  if (!cn) throw new ProviderError("Base do CNPJ indisponível neste computador.", false);
  const payload = unit.payload as unknown as CnpjSearchPayload;
  const started = Date.now();
  const slice = cn.sliceMs ?? 15_000;
  const res = await cn.search(payload);
  const prev = unit.checkpoint;
  const cp = { next: prev.release === res.month ? prev.next ?? 0 : 0, found: res.records.length, inserted: prev.inserted ?? 0, release: res.month };
  while (cp.next < res.records.length) {
    const st = await deps.db.system((q) => q.query<{ status: string }>("select status from jobs where id = $1", [job.id]));
    if (st[0]?.status !== "em_andamento") throw new JobStopped();
    const batch = res.records.slice(cp.next, cp.next + 100);
    await deps.db.system(async (q) => {
      let inserted = 0;
      for (const r of batch) {
        const out = await upsertPlace(q, {
          accountId: job.account_id, providerId: "cnpj", simulated: false, place: cnpjToPlace(r), openSource: "receita", skipFields: CNPJ_SKIP,
          city: { name: r.cn, ibge: r.i, uf: r.uf || null }, uses: deps.placesUses, retention: deps.placesRetention,
        });
        if (out.inserted) inserted++;
      }
      cp.next += batch.length;
      cp.inserted += inserted;
      await q.query(
        `update job_units set checkpoint = $2::jsonb, locked_until = now() + make_interval(secs => ${LEASE_SECONDS}), updated_at = now() where id = $1`,
        [unit.id, JSON.stringify(cp)],
      );
      if (inserted) await q.query("update jobs set results_unique = results_unique + $2 where id = $1", [job.id, inserted]);
    });
    if (cp.next < res.records.length && Date.now() - started > slice) {
      return { status: "pendente" as const, result: { found: cp.found, inserted: cp.inserted, progress: `${cp.next}/${res.records.length}` } };
    }
  }
  return { status: "concluida" as const, result: { found: cp.found, inserted: cp.inserted, release: res.month } };
}

async function processDiscovery(deps: WorkerDeps, unit: UnitRow, job: JobRow) {
  if (job.provider === "overture") return processOverture(deps, unit, job);
  if (job.provider === "cnpj") return processCnpj(deps, unit, job);
  const provider = deps.provider(job.provider);
  const payload = unit.payload as { text: string; cityIbge: string | null; cityName: string | null; uf: string | null; subdivision?: string };
  const cp = { page: unit.checkpoint.page ?? 0, token: unit.checkpoint.token ?? null, found: unit.checkpoint.found ?? 0, inserted: unit.checkpoint.inserted ?? 0 };
  const cost = provider.costPerRequestUsd;

  while (cp.page < MAX_PAGES) {
    await reserveOrStop(deps.db, job.id, cost);
    const call = await deps.db.system((q) =>
      q.query<{ id: string }>(
        "insert into provider_calls(account_id, job_id, unit_id, provider, sku, cost_usd) values ($1, $2, $3, $4, 'text_search', $5) returning id",
        [job.account_id, job.id, unit.id, provider.id, cost],
      ),
    );
    let page;
    try {
      page = await provider.textSearch({ text: payload.text, pageToken: cp.token ?? undefined, seed: unit.unit_key });
    } catch (e) {
      const pe = e instanceof ProviderError ? e : new ProviderError((e as Error).message, true, { uncertain: true });
      await deps.db.system(async (q) => {
        await q.query("update provider_calls set status = $2, http_status = $3, error = $4, finished_at = now() where id = $1", [
          call[0].id, pe.opts.uncertain ? "incerto" : "erro", pe.opts.status ?? null, pe.message.slice(0, 200),
        ]);
        if (pe.opts.uncertain) await q.query("update jobs set spent_usd = least(reserved_usd, spent_usd + $2) where id = $1", [job.id, cost]);
      });
      throw pe;
    }
    await deps.db.system(async (q) => {
      await q.query("update provider_calls set status = 'ok', http_status = 200, finished_at = now() where id = $1", [call[0].id]);
      await q.query("update jobs set spent_usd = least(reserved_usd, spent_usd + $2), updated_at = now() where id = $1", [job.id, cost]);
      let inserted = 0;
      for (const place of page.places) {
        const r = await upsertPlace(q, {
          accountId: job.account_id, providerId: provider.id, simulated: provider.simulated, place,
          city: { name: payload.cityName, ibge: payload.cityIbge, uf: payload.uf }, uses: deps.placesUses, retention: deps.placesRetention,
        });
        if (r.inserted) inserted++;
      }
      cp.page++;
      cp.found += page.places.length;
      cp.inserted += inserted;
      cp.token = page.nextPageToken ?? null;
      // Checkpoint por página, na mesma transação dos leads: retomar não duplica nem reprocessa.
      await q.query("update job_units set checkpoint = $2::jsonb, updated_at = now() where id = $1", [unit.id, JSON.stringify(cp)]);
      if (inserted) await q.query("update jobs set results_unique = results_unique + $2 where id = $1", [job.id, inserted]);
    });
    if (!cp.token) break;
  }

  const hitLimit = cp.found >= provider.maxResultsPerQuery;
  if (hitLimit && !payload.subdivision && payload.cityIbge) {
    const subs = await deps.resolver.subdivisions(payload.cityIbge);
    await deps.db.system(async (q) => {
      for (const s of subs) {
        await q.query(
          `insert into job_units(job_id, account_id, unit_key, payload) values ($1, $2, $3, $4::jsonb) on conflict (job_id, unit_key) do nothing`,
          [job.id, job.account_id, `${unit.unit_key}::sub:${s}`, JSON.stringify({ ...payload, text: payload.text.replace(/ em /, ` em ${s}, `), subdivision: s })],
        );
      }
    });
    return { status: "limite" as const, result: { found: cp.found, inserted: cp.inserted, capped: true, subdivisions: subs.length, partial: subs.length === 0 } };
  }
  return { status: hitLimit ? ("limite" as const) : ("concluida" as const), result: { found: cp.found, inserted: cp.inserted, capped: hitLimit, partial: hitLimit } };
}

async function processMessage(deps: WorkerDeps, unit: UnitRow, job: JobRow) {
  const payload = unit.payload as { leadId: string; channel: Channel; tone: Tone };
  const lead = await deps.db.system((q) =>
    q.query<{ do_not_contact: boolean; business_status: string; score_band: string }>(
      "select do_not_contact, business_status, score_band from leads where id = $1 and account_id = $2",
      [payload.leadId, job.account_id],
    ),
  );
  const l = lead[0];
  if (!l) return { status: "concluida" as const, result: { skipped: "Lead removido" } };
  if (l.do_not_contact) return { status: "concluida" as const, result: { skipped: "Não contatar" } };
  if (l.business_status === "permanentemente_fechado") return { status: "concluida" as const, result: { skipped: "Fechado" } };
  // Reserva para até 2 chamadas (geração + 1 retentativa de validação).
  await reserveOrStop(deps.db, job.id, deps.aiCostPerCallUsd * 2);
  const out = await deps.db.system((q) =>
    generateForLeadCore(q, job.account_id, payload.leadId, payload.channel, payload.tone, { userId: null, generator: deps.generator }),
  );
  if (out.called) {
    await deps.db.system((q) => q.query("update jobs set spent_usd = least(reserved_usd, spent_usd + $2) where id = $1", [job.id, deps.aiCostPerCallUsd]));
  }
  const v = out.version as { id: string; status: string };
  if (v.status === "erro") throw new ProviderError("Geração reprovada na validação", true);
  if (!out.reused) await deps.db.system((q) => q.query("update jobs set results_unique = results_unique + 1 where id = $1", [job.id]));
  return { status: "concluida" as const, result: { versionId: v.id, status: v.status, reused: out.reused } };
}

export async function finalizeJobs(db: Database, jobIds: string[]) {
  if (!jobIds.length) return;
  await db.system((q) =>
    q.query(
      `update jobs j set status = case when exists (select 1 from job_units u where u.job_id = j.id and u.status = 'falhou')
          then 'concluido_com_falhas' else 'concluido' end, finished_at = now(), updated_at = now()
       where j.id = any($1::uuid[]) and j.status in ('aguardando', 'em_andamento')
         and not exists (select 1 from job_units u where u.job_id = j.id and u.status in ('pendente', 'em_andamento'))`,
      ["{" + jobIds.join(",") + "}"],
    ),
  );
}

export async function processUnit(deps: WorkerDeps, unit: UnitRow) {
  const random = deps.random ?? Math.random;
  const jobs = await deps.db.system((q) => q.query<JobRow>("select id, account_id, kind, provider, status from jobs where id = $1", [unit.job_id]));
  const job = jobs[0];
  try {
    const out = job.kind === "descoberta" ? await processDiscovery(deps, unit, job) : await processMessage(deps, unit, job);
    if (out.status === "pendente") {
      // Pausa voluntária com checkpoint salvo: volta à fila sem contar como tentativa.
      await deps.db.system((q) =>
        q.query("update job_units set status = 'pendente', attempts = greatest(0, attempts - 1), locked_until = null, next_run_at = now(), result = $2::jsonb, updated_at = now() where id = $1", [
          unit.id, JSON.stringify(out.result),
        ]),
      );
      return;
    }
    await deps.db.system((q) =>
      q.query("update job_units set status = $2, result = $3::jsonb, locked_until = null, last_error = null, updated_at = now() where id = $1", [
        unit.id, out.status, JSON.stringify(out.result),
      ]),
    );
  } catch (e) {
    if (e instanceof BudgetExceeded) {
      await deps.db.system(async (q) => {
        await q.query("update job_units set status = 'pendente', attempts = greatest(0, attempts - 1), locked_until = null, updated_at = now() where id = $1", [unit.id]);
        await q.query(
          "update jobs set status = 'pausado', pause_reason = 'Pausado antes de ultrapassar o teto de orçamento. Amplie o teto e confirme para continuar.', updated_at = now() where id = $1 and status = 'em_andamento'",
          [job.id],
        );
      });
      return;
    }
    if (e instanceof JobStopped) {
      await deps.db.system((q) =>
        q.query(
          "update job_units set status = case when (select status from jobs where id = $2) = 'cancelado' then 'cancelada' else 'pendente' end, attempts = greatest(0, attempts - 1), locked_until = null, updated_at = now() where id = $1",
          [unit.id, job.id],
        ),
      );
      return;
    }
    const pe = e instanceof ProviderError ? e : new ProviderError((e as Error).message ?? "Erro", false);
    const retry = pe.transient && unit.attempts < unit.max_attempts;
    const delay = backoffMs(unit.attempts, random, pe.opts.retryAfterMs);
    // Mensagem de erro operacional, sem payloads de provedores nem dados pessoais.
    console.error(`[fila] unidade ${unit.id} job ${job.id} tentativa ${unit.attempts}: ${pe.message.slice(0, 160)}${retry ? ` (nova tentativa em ${Math.round(delay / 1000)}s)` : ""}`);
    await deps.db.system((q) =>
      q.query(
        `update job_units set status = $2, last_error = $3, locked_until = null,
           next_run_at = now() + make_interval(secs => $4::double precision), updated_at = now() where id = $1`,
        [unit.id, retry ? "pendente" : "falhou", pe.message.slice(0, 300), delay / 1000],
      ),
    );
  }
}

const FIELD_COLUMNS: Record<string, string[]> = {
  name: [], address: ["address"], neighborhood: ["neighborhood"], location: ["lat", "lng"],
  phone: ["phone_raw", "phone_e164", "phone_is_mobile"], website: ["site_url"], rating: ["rating"], ratingCount: ["rating_count"],
  openingHours: ["opening_hours"], mapsUrl: ["maps_url"],
};
const RESET_TO: Record<string, string> = { site_url: "site_status = 'desconhecido'", business_status: "business_status = 'desconhecido'" };

/**
 * Retenção por campo: apaga do CRM os campos do Places cujo prazo venceu (exceto correções manuais)
 * e evidências expiradas. O place_id permanece (exceção documentada) para reconsulta.
 */
export async function purgeExpiredFields(db: Database, limit = 500) {
  return db.system(async (q) => {
    await q.query("delete from lead_evidence where expires_at is not null and expires_at <= now()");
    const rows = await q.query<{ id: string; account_id: string; field_sources: Record<string, { expiresAt?: string | null; source: string }> }>(
      `select id, account_id, field_sources from leads
       where exists (select 1 from jsonb_each(field_sources) e(k, v) where (v->>'expiresAt') is not null and (v->>'expiresAt')::timestamptz <= now())
       limit $1`,
      [limit],
    );
    for (const r of rows) {
      const sets: string[] = [];
      const fs = { ...r.field_sources };
      for (const [field, src] of Object.entries(r.field_sources)) {
        if (!src.expiresAt || new Date(src.expiresAt) > new Date() || src.source === "manual") continue;
        delete fs[field];
        for (const c of FIELD_COLUMNS[field] ?? []) {
          sets.push(`${c} = null`);
          if (RESET_TO[c]) sets.push(RESET_TO[c]);
        }
        if (field === "businessStatus") sets.push(RESET_TO.business_status);
      }
      await q.query(`update leads set ${[...new Set(sets), "field_sources = $2::jsonb"].join(", ")} where id = $1`, [r.id, JSON.stringify(fs)]);
      await recalcLead(q, r.account_id, r.id);
    }
    return rows.length;
  });
}

export async function runWorker(deps: WorkerDeps, opts: WorkerOptions = {}) {
  const started = Date.now();
  const deadline = opts.deadlineMs ?? 20_000;
  const max = opts.maxUnits ?? 50;
  await recoverStale(deps.db);
  await purgeExpiredFields(deps.db);
  const touched = new Set<string>();
  let processed = 0;
  while (processed < max && Date.now() - started < deadline) {
    const unit = await claimUnit(deps.db, { accountId: opts.accountId, perJobConcurrency: opts.perJobConcurrency ?? 2 });
    if (!unit) break;
    touched.add(unit.job_id);
    await processUnit(deps, unit);
    processed++;
  }
  await finalizeJobs(deps.db, [...touched]);
  return { processed };
}

export async function jobProgress(q: Queryable, jobId: string) {
  const rows = await q.query<{ status: string; n: number; retrying: number }>(
    "select status, count(*)::int as n, count(*) filter (where attempts > 0 and status = 'pendente')::int as retrying from job_units where job_id = $1 group by status",
    [jobId],
  );
  const by: Record<string, number> = {};
  let retrying = 0;
  for (const r of rows) {
    by[r.status] = num(r.n);
    retrying += num(r.retrying);
  }
  return { by, retrying, total: Object.values(by).reduce((a, b) => a + b, 0) };
}
