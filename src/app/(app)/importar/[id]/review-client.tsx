"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { commitImportAction, resolveDuplicateAction } from "@/app/actions";
import { Button, Notice } from "@/components/ui";

export function DuplicateActions({ importId, row, canMerge, merging }: { importId: string; row: number; canMerge: boolean; merging: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const go = (a: "mesclar" | "nova_unidade" | "ignorar") =>
    start(async () => {
      const r = await resolveDuplicateAction(importId, row, a);
      if (!r.ok) setError(r.error);
      router.refresh();
    });
  if (merging) return <span className="text-[12px] text-info">Mesclar ✓</span>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {canMerge ? <Button size="sm" disabled={pending} onClick={() => go("mesclar")}>Mesclar</Button> : null}
      <Button size="sm" disabled={pending} onClick={() => go("nova_unidade")}>Nova unidade</Button>
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => go("ignorar")}>Ignorar</Button>
      {error ? <p className="w-full text-[11.5px] text-danger">{error}</p> : null}
    </div>
  );
}

export function CommitButton({ importId, disabled, pending: pendingDup }: { importId: string; disabled: boolean; pending: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ tone: "ok" | "danger"; text: string } | null>(null);
  return (
    <div className="flex flex-col items-end gap-2">
      <Button
        variant="primary"
        disabled={disabled || pending}
        onClick={() =>
          start(async () => {
            const r = await commitImportAction(importId);
            setMsg(r.ok ? { tone: "ok", text: `${r.data.created} criado(s), ${r.data.merged} mesclado(s), ${r.data.rejected} rejeitado(s), ${r.data.ignored} ignorado(s).` } : { tone: "danger", text: r.error });
            router.refresh();
          })
        }
      >
        {pending ? "Importando…" : disabled ? `Resolva ${pendingDup} duplicata(s)` : "Importar"}
      </Button>
      {msg ? <Notice tone={msg.tone}>{msg.text}</Notice> : null}
    </div>
  );
}
