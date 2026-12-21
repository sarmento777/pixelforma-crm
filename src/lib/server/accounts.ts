import type { Database } from "@/lib/db/types";
import { DEFAULT_SCORE_CONFIG } from "@/lib/domain/score";

/** Rotina interna (sem RLS): garante uma conta para o usuário autenticado. */
export async function ensureAccount(db: Database, userId: string, label: string): Promise<string> {
  return db.system(async (q) => {
    const m = await q.query<{ account_id: string }>("select account_id from account_members where user_id = $1 order by created_at limit 1", [userId]);
    if (m[0]) return m[0].account_id;
    const acc = await q.query<{ id: string }>("insert into accounts(name) values ($1) returning id", [label.slice(0, 120)]);
    await q.query("insert into account_members(account_id, user_id, role) values ($1, $2, 'owner')", [acc[0].id, userId]);
    await q.query("insert into account_settings(account_id, score_config) values ($1, $2::jsonb) on conflict do nothing", [
      acc[0].id, JSON.stringify(DEFAULT_SCORE_CONFIG),
    ]);
    return acc[0].id;
  });
}
