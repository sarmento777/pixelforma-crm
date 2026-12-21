import { z } from "zod";
import { pgArray, type Queryable } from "@/lib/db/types";
import { buildFacts, CHANNELS, TONES, type Channel, type EvidenceForAi, type Tone } from "@/lib/ai/facts";
import { anthropicGenerator, generateApproach, inputHash, loadSystemPrompt, simulatedGenerator, type Generator } from "@/lib/ai/generate";
import { CHANNEL_LIMITS } from "@/lib/ai/validate";
import { AppError, asUser, type Ctx } from "./context";
import { normalizeLead } from "./leads";
import { consumeLimit } from "./limits";

let override: Generator | null = null;
/** Testes podem injetar um gerador. */
export function setGeneratorForTests(g: Generator | null) {
  override = g;
}

export async function getGenerator(): Promise<Generator> {
  if (override) return override;
  const { getEnv } = await import("@/lib/env");
  const env = getEnv();
  return env.anthropicKey ? anthropicGenerator(env.anthropicKey, env.anthropicModel) : simulatedGenerator();
}

async function loadInputs(q: Queryable, accountId: string, leadId: string) {
  const rows = await q.query("select * from leads where id = $1 and account_id = $2", [leadId, accountId]);
  if (!rows[0]) throw new AppError("Lead não encontrado", "not_found");
  const lead = normalizeLead(rows[0]);
  const ev = await q.query<{ id: string; kind: string; source: string; body: string; rating: number | null; uses: string[]; expires_at: string | null }>(
    "select id, kind, source, body, rating, uses, expires_at from lead_evidence where lead_id = $1 and account_id = $2 order by position, created_at limit 5",
    [leadId, accountId],
  );
  const evidence: EvidenceForAi[] = ev.map((e) => ({ ...e, expires_at: e.expires_at ? new Date(e.expires_at).toISOString() : null }));
  return { lead, evidence };
}

export interface GenerateOptions {
  force?: boolean;
  userId: string | null;
  generator?: Generator;
}

/** Núcleo compartilhado entre a ficha (usuário) e o lote (fila). */
export async function generateForLeadCore(q: Queryable, accountId: string, leadId: string, channel: Channel, tone: Tone, opts: GenerateOptions) {
  if (!CHANNELS.includes(channel) || !TONES.includes(tone)) throw new AppError("Canal ou tom inválido", "invalid");
  const { lead, evidence } = await loadInputs(q, accountId, leadId);
  if (lead.do_not_contact) throw new AppError("Lead marcado como Não contatar: abordagens bloqueadas.", "blocked");
  if (lead.business_status === "permanentemente_fechado") throw new AppError("Negócio permanentemente fechado.", "blocked");
  const gen = opts.generator ?? (await getGenerator());
  const prompt = loadSystemPrompt();
  const { facts } = buildFacts(lead, evidence);
  const hash = inputHash({ facts, channel, tone, promptVersion: prompt.version, model: gen.model, name: lead.name });

  if (!opts.force) {
    const existing = await q.query(
      "select * from message_versions where account_id = $1 and lead_id = $2 and input_hash = $3 and status in ('gerado','dados_insuficientes') order by created_at desc limit 1",
      [accountId, leadId, hash],
    );
    if (existing[0]) return { version: existing[0], reused: true, called: false };
  }

  const result = await generateApproach(gen, lead, evidence, channel, tone);
  const called = result.status !== "dados_insuficientes" || result.evidenceIds.length > 0;
  const row = await insertVersion(q, accountId, leadId, {
    channel, tone, status: result.status, diagnosis: result.diagnosis, body: result.body, evidenceIds: result.evidenceIds,
    missing: result.missing, inputHash: result.inputHash, promptVersion: result.promptVersion, model: result.model,
    simulated: result.simulated, error: result.error ?? null, createdBy: opts.userId, parentId: null,
  });
  return { version: row, reused: false, called, facts: result.facts };
}

async function insertVersion(
  q: Queryable,
  accountId: string,
  leadId: string,
  v: {
    channel: Channel; tone: Tone; status: string; diagnosis: unknown; body: string; evidenceIds: string[]; missing: string[];
    inputHash: string | null; promptVersion: string | null; model: string | null; simulated: boolean; error: string | null;
    createdBy: string | null; parentId: string | null;
  },
) {
  const rows = await q.query(
    `insert into message_versions(account_id, lead_id, channel, tone, version, status, diagnosis, body, evidence_ids, missing,
       input_hash, prompt_version, model, simulated, error, created_by, parent_id)
     values ($1, $2, $3, $4,
       (select coalesce(max(version), 0) + 1 from message_versions where lead_id = $2 and channel = $3),
       $5, $6::jsonb, $7, $8::text[], $9::text[], $10, $11, $12, $13, $14, $15, $16)
     returning *`,
    [
      accountId, leadId, v.channel, v.tone, v.status, v.diagnosis ? JSON.stringify(v.diagnosis) : null, v.body || null,
      pgArray(v.evidenceIds), pgArray(v.missing), v.inputHash, v.promptVersion, v.model, v.simulated, v.error, v.createdBy, v.parentId,
    ],
  );
  return rows[0];
}

export async function generateMessage(ctx: Ctx, leadId: string, channel: Channel, tone: Tone, force = false) {
  const gen = await getGenerator();
  if (!gen.simulated) await consumeLimit(ctx, "geracao");
  return asUser(ctx, (q) => generateForLeadCore(q, ctx.accountId, leadId, channel, tone, { force, userId: ctx.userId, generator: gen }));
}

/** Edição manual cria nova versão (histórico preservado). */
export async function saveEditedVersion(ctx: Ctx, versionId: string, body: string) {
  const b = z.string().trim().min(1, "Mensagem vazia").max(1500).safeParse(body);
  if (!b.success) throw new AppError(b.error.issues[0].message, "invalid");
  return asUser(ctx, async (q) => {
    const cur = await q.query<{ lead_id: string; channel: Channel; tone: Tone; diagnosis: unknown; evidence_ids: string[] }>(
      "select lead_id, channel, tone, diagnosis, evidence_ids from message_versions where id = $1 and account_id = $2",
      [versionId, ctx.accountId],
    );
    if (!cur[0]) throw new AppError("Versão não encontrada", "not_found");
    const lim = CHANNEL_LIMITS[cur[0].channel];
    if (b.data.length > lim.maxChars) throw new AppError(`Limite do canal: ${lim.maxChars} caracteres (atual: ${b.data.length}).`, "invalid");
    const lead = await q.query<{ do_not_contact: boolean }>("select do_not_contact from leads where id = $1 and account_id = $2", [cur[0].lead_id, ctx.accountId]);
    if (lead[0]?.do_not_contact) throw new AppError("Lead marcado como Não contatar.", "blocked");
    return insertVersion(q, ctx.accountId, cur[0].lead_id, {
      channel: cur[0].channel, tone: cur[0].tone, status: "editado", diagnosis: cur[0].diagnosis, body: b.data,
      evidenceIds: cur[0].evidence_ids ?? [], missing: [], inputHash: null, promptVersion: null, model: null, simulated: false,
      error: null, createdBy: ctx.userId, parentId: versionId,
    });
  });
}
