import ExcelJS from "exceljs";
import { allows, type FieldSources, type LeadField } from "./provenance";

/** Neutraliza valores que planilhas interpretariam como fórmula (CSV/Formula injection, OWASP). */
export function neutralizeFormula(value: string): string {
  return /^[=+\-@\t\r\uFF1D\uFF0B\uFF0D\uFF20]/.test(value) ? `'${value}` : value;
}

export interface ExportColumn {
  key: string;
  header: string;
  /** Campo de origem para checar permissão de exportação. */
  field?: LeadField;
  get: (lead: ExportLead) => string | number | null;
}

export interface ExportLead {
  [k: string]: unknown;
  field_sources: FieldSources;
}

export const EXPORT_COLUMNS: ExportColumn[] = [
  { key: "name", header: "Nome", field: "name", get: (l) => l.name as string },
  { key: "address", header: "Endereço", field: "address", get: (l) => (l.address as string) ?? null },
  { key: "neighborhood", header: "Bairro", field: "neighborhood", get: (l) => (l.neighborhood as string) ?? null },
  { key: "city", header: "Cidade", field: "city", get: (l) => (l.city as string) ?? null },
  { key: "city_ibge", header: "Código IBGE", field: "city", get: (l) => (l.city_ibge as string) ?? null },
  { key: "uf", header: "UF", get: (l) => (l.uf as string) ?? null },
  { key: "phone", header: "Telefone (E.164)", field: "phone", get: (l) => (l.phone_e164 as string) ?? null },
  { key: "phone_raw", header: "Telefone (original)", field: "phone", get: (l) => (l.phone_raw as string) ?? null },
  { key: "whatsapp_status", header: "WhatsApp", get: (l) => l.whatsapp_status as string },
  { key: "site_status", header: "Presença online", field: "website", get: (l) => l.site_status as string },
  { key: "site_url", header: "Site", field: "website", get: (l) => (l.site_url as string) ?? null },
  { key: "instagram_url", header: "Instagram", field: "instagram", get: (l) => (l.instagram_url as string) ?? null },
  { key: "rating", header: "Nota", field: "rating", get: (l) => (l.rating === null || l.rating === undefined ? null : Number(l.rating)) },
  { key: "rating_count", header: "Avaliações", field: "ratingCount", get: (l) => (l.rating_count as number) ?? null },
  { key: "business_status", header: "Situação", field: "businessStatus", get: (l) => l.business_status as string },
  { key: "cnpj", header: "CNPJ", field: "cnpj", get: (l) => (l.cnpj as string) ?? null },
  { key: "email", header: "E-mail", field: "email", get: (l) => (l.email as string) ?? null },
  { key: "opened_at", header: "Aberta em", field: "openedAt", get: (l) => (l.opened_at ? (l.opened_at instanceof Date ? l.opened_at.toISOString().slice(0, 10) : String(l.opened_at).slice(0, 10)) : null) },
  { key: "score", header: "Score", get: (l) => l.score as number },
  { key: "score_band", header: "Faixa", get: (l) => l.score_band as string },
  { key: "stage", header: "Etapa", get: (l) => l.stage as string },
  { key: "do_not_contact", header: "Não contatar", get: (l) => (l.do_not_contact ? "sim" : "não") },
  { key: "next_followup_at", header: "Próximo follow-up", get: (l) => (l.next_followup_at ? new Date(l.next_followup_at as string).toISOString() : null) },
  { key: "provider", header: "Origem", get: (l) => l.provider as string },
];

export const WITHHELD = "[não exportável]";

/** Aplica permissões por campo: valores sem autorização de exportação são omitidos. */
export function exportRows(leads: ExportLead[], now = new Date()): (string | number | null)[][] {
  return leads.map((l) =>
    EXPORT_COLUMNS.map((c) => {
      if (c.field && !allows(l.field_sources, c.field, "exportacao", now)) return WITHHELD;
      const v = c.get(l);
      return typeof v === "string" ? neutralizeFormula(v) : v;
    }),
  );
}

function csvCell(v: string | number | null): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(leads: ExportLead[], now = new Date()): string {
  const lines = [EXPORT_COLUMNS.map((c) => csvCell(c.header)).join(",")];
  for (const r of exportRows(leads, now)) lines.push(r.map(csvCell).join(","));
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

export async function toXlsx(leads: ExportLead[], now = new Date()): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "PixelForma CRM";
  const ws = wb.addWorksheet("Leads");
  ws.columns = EXPORT_COLUMNS.map((c) => ({ header: c.header, key: c.key, width: Math.max(12, c.header.length + 4) }));
  for (const r of exportRows(leads, now)) {
    // Valores entram como texto/número literal; ExcelJS nunca cria fórmula a partir de string.
    ws.addRow(r.map((v) => (v === null ? "" : v)));
  }
  ws.getRow(1).font = { bold: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}
