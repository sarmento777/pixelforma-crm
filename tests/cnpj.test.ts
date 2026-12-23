import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  cutoffDate, displayName, formatCnpj, matchRecord, parseCnaeList, parseEstabelecimento, splitCsvLine, stripCpf, titleCase, type CnpjRecord,
} from "@/lib/cnpj/parse";
import { buildIndex, quickField, searchIndex } from "@/lib/cnpj/index-file";
import { downloadFile, latestListing, parsePropfind, type Listing } from "@/lib/cnpj/receita";
import { maybeAutoUpdate, readMeta, readStatus, syncCnpj } from "@/lib/cnpj/store";

import { CNPJ_FIXTURES, IBGE_TEST } from "./cnpj-fixture";

describe("CNPJ: leitura das linhas da Receita", () => {
  it("divide CSV com aspas e ponto e vírgula", () => {
    expect(splitCsvLine('"1";"A;B";"diz ""oi""";""')).toEqual(["1", "A;B", 'diz "oi"', ""]);
  });

  it("nunca guarda o CPF da razão social de MEI", () => {
    expect(stripCpf("FULANO DE TAL 12345678901")).toBe("FULANO DE TAL");
    expect(stripCpf("FULANO 123.456.789-01")).toBe("FULANO");
    expect(displayName("", "FULANO DE TAL 12345678901")).toBe("Fulano de Tal");
    expect(displayName("BRASA NOVA BURGER", "X LTDA")).toBe("Brasa Nova Burger");
    expect(titleCase("PADARIA DO JOAO LTDA ME")).toBe("Padaria do Joao LTDA ME");
  });

  it("mantém só ativas dentro da janela, com telefone e e-mail", () => {
    const line = splitCsvLine('"11111111";"0001";"00";"1";"BRASA";"02";"20260101";"00";"";"";"20261120";"5611203";"5620104,4721102";"RUA";"FICTICIA";"100";"";"CENTRO";"98700000";"RS";"8657";"55";"999990001";"";"";"";"";"Contato@X.test";"";""');
    const r = parseEstabelecimento(line, { since: "20260601" })!;
    expect(r).toMatchObject({ c: "11111111000100", d: "20261120", p: "5611203", s: ["5620104", "4721102"], uf: "RS", m: "8657", t: ["+55 55 999990001"], em: "contato@x.test", cep: "98700-000", e: "Rua Ficticia, 100", b: "Centro" });
    expect(parseEstabelecimento(line, { since: "20261201" })).toBeNull();
    const dup = [...line];
    dup[14] = "RUA FICTICIA";
    expect(parseEstabelecimento(dup, { since: "20260101" })!.e).toBe("Rua Ficticia, 100");
    const baixada = [...line];
    baixada[5] = "08";
    expect(parseEstabelecimento(baixada, { since: "20260101" })).toBeNull();
  });

  it("pré-filtro lê um campo sem dividir a linha", () => {
    const line = '"11111111";"0001";"00";"1";"A;B";"02";"20260101";"00";"";"";"20261120";"5611203"';
    expect(quickField(line, 0)).toBe("11111111");
    expect(quickField(line, 5)).toBe("02");
    expect(quickField(line, 10)).toBe("20261120");
    expect(quickField(line, 40)).toBeNull();
  });

  it("filtra por CNAE, secundária, UF, cidade e data", () => {
    const r: CnpjRecord = { c: "1", n: "X", d: "20261120", p: "9602501", s: ["5611203"], uf: "SP", m: "7107", i: "3550308", cn: "São Paulo", e: null, b: null, cep: null, t: [], em: null };
    const f = { cnaes: ["5611203"], includeSecondary: false, since: "20261001" };
    expect(matchRecord(r, f)).toBe(false);
    expect(matchRecord(r, { ...f, includeSecondary: true })).toBe(true);
    expect(matchRecord(r, { ...f, includeSecondary: true, uf: "RS" })).toBe(false);
    expect(matchRecord(r, { ...f, includeSecondary: true, cityIbge: "3550308" })).toBe(true);
    expect(matchRecord({ ...r, i: null }, { ...f, includeSecondary: true, cityIbge: "3550308", cityName: "Sao Paulo" })).toBe(true);
    expect(matchRecord(r, { ...f, includeSecondary: true, since: "20261201" })).toBe(false);
  });

  it("lê códigos CNAE digitados de vários jeitos", () => {
    expect(parseCnaeList("5611-2/03, 5620104; 12")).toEqual(["5611203", "5620104"]);
    expect(formatCnpj("11111111000100")).toBe("11.111.111/0001-00");
    expect(cutoffDate(30, new Date("2026-12-21T12:00:00Z"))).toBe("20261121");
  });
});

