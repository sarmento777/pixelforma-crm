import "server-only";
import { getEnv } from "@/lib/env";
import type { Database } from "./types";

const g = globalThis as unknown as { __pfDb?: Promise<Database> };

export function getDb(): Promise<Database> {
  if (!g.__pfDb) {
    const env = getEnv();
    g.__pfDb = (async () => {
      if (env.mode === "local") {
        const { createPgliteDatabase } = await import("./pglite");
        const db = await createPgliteDatabase(env.localDataDir);
        if (env.localSeed) {
          const { seedIfEmpty } = await import("@/lib/seed");
          await seedIfEmpty(db);
        }
        return db;
      }
      const { createPostgresDatabase } = await import("./postgres");
      return createPostgresDatabase(env.databaseUrl);
    })();
    // Não guarda em cache uma inicialização que falhou.
    g.__pfDb.catch(() => {
      g.__pfDb = undefined;
    });
  }
  return g.__pfDb;
}

export type { Database, Queryable } from "./types";
