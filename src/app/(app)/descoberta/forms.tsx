"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { createDiscoveryAction, createMessagesAction, estimateDiscoveryAction, estimateMessagesAction } from "@/app/actions";
import { UFS } from "@/lib/domain/csv-import";
import type { CostEstimate } from "@/lib/domain/pricing";
import type { ProviderAvailability } from "@/lib/queue/providers";
import { CNAE_GROUPS, formatCnae, parseCnaeList } from "@/lib/cnpj/parse";
import { CHANNEL_LABEL, TONE_LABEL, type Channel, type Tone } from "@/lib/ai/facts";
import { Badge, Button, Card, CardHeader, Input, Label, Notice, Select, cn } from "@/components/ui";

const SCOPE_LABEL = { cidade: "Uma cidade", estado: "Todas as cidades do estado", brasil: "Brasil inteiro" } as const;
type Scope = keyof typeof SCOPE_LABEL;

function EstimateView({ e, simulated }: { e: CostEstimate; simulated: boolean }) {
  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[12px] text-muted">Custo estimado {simulated ? "(simulado — nenhuma cobrança real)" : ""}</p>
        <p className="tabular text-[16px] font-semibold">
          {e.currency} {e.minUsd.toFixed(3)} – {e.maxUsd.toFixed(3)}
        </p>
      </div>
      <table className="w-full text-[12px]">
        <thead className="text-muted"><tr><th className="text-left font-medium">Operação/SKU</th><th className="text-right font-medium">Requisições</th><th className="text-right font-medium">USD</th></tr></thead>
        <tbody>{e.lines.map((l) => <tr key={l.sku}><td>{l.sku}</td><td className="tabular text-right">{l.requests}</td><td className="tabular text-right">{l.usd}</td></tr>)}</tbody>
      </table>
      <details className="text-[12px] text-muted">
        <summary className="cursor-pointer">Premissas (tabela de preços de {e.priceTableDate})</summary>
        <ul className="mt-1 list-disc space-y-0.5 pl-4">{e.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
      </details>
    </div>
  );
}

