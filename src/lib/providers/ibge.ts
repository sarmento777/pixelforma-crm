import { UFS } from "@/lib/domain/csv-import";

export interface Municipio {
  id: string;
  nome: string;
}

const BASE = "https://servicodados.ibge.gov.br/api/v1/localidades";

/** Pequeno conjunto embutido para funcionar offline (modo local sem rede). */
const FALLBACK: Record<string, Municipio[]> = {
  SP: [
    { id: "3550308", nome: "São Paulo" },
    { id: "3509502", nome: "Campinas" },
    { id: "3548708", nome: "São Bernardo do Campo" },
    { id: "3543402", nome: "Ribeirão Preto" },
  ],
  RJ: [
    { id: "3304557", nome: "Rio de Janeiro" },
    { id: "3303302", nome: "Niterói" },
  ],
  RS: [
    { id: "4314902", nome: "Porto Alegre" },
    { id: "4305108", nome: "Caxias do Sul" },
    { id: "4310207", nome: "Ijuí" },
  ],
  MG: [{ id: "3106200", nome: "Belo Horizonte" }],
  PR: [{ id: "4106902", nome: "Curitiba" }],
};

export async function listMunicipios(uf: string, fetchImpl: typeof fetch = fetch): Promise<{ items: Municipio[]; offline: boolean }> {
  if (!(UFS as readonly string[]).includes(uf)) throw new Error("UF inválida");
  try {
    const res = await fetchImpl(`${BASE}/estados/${uf}/municipios?orderBy=nome`, {
      signal: AbortSignal.timeout(8000),
      next: { revalidate: 86400 },
    } as RequestInit);
    if (!res.ok) throw new Error(String(res.status));
    const json = (await res.json()) as { id: number; nome: string }[];
    return { items: json.map((m) => ({ id: String(m.id), nome: m.nome })), offline: false };
  } catch {
    return { items: FALLBACK[uf] ?? [], offline: true };
  }
}

export async function listDistritos(municipioId: string, fetchImpl: typeof fetch = fetch): Promise<string[]> {
  if (!/^\d{7}$/.test(municipioId)) return [];
  try {
    const res = await fetchImpl(`${BASE}/municipios/${municipioId}/subdistritos`, { signal: AbortSignal.timeout(8000) });
    const sub = res.ok ? ((await res.json()) as { nome: string }[]) : [];
    if (sub.length > 1) return sub.map((s) => s.nome);
    const res2 = await fetchImpl(`${BASE}/municipios/${municipioId}/distritos`, { signal: AbortSignal.timeout(8000) });
    const d = res2.ok ? ((await res2.json()) as { nome: string }[]) : [];
    return d.length > 1 ? d.map((x) => x.nome) : [];
  } catch {
    return [];
  }
}

export interface RegionResolver {
  municipios(uf: string): Promise<Municipio[]>;
  subdivisions(municipioId: string): Promise<string[]>;
}

export const ibgeResolver: RegionResolver = {
  municipios: async (uf) => (await listMunicipios(uf)).items,
  subdivisions: (id) => listDistritos(id),
};

/** Resolver offline para testes e simulação. */
export const fallbackResolver: RegionResolver = {
  municipios: async (uf) => FALLBACK[uf] ?? [],
  subdivisions: async () => ["Zona Norte", "Zona Sul", "Zona Leste", "Zona Oeste", "Centro"],
};
