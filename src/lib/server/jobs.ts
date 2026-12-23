import { z } from "zod";
import { num, type Queryable } from "@/lib/db/types";
import { UFS } from "@/lib/domain/csv-import";
import { estimateDiscovery, estimateGeneration, estimateOpenData, type CostEstimate } from "@/lib/domain/pricing";
import type { RegionResolver } from "@/lib/providers/ibge";
import { jobProgress } from "@/lib/queue/worker";
import { providerAvailability, type ProviderConfig } from "@/lib/queue/providers";
import { AppError, asUser, type Ctx } from "./context";
import { consumeLimit } from "./limits";

export const JOB_STATUS_LABEL: Record<string, string> = {
  aguardando: "Aguardando",
  em_andamento: "Em andamento",
  pausado: "Pausado",
  concluido: "Concluído",
  concluido_com_falhas: "Concluído com falhas",
  cancelado: "Cancelado",
};

export const discoveryParamsSchema = z
  .object({
    provider: z.enum(["google_places", "simulado", "overture", "cnpj"]),
    scope: z.enum(["cidade", "estado", "brasil"]),
    uf: z.enum(UFS).optional(),
    cityIbge: z.string().regex(/^\d{7}$/).optional(),
    cityName: z.string().max(120).optional(),
    term: z.string().trim().min(2, "Informe o termo").max(120).default("hamburgueria"),
    /** Só para o provedor CNPJ. */
    cnaes: z.array(z.string().regex(/^\d{7}$/, "CNAE com 7 dígitos")).max(30).optional(),
    dias: z.coerce.number().int().min(7).max(730).optional(),
    limite: z.coerce.number().int().min(1).max(20000).optional(),
    secundaria: z.boolean().optional(),
  })
  .refine((p) => p.provider !== "cnpj" || (p.cnaes?.length ?? 0) > 0, { message: "Escolha ao menos uma atividade (CNAE)", path: ["cnaes"] })
  .refine((p) => p.scope === "brasil" || !!p.uf, { message: "Selecione a UF", path: ["uf"] })
  .refine((p) => p.scope !== "cidade" || (!!p.cityIbge && !!p.cityName), { message: "Selecione a cidade", path: ["cityIbge"] });
export type DiscoveryParams = z.infer<typeof discoveryParamsSchema>;

export interface PlannedUnit {
  key: string;
  payload: {
    text: string; term: string; cityIbge: string | null; cityName: string | null; uf: string | null;
    cnaes?: string[]; dias?: number; limite?: number; secundaria?: boolean;
  };
}

export async function planDiscovery(p: DiscoveryParams, resolver: RegionResolver): Promise<{ units: PlannedUnit[]; regions: string[] }> {
  const term = p.term.trim();
  const mk = (uf: string, id: string, nome: string): PlannedUnit => ({
    key: `${uf}:${id}`,
    payload: { text: `${term} em ${nome}, ${uf}`, term, cityIbge: id, cityName: nome, uf },
  });
  if (p.provider === "cnpj") {
    // Uma única varredura do índice local cobre a região inteira.
    const where = p.scope === "cidade" ? `${p.cityName}/${p.uf}` : p.scope === "estado" ? `Todo o estado de ${p.uf}` : "Brasil inteiro";
    return {
      units: [{
        key: `cnpj:${p.scope}:${p.uf ?? "BR"}:${p.cityIbge ?? "*"}`,
        payload: {
          text: term, term, cityIbge: p.scope === "cidade" ? p.cityIbge! : null, cityName: p.scope === "cidade" ? p.cityName! : null,
          uf: p.scope === "brasil" ? null : p.uf!, cnaes: p.cnaes, dias: p.dias ?? 90, limite: p.limite ?? 2000, secundaria: p.secundaria ?? false,
        },
      }],
      regions: [where],
    };
  }
  if (p.scope === "cidade") return { units: [mk(p.uf!, p.cityIbge!, p.cityName!)], regions: [`${p.cityName}/${p.uf}`] };
  const ufs = p.scope === "estado" ? [p.uf!] : [...UFS];
  const units: PlannedUnit[] = [];
  for (const uf of ufs) {
    const ms = await resolver.municipios(uf);
    for (const m of ms) units.push(mk(uf, m.id, m.nome));
  }
  if (!units.length) throw new AppError("Não foi possível listar os municípios (IBGE indisponível).", "invalid");
  return { units, regions: p.scope === "estado" ? [`Todas as cidades de ${p.uf} (${units.length})`] : [`Brasil inteiro (${units.length} municípios)`] };
}

export interface JobRuntime {
  providerConfig: ProviderConfig;
  resolver: RegionResolver;
  aiCostPerCallUsd: number;
  /** Prévia da busca no CNPJ (quantas empresas casam com o filtro). */
  cnpjPreview?: (payload: PlannedUnit["payload"]) => Promise<{ total: number; month: string } | null>;
}

