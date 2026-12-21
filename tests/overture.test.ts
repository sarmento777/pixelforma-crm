import { describe, expect, it } from "vitest";
import {
  areaFromGeoJson, httpRangeBuffer, memorySource, planArea, pointInArea, readChunk, searchArea, stacSource, termMatcher,
  toOverturePlace, type OvertureRecord,
} from "@/lib/providers/overture";
import { estimateOpenData } from "@/lib/domain/pricing";
import { providerAvailability } from "@/lib/queue/providers";
import { AREA_GEOJSON, FIXTURE, URL_A } from "./overture-fixture";

const rec = (over: Partial<OvertureRecord>): OvertureRecord => ({ id: "x", names: { primary: "Teste" }, ...over });

describe("Overture: filtro pelo termo", () => {
  const m = termMatcher("hamburgueria");
  it("aceita pela categoria", () => {
    expect(m(rec({ taxonomy: { primary: "burger_restaurant", hierarchy: ["food_and_drink", "restaurant", "burger_restaurant"] } }))).toBe(true);
    expect(m(rec({ basic_category: "burger_restaurant" }))).toBe(true);
  });
  it("aceita pelo nome só se for comida ou sem categoria", () => {
    expect(m(rec({ names: { primary: "Smash do Zé" }, taxonomy: { primary: "casual_eatery", hierarchy: ["food_and_drink", "restaurant", "casual_eatery"] } }))).toBe(true);
    expect(m(rec({ names: { primary: "X-Búrguer da Esquina" } }))).toBe(true);
    expect(m(rec({ names: { primary: "Novo Hamburgo Imóveis" }, taxonomy: { primary: "real_estate_agent", hierarchy: ["services", "real_estate_agent"] } }))).toBe(false);
  });
  it("termo genérico usa o próprio termo", () => {
    const s = termMatcher("sorveteria");
    expect(s(rec({ names: { primary: "Sorveteria Gelada" } }))).toBe(true);
    expect(s(rec({ names: { primary: "Padaria" } }))).toBe(false);
  });
});

describe("Overture: área do município", () => {
  const area = areaFromGeoJson(AREA_GEOJSON);
  it("calcula o retângulo e respeita o contorno", () => {
    expect(area.bbox).toEqual({ west: -54, east: -53.9, south: -28.4, north: -28.29 });
    expect(pointInArea(-53.915, -28.388, area)).toBe(true);
    expect(pointInArea(-53.99, -28.30, area)).toBe(false); // dentro do retângulo, fora do "L"
    expect(pointInArea(-46.63, -23.55, area)).toBe(false);
  });
  it("respeita buracos do polígono", () => {
    const withHole = areaFromGeoJson({ type: "Polygon", coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]] });
    expect(pointInArea(1, 1, withHole)).toBe(true);
    expect(pointInArea(5, 5, withHole)).toBe(false);
  });
  it("recusa GeoJSON vazio", () => {
    expect(() => areaFromGeoJson({ type: "FeatureCollection", features: [] })).toThrow();
  });
});

describe("Overture: leitura do GeoParquet", () => {
  const source = memorySource([{ url: URL_A, bytes: FIXTURE }]);
  const area = areaFromGeoJson(AREA_GEOJSON);

  it("lê só o grupo de linhas que cruza a área (estatísticas de bbox)", async () => {
    const chunks = await planArea(source, area.bbox);
    expect(chunks.map((c) => c.rowGroup)).toEqual([1]);
    expect(chunks[0]).toMatchObject({ rowStart: 1, rowEnd: 8 });
    const rows = await readChunk(source, chunks[0]);
    expect(rows).toHaveLength(7);
  });

  it("ignora arquivos cujo retângulo do catálogo não cruza a área", async () => {
    const far = memorySource([{ url: URL_A, bytes: FIXTURE, bbox: { west: -80, south: 0, east: -70, north: 10 } }]);
    expect(await planArea(far, area.bbox)).toEqual([]);
  });

  it("filtra por polígono, termo, confiança e situação", async () => {
    const r = await searchArea(source, area, "hamburgueria", { minConfidence: 0.5 });
    expect(r.places.map((p) => p.name).sort()).toEqual(["Brasa Fictícia Burger", "Lanches X-Burguer Fictício", "Smash do Teste"]);
  });

  it("converte para o formato do CRM", async () => {
    const r = await searchArea(source, area, "hamburgueria", { minConfidence: 0.5 });
    const brasa = r.places.find((p) => p.name.startsWith("Brasa"))!;
    expect(brasa).toMatchObject({ id: "fixture-0010", phone: "+5555999990010", website: null, instagram: "https://www.instagram.com/brasaficticia/", businessStatus: "ativo", category: "burger_restaurant" });
    expect(brasa.lat).toBeCloseTo(-28.388, 3);
    expect(brasa.address).toBe("Rua Fictícia, 110, Ijuí, RS");
    expect(brasa.mapsUrl).toMatch(/^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/);
    const smash = r.places.find((p) => p.name.startsWith("Smash"))!;
    expect(smash.website).toBe("https://smashteste.com.br");
  });

  it("ignora sites de exemplo (ex.: www.yourwebsite.com)", () => {
    expect(toOverturePlace(rec({ websites: ["http://www.yourwebsite.com/"] })).website).toBeNull();
    expect(toOverturePlace(rec({ websites: ["http://www.yourwebsite.com/", "https://brasa.com.br"] })).website).toBe("https://brasa.com.br");
  });

  it("mostra a UF sem o prefixo ISO do país", () => {
    const p = toOverturePlace(rec({ addresses: [{ freeform: "R. do Comércio, 2233", locality: "Ijuí", region: "BR-RS", country: "BR" }] }));
    expect(p.address).toBe("R. do Comércio, 2233, Ijuí, RS");
  });

  it("mapeia a situação de funcionamento", () => {
    expect(toOverturePlace(rec({ operating_status: "permanently_closed" })).businessStatus).toBe("permanentemente_fechado");
    expect(toOverturePlace(rec({ operating_status: "temporarily_closed" })).businessStatus).toBe("temporariamente_fechado");
    expect(toOverturePlace(rec({})).businessStatus).toBe("desconhecido");
  });
});

