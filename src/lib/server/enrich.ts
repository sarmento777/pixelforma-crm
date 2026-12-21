import { pgArray } from "@/lib/db/types";
import { ownDataSource } from "@/lib/domain/provenance";
import { canonicalInstagramProfile } from "@/lib/domain/urls";
import { extractInstagramLinks, safeFetchText, type SafeFetchOptions } from "@/lib/domain/safe-fetch";
import type { DiscoveryProvider, PlaceReview } from "@/lib/providers/places";
import { AppError, asUser, type Ctx } from "./context";
import { normalizeLead, recalcLead } from "./leads";
import { consumeLimit } from "./limits";

/**
 * Procura link de perfil do Instagram no site oficial do lead (página pública), no servidor,
 * com proteção contra SSRF. Em falha, o campo continua editável.
 */
export async function findInstagramOnSite(ctx: Ctx, leadId: string, fetchOpts: SafeFetchOptions = {}) {
  const lead = await asUser(ctx, async (q) => {
    const r = await q.query("select * from leads where id = $1 and account_id = $2", [leadId, ctx.accountId]);
    if (!r[0]) throw new AppError("Lead não encontrado", "not_found");
    return normalizeLead(r[0]);
  });
  if (lead.site_status !== "site_proprio" || !lead.site_url) throw new AppError("O lead não tem site próprio cadastrado.", "invalid");
  await consumeLimit(ctx, "enriquecimento");
  let html: string;
  try {
    html = (await safeFetchText(lead.site_url, fetchOpts)).text;
  } catch (e) {
    return { found: null, error: `Não foi possível ler o site: ${(e as Error).message}` };
  }
  const profile = extractInstagramLinks(html).map(canonicalInstagramProfile).find(Boolean) ?? null;
  if (!profile) return { found: null, error: "Nenhum perfil do Instagram encontrado no site." };
  if (lead.manual_overrides.includes("instagram_url") && lead.instagram_url) return { found: profile, error: null, kept: true };
  await asUser(ctx, async (q) => {
    await q.query(
      `update leads set instagram_url = $3, field_sources = field_sources || jsonb_build_object('instagram', $4::jsonb)
       where id = $1 and account_id = $2`,
      [leadId, ctx.accountId, profile, JSON.stringify({ ...ownDataSource("site_oficial"), source: "site_oficial" })],
    );
    await q.query("insert into interactions(account_id, lead_id, kind, note, created_by) values ($1, $2, 'edicao', $3, $4)", [
      ctx.accountId, leadId, `Instagram identificado no site oficial: ${profile}`, ctx.userId,
    ]);
  });
  return { found: profile, error: null };
}

/**
 * Avaliações sob demanda. Ordem: relevância (padrão do Places). Só persiste como evidência quando
 * a retenção é autorizada; caso contrário, retorna apenas para exibição com atribuição.
 */
export async function loadReviews(ctx: Ctx, leadId: string, provider: DiscoveryProvider, uses: string[], contentDays: number) {
  const lead = await asUser(ctx, async (q) => {
    const r = await q.query("select * from leads where id = $1 and account_id = $2", [leadId, ctx.accountId]);
    if (!r[0]) throw new AppError("Lead não encontrado", "not_found");
    return normalizeLead(r[0]);
  });
  if (!lead.external_id || lead.provider !== provider.id || !provider.reviews) throw new AppError("Avaliações indisponíveis para a origem deste lead.", "invalid");
  await consumeLimit(ctx, "enriquecimento");
  const { reviews } = await provider.reviews(lead.external_id);
  const canStore = provider.simulated || (uses.includes("retencao") && contentDays > 0);
  const evUses = provider.simulated ? ["exibicao", "retencao", "exportacao", "score", "ia"] : ["exibicao", ...(canStore ? ["retencao"] : []), ...(uses.includes("ia") ? ["ia"] : [])];
  if (canStore) {
    await asUser(ctx, async (q) => {
      await q.query("delete from lead_evidence where lead_id = $1 and account_id = $2 and kind = 'avaliacao' and source = $3", [leadId, ctx.accountId, provider.id]);
      let i = 0;
      for (const r of reviews.slice(0, 5)) {
        if (!r.text) continue;
        await q.query(
          `insert into lead_evidence(account_id, lead_id, kind, source, body, rating, author_label, published_label, uses, position, expires_at)
           values ($1, $2, 'avaliacao', $3, $4, $5, $6, $7, $8::text[], $9, $10)`,
          [ctx.accountId, leadId, provider.id, r.text.slice(0, 2000), r.rating, r.author, r.relativeTime, pgArray(evUses), i++,
            provider.simulated ? null : new Date(Date.now() + contentDays * 86400_000).toISOString()],
        );
      }
      await recalcLead(q, ctx.accountId, leadId);
    });
  }
  return { reviews: reviews as PlaceReview[], stored: canStore, order: "relevância" };
}

export async function addManualEvidence(ctx: Ctx, leadId: string, body: string, rating: number | null) {
  const text = body.trim();
  if (!text || text.length > 2000) throw new AppError("Evidência vazia ou longa demais", "invalid");
  return asUser(ctx, async (q) => {
    const count = await q.query<{ n: number }>("select count(*)::int as n from lead_evidence where lead_id = $1 and account_id = $2", [leadId, ctx.accountId]);
    if (Number(count[0]?.n) >= 5) throw new AppError("Máximo de 5 evidências por lead.", "invalid");
    const r = await q.query(
      `insert into lead_evidence(account_id, lead_id, kind, source, body, rating, uses, position)
       select $1, id, 'manual', 'manual', $3, $4, $5::text[], $6 from leads where id = $2 and account_id = $1 returning id`,
      [ctx.accountId, leadId, text, rating, pgArray(["exibicao", "retencao", "exportacao", "score", "ia"]), Number(count[0]?.n ?? 0)],
    );
    if (!r[0]) throw new AppError("Lead não encontrado", "not_found");
  });
}

export async function removeEvidence(ctx: Ctx, evidenceId: string) {
  await asUser(ctx, (q) => q.query("delete from lead_evidence where id = $1 and account_id = $2", [evidenceId, ctx.accountId]));
}