function checkScope(p: DiscoveryParams, rt: JobRuntime) {
  const av = providerAvailability(rt.providerConfig).find((a) => a.id === p.provider);
  if (!av) throw new AppError("Provedor indisponível.", "forbidden");
  const s = av.scopes[p.scope];
  if (!s.enabled) throw new AppError(s.reason ?? "Escopo indisponível para este provedor.", "forbidden");
  return av;
}

export async function estimateDiscoveryJob(ctx: Ctx, raw: unknown, rt: JobRuntime) {
  void ctx;
  const parsed = discoveryParamsSchema.safeParse(raw);
  if (!parsed.success) throw new AppError(parsed.error.issues[0].message, "invalid");
  const av = checkScope(parsed.data, rt);
  const plan = await planDiscovery(parsed.data, rt.resolver);
  const estimate = av.free ? estimateOpenData({ areas: plan.units.length, source: parsed.data.provider === "cnpj" ? "cnpj" : "overture" }) : estimateDiscovery({ queries: plan.units.length });
  const preview = parsed.data.provider === "cnpj" && rt.cnpjPreview ? await rt.cnpjPreview(plan.units[0].payload) : null;
  return {
    preview,
    params: parsed.data,
    queries: plan.units.length,
    regions: plan.regions,
    estimate,
    simulated: av.simulated,
    free: av.free,
    requiresConfirmation: parsed.data.scope !== "cidade",
  };
}

export async function createDiscoveryJob(ctx: Ctx, raw: unknown, opts: { capUsd: number; confirmed: boolean }, rt: JobRuntime) {
  const est = await estimateDiscoveryJob(ctx, raw, rt);
  // Dados abertos não têm custo por consulta: o teto fica em zero e nenhuma reserva é feita.
  const capUsd = est.free ? 0 : opts.capUsd;
  if (!est.free && (!(capUsd > 0) || capUsd > 1000)) throw new AppError("Informe um teto de orçamento entre US$ 0,01 e US$ 1.000.", "invalid");
  if (est.requiresConfirmation && !opts.confirmed) throw new AppError("Confirme a busca estadual/nacional antes de executar.", "invalid");
  await consumeLimit(ctx, "descoberta");
  const plan = await planDiscovery(est.params, rt.resolver);
  return asUser(ctx, async (q) => {
    const job = await q.query<{ id: string }>(
      `insert into jobs(account_id, kind, provider, params, estimate, budget_cap_usd, confirmed_at, created_by)
       values ($1, 'descoberta', $2, $3::jsonb, $4::jsonb, $5, $6, $7) returning id`,
      [ctx.accountId, est.params.provider, JSON.stringify({ ...est.params, regions: est.regions, queries: est.queries }), JSON.stringify(est.estimate), capUsd,
        opts.confirmed ? new Date().toISOString() : null, ctx.userId],
    );
    await insertUnits(q, job[0].id, ctx.accountId, plan.units.map((u) => ({ key: u.key, payload: u.payload })));
    return job[0].id;
  });
}

async function insertUnits(q: Queryable, jobId: string, accountId: string, units: { key: string; payload: unknown }[]) {
  for (let i = 0; i < units.length; i += 500) {
    const chunk = units.slice(i, i + 500);
    await q.query(
      `insert into job_units(job_id, account_id, unit_key, payload)
       select $1, $2, x->>'key', x->'payload' from jsonb_array_elements($3::jsonb) x
       on conflict (job_id, unit_key) do nothing`,
      [jobId, accountId, JSON.stringify(chunk)],
    );
  }
}

export const messageJobSchema = z.object({
  channel: z.enum(["whatsapp", "instagram", "ligacao"]),
  tone: z.enum(["amigavel", "direto", "premium"]),
});

/** Leads elegíveis: quentes, não fechados e sem "Não contatar". */
export async function eligibleHotLeads(q: Queryable, accountId: string) {
  return q.query<{ id: string }>(
    "select id from leads where account_id = $1 and score_band = 'quente' and not do_not_contact and business_status <> 'permanentemente_fechado' order by score desc limit 1000",
    [accountId],
  );
}

export async function estimateMessageJob(ctx: Ctx, rt: JobRuntime): Promise<{ leads: number; estimate: CostEstimate }> {
  const leads = await asUser(ctx, (q) => eligibleHotLeads(q, ctx.accountId));
  return { leads: leads.length, estimate: estimateGeneration(leads.length, rt.aiCostPerCallUsd) };
}

