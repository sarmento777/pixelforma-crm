import { NextResponse, type NextRequest } from "next/server";
import { listMunicipios } from "@/lib/providers/ibge";
import { ctxOrNull } from "@/lib/server/session";

export async function GET(req: NextRequest) {
  if (!(await ctxOrNull())) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const uf = req.nextUrl.searchParams.get("uf") ?? "";
  try {
    return NextResponse.json(await listMunicipios(uf));
  } catch {
    return NextResponse.json({ error: "UF inválida" }, { status: 400 });
  }
}
