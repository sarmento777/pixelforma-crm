import { getEnv } from "@/lib/env";
import { requireCtx } from "@/lib/server/session";
import { logout } from "@/app/actions";
import { Shell } from "@/components/shell";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireCtx();
  const env = getEnv();
  return (
    <Shell label={ctx.label} localMode={env.mode === "local"} localSeed={env.localSeed} logout={logout}>
      {children}
    </Shell>
  );
}