describe("CNPJ: índice local", () => {
  it("monta o índice a partir dos .zip e busca os mais recentes primeiro", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cnpj-"));
    const dest = path.join(dir, "indice.ndjson.gz");
    const z = (n: string) => path.join(CNPJ_FIXTURES, n);
    const msgs: string[] = [];
    const res = await buildIndex({ estabelecimentos: [z("Estabelecimentos0.zip")], empresas: [z("Empresas0.zip")], municipios: z("Municipios.zip"), ibge: IBGE_TEST, since: "20260601", dest, onProgress: (m) => msgs.push(m) });
    expect(msgs).toContain("Lendo estabelecimentos (1/1)");
    expect(res).toEqual({ records: 5, ibgeMatched: 5 });
    const all = await searchIndex(dest, { cnaes: ["5611203"], includeSecondary: false, since: "20260601", uf: "RS", cityIbge: "4310207" }, 10);
    expect(all.records.map((r) => r.n)).toEqual(["Fulano de Tal", "Açaí da Praça", "Brasa Nova Burger"]);
    expect(all.records[0].cn).toBe("Ijuí");
    expect(JSON.stringify(all.records)).not.toContain("12345678901");
    const br = await searchIndex(dest, { cnaes: ["5611203"], includeSecondary: true, since: "20260601" }, 2);
    expect(br.total).toBe(4);
    expect(br.records).toHaveLength(2);
    expect(existsSync(`${dest}.etapa1.gz`)).toBe(false);
  });
});

// ---------------- Servidor WebDAV simulado ----------------

