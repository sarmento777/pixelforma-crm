import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { createServerClient } from "@supabase/ssr";
import { getDb } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { ensureAccount } from "./accounts";
import type { Ctx } from "./context";

export const LOCAL_COOKIE = "pf_local_session";

/** Contas de demonstração do modo local (fictícias). */
export const DEMO_USERS = [
  { id: "00000000-0000-4000-8000-00000000000a", label: "Conta Demo A — PixelForma", email: "demo-a@exemplo.local" },
  { id: "00000000-0000-4000-8000-00000000000b", label: "Conta Demo B — Outra agência", email: "demo-b@exemplo.local" },
];

function sign(value: string, secret: string) {
  return createHmac("sha256", secret).update(value).digest("base64url");
}

export function makeLocalToken(userId: string, secret: string) {
  return `${userId}.${sign(userId, secret)}`;
}

export function verifyLocalToken(token: string | undefined, secret: string): string | null {
  if (!token) return null;
  const [id, sig] = token.split(".");
  if (!id || !sig) return null;
  const expected = sign(id, secret);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return DEMO_USERS.some((u) => u.id === id) ? id : null;
}

export async function supabaseServer() {
  const env = getEnv();
  const store = await cookies();
  return createServerClient(env.supabaseUrl, env.supabaseAnonKey, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          list.forEach(({ name, value, options }) => store.set(name, value, options));
        } catch {
          // Server Components não podem gravar cookies; o proxy renova a sessão.
        }
      },
    },
  });
}

export const getSessionUser = cache(async (): Promise<{ id: string; label: string } | null> => {
  const env = getEnv();
  if (env.mode === "local") {
    const store = await cookies();
    const id = verifyLocalToken(store.get(LOCAL_COOKIE)?.value, env.localSessionSecret);
    const u = DEMO_USERS.find((d) => d.id === id);
    return u ? { id: u.id, label: u.label } : null;
  }
  const sb = await supabaseServer();
  const { data } = await sb.auth.getUser();
  if (!data.user) return null;
  return { id: data.user.id, label: data.user.email ?? "Minha conta" };
});

/** Contexto autenticado para Server Components/Actions. Redireciona ao login sem sessão. */
export const requireCtx = cache(async (): Promise<Ctx & { label: string }> => {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const db = await getDb();
  const accountId = await ensureAccount(db, user.id, user.label);
  return { db, userId: user.id, accountId, label: user.label };
});

/** Para rotas de API: retorna null em vez de redirecionar. */
export async function ctxOrNull(): Promise<Ctx | null> {
  const user = await getSessionUser();
  if (!user) return null;
  const db = await getDb();
  return { db, userId: user.id, accountId: await ensureAccount(db, user.id, user.label) };
}
