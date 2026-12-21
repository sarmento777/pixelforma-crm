import { z } from "zod";

export type SiteStatus = "site_proprio" | "rede_social" | "ausencia_verificada" | "desconhecido";
export type WhatsappStatus = "desconhecido" | "provavel" | "confirmado" | "nao_whatsapp";
export type BusinessStatus = "ativo" | "temporariamente_fechado" | "permanentemente_fechado" | "desconhecido";
export type Band = "quente" | "morno" | "frio";

export const scoreConfigSchema = z
  .object({
    weights: z.object({
      noSiteVerified: z.number().int().min(0).max(100),
      socialOnly: z.number().int().min(0).max(100),
      manyReviews: z.number().int().min(0).max(100),
      highRating: z.number().int().min(0).max(100),
      lowRating: z.number().int().min(0).max(100),
      whatsappConfirmed: z.number().int().min(0).max(100),
    }),
    thresholds: z.object({
      reviewsMin: z.number().int().min(1).max(100000),
      highRatingMin: z.number().min(0).max(5),
      lowRatingBelow: z.number().min(0).max(5),
    }),
    bands: z.object({
      hotMin: z.number().int().min(1).max(100),
      warmMin: z.number().int().min(1).max(100),
    }),
  })
  .refine((c) => c.thresholds.lowRatingBelow <= c.thresholds.highRatingMin, {
    message: "A faixa de nota baixa precisa ficar abaixo da faixa de nota alta (exclusivas).",
    path: ["thresholds", "lowRatingBelow"],
  })
  .refine((c) => c.bands.warmMin < c.bands.hotMin, {
    message: "O limite de Morno precisa ser menor que o de Quente.",
    path: ["bands", "warmMin"],
  });

export type ScoreConfig = z.infer<typeof scoreConfigSchema>;

export const DEFAULT_SCORE_CONFIG: ScoreConfig = {
  weights: { noSiteVerified: 40, socialOnly: 25, manyReviews: 20, highRating: 10, lowRating: 5, whatsappConfirmed: 10 },
  thresholds: { reviewsMin: 100, highRatingMin: 4.3, lowRatingBelow: 3.8 },
  bands: { hotMin: 70, warmMin: 40 },
};

export interface ScoreInput {
  siteStatus: SiteStatus;
  rating: number | null;
  ratingCount: number | null;
  whatsappStatus: WhatsappStatus;
  businessStatus: BusinessStatus;
  /** Campos que o usuário/política não autorizou para score: tratados como desconhecidos. */
  unavailableForScore?: ReadonlyArray<"rating" | "ratingCount" | "siteStatus">;
}

export type ReasonState = "aplicada" | "nao_aplicada" | "desconhecido";
export interface ScoreReason {
  rule: string;
  label: string;
  points: number;
  state: ReasonState;
  detail: string;
}

export interface ScoreResult {
  score: number;
  band: Band;
  points: number;
  max: number;
  reasons: ScoreReason[];
  hidden: boolean;
}

/** Máximo atingível respeitando as regras mutuamente exclusivas. */
export function maxAttainable(cfg: ScoreConfig): number {
  const w = cfg.weights;
  return Math.max(w.noSiteVerified, w.socialOnly) + w.manyReviews + Math.max(w.highRating, w.lowRating) + w.whatsappConfirmed;
}

export function bandFor(score: number, cfg: ScoreConfig): Band {
  if (score >= cfg.bands.hotMin) return "quente";
  if (score >= cfg.bands.warmMin) return "morno";
  return "frio";
}

export const BAND_LABEL: Record<Band, string> = { quente: "Quente", morno: "Morno", frio: "Frio" };

const fmt = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