describe("Overture: acesso remoto", () => {
  it("só aceita leitura parcial (206); nunca baixa o arquivo inteiro", async () => {
    const f200 = (async () => new Response("x".repeat(10), { status: 200 })) as unknown as typeof fetch;
    await expect(httpRangeBuffer("https://exemplo.test/a", 1000, f200).slice(0, 10)).rejects.toThrow(/leitura parcial/);
    let range = "";
    const f206 = (async (_u: string, init: RequestInit) => {
      range = new Headers(init.headers).get("range") ?? "";
      return new Response(new Uint8Array(10), { status: 206 });
    }) as unknown as typeof fetch;
    const buf = await httpRangeBuffer("https://exemplo.test/a", 1000, f206).slice(990);
    expect(range).toBe("bytes=990-999");
    expect(buf.byteLength).toBe(10);
  });

  it("descobre a versão mais recente e os arquivos pelo catálogo STAC", async () => {
    const docs: Record<string, unknown> = {
      "https://stac.test/catalog.json": { latest: "2026-12-16.0", links: [] },
      "https://stac.test/2026-12-16.0/places/place/collection.json": {
        links: [{ rel: "item", href: "./00000/00000.json" }, { rel: "item", href: "./00001/00001.json" }, { rel: "root", href: "x" }],
      },
      "https://stac.test/2026-12-16.0/places/place/00000/00000.json": {
        bbox: [-74, -34, -34, 6], assets: { aws: { href: "https://bucket.test/release/2026-12-16.0/a.parquet", "file:size": 123 } },
      },
      "https://stac.test/2026-12-16.0/places/place/00001/00001.json": {
        bbox: [0, 0, 10, 10], assets: { aws: { href: "s3://sem-https", "file:size": 5 } },
      },
    };
    const f = (async (u: string) => (docs[u] ? Response.json(docs[u]) : new Response("", { status: 404 }))) as unknown as typeof fetch;
    const src = stacSource({ fetchImpl: f, root: "https://stac.test/catalog.json" });
    expect(await src.release()).toBe("2026-12-16.0");
    expect(await src.listFiles()).toEqual([{ url: "https://bucket.test/release/2026-12-16.0/a.parquet", byteLength: 123, bbox: { west: -74, south: -34, east: -34, north: 6 } }]);
  });
});

describe("Overture: disponibilidade e custo", () => {
  it("é gratuito e não permite o Brasil inteiro", () => {
    const av = providerAvailability({ placesKey: "", placesUses: [], placesRetention: { locationDays: 30, contentDays: 0 }, simulatedProvider: false, overtureEnabled: true });
    const ov = av.find((p) => p.id === "overture")!;
    expect(ov.free).toBe(true);
    expect(ov.scopes.cidade.enabled).toBe(true);
    expect(ov.scopes.estado.enabled).toBe(true);
    expect(ov.scopes.brasil.enabled).toBe(false);
    expect(av.find((p) => p.id === "google_places")!.scopes.cidade.enabled).toBe(false);
    const off = providerAvailability({ placesKey: "", placesUses: [], placesRetention: { locationDays: 30, contentDays: 0 }, simulatedProvider: false, overtureEnabled: false });
    expect(off.some((p) => p.id === "overture")).toBe(false);
  });
  it("estimativa zerada", () => {
    const e = estimateOpenData({ areas: 3 });
    expect(e.maxUsd).toBe(0);
    expect(e.lines[0].usd).toBe("0");
  });
});
