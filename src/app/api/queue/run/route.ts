import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/env";
import { runWorkerNow } from "@/lib/server/runtime";

export const maxDuration = 60;

/**
 * Consumidor da fila acionado pelo Vercel Cron (ver vercel.json).
 * A Vercel envia `Authorization: Bearer <CRON_SECRET>` automaticamente quando CRON_SECRET está definido.
 */
export async function GET(req: NextRequest) {
  const env = getEnv();
  if (!env.cronSecret || req.headers.get("authorization") !== `Bearer ${env.cronSecret}`) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }
  const r = await runWorkerNow({ deadlineMs: 45_000, maxUnits: 100 });
  return NextResponse.json(r);
}
