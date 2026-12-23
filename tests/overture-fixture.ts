import fs from "node:fs";
import path from "node:path";

/** Dados fictícios no formato do tema places do Overture (gerados por fixtures/make_overture_fixture.py). */
const bytes = fs.readFileSync(path.join(__dirname, "fixtures/overture-places-mini.parquet"));
export const FIXTURE = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
export const URL_A = "https://exemplo.test/places-a.parquet";

/** Polígono em "L" (fictício): o retângulo envolvente contém o ponto -53.99,-28.30, mas o polígono não. */
export const AREA_GEOJSON = {
  type: "FeatureCollection",
  features: [{
    type: "Feature",
    properties: {},
    geometry: {
      type: "MultiPolygon",
      coordinates: [[[[-54.0, -28.4], [-53.9, -28.4], [-53.9, -28.29], [-53.95, -28.29], [-53.95, -28.35], [-54.0, -28.35], [-54.0, -28.4]]]],
    },
  }],
};

