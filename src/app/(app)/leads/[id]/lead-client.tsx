"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { AtSign as Instagram, Check, Copy, ExternalLink, MapPin, MessageCircle, Pencil, Phone, RefreshCw, Sparkles } from "lucide-react";
import * as A from "@/app/actions";
import type { ActionResult } from "@/app/actions";
import { CHANNEL_LABEL, TONE_LABEL, type Channel, type Tone } from "@/lib/ai/facts";
import { UFS } from "@/lib/domain/csv-import";
import { Badge, Button, Card, CardHeader, Input, Label, Notice, Select, Textarea, cn } from "@/components/ui";
import { Modal } from "@/components/modal";
import { SITE_LABEL, STAGE_LABELS, STATUS_LABEL, WA_LABEL } from "@/components/labels";
import type { LeadRow } from "@/lib/server/leads";
import { isOverdue } from "@/lib/time";

export interface VersionView {
  id: string;
  channel: Channel;
  tone: Tone;
  version: number;
  status: string;
  body: string;
  diagnosis: { ponto_forte: string; oportunidade: string; gancho: string } | null;
  evidenceIds: string[];
  missing: string[];
  simulated: boolean;
  model: string | null;
  createdAt: string;
  error: string | null;
}

const LIMIT: Record<Channel, number> = { whatsapp: 400, instagram: 300, ligacao: 750 };

function useAct() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  function act<T>(fn: () => Promise<ActionResult<T>>, onOk?: (d: T) => void) {
    setError(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) return setError(r.error);
      onOk?.(r.data);
      router.refresh();
    });
  }
  return { pending, error, act, setError };
}

// ---------------- Etapa (acessível por teclado e toque) ----------------

export function StageSelect({ leadId, stage }: { leadId: string; stage: string }) {
  const { pending, error, act } = useAct();
  return (
    <div>
      <Label htmlFor="stage-select" className="sr-only">Etapa do pipeline</Label>
      <Select id="stage-select" value={stage} disabled={pending} onChange={(e) => act(() => A.moveStageAction(leadId, e.target.value))} className="w-auto min-w-[140px]">
        {Object.entries(STAGE_LABELS).map(([k, v]) => <option key={k} value={k}>Etapa: {v}</option>)}
      </Select>
      {error ? <p className="mt-1 text-[11.5px] text-danger">{error}</p> : null}
    </div>
  );
}

// ---------------- Edição manual ----------------

