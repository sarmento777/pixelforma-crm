"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";

/** Modal acessível baseado em <dialog> nativo (foco preso e Esc). */
export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-label={title}
      className={`m-auto w-[calc(100%-2rem)] ${wide ? "max-w-2xl" : "max-w-lg"} rounded-lg border border-border bg-panel p-0 text-fg shadow-xl backdrop:bg-black/40`}
    >
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <h2 className="text-[14px] font-semibold">{title}</h2>
        <button type="button" onClick={onClose} className="rounded p-1 text-muted hover:bg-sunken" aria-label="Fechar">
          <X className="size-4" />
        </button>
      </div>
      <div className="max-h-[75vh] overflow-y-auto p-4">{open ? children : null}</div>
    </dialog>
  );
}
