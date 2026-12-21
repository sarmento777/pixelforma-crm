export type Row = Record<string, unknown>;

export interface Queryable {
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
}

/**
 * asUser: transação com `role authenticated` e claims do usuário — o RLS do Postgres se aplica.
 * system: rotinas internas (fila, cron, bootstrap de conta). Sempre filtram account_id explicitamente.
 */
export interface Database {
  asUser<T>(userId: string, fn: (q: Queryable) => Promise<T>): Promise<T>;
  system<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Literal de array do Postgres, seguro para texto (aspas e barras escapadas). */
export function pgArray(values: readonly string[]): string {
  return "{" + values.map((v) => '"' + v.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"').join(",") + "}";
}

export function num(v: unknown): number {
  if (v === null || v === undefined) return 0;
  return typeof v === "number" ? v : Number(v);
}

export function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  return typeof v === "number" ? v : Number(v);
}
