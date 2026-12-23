import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { buildFacts, renderUserPrompt, type AiFact, type Channel, type EvidenceForAi, type LeadForAi, type Tone } from "./facts";
import { AI_TOOL_SCHEMA, aiOutputSchema, validateOutput, type AiOutput } from "./validate";

export const PROMPT_FILE = "prompts/abordagem.v1.md";

let cachedPrompt: { text: string; version: string } | null = null;
export function loadSystemPrompt(): { text: string; version: string } {
  if (!cachedPrompt) {
    const text = readFileSync(path.join(process.cwd(), PROMPT_FILE), "utf8");
    cachedPrompt = { text, version: "abordagem.v1@" + createHash("sha256").update(text).digest("hex").slice(0, 8) };
  }
  return cachedPrompt;
}

export interface GenerationResult {
  status: "gerado" | "dados_insuficientes" | "erro";
  diagnosis: AiOutput["diagnostico"] | null;
  body: string;
  evidenceIds: string[];
  missing: string[];
  facts: AiFact[];
  simulated: boolean;
  model: string;
  promptVersion: string;
  inputHash: string;
  error?: string;
}

export interface Generator {
  model: string;
  simulated: boolean;
  run(input: { system: string; user: string; feedback?: string }): Promise<unknown>;
}

export function anthropicGenerator(apiKey: string, model: string): Generator {
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 30000 });
  return {
    model,
    simulated: false,
    async run({ system, user, feedback }) {
      const messages: Anthropic.MessageParam[] = [{ role: "user", content: user }];
      if (feedback) messages.push({ role: "assistant", content: "Entendido." }, { role: "user", content: `A resposta anterior falhou na validação: ${feedback}. Corrija e chame a ferramenta novamente.` });
      const res = await client.messages.create({
        model,
        max_tokens: 1200,
        system,
        tools: [{ name: "registrar_abordagem", description: "Registra diagnóstico e mensagem de abordagem.", input_schema: AI_TOOL_SCHEMA as unknown as Anthropic.Tool.InputSchema }],
        tool_choice: { type: "tool", name: "registrar_abordagem" },
        messages,
      });
      const tool = res.content.find((c) => c.type === "tool_use");
      if (!tool || tool.type !== "tool_use") throw new Error("Modelo não retornou saída estruturada");
      return tool.input;
    },
  };
}

/**
 * Gerador SIMULADO para o modo local: compõe a mensagem a partir dos fatos, sem chamada paga.
 * O resultado é sempre marcado como simulado na interface.
 */
