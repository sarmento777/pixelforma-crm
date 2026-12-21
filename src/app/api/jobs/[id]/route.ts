import { NextResponse, type NextRequest } from "next/server";
import { AppError } from "@/lib/server/context";
import { getJob } from "@/lib/server/jobs";
import { runWorkerNow } from "@/lib/server/runtime";
import { ctxOrNull } from "@/lib/server/session";

export const maxDuration = 60;

/** Estado do job para a tela. Com ?avancar=1 processa um lote curto apenas da conta do usuário. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await ctxOrNull();
  if (!ctx) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const { id } = await params;
  try {
    const before = await getJob(ctx, id);
    if (req.nextUrl.searchParams.get("avancar") === "1" && ["aguardando", "em_andamento"].includes(before.job.status as string)) {
      await runWorkerNow({ accountId: ctx.accountId, deadlineMs: 8_000, maxUnits: 6 });
    }
    return NextResponse.json(await getJob(ctx, id), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof AppError) return NextResponse.json({ error: e.message }, { status: e.code === "not_found" ? 404 : 400 });
    throw e;
  }
}
