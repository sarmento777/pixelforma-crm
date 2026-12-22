import { providerLabel } from "@/lib/domain/provider-labels";
import Link from "next/link";
import { requireCtx } from "@/lib/server/session";
import { listJobs, JOB_STATUS_LABEL } from "@/lib/server/jobs";
import { getSettings } from "@/lib/server/settings";
import { providerConfig } from "@/lib/server/runtime";
import { providerAvailability } from "@/lib/queue/providers";
import { Badge, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { DiscoveryForm, MessageBatchForm } from "./forms";
import { CnpjBaseCard } from "./cnpj-card";

const TONE: Record<string, "ok" | "info" | "danger" | "neutral" | "accent"> = {
  aguardando: "neutral", em_andamento: "info", pausado: "accent", concluido: "ok", concluido_com_falhas: "danger", cancelado: "neutral",
};

export default async function DiscoveryPage() {
  const ctx = await requireCtx();
  const [jobs, settings] = await Promise.all([listJobs(ctx), getSettings(ctx)]);
  const providers = providerAvailability(providerConfig());
  return (
    <>
      <PageHeader
        title="Descoberta e lotes"
        description="Busque candidatos por região. Os resultados são candidatos a revisar — não uma lista completa. A busca paga sempre mostra o custo antes; Overture e CNPJ são gratuitos."
      />
      <div className="grid gap-4 xl:grid-cols-[1.3fr_1fr]">
        <DiscoveryForm providers={providers} defaultCap={settings.budget.defaultJobCapUsd} />
        <div className="space-y-4">
          <CnpjBaseCard />
          <MessageBatchForm defaultCap={settings.budget.aiJobCapUsd} defaultChannel={settings.generation.defaultChannel} defaultTone={settings.generation.defaultTone} />
        </div>
      </div>
      <Card className="mt-4">
        <CardHeader title="Jobs" description="O progresso continua no servidor mesmo com a aba fechada." />
        {jobs.length === 0 ? (
          <EmptyState title="Nenhum job ainda">Crie uma descoberta ou um lote de rascunhos acima.</EmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {jobs.map((j) => {
              const p = j.params as { term?: string; regions?: string[]; channel?: string; leads?: number };
              return (
                <li key={j.id as string}>
                  <Link href={`/jobs/${j.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 hover:bg-sunken">
                    <Badge tone={TONE[j.status as string]}>{JOB_STATUS_LABEL[j.status as string]}</Badge>
                    <span className="font-medium">{j.kind === "descoberta" ? `“${p.term}” · ${p.regions?.join(", ")}` : `Rascunhos ${p.channel} · ${p.leads} leads quentes`}</span>
                    <span className="text-[12px] text-muted">{providerLabel(String(j.provider))}</span>
                    <span className="tabular ml-auto text-[12px] text-muted">
                      {Number(j.results_unique)} resultado(s){Number(j.budget_cap_usd) > 0 ? ` · US$ ${Number(j.spent_usd).toFixed(3)} de ${Number(j.budget_cap_usd).toFixed(2)}` : " · grátis"}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
