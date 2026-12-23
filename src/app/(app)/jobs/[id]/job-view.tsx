"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, useTransition } from "react";
import { controlJobAction } from "@/app/actions";
import { Badge, Button, Card, CardHeader, Input, Label, Notice, Stat } from "@/components/ui";

interface JobData {
  job: Record<string, unknown>;
  progress: { by: Record<string, number>; retrying: number; total: number };
  failures: { unit_key: string; status: string; attempts: number; last_error: string | null; next_run_at: string }[];
  capped: { unit_key: string; result: { found?: number; subdivisions?: number; partial?: boolean } | null }[];
  calls: { status: string; n: number; usd: number }[];
}

const LABEL: Record<string, string> = {
  aguardando: "Aguardando", em_andamento: "Em andamento", pausado: "Pausado", concluido: "Concluído", concluido_com_falhas: "Concluído com falhas", cancelado: "Cancelado",
};
const TONE: Record<string, "neutral" | "info" | "accent" | "ok" | "danger"> = {
  aguardando: "neutral", em_andamento: "info", pausado: "accent", concluido: "ok", concluido_com_falhas: "danger", cancelado: "neutral",
};

export function JobView({ id, initial }: { id: string; initial: JobData }) {
  const [data, setData] = useState<JobData>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [cap, setCap] = useState("");
  const [confirm, setConfirm] = useState(false);
  const status = data.job.status as string;
  const active = status === "aguardando" || status === "em_andamento";

  const refresh = useCallback(async (advance: boolean) => {
    const r = await fetch(`/api/jobs/${id}${advance ? "?avancar=1" : ""}`, { cache: "no-store" });
    if (r.ok) setData(await r.json());
  }, [id]);

  // Enquanto a aba estiver aberta, ajuda a avançar a fila; fechada, o Cron continua.
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => refresh(true), 3000);
    return () => clearInterval(t);
  }, [active, refresh]);

  const p = data.job.params as { term?: string; regions?: string[]; channel?: string; tone?: string; leads?: number; queries?: number };
  const by = data.progress.by;
  const done = (by.concluida ?? 0) + (by.limite ?? 0);
  const pct = data.progress.total ? Math.round((100 * (done + (by.falhou ?? 0) + (by.cancelada ?? 0))) / data.progress.total) : 0;
  const isDiscovery = data.job.kind === "descoberta";

  function control(action: "pausar" | "retomar" | "cancelar" | "ampliar") {
    setError(null);
    start(async () => {
      const r = await controlJobAction(id, action, action === "ampliar" ? Number(cap) : undefined, action === "ampliar" ? confirm : undefined);
      if (!r.ok) setError(r.error);
      setConfirm(false);
      await refresh(false);
    });
  }

  const free = data.job.provider === "overture" || data.job.provider === "cnpj";
  const cnpj = data.job.provider === "cnpj";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[18px] font-semibold tracking-tight">
            {isDiscovery ? `Descoberta: “${p.term}”` : `Rascunhos em lote (${p.channel}, ${p.tone})`}
          </h1>
          <p className="mt-1 text-[12.5px] text-muted">
            {isDiscovery ? `Regiões: ${p.regions?.join(", ")}` : `${p.leads} leads quentes elegíveis`} · {data.job.provider === "simulado" ? "Provedor simulado (dados fictícios)" : data.job.provider === "google_places" ? "Google Places API (New)" : data.job.provider === "overture" ? "Overture Maps (dados abertos, gratuito)" : cnpj ? "Receita Federal — CNPJ (dados abertos, gratuito)" : "Anthropic"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={TONE[status]} className="text-[12.5px]">{LABEL[status]}</Badge>
          {active ? <Button size="sm" disabled={pending} onClick={() => control("pausar")}>Pausar</Button> : null}
          {status === "pausado" ? <Button size="sm" variant="primary" disabled={pending} onClick={() => control("retomar")}>Retomar</Button> : null}
          {active || status === "pausado" ? <Button size="sm" variant="danger" disabled={pending} onClick={() => { if (window.confirm("Cancelar o job? Resultados já concluídos são mantidos.")) control("cancelar"); }}>Cancelar</Button> : null}
        </div>
      </div>

      {data.job.pause_reason ? <Notice tone="warn">{data.job.pause_reason as string}</Notice> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}

      <div className="h-2 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Progresso do job">
        <div className="h-full bg-accent transition-all" style={{ width: `${pct}%` }} />
      </div>

      <Card className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label={cnpj ? "Buscas" : free ? "Cidades planejadas" : isDiscovery ? "Consultas planejadas" : "Leads no lote"} value={data.progress.total} />
        <Stat label="Concluídas" value={done} />
        {isDiscovery && !free ? <Stat label="Atingiram o limite" value={by.limite ?? 0} hint="Possível cobertura parcial" /> : <Stat label="Em andamento" value={by.em_andamento ?? 0} />}
        <Stat label={isDiscovery ? "Resultados únicos" : "Rascunhos criados"} value={Number(data.job.results_unique)} />
        <Stat label="Falhas pendentes" value={data.progress.retrying + (by.falhou ?? 0)} hint={`${by.falhou ?? 0} definitivas`} />
        {free ? (
          <Stat label="Custo" value={<span className="text-[16px]">Grátis</span>} hint={cnpj ? "Base local do CNPJ" : "Dados abertos do Overture Maps"} />
        ) : (
          <Stat label="Gasto / teto (USD)" value={<span className="text-[16px]">{Number(data.job.spent_usd).toFixed(3)} / {Number(data.job.budget_cap_usd).toFixed(2)}</span>} hint={`Reservado ${Number(data.job.reserved_usd).toFixed(3)}`} />
        )}
      </Card>

      {cnpj ? (
        <p className="text-[12px] text-muted">Fonte: dados abertos do CNPJ, Receita Federal. Telefone e e-mail de MEI costumam ser pessoais: use “Não contatar” para quem pedir.</p>
      ) : free ? (
        <p className="text-[12px] text-muted">© Overture Maps Foundation. Dados sob as licenças CDLA-Permissive-2.0 e Apache-2.0. Ao compartilhar uma exportação com esses dados, inclua esta atribuição.</p>
      ) : null}

      {!free && status !== "concluido" && status !== "concluido_com_falhas" && status !== "cancelado" ? (
        <Card className="p-4">
          <p className="mb-2 text-[13px] font-semibold">Ampliar teto</p>
          <div className="flex flex-wrap items-end gap-2">
            <div><Label htmlFor="newcap">Novo teto (USD)</Label><Input id="newcap" type="number" step="0.01" value={cap} onChange={(e) => setCap(e.target.value)} className="w-32" /></div>
            <label className="flex items-center gap-2 text-[12.5px]"><input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} /> Confirmo o novo teto</label>
            <Button disabled={pending || !confirm || !(Number(cap) > Number(data.job.budget_cap_usd))} onClick={() => control("ampliar")}>Ampliar e continuar</Button>
          </div>
        </Card>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        {isDiscovery && !free ? (
          <Card>
            <CardHeader title="Áreas no limite de 60 resultados" description="Subdivididas por distritos/zonas quando disponíveis." />
            {data.capped.length ? (
              <ul className="divide-y divide-border text-[12.5px]">
                {data.capped.map((c) => (
                  <li key={c.unit_key} className="flex justify-between px-4 py-2">
                    <span className="truncate">{c.unit_key}</span>
                    <span className="text-muted">{c.result?.subdivisions ? `${c.result.subdivisions} subdivisões` : "cobertura parcial"}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="px-4 py-4 text-[12.5px] text-muted">Nenhuma área atingiu o limite.</p>}
          </Card>
        ) : null}
        <Card>
          <CardHeader title="Falhas e retentativas" />
          {data.failures.length ? (
            <ul className="divide-y divide-border text-[12.5px]">
              {data.failures.map((f) => (
                <li key={f.unit_key} className="px-4 py-2">
                  <p className="flex justify-between"><span className="truncate">{f.unit_key}</span><Badge tone={f.status === "falhou" ? "danger" : "neutral"}>{f.status === "falhou" ? "falhou" : `nova tentativa`}</Badge></p>
                  <p className="text-muted">{f.last_error} · tentativa {f.attempts}</p>
                </li>
              ))}
            </ul>
          ) : <p className="px-4 py-4 text-[12.5px] text-muted">Sem falhas.</p>}
        </Card>
        {free ? null : (
          <Card>
            <CardHeader title="Chamadas externas" description="“Incerto” = pode ter sido cobrada sem resposta registrada." />
            <ul className="divide-y divide-border text-[12.5px]">
              {data.calls.length ? data.calls.map((c) => (
                <li key={c.status} className="flex justify-between px-4 py-2"><span>{c.status}</span><span className="tabular text-muted">{c.n} · US$ {c.usd.toFixed(4)}</span></li>
              )) : <li className="px-4 py-4 text-muted">Nenhuma chamada ainda.</li>}
            </ul>
          </Card>
        )}
      </div>
      {isDiscovery && done > 0 ? <Button asChild variant="primary"><Link href="/leads?sort=created_at&dir=desc">Revisar leads encontrados</Link></Button> : null}
    </div>
  );
}