export async function createMessageJob(ctx: Ctx, raw: unknown, capUsd: number, rt: JobRuntime) {
  const p = messageJobSchema.safeParse(raw);
  if (!p.success) throw new AppError("Canal ou tom inválido", "invalid");
  if (!(capUsd > 0) || capUsd > 1000) throw new AppError("Informe um teto de orçamento válido.", "invalid");
  return asUser(ctx, async (q) => {
    const leads = await eligibleHotLeads(q, ctx.accountId);
    if (!leads.length) throw new AppError("Nenhum lead quente elegível (sem Não contatar).", "invalid");
    const est = estimateGeneration(leads.length, rt.aiCostPerCallUsd);
    const job = await q.query<{ id: string }>(
      `insert into jobs(account_id, kind, provider, params, estimate, budget_cap_usd, created_by)
       values ($1, 'mensagens', 'anthropic', $2::jsonb, $3::jsonb, $4, $5) returning id`,
      [ctx.accountId, JSON.stringify({ ...p.data, leads: leads.length }), JSON.stringify(est), capUsd, ctx.userId],
    );
    await insertUnits(q, job[0].id, ctx.accountId, leads.map((l) => ({ key: `lead:${l.id}`, payload: { leadId: l.id, ...p.data } })));
    return job[0].id;
  });
}

export async function controlJob(ctx: Ctx, jobId: string, action: "pausar" | "retomar" | "cancelar" | "ampliar", opts: { capUsd?: number; confirmed?: boolean } = {}) {
  return asUser(ctx, async (q) => {
    const rows = await q.query<{ status: string; budget_cap_usd: number; reserved_usd: number }>(
      "select status, budget_cap_usd, reserved_usd from jobs where id = $1 and account_id = $2 for update",
      [jobId, ctx.accountId],
    );
    const job = rows[0];
    if (!job) throw new AppError("Job não encontrado", "not_found");
    const done = ["concluido", "concluido_com_falhas", "cancelado"].includes(job.status);
    if (action === "pausar") {
      if (done) throw new AppError("Job já finalizado", "conflict");
      await q.query("update jobs set status = 'pausado', pause_reason = 'Pausado pelo usuário', updated_at = now() where id = $1", [jobId]);
    } else if (action === "retomar") {
      if (job.status !== "pausado") throw new AppError("Só é possível retomar um job pausado", "conflict");
      if (num(job.budget_cap_usd) > 0 && num(job.reserved_usd) >= num(job.budget_cap_usd)) throw new AppError("Teto atingido: amplie o orçamento para continuar.", "conflict");
      await q.query("update jobs set status = 'aguardando', pause_reason = null, updated_at = now() where id = $1", [jobId]);
    } else if (action === "cancelar") {
      if (done) throw new AppError("Job já finalizado", "conflict");
      // Resultados já concluídos são preservados; só as unidades pendentes são canceladas.
      await q.query("update jobs set status = 'cancelado', finished_at = now(), updated_at = now() where id = $1", [jobId]);
      await q.query("update job_units set status = 'cancelada', updated_at = now() where job_id = $1 and status = 'pendente'", [jobId]);
    } else if (action === "ampliar") {
      const cap = opts.capUsd ?? 0;
      if (!opts.confirmed) throw new AppError("Confirme a ampliação do teto.", "invalid");
      if (!(cap > num(job.budget_cap_usd)) || cap > 1000) throw new AppError("O novo teto precisa ser maior que o atual (máx. US$ 1.000).", "invalid");
      if (done) throw new AppError("Job já finalizado", "conflict");
      await q.query(
        "update jobs set budget_cap_usd = $2, confirmed_at = now(), status = case when status = 'pausado' then 'aguardando' else status end, pause_reason = null, updated_at = now() where id = $1",
        [jobId, cap],
      );
    }
  });
}

export async function listJobs(ctx: Ctx) {
  return asUser(ctx, (q) => q.query("select * from jobs where account_id = $1 order by created_at desc limit 50", [ctx.accountId]));
}

export async function getJob(ctx: Ctx, jobId: string) {
  if (!z.string().uuid().safeParse(jobId).success) throw new AppError("Job não encontrado", "not_found");
  return asUser(ctx, async (q) => {
    const rows = await q.query("select * from jobs where id = $1 and account_id = $2", [jobId, ctx.accountId]);
    if (!rows[0]) throw new AppError("Job não encontrado", "not_found");
    const progress = await jobProgress(q, jobId);
    const failures = await q.query(
      "select unit_key, status, attempts, last_error, next_run_at from job_units where job_id = $1 and (status = 'falhou' or (status = 'pendente' and attempts > 0)) order by updated_at desc limit 20",
      [jobId],
    );
    const capped = await q.query("select unit_key, result from job_units where job_id = $1 and status = 'limite' order by updated_at desc limit 20", [jobId]);
    const calls = await q.query<{ status: string; n: number; usd: number }>(
      "select status, count(*)::int as n, coalesce(sum(cost_usd), 0) as usd from provider_calls where job_id = $1 group by status",
      [jobId],
    );
    return { job: rows[0], progress, failures, capped, calls: calls.map((c) => ({ ...c, n: num(c.n), usd: num(c.usd) })) };
  });
}
