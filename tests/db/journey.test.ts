import { beforeAll, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import type { Database } from "@/lib/db/types";
import type { Ctx } from "@/lib/server/context";
import { commitImport, createImport, getImport, previewCsv, resolveDuplicate } from "@/lib/server/imports";
import { createLead, getLeadDetail, listAllLeads, listLeads, moveStage, parseFilters, setDoNotContact, setFollowup, setWhatsappConsent, updateLead } from "@/lib/server/leads";
import { confirmSent, openChannel, recordOutcome } from "@/lib/server/contact";
import { generateMessage, saveEditedVersion } from "@/lib/server/messages";
import { saveSettings } from "@/lib/server/settings";
import { toCsv, toXlsx } from "@/lib/domain/export";
import { DEFAULT_SCORE_CONFIG } from "@/lib/domain/score";
import { purgeExpiredFields, upsertPlace } from "@/lib/queue/worker";
import { setup } from "../helpers";

const CSV = [
  "Nome;Endereço;Bairro;Cidade;UF;Código IBGE;Telefone;Site;Instagram;Nota;Avaliações",
  "Brasa Smash;Rua A, 10;Centro;São Paulo;SP;3550308;(11) 98888-1001;sem site;;4,7;312",
  "Brasa Smash;Rua Z, 999;Mooca;São Paulo;SP;3550308;(11) 98888-2002;sem site;;4,5;150",
  "Brasa Smash;Rua A, 10;Centro;São Paulo;SP;3550308;;;;;",
  "Chapa Quente;Av. B, 20;Mooca;São Paulo;SP;3550308;11 3333-4004;instagram.com/chapaquente;instagram.com/chapaquente;3,5;80",
  ";Rua C;;São Paulo;SP;;;;;;",
].join("\n");

async function brasaA(ctx: Ctx) {
  const { rows } = await listLeads(ctx, parseFilters({ q: "Brasa", pageSize: "100" }));
  return rows.find((r) => r.phone_e164 === "+5511988881001")!.id;
}

describe("jornada completa", () => {
  let db: Database;
  let a: Ctx;
  let existing: string;
  beforeAll(async () => {
    ({ db, a } = await setup());
    existing = await createLead(a, { name: "Chapa Quente", address: "Av. B, 20", city: "São Paulo", city_ibge: "3550308", uf: "SP" });
  });

  it("importa CSV, revisa duplicatas e preserva unidades distintas", async () => {
    const pv = previewCsv(CSV);
    expect(pv.total).toBe(5);
    expect(pv.mapping.name).toBe("Nome");
    const id = await createImport(a, "leads.csv", CSV, pv.mapping);
    let imp = await getImport(a, id);
    const st = (n: number) => imp.rows.find((r) => r.row_number === n)!.status;
    expect(st(2)).toBe("valida");
    expect(st(3)).toBe("valida"); // mesma rede, outro endereço
    expect(st(4)).toBe("possivel_duplicata"); // mesmo nome/cidade/endereço da linha 2
    expect(st(5)).toBe("possivel_duplicata"); // já existe no CRM
    expect(st(6)).toBe("rejeitada");
    await expect(commitImport(a, id)).rejects.toThrow("Revise");
    await resolveDuplicate(a, id, 4, "ignorar");
    await resolveDuplicate(a, id, 5, "mesclar");
    const res = await commitImport(a, id);
    expect(res).toMatchObject({ created: 2, merged: 1, rejected: 1, ignored: 1 });
    imp = await getImport(a, id);
    const merged = await getLeadDetail(a, existing);
    expect(merged.lead.rating).toBe(3.5);
    expect(merged.lead.site_status).toBe("rede_social");
    expect(merged.lead.phone_e164).toBe("+551133334004");
  });

  it("calcula score com motivos e trata desconhecido como desconhecido", async () => {
    const { rows } = await listLeads(a, parseFilters({ q: "Brasa", sort: "score" }));
    expect(rows).toHaveLength(2);
    const top = rows[0];
    // ausência verificada 40 + ≥100 avaliações 20 + nota ≥4,3 10 = 70/80 → 88
    expect(top.score).toBe(88);
    expect(top.score_band).toBe("quente");
    expect(top.score_reasons.find((r) => r.rule === "whatsappConfirmed")?.state).toBe("desconhecido");
  });

  it("move no pipeline, registra resultado e follow-up", async () => {
    const id = await brasaA(a);
    await moveStage(a, id, "contatado", "primeiro contato");
    await setFollowup(a, id, "2030-01-15T12:00:00.000Z", "retomar");
    await recordOutcome(a, id, "sem_resposta", "nada ainda", "whatsapp");
    const d = await getLeadDetail(a, id);
    expect(d.lead.stage).toBe("contatado");
    expect(new Date(d.lead.next_followup_at!).toISOString()).toBe("2030-01-15T12:00:00.000Z");
    expect(d.interactions.map((i) => i.kind)).toEqual(expect.arrayContaining(["etapa", "followup", "resultado"]));
    await expect(moveStage(a, id, "inexistente")).rejects.toThrow("Etapa inválida");
  });

  it("gera abordagem com evidências, reutiliza cache e regenera nova versão", async () => {
    const id = await brasaA(a);
    const g1 = await generateMessage(a, id, "whatsapp", "amigavel");
    expect(g1.version.status).toBe("gerado");
    expect((g1.version.evidence_ids as string[]).length).toBeGreaterThan(0);
    expect((g1.version.body as string).length).toBeLessThanOrEqual(400);
    const g2 = await generateMessage(a, id, "whatsapp", "amigavel");
    expect(g2.reused).toBe(true);
    expect(g2.version.id).toBe(g1.version.id);
    const g3 = await generateMessage(a, id, "whatsapp", "amigavel", true);
    expect(g3.reused).toBe(false);
    expect(g3.version.version).toBe(2);
    const call = await generateMessage(a, id, "ligacao", "premium");
    expect(call.version.channel).toBe("ligacao");
  });

  it("dados insuficientes aparecem na ficha com o motivo", async () => {
    const id = await createLead(a, { name: "Lanchonete Sem Dados", city: "Santos", uf: "SP" });
    const g = await generateMessage(a, id, "whatsapp", "direto");
    expect(g.version.status).toBe("dados_insuficientes");
    expect((g.version.missing as string[]).join()).toMatch(/nota/);
  });

  it("abrir WhatsApp não registra envio; confirmação salva a versão usada", async () => {
    const id = await brasaA(a);
    const v = await generateMessage(a, id, "whatsapp", "amigavel");
    // Sem autorização registrada: bloqueado mesmo com celular válido.
    await expect(openChannel(a, id, "whatsapp", v.version.id as string)).rejects.toThrow("autorização");
    await setWhatsappConsent(a, id, "autorizado", "Cliente autorizou pelo formulário do site", true);
    const edited = await saveEditedVersion(a, v.version.id as string, "Oi, Brasa Smash! Vi a nota 4,7. Como vocês recebem pedidos hoje?");
    const opened = await openChannel(a, id, "whatsapp", edited.id as string);
    expect(opened.url).toMatch(/^https:\/\/wa\.me\/5511988881001\?text=Oi%2C%20Brasa/);
    let d = await getLeadDetail(a, id);
    expect(d.interactions.some((i) => i.kind === "envio_confirmado")).toBe(false);
    const stageBefore = d.lead.stage;
    const res = await confirmSent(a, id, edited.id as string, "whatsapp");
    d = await getLeadDetail(a, id);
    const sent = d.interactions.find((i) => i.kind === "envio_confirmado")!;
    expect(sent.body_snapshot).toBe("Oi, Brasa Smash! Vi a nota 4,7. Como vocês recebem pedidos hoje?");
    expect(sent.message_version_id).toBe(edited.id);
    expect(d.lead.stage).toBe(stageBefore);
    expect(res.suggestStage).toBeNull(); // já estava em "contatado"
  });

  it("Não contatar bloqueia abordagem e sobrevive a reimportação/atualização", async () => {
    const id = await brasaA(a);
    await setDoNotContact(a, id, true, "Pediu para não receber mensagens");
    await expect(generateMessage(a, id, "whatsapp", "amigavel")).rejects.toThrow("Não contatar");
    await expect(openChannel(a, id, "whatsapp")).rejects.toThrow("Não contatar");
    // Reimportação do mesmo telefone cria lead já bloqueado.
    const csv = "Nome;Cidade;Telefone\nBrasa Smash (nova lista);São Paulo;(11) 98888-1001\n";
    const imp = await createImport(a, "re.csv", csv, { name: "Nome", city: "Cidade", phone: "Telefone" });
    const r = await getImport(a, imp);
    if (r.rows[0].status === "possivel_duplicata") await resolveDuplicate(a, imp, 2, "nova_unidade");
    await commitImport(a, imp);
    const all = await listAllLeads(a, parseFilters({ q: "nova lista" }));
    expect(all[0].do_not_contact).toBe(true);
    // Atualização tentando desmarcar via banco não remove a oposição registrada.
    await db.asUser(a.userId, (q) => q.query("update leads set do_not_contact = false where id = $1", [all[0].id]));
    expect((await getLeadDetail(a, all[0].id)).lead.do_not_contact).toBe(true);
    // Atualização do provedor também preserva.
    const placeLead = await db.system((q) =>
      upsertPlace(q, { accountId: a.accountId, providerId: "simulado", simulated: true, place: { id: "p1", name: "Brasa Smash", address: "Rua A, 10", neighborhood: null, lat: null, lng: null, businessStatus: "ativo", mapsUrl: null, phone: "+55 11 98888-1001", website: null, rating: 4, ratingCount: 10, hours: null }, city: { name: "São Paulo", ibge: "3550308", uf: "SP" }, uses: [], retention: { locationDays: 30, contentDays: 0 } }),
    );
    expect((await getLeadDetail(a, placeLead.id)).lead.do_not_contact).toBe(true);
  });

  it("atualização de provedor preserva correções manuais", async () => {
    const p = { id: "p-manual", name: "Nome do Provedor", address: "Rua 1", neighborhood: null, lat: null, lng: null, businessStatus: "ativo" as const, mapsUrl: null, phone: null, website: null, rating: 4.0, ratingCount: 10, hours: null };
    const args = { accountId: a.accountId, providerId: "simulado", simulated: true, city: { name: "X", ibge: null, uf: "SP" }, uses: [], retention: { locationDays: 30, contentDays: 0 } };
    const r = await db.system((q) => upsertPlace(q, { ...args, place: p }));
    expect(r.inserted).toBe(true);
    await updateLead(a, r.id, { name: "Nome Corrigido", rating: 4.9 });
    const r2 = await db.system((q) => upsertPlace(q, { ...args, place: { ...p, name: "Nome Novo do Provedor", rating: 3.0, address: "Rua 2" } }));
    expect(r2.inserted).toBe(false);
    const d = await getLeadDetail(a, r.id);
    expect(d.lead.name).toBe("Nome Corrigido");
    expect(d.lead.rating).toBe(4.9);
    expect(d.lead.address).toBe("Rua 2");
  });

  it("pesos editáveis recalculam o score", async () => {
    await saveSettings(a, { score: { ...DEFAULT_SCORE_CONFIG, weights: { ...DEFAULT_SCORE_CONFIG.weights, manyReviews: 0 } }, generation: { defaultTone: "direto", defaultChannel: "whatsapp" }, budget: { defaultJobCapUsd: 2, aiJobCapUsd: 1 } });
    const { rows } = await listLeads(a, parseFilters({ q: "Brasa", dnc: "nao" }));
    // 40 + 10 = 50 de 60 → 83
    expect(rows[0].score).toBe(83);
    await expect(saveSettings(a, { score: { ...DEFAULT_SCORE_CONFIG, bands: { hotMin: 10, warmMin: 50 } }, generation: { defaultTone: "direto", defaultChannel: "whatsapp" }, budget: { defaultJobCapUsd: 2, aiJobCapUsd: 1 } })).rejects.toThrow("Morno");
  });

  it("exportação CSV/XLSX segue o filtro atual", async () => {
    const f = parseFilters({ uf: "SP", band: "quente" });
    const leads = await listAllLeads(a, f);
    const csv = toCsv(leads as never);
    const lines = csv.trim().split("\r\n");
    expect(lines.length - 1).toBe(leads.length);
    expect(leads.every((l) => l.score_band === "quente")).toBe(true);
    const buf = await toXlsx(leads as never);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as never);
    expect(wb.getWorksheet("Leads")!.rowCount - 1).toBe(leads.length);
  });

  it("retenção por campo: dados do Places vencidos são apagados, place_id e correções manuais ficam", async () => {
    const place = { id: "ChIJ-teste", name: "Burger Places", address: "Rua P, 1", neighborhood: null, lat: -23.5, lng: -46.6, businessStatus: "ativo" as const, mapsUrl: null, phone: "+55 11 98888-7777", website: null, rating: 4.6, ratingCount: 300, hours: null };
    const r = await db.system((q) => upsertPlace(q, { accountId: a.accountId, providerId: "google_places", simulated: false, place, city: { name: "SP", ibge: "3550308", uf: "SP" }, uses: ["consulta", "retencao", "score"], retention: { locationDays: 30, contentDays: 7 } }));
    let d = await getLeadDetail(a, r.id);
    expect(d.lead.rating).toBe(4.6);
    expect(d.lead.field_sources.rating?.uses).not.toContain("ia");
    expect(d.lead.field_sources.rating?.uses).not.toContain("exportacao");
    await updateLead(a, r.id, { rating: 4.9 });
    await db.system((q) => q.query("update leads set field_sources = jsonb_set(jsonb_set(field_sources, '{ratingCount,expiresAt}', '\"2000-01-01T00:00:00Z\"'), '{location,expiresAt}', '\"2000-01-01T00:00:00Z\"') where id = $1", [r.id]));
    expect(await purgeExpiredFields(db)).toBe(1);
    d = await getLeadDetail(a, r.id);
    expect(d.lead.rating_count).toBeNull();
    expect(d.lead.lat).toBeNull();
    expect(d.lead.rating).toBe(4.9);
    expect(d.lead.external_id).toBe("ChIJ-teste");
  });
});