export function EditLeadButton({ lead }: { lead: LeadRow }) {
  const [open, setOpen] = useState(false);
  const { pending, error, act } = useAct();
  function submit(fd: FormData) {
    const data: Record<string, unknown> = {};
    for (const [k, v] of fd.entries()) {
      const s = String(v).trim();
      const original = (lead as unknown as Record<string, unknown>)[k === "phone" ? "phone_raw" : k];
      const orig = original === null || original === undefined ? "" : String(original);
      if (s !== orig) data[k] = s === "" ? null : s;
    }
    if (!Object.keys(data).length) return setOpen(false);
    act(() => A.updateLeadAction(lead.id, data), () => setOpen(false));
  }
  const v = (x: unknown) => (x === null || x === undefined ? "" : String(x));
  return (
    <>
      <Button onClick={() => setOpen(true)}><Pencil /> Editar</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Editar dados (correção manual)" wide>
        <p className="mb-3 text-[12px] text-muted">Campos alterados aqui ficam marcados como corrigidos e não são sobrescritos por atualizações do provedor.</p>
        <form action={submit} className="grid grid-cols-2 gap-3">
          <div className="col-span-2"><Label htmlFor="e-name">Nome</Label><Input id="e-name" name="name" defaultValue={lead.name} required /></div>
          <div className="col-span-2"><Label htmlFor="e-addr">Endereço</Label><Input id="e-addr" name="address" defaultValue={v(lead.address)} /></div>
          <div><Label htmlFor="e-nb">Bairro</Label><Input id="e-nb" name="neighborhood" defaultValue={v(lead.neighborhood)} /></div>
          <div><Label htmlFor="e-city">Cidade</Label><Input id="e-city" name="city" defaultValue={v(lead.city)} /></div>
          <div><Label htmlFor="e-uf">UF</Label><Select id="e-uf" name="uf" defaultValue={v(lead.uf)}><option value="">—</option>{UFS.map((u) => <option key={u}>{u}</option>)}</Select></div>
          <div><Label htmlFor="e-ibge">Código IBGE</Label><Input id="e-ibge" name="city_ibge" defaultValue={v(lead.city_ibge)} pattern="\d{7}" /></div>
          <div><Label htmlFor="e-phone">Telefone</Label><Input id="e-phone" name="phone" defaultValue={v(lead.phone_raw)} /></div>
          <div><Label htmlFor="e-wa">WhatsApp</Label><Select id="e-wa" name="whatsapp_status" defaultValue={lead.whatsapp_status}>{Object.entries(WA_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></div>
          <div><Label htmlFor="e-site">Site</Label><Input id="e-site" name="site_url" defaultValue={v(lead.site_url)} /></div>
          <div><Label htmlFor="e-ss">Presença online</Label><Select id="e-ss" name="site_status" defaultValue={lead.site_status}>{Object.entries(SITE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></div>
          <div><Label htmlFor="e-ig">Instagram</Label><Input id="e-ig" name="instagram_url" defaultValue={v(lead.instagram_url)} /></div>
          <div><Label htmlFor="e-maps">Link do Maps</Label><Input id="e-maps" name="maps_url" defaultValue={v(lead.maps_url)} /></div>
          <div><Label htmlFor="e-rating">Nota</Label><Input id="e-rating" name="rating" type="number" step="0.1" min={0} max={5} defaultValue={v(lead.rating)} /></div>
          <div><Label htmlFor="e-count">Avaliações</Label><Input id="e-count" name="rating_count" type="number" min={0} defaultValue={v(lead.rating_count)} /></div>
          <div className="col-span-2"><Label htmlFor="e-hours">Horário de funcionamento</Label><Input id="e-hours" name="opening_hours" defaultValue={v(lead.opening_hours)} /></div>
          <div><Label htmlFor="e-status">Situação</Label><Select id="e-status" name="business_status" defaultValue={lead.business_status}>{Object.entries(STATUS_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></div>
          {error ? <div className="col-span-2"><Notice tone="danger">{error}</Notice></div> : null}
          <div className="col-span-2 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" disabled={pending}>{pending ? "Salvando…" : "Salvar correções"}</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

// ---------------- Abordagem (IA) ----------------

export function ApproachPanel(props: {
  leadId: string; leadName: string; dnc: boolean; closed: boolean; defaultChannel: Channel; defaultTone: Tone;
  versions: VersionView[]; facts: { id: string; label: string; value: string; source: string }[];
}) {
  const [channel, setChannel] = useState<Channel>(props.defaultChannel);
  const [tone, setTone] = useState<Tone>(props.defaultTone);
  const forChannel = props.versions.filter((v) => v.channel === channel);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const current = forChannel.find((v) => v.id === selectedId) ?? forChannel[0] ?? null;
  const [draft, setDraft] = useState<{ id: string; text: string } | null>(null);
  const text = draft && draft.id === current?.id ? draft.text : current?.body ?? "";
  const dirty = !!current && text !== current.body;
  const [copied, setCopied] = useState(false);
  const { pending, error, act } = useAct();
  const blocked = props.dnc || props.closed;
  const factMap = useMemo(() => new Map(props.facts.map((f) => [f.id, f])), [props.facts]);

  const gen = (force: boolean, t = tone) => act(() => A.generateAction(props.leadId, channel, t, force), (d) => setSelectedId(d.versionId));

  return (
    <Card>
      <CardHeader
        title="Diagnóstico e abordagem"
        description="A IA gera rascunhos a partir dos fatos disponíveis. Todo envio é manual."
        actions={current?.simulated ? <Badge tone="info">Resposta simulada</Badge> : null}
      />
      <div className="space-y-3 p-4">
        {blocked ? <Notice tone="danger">{props.dnc ? "Lead marcado como “Não contatar”: abordagens bloqueadas." : "Negócio permanentemente fechado."}</Notice> : null}
        <div className="flex flex-wrap items-end gap-2">
          <div role="tablist" aria-label="Canal" className="inline-flex rounded-md border border-border p-0.5">
            {(Object.keys(CHANNEL_LABEL) as Channel[]).map((c) => (
              <button key={c} role="tab" aria-selected={channel === c} type="button" onClick={() => { setChannel(c); setSelectedId(null); }}
                className={cn("h-7 rounded px-2.5 text-[12.5px]", channel === c ? "bg-sunken font-medium text-fg" : "text-muted hover:text-fg")}>
                {CHANNEL_LABEL[c]}
              </button>
            ))}
          </div>
          <div>
            <Label htmlFor="tone" className="sr-only">Tom</Label>
            <Select id="tone" value={tone} onChange={(e) => setTone(e.target.value as Tone)} className="w-auto">
              {(Object.keys(TONE_LABEL) as Tone[]).map((t) => <option key={t} value={t}>Tom: {TONE_LABEL[t]}</option>)}
            </Select>
          </div>
          <Button variant="primary" disabled={pending || blocked} onClick={() => gen(false)}><Sparkles /> {pending ? "Gerando…" : "Gerar"}</Button>
          <Button disabled={pending || blocked || !current} onClick={() => gen(true)}><RefreshCw /> Regenerar</Button>
          {current && current.tone !== tone ? <Button disabled={pending || blocked} onClick={() => gen(false)}>Mudar tom para {TONE_LABEL[tone]}</Button> : null}
        </div>
        {error ? <Notice tone="danger">{error}</Notice> : null}

        {!current ? (
          <p className="rounded-md border border-dashed border-border px-3 py-6 text-center text-[12.5px] text-muted">
            Nenhum rascunho para {CHANNEL_LABEL[channel]}. Clique em Gerar.
          </p>
        ) : current.status === "dados_insuficientes" ? (
          <Notice tone="warn" title="Dados insuficientes">
            Não há fato específico suficiente para personalizar. Falta: {current.missing.join("; ") || "dado específico"}.
          </Notice>
        ) : current.status === "erro" ? (
          <Notice tone="danger" title="Falha na geração">{current.error ?? "Tente regenerar."}</Notice>
        ) : (
          <div className="grid gap-3 lg:grid-cols-[1fr_220px]">
            <div className="space-y-3">
              {current.diagnosis ? (
                <ol className="grid gap-2 sm:grid-cols-3">
                  {([["Ponto forte", current.diagnosis.ponto_forte], ["Oportunidade", current.diagnosis.oportunidade], ["Gancho", current.diagnosis.gancho]] as const).map(([k, v]) => (
                    <li key={k} className="rounded-md bg-sunken px-3 py-2">
                      <p className="text-[11px] font-medium uppercase tracking-wide text-muted">{k}</p>
                      <p className="mt-0.5 text-[12.5px]">{v}</p>
                    </li>
                  ))}
                </ol>
              ) : null}
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <Label htmlFor="draft">{channel === "ligacao" ? "Roteiro (~30s)" : "Mensagem"} — v{current.version}{current.status === "editado" ? " (editada)" : ""}</Label>
                  <span className={cn("tabular text-[11.5px]", text.length > LIMIT[channel] ? "text-danger" : "text-faint")}>
                    {text.length}/{LIMIT[channel]}{channel === "ligacao" ? ` · ${text.split(/\s+/).filter(Boolean).length} palavras` : ""}
                  </span>
                </div>
                <Textarea id="draft" rows={channel === "ligacao" ? 7 : 5} value={text} onChange={(e) => setDraft({ id: current.id, text: e.target.value })} disabled={blocked} />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={!dirty || pending || blocked} onClick={() => act(() => A.saveEditAction(props.leadId, current.id, text), (id) => { setSelectedId(id); setDraft(null); })}>
                  <Check /> Salvar edição (nova versão)
                </Button>
                <Button size="sm" disabled={blocked} onClick={async () => { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
                  <Copy /> {copied ? "Copiado" : "Copiar"}
                </Button>
              </div>
            </div>
            <aside aria-label="Evidências usadas" className="rounded-md border border-border p-3">
              <p className="mb-2 text-[11.5px] font-medium uppercase tracking-wide text-muted">Evidências usadas</p>
              <ul className="space-y-2">
                {current.evidenceIds.map((id) => {
                  const f = factMap.get(id);
                  return (
                    <li key={id} className="text-[12px]">
                      <code className="rounded bg-sunken px-1 text-[11px]">{id}</code>
                      {f ? <p className="mt-0.5 text-muted">{f.label}: <span className="text-fg">{f.value}</span> <span className="text-faint">({f.source})</span></p> : <p className="mt-0.5 text-danger">Evidência não está mais disponível</p>}
                    </li>
                  );
                })}
              </ul>
            </aside>
          </div>
        )}

        {forChannel.length > 1 ? (
          <details className="text-[12.5px]">
            <summary className="cursor-pointer text-muted">Histórico de versões ({forChannel.length})</summary>
            <ul className="mt-2 divide-y divide-border rounded-md border border-border">
              {forChannel.map((v) => (
                <li key={v.id}>
                  <button type="button" onClick={() => { setSelectedId(v.id); setDraft(null); }} className={cn("flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-sunken", current?.id === v.id && "bg-sunken")}>
                    <span>v{v.version} · {TONE_LABEL[v.tone]} · {v.status === "editado" ? "editada" : v.status.replace("_", " ")}{v.simulated ? " · simulada" : ""}</span>
                    <span className="tabular text-faint">{new Date(v.createdAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</span>
                  </button>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
    </Card>
  );
}

// ---------------- Contato ----------------

export function ContactPanel(props: {
  leadId: string; stage: string; phone: string | null; instagram: string | null; maps: string | null; mapsQuery: string | null;
  blockers: Record<"whatsapp" | "instagram" | "ligacao", string[]>; consent: string; waStatus: string; versions: VersionView[]; siteProprio: boolean;
}) {
  const { pending, error, act, setError } = useAct();
  const [versionId, setVersionId] = useState<string>(props.versions.find((v) => v.channel !== "ligacao")?.id ?? "");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [suggest, setSuggest] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const [outcome, setOutcome] = useState("sem_resposta");
  const [outcomeNote, setOutcomeNote] = useState("");
  const [info, setInfo] = useState<string | null>(null);
  const selected = props.versions.find((v) => v.id === versionId);
  const textVersions = props.versions.filter((v) => v.channel !== "ligacao");

  function open(channel: "whatsapp" | "instagram" | "ligacao") {
    setError(null);
    // Abre a aba no gesto do usuário (evita bloqueio de pop-up) e corta o vínculo com esta página.
    const win = channel === "ligacao" ? null : window.open("", "_blank");
    if (win) win.opener = null;
    act(() => A.openChannelAction(props.leadId, channel, channel === "ligacao" ? null : versionId || null), async (d) => {
      if (channel === "instagram" && d.text) await navigator.clipboard.writeText(d.text).catch(() => undefined);
      if (win) win.location.href = d.url;
      else window.location.href = d.url;
      setInfo(channel === "ligacao" ? "Tentativa de ligação registrada." : `Canal aberto. Depois de enviar, clique em “Confirmar envio”.${channel === "instagram" ? " A mensagem foi copiada." : ""}`);
    });
  }

  const mapsHref = props.maps ?? (props.mapsQuery ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(props.mapsQuery)}` : null);

  return (
    <Card>
      <CardHeader title="Contato" description="Abrir um canal não muda a etapa nem registra envio." />
      <div className="space-y-3 p-4">
        {textVersions.length ? (
          <div>
            <Label htmlFor="ver">Texto a usar</Label>
            <Select id="ver" value={versionId} onChange={(e) => setVersionId(e.target.value)}>
              {textVersions.map((v) => <option key={v.id} value={v.id}>{CHANNEL_LABEL[v.channel]} v{v.version} — {v.body.slice(0, 50)}…</option>)}
            </Select>
          </div>
        ) : null}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Button variant="primary" disabled={pending || props.blockers.whatsapp.length > 0} onClick={() => open("whatsapp")} title={props.blockers.whatsapp.join(" ")}>
            <MessageCircle /> WhatsApp
          </Button>
          <Button disabled={pending || props.blockers.instagram.length > 0} onClick={() => open("instagram")} title={props.blockers.instagram.join(" ")}>
            <Instagram /> Instagram
          </Button>
          <Button disabled={pending || props.blockers.ligacao.length > 0} onClick={() => open("ligacao")} title={props.blockers.ligacao.join(" ")}>
            <Phone /> Ligar
          </Button>
          {mapsHref ? <Button asChild><a href={mapsHref} target="_blank" rel="noopener noreferrer"><MapPin /> Maps</a></Button> : <Button disabled><MapPin /> Maps</Button>}
        </div>
        {props.blockers.whatsapp.length ? (
          <p className="text-[12px] text-muted">WhatsApp indisponível: {props.blockers.whatsapp.join(" ")} {props.waStatus === "provavel" ? "Celular válido indica WhatsApp provável, mas não equivale a permissão." : ""}</p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={!selected || pending} onClick={() => setConfirmOpen(true)}><Check /> Confirmar envio</Button>
          <Button size="sm" variant="ghost" onClick={() => setConsentOpen(true)}>Registrar autorização WhatsApp</Button>
          {props.siteProprio && !props.instagram ? (
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => act(() => A.findInstagramAction(props.leadId), (d) => setInfo(d.found ? `Instagram encontrado: ${d.found}` : d.error ?? "Nada encontrado"))}>
              <Instagram /> Buscar Instagram no site
            </Button>
          ) : null}
        </div>
        {info ? <Notice tone="ok">{info}</Notice> : null}
        {suggest ? (
          <Notice tone="info" title="Envio registrado">
            <div className="mt-1 flex items-center gap-2">
              <span>Avançar este lead para “Contatado”?</span>
              <Button size="sm" variant="primary" onClick={() => act(() => A.moveStageAction(props.leadId, "contatado"), () => setSuggest(false))}>Avançar</Button>
              <Button size="sm" variant="ghost" onClick={() => setSuggest(false)}>Agora não</Button>
            </div>
          </Notice>
        ) : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}

        <form className="grid grid-cols-[1fr_auto] gap-2 border-t border-border pt-3" onSubmit={(e) => { e.preventDefault(); act(() => A.recordOutcomeAction(props.leadId, outcome, outcomeNote), () => { setOutcomeNote(""); setInfo("Resultado registrado."); }); }}>
          <div className="col-span-2 sm:col-span-1">
            <Label htmlFor="outcome">Resultado da interação</Label>
            <Select id="outcome" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
              <option value="sem_resposta">Sem resposta</option>
              <option value="respondeu_interessado">Respondeu — interessado</option>
              <option value="respondeu_sem_interesse">Respondeu — sem interesse</option>
              <option value="ligacao_atendida">Ligação atendida</option>
              <option value="ligacao_nao_atendida">Ligação não atendida</option>
              <option value="numero_errado">Número/perfil errado</option>
              <option value="pediu_para_nao_contatar">Pediu para não ser contatado</option>
              <option value="outro">Outro</option>
            </Select>
          </div>
          <div className="col-span-2">
            <Input aria-label="Observação do resultado" placeholder="Observação (opcional)" value={outcomeNote} onChange={(e) => setOutcomeNote(e.target.value)} />
          </div>
          <Button type="submit" size="sm" disabled={pending} className="col-span-2 justify-self-start">Registrar resultado</Button>
        </form>
      </div>

      <Modal open={confirmOpen} onClose={() => setConfirmOpen(false)} title="Confirmar envio manual">
        {selected ? (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              const ch = (new FormData(e.currentTarget).get("channel") as "whatsapp" | "instagram") ?? "whatsapp";
              act(() => A.confirmSentAction(props.leadId, selected.id, ch), (d) => { setConfirmOpen(false); setSuggest(!!d.suggestStage); });
            }}
          >
            <p className="text-[12.5px] text-muted">Será salva a versão exata abaixo, com canal e data.</p>
            <blockquote className="whitespace-pre-wrap rounded-md bg-sunken p-3 text-[12.5px]">{selected.body}</blockquote>
            <div>
              <Label htmlFor="sent-ch">Canal usado</Label>
              <Select id="sent-ch" name="channel" defaultValue={selected.channel === "instagram" ? "instagram" : "whatsapp"}>
                <option value="whatsapp">WhatsApp</option>
                <option value="instagram">Instagram</option>
              </Select>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setConfirmOpen(false)}>Cancelar</Button>
              <Button type="submit" variant="primary" disabled={pending}>Confirmar que enviei</Button>
            </div>
          </form>
        ) : null}
      </Modal>

      <Modal open={consentOpen} onClose={() => setConsentOpen(false)} title="Autorização para WhatsApp Business">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            act(() => A.setConsentAction(props.leadId, fd.get("consent") as "autorizado", (fd.get("note") as string) || null, fd.get("confirm") === "on"), () => setConsentOpen(false));
          }}
        >
          <p className="text-[12.5px] text-muted">Registre como a empresa autorizou o contato (ex.: formulário, conversa prévia). Formato de telefone não é permissão.</p>
          <div>
            <Label htmlFor="consent">Situação</Label>
            <Select id="consent" name="consent" defaultValue={props.consent}>
              <option value="autorizado">Autorizado</option>
              <option value="recusado">Recusado</option>
              <option value="nao_registrada">Não registrada</option>
            </Select>
          </div>
          <div><Label htmlFor="c-note">Como foi obtida</Label><Input id="c-note" name="note" maxLength={300} /></div>
          <label className="flex items-center gap-2 text-[12.5px]"><input type="checkbox" name="confirm" /> Confirmei que o número é o WhatsApp da empresa</label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setConsentOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" disabled={pending}>Salvar</Button>
          </div>
        </form>
      </Modal>
    </Card>
  );
}

// ---------------- Follow-up ----------------

export function FollowupPanel({ leadId, next }: { leadId: string; next: string | null }) {
  const { pending, error, act } = useAct();
  const local = next ? new Date(new Date(next).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "";
  const [when, setWhen] = useState(local);
  const late = isOverdue(next);
  return (
    <Card>
      <CardHeader title="Próximo follow-up" description={next ? `${late ? "Atrasado — " : ""}${new Date(next).toLocaleString("pt-BR", { dateStyle: "full", timeStyle: "short" })}` : "Nenhum agendado"} />
      <form className="flex flex-wrap items-end gap-2 p-4" onSubmit={(e) => { e.preventDefault(); act(() => A.setFollowupAction(leadId, when ? new Date(when).toISOString() : null)); }}>
        <div>
          <Label htmlFor="fu">Data e hora</Label>
          <Input id="fu" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} className="w-auto" />
        </div>
        <Button type="submit" size="md" variant="primary" disabled={pending}>Salvar</Button>
        {next ? <Button type="button" variant="ghost" disabled={pending} onClick={() => { setWhen(""); act(() => A.setFollowupAction(leadId, null)); }}>Remover</Button> : null}
        {error ? <p className="w-full text-[12px] text-danger">{error}</p> : null}
      </form>
    </Card>
  );
}

// ---------------- Não contatar ----------------

export function DncPanel({ leadId, dnc, reason }: { leadId: string; dnc: boolean; reason: string | null }) {
  const { pending, error, act } = useAct();
  const [why, setWhy] = useState("");
  return (
    <Card className={dnc ? "border-danger/40" : undefined}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <div>
          <p className="text-[13px] font-semibold">Não contatar</p>
          <p className="text-[12px] text-muted">{dnc ? `Ativo${reason ? ` — ${reason}` : ""}. Bloqueia abordagens, lotes e permanece após reimportação.` : "Use quando a empresa pedir para não ser contatada (oposição)."}</p>
        </div>
        {dnc ? (
          <Button variant="secondary" disabled={pending} onClick={() => { if (confirm("Remover a marcação “Não contatar”? Faça isso só se a empresa autorizou novamente.")) act(() => A.setDncAction(leadId, false)); }}>Remover</Button>
        ) : (
          <div className="flex items-center gap-2">
            <Input aria-label="Motivo" placeholder="Motivo" value={why} onChange={(e) => setWhy(e.target.value)} className="w-40" />
            <Button variant="danger" disabled={pending} onClick={() => act(() => A.setDncAction(leadId, true, why || undefined))}>Marcar</Button>
          </div>
        )}
      </div>
      {error ? <p className="px-4 pb-3 text-[12px] text-danger">{error}</p> : null}
      <div className="border-t border-border px-4 py-2.5">
        <button
          type="button"
          className="text-[12px] text-muted hover:text-danger"
          disabled={pending}
          onClick={() => { if (confirm("Excluir este lead e todo o histórico, evidências e mensagens? Não dá para desfazer.")) act(() => A.deleteLeadAction(leadId)); }}
        >
          Excluir lead definitivamente
        </button>
      </div>
    </Card>
  );
}

// ---------------- Notas e histórico ----------------

const KIND_LABEL: Record<string, string> = {
  nota: "Nota", canal_aberto: "Canal aberto", envio_confirmado: "Envio confirmado", tentativa_ligacao: "Tentativa de ligação",
  resultado: "Resultado", etapa: "Etapa", followup: "Follow-up", nao_contatar: "Não contatar", consentimento: "Autorização", edicao: "Edição",
};

export function NotesPanel({ leadId, items }: { leadId: string; items: { id: string; kind: string; channel: string | null; note: string | null; outcome: string | null; from: string | null; to: string | null; body: string | null; at: string }[] }) {
  const { pending, error, act } = useAct();
  const [note, setNote] = useState("");
  return (
    <Card>
      <CardHeader title="Notas e histórico" />
      <form className="flex gap-2 p-4 pb-2" onSubmit={(e) => { e.preventDefault(); act(() => A.addNoteAction(leadId, note), () => setNote("")); }}>
        <Input aria-label="Nova nota" placeholder="Escreva uma nota…" value={note} onChange={(e) => setNote(e.target.value)} />
        <Button type="submit" disabled={pending || !note.trim()}>Adicionar</Button>
      </form>
      {error ? <p className="px-4 text-[12px] text-danger">{error}</p> : null}
      <ol className="max-h-[420px] divide-y divide-border overflow-y-auto">
        {items.length === 0 ? <li className="px-4 py-4 text-[12.5px] text-muted">Sem histórico ainda.</li> : null}
        {items.map((i) => (
          <li key={i.id} className="px-4 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium">
                {KIND_LABEL[i.kind] ?? i.kind}
                {i.channel ? <span className="font-normal text-muted"> · {CHANNEL_LABEL[i.channel as Channel] ?? i.channel}</span> : null}
              </span>
              <time className="tabular text-[11.5px] text-faint" dateTime={i.at}>{new Date(i.at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</time>
            </div>
            {i.kind === "etapa" ? <p className="text-[12.5px] text-muted">{STAGE_LABELS[i.from ?? ""]} → {STAGE_LABELS[i.to ?? ""]}</p> : null}
            {i.outcome ? <p className="text-[12.5px] text-muted">{i.outcome.replace(/_/g, " ")}</p> : null}
            {i.note ? <p className="text-[12.5px]">{i.note}</p> : null}
            {i.body ? <blockquote className="mt-1 whitespace-pre-wrap rounded bg-sunken p-2 text-[12px]">{i.body}</blockquote> : null}
          </li>
        ))}
      </ol>
    </Card>
  );
}

// ---------------- Evidências ----------------

export function EvidencePanel(props: {
  leadId: string; provider: string; canLoadReviews: boolean; simulatedProvider: boolean;
  evidence: { id: string; kind: string; source: string; body: string; rating: number | null; author: string | null; when: string | null; uses: string[] }[];
  factIds: { id: string; label: string; value: string }[];
}) {
  const { pending, error, act } = useAct();
  const [text, setText] = useState("");
  const [transient, setTransient] = useState<{ text: string; rating: number | null; author: string | null; relativeTime: string | null }[] | null>(null);
  let n = 0;
  const evLabel = props.evidence.map((e) => (e.uses.includes("ia") ? `ev:${++n}` : null));
  return (
    <Card>
      <CardHeader
        title="Evidências"
        description="Até 5. Uma opinião isolada é ocorrência pontual."
        actions={props.canLoadReviews ? (
          <Button size="sm" disabled={pending} onClick={() => act(() => A.loadReviewsAction(props.leadId, props.provider), (d) => setTransient(d.stored ? null : d.reviews))}>
            Carregar avaliações
          </Button>
        ) : null}
      />
      <ul className="divide-y divide-border">
        {props.evidence.length === 0 && !transient ? <li className="px-4 py-4 text-[12.5px] text-muted">Nenhuma evidência. Adicione um trecho relevante ou carregue avaliações autorizadas.</li> : null}
        {props.evidence.map((e, i) => (
          <li key={e.id} className="px-4 py-2.5">
            <div className="flex items-center justify-between gap-2 text-[11.5px] text-muted">
              <span>
                <code className="rounded bg-sunken px-1">{evLabel[i] ?? "—"}</code> {e.kind === "avaliacao" ? "Avaliação" : "Manual"}
                {e.rating ? ` · ${e.rating}★` : ""} · {e.source === "google_places" ? "Google" : e.source === "simulado" ? "Simulado" : "Manual"}
                {e.author ? ` · ${e.author}` : ""}{e.when ? ` · ${e.when}` : ""}
                {!e.uses.includes("ia") ? " · não enviada à IA" : ""}
              </span>
              <button type="button" className="text-faint hover:text-danger" onClick={() => act(() => A.removeEvidenceAction(props.leadId, e.id))}>Remover</button>
            </div>
            <p className="mt-0.5 text-[12.5px]">{e.body}</p>
          </li>
        ))}
        {transient?.map((r, i) => (
          <li key={`t${i}`} className="px-4 py-2.5">
            <p className="text-[11.5px] text-muted">Avaliação do Google (ordem: relevância) · {r.author ?? "Autor"}{r.relativeTime ? ` · ${r.relativeTime}` : ""} · exibição apenas, não armazenada</p>
            <p className="mt-0.5 text-[12.5px]">{r.text}</p>
          </li>
        ))}
      </ul>
      {transient?.length ? <p className="px-4 pb-2 text-[11px] text-faint">Avaliações fornecidas pelo Google. Atribuição exibida conforme os termos do Google Maps Platform.</p> : null}
      {props.evidence.length < 5 ? (
        <form className="flex gap-2 border-t border-border p-3" onSubmit={(e) => { e.preventDefault(); act(() => A.addEvidenceAction(props.leadId, text, null), () => setText("")); }}>
          <Input aria-label="Nova evidência" placeholder="Trecho verificável (ex.: comentário público, observação)" value={text} onChange={(e) => setText(e.target.value)} />
          <Button type="submit" disabled={pending || !text.trim()}>Adicionar</Button>
        </form>
      ) : null}
      {error ? <p className="px-4 pb-3 text-[12px] text-danger">{error}</p> : null}
      {props.simulatedProvider ? <p className="px-4 pb-3 text-[11px] text-faint">Avaliações do provedor simulado são fictícias.</p> : null}
      <a className="sr-only" href="#draft">Ir para o rascunho <ExternalLink /></a>
    </Card>
  );
}
