import "server-only";

/**
 * Configuração lida no servidor. Nenhuma chave privada é exposta ao cliente.
 * Modo local: ativado quando DATABASE_URL não está definida (ou APP_MODE=local).
 */
export type PlacesUse =
  | "consulta"
  | "exibicao"
  | "retencao"
  | "busca_em_lote"
  | "exportacao"
  | "score"
  | "ia";

export const ALL_PLACES_USES: PlacesUse[] = [
  "consulta",
  "exibicao",
  "retencao",
  "busca_em_lote",
  "exportacao",
  "score",
  "ia",
];

function list(v: string | undefined): string[] {
  return (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function getEnv() {
  const databaseUrl = process.env.DATABASE_URL || "";
  const mode = (process.env.APP_MODE || (databaseUrl ? "supabase" : "local")) as "local" | "supabase";
  if (mode === "local" && process.env.VERCEL) {
    throw new Error("Modo local não pode rodar na Vercel. Configure DATABASE_URL e Supabase.");
  }
  const placesUses = list(process.env.PLACES_AUTHORIZED_USES).filter((u): u is PlacesUse =>
    (ALL_PLACES_USES as string[]).includes(u),
  );
  return {
    mode,
    databaseUrl,
    localDataDir: process.env.LOCAL_DATA_DIR || ".data/pglite",
    // false = modo local só com dados reais: sem leads fictícios e sem provedor simulado.
    localSeed: process.env.LOCAL_SEED !== "false",
    localSessionSecret: process.env.LOCAL_SESSION_SECRET || "dev-only-local-secret-change-me",
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL || "",
    supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
    anthropicKey: process.env.ANTHROPIC_API_KEY || "",
    anthropicModel: process.env.ANTHROPIC_MODEL || "claude-haiku-5-5",
    aiCostPerCallUsd: Number(process.env.AI_ESTIMATED_COST_PER_CALL_USD || "0.004"),
    placesKey: process.env.GOOGLE_PLACES_API_KEY || "",
    placesUses,
    placesRetention: {
      locationDays: Number(process.env.PLACES_RETENTION_LOCATION_DAYS || "30"),
      contentDays: Number(process.env.PLACES_RETENTION_CONTENT_DAYS || "0"),
    },
    simulatedProvider: process.env.ENABLE_SIMULATED_PROVIDER === "true" || (mode === "local" && process.env.LOCAL_SEED !== "false"),
    // Descoberta gratuita pelo Overture Maps (dados abertos). OVERTURE_ENABLED=false desliga.
    overture: {
      enabled: process.env.OVERTURE_ENABLED !== "false",
      release: /^\d{4}-\d{2}-\d{2}\.\d+$/.test(process.env.OVERTURE_RELEASE || "") ? process.env.OVERTURE_RELEASE! : undefined,
      minConfidence: Math.min(1, Math.max(0, Number(process.env.OVERTURE_MIN_CONFIDENCE || "0.5") || 0)),
    },
    // Novas empresas pelo CNPJ aberto da Receita: só no modo local (base de alguns GB no computador).
    cnpj: {
      enabled: process.env.CNPJ_ENABLED ? process.env.CNPJ_ENABLED === "true" : mode === "local",
      dir: process.env.CNPJ_DATA_DIR || ".data/cnpj",
      windowDays: Math.min(730, Math.max(30, Number(process.env.CNPJ_JANELA_DIAS || "180") || 180)),
      autoUpdate: process.env.CNPJ_AUTO_ATUALIZAR !== "false",
      webdavUrl: process.env.CNPJ_WEBDAV_URL || "",
      shareToken: process.env.CNPJ_SHARE_TOKEN || "",
    },
    mapsBrowserKey: process.env.NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY || "",
    cronSecret: process.env.CRON_SECRET || "",
    limits: {
      discoveryJobsPerDay: Number(process.env.LIMIT_DISCOVERY_JOBS_PER_DAY || "10"),
      generationsPerDay: Number(process.env.LIMIT_GENERATIONS_PER_DAY || "300"),
      exportsPerHour: Number(process.env.LIMIT_EXPORTS_PER_HOUR || "20"),
      enrichPerDay: Number(process.env.LIMIT_ENRICH_PER_DAY || "200"),
    },
  };
}

export type AppEnv = ReturnType<typeof getEnv>;
