/**
 * Leitura dos arquivos abertos do CNPJ (Receita Federal): CSV com ";" e aspas, sem cabeçalho, em ISO-8859-1.
 * Funções puras, sem rede nem disco.
 */

/** Divide uma linha CSV da Receita (";" e aspas duplas, "" escapa aspas). */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = false;
      } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ";") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** Colunas do arquivo Estabelecimentos (layout oficial da Receita). */
export const EST = {
  basico: 0, ordem: 1, dv: 2, matrizFilial: 3, fantasia: 4, situacao: 5, dataSituacao: 6, motivo: 7, cidadeExterior: 8, pais: 9,
  inicio: 10, cnae: 11, cnaesSec: 12, tipoLog: 13, logradouro: 14, numero: 15, complemento: 16, bairro: 17, cep: 18, uf: 19, municipio: 20,
  ddd1: 21, tel1: 22, ddd2: 23, tel2: 24, dddFax: 25, fax: 26, email: 27,
} as const;

export const SITUACAO_ATIVA = "02";

/** Registro compacto guardado no índice local (uma linha JSON por empresa). */
export interface CnpjRecord {
  /** CNPJ com 14 dígitos. */
  c: string;
  /** Nome de exibição (fantasia ou razão social sem CPF). */
  n: string;
  /** Data de início de atividade, AAAAMMDD. */
  d: string;
  /** CNAE principal (7 dígitos). */
  p: string;
  /** CNAEs secundários. */
  s: string[];
  uf: string;
  /** Código do município na Receita (TOM). */
  m: string;
  /** Código IBGE, quando foi possível relacionar. */
  i: string | null;
  /** Nome do município. */
  cn: string | null;
  e: string | null;
  b: string | null;
  cep: string | null;
  t: string[];
  em: string | null;
}

const clean = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

const SMALL = new Set(["de", "da", "do", "das", "dos", "e", "em", "na", "no", "a", "o"]);
const KEEP_UPPER = new Set(["ltda", "me", "epp", "eireli", "s/a", "sa", "mei", "cia", "ss"]);

