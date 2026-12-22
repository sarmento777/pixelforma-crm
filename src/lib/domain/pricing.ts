/**
 * Tabela de preços usada nas estimativas. Valores em USD por requisição (faixa 0–100 mil/mês).
 * Fonte: Google Maps Platform core services pricing list, consultada em 2026-12-21.
 * Revise antes de produção: preços e cotas gratuitas mudam.
 */
export const PRICE_TABLE_DATE = "2026-12-21";
export const PRICE_CURRENCY = "USD";

export interface Sku {
  id: string;
  label: string;
  usdPer1000: number;
  freeMonthly: number;
  verified: boolean;
}

export const SKUS = {
  textSearchPro: { id: "4FDA-34B1-A910", label: "Places API Text Search Pro", usdPer1000: 32, freeMonthly: 5000, verified: true },
  textSearchEnterprise: { id: "E967-44BC-B44D", label: "Places API Text Search Enterprise", usdPer1000: 35, freeMonthly: 1000, verified: true },
  placeDetailsPro: { id: "4ED6-464A-2AFC", label: "Places API Place Details Pro", usdPer1000: 17, freeMonthly: 5000, verified: true },
  placeDetailsEnterpriseAtmosphere: { id: "details-enterprise-atmosphere", label: "Places API Place Details Enterprise + Atmosphere", usdPer1000: 25, freeMonthly: 1000, verified: false },
} satisfies Record<string, Sku>;

export const unitPrice = (sku: Sku) => sku.usdPer1000 / 1000;

/**
 * Por que Text Search Enterprise e não Pro + Details por lead:
 * telefone, site, nota e nº de avaliações exigem SKU Enterprise. Uma página do Text Search Enterprise
 * traz até 20 lugares por US$ 0,035 (~US$ 0,00175/lead); Place Details por lead custaria ≥ US$ 0,017.
 * Avaliações (Atmosphere) ficam sob demanda, por lead, na ficha.
 */
export const DISCOVERY_SKU = SKUS.textSearchEnterprise;
export const REVIEWS_SKU = SKUS.placeDetailsEnterpriseAtmosphere;

export interface DiscoveryEstimateInput {
  queries: number;
  maxPagesPerQuery?: number;
  retryFactor?: number;
  subdivisionFactor?: number;
}

export interface CostEstimate {
  currency: string;
  priceTableDate: string;
  minUsd: number;
  maxUsd: number;
  requestsMin: number;
  requestsMax: number;
  assumptions: string[];
  lines: { sku: string; requests: string; usd: string }[];
}

const round = (n: number) => Math.round(n * 10000) / 10000;

export function estimateDiscovery(input: DiscoveryEstimateInput): CostEstimate {
  const pages = input.maxPagesPerQuery ?? 3;
  const retry = input.retryFactor ?? 0.1;
  const sub = input.subdivisionFactor ?? 0.15;
  const price = unitPrice(DISCOVERY_SKU);
  const requestsMin = input.queries;
  const requestsMax = Math.ceil(input.queries * pages * (1 + sub) * (1 + retry));
  return {
    currency: PRICE_CURRENCY,
    priceTableDate: PRICE_TABLE_DATE,
    minUsd: round(requestsMin * price),
    maxUsd: round(requestsMax * price),
    requestsMin,
    requestsMax,
    assumptions: [
      `${DISCOVERY_SKU.label}: US$ ${DISCOVERY_SKU.usdPer1000.toFixed(2)} por 1.000 requisições (faixa até 100 mil/mês), tabela de ${PRICE_TABLE_DATE}.`,
      `Cada página traz até 20 resultados; até ${pages} páginas por consulta (limite documentado de 60 resultados).`,
      `Reserva de ${Math.round(sub * 100)}% para subdividir áreas que atingirem o limite.`,
      `Reserva de ${Math.round(retry * 100)}% para retentativas e chamadas de resultado incerto (podem ser cobradas).`,
      `Cota gratuita mensal (${DISCOVERY_SKU.freeMonthly.toLocaleString("pt-BR")} eventos) tratada como HIPÓTESE e NÃO descontada: depende do uso já feito no mês.`,
      "Cobrança real pode vir em BRL conforme a conta de faturamento do Google Cloud.",
    ],
    lines: [
      { sku: DISCOVERY_SKU.label, requests: `${requestsMin}–${requestsMax}`, usd: `${round(requestsMin * price)}–${round(requestsMax * price)}` },
    ],
  };
}

/** Descoberta por dados abertos (Overture Maps): sem cobrança por consulta. */
export function estimateOpenData(input: { areas: number; source?: "overture" | "cnpj" }): CostEstimate {
  if (input.source === "cnpj") {
    return {
      currency: PRICE_CURRENCY, priceTableDate: PRICE_TABLE_DATE, minUsd: 0, maxUsd: 0, requestsMin: 0, requestsMax: 0,
      assumptions: ["Busca na base local do CNPJ (dados abertos da Receita Federal): sem custo e sem chamadas externas."],
      lines: [{ sku: "Receita Federal — base local do CNPJ", requests: "0", usd: "0" }],
    };
  }
  return {
    currency: PRICE_CURRENCY,
    priceTableDate: PRICE_TABLE_DATE,
    minUsd: 0,
    maxUsd: 0,
    requestsMin: input.areas,
    requestsMax: input.areas,
    assumptions: [
      "Overture Maps é um conjunto de dados abertos (CDLA-Permissive-2.0 / Apache-2.0): não há cobrança por consulta nem chave.",
      "O CRM baixa só os trechos dos arquivos que cobrem cada cidade (alguns MB por cidade; capitais podem passar de 50 MB).",
      "Não traz nota nem nº de avaliações: o score usa telefone, site, Instagram e situação de funcionamento.",
    ],
    lines: [{ sku: "Overture Maps — leitura de dados abertos", requests: String(input.areas), usd: "0" }],
  };
}

export function estimateGeneration(leads: number, perCallUsd: number): CostEstimate {
  const max = round(leads * perCallUsd * 2); // até 1 retentativa de validação
  return {
    currency: PRICE_CURRENCY,
    priceTableDate: PRICE_TABLE_DATE,
    minUsd: round(leads * perCallUsd),
    maxUsd: max,
    requestsMin: leads,
    requestsMax: leads * 2,
    assumptions: [
      `Custo por geração estimado em US$ ${perCallUsd} (AI_ESTIMATED_COST_PER_CALL_USD) — confira o preço do modelo configurado.`,
      "Até 1 retentativa quando a validação do formato falha.",
    ],
    lines: [{ sku: "Anthropic Messages API", requests: `${leads}–${leads * 2}`, usd: `${round(leads * perCallUsd)}–${max}` }],
  };
}
