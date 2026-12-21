import postgres from "postgres";
import type { Database, Queryable } from "./types";

/**
 * Conexão direta ao Postgres do Supabase (pooler em modo transação, porta 6543).
 * `prepare: false` é necessário com o pooler. RLS é aplicado via `set local role authenticated`.
 */
export function createPostgresDatabase(url: string): Database {
  const sql = postgres(url, { prepare: false, max: 5, idle_timeout: 20, connect_timeout: 10 });
  const wrap = (tx: postgres.TransactionSql): Queryable => ({
    async query<T>(text: string, params: unknown[] = []) {
      const rows = await tx.unsafe(text, params as postgres.ParameterOrJSON<never>[]);
      return rows as unknown as T[];
    },
  });
  return {
    async asUser(userId, fn) {
      return (await sql.begin(async (tx) => {
        await tx.unsafe("set local role authenticated");
        await tx.unsafe("select set_config('request.jwt.claims', $1, true)", [
          JSON.stringify({ sub: userId, role: "authenticated" }),
        ]);
        return fn(wrap(tx));
      })) as Awaited<ReturnType<typeof fn>>;
    },
    async system(fn) {
      return (await sql.begin(async (tx) => fn(wrap(tx)))) as Awaited<ReturnType<typeof fn>>;
    },
    async close() {
      await sql.end();
    },
  };
}
