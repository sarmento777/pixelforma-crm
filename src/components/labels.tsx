import { Badge } from "./ui";

export const SITE_LABEL: Record<string, string> = {
  site_proprio: "Site próprio",
  rede_social: "Rede social/marketplace",
  ausencia_verificada: "Sem site (verificado)",
  desconhecido: "Desconhecido",
};
export const WA_LABEL: Record<string, string> = {
  desconhecido: "Desconhecido",
  provavel: "Provável",
  confirmado: "Confirmado",
  nao_whatsapp: "Sem WhatsApp",
};
export const STATUS_LABEL: Record<string, string> = {
  ativo: "Ativo",
  temporariamente_fechado: "Temporariamente fechado",
  permanentemente_fechado: "Permanentemente fechado",
  desconhecido: "Desconhecido",
};
export const STAGE_LABELS: Record<string, string> = {
  novo: "Novo",
  contatado: "Contatado",
  respondeu: "Respondeu",
  reuniao: "Reunião",
  proposta: "Proposta",
  fechado: "Fechado",
  perdido: "Perdido",
};

/** Classificação sempre em texto, além da cor. */
export function BandBadge({ band, score }: { band: string; score?: number }) {
  const tone = band === "quente" ? "hot" : band === "morno" ? "warm" : "cold";
  const label = band === "quente" ? "Quente" : band === "morno" ? "Morno" : "Frio";
  return (
    <Badge tone={tone} className="tabular">
      {score !== undefined ? <span className="font-semibold">{score}</span> : null}
      {label}
    </Badge>
  );
}

export function StatusBadge({ status }: { status: string }) {
  if (status === "ativo") return null;
  return <Badge tone={status === "permanentemente_fechado" ? "danger" : status === "temporariamente_fechado" ? "warm" : "neutral"}>{STATUS_LABEL[status] ?? status}</Badge>;
}

export function SimulatedBadge() {
  return <Badge tone="info">Simulado</Badge>;
}
