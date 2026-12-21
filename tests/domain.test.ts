import { describe, expect, it } from "vitest";
import { normalizeBrPhone, waMeUrl } from "@/lib/domain/phone";
import { canonicalInstagramProfile, classifyWebsite } from "@/lib/domain/urls";
import { findDuplicate, normalizeRow, parseCsv, suggestMapping } from "@/lib/domain/csv-import";
import { neutralizeFormula, toCsv, toXlsx, WITHHELD } from "@/lib/domain/export";
import { isBlockedIp, safeFetchText, extractInstagramLinks } from "@/lib/domain/safe-fetch";
import { estimateDiscovery, PRICE_TABLE_DATE } from "@/lib/domain/pricing";
import { placesFieldSource, allows } from "@/lib/domain/provenance";
import ExcelJS from "exceljs";

describe("telefone", () => {
  it("normaliza celular e fixo para E.164 preservando original", () => {
    const m = normalizeBrPhone("(11) 98888-1001")!;
    expect(m.e164).toBe("+5511988881001");
    expect(m.isMobile).toBe(true);
    expect(m.raw).toBe("(11) 98888-1001");
    const f = normalizeBrPhone("11 3333-4004")!;
    expect(f.isMobile).toBe(false);
    expect(normalizeBrPhone("123")!.valid).toBe(false);
    expect(waMeUrl("+5511988881001", "Oi, tudo bem?")).toBe("https://wa.me/5511988881001?text=Oi%2C%20tudo%20bem%3F");
  });
});

describe("URLs", () => {
  it("aceita apenas perfis válidos do Instagram", () => {
    expect(canonicalInstagramProfile("instagram.com/Brasa.Smash")).toBe("https://www.instagram.com/brasa.smash/");
    expect(canonicalInstagramProfile("@brasa_smash")).toBe("https://www.instagram.com/brasa_smash/");
    expect(canonicalInstagramProfile("https://instagram.com/p/ABC123/")).toBeNull();
    expect(canonicalInstagramProfile("https://evil.com/instagram.com/x")).toBeNull();
    expect(canonicalInstagramProfile("javascript:alert(1)")).toBeNull();
  });
  it("classifica presença", () => {
    expect(classifyWebsite("https://www.ifood.com.br/x")).toBe("rede_social");
    expect(classifyWebsite("https://burger.com.br")).toBe("site_proprio");
    expect(classifyWebsite("")).toBe("desconhecido");
  });
});

describe("CSV", () => {
  const csv = "Nome;Cidade;UF;Código IBGE;Telefone;Site;Nota;Avaliações\n" +
    "Hambúrguer São João;São Paulo;sp;3550308;(11) 98888-1001;;4,6;1.250\n" +
    ";Campinas;SP;;;;;\n" +
    "Zé Burger;Itu;XX;0123456;011 3333-4004;instagram.com/zeburger;7;abc\n";

  it("preserva zeros à esquerda, acentos e telefones", () => {
    const p = parseCsv(csv);
    expect(p.headers).toContain("Código IBGE");
    expect(p.rows[2]["Código IBGE"]).toBe("0123456");
    expect(p.rows[2].Telefone).toBe("011 3333-4004");
    const map = suggestMapping(p.headers);
    expect(map.name).toBe("Nome");
    expect(map.cityIbge).toBe("Código IBGE");
    const r1 = normalizeRow(p.rows[0], map, 2);
    expect(r1.normalized?.name).toBe("Hambúrguer São João");
    expect(r1.normalized?.uf).toBe("SP");
    expect(r1.normalized?.rating).toBe(4.6);
    expect(r1.normalized?.ratingCount).toBe(1250);
    expect(r1.normalized?.siteStatus).toBe("desconhecido");
    const r2 = normalizeRow(p.rows[1], map, 3);
    expect(r2.errors).toContain("Nome ausente");
    const r3 = normalizeRow(p.rows[2], map, 4);
    expect(r3.errors[0]).toMatch(/UF inválida/);
  });

  it("detecta duplicata por telefone mas preserva unidades distintas da rede", () => {
    const row = normalizeRow({ n: "Brasa Smash", c: "São Paulo", a: "Rua A, 1", t: "(11) 98888-1001" }, { name: "n", city: "c", address: "a", phone: "t" }, 2).normalized!;
    const other = normalizeRow({ n: "Brasa Smash", c: "São Paulo", a: "Rua B, 999", t: "(11) 97777-0000" }, { name: "n", city: "c", address: "a", phone: "t" }, 3).normalized!;
    const existing = [{ id: "x", name: "Brasa Smash", city: "São Paulo", cityIbge: null, address: "Rua A, 1", phoneE164: null }];
    expect(findDuplicate(row, existing, [])?.reason).toBe("Mesmo nome, cidade e endereço");
    expect(findDuplicate(other, existing, [])).toBeNull();
    expect(findDuplicate(other, [], [{ rowNumber: 2, row }])).toBeNull();
    const samePhone = { ...other, phoneE164: row.phoneE164 };
    expect(findDuplicate(samePhone, [], [{ rowNumber: 2, row }])?.reason).toBe("Mesmo telefone");
  });
});

