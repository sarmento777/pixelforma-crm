"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveSettingsAction } from "@/app/actions";
import { maxAttainable, DEFAULT_SCORE_CONFIG, type ScoreConfig } from "@/lib/domain/score";
import type { AccountSettings } from "@/lib/server/settings";
import { CHANNEL_LABEL, TONE_LABEL } from "@/lib/ai/facts";
import { Button, Card, CardHeader, Input, Label, Notice, Select } from "@/components/ui";

const W: [keyof ScoreConfig["weights"], string][] = [
  ["noSiteVerified", "Sem site próprio (verificado)"],
  ["socialOnly", "Só rede social/marketplace"],
  ["manyReviews", "Muitas avaliações"],
  ["highRating", "Nota alta"],
  ["lowRating", "Nota baixa"],
  ["whatsappConfirmed", "WhatsApp confirmado"],
];

export function SettingsForm({ initial, maxNow }: { initial: AccountSettings; maxNow: number }) {
  const router = useRouter();
  const [s, setS] = useState(initial);
  const [msg, setMsg] = useState<{ tone: "ok" | "danger"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const max = maxAttainable(s.score);
  const setW = (k: keyof ScoreConfig["weights"], v: string) => setS({ ...s, score: { ...s.score, weights: { ...s.score.weights, [k]: Math.round(Number(v) || 0) } } });

  return (
    <form
      className="grid gap-4 lg:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        setMsg(null);
        start(async () => {
          const r = await saveSettingsAction(s);
          setMsg(r.ok ? { tone: "ok", text: "Configurações salvas. Scores recalculados." } : { tone: "danger", text: r.error });
          router.refresh();
        });
      }}
    >
      <Card>
        <CardHeader title="Pesos do score" description={`Máximo atingível: ${max} (antes: ${maxNow}). Regras de presença e de nota são exclusivas.`} />
        <div className="grid grid-cols-2 gap-3 p-4">
          {W.map(([k, label]) => (
            <div key={k}>
              <Label htmlFor={`w-${k}`}>{label}</Label>
              <Input id={`w-${k}`} type="number" min={0} max={100} step={1} value={s.score.weights[k]} onChange={(e) => setW(k, e.target.value)} />
            </div>
          ))}
          <div><Label htmlFor="t-rev">Mín. de avaliações</Label><Input id="t-rev" type="number" min={1} value={s.score.thresholds.reviewsMin} onChange={(e) => setS({ ...s, score: { ...s.score, thresholds: { ...s.score.thresholds, reviewsMin: Number(e.target.value) } } })} /></div>
          <div><Label htmlFor="t-high">Nota alta a partir de</Label><Input id="t-high" type="number" step="0.1" min={0} max={5} value={s.score.thresholds.highRatingMin} onChange={(e) => setS({ ...s, score: { ...s.score, thresholds: { ...s.score.thresholds, highRatingMin: Number(e.target.value) } } })} /></div>
          <div><Label htmlFor="t-low">Nota baixa abaixo de</Label><Input id="t-low" type="number" step="0.1" min={0} max={5} value={s.score.thresholds.lowRatingBelow} onChange={(e) => setS({ ...s, score: { ...s.score, thresholds: { ...s.score.thresholds, lowRatingBelow: Number(e.target.value) } } })} /></div>
          {max === 0 ? <div className="col-span-2"><Notice tone="warn">Máximo 0: todos os scores serão 0.</Notice></div> : null}
        </div>
        <div className="border-t border-border p-4">
          <p className="mb-2 text-[12px] font-medium text-muted">Faixas</p>
          <div className="grid grid-cols-2 gap-3">
            <div><Label htmlFor="b-hot">Quente a partir de</Label><Input id="b-hot" type="number" min={1} max={100} value={s.score.bands.hotMin} onChange={(e) => setS({ ...s, score: { ...s.score, bands: { ...s.score.bands, hotMin: Number(e.target.value) } } })} /></div>
            <div><Label htmlFor="b-warm">Morno a partir de</Label><Input id="b-warm" type="number" min={1} max={100} value={s.score.bands.warmMin} onChange={(e) => setS({ ...s, score: { ...s.score, bands: { ...s.score.bands, warmMin: Number(e.target.value) } } })} /></div>
          </div>
          <Button type="button" variant="ghost" size="sm" className="mt-3" onClick={() => setS({ ...s, score: DEFAULT_SCORE_CONFIG })}>Restaurar padrão</Button>
        </div>
      </Card>
      <div className="space-y-4">
        <Card>
          <CardHeader title="Preferências de geração" />
          <div className="grid grid-cols-2 gap-3 p-4">
            <div><Label htmlFor="g-ch">Canal padrão</Label><Select id="g-ch" value={s.generation.defaultChannel} onChange={(e) => setS({ ...s, generation: { ...s.generation, defaultChannel: e.target.value as never } })}>{Object.entries(CHANNEL_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
            <div><Label htmlFor="g-tone">Tom padrão</Label><Select id="g-tone" value={s.generation.defaultTone} onChange={(e) => setS({ ...s, generation: { ...s.generation, defaultTone: e.target.value as never } })}>{Object.entries(TONE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
          </div>
        </Card>
        <Card>
          <CardHeader title="Orçamento" description="Tetos sugeridos ao criar jobs (USD). O teto de cada job é confirmado na criação." />
          <div className="grid grid-cols-2 gap-3 p-4">
            <div><Label htmlFor="o-disc">Descoberta</Label><Input id="o-disc" type="number" step="0.01" min={0} value={s.budget.defaultJobCapUsd} onChange={(e) => setS({ ...s, budget: { ...s.budget, defaultJobCapUsd: Number(e.target.value) } })} /></div>
            <div><Label htmlFor="o-ai">Rascunhos em lote</Label><Input id="o-ai" type="number" step="0.01" min={0} value={s.budget.aiJobCapUsd} onChange={(e) => setS({ ...s, budget: { ...s.budget, aiJobCapUsd: Number(e.target.value) } })} /></div>
          </div>
        </Card>
        {msg ? <Notice tone={msg.tone}>{msg.text}</Notice> : null}
        <Button type="submit" variant="primary" disabled={pending}>{pending ? "Salvando…" : "Salvar e recalcular scores"}</Button>
      </div>
    </form>
  );
}
