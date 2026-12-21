import { getEnv } from "@/lib/env";
import { requireCtx } from "@/lib/server/session";
import { getSettings } from "@/lib/server/settings";
import { maxAttainable } from "@/lib/domain/score";
import { PRICE_TABLE_DATE } from "@/lib/domain/pricing";
import { ALL_PLACES_USES } from "@/lib/env";
import { Badge, Card, CardHeader, PageHeader } from "@/components/ui";
import { SettingsForm } from "./settings-form";

export default async function SettingsPage() {
  const ctx = await requireCtx();
  const s = await getSettings(ctx);
  const env = getEnv();
  return (
    <>
      <PageHeader title="Configurações" description="Pesos e faixas do score, preferências de geração e orçamento desta conta." />
      <SettingsForm initial={s} maxNow={maxAttainable(s.score)} />
      <Card className="mt-4">
        <CardHeader title="Integrações e permissões (somente leitura)" description="Definidas no ambiente do servidor. Veja o README." />
        <dl className="grid gap-x-6 gap-y-2 p-4 text-[12.5px] sm:grid-cols-2">
          <dt className="text-muted">Modo</dt><dd>{env.mode === "local" ? "Local (PGlite, simulado)" : "Supabase"}</dd>
          <dt className="text-muted">Modelo de IA</dt><dd>{env.anthropicKey ? env.anthropicModel : "Gerador simulado (sem ANTHROPIC_API_KEY)"}</dd>
          <dt className="text-muted">Google Places</dt><dd>{env.placesKey ? "Chave configurada" : "Não configurado"}</dd>
          <dt className="text-muted">Usos autorizados do Places</dt>
          <dd className="flex flex-wrap gap-1">{ALL_PLACES_USES.map((u) => <Badge key={u} tone={env.placesUses.includes(u) ? "ok" : "neutral"}>{u}{env.placesUses.includes(u) ? "" : " ✗"}</Badge>)}</dd>
          <dt className="text-muted">Retenção Places</dt><dd>Localização {env.placesRetention.locationDays} dias · conteúdo {env.placesRetention.contentDays} dias</dd>
          <dt className="text-muted">Tabela de preços</dt><dd>{PRICE_TABLE_DATE}</dd>
        </dl>
      </Card>
    </>
  );
}
