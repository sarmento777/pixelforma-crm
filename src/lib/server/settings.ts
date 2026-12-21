import { z } from "zod";
import type { Queryable } from "@/lib/db/types";
import { DEFAULT_SCORE_CONFIG, scoreConfigSchema, type ScoreConfig } from "@/lib/domain/score";
import { AppError, asUser, type Ctx } from "./context";
import { recomputeAllScores } from "./leads";

export const generationPrefsSchema = z.object({
  defaultTone: z.enum(["amigavel", "direto", "premium"]),
  defaultChannel: z.enum(["whatsapp", "instagram", "ligacao"]),
});
export const budgetPrefsSchema = z.object({
  defaultJobCapUsd: z.number().min(0).max(1000),
  aiJobCapUsd: z.number().min(0).max(1000),
});

export interface AccountSettings {
  score: ScoreConfig;
  generation: z.infer<typeof generationPrefsSchema>;
  budget: z.infer<typeof budgetPrefsSchema>;
}

export async function loadSettings(q: Queryable, accountId: string): Promise<AccountSettings> {
  const rows = await q.query<{ score_config: unknown; generation: unknown; budget: unknown }>(
    "select score_config, generation, budget from account_settings where account_id = $1",
    [accountId],
  );
  const r = rows[0];
  const score = scoreConfigSchema.safeParse(r?.score_config);
  const gen = generationPrefsSchema.safeParse(r?.generation);
  const bud = budgetPrefsSchema.safeParse(r?.budget);
  return {
    score: score.success ? score.data : DEFAULT_SCORE_CONFIG,
    generation: gen.success ? gen.data : { defaultTone: "amigavel", defaultChannel: "whatsapp" },
    budget: bud.success ? bud.data : { defaultJobCapUsd: 2, aiJobCapUsd: 1 },
  };
}

export function getSettings(ctx: Ctx) {
  return asUser(ctx, (q) => loadSettings(q, ctx.accountId));
}

export async function saveSettings(ctx: Ctx, input: unknown) {
  const parsed = z
    .object({ score: scoreConfigSchema, generation: generationPrefsSchema, budget: budgetPrefsSchema })
    .safeParse(input);
  if (!parsed.success) throw new AppError(parsed.error.issues.map((i) => i.message).join(" "), "invalid");
  await asUser(ctx, async (q) => {
    await q.query(
      `insert into account_settings(account_id, score_config, generation, budget, updated_at)
       values ($1, $2::jsonb, $3::jsonb, $4::jsonb, now())
       on conflict (account_id) do update set score_config = excluded.score_config,
         generation = excluded.generation, budget = excluded.budget, updated_at = now()`,
      [ctx.accountId, JSON.stringify(parsed.data.score), JSON.stringify(parsed.data.generation), JSON.stringify(parsed.data.budget)],
    );
    await recomputeAllScores(q, ctx.accountId, parsed.data.score);
  });
  return parsed.data;
}
