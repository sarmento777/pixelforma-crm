import path from "node:path";

/** Zips fictícios no layout da Receita (gerados por fixtures/make_cnpj_fixture.py). */
export const CNPJ_FIXTURES = path.join(__dirname, "fixtures/cnpj");
export const IBGE_TEST = new Map([
  ["RS|IJUI", { id: "4310207", nome: "Ijuí" }],
  ["RS|PORTOALEGRE", { id: "4314902", nome: "Porto Alegre" }],
  ["SP|SAOPAULO", { id: "3550308", nome: "São Paulo" }],
]);
