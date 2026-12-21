"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createImportAction, previewImportAction } from "@/app/actions";
import { IMPORT_FIELDS, type ImportField, type Mapping } from "@/lib/domain/csv-import";
import { Button, Card, CardHeader, Label, Notice, Select } from "@/components/ui";

function toForm(file: File) {
  const data = new FormData();
  data.append("arquivo", file);
  return data;
}

export function ImportWizard() {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<{ headers: string[]; sample: Record<string, string>[]; total: number; errors: string[] } | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  async function onFile(f: File | undefined) {
    setError(null);
    setPreview(null);
    setFile(null);
    if (!f) return;
    // Validação de tamanho para feedback rápido; o servidor valida formato e conteúdo.
    if (f.size > 5 * 1024 * 1024) return setError("Arquivo maior que 5 MB.");
    setFile(f);
    start(async () => {
      const r = await previewImportAction(toForm(f));
      if (!r.ok) return setError(r.error);
      setPreview(r.data);
      setMapping(r.data.mapping);
    });
  }

  function submit() {
    if (!file) return;
    start(async () => {
      const r = await createImportAction(toForm(file), mapping);
      if (!r.ok) return setError(r.error);
      router.push(`/importar/${r.data}`);
    });
  }

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <Label htmlFor="arquivo">Arquivo CSV ou Excel (.xlsx), até 5 MB</Label>
        <p id="arquivo-ajuda" className="mb-2 text-[12.5px] text-muted">
          CSV pode usar vírgula ou ponto e vírgula. No Excel (.xlsx), lemos a primeira planilha e usamos o valor calculado das fórmulas. Em colunas de telefone e códigos, formate como Texto antes de digitar, senão o Excel pode apagar zeros à esquerda.
        </p>
        <input id="arquivo" type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-describedby="arquivo-ajuda" onChange={(e) => onFile(e.target.files?.[0])} className="block text-[13px] file:mr-3 file:rounded-md file:border file:border-border file:bg-panel file:px-3 file:py-1.5 file:text-[13px]" />
        {pending && !preview ? <p className="mt-2 text-[12.5px] text-muted">Lendo arquivo…</p> : null}
      </Card>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {preview ? (
        <>
          <Card>
            <CardHeader title="Mapeamento de colunas" description={`${preview.total} linha(s) detectada(s). Ajuste os campos de destino.`} />
            <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
              {(Object.keys(IMPORT_FIELDS) as ImportField[]).map((f) => (
                <div key={f}>
                  <Label htmlFor={`map-${f}`}>{IMPORT_FIELDS[f].label}{"required" in IMPORT_FIELDS[f] ? " *" : ""}</Label>
                  <Select id={`map-${f}`} value={mapping[f] ?? ""} onChange={(e) => setMapping({ ...mapping, [f]: e.target.value || undefined })}>
                    <option value="">— não importar —</option>
                    {preview.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                  </Select>
                </div>
              ))}
            </div>
            {preview.errors.length ? <div className="px-4 pb-4"><Notice tone="warn" title="Avisos de leitura">{preview.errors.join(" · ")}</Notice></div> : null}
          </Card>
          <Card>
            <CardHeader title="Prévia" description="Primeiras linhas, exatamente como lidas." />
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead className="border-b border-border text-muted"><tr>{preview.headers.map((h) => <th key={h} className="whitespace-nowrap px-3 py-2 text-left font-medium">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-border">
                  {preview.sample.map((r, i) => <tr key={i}>{preview.headers.map((h) => <td key={h} className="whitespace-nowrap px-3 py-1.5">{r[h]}</td>)}</tr>)}
                </tbody>
              </table>
            </div>
          </Card>
          <Button variant="primary" disabled={pending || !mapping.name} onClick={submit}>{pending ? "Processando…" : "Validar e revisar duplicatas"}</Button>
        </>
      ) : null}
    </div>
  );
}
