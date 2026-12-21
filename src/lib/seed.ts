import type { Database } from "@/lib/db/types";
import { pgArray } from "@/lib/db/types";
import { ownDataSource, type FieldSources } from "@/lib/domain/provenance";
import { normalizeBrPhone } from "@/lib/domain/phone";
import { ensureAccount } from "@/lib/server/accounts";
import { recalcLead } from "@/lib/server/leads";

/** Seed FICTÍCIO para o modo local. Nomes, telefones e avaliações são inventados. */
const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";

type SeedLead = {
  name: string; neighborhood: string; city: string; ibge: string; uf: string; address: string; phone?: string;
  site?: "site_proprio" | "rede_social" | "ausencia_verificada"; siteUrl?: string; ig?: string; rating?: number; count?: number;
  status?: "ativo" | "temporariamente_fechado" | "permanentemente_fechado"; wa?: "confirmado" | "provavel"; consent?: boolean;
  stage?: string; lat?: number; lng?: number; reviews?: string[];
};

const LEADS_A: SeedLead[] = [
  { name: "Brasa Smash Burger", neighborhood: "Pinheiros", city: "São Paulo", ibge: "3550308", uf: "SP", address: "Rua Fictícia dos Pinheiros, 120", phone: "(11) 98888-1001", site: "ausencia_verificada", rating: 4.7, count: 312, wa: "confirmado", consent: true, lat: -23.566, lng: -46.69, reviews: ["Smash muito bem feito e batata crocante. Só achei difícil ver o cardápio atualizado.", "Atendimento rápido pelo WhatsApp, chegou quente."] },
  { name: "Chapa Quente Lanches", neighborhood: "Mooca", city: "São Paulo", ibge: "3550308", uf: "SP", address: "Av. Exemplo da Mooca, 455", phone: "(11) 97777-2002", site: "rede_social", siteUrl: "https://instagram.com/chapaquente_ficticio", ig: "https://www.instagram.com/chapaquente_ficticio/", rating: 4.4, count: 189, wa: "provavel", lat: -23.55, lng: -46.6 },
  { name: "Garagem Burger Co.", neighborhood: "Vila Madalena", city: "São Paulo", ibge: "3550308", uf: "SP", address: "Rua Inventada, 77", phone: "(11) 3333-4004", site: "site_proprio", siteUrl: "https://garagem-burger.example.com.br", rating: 4.1, count: 95, lat: -23.556, lng: -46.69 },
  { name: "Rei do Smash", neighborhood: "Centro", city: "Campinas", ibge: "3509502", uf: "SP", address: "Rua Modelo, 10", phone: "(19) 99999-5005", site: "ausencia_verificada", rating: 3.6, count: 140, wa: "confirmado", consent: false, lat: -22.905, lng: -47.06 },
  { name: "Toca do Hambúrguer", neighborhood: "Cambuí", city: "Campinas", ibge: "3509502", uf: "SP", address: "Rua de Teste, 300", phone: "(19) 98877-6006", rating: 4.5, count: 41, wa: "provavel", lat: -22.89, lng: -47.05 },
  { name: "Vila Burguer Artesanal", neighborhood: "Moinhos de Vento", city: "Porto Alegre", ibge: "4314902", uf: "RS", address: "Rua Imaginária, 55", phone: "(51) 99123-7007", site: "rede_social", siteUrl: "https://www.ifood.com.br/delivery/ficticio", rating: 4.8, count: 521, wa: "confirmado", consent: true, stage: "contatado", lat: -30.025, lng: -51.2 },
  { name: "Barão Grill & Burger", neighborhood: "Centro Histórico", city: "Porto Alegre", ibge: "4314902", uf: "RS", address: "Av. Simulada, 900", status: "permanentemente_fechado", rating: 4.0, count: 88, lat: -30.03, lng: -51.23 },
  { name: "Pão & Brasa", neighborhood: "Centro", city: "Ijuí", ibge: "4310207", uf: "RS", address: "Rua Exemplar, 15", phone: "(55) 99654-8008", lat: -28.387, lng: -53.914 },
  { name: "Cantinho do Burger", neighborhood: "Savassi", city: "Belo Horizonte", ibge: "3106200", uf: "MG", address: "Rua Faz de Conta, 230", phone: "(31) 98765-9009", site: "ausencia_verificada", rating: 4.3, count: 102, wa: "provavel", status: "temporariamente_fechado", lat: -19.94, lng: -43.94 },
  { name: "Smash da Esquina", neighborhood: "Batel", city: "Curitiba", ibge: "4106902", uf: "PR", address: "Rua Hipotética, 400", phone: "(41) 99888-1010", site: "rede_social", siteUrl: "https://instagram.com/smashdaesquina_ficticio", ig: "https://www.instagram.com/smashdaesquina_ficticio/", rating: 4.6, count: 260, wa: "confirmado", consent: true, stage: "respondeu", lat: -25.44, lng: -49.29 },
  // Mesma rede, unidades distintas
  { name: "Brasa Smash Burger", neighborhood: "Tatuapé", city: "São Paulo", ibge: "3550308", uf: "SP", address: "Rua Fictícia do Tatuapé, 800", phone: "(11) 98888-1011", site: "ausencia_verificada", rating: 4.5, count: 150, wa: "provavel", lat: -23.54, lng: -46.57 },
];

