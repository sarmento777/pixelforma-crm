/** Nomes dos provedores de descoberta exibidos na interface. */
export const PROVIDER_LABEL: Record<string, string> = {
  google_places: "Google Places",
  simulado: "Simulado",
  overture: "Overture Maps",
  cnpj: "Receita Federal (CNPJ)",
  anthropic: "IA",
  csv: "Importação CSV",
  manual: "Cadastro manual",
};

export const providerLabel = (id: string | null | undefined) => (id && PROVIDER_LABEL[id]) || "Cadastro manual";
