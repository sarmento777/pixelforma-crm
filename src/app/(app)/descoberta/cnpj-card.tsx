"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, Card, CardHeader, Input, Label, Notice } from "@/components/ui";

interface Overview {
  enabled: boolean;
  meta: { month: string; builtAt: string; records: number; ibgeMatched: number; windowDays: number; sizeBytes: number } | null;
  status: {
    phase: "parado" | "verificando" | "baixando" | "indexando" | "concluido" | "erro";
    month?: string; message?: string; bytesDone?: number; bytesTotal?: number; filesDone?: number; filesTotal?: number;
    error?: string; latestMonth?: string; latestBytes?: number; updatedAt: string;
  };
  diskBytes: number;
  dir: string;
  windowDays: number;
  autoUpdate: boolean;
  auto?: string;
}

const mb = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1).replace(".", ",")} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
const busyPhases = new Set(["verificando", "baixando", "indexando"]);

export function CnpjBaseCard() {
  const router = useRouter();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pasta, setPasta] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const wasBusy = useRef(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/cnpj", { cache: "no-store" });
      const d = (await r.json()) as Overview & { error?: string };
      if (!r.ok) throw new Error(d.error ?? "Erro");
      setData(d);
      setError(null);
      const busy = busyPhases.has(d.status.phase) && Date.now() - Date.parse(d.status.updatedAt) < 180_000;
      if (wasBusy.current && !busy) router.refresh();
      wasBusy.current = busy;
      setBusy(busy);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [router]);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      await load();
      if (alive) timer = setTimeout(tick, wasBusy.current ? 3000 : 30000);
    };
    tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [load]);

  async function saveDir() {
    if (pasta === null) return;
    setStarting(true);
    setSavedMsg(null);
    try {
      const r = await fetch("/api/cnpj", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pasta }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Erro");
      setError(null);
      setPasta(null);
      setSavedMsg("Pasta salva. Agora clique em Baixar base do CNPJ.");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStarting(false);
    }
  }

  async function start(force: boolean) {
    setStarting(true);
    try {
      const r = await fetch("/api/cnpj", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ force }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Erro");
      wasBusy.current = true;
      setTimeout(load, 1500);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStarting(false);
    }
  }

  if (!data && !error) {
    return (
      <Card>
        <CardHeader title="Base do CNPJ (Receita Federal)" />
        <p className="px-4 py-4 text-[12.5px] text-muted">Carregando…</p>
      </Card>
    );
  }
  if (data && !data.enabled) return null;

  const st = data?.status;
  const pct = st?.bytesTotal ? Math.min(100, Math.round((100 * (st.bytesDone ?? 0)) / st.bytesTotal)) : 0;
  const meta = data?.meta;
  const newer = meta && st?.latestMonth && st.latestMonth > meta.month;

  return (
    <Card>
      <CardHeader
        title="Base do CNPJ (Receita Federal)"
        description="Empresas abertas recentemente no Brasil inteiro, guardadas neste computador. Gratuito."
      />
      <div className="space-y-3 p-4 text-[12.5px]">
        {meta ? (
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="ok">Pronta</Badge>
            <span>
              Base de <strong>{meta.month}</strong> · <span className="tabular">{meta.records.toLocaleString("pt-BR")}</span> empresas abertas nos últimos {meta.windowDays} dias · {mb(data!.diskBytes)} no disco
            </span>
          </div>
        ) : !busy ? (
          <p>
            Ainda não baixada. O download tem cerca de {st?.latestBytes ? mb(st.latestBytes) : "7 GB"} (vários arquivos da Receita; com internet de 30 Mbps leva por volta de 30 minutos, mais alguns minutos para montar o índice). Deixe esse espaço livre no disco. Depois de montar o índice, o CRM apaga os arquivos baixados e fica só com o índice, de algumas centenas de MB.
          </p>
        ) : null}

        {busy && st ? (
          <div className="space-y-1.5">
            <p className="flex items-center gap-2">
              <Badge tone="info">{st.phase === "baixando" ? "Baixando" : st.phase === "indexando" ? "Montando índice" : "Verificando"}</Badge>
              <span>{st.message}</span>
            </p>
            {st.phase === "baixando" ? (
              <>
                <div className="h-2 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Download da base do CNPJ">
                  <div className="h-full bg-accent transition-all" style={{ width: `${pct}%` }} />
                </div>
                <p className="tabular text-muted">
                  {mb(st.bytesDone ?? 0)} de {mb(st.bytesTotal ?? 0)} · arquivo {Math.min((st.filesDone ?? 0) + 1, st.filesTotal ?? 0)} de {st.filesTotal}
                </p>
              </>
            ) : null}
            <p className="text-muted">Pode continuar usando o CRM. Se fechar o programa, o download continua de onde parou na próxima vez.</p>
          </div>
        ) : null}

        {st?.phase === "erro" && !busy ? (
          <Notice tone="danger" title="A atualização falhou">{st.error} {st.message}</Notice>
        ) : null}
        {newer && !busy ? <Notice tone="info">A Receita publicou a base de {st!.latestMonth}. {data!.autoUpdate ? "A atualização começa sozinha." : ""}</Notice> : null}

        {!busy ? (
          <div className="flex flex-wrap gap-2">
            {!meta ? (
              <Button variant="primary" disabled={starting} onClick={() => start(false)}>{starting ? "Iniciando…" : "Baixar base do CNPJ"}</Button>
            ) : (
              <Button disabled={starting} onClick={() => start(false)}>{starting ? "Verificando…" : "Verificar atualização agora"}</Button>
            )}
          </div>
        ) : null}
        {data && !busy ? (
          <div className="space-y-1.5">
            <Label htmlFor="cnpj-pasta">Pasta da base</Label>
            <div className="flex flex-wrap gap-2">
              <Input id="cnpj-pasta" className="min-w-0 flex-1" value={pasta ?? data.dir} onChange={(e) => setPasta(e.target.value)} placeholder="D:\PixelForma\cnpj" />
              <Button disabled={starting || pasta === null || pasta === data.dir} onClick={saveDir}>Salvar pasta</Button>
            </div>
            <p className="text-muted">Use um disco com uns 7 GB livres. O CRM testa se consegue gravar antes de salvar.</p>
            {savedMsg ? <p className="text-ok">{savedMsg}</p> : null}
          </div>
        ) : data ? <p className="break-all text-muted">Pasta: {data.dir}</p> : null}
        {data?.autoUpdate && meta ? (
          <p className="text-muted">Atualização automática ligada: quando sair um mês novo, o CRM baixa, troca o índice e apaga a base antiga.</p>
        ) : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </div>
    </Card>
  );
}
