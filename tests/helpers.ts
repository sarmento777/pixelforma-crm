import { createPgliteDatabase } from "@/lib/db/pglite";
import type { Database } from "@/lib/db/types";
import { ensureAccount } from "@/lib/server/accounts";
import type { Ctx } from "@/lib/server/context";
import { simulatedGenerator } from "@/lib/ai/generate";
import { setGeneratorForTests } from "@/lib/server/messages";

export const USER_A = "00000000-0000-4000-8000-0000000000a1";
export const USER_B = "00000000-0000-4000-8000-0000000000b1";

export async function setup(): Promise<{ db: Database; a: Ctx; b: Ctx }> {
  setGeneratorForTests(simulatedGenerator());
  const db = await createPgliteDatabase();
  const accA = await ensureAccount(db, USER_A, "Conta A");
  const accB = await ensureAccount(db, USER_B, "Conta B");
  return { db, a: { db, userId: USER_A, accountId: accA }, b: { db, userId: USER_B, accountId: accB } };
}