export function simulatedGenerator(): Generator {
  return {
    model: "simulado-local",
    simulated: true,
    async run({ user }) {
      const name = /Negócio: (.+)/.exec(user)?.[1] ?? "pessoal";
      const channel = (/Canal: (\w+)/.exec(user)?.[1] ?? "whatsapp") as Channel;
      const tone = (/Tom: (\w+)/.exec(user)?.[1] ?? "amigavel") as Tone;
      const get = (id: string) => new RegExp(`\\[${id.replace(":", "\\:")}\\][^:]*: "?([^"\\n(]+)`).exec(user)?.[1]?.trim();
      const ids: string[] = [];
      let obs = "";
      const site = get("fato:site");
      const nota = get("fato:nota");
      const aval = get("fato:avaliacoes");
      if (site && /sem site/.test(site)) {
        obs = "vi que vocês ainda não têm um site próprio";
        ids.push("fato:site");
      } else if (site && /rede social/.test(site)) {
        obs = "vi que hoje a presença de vocês está concentrada nas redes sociais";
        ids.push("fato:site");
      }
      if (nota && aval) {
        obs += `${obs ? " e que" : "vi que"} vocês têm nota ${nota} com ${aval} avaliações`;
        ids.push("fato:nota", "fato:avaliacoes");
      } else if (nota) {
        obs += `${obs ? " e que" : "vi que"} a nota de vocês está em ${nota}`;
        ids.push("fato:nota");
      }
      const abertura = get("fato:abertura");
      if (!ids.length && abertura) {
        obs = "vi que vocês abriram recentemente";
        ids.push("fato:abertura");
      }
      if (!ids.length && get("ev:1")) {
        obs = "li uma avaliação recente sobre o atendimento de vocês";
        ids.push("ev:1");
      }
      if (!ids.length) {
        return { status: "dados_insuficientes", mensagem: "", evidencias_usadas: [], dado_faltante: "nota, avaliações ou situação do site" };
      }
      const open = tone === "premium" ? `Olá, equipe ${name}.` : tone === "direto" ? `Oi, ${name}!` : `Oi, pessoal do ${name}! Tudo bem?`;
      const benefit = "A PixelForma cria sites com cardápio fácil de atualizar e pedido direto pelo WhatsApp";
      let mensagem: string;
      if (channel === "ligacao") {
        mensagem = `Oi, tudo bem? Aqui é da PixelForma, falo com o pessoal do ${name}? Rapidinho: ${obs}. A gente ajuda hamburguerias a ter um site próprio com cardápio sempre atualizado e o pedido indo direto pro WhatsApp de vocês, sem depender só de aplicativo. Não quero tomar seu tempo agora, só queria entender uma coisa: hoje quem cuida da parte online aí é alguém da equipe ou vocês mesmos?`;
      } else {
        mensagem = `${open} ${obs.charAt(0).toUpperCase() + obs.slice(1)}. ${benefit}. Hoje vocês recebem a maior parte dos pedidos por onde?`;
        if (channel === "instagram") mensagem = `${open} ${obs.charAt(0).toUpperCase() + obs.slice(1)}. A gente faz sites com cardápio e pedido no WhatsApp. Curiosidade: como vocês recebem pedidos hoje?`;
      }
      return {
        status: "ok",
        diagnostico: {
          ponto_forte: nota ? `Nota ${nota}${aval ? ` com ${aval} avaliações` : ""}.` : "Clientes comentam a experiência.",
          oportunidade: site ?? "Presença digital pode ser fortalecida.",
          gancho: "Site próprio com cardápio e pedido via WhatsApp.",
        },
        mensagem,
        evidencias_usadas: ids,
      };
    },
  };
}

export function inputHash(parts: { facts: AiFact[]; channel: Channel; tone: Tone; promptVersion: string; model: string; name: string }): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export async function generateApproach(
  gen: Generator,
  lead: LeadForAi,
  evidence: EvidenceForAi[],
  channel: Channel,
  tone: Tone,
): Promise<GenerationResult> {
  const prompt = loadSystemPrompt();
  const { facts, sufficient, missing } = buildFacts(lead, evidence);
  const hash = inputHash({ facts, channel, tone, promptVersion: prompt.version, model: gen.model, name: lead.name });
  const base = { facts, simulated: gen.simulated, model: gen.model, promptVersion: prompt.version, inputHash: hash };
  if (!sufficient) {
    return { ...base, status: "dados_insuficientes", diagnosis: null, body: "", evidenceIds: [], missing };
  }
  const user = renderUserPrompt(lead, facts, channel, tone);
  const factIds = facts.map((f) => f.id);
  const reviewEvidenceCount = facts.filter((f) => f.id.startsWith("ev:")).length;
  let feedback: string | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    let raw: unknown;
    try {
      raw = await gen.run({ system: prompt.text, user, feedback });
    } catch (e) {
      return { ...base, status: "erro", diagnosis: null, body: "", evidenceIds: [], missing: [], error: `Falha na geração: ${(e as Error).message.slice(0, 200)}` };
    }
    const parsed = aiOutputSchema.safeParse(raw);
    if (!parsed.success) {
      feedback = "formato inválido";
      continue;
    }
    const errs = validateOutput(parsed.data, { channel, factIds, businessName: lead.name, reviewEvidenceCount });
    if (!errs.length) {
      const o = parsed.data;
      if (o.status === "dados_insuficientes") {
        return { ...base, status: "dados_insuficientes", diagnosis: null, body: "", evidenceIds: o.evidencias_usadas, missing: [o.dado_faltante ?? "dado específico"] };
      }
      return { ...base, status: "gerado", diagnosis: o.diagnostico ?? null, body: o.mensagem.trim(), evidenceIds: o.evidencias_usadas, missing: [] };
    }
    feedback = errs.join("; ");
  }
  return { ...base, status: "erro", diagnosis: null, body: "", evidenceIds: [], missing: [], error: `Saída reprovada na validação: ${feedback}` };
}
