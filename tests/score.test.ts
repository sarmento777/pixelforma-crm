import { describe, expect, it } from "vitest";
import { computeScore, DEFAULT_SCORE_CONFIG, maxAttainable, scoreConfigSchema, type ScoreInput } from "@/lib/domain/score";

const base: ScoreInput = { siteStatus: "desconhecido", rating: null, ratingCount: null, whatsappStatus: "desconhecido", businessStatus: "ativo" };

describe("score de oportunidade", () => {
  it("máximo atingível com pesos iniciais é 80 (regras exclusivas)", () => {
    expect(maxAttainable(DEFAULT_SCORE_CONFIG)).toBe(80);
  });

  it("dado desconhecido não é tratado como ausência verificada", () => {
    const unknown = computeScore(base);
    expect(unknown.score).toBe(0);
    expect(unknown.reasons.find((r) => r.rule === "presence")?.state).toBe("desconhecido");
    const verified = computeScore({ ...base, siteStatus: "ausencia_verificada" });
    expect(verified.points).toBe(40);
    expect(verified.score).toBe(50); // round(100*40/80)
  });

  it("lead ideal chega a 100", () => {
    const r = computeScore({ siteStatus: "ausencia_verificada", rating: 4.6, ratingCount: 250, whatsappStatus: "confirmado", businessStatus: "ativo" });
    expect(r.points).toBe(80);
    expect(r.score).toBe(100);
    expect(r.band).toBe("quente");
  });

  it("só rede social soma 25 e é exclusiva com ausência de site", () => {
    const r = computeScore({ ...base, siteStatus: "rede_social" });
    expect(r.points).toBe(25);
    expect(r.reasons.filter((x) => x.rule === "noSiteVerified")).toHaveLength(0);
  });

  it("faixas de nota são exclusivas e respeitam os limites", () => {
    expect(computeScore({ ...base, rating: 4.3 }).points).toBe(10);
    expect(computeScore({ ...base, rating: 3.79 }).points).toBe(5);
    expect(computeScore({ ...base, rating: 3.8 }).points).toBe(0);
    expect(computeScore({ ...base, ratingCount: 100 }).points).toBe(20);
    expect(computeScore({ ...base, ratingCount: 99 }).points).toBe(0);
  });

  it("WhatsApp provável não pontua; confirmado pontua", () => {
    expect(computeScore({ ...base, whatsappStatus: "provavel" }).points).toBe(0);
    expect(computeScore({ ...base, whatsappStatus: "confirmado" }).points).toBe(10);
  });

  it("permanentemente fechado recebe score zero e fica oculto", () => {
    const r = computeScore({ siteStatus: "ausencia_verificada", rating: 4.9, ratingCount: 900, whatsappStatus: "confirmado", businessStatus: "permanentemente_fechado" });
    expect(r.score).toBe(0);
    expect(r.hidden).toBe(true);
    expect(r.reasons.every((x) => x.points === 0)).toBe(true);
  });

  it("pesos editáveis: máximo 0 retorna 0", () => {
    const cfg = { ...DEFAULT_SCORE_CONFIG, weights: { noSiteVerified: 0, socialOnly: 0, manyReviews: 0, highRating: 0, lowRating: 0, whatsappConfirmed: 0 } };
    expect(computeScore({ ...base, siteStatus: "ausencia_verificada" }, cfg).score).toBe(0);
  });

  it("valida configuração inconsistente", () => {
    expect(scoreConfigSchema.safeParse({ ...DEFAULT_SCORE_CONFIG, bands: { hotMin: 40, warmMin: 70 } }).success).toBe(false);
    expect(scoreConfigSchema.safeParse({ ...DEFAULT_SCORE_CONFIG, thresholds: { reviewsMin: 100, highRatingMin: 3, lowRatingBelow: 4 } }).success).toBe(false);
    expect(scoreConfigSchema.safeParse({ ...DEFAULT_SCORE_CONFIG, weights: { ...DEFAULT_SCORE_CONFIG.weights, manyReviews: -1 } }).success).toBe(false);
  });

  it("campos sem permissão de uso em score contam como desconhecidos", () => {
    const r = computeScore({ siteStatus: "ausencia_verificada", rating: 4.8, ratingCount: 500, whatsappStatus: "desconhecido", businessStatus: "ativo", unavailableForScore: ["rating", "ratingCount"] });
    expect(r.points).toBe(40);
  });
});
