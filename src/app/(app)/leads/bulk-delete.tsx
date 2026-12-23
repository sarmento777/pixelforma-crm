"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { Button, Input, Label, Notice } from "@/components/ui";
import { Modal } from "@/components/modal";
import { deleteLeadsAction } from "@/app/actions";

/** Exclui de uma vez os leads da página ou de todo o filtro, com confirmação digitada. */
export function BulkDeleteButton({ search, onPage, total }: { search: Record<string, string>; onPage: number; total: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<"pagina" | "filtro">(total > onPage ? "pagina" : "filtro");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const count = scope === "pagina" ? onPage : total;

  function submit() {
    setError(null);
    start(async () => {
      const r = await deleteLeadsAction(search, scope, count);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setDone(`${r.data.deleted.toLocaleString("pt-BR")} lead(s) excluído(s).`);
      setTyped("");
      setOpen(false);
      router.refresh();
    });
  }

  if (total === 0) return done ? <span className="text-[12.5px] text-muted" role="status">{done}</span> : null;

  return (
    <>
      <Button size="md" variant="danger" onClick={() => { setOpen(true); setDone(null); }}>
        <Trash2 /> Excluir…
      </Button>
      {done ? <span className="text-[12.5px] text-muted" role="status">{done}</span> : null}
      <Modal open={open} onClose={() => setOpen(false)} title="Excluir leads">
        <div className="space-y-3 text-[13px]">
          <fieldset className="space-y-2">
            <legend className="mb-1 font-medium">O que excluir</legend>
            {total > onPage ? (
              <label className="flex items-start gap-2">
                <input type="radio" name="escopo" checked={scope === "pagina"} onChange={() => setScope("pagina")} className="mt-1" />
                <span>Só os <strong>{onPage.toLocaleString("pt-BR")}</strong> que estão nesta página</span>
              </label>
            ) : null}
            <label className="flex items-start gap-2">
              <input type="radio" name="escopo" checked={scope === "filtro"} onChange={() => setScope("filtro")} className="mt-1" />
              <span>Todos os <strong>{total.toLocaleString("pt-BR")}</strong> do filtro atual (todas as páginas)</span>
            </label>
          </fieldset>
          <Notice tone="danger" title="Não dá para desfazer">
            Somem também o histórico de contatos e as mensagens desses leads. Quem está marcado como “Não contatar” continua bloqueado se aparecer de novo numa busca ou importação.
          </Notice>
          <div>
            <Label htmlFor="confirma">Digite <strong>EXCLUIR</strong> para confirmar</Label>
            <Input id="confirma" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </div>
          {error ? <Notice tone="danger">{error}</Notice> : null}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancelar</Button>
            <Button variant="danger" disabled={pending || typed.trim().toUpperCase() !== "EXCLUIR"} onClick={submit}>
              {pending ? "Excluindo…" : `Excluir ${count.toLocaleString("pt-BR")} lead(s)`}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
