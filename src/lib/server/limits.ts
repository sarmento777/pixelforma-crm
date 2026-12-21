import { AppError, type Ctx } from "./context";

export type LimitKind = "descoberta" | "geracao" | "exportacao" | "enriquecimento";

const DEFAULTS: Record<LimitKind, { per: "day" | "hour"; max: number }> = {
  descoberta: { per: "day", max: 10 },
  geracao: { per: "day", max: 300 },
  exportacao: { per: "hour", max: 20 },
  enriquecimento: { per: "day", max: 200 },
};

async function limitFor(kind: LimitKind) {
  try {
    const { getEnv } = await import("@/lib/env");
    const l = getEnv().limits;
    const max = { descoberta: l.discoveryJobsPerDay, geracao: l.generationsPerDay, exportacao: l.exportsPerHour, enriquecimento: l.enrichPerDay }[kind];
    return { ...DEFAULTS[kind], max };
  } catch {
    return DEFAULTS[kind];
  }
}

/** Contador atômico por conta e período. Lança erro quando o limite é atingido. */
export async function consumeLimit(ctx: Ctx, kind: LimitKind, amount = 1) {
  const { per, max } = await limitFor(kind);
  const iso = new Date().toISOString();
  const period = per === "day" ? iso.slice(0, 10) : iso.slice(0, 13);
  const rows = await ctx.db.asUser(ctx.userId, (q) =>
    q.query<{ count: number }>(
      `insert into usage_counters(account_id, period, kind, count) values ($1, $2, $3, $4)
       on conflict (account_id, period, kind) do update set count = usage_counters.count + $4
       where usage_counters.count + $4 <= $5
       returning count`,
      [ctx.accountId, period, kind, amount, max],
    ),
  );
  if (!rows[0] || amount > max) {
    throw new AppError(`Limite da conta atingido para ${kind} (${max} por ${per === "day" ? "dia" : "hora"}). Tente mais tarde ou ajuste os limites no ambiente.`, "limit");
  }
}
