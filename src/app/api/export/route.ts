import { NextResponse, type NextRequest } from "next/server";
import { toCsv, toXlsx } from "@/lib/domain/export";
import { AppError } from "@/lib/server/context";
import { listAllLeads, parseFilters } from "@/lib/server/leads";
import { consumeLimit } from "@/lib/server/limits";
import { ctxOrNull } from "@/lib/server/session";

/** Exporta TODOS os resultados do filtro atual, com apenas os campos permitidos. */
export async function GET(req: NextRequest) {
  const ctx = await ctxOrNull();
  if (!ctx) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const sp = Object.fromEntries(req.nextUrl.searchParams.entries());
  const format = sp.format === "xlsx" ? "xlsx" : "csv";
  delete sp.format;
  try {
    await consumeLimit(ctx, "exportacao");
  } catch (e) {
    return NextResponse.json({ error: (e as AppError).message }, { status: 429 });
  }
  const filters = { ...parseFilters(sp), page: 1 };
  const leads = await listAllLeads(ctx, filters);
  const stamp = new Date().toISOString().slice(0, 10);
  const headers = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
  if (format === "csv") {
    return new NextResponse(toCsv(leads as never), {
      headers: { ...headers, "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="leads-${stamp}.csv"` },
    });
  }
  const buf = await toXlsx(leads as never);
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      ...headers,
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="leads-${stamp}.xlsx"`,
    },
  });
}