export function computeScore(input: ScoreInput, cfg: ScoreConfig = DEFAULT_SCORE_CONFIG): ScoreResult {
  const w = cfg.weights;
  const t = cfg.thresholds;
  const blocked = new Set(input.unavailableForScore ?? []);
  const site: SiteStatus = blocked.has("siteStatus") ? "desconhecido" : input.siteStatus;
  const rating = blocked.has("rating") ? null : input.rating;
  const count = blocked.has("ratingCount") ? null : input.ratingCount;
  const reasons: ScoreReason[] = [];

  // Presença online (exclusivas)
  if (site === "ausencia_verificada") {
    reasons.push({ rule: "noSiteVerified", label: "Sem site próprio (verificado)", points: w.noSiteVerified, state: "aplicada", detail: "Ausência de site e de presença principal confirmada." });
  } else if (site === "rede_social") {
    reasons.push({ rule: "socialOnly", label: "Só rede social/marketplace", points: w.socialOnly, state: "aplicada", detail: "Presença principal é rede social ou marketplace." });
  } else if (site === "site_proprio") {
    reasons.push({ rule: "presence", label: "Tem site próprio", points: 0, state: "nao_aplicada", detail: "Já possui site próprio." });
  } else {
    reasons.push({ rule: "presence", label: "Presença online desconhecida", points: 0, state: "desconhecido", detail: "Não verificado — não conta como ausência." });
  }

  // Atividade
  if (count === null) {
    reasons.push({ rule: "manyReviews", label: "Quantidade de avaliações desconhecida", points: 0, state: "desconhecido", detail: "Sem dado." });
  } else if (count >= t.reviewsMin) {
    reasons.push({ rule: "manyReviews", label: `${count} avaliações`, points: w.manyReviews, state: "aplicada", detail: `Pelo menos ${t.reviewsMin} avaliações: sinal de atividade.` });
  } else {
    reasons.push({ rule: "manyReviews", label: `${count} avaliações`, points: 0, state: "nao_aplicada", detail: `Abaixo de ${t.reviewsMin}.` });
  }

  // Nota (exclusivas)
  if (rating === null) {
    reasons.push({ rule: "rating", label: "Nota desconhecida", points: 0, state: "desconhecido", detail: "Sem dado." });
  } else if (rating >= t.highRatingMin) {
    reasons.push({ rule: "highRating", label: `Nota ${fmt(rating)}`, points: w.highRating, state: "aplicada", detail: `Nota de ${fmt(t.highRatingMin)} ou mais.` });
  } else if (rating < t.lowRatingBelow) {
    reasons.push({ rule: "lowRating", label: `Nota ${fmt(rating)}`, points: w.lowRating, state: "aplicada", detail: `Nota abaixo de ${fmt(t.lowRatingBelow)}: espaço para melhorar a reputação.` });
  } else {
    reasons.push({ rule: "rating", label: `Nota ${fmt(rating)}`, points: 0, state: "nao_aplicada", detail: "Faixa intermediária." });
  }

  // WhatsApp
  if (input.whatsappStatus === "confirmado") {
    reasons.push({ rule: "whatsappConfirmed", label: "WhatsApp confirmado", points: w.whatsappConfirmed, state: "aplicada", detail: "Canal da empresa confirmado." });
  } else if (input.whatsappStatus === "nao_whatsapp") {
    reasons.push({ rule: "whatsappConfirmed", label: "Sem WhatsApp", points: 0, state: "nao_aplicada", detail: "Confirmado que não usa WhatsApp." });
  } else {
    reasons.push({ rule: "whatsappConfirmed", label: input.whatsappStatus === "provavel" ? "WhatsApp provável (não confirmado)" : "WhatsApp desconhecido", points: 0, state: "desconhecido", detail: "Provável não é confirmação." });
  }

  const max = maxAttainable(cfg);
  if (input.businessStatus === "permanentemente_fechado") {
    return {
      score: 0,
      band: "frio",
      points: 0,
      max,
      hidden: true,
      reasons: [
        { rule: "closed", label: "Permanentemente fechado", points: 0, state: "aplicada", detail: "Score zerado e oculto por padrão." },
        ...reasons.map((r) => ({ ...r, points: 0 })),
      ],
    };
  }
  const points = reasons.reduce((s, r) => s + r.points, 0);
  const score = max <= 0 ? 0 : Math.min(100, Math.round((100 * points) / max));
  return { score, band: bandFor(score, cfg), points, max, reasons, hidden: false };
}
