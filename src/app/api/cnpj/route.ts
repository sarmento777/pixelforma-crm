import { NextResponse, type NextRequest } from "next/server";
import { ctxOrNull } from "@/lib/server/session";
import { cnpjAutoUpdate, cnpjOverview, setCnpjDir, startCnpjSync } from "@/lib/server/cnpj";

export const dynamic = "force-dynamic";

/** Situação da base local do CNPJ. Também dispara a atualização automática quando sai um mês novo. */
export async function GET() {
  if (!(await ctxOrNull())) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const auto = await cnpjAutoUpdate().catch(() => "erro" as const);
  return NextResponse.json({ ...cnpjOverview(), auto });
}

/** Baixa a base pela primeira vez ou força a atualização. */
export async function POST(req: NextRequest) {
  if (!(await ctxOrNull())) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { force?: boolean; pasta?: string };
  try {
    if (typeof body.pasta === "string") setCnpjDir(body.pasta);
    else startCnpjSync(!!body.force);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
  return NextResponse.json(cnpjOverview());
}
