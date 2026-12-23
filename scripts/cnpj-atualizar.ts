/**
 * Baixa/atualiza a base local do CNPJ (Receita Federal) pela linha de comando e mostra um resumo.
 * Uso: npm run cnpj:atualizar            (usa CNPJ_DATA_DIR e CNPJ_JANELA_DIAS do ambiente)
 *      npm run cnpj:atualizar -- --forcar (remonta mesmo se já estiver no mês mais recente)
 * A mesma atualização roda pelo CRM, no quadro "Base do CNPJ" da aba Descoberta.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { searchIndex } from "../src/lib/cnpj/index-file";
import { cutoffDate } from "../src/lib/cnpj/parse";
import { sourcesFromEnv } from "../src/lib/cnpj/receita";
import { diskUsage, indexPath, readStatus, syncCnpj } from "../src/lib/cnpj/store";

async function main() {
  let pasta = process.env.CNPJ_DATA_DIR || "";
  if (!pasta && existsSync(".data/cnpj-config.json")) pasta = (JSON.parse(readFileSync(".data/cnpj-config.json", "utf8")) as { pasta?: string }).pasta ?? "";
  const dir = path.resolve(pasta || ".data/cnpj");
  console.log(`Pasta da base: ${dir}`);
  const windowDays = Number(process.env.CNPJ_JANELA_DIAS || "180");
  const cfg = { dir, windowDays, sources: sourcesFromEnv({ url: process.env.CNPJ_WEBDAV_URL, token: process.env.CNPJ_SHARE_TOKEN }) };
  const t0 = Date.now();
  let last = "";
  const timer = setInterval(() => {
    const s = readStatus(dir);
    const line = `[${s.phase}] ${s.message ?? ""}${s.bytesTotal ? ` · ${((s.bytesDone ?? 0) / 1e6).toFixed(0)}/${(s.bytesTotal / 1e6).toFixed(0)} MB` : ""}`;
    if (line !== last) console.log(`${new Date().toLocaleTimeString("pt-BR")} ${line}`);
    last = line;
  }, 5000);
  try {
    const meta = await syncCnpj(cfg, { force: process.argv.includes("--forcar") });
    clearInterval(timer);
    if (!meta) throw new Error("Outra atualização está em andamento.");
    console.log(`\nBase ${meta.month}: ${meta.records.toLocaleString("pt-BR")} empresas abertas desde ${meta.since} · ${meta.ibgeMatched.toLocaleString("pt-BR")} com município IBGE · índice ${(meta.sizeBytes / 1e6).toFixed(0)} MB · pasta ${(diskUsage(dir) / 1e6).toFixed(0)} MB · ${((Date.now() - t0) / 60000).toFixed(1)} min`);
    const file = indexPath(dir, meta);
    const food = ["5611201", "5611203", "5620104"];
    for (const [label, f] of [
      ["Brasil, lanchonetes/restaurantes/delivery, 30 dias", { cnaes: food, includeSecondary: false, since: cutoffDate(30) }],
      ["RS, lanchonetes (5611-2/03), 90 dias", { cnaes: ["5611203"], includeSecondary: false, since: cutoffDate(90), uf: "RS" }],
      ["Ijuí/RS, lanchonetes/restaurantes/delivery, 180 dias", { cnaes: food, includeSecondary: false, since: cutoffDate(180), uf: "RS", cityIbge: "4310207", cityName: "Ijuí" }],
    ] as const) {
      const s0 = Date.now();
      const r = await searchIndex(file, { ...f, cnaes: [...f.cnaes] }, 5);
      console.log(`\n${label}: ${r.total.toLocaleString("pt-BR")} (${((Date.now() - s0) / 1000).toFixed(1)} s)`);
      for (const x of r.records) console.log(`- ${x.n} | ${x.cn ?? "?"}/${x.uf} | aberta ${x.d.slice(6)}/${x.d.slice(4, 6)}/${x.d.slice(0, 4)} | CNAE ${x.p} | tel:${x.t.length ? "sim" : "não"} email:${x.em ? "sim" : "não"} ibge:${x.i ? "sim" : "não"}`);
    }
  } catch (e) {
    clearInterval(timer);
    console.error("ERRO:", (e as Error).message);
    process.exit(1);
  }
}

main();
