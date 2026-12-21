import Link from "next/link";
import { getEnv } from "@/lib/env";
import { requireCtx } from "@/lib/server/session";
import { dashboardStats } from "@/lib/server/leads";
import { Card, CardHeader, EmptyState, PageHeader, Stat, Button } from "@/components/ui";
import { BandBadge, SITE_LABEL, STAGE_LABELS } from "@/components/labels";
import { MapPanel } from "@/components/map-panel";
import { isOverdue } from "@/lib/time";

export default async function Dashboard() {
  const ctx = await requireCtx();
  const s = await dashboardStats(ctx);
  const env = getEnv();
  const pct = (n: number) => (s.total ? Math.round((100 * n) / s.total) : 0);
  const pins = s.pins.map((p) => ({ id: p.id, name: p.name, lat: p.lat, lng: p.lng, score: p.score, band: p.score_band, fromPlaces: p.provider === "google_places" }));

  return (
    <>
      <PageHeader
        title="Painel"
        description="Visão geral das oportunidades e próximos follow-ups."
        actions={
          <>
            <Button asChild variant="secondary"><Link href="/importar">Importar leads</Link></Button>
            <Button asChild variant="primary"><Link href="/descoberta">Descobrir leads</Link></Button>
          </>
        }
      />
      <Card className="mb-4 grid grid-cols-2 divide-border md:grid-cols-4 md:divide-x">
        <Stat label="Leads ativos" value={s.total} hint="Exclui permanentemente fechados" />
        <Stat label="Quentes" value={<span className="text-hot">{s.byBand.quente}</span>} hint={`${pct(s.byBand.quente)}% do total`} />
        <Stat label="Mornos" value={<span className="text-warm">{s.byBand.morno}</span>} hint={`${pct(s.byBand.morno)}% do total`} />
        <Stat label="Frios" value={<span className="text-cold">{s.byBand.frio}</span>} hint={`${pct(s.byBand.frio)}% do total`} />
      </Card>

      <div className="mb-4 h-2 w-full overflow-hidden rounded-full bg-sunken" role="img" aria-label={`Distribuição: ${s.byBand.quente} quentes, ${s.byBand.morno} mornos, ${s.byBand.frio} frios`}>
        <div className="flex h-full">
          <div className="bg-hot" style={{ width: `${pct(s.byBand.quente)}%` }} />
          <div className="bg-warm" style={{ width: `${pct(s.byBand.morno)}%` }} />
          <div className="bg-cold" style={{ width: `${pct(s.byBand.frio)}%` }} />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader title="Top 10 oportunidades" description="Maior score, sem “Não contatar”." actions={<Link className="text-[12.5px] text-accent hover:underline" href="/leads?sort=score&dir=desc">Ver todos</Link>} />
          {s.top.length ? (
            <ul className="divide-y divide-border">
              {s.top.map((l) => (
                <li key={l.id}>
                  <Link href={`/leads/${l.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-sunken">
                    <BandBadge band={l.score_band} score={l.score} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{l.name}</p>
                      <p className="truncate text-[12px] text-muted">
                        {[l.neighborhood, l.city, l.uf].filter(Boolean).join(" · ") || "Local não informado"} · {SITE_LABEL[l.site_status]}
                      </p>
                    </div>
                    <span className="hidden text-[12px] text-muted sm:block">{STAGE_LABELS[l.stage]}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="Nenhum lead ainda" action={<Button asChild variant="primary"><Link href="/importar">Importar uma lista</Link></Button>}>
              Importe um CSV, cadastre manualmente ou rode uma descoberta.
            </EmptyState>
          )}
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader title="Follow-ups próximos" description="Atrasados e nos próximos 2 dias." />
            {s.followups.length ? (
              <ul className="divide-y divide-border">
                {s.followups.map((l) => {
                  const due = new Date(l.next_followup_at!);
                  const late = isOverdue(l.next_followup_at);
                  return (
                    <li key={l.id}>
                      <Link href={`/leads/${l.id}`} className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-sunken">
                        <span className="truncate">{l.name}</span>
                        <span className={`tabular shrink-0 text-[12px] ${late ? "font-medium text-danger" : "text-muted"}`}>
                          {late ? "Atrasado · " : ""}
                          {due.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" })}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="px-4 py-6 text-[12.5px] text-muted">Nada agendado para os próximos dias.</p>
            )}
          </Card>
          <Card>
            <CardHeader title="Pipeline" />
            <ul className="grid grid-cols-2 gap-px bg-border sm:grid-cols-4">
              {Object.entries(STAGE_LABELS).map(([k, v]) => (
                <li key={k} className="bg-panel px-3 py-2">
                  <p className="text-[11.5px] text-muted">{v}</p>
                  <p className="tabular text-[15px] font-semibold">{s.stages[k] ?? 0}</p>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>

      <Card className="mt-4">
        <CardHeader title="Mapa por score" description="Cor e tamanho indicam a faixa e o score." />
        <MapPanel pins={pins} apiKey={env.mapsBrowserKey} placesDisplayAllowed={env.placesUses.includes("exibicao")} />
      </Card>
    </>
  );
}
