import Link from "next/link";
import { notFound } from "next/navigation";
import { AppError } from "@/lib/server/context";
import { getImport } from "@/lib/server/imports";
import { requireCtx } from "@/lib/server/session";
import { Badge, Card, CardHeader, PageHeader, Button } from "@/components/ui";
import { CommitButton, DuplicateActions } from "./review-client";

const STATUS: Record<string, { label: string; tone: "ok" | "danger" | "warm" | "neutral" | "info" }> = {
  valida: { label: "Válida", tone: "ok" },
  rejeitada: { label: "Rejeitada", tone: "danger" },
  possivel_duplicata: { label: "Possível duplicata", tone: "warm" },
  importada: { label: "Importada", tone: "info" },
  mesclada: { label: "Mesclada", tone: "info" },
  ignorada: { label: "Ignorada", tone: "neutral" },
};

export default async function ImportReview({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireCtx();
  let data;
  try {
    data = await getImport(ctx, id);
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  }
  const rows = data.rows as Record<string, unknown>[];
  const count = (s: string) => rows.filter((r) => r.status === s).length;
  const pendingDup = rows.filter((r) => r.status === "possivel_duplicata" && r.duplicate_reason !== "mesclar").length;
  const done = data.import.status !== "revisao";
  const dups = rows.filter((r) => r.status === "possivel_duplicata");
  const rejected = rows.filter((r) => r.status === "rejeitada");

  return (
    <>
      <PageHeader
        title={`Importação: ${data.import.filename}`}
        description={done
          ? `Importação concluída: ${count("importada")} importada(s), ${count("mesclada")} mesclada(s), ${count("rejeitada")} rejeitada(s), ${count("ignorada")} ignorada(s).`
          : "Revise as possíveis duplicatas. Unidades distintas de uma mesma rede são preservadas."}
        actions={done ? <Button asChild variant="primary"><Link href="/leads?sort=created_at&dir=desc">Ver leads</Link></Button> : <CommitButton importId={id} disabled={pendingDup > 0} pending={pendingDup} />}
      />
      <Card className="mb-4 flex flex-wrap gap-2 p-3">
        {Object.entries(STATUS).map(([k, v]) => <Badge key={k} tone={v.tone}>{v.label}: {count(k)}</Badge>)}
      </Card>

      {dups.length ? (
        <Card className="mb-4">
          <CardHeader title="Possíveis duplicatas" description="Mesclar atualiza o lead existente sem sobrescrever correções manuais." />
          <ul className="divide-y divide-border">
            {dups.map((r) => {
              const n = r.normalized as { name: string; address: string | null; city: string | null; phoneRaw: string | null };
              return (
                <li key={r.row_number as number} className="grid gap-2 px-4 py-3 md:grid-cols-[1fr_1fr_auto] md:items-center">
                  <div className="text-[12.5px]">
                    <p className="font-medium">Linha {r.row_number as number}: {n.name}</p>
                    <p className="text-muted">{[n.address, n.city, n.phoneRaw].filter(Boolean).join(" · ")}</p>
                  </div>
                  <div className="text-[12.5px]">
                    <p className="text-muted">{(r.duplicate_reason as string) === "mesclar" ? "Será mesclada com" : `${r.duplicate_reason} —`}</p>
                    {r.duplicate_of ? (
                      <Link href={`/leads/${r.duplicate_of}`} className="text-accent hover:underline">{r.dup_name as string} · {[r.dup_address, r.dup_city].filter(Boolean).join(" · ")}</Link>
                    ) : <p>Linha {r.duplicate_row as number} deste arquivo</p>}
                  </div>
                  {done ? null : <DuplicateActions importId={id} row={r.row_number as number} canMerge={!!r.duplicate_of} merging={r.duplicate_reason === "mesclar"} />}
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}

      <Card>
        <CardHeader title="Relatório de linhas rejeitadas e avisos" />
        <ul className="divide-y divide-border text-[12.5px]">
          {rejected.length === 0 && !rows.some((r) => (r.errors as string[]).length) ? <li className="px-4 py-4 text-muted">Nenhuma linha rejeitada.</li> : null}
          {rows.filter((r) => (r.errors as string[]).length).map((r) => (
            <li key={r.row_number as number} className="flex gap-3 px-4 py-2">
              <Badge tone={STATUS[r.status as string].tone}>Linha {r.row_number as number}</Badge>
              <span>{(r.errors as string[]).join(" · ")}</span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
