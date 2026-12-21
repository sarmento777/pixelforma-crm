"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createImportAction, previewCsvAction } from "@/app/actions";
import { IMPORT_FIELDS, type ImportField, type Mapping } from "@/lib/domain/csv-import";
import { Button, Card, CardHeader, Label, Notice, Select } from "@/components/ui";

export function ImportWizard() {
  const router = useRouter();
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [preview, setPreview] = useState<{ headers: string[]; sample: Record<string, string>[]; total: number; errors: string[] } | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  async function onFile(f: File | undefined) {
    setError(null);
    setPreview(null);
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) return setError("Arquivo maior que 5 MB.");
    const buf = await f.arrayBuffer();
    // UTF-8 por padrão; se houver caracteres inválidos, tenta Windows-1252 (comum em exportações do Excel).
    let text = new TextDecoder("utf-8").decode(buf);
    if (text.includes("\uFFFD")) text = new TextDecoder("windows-1252").decode(buf);
    setFile({ name: f.name, text });
    start(async () => {
      const r = await previewCsvAction(text);
      if (!r.ok) return setError(r.error);
      setPreview(r.data);
      setMapping(r.data.mapping);
    });
  }

  function submit() {
    if (!file) return;
    start(async () => {
      const r = await createImportAction(file.name, file.text, mapping);
      if (!r.ok) return setError(r.error);
      router.push(`/importar/${r.data}`);
    });
  }

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <Label htmlFor="csv">Arquivo CSV (separado por vírgula ou ponto e vírgula, até 5 MB)</Label>
        <input id="csv" type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} className="block text-[13px] file:mr-3 file:rounded-md file:border file:border-border file:bg-panel file:px-3 file:py-1.5 file:text-[13px]" />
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
