import { PGlite } from "@electric-sql/pglite";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Database, Queryable } from "./types";

const ROOT = process.cwd();

export function migrationFiles(): { name: string; sql: string }[] {
  const shim = path.join(ROOT, "db/local/00_supabase_shim.sql");
  const dir = path.join(ROOT, "supabase/migrations");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => ({ name: f, sql: readFileSync(path.join(dir, f), "utf8") }));
  return [{ name: "00_supabase_shim.sql", sql: readFileSync(shim, "utf8") }, ...files];
}

async function migrate(pg: PGlite) {
  await pg.exec("create table if not exists _local_migrations(name text primary key, applied_at timestamptz default now())");
  const done = new Set((await pg.query<{ name: string }>("select name from _local_migrations")).rows.map((r) => r.name));
  for (const m of migrationFiles()) {
    if (done.has(m.name)) continue;
    await pg.exec(m.sql);
    await pg.query("insert into _local_migrations(name) values ($1)", [m.name]);
  }
}

function wrap(tx: { query: PGlite["query"] }): Queryable {
  return {
    async query<T>(sql: string, params: unknown[] = []) {
      const r = await tx.query<T>(sql, params as never[]);
      return r.rows;
    },
  };
}

export async function createPgliteDatabase(dataDir?: string): Promise<Database> {
  if (dataDir) mkdirSync(path.resolve(dataDir), { recursive: true });
  const pg = dataDir ? new PGlite(path.resolve(dataDir)) : new PGlite();
  await pg.waitReady;
  await migrate(pg);
  return {
    async asUser(userId, fn) {
      return pg.transaction(async (tx) => {
        await tx.query("set local role authenticated");
        await tx.query("select set_config('request.jwt.claims', $1, true)", [
          JSON.stringify({ sub: userId, role: "authenticated" }),
        ]);
        return fn(wrap(tx));
      });
    },
    async system(fn) {
      return pg.transaction(async (tx) => fn(wrap(tx)));
    },
    async close() {
      await pg.close();
    },
  };
}
