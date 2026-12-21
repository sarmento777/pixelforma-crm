import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ensureEnvLocal, envLocalContent, nodeOptionsWithSystemCa } from "../scripts/iniciar.mjs";

describe("atalho de inicialização", () => {
  it("cria .env.local com segredo aleatório e modo de dados reais", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "pf-"));
    const r = ensureEnvLocal(dir);
    expect(r.created).toBe(true);
    const txt = readFileSync(r.file, "utf8");
    expect(txt).toContain("LOCAL_SEED=false");
    expect(txt).toContain("LOCAL_DATA_DIR=.data/real");
    expect(txt).toMatch(/^LOCAL_SESSION_SECRET=[0-9a-f]{48}$/m);
    expect(txt).not.toMatch(/^ANTHROPIC_API_KEY=/m);
    const other = envLocalContent();
    expect(other.match(/SECRET=(\w+)/)![1]).not.toBe(txt.match(/SECRET=(\w+)/)![1]);
  });

  it("nunca sobrescreve um .env.local existente", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "pf-"));
    writeFileSync(path.join(dir, ".env.local"), "ANTHROPIC_API_KEY=minha\n");
    expect(ensureEnvLocal(dir).created).toBe(false);
    expect(readFileSync(path.join(dir, ".env.local"), "utf8")).toBe("ANTHROPIC_API_KEY=minha\n");
  });
});

describe("repositório público sem segredos", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const files = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter((f) => f && !f.startsWith("package-lock") && !/\.(png|jpe?g|gif|ico|woff2?)$/i.test(f));

  it("nenhum arquivo versionado é um .env real", () => {
    expect(files.filter((f) => /(^|\/)\.env(\.|$)/.test(f) && !f.endsWith(".env.example"))).toEqual([]);
  });

  it("nenhum arquivo versionado contém segredo de sessão preenchido nem chave da Anthropic", () => {
    const leaks: string[] = [];
    for (const f of files) {
      let txt: string;
      try {
        txt = readFileSync(path.join(root, f), "utf8");
      } catch {
        continue;
      }
      if (/LOCAL_SESSION_SECRET=[0-9a-fA-F]{32,}/.test(txt)) leaks.push(`${f}: LOCAL_SESSION_SECRET`);
      if (/sk-ant-[A-Za-z0-9_-]{20,}/.test(txt)) leaks.push(`${f}: chave sk-ant-`);
    }
    expect(leaks).toEqual([]);
  });
});

describe("certificados do sistema", () => {
  it("adiciona --use-system-ca só em versões do Node que suportam, sem duplicar", () => {
    expect(nodeOptionsWithSystemCa("", "24.3.0")).toBe("--use-system-ca");
    expect(nodeOptionsWithSystemCa("--max-old-space-size=4096", "22.15.0")).toBe("--max-old-space-size=4096 --use-system-ca");
    expect(nodeOptionsWithSystemCa("--use-system-ca", "24.0.0")).toBe("--use-system-ca");
    expect(nodeOptionsWithSystemCa("", "22.14.0")).toBe("");
    expect(nodeOptionsWithSystemCa("", "20.11.0")).toBe("");
  });
});
