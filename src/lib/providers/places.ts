import { DISCOVERY_SKU, REVIEWS_SKU, unitPrice } from "@/lib/domain/pricing";
import type { BusinessStatus } from "@/lib/domain/score";

export type Scope = "cidade" | "estado" | "brasil";

export interface PlaceResult {
  id: string;
  name: string;
  address: string | null;
  neighborhood: string | null;
  lat: number | null;
  lng: number | null;
  businessStatus: BusinessStatus;
  mapsUrl: string | null;
  phone: string | null;
  website: string | null;
  rating: number | null;
  ratingCount: number | null;
  hours: string | null;
}

export interface TextSearchPage {
  places: PlaceResult[];
  nextPageToken?: string;
}

export interface PlaceReview {
  text: string;
  rating: number | null;
  author: string | null;
  authorUri: string | null;
  relativeTime: string | null;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    public transient: boolean,
    public opts: { status?: number; retryAfterMs?: number; uncertain?: boolean } = {},
  ) {
    super(message);
  }
}

export interface DiscoveryProvider {
  id: "google_places" | "simulado";
  label: string;
  simulated: boolean;
  scopes: Scope[];
  costPerRequestUsd: number;
  pageSize: number;
  maxResultsPerQuery: number;
  textSearch(q: { text: string; pageToken?: string; seed: string }): Promise<TextSearchPage>;
  reviews?(placeId: string): Promise<{ reviews: PlaceReview[]; costUsd: number }>;
}

// ---------------- Google Places API (New) ----------------

/** Máscara explícita do Text Search: campos Enterprise necessários ao score, sem avaliações (Atmosphere). */
export const TEXT_SEARCH_FIELD_MASK = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.addressComponents",
  "places.location",
  "places.businessStatus",
  "places.googleMapsUri",
  "places.internationalPhoneNumber",
  "places.websiteUri",
  "places.rating",
  "places.userRatingCount",
  "places.regularOpeningHours.weekdayDescriptions",
  "nextPageToken",
].join(",");

/** Detalhes sob demanda: só avaliações. */
export const REVIEWS_FIELD_MASK = "id,reviews";

function mapStatus(s: string | undefined): BusinessStatus {
  if (s === "OPERATIONAL") return "ativo";
  if (s === "CLOSED_TEMPORARILY") return "temporariamente_fechado";
  if (s === "CLOSED_PERMANENTLY") return "permanentemente_fechado";
  return "desconhecido";
}

function retryAfterMs(h: string | null): number | undefined {
  if (!h) return undefined;
  const secs = Number(h);
  if (Number.isFinite(secs)) return secs * 1000;
  const d = Date.parse(h);
  return Number.isFinite(d) ? Math.max(0, d - Date.now()) : undefined;
}

type GPlace = {
  id: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  addressComponents?: { longText?: string; types?: string[] }[];
  location?: { latitude?: number; longitude?: number };
  businessStatus?: string;
  googleMapsUri?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  rating?: number;
  userRatingCount?: number;
  regularOpeningHours?: { weekdayDescriptions?: string[] };
};

export function mapGooglePlace(p: GPlace): PlaceResult {
  const comp = (t: string) => p.addressComponents?.find((c) => c.types?.includes(t))?.longText ?? null;
  return {
    id: p.id,
    name: p.displayName?.text ?? "(sem nome)",
    address: p.formattedAddress ?? null,
    neighborhood: comp("sublocality_level_1") ?? comp("sublocality") ?? comp("neighborhood"),
    lat: p.location?.latitude ?? null,
    lng: p.location?.longitude ?? null,
    businessStatus: mapStatus(p.businessStatus),
    mapsUrl: p.googleMapsUri ?? null,
    phone: p.internationalPhoneNumber ?? null,
    website: p.websiteUri ?? null,
    rating: p.rating ?? null,
    ratingCount: p.userRatingCount ?? null,
    hours: p.regularOpeningHours?.weekdayDescriptions?.join("; ") ?? null,
  };
}

