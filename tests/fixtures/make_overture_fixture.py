"""Gera tests/fixtures/overture-places-mini.parquet: dados FICTÍCIOS no formato do tema places do Overture.
Uso: python3 -I tests/fixtures/make_overture_fixture.py
"""
import os
import pyarrow as pa
import pyarrow.parquet as pq

names_t = pa.struct([("primary", pa.string()), ("common", pa.map_(pa.string(), pa.string())),
                     ("rules", pa.list_(pa.struct([("variant", pa.string()), ("value", pa.string())])))])
tax_t = pa.struct([("primary", pa.string()), ("hierarchy", pa.list_(pa.string())), ("alternates", pa.list_(pa.string()))])
addr_t = pa.list_(pa.struct([("freeform", pa.string()), ("locality", pa.string()), ("postcode", pa.string()),
                             ("region", pa.string()), ("country", pa.string())]))
bbox_t = pa.struct([("xmin", pa.float32()), ("xmax", pa.float32()), ("ymin", pa.float32()), ("ymax", pa.float32())])
src_t = pa.list_(pa.struct([("property", pa.string()), ("dataset", pa.string()), ("license", pa.string()),
                            ("record_id", pa.string()), ("update_time", pa.string()), ("confidence", pa.float64())]))
schema = pa.schema([
    ("id", pa.string()), ("geometry", pa.binary()), ("bbox", bbox_t), ("version", pa.int32()), ("sources", src_t),
    ("names", names_t), ("basic_category", pa.string()), ("taxonomy", tax_t), ("confidence", pa.float64()),
    ("websites", pa.list_(pa.string())), ("socials", pa.list_(pa.string())), ("emails", pa.list_(pa.string())),
    ("phones", pa.list_(pa.string())), ("addresses", addr_t), ("operating_status", pa.string()),
])

BURGER = ("burger_restaurant", ["food_and_drink", "restaurant", "casual_eatery", "burger_restaurant"])
SALAO = ("hair_salon", ["beauty_and_spa", "hair_salon"])
def row(i, name, lon, lat, cat, phone=None, site=None, social=None, conf=0.9, status="open", city="Ijuí"):
    return {
        "id": f"fixture-{i:04d}", "geometry": None,
        "bbox": {"xmin": lon, "xmax": lon, "ymin": lat, "ymax": lat}, "version": 0,
        "sources": [{"property": "", "dataset": "meta", "license": "CDLA-Permissive-2.0", "record_id": str(i), "update_time": "2026-11-01", "confidence": conf}],
        "names": {"primary": name, "common": None, "rules": None},
        "basic_category": (cat[1][2] if len(cat[1]) > 2 else cat[1][-1]) if cat else None,
        "taxonomy": {"primary": cat[0], "hierarchy": cat[1], "alternates": []} if cat else None,
        "confidence": conf, "websites": [site] if site else None, "socials": [social] if social else None,
        "emails": None, "phones": [phone] if phone else None,
        "addresses": [{"freeform": f"Rua Fictícia, {100 + i}", "locality": city, "postcode": "98700-000", "region": "RS", "country": "BR"}],
        "operating_status": status,
    }

# Grupo 1 (longe, São Paulo) / grupo 2 (dentro do retângulo de teste) / grupo 3 (longe, Manaus)
g1 = [row(1, "Burger Longe SP", -46.63, -23.55, BURGER, "+5511999990001")]
g2 = [
    row(10, "Brasa Fictícia Burger", -53.915, -28.388, BURGER, "+5555999990010", None, "https://www.instagram.com/brasaficticia"),
    row(11, "Smash do Teste", -53.912, -28.385, BURGER, "+555533330011", "https://smashteste.com.br"),
    row(12, "Salão Hamburgo", -53.913, -28.386, SALAO, "+5555999990012"),
    row(13, "Lanches X-Burguer Fictício", -53.914, -28.387, None, "+5555999990013"),
    row(14, "Burger Fechado", -53.911, -28.384, BURGER, "+5555999990014", status="permanently_closed", conf=0.0),
    row(15, "Burger Duvidoso", -53.916, -28.389, BURGER, "+5555999990015", conf=0.2),
    row(16, "Burger Fora do Polígono", -53.99, -28.30, BURGER, "+5555999990016"),
]
g3 = [row(30, "Burger Longe AM", -60.02, -3.11, BURGER, "+5592999990030")]
rows = g1 + g2 + g3
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "overture-places-mini.parquet")
table = pa.Table.from_pylist(rows, schema=schema)
with pq.ParquetWriter(out, schema, compression="zstd", write_statistics=True) as w:
    for g in (g1, g2, g3):
        w.write_table(pa.Table.from_pylist(g, schema=schema))
print(out, os.path.getsize(out))
