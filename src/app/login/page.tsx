import { redirect } from "next/navigation";
import { getEnv } from "@/lib/env";
import { DEMO_USERS, getSessionUser } from "@/lib/server/session";
import { loginLocal } from "@/app/actions";
import { Button, Card, Notice } from "@/components/ui";
import { SupabaseLogin } from "./supabase-login";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await getSessionUser()) redirect("/");
  const env = getEnv();
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <Card className="w-full max-w-sm p-6">
        <div className="mb-5">
          <p className="text-[15px] font-semibold tracking-tight">
            PixelForma<span className="text-accent">®</span> CRM
          </p>
          <p className="mt-1 text-[12.5px] text-muted">Prospecção de negócios locais</p>
        </div>
        {env.mode === "local" ? (
          <div className="space-y-3">
            <Notice tone="info" title="Modo local">
              {env.localSeed
                ? "Banco embutido (PGlite), dados fictícios e respostas simuladas. Nenhuma chamada paga."
                : "Banco embutido (PGlite) neste computador, sem dados fictícios. Seus leads ficam salvos em .data/."}
            </Notice>
            {DEMO_USERS.map((u) => (
              <form key={u.id} action={loginLocal.bind(null, u.id)}>
                <Button type="submit" className="w-full justify-start" variant={u.id.endsWith("a") ? "primary" : "secondary"}>
                  Entrar como {u.label}
                </Button>
              </form>
            ))}
            {env.localSeed ? <p className="text-[11.5px] text-faint">Use as duas contas para conferir o isolamento de dados.</p> : null}
          </div>
        ) : (
          <SupabaseLogin url={env.supabaseUrl} anonKey={env.supabaseAnonKey} />
        )}
      </Card>
    </main>
  );
}