/** "BRASA BURGER LTDA" -> "Brasa Burger LTDA". */
export function titleCase(s: string): string {
  return clean(s)
    .toLowerCase()
    .split(" ")
    .map((w, i) => {
      if (KEEP_UPPER.has(w.replace(/[.,]/g, ""))) return w.toUpperCase();
      if (i > 0 && SMALL.has(w)) return w;
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join(" ");
}

/**
 * Razão social de MEI costuma terminar com o CPF do titular ("JOAO DA SILVA 12345678900").
 * O CPF nunca entra no CRM.
 */
export function stripCpf(razao: string): string {
  return clean(razao.replace(/\s*\d{3}\.?\d{3}\.?\d{3}-?\d{2}\s*$/, "").replace(/\s+\d{11}\b/g, ""));
}

export function displayName(fantasia: string, razao: string | null | undefined): string {
  const f = clean(fantasia);
  if (f && !/^[\s*.-]*$/.test(f)) return titleCase(f);
  const r = razao ? stripCpf(razao) : "";
  return r ? titleCase(r) : "";
}

export function formatCnpj(c: string): string {
  return c.length === 14 ? `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}` : c;
}

export function formatCnae(c: string): string {
  return /^\d{7}$/.test(c) ? `${c.slice(0, 4)}-${c.slice(4, 5)}/${c.slice(5)}` : c;
}

function phone(ddd: string, num: string): string | null {
  const d = clean(ddd).replace(/\D/g, "");
  const n = clean(num).replace(/\D/g, "");
  if (d.length !== 2 || n.length < 8 || n.length > 9) return null;
  return `+55 ${d} ${n}`;
}

/** AAAAMMDD de N dias atrás (UTC). */
export function cutoffDate(days: number, now = new Date()): string {
  const d = new Date(now.getTime() - days * 86400_000);
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

/** Converte uma linha de Estabelecimentos em registro, ou null se não interessar (inativa ou antiga). */
export function parseEstabelecimento(fields: string[], opts: { since: string }): Omit<CnpjRecord, "n" | "i" | "cn"> & { fantasia: string } | null {
  if (fields.length < 28) return null;
  if (fields[EST.situacao] !== SITUACAO_ATIVA) return null;
  const d = clean(fields[EST.inicio]);
  if (!/^\d{8}$/.test(d) || d < opts.since) return null;
  if (clean(fields[EST.pais]) && clean(fields[EST.cidadeExterior])) return null;
  const c = `${clean(fields[EST.basico])}${clean(fields[EST.ordem])}${clean(fields[EST.dv])}`;
  if (!/^\d{14}$/.test(c)) return null;
  const tipo = clean(fields[EST.tipoLog]);
  const logr = clean(fields[EST.logradouro]);
  // Evita "Rua Rua X" quando o logradouro já começa com o tipo.
  const log = tipo && !logr.toUpperCase().startsWith(`${tipo.toUpperCase()} `) ? `${tipo} ${logr}`.trim() : logr || tipo;
  const num = clean(fields[EST.numero]);
  const comp = clean(fields[EST.complemento]);
  const street = log ? titleCase(`${log}${num && num !== "S/N" ? `, ${num}` : num === "S/N" ? ", s/n" : ""}${comp ? ` - ${comp}` : ""}`) : null;
  const tels = [phone(fields[EST.ddd1], fields[EST.tel1]), phone(fields[EST.ddd2], fields[EST.tel2])].filter((x): x is string => !!x);
  const email = clean(fields[EST.email]).toLowerCase();
  return {
    c,
    fantasia: clean(fields[EST.fantasia]),
    d,
    p: clean(fields[EST.cnae]),
    s: clean(fields[EST.cnaesSec]).split(",").map((x) => x.trim()).filter((x) => /^\d{7}$/.test(x)),
    uf: clean(fields[EST.uf]).toUpperCase(),
    m: clean(fields[EST.municipio]),
    e: street,
    b: clean(fields[EST.bairro]) ? titleCase(fields[EST.bairro]) : null,
    cep: /^\d{8}$/.test(clean(fields[EST.cep])) ? `${clean(fields[EST.cep]).slice(0, 5)}-${clean(fields[EST.cep]).slice(5)}` : null,
    t: [...new Set(tels)],
    em: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : null,
  };
}

/** Normaliza nome de município para casar Receita x IBGE ("SAO PAULO" ~ "São Paulo", "D'OESTE" ~ "d'Oeste"). */
export function normalizeCity(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

// ---------------- Grupos de atividade (CNAE) ----------------

export interface CnaeGroup {
  id: string;
  label: string;
  cnaes: string[];
}

/** Grupos prontos para negócios locais. Os códigos são da tabela CNAE 2.3 (IBGE/Concla). */
export const CNAE_GROUPS: CnaeGroup[] = [
  { id: "lanchonetes", label: "Lanchonetes e hamburguerias (5611-2/03)", cnaes: ["5611203"] },
  { id: "restaurantes", label: "Restaurantes e pizzarias (5611-2/01)", cnaes: ["5611201"] },
  { id: "comida_geral", label: "Lanchonetes, restaurantes e delivery (5611-2/01, 5611-2/03, 5620-1/04)", cnaes: ["5611201", "5611203", "5620104"] },
  { id: "bares", label: "Bares (5611-2/04, 5611-2/05)", cnaes: ["5611204", "5611205"] },
  { id: "padarias", label: "Padarias e confeitarias (1091-1/02, 4721-1/02)", cnaes: ["1091102", "4721102"] },
  { id: "beleza", label: "Salões de beleza e barbearias (9602-5/01)", cnaes: ["9602501"] },
];

export function parseCnaeList(input: string): string[] {
  return [...new Set((input.match(/\d[\d./-]*\d/g) ?? []).map((x) => x.replace(/\D/g, "")).filter((x) => x.length === 7))];
}

export interface CnpjFilter {
  cnaes: string[];
  includeSecondary: boolean;
  since: string;
  uf?: string;
  cityIbge?: string;
  cityName?: string;
}

export function matchRecord(r: CnpjRecord, f: CnpjFilter): boolean {
  if (r.d < f.since) return false;
  if (f.uf && r.uf !== f.uf) return false;
  if (f.cityIbge) {
    if (r.i) {
      if (r.i !== f.cityIbge) return false;
    } else if (!f.cityName || normalizeCity(r.cn ?? "") !== normalizeCity(f.cityName)) return false;
  }
  if (!f.cnaes.length) return true;
  if (f.cnaes.includes(r.p)) return true;
  return f.includeSecondary && r.s.some((s) => f.cnaes.includes(s));
}