const LEADS_B: SeedLead[] = [
  { name: "Lanchonete Conta B (privado)", neighborhood: "Copacabana", city: "Rio de Janeiro", ibge: "3304557", uf: "RJ", address: "Rua Privada da Conta B, 1", phone: "(21) 98888-0000", site: "ausencia_verificada", rating: 4.9, count: 999, wa: "confirmado", consent: true },
];

async function insertLeads(db: Database, userId: string, accountId: string, leads: SeedLead[]) {
  await db.asUser(userId, async (q) => {
    for (const l of leads) {
      const ph = normalizeBrPhone(l.phone ?? null);
      const fs: FieldSources = {};
      for (const f of ["name", "address", "neighborhood", "city", "location", "phone", "rating", "ratingCount", "website", "instagram"] as const) fs[f] = ownDataSource("simulado");
      const r = await q.query<{ id: string }>(
        `insert into leads(account_id, provider, name, neighborhood, city, city_ibge, uf, address, phone_raw, phone_e164, phone_is_mobile,
           site_status, site_url, instagram_url, rating, rating_count, business_status, whatsapp_status, whatsapp_consent, whatsapp_consent_at,
           stage, lat, lng, field_sources, next_followup_at)
         values ($1, 'manual', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23::jsonb, $24)
         returning id`,
        [accountId, l.name, l.neighborhood, l.city, l.ibge, l.uf, l.address, ph?.raw ?? null, ph?.e164 ?? null, ph?.isMobile ?? null,
          l.site ?? "desconhecido", l.siteUrl ?? null, l.ig ?? null, l.rating ?? null, l.count ?? null, l.status ?? "ativo",
          l.wa ?? "desconhecido", l.consent ? "autorizado" : "nao_registrada", l.consent ? new Date().toISOString() : null,
          l.stage ?? "novo", l.lat ?? null, l.lng ?? null, JSON.stringify(fs),
          l.stage === "respondeu" ? new Date(Date.now() + 86400_000).toISOString() : null],
      );
      let i = 0;
      for (const body of l.reviews ?? []) {
        await q.query(
          `insert into lead_evidence(account_id, lead_id, kind, source, body, rating, author_label, uses, position)
           values ($1, $2, 'avaliacao', 'simulado', $3, 5, 'Cliente fictício', $4::text[], $5)`,
          [accountId, r[0].id, `[SIMULADO] ${body}`, pgArray(["exibicao", "retencao", "exportacao", "score", "ia"]), i++],
        );
      }
      await recalcLead(q, accountId, r[0].id);
    }
  });
}

export async function seedIfEmpty(db: Database) {
  const has = await db.system((q) => q.query("select 1 from accounts limit 1"));
  if (has.length) return;
  const accA = await ensureAccount(db, A, "Conta Demo A — PixelForma");
  const accB = await ensureAccount(db, B, "Conta Demo B — Outra agência");
  await insertLeads(db, A, accA, LEADS_A);
  await insertLeads(db, B, accB, LEADS_B);
}

export const SEED_USERS = { A, B };
