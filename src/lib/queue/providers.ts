import type { PlacesRetentionPolicy } from "@/lib/domain/provenance";
import { googlePlacesProvider, simulatedProvider, type DiscoveryProvider, type Scope } from "@/lib/providers/places";

export interface ProviderConfig {
  placesKey: string;
  placesUses: string[];
  placesRetention: PlacesRetentionPolicy;
  simulatedProvider: boolean;
  overtureEnabled: boolean;
  /** Base local do CNPJ: habilitada e com índice pronto. */
  cnpj?: { enabled: boolean; ready: boolean };
}

export interface ProviderAvailability {
  id: "google_places" | "simulado" | "overture" | "cnpj";
  label: string;
  simulated: boolean;
  /** Sem custo por consulta (dados abertos): dispensa teto de orçamento. */
  free: boolean;
  scopes: Record<Scope, { enabled: boolean; reason?: string }>;
}

const MISSING_USE: Record<string, string> = {
  consulta: "consulta à API",
  retencao: "retenção dos dados no CRM",
  busca_em_lote: "busca em lote (estado/Brasil)",
};

/** Habilita cada escopo apenas quando os usos necessários foram declarados como autorizados. */
export function providerAvailability(cfg: ProviderConfig): ProviderAvailability[] {
  const out: ProviderAvailability[] = [];
  if (cfg.simulatedProvider) {
    out.push({
      id: "simulado",
      label: "Simulado (dados fictícios, sem custo real)",
      simulated: true,
      free: false,
      scopes: { cidade: { enabled: true }, estado: { enabled: true }, brasil: { enabled: true } },
    });
  }
  if (cfg.overtureEnabled) {
    out.push({
      id: "overture",
      label: "Overture Maps (dados abertos, gratuito)",
      simulated: false,
      free: true,
      scopes: {
        cidade: { enabled: true },
        estado: { enabled: true },
        brasil: { enabled: false, reason: "O Brasil inteiro é grande demais para baixar de uma vez. Busque por estado." },
      },
    });
  }
  if (cfg.cnpj?.enabled) {
    const reason = cfg.cnpj.ready ? undefined : "Baixe a base do CNPJ primeiro (quadro “Base do CNPJ” nesta página).";
    const st = reason ? { enabled: false, reason } : { enabled: true };
    out.push({
      id: "cnpj",
      label: "Receita Federal — novas empresas (CNPJ, gratuito)",
      simulated: false,
      free: true,
      scopes: { cidade: st, estado: st, brasil: st },
    });
  }
  const g: ProviderAvailability = {
    id: "google_places",
    label: "Google Places API (New)",
    simulated: false,
    free: false,
    scopes: { cidade: { enabled: false }, estado: { enabled: false }, brasil: { enabled: false } },
  };
  const missing = (uses: string[]) => uses.filter((u) => !cfg.placesUses.includes(u));
  let base: string | undefined;
  if (!cfg.placesKey) base = "GOOGLE_PLACES_API_KEY não configurada.";
  else {
    const m = missing(["consulta", "retencao"]);
    if (m.length) base = `Uso não autorizado para o projeto: ${m.map((u) => MISSING_USE[u]).join(", ")}. Revise os termos do Google Maps Platform e declare em PLACES_AUTHORIZED_USES.`;
    else if (cfg.placesRetention.contentDays <= 0) base = "Retenção de conteúdo do Places não configurada (PLACES_RETENTION_CONTENT_DAYS = 0): os dados não podem ser guardados no CRM.";
  }
  g.scopes.cidade = base ? { enabled: false, reason: base } : { enabled: true };
  const batchMissing = missing(["busca_em_lote"]);
  const batchReason = base ?? (batchMissing.length ? `Busca em lote desabilitada: uso "${MISSING_USE.busca_em_lote}" não autorizado para o projeto.` : undefined);
  g.scopes.estado = batchReason ? { enabled: false, reason: batchReason } : { enabled: true };
  g.scopes.brasil = batchReason ? { enabled: false, reason: batchReason } : { enabled: true };
  out.push(g);
  return out;
}

export function makeProvider(id: string, cfg: ProviderConfig): DiscoveryProvider {
  if (id === "simulado" && cfg.simulatedProvider) return simulatedProvider();
  if (id === "google_places" && cfg.placesKey) return googlePlacesProvider(cfg.placesKey);
  throw new Error(`Provedor indisponível: ${id}`);
}
