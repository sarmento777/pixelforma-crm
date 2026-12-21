import type { Database, Queryable } from "@/lib/db/types";

export interface Ctx {
  db: Database;
  userId: string;
  accountId: string;
}

export class AppError extends Error {
  constructor(message: string, public code: "not_found" | "forbidden" | "invalid" | "limit" | "blocked" | "conflict" = "invalid") {
    super(message);
  }
}

/** Executa como o usuário (RLS ativo) — e ainda filtramos account_id em todas as queries. */
export function asUser<T>(ctx: Ctx, fn: (q: Queryable) => Promise<T>): Promise<T> {
  return ctx.db.asUser(ctx.userId, fn);
}