function fakeReceita(month: string, opts: { failFirstDownload?: boolean } = {}) {
  const files = ["Estabelecimentos0.zip", "Empresas0.zip", "Municipios.zip"].map((n) => ({ n, b: readFileSync(path.join(CNPJ_FIXTURES, n)) }));
  let failed = false;
  const calls: string[] = [];
  const base = "https://receita.test/webdav";
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    calls.push(`${init.method ?? "GET"} ${url}`);
    if (new Headers(init.headers).get("authorization") !== `Basic ${Buffer.from("tok:").toString("base64")}`) return new Response("", { status: 401 });
    if (init.method === "PROPFIND") {
      if (url === `${base}/`) {
        return new Response(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/webdav/</d:href></d:response><d:response><d:href>/webdav/2026-11/</d:href></d:response><d:response><d:href>/webdav/${month}/</d:href></d:response></d:multistatus>`, { status: 207 });
      }
      const items = files.map((f) => `<d:response><d:href>/webdav/${month}/${f.n}</d:href><d:propstat><d:prop><d:getcontentlength>${f.b.length}</d:getcontentlength></d:prop></d:propstat></d:response>`).join("");
      return new Response(`<d:multistatus xmlns:d="DAV:">${items}</d:multistatus>`, { status: 207 });
    }
    const f = files.find((x) => url.endsWith(`/${month}/${x.n}`));
    if (!f) return new Response("", { status: 404 });
    if (opts.failFirstDownload && !failed) {
      failed = true;
      throw new Error("conexão caiu");
    }
    const range = new Headers(init.headers).get("range");
    if (range) {
      const start = Number(range.match(/bytes=(\d+)-/)![1]);
      return new Response(f.b.subarray(start), { status: 206 });
    }
    return new Response(f.b, { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls, sources: [{ base, token: "tok" }] };
}

describe("CNPJ: Receita (WebDAV)", () => {
  it("lê a resposta PROPFIND", () => {
    const xml = `<d:multistatus xmlns:d="DAV:"><d:response><d:href>/x/2026-12/Empresas0.zip</d:href><d:propstat><d:prop><d:getcontentlength>123</d:getcontentlength><d:getetag>"abc"</d:getetag></d:prop></d:propstat></d:response></d:multistatus>`;
    expect(parsePropfind(xml)).toEqual([{ href: "/x/2026-12/Empresas0.zip", size: 123, etag: "abc" }]);
  });

  it("acha o mês mais recente e retoma download parcial com Range", async () => {
    const fake = fakeReceita("2026-12");
    const l: Listing = await latestListing(fake.sources, fake.fetchImpl);
    expect(l.month).toBe("2026-12");
    const dir = mkdtempSync(path.join(tmpdir(), "cnpj-dl-"));
    const file = l.files.find((f) => f.name === "Estabelecimentos0.zip")!;
    const full = readFileSync(path.join(CNPJ_FIXTURES, file.name));
    writeFileSync(path.join(dir, `${file.name}.part`), full.subarray(0, 100));
    await downloadFile(l, file, path.join(dir, file.name), { fetchImpl: fake.fetchImpl });
    expect(readFileSync(path.join(dir, file.name)).equals(full)).toBe(true);
    expect(existsSync(path.join(dir, `${file.name}.part`))).toBe(false);
  });
});

describe("CNPJ: atualização e limpeza automática", () => {
  it("baixa, monta o índice, apaga os .zip e substitui a base antiga", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cnpj-store-"));
    // Restos de um mês anterior: índice velho e download abandonado.
    writeFileSync(path.join(dir, "indice-2026-10.ndjson.gz"), "velho");
    mkdirSync(path.join(dir, "downloads", "2026-10"), { recursive: true });
    writeFileSync(path.join(dir, "downloads", "2026-10", "Empresas0.zip.part"), "x");
    const fake = fakeReceita("2026-12", { failFirstDownload: true });
    const cfg = { dir, windowDays: 400, sources: fake.sources, fetchImpl: fake.fetchImpl, ibge: async () => IBGE_TEST };
    const meta = await syncCnpj(cfg);
    expect(meta).toMatchObject({ month: "2026-12", records: 5, windowDays: 400 });
    expect(readMeta(dir)?.month).toBe("2026-12");
    expect(readStatus(dir).phase).toBe("concluido");
    expect(readdirSync(dir).sort()).toEqual(["downloads", "indice-2026-12.ndjson.gz", "meta.json", "status.json"]);
    expect(readdirSync(path.join(dir, "downloads"))).toEqual([]);
    // Já atualizado: não baixa de novo.
    const before = fake.calls.filter((c) => c.startsWith("GET")).length;
    await syncCnpj(cfg);
    expect(fake.calls.filter((c) => c.startsWith("GET")).length).toBe(before);

    // Mês novo publicado: a atualização automática troca a base e apaga a anterior.
    const fake2 = fakeReceita("2027-01");
    const cfg2 = { ...cfg, sources: fake2.sources, fetchImpl: fake2.fetchImpl };
    expect(await maybeAutoUpdate(cfg2, 0)).toBe("atualizando");
    for (let i = 0; i < 50 && readMeta(dir)?.month !== "2027-01"; i++) await new Promise((r) => setTimeout(r, 20));
    expect(readMeta(dir)?.month).toBe("2027-01");
    expect(readdirSync(dir).filter((f) => f.startsWith("indice-"))).toEqual(["indice-2027-01.ndjson.gz"]);
    expect(existsSync(path.join(dir, "downloads"))).toBe(true);
    expect(readdirSync(path.join(dir, "downloads"))).toEqual([]);
  });

  it("primeira base nunca é baixada sozinha", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cnpj-auto-"));
    const fake = fakeReceita("2026-12");
    expect(await maybeAutoUpdate({ dir, windowDays: 180, sources: fake.sources, fetchImpl: fake.fetchImpl }, 0)).toBe("sem_base");
    expect(fake.calls).toEqual([]);
  });
});

describe("CNPJ: pasta da base", () => {
  it("recusa caminho relativo e pasta onde não dá para gravar", async () => {
    const { checkWritable, setCnpjDir } = await import("@/lib/server/cnpj");
    expect(() => setCnpjDir("relativo/cnpj")).toThrow(/caminho completo/);
    const dir = mkdtempSync(path.join(tmpdir(), "cnpj-w-"));
    const file = path.join(dir, "arquivo");
    writeFileSync(file, "x");
    expect(() => checkWritable(path.join(file, "dentro"))).toThrow(/Não foi possível usar|não existe|sem permissão/);
    expect(() => checkWritable(path.join(dir, "nova", "pasta"))).not.toThrow();
  });
});

describe("CNPJ: falha ao gravar o status", () => {
  it("não trava as próximas tentativas", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cnpj-trava-"));
    const blocked = path.join(dir, "arquivo");
    writeFileSync(blocked, "x");
    const fake = fakeReceita("2026-12");
    const bad = { dir: path.join(blocked, "base"), windowDays: 180, sources: fake.sources, fetchImpl: fake.fetchImpl, ibge: async () => IBGE_TEST };
    await expect(syncCnpj(bad)).rejects.toThrow();
    const good = { ...bad, dir: path.join(dir, "ok") };
    await expect(syncCnpj(good)).resolves.toMatchObject({ month: "2026-12" });
  });
});
