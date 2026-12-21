// Inicia o PixelForma CRM no próprio computador, com dados reais.
// Uso: scripts/iniciar-crm.bat (Windows), scripts/iniciar-crm.sh (macOS/Linux) ou `node scripts/iniciar.mjs`.
// Cria o .env.local na primeira vez (com segredo gerado na hora), instala dependências, inicia e abre o navegador.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function envLocalContent(secret = randomBytes(24).toString("hex")) {
  return [
    "# Criado por scripts/iniciar.mjs. Este arquivo não vai para o Git (.gitignore).",
    "LOCAL_SEED=false",
    "LOCAL_DATA_DIR=.data/real",
    `LOCAL_SESSION_SECRET=${secret}`,
    "# Opcional: IA de verdade (pago por uso). Tire o # e cole sua chave:",
    "# ANTHROPIC_API_KEY=sk-ant-...",
    "",
  ].join("\n");
}

/** Cria o .env.local se não existir. Nunca sobrescreve um existente. */
export function ensureEnvLocal(root = ROOT) {
  const file = path.join(root, ".env.local");
  if (existsSync(file)) return { created: false, file };
  writeFileSync(file, envLocalContent(), { encoding: "utf8", flag: "wx" });
  return { created: true, file };
}

function openBrowser(url) {
  const cmd = process.platform === "win32" ? "cmd" : process.platform === "darwin" ? "open" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => console.log(`Abra ${url} no navegador.`)).unref();
}

async function waitFor(url, timeoutMs = 180_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url, { redirect: "manual" });
      if (r.status < 500) return true;
    } catch {
      // ainda subindo
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}

async function main() {
  process.chdir(ROOT);
  console.log("=== PixelForma CRM ===");
  const env = ensureEnvLocal();
  console.log(env.created ? "Criei o .env.local (modo local com dados reais)." : "Usando o .env.local existente.");

  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const shell = process.platform === "win32";
  console.log("Instalando/atualizando dependências (a primeira vez demora alguns minutos)...");
  const install = spawnSync(npm, ["install", "--no-audit", "--no-fund"], { stdio: "inherit", shell });
  if (install.status !== 0) {
    console.error("Falha no npm install. Verifique sua conexão e tente de novo.");
    process.exit(1);
  }

  const port = process.env.PORT || "3000";
  const url = `http://localhost:${port}`;
  const dev = spawn(npm, ["run", "dev", "--", "-p", port], { stdio: "inherit", shell });
  const stop = () => dev.kill();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  dev.on("exit", (code) => process.exit(code ?? 0));

  if (await waitFor(`${url}/login`)) {
    console.log(`\nPronto: ${url}  (deixe esta janela aberta; feche ou Ctrl+C para parar)\n`);
    openBrowser(url);
  } else {
    console.log(`\nO servidor está demorando. Quando terminar, abra ${url}.\n`);
  }
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  const [major] = process.versions.node.split(".").map(Number);
  if (major < 20) {
    console.error(`Node.js ${process.versions.node} é antigo. Instale a versão 22 LTS em https://nodejs.org`);
    process.exit(1);
  }
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
