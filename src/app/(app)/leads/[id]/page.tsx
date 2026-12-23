import { providerLabel } from "@/lib/domain/provider-labels";
import { formatCnae, formatCnpj } from "@/lib/cnpj/parse";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { getEnv } from "@/lib/env";
import { AppError } from "@/lib/server/context";
import { requireCtx } from "@/lib/server/session";
import { getLeadDetail } from "@/lib/server/leads";
import { getSettings } from "@/lib/server/settings";
import { contactBlockers } from "@/lib/server/contact";
import { buildFacts } from "@/lib/ai/facts";
import { SOURCE_LABEL, isExpired, type FieldSource, type LeadField } from "@/lib/domain/provenance";
import { formatBrPhone } from "@/lib/domain/phone";
import { Badge, Card, CardHeader } from "@/components/ui";
import { BandBadge, SITE_LABEL, STATUS_LABEL, StatusBadge, WA_LABEL } from "@/components/labels";
import { providerConfig } from "@/lib/server/runtime";
import { providerAvailability } from "@/lib/queue/providers";
import { ApproachPanel, ContactPanel, DncPanel, EditLeadButton, EvidencePanel, FollowupPanel, NotesPanel, StageSelect, type VersionView } from "./lead-client";

const fmtDate = (s: string | null | undefined) => (s ? new Date(s).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");

function SourceTag({ src }: { src?: FieldSource }) {
  if (!src) return null;
  const expired = isExpired(src);
  return (
    <span className="text-[11px] text-faint" title={`Usos: ${src.uses.join(", ") || "nenhum"}${src.expiresAt ? ` · expira ${fmtDate(src.expiresAt)}` : ""}`}>
      {SOURCE_LABEL[src.source]} · {new Date(src.checkedAt).toLocaleDateString("pt-BR")}
      {expired ? " · expirado" : ""}
    </span>
  );
}

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireCtx();
  let detail;
  try {
    detail = await getLeadDetail(ctx, id);
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  }
  const settings = await getSettings(ctx);
  const env = getEnv();
  const { lead, evidence, interactions, versions } = detail;
  const fs = lead.field_sources;

  const evForAi = evidence.map((e) => ({ id: e.id as string, kind: e.kind as string, source: e.source as string, body: e.body as string, rating: (e.rating as number) ?? null, uses: e.uses as string[], expires_at: e.expires_at ? new Date(e.expires_at as string).toISOString() : null }));
  const { facts } = buildFacts(lead, evForAi);
  const versionViews: VersionView[] = versions.map((v) => ({
    id: v.id as string, channel: v.channel as VersionView["channel"], tone: v.tone as VersionView["tone"], version: Number(v.version), status: v.status as string,
    body: (v.body as string) ?? "", diagnosis: (v.diagnosis as VersionView["diagnosis"]) ?? null, evidenceIds: (v.evidence_ids as string[]) ?? [],
    missing: (v.missing as string[]) ?? [], simulated: !!v.simulated, model: (v.model as string) ?? null, createdAt: new Date(v.created_at as string).toISOString(), error: (v.error as string) ?? null,
  }));
  const blockers = {
    whatsapp: contactBlockers(lead, "whatsapp"),
    instagram: contactBlockers(lead, "instagram"),
    ligacao: contactBlockers(lead, "ligacao"),
  };
  const reviewsProvider = providerAvailability(providerConfig()).find((p) => p.id === lead.provider && (p.id === "google_places" || p.id === "simulado"));
  const canLoadReviews = !!lead.external_id && !!reviewsProvider;

  const rows: { label: string; value: React.ReactNode; field?: LeadField }[] = [
    { label: "Endereço", value: lead.address ?? <span className="text-faint">Desconhecido</span>, field: "address" },
    { label: "Bairro / cidade", value: [lead.neighborhood, lead.city, lead.uf].filter(Boolean).join(" · ") || <span className="text-faint">Desconhecido</span>, field: "city" },
    { label: "Código IBGE", value: lead.city_ibge ?? <span className="text-faint">—</span> },
    { label: "Telefone", value: lead.phone_e164 ? <span>{formatBrPhone(lead.phone_e164)} <span className="text-faint">({lead.phone_is_mobile ? "celular" : lead.phone_is_mobile === false ? "fixo" : "tipo desconhecido"})</span></span> : lead.phone_raw ? <span>{lead.phone_raw} <span className="text-danger">(não normalizado)</span></span> : <span className="text-faint">Desconhecido</span>, field: "phone" },
    { label: "WhatsApp", value: <span>{WA_LABEL[lead.whatsapp_status]} · autorização: {lead.whatsapp_consent === "autorizado" ? "registrada" : lead.whatsapp_consent === "recusado" ? "recusada" : "não registrada"}</span> },
    { label: "Nota", value: lead.rating !== null ? `${lead.rating.toLocaleString("pt-BR")} ★` : <span className="text-faint">Desconhecida</span>, field: "rating" },
    { label: "Avaliações", value: lead.rating_count ?? <span className="text-faint">Desconhecido</span>, field: "ratingCount" },
    { label: "Presença online", value: <span>{SITE_LABEL[lead.site_status]}{lead.site_url ? <> · <a className="text-accent hover:underline" href={lead.site_url} target="_blank" rel="noopener noreferrer nofollow">{new URL(lead.site_url).hostname}</a></> : null}</span>, field: "website" },
    { label: "Instagram", value: lead.instagram_url ? <a className="text-accent hover:underline" href={lead.instagram_url} target="_blank" rel="noopener noreferrer nofollow">{lead.instagram_url.replace("https://www.instagram.com/", "@").replace(/\/$/, "")}</a> : <span className="text-faint">Não informado</span>, field: "instagram" },
    { label: "Horário", value: lead.opening_hours ?? <span className="text-faint">Desconhecido</span>, field: "openingHours" },
    { label: "Situação", value: STATUS_LABEL[lead.business_status], field: "businessStatus" },
    ...(lead.cnpj || lead.opened_at || lead.email
      ? [
          { label: "CNPJ", value: lead.cnpj ? <span>{formatCnpj(lead.cnpj)}{lead.cnae ? <span className="text-faint"> · CNAE {formatCnae(lead.cnae)}</span> : null}</span> : <span className="text-faint">—</span>, field: "cnpj" as LeadField },
          { label: "Aberta em", value: lead.opened_at ? new Date(`${lead.opened_at}T12:00:00Z`).toLocaleDateString("pt-BR", { timeZone: "UTC" }) : <span className="text-faint">Desconhecido</span>, field: "openedAt" as LeadField },
          { label: "E-mail", value: lead.email ? <a className="text-accent hover:underline" href={`mailto:${lead.email}`}>{lead.email}</a> : <span className="text-faint">Não informado</span>, field: "email" as LeadField },
        ]
      : []),
    { label: "Origem", value: <span>{lead.provider === "simulado" ? "Provedor simulado" : providerLabel(lead.provider)}{lead.external_id ? <span className="text-faint"> · ID {lead.external_id}</span> : null}</span> },
  ];

  return (
    <div className="space-y-4">
      <Link href="/leads" className="inline-flex items-center gap-1 text-[12.5px] text-muted hover:text-fg"><ChevronLeft className="size-3.5" /> Leads</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[20px] font-semibold tracking-tight">{lead.name}</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
            <BandBadge band={lead.score_band} score={lead.score} />
            <StatusBadge status={lead.business_status} />
            {lead.do_not_contact ? <Badge tone="danger">Não contatar</Badge> : null}
            {lead.provider === "simulado" ? <Badge tone="info">Dados simulados</Badge> : null}
            <span>{[lead.neighborhood, lead.city, lead.uf].filter(Boolean).join(" · ")}</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <StageSelect leadId={lead.id} stage={lead.stage} />
          <EditLeadButton lead={lead} />
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        {/* No celular, contato e follow-up vêm primeiro */}
        <div className="order-2 space-y-4 xl:order-1">
          <Card>
            <CardHeader title="Dados e verificação" description="Origem e data de cada campo. Campos ausentes aparecem como desconhecidos." />
            <dl className="divide-y divide-border">
              {rows.map((r) => (
                <div key={r.label} className="grid grid-cols-[120px_1fr] gap-3 px-4 py-2">
                  <dt className="text-[12px] text-muted">{r.label}</dt>
                  <dd className="min-w-0 break-words">
                    {r.value}
                    {r.field ? <div><SourceTag src={fs[r.field]} />{fs[r.field]?.source === "manual" && lead.provider !== "manual" ? <span className="text-[11px] text-accent"> · corrigido manualmente</span> : null}</div> : null}
                  </dd>
                </div>
              ))}
            </dl>
          </Card>

          <Card>
            <CardHeader title="Score explicado" description={`round(100 × pontos ÷ máximo). Faixas: Quente ≥ ${settings.score.bands.hotMin}, Morno ≥ ${settings.score.bands.warmMin}.`} />
            <table className="w-full text-[13px]">
              <caption className="sr-only">Contribuição de cada regra para o score</caption>
              <tbody className="divide-y divide-border">
                {lead.score_reasons.map((r, i) => (
                  <tr key={i}>
                    <td className="px-4 py-2">
                      <p>{r.label}</p>
                      <p className="text-[11.5px] text-muted">{r.detail}</p>
                    </td>
                    <td className="px-4 py-2 text-right">
                      <Badge tone={r.state === "aplicada" && r.points > 0 ? "ok" : r.state === "desconhecido" ? "neutral" : "neutral"}>
                        {r.state === "desconhecido" ? "desconhecido · 0" : `+${r.points}`}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-border">
                  <td className="px-4 py-2 font-medium">Total</td>
                  <td className="px-4 py-2 text-right"><BandBadge band={lead.score_band} score={lead.score} /></td>
                </tr>
              </tfoot>
            </table>
          </Card>

          <EvidencePanel
            leadId={lead.id}
            provider={lead.provider}
            canLoadReviews={canLoadReviews}
            simulatedProvider={!!reviewsProvider?.simulated}
            evidence={evidence.map((e) => ({ id: e.id as string, kind: e.kind as string, source: e.source as string, body: e.body as string, rating: (e.rating as number) ?? null, author: (e.author_label as string) ?? null, when: (e.published_label as string) ?? null, uses: e.uses as string[] }))}
            factIds={facts.map((f) => ({ id: f.id, label: f.label, value: f.value }))}
          />
        </div>

        <div className="order-1 flex flex-col gap-4 xl:order-2">
          <div className="order-3 xl:order-1"><ApproachPanel
            leadId={lead.id}
            leadName={lead.name}
            dnc={lead.do_not_contact}
            closed={lead.business_status === "permanentemente_fechado"}
            defaultChannel={settings.generation.defaultChannel}
            defaultTone={settings.generation.defaultTone}
            versions={versionViews}
            facts={facts.map((f) => ({ id: f.id, label: f.label, value: f.value, source: f.source }))}
          /></div>
          <div className="order-1 xl:order-2"><ContactPanel
            leadId={lead.id}
            stage={lead.stage}
            phone={lead.phone_e164}
            instagram={lead.instagram_url}
            maps={lead.maps_url}
            mapsQuery={!lead.maps_url && lead.address ? `${lead.name}, ${lead.address}, ${lead.city ?? ""}` : null}
            blockers={blockers}
            consent={lead.whatsapp_consent}
            waStatus={lead.whatsapp_status}
            versions={versionViews.filter((v) => v.body)}
            siteProprio={lead.site_status === "site_proprio" && !!lead.site_url}
          /></div>
          <div className="order-2 xl:order-3"><FollowupPanel leadId={lead.id} next={lead.next_followup_at ? new Date(lead.next_followup_at).toISOString() : null} /></div>
          <div className="order-4"><DncPanel leadId={lead.id} dnc={lead.do_not_contact} reason={lead.dnc_reason} /></div>
          <div className="order-5"><NotesPanel
            leadId={lead.id}
            items={interactions.map((i) => ({
              id: i.id as string, kind: i.kind as string, channel: (i.channel as string) ?? null, note: (i.note as string) ?? null, outcome: (i.outcome as string) ?? null,
              from: (i.from_stage as string) ?? null, to: (i.to_stage as string) ?? null, body: (i.body_snapshot as string) ?? null, at: new Date(i.occurred_at as string).toISOString(),
            }))}
          /></div>
          {env.mode === "local" ? <p className="order-6 text-[11.5px] text-faint">Modo local: gerações e avaliações são simuladas e identificadas como tal.</p> : null}
        </div>
      </div>
    </div>
  );
}
