/**
 * Teste rápido e somente leitura da descoberta pelo Overture (não grava nada no CRM).
 * Uso: npm run overture:testar -- <código IBGE> [termo]
 * Ex.: npm run overture:testar -- 4310207 hamburgueria
 */
import { municipioArea, searchArea, stacSource, type OvertureSource } from "../src/lib/providers/overture";

async function main() {
  const [ibge = "4310207", ...rest] = process.argv.slice(2);
  const term = rest.join(" ") || "hamburgueria";
  const t0 = Date.now();
  const base = stacSource({ release: process.env.OVERTURE_RELEASE || undefined });
  let bytes = 0;
  let requests = 0;
  const source: OvertureSource = {
    ...base,
    open: (f) => {
      const buf = base.open(f);
      return { byteLength: buf.byteLength, slice: async (s, e) => { requests++; const r = await buf.slice(s, e); bytes += r.byteLength; return r; } };
    },
  };
  console.log(`Overture: versão ${await source.release()}`);
  const area = await municipioArea(ibge);
  console.log(`Município ${ibge}: ${area.polygons.length} polígono(s), retângulo ${JSON.stringify(area.bbox)}`);
  const files = (await source.listFiles()).length;
  const r = await searchArea(source, area, term, { minConfidence: Number(process.env.OVERTURE_MIN_CONFIDENCE || "0.5") });
  console.log(`Arquivos no catálogo: ${files} · grupos de linhas lidos: ${r.chunks} · ${requests} requisições · ${(bytes / 1e6).toFixed(1)} MB · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  console.log(`Encontrados para "${term}": ${r.places.length}`);
  const pct = (n: number) => (r.places.length ? Math.round((100 * n) / r.places.length) : 0);
  console.log(`Com telefone: ${pct(r.places.filter((p) => p.phone).length)}% · com site: ${pct(r.places.filter((p) => p.website).length)}% · com Instagram: ${pct(r.places.filter((p) => p.instagram).length)}%`);
  for (const p of r.places.slice(0, 25)) {
    console.log(`- ${p.name} | ${p.category ?? "sem categoria"} | ${p.address ?? "sem endereço"} | tel:${p.phone ? "sim" : "não"} site:${p.website ? "sim" : "não"} ig:${p.instagram ? "sim" : "não"} | conf ${p.confidence ?? "?"}`);
  }
}

main().catch((e) => {
  console.error("ERRO:", e instanceof Error ? e.message : e);
  process.exit(1);
});
