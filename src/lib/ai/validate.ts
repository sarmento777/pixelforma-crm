import { z } from "zod";
import type { Channel } from "./facts";

export const aiOutputSchema = z.object({
  status: z.enum(["ok", "dados_insuficientes"]),
  diagnostico: z
    .object({
      ponto_forte: z.string().max(300),
      oportunidade: z.string().max(300),
      gancho: z.string().max(300),
    })
    .nullable()
    .optional(),
  mensagem: z.string().max(1500).default(""),
  evidencias_usadas: z.array(z.string()).max(20).default([]),
  dado_faltante: z.string().max(300).nullable().optional(),
});
export type AiOutput = z.infer<typeof aiOutputSchema>;

/** JSON Schema da ferramenta (saída estruturada). */
export const AI_TOOL_SCHEMA = {
  type: "object",
  properties: {
    status: { type: "string", enum: ["ok", "dados_insuficientes"] },
    diagnostico: {
      type: "object",
      properties: { ponto_forte: { type: "string" }, oportunidade: { type: "string" }, gancho: { type: "string" } },
      required: ["ponto_forte", "oportunidade", "gancho"],
    },
    mensagem: { type: "string" },
    evidencias_usadas: { type: "array", items: { type: "string" } },
    dado_faltante: { type: "string" },
  },
  required: ["status", "mensagem", "evidencias_usadas"],
} as const;

export const CHANNEL_LIMITS: Record<Channel, { maxChars: number; minWords?: number; maxWords?: number }> = {
  whatsapp: { maxChars: 400 },
  instagram: { maxChars: 300 },
  ligacao: { maxChars: 750, minWords: 50, maxWords: 110 },
};

const strip = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function validateOutput(out: AiOutput, ctx: { channel: Channel; factIds: string[]; businessName: string; reviewEvidenceCount: number }): string[] {
  const errors: string[] = [];
  const unknown = out.evidencias_usadas.filter((id) => !ctx.factIds.includes(id));
  if (unknown.length) errors.push(`IDs de evidência inexistentes: ${unknown.join(", ")}`);
  if (out.status === "dados_insuficientes") {
    if (!out.dado_faltante) errors.push("Faltou indicar o dado faltante.");
    return errors;
  }
  const msg = out.mensagem.trim();
  if (!msg) errors.push("Mensagem vazia.");
  if (!out.diagnostico) errors.push("Diagnóstico ausente.");
  const facts = out.evidencias_usadas.filter((id) => id !== "fato:local");
  if (!facts.length) errors.push("Nenhuma evidência específica citada além do nome/localização.");
  const lim = CHANNEL_LIMITS[ctx.channel];
  if (msg.length > lim.maxChars) errors.push(`Mensagem com ${msg.length} caracteres; limite do canal é ${lim.maxChars}.`);
  if (lim.minWords || lim.maxWords) {
    const words = msg.split(/\s+/).filter(Boolean).length;
    if (lim.minWords && words < lim.minWords) errors.push(`Roteiro curto demais (${words} palavras).`);
    if (lim.maxWords && words > lim.maxWords) errors.push(`Roteiro longo demais (${words} palavras; ~30s).`);
  }
  const m = strip(msg);
  if (/(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|com\.br|net|br)\b)/.test(m)) errors.push("Primeira mensagem não pode ter links.");
  if (/\b(reuniao|agendar|agenda|marcar uma (call|ligacao|conversa)|call)\b/.test(m)) errors.push("Primeira mensagem não pode pedir reunião.");
  if (/(garant|vender mais|dobrar|triplicar|aumentar (suas|as) vendas|faturar mais)/.test(m)) errors.push("Sem promessas de resultado.");
  if (!msg.includes("?")) errors.push("Termine com uma pergunta leve.");
  const firstWord = strip(ctx.businessName).replace(/[^a-z0-9 ]/g, " ").split(/\s+/).find((w) => w.length >= 3);
  if (firstWord && !m.includes(firstWord)) errors.push("Saudação deve citar o nome do negócio.");
  if (/(recorrente|frequentemente|sempre reclamam|muitos clientes|varios clientes|todo mundo)/.test(m) && ctx.reviewEvidenceCount < 2) {
    errors.push("Não chame algo de recorrente sem pelo menos duas evidências.");
  }
  return errors;
}