describe("exportação", () => {
  it("neutraliza fórmulas", () => {
    expect(neutralizeFormula("=HYPERLINK(\"x\")")).toBe("'=HYPERLINK(\"x\")");
    expect(neutralizeFormula("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(neutralizeFormula("Burger")).toBe("Burger");
  });
  const leads = [
    { name: "=cmd|' /C calc'!A0", phone_e164: "+5511988881001", score: 90, field_sources: {} },
    { name: "Places Lead", rating: 4.5, phone_e164: "+5511977770000", score: 50, field_sources: { rating: { source: "google_places", checkedAt: "", uses: ["exibicao", "retencao"] }, phone: { source: "google_places", checkedAt: "", uses: ["exibicao", "retencao", "exportacao"] } } },
  ];
  it("CSV respeita permissões e não exporta fórmulas", () => {
    const out = toCsv(leads as never);
    expect(out).toContain("'=cmd|");
    expect(out).toContain(WITHHELD);
    expect(out).toContain("'+5511977770000");
  });
  it("XLSX grava texto literal (sem fórmulas) e respeita permissões", async () => {
    const buf = await toXlsx(leads as never);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as never);
    const ws = wb.getWorksheet("Leads")!;
    const c = ws.getRow(2).getCell(1);
    expect(c.type).not.toBe(ExcelJS.ValueType.Formula);
    expect(String(c.value).startsWith("'=")).toBe(true);
    const ratingCol = 13;
    expect(ws.getRow(3).getCell(ratingCol).value).toBe(WITHHELD);
  });
});

describe("SSRF", () => {
  it("bloqueia faixas privadas, loopback, link-local e metadados", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1"]) {
      expect(isBlockedIp(ip), ip).toBe(true);
    }
    expect(isBlockedIp("93.184.216.34")).toBe(false);
  });
  it("recusa redirecionamento para destino bloqueado", async () => {
    const fetchImpl = (async () => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest" } })) as typeof fetch;
    await expect(safeFetchText("https://site-publico.example.com", { resolve: async () => ["93.184.216.34"], fetchImpl })).rejects.toThrow("Destino bloqueado");
  });
  it("recusa host que resolve para IP privado, portas e protocolos não permitidos", async () => {
    await expect(safeFetchText("https://interno.example.com", { resolve: async () => ["10.0.0.5"] })).rejects.toThrow("Destino bloqueado");
    await expect(safeFetchText("http://example.com:8080/")).rejects.toThrow("Porta não permitida");
    await expect(safeFetchText("file:///etc/passwd")).rejects.toThrow("Protocolo não permitido");
  });
  it("limita tamanho da resposta e extrai links do Instagram", async () => {
    const big = "<a href=\"https://instagram.com/burger_x\">ig</a>" + "x".repeat(10000);
    const fetchImpl = (async () => new Response(big, { status: 200 })) as typeof fetch;
    const r = await safeFetchText("https://site.example.com", { resolve: async () => ["93.184.216.34"], fetchImpl, maxBytes: 2000 });
    expect(r.text.length).toBeLessThanOrEqual(2000);
    expect(extractInstagramLinks(r.text)).toEqual(["https://instagram.com/burger_x"]);
  });
});

describe("custo e permissões", () => {
  it("estimativa traz intervalo, moeda, data da tabela e premissas", () => {
    const e = estimateDiscovery({ queries: 10 });
    expect(e.currency).toBe("USD");
    expect(e.priceTableDate).toBe(PRICE_TABLE_DATE);
    expect(e.minUsd).toBeCloseTo(0.35);
    expect(e.maxUsd).toBeGreaterThan(e.minUsd);
    expect(e.assumptions.join(" ")).toMatch(/HIPÓTESE/);
  });
  it("cache do Places é por campo e finalidade", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    expect(placesFieldSource("rating", ["consulta"], { locationDays: 30, contentDays: 7 }, now)).toBeNull();
    const loc = placesFieldSource("location", ["retencao"], { locationDays: 30, contentDays: 0 }, now)!;
    expect(loc.expiresAt).toBe("2026-01-31T00:00:00.000Z");
    expect(placesFieldSource("rating", ["retencao"], { locationDays: 30, contentDays: 0 }, now)).toBeNull();
    const r = placesFieldSource("rating", ["retencao", "score"], { locationDays: 30, contentDays: 7 }, now)!;
    expect(allows({ rating: r }, "rating", "score", now)).toBe(true);
    expect(allows({ rating: r }, "rating", "ia", now)).toBe(false);
    expect(allows({ rating: r }, "rating", "score", new Date("2026-02-01"))).toBe(false);
  });
});