export function DiscoveryForm({ providers, defaultCap }: { providers: ProviderAvailability[]; defaultCap: number }) {
  const router = useRouter();
  const [provider, setProvider] = useState(providers.find((p) => Object.values(p.scopes).some((s) => s.enabled))?.id ?? providers[0]?.id);
  const prov = providers.find((p) => p.id === provider)!;
  const [scope, setScope] = useState<Scope>("cidade");
  const [uf, setUf] = useState("SP");
  const [cities, setCities] = useState<{ id: string; nome: string }[]>([]);
  const [offline, setOffline] = useState(false);
  const [city, setCity] = useState("");
  const [term, setTerm] = useState("hamburgueria");
  const [group, setGroup] = useState(CNAE_GROUPS[0].id);
  const [customCnaes, setCustomCnaes] = useState("");
  const [dias, setDias] = useState("90");
  const [limite, setLimite] = useState("2000");
  const [secundaria, setSecundaria] = useState(false);
  const [cap, setCap] = useState(String(defaultCap));
  const [confirmed, setConfirmed] = useState(false);
  const [est, setEst] = useState<{ estimate: CostEstimate; queries: number; regions: string[]; simulated: boolean; free: boolean; requiresConfirmation: boolean; preview: { total: number; month: string } | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    let alive = true;
    fetch(`/api/ibge/municipios?uf=${uf}`)
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        setCities(d.items ?? []);
        setOffline(!!d.offline);
        setCity(d.items?.[0]?.id ?? "");
      })
      .catch(() => alive && setCities([]));
    return () => { alive = false; };
  }, [uf]);

  const isCnpj = provider === "cnpj";
  const cnaes = group === "personalizado" ? parseCnaeList(customCnaes) : CNAE_GROUPS.find((g) => g.id === group)?.cnaes ?? [];
  const cnpjTerm = group === "personalizado" ? `CNAE ${cnaes.map(formatCnae).join(", ")}` : CNAE_GROUPS.find((g) => g.id === group)?.label.replace(/\s*\(.*\)$/, "") ?? "";
  const params = () => ({
    provider, scope, uf: scope === "brasil" ? undefined : uf, cityIbge: scope === "cidade" ? city : undefined, cityName: scope === "cidade" ? cities.find((c) => c.id === city)?.nome : undefined,
    term: isCnpj ? (cnpjTerm || "CNPJ").slice(0, 120) : term,
    ...(isCnpj ? { cnaes, dias: Number(dias), limite: Number(limite), secundaria } : {}),
  });

  function estimate() {
    setError(null);
    setEst(null);
    start(async () => {
      const r = await estimateDiscoveryAction(params());
      if (!r.ok) return setError(r.error);
      setEst(r.data);
      setConfirmed(false);
      if (!r.data.free && Number(cap) < r.data.estimate.maxUsd) setCap(String(Math.ceil(r.data.estimate.maxUsd * 100) / 100));
    });
  }
  function create() {
    setError(null);
    start(async () => {
      const r = await createDiscoveryAction(params(), Number(cap), confirmed);
      if (!r.ok) return setError(r.error);
      router.push(`/jobs/${r.data}`);
    });
  }
  const scopeState = prov?.scopes[scope];

  return (
    <Card>
      <CardHeader title="Descobrir candidatos" description="Seleção de região pelo IBGE. Código IBGE identifica a cidade." />
      <div className="space-y-3 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="prov">Provedor</Label>
            <Select id="prov" value={provider} onChange={(e) => { setProvider(e.target.value as typeof provider); setEst(null); }}>
              {providers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </Select>
          </div>
          {isCnpj ? (
            <div>
              <Label htmlFor="grupo">Atividade (CNAE)</Label>
              <Select id="grupo" value={group} onChange={(e) => { setGroup(e.target.value); setEst(null); }}>
                {CNAE_GROUPS.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
                <option value="personalizado">Outros códigos CNAE…</option>
              </Select>
            </div>
          ) : (
            <div>
              <Label htmlFor="term">Termo</Label>
              <Input id="term" value={term} onChange={(e) => { setTerm(e.target.value); setEst(null); }} list="term-sugs" maxLength={60} />
              <datalist id="term-sugs"><option value="hamburgueria" /><option value="smash burger" /><option value="lanchonete" /></datalist>
            </div>
          )}
        </div>
        {isCnpj ? (
          <div className="grid gap-3 sm:grid-cols-3">
            {group === "personalizado" ? (
              <div className="sm:col-span-3">
                <Label htmlFor="cnaes">Códigos CNAE (separados por vírgula)</Label>
                <Input id="cnaes" value={customCnaes} placeholder="ex.: 5611-2/03, 5620-1/04" onChange={(e) => { setCustomCnaes(e.target.value); setEst(null); }} />
                <p className="mt-1 text-[12px] text-muted">{cnaes.length ? `Reconhecidos: ${cnaes.map(formatCnae).join(", ")}` : "Use o código de 7 dígitos (com ou sem pontuação)."}</p>
              </div>
            ) : null}
            <div>
              <Label htmlFor="dias">Abertas nos últimos</Label>
              <Select id="dias" value={dias} onChange={(e) => { setDias(e.target.value); setEst(null); }}>
                {["30", "60", "90", "180", "365"].map((d) => <option key={d} value={d}>{d} dias</option>)}
              </Select>
            </div>
            <div>
              <Label htmlFor="limite">Máximo de leads</Label>
              <Input id="limite" type="number" min={1} max={20000} value={limite} onChange={(e) => { setLimite(e.target.value); setEst(null); }} />
            </div>
            <label className="flex items-end gap-2 pb-2 text-[12.5px]">
              <input type="checkbox" checked={secundaria} onChange={(e) => { setSecundaria(e.target.checked); setEst(null); }} />
              Incluir atividade secundária
            </label>
          </div>
        ) : null}
        <fieldset>
          <legend className="mb-1 text-[12px] font-medium text-muted">Escopo</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {(Object.keys(SCOPE_LABEL) as Scope[]).map((s) => {
              const st = prov?.scopes[s];
              return (
                <label key={s} className={cn("flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-[12.5px]", scope === s ? "border-accent bg-accent-soft/50" : "border-border", !st?.enabled && "cursor-not-allowed opacity-60")}>
                  <input type="radio" name="scope" value={s} checked={scope === s} disabled={!st?.enabled} onChange={() => { setScope(s); setEst(null); }} />
                  {SCOPE_LABEL[s]}
                </label>
              );
            })}
          </div>
        </fieldset>
        {scopeState && !scopeState.enabled ? <Notice tone="warn" title="Indisponível para este provedor">{scopeState.reason}</Notice> : null}
        {Object.values(prov?.scopes ?? {}).every((s) => !s.enabled) ? (
          <Notice tone="info">Cadastro manual, importação CSV, score, pipeline e IA continuam disponíveis com dados autorizados.</Notice>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          {scope !== "brasil" ? (
            <div>
              <Label htmlFor="uf">UF</Label>
              <Select id="uf" value={uf} onChange={(e) => { setUf(e.target.value); setEst(null); }}>{UFS.map((u) => <option key={u}>{u}</option>)}</Select>
            </div>
          ) : null}
          {scope === "cidade" ? (
            <div>
              <Label htmlFor="city">Cidade {offline ? <Badge tone="warm" className="ml-1">IBGE offline: lista parcial</Badge> : null}</Label>
              <Select id="city" value={city} onChange={(e) => { setCity(e.target.value); setEst(null); }}>
                {cities.map((c) => <option key={c.id} value={c.id}>{c.nome} ({c.id})</option>)}
              </Select>
            </div>
          ) : null}
        </div>
        {isCnpj ? (
          <Notice tone="info" title="Empresas recém-abertas, gratuito">
            Busca na base do CNPJ da Receita Federal guardada neste computador. Traz nome, endereço, telefone, e-mail e data de abertura; não traz site, Instagram nem nota. O telefone e o e-mail de MEI costumam ser pessoais: respeite quem pedir para não ser contatado (LGPD).
          </Notice>
        ) : prov?.free ? (
          <Notice tone="info" title="Gratuito, com dados abertos">
            Lugares do Overture Maps (© Overture Maps Foundation, licenças CDLA-Permissive-2.0 e Apache-2.0). Traz telefone, site e Instagram quando existem, mas não traz nota nem avaliações. Por isso o score tende a ser mais baixo até você completar a ficha.
          </Notice>
        ) : null}
        <Button onClick={estimate} disabled={pending || !scopeState?.enabled || (scope === "cidade" && !city) || (isCnpj && !cnaes.length)}>{prov?.free ? "Revisar busca" : "Revisar e estimar custo"}</Button>
        {est ? (
          <div className="space-y-3">
            <div className="rounded-md bg-sunken p-3 text-[12.5px]">
              <p><span className="text-muted">Termo:</span> “{term}”</p>
              <p><span className="text-muted">Regiões:</span> {est.regions.join(", ")}</p>
              {est.preview ? (
                <p>
                  <span className="text-muted">Empresas encontradas:</span> <span className="tabular font-semibold">{est.preview.total.toLocaleString("pt-BR")}</span>
                  {est.preview.total > Number(limite) ? ` · serão importadas as ${Number(limite).toLocaleString("pt-BR")} mais recentes` : ""} · base de {est.preview.month}
                </p>
              ) : est.free ? (
                <p><span className="text-muted">Cidades a varrer:</span> <span className="tabular">{est.queries.toLocaleString("pt-BR")}</span> · sem custo</p>
              ) : (
                <p><span className="text-muted">Consultas planejadas:</span> <span className="tabular">{est.queries.toLocaleString("pt-BR")}</span> (áreas com 60 resultados serão subdivididas)</p>
              )}
            </div>
            {est.free ? null : <EstimateView e={est.estimate} simulated={est.simulated} />}
            {est.free ? null : <div className="flex flex-wrap items-end gap-3">
              <div>
                <Label htmlFor="cap">Teto do job (USD)</Label>
                <Input id="cap" type="number" step="0.01" min="0.01" value={cap} onChange={(e) => setCap(e.target.value)} className="w-32" />
              </div>
              {Number(cap) < est.estimate.maxUsd ? <p className="text-[12px] text-warm">Abaixo do máximo estimado: o job pausa ao atingir o teto e pede nova confirmação.</p> : null}
            </div>}
            {est.requiresConfirmation ? (
              <label className="flex items-start gap-2 rounded-md border border-warm/40 bg-warm-soft p-3 text-[12.5px] text-warm">
                <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5" />
                {est.preview
                  ? <>Confirmo a importação de até {Math.min(est.preview.total, Number(limite)).toLocaleString("pt-BR")} empresas ({scope === "estado" ? "estado inteiro" : "Brasil inteiro"}).</>
                  : est.free
                  ? <>Confirmo a busca {scope === "estado" ? "estadual" : "nacional"} em {est.queries.toLocaleString("pt-BR")} cidades. Pode levar vários minutos e baixar algumas centenas de MB.</>
                  : <>Confirmo a busca {scope === "estado" ? "estadual" : "nacional"} com {est.queries.toLocaleString("pt-BR")} consultas e teto de US$ {Number(cap).toFixed(2)}.</>}
              </label>
            ) : null}
            <Button variant="primary" onClick={create} disabled={pending || (est.requiresConfirmation && !confirmed) || (!est.free && !(Number(cap) > 0))}>
              {pending ? "Criando…" : "Iniciar descoberta"}
            </Button>
          </div>
        ) : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </div>
    </Card>
  );
}

export function MessageBatchForm({ defaultCap, defaultChannel, defaultTone }: { defaultCap: number; defaultChannel: Channel; defaultTone: Tone }) {
  const router = useRouter();
  const [channel, setChannel] = useState<Channel>(defaultChannel);
  const [tone, setTone] = useState<Tone>(defaultTone);
  const [cap, setCap] = useState(String(defaultCap));
  const [est, setEst] = useState<{ leads: number; estimate: CostEstimate } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <Card>
      <CardHeader title="Rascunhos em lote" description="Apenas leads quentes elegíveis (sem “Não contatar”). Cria rascunhos; nada é enviado." />
      <div className="space-y-3 p-4">
        <div className="grid grid-cols-2 gap-3">
          <div><Label htmlFor="b-ch">Canal</Label><Select id="b-ch" value={channel} onChange={(e) => setChannel(e.target.value as Channel)}>{(Object.keys(CHANNEL_LABEL) as Channel[]).map((c) => <option key={c} value={c}>{CHANNEL_LABEL[c]}</option>)}</Select></div>
          <div><Label htmlFor="b-tone">Tom</Label><Select id="b-tone" value={tone} onChange={(e) => setTone(e.target.value as Tone)}>{(Object.keys(TONE_LABEL) as Tone[]).map((t) => <option key={t} value={t}>{TONE_LABEL[t]}</option>)}</Select></div>
        </div>
        <Button disabled={pending} onClick={() => start(async () => { setError(null); const r = await estimateMessagesAction(); if (!r.ok) return setError(r.error); setEst(r.data); })}>Estimar</Button>
        {est ? (
          <>
            <p className="text-[12.5px]"><span className="tabular font-semibold">{est.leads}</span> lead(s) quente(s) elegível(is).</p>
            <EstimateView e={est.estimate} simulated={false} />
            <div className="flex items-end gap-2">
              <div><Label htmlFor="b-cap">Teto (USD)</Label><Input id="b-cap" type="number" step="0.01" min="0.01" value={cap} onChange={(e) => setCap(e.target.value)} className="w-28" /></div>
              <Button variant="primary" disabled={pending || !est.leads} onClick={() => start(async () => { const r = await createMessagesAction({ channel, tone }, Number(cap)); if (!r.ok) return setError(r.error); router.push(`/jobs/${r.data}`); })}>
                Gerar rascunhos
              </Button>
            </div>
          </>
        ) : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </div>
    </Card>
  );
}
