import { getEnv } from "@/lib/env";
import { requireCtx } from "@/lib/server/session";
import { logout } from "@/app/actions";
import { Shell } from "@/components/shell";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireCtx();
  return (
    <Shell label={ctx.label} localMode={getEnv().mode === "local"} logout={logout}>
      {children}
    </Shell>
  );
}
