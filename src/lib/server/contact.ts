import { z } from "zod";
import { waMeUrl } from "@/lib/domain/phone";
import { AppError, asUser, type Ctx } from "./context";
import { normalizeLead, type LeadRow } from "./leads";

export const OUTCOMES = {
  sem_resposta: "Sem resposta",
  respondeu_interessado: "Respondeu — interessado",
  respondeu_sem_interesse: "Respondeu — sem interesse",
  pediu_para_nao_contatar: "Pediu para não ser contatado",
  numero_errado: "Número/perfil errado",
  ligacao_atendida: "Ligação atendida",
  ligacao_nao_atendida: "Ligação não atendida",
  outro: "Outro",
} as const;
export type Outcome = keyof typeof OUTCOMES;

/** Motivos que impedem ações de abordagem. Abrir o Maps não é abordagem. */
export function contactBlockers(lead: LeadRow, channel: "whatsapp" | "instagram" | "ligacao"): string[] {
  const b: string[] = [];
  if (lead.do_not_contact) b.push("Lead marcado como Não contatar.");
  if (lead.business_status === "permanentemente_fechado") b.push("Negócio permanentemente fechado.");
  if (channel === "whatsapp") {
    if (!lead.phone_e164) b.push("Sem telefone normalizado.");
    if (lead.whatsapp_consent !== "autorizado") b.push("Sem autorização registrada para abordagem por WhatsApp Business.");
    if (lead.whatsapp_status === "nao_whatsapp") b.push("Número sem WhatsApp.");
  }
  if (channel === "instagram" && !lead.instagram_url) b.push("Sem perfil do Instagram.");
  if (channel === "ligacao" && !lead.phone_e164) b.push("Sem telefone normalizado.");
  return b;
}

async function loadLead(q: import("@/lib/db/types").Queryable, ctx: Ctx, id: string) {
  const rows = await q.query("select * from leads where id = $1 and account_id = $2", [id, ctx.accountId]);
  if (!rows[0]) throw new AppError("Lead não encontrado", "not_found");
  return normalizeLead(rows[0]);
}

/**
 * Abre um canal. Registra "canal aberto" — NÃO registra envio e NÃO muda a etapa do pipeline.
 */
export async function openChannel(ctx: Ctx, leadId: string, channel: "whatsapp" | "instagram" | "ligacao", versionId?: string | null) {
  return asUser(ctx, async (q) => {
    const lead = await loadLead(q, ctx, leadId);
    const blockers = contactBlockers(lead, channel);
    if (blockers.length) throw new AppError(blockers.join(" "), "blocked");
    let text = "";
    if (versionId) {
      const v = await q.query<{ body: string | null }>("select body from message_versions where id = $1 and lead_id = $2 and account_id = $3", [versionId, leadId, ctx.accountId]);
      text = v[0]?.body ?? "";
    }
    const url =
      channel === "whatsapp" ? waMeUrl(lead.phone_e164!, text) : channel === "instagram" ? lead.instagram_url! : `tel:${lead.phone_e164}`;
    await q.query(
      "insert into interactions(account_id, lead_id, kind, channel, message_version_id, note, created_by) values ($1, $2, $3, $4, $5, $6, $7)",
      [ctx.accountId, leadId, channel === "ligacao" ? "tentativa_ligacao" : "canal_aberto", channel, versionId ?? null,
        channel === "ligacao" ? "Ligação iniciada pelo CRM" : "Canal aberto (envio não confirmado)", ctx.userId],
    );
    return { url, text };
  });
}

/** Confirmação manual do envio: salva canal, data e a versão exata do texto. */
export async function confirmSent(ctx: Ctx, leadId: string, versionId: string, channel: "whatsapp" | "instagram", sentAt?: string) {
  const when = sentAt ? new Date(sentAt) : new Date();
  if (Number.isNaN(when.getTime())) throw new AppError("Data inválida", "invalid");
  return asUser(ctx, async (q) => {
    const lead = await loadLead(q, ctx, leadId);
    if (lead.do_not_contact) throw new AppError("Lead marcado como Não contatar.", "blocked");
    const v = await q.query<{ body: string | null; channel: string }>(
      "select body, channel from message_versions where id = $1 and lead_id = $2 and account_id = $3",
      [versionId, leadId, ctx.accountId],
    );
    if (!v[0]?.body) throw new AppError("Versão da mensagem não encontrada", "not_found");
    await q.query(
      `insert into interactions(account_id, lead_id, kind, channel, message_version_id, body_snapshot, occurred_at, note, created_by)
       values ($1, $2, 'envio_confirmado', $3, $4, $5, $6, 'Envio confirmado manualmente', $7)`,
      [ctx.accountId, leadId, channel, versionId, v[0].body, when.toISOString(), ctx.userId],
    );
    return { suggestStage: lead.stage === "novo" ? ("contatado" as const) : null };
  });
}

export async function recordOutcome(ctx: Ctx, leadId: string, outcome: string, note?: string, channel?: string) {
  const o = z.enum(Object.keys(OUTCOMES) as [Outcome, ...Outcome[]]).safeParse(outcome);
  if (!o.success) throw new AppError("Resultado inválido", "invalid");
  await asUser(ctx, async (q) => {
    await loadLead(q, ctx, leadId);
    await q.query(
      "insert into interactions(account_id, lead_id, kind, channel, outcome, note, created_by) values ($1, $2, 'resultado', $3, $4, $5, $6)",
      [ctx.accountId, leadId, channel ?? null, o.data, note ?? null, ctx.userId],
    );
  });
  if (o.data === "pediu_para_nao_contatar") {
    const { setDoNotContact } = await import("./leads");
    await setDoNotContact(ctx, leadId, true, "Pediu para não ser contatado");
  }
}
