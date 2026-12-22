/**
 * Proveniência e permissões por campo.
 * Cada campo de um lead pode registrar origem, data de consulta/verificação, expiração e usos autorizados.
 */
export type DataUse = "exibicao" | "retencao" | "exportacao" | "score" | "ia";
export const DATA_USES: DataUse[] = ["exibicao", "retencao", "exportacao", "score", "ia"];

export type LeadField =
  | "name" | "address" | "neighborhood" | "city" | "location" | "phone" | "rating" | "ratingCount"
  | "website" | "instagram" | "openingHours" | "businessStatus" | "mapsUrl" | "reviews"
  | "cnpj" | "email" | "openedAt";

export interface FieldSource {
  source: "manual" | "csv" | "google_places" | "simulado" | "site_oficial" | "overture" | "receita";
  checkedAt: string;
  expiresAt?: string | null;
  uses: DataUse[];
}
export type FieldSources = Partial<Record<LeadField, FieldSource>>;

/** Dado próprio do usuário (manual/CSV) ou fictício: todos os usos. */
export function ownDataSource(source: FieldSource["source"], now = new Date()): FieldSource {
  return { source, checkedAt: now.toISOString(), expiresAt: null, uses: [...DATA_USES] };
}

/**
 * Política de cache do Places por campo e finalidade (não é um TTL genérico da resposta inteira).
 * - id (place_id): pode ser armazenado indefinidamente (exceção documentada).
 * - location: retenção máxima configurável (padrão 30 dias), só se "retencao" for autorizado.
 * - demais conteúdos: retenção só com autorização explícita e TTL configurado (padrão 0 = não persistir).
 */
export interface PlacesRetentionPolicy {
  locationDays: number;
  contentDays: number;
}

export function placesFieldSource(
  field: LeadField,
  authorizedUses: ReadonlyArray<string>,
  policy: PlacesRetentionPolicy,
  now = new Date(),
): FieldSource | null {
  if (!authorizedUses.includes("retencao")) return null;
  const days = field === "location" ? policy.locationDays : policy.contentDays;
  if (days <= 0) return null;
  const uses = DATA_USES.filter((u) => u === "retencao" || authorizedUses.includes(u));
  return {
    source: "google_places",
    checkedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + days * 86400_000).toISOString(),
    uses,
  };
}

export function isExpired(src: FieldSource | undefined, now = new Date()): boolean {
  return !!src?.expiresAt && new Date(src.expiresAt).getTime() <= now.getTime();
}

/** Campo sem registro de origem é tratado como dado do próprio usuário. */
export function allows(sources: FieldSources | null | undefined, field: LeadField, use: DataUse, now = new Date()): boolean {
  const src = sources?.[field];
  if (!src) return true;
  if (isExpired(src, now)) return false;
  return src.uses.includes(use);
}

export const SOURCE_LABEL: Record<FieldSource["source"], string> = {
  manual: "Cadastro manual",
  csv: "Importação CSV",
  google_places: "Google Places",
  simulado: "Dados simulados",
  site_oficial: "Site oficial",
  overture: "Overture Maps (dados abertos)",
  receita: "Receita Federal (CNPJ, dados abertos)",
};