export function googlePlacesProvider(apiKey: string, fetchImpl: typeof fetch = fetch): DiscoveryProvider {
  async function call(url: string, init: RequestInit, mask: string) {
    let res: Response;
    try {
      res = await fetchImpl(url, {
        ...init,
        headers: { "content-type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": mask },
        signal: AbortSignal.timeout(15000),
      });
    } catch (e) {
      // A requisição pode ter chegado ao Google e sido cobrada: resultado incerto.
      throw new ProviderError(`Falha de rede: ${(e as Error).name}`, true, { uncertain: true });
    }
    if (res.status === 429 || res.status >= 500) {
      throw new ProviderError(`HTTP ${res.status}`, true, { status: res.status, retryAfterMs: retryAfterMs(res.headers.get("retry-after")) });
    }
    if (!res.ok) {
      // Não registramos o corpo (pode conter dados restritos); apenas o status.
      throw new ProviderError(`HTTP ${res.status}`, false, { status: res.status });
    }
    return res.json();
  }
  return {
    id: "google_places",
    label: "Google Places API (New)",
    simulated: false,
    scopes: ["cidade", "estado", "brasil"],
    costPerRequestUsd: unitPrice(DISCOVERY_SKU),
    pageSize: 20,
    maxResultsPerQuery: 60,
    async textSearch({ text, pageToken }) {
      const body = { textQuery: text, languageCode: "pt-BR", regionCode: "BR", pageSize: 20, ...(pageToken ? { pageToken } : {}) };
      const json = (await call("https://places.googleapis.com/v1/places:searchText", { method: "POST", body: JSON.stringify(body) }, TEXT_SEARCH_FIELD_MASK)) as {
        places?: GPlace[];
        nextPageToken?: string;
      };
      return { places: (json.places ?? []).map(mapGooglePlace), nextPageToken: json.nextPageToken };
    },
    async reviews(placeId) {
      const json = (await call(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?languageCode=pt-BR`, { method: "GET" }, REVIEWS_FIELD_MASK)) as {
        reviews?: { text?: { text?: string }; rating?: number; relativePublishTimeDescription?: string; authorAttribution?: { displayName?: string; uri?: string } }[];
      };
      return {
        costUsd: unitPrice(REVIEWS_SKU),
        reviews: (json.reviews ?? []).slice(0, 5).map((r) => ({
          text: r.text?.text ?? "",
          rating: r.rating ?? null,
          author: r.authorAttribution?.displayName ?? null,
          authorUri: r.authorAttribution?.uri ?? null,
          relativeTime: r.relativePublishTimeDescription ?? null,
        })),
      };
    },
  };
}

// ---------------- Provedor simulado (modo local, sem custo) ----------------

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed: number) {
  let s = seed || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const PREFIX = ["Brasa", "Smash", "Chapa", "Pão & Brasa", "Rei do", "Cantinho do", "Toca do", "Vila", "Garagem", "Barão"];
const SUFFIX = ["Burger", "Burguer", "Lanches", "Grill", "Hamburgueria", "Smash Co.", "Artesanal", "Prime"];
const STREETS = ["Rua das Flores", "Av. Brasil", "Rua XV de Novembro", "Rua Sete de Setembro", "Av. Independência", "Rua Tiradentes"];
const BAIRROS = ["Centro", "Jardim América", "Vila Nova", "São José", "Boa Vista", "Santa Cruz", "Industrial"];

/**
 * Dados FICTÍCIOS e determinísticos. Algumas cidades retornam 60 resultados para exercitar a
 * subdivisão. Nenhum dado real ou do Google.
 */
export function simulatedProvider(): DiscoveryProvider {
  return {
    id: "simulado",
    label: "Provedor simulado (dados fictícios)",
    simulated: true,
    scopes: ["cidade", "estado", "brasil"],
    costPerRequestUsd: unitPrice(DISCOVERY_SKU),
    pageSize: 20,
    maxResultsPerQuery: 60,
    async textSearch({ text, pageToken, seed }) {
      const h = hash(seed + "|" + text);
      const total = h % 7 === 0 ? 60 : seed.includes("::sub:") ? 6 + (h % 10) : 4 + (h % 14);
      const page = pageToken ? Number(pageToken) : 0;
      const start = page * 20;
      const r = rng(h + page);
      const places: PlaceResult[] = [];
      for (let i = start; i < Math.min(total, start + 20); i++) {
        const ph = hash(`${seed}:${i}`);
        const pr = rng(ph);
        const bairro = BAIRROS[ph % BAIRROS.length];
        const hasSite = pr();
        const ratingCount = Math.floor(pr() * 420);
        const mobile = pr() > 0.4;
        places.push({
          id: `sim_${ph.toString(36)}`,
          name: `${PREFIX[ph % PREFIX.length]} ${SUFFIX[(ph >> 4) % SUFFIX.length]}`,
          address: `${STREETS[(ph >> 8) % STREETS.length]}, ${100 + (ph % 1800)} - ${bairro}`,
          neighborhood: bairro,
          lat: -23.5 + (pr() - 0.5) * 4,
          lng: -46.6 + (pr() - 0.5) * 6,
          businessStatus: ph % 23 === 0 ? "permanentemente_fechado" : ph % 19 === 0 ? "temporariamente_fechado" : "ativo",
          mapsUrl: null,
          phone: mobile ? `+55 11 9${String(10000000 + (ph % 89999999)).slice(0, 8)}` : `+55 11 3${String(1000000 + (ph % 8999999)).slice(0, 7)}`,
          website: hasSite < 0.35 ? null : hasSite < 0.7 ? `https://instagram.com/sim${ph.toString(36)}` : `https://sim-${ph.toString(36)}.example.com.br`,
          rating: pr() < 0.1 ? null : Math.round((3.2 + pr() * 1.8) * 10) / 10,
          ratingCount: pr() < 0.1 ? null : ratingCount,
          hours: "seg.–dom.: 18:00–23:30",
        });
      }
      void r;
      return { places, nextPageToken: start + 20 < total ? String(page + 1) : undefined };
    },
    async reviews(placeId) {
      const h = hash(placeId);
      const pool = [
        "O smash é muito bem feito, pão macio. Demorou um pouco no sábado.",
        "Gostei da batata, mas achei difícil ver o cardápio atualizado.",
        "Atendimento rápido pelo WhatsApp, hambúrguer chegou quente.",
        "Lugar pequeno e aconchegante. Preço justo.",
        "Pedi pelo app e veio faltando molho.",
      ];
      return {
        costUsd: 0,
        reviews: [0, 1, 2].map((i) => ({
          text: `[SIMULADO] ${pool[(h + i) % pool.length]}`,
          rating: 3 + ((h >> i) % 3),
          author: `Cliente fictício ${i + 1}`,
          authorUri: null,
          relativeTime: `há ${1 + i} meses`,
        })),
      };
    },
  };
}
