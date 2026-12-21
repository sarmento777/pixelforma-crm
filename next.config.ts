import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PGlite carrega arquivos WASM do próprio pacote; postgres usa APIs de Node.
  serverExternalPackages: ["@electric-sql/pglite", "postgres", "exceljs"],
  experimental: {
    // Upload de CSV/XLSX de até 5 MB (+ overhead do multipart). O padrão é 1 MB.
    serverActions: { bodySizeLimit: "6mb" },
  },
  // O prompt da IA e as migrations são lidos do disco em runtime.
  outputFileTracingIncludes: {
    "/**": ["./prompts/**", "./supabase/migrations/**", "./db/local/**"],
  },
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
