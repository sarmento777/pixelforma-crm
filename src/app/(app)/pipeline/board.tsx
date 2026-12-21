"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useOptimistic, useState, useTransition } from "react";
import { DndContext, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { moveStageAction } from "@/app/actions";
import { isOverdue } from "@/lib/time";
import { BandBadge, STAGE_LABELS } from "@/components/labels";
import { Badge, Input, Notice, Select, cn } from "@/components/ui";

interface CardLead {
  id: string; name: string; stage: string; score: number; band: string; city: string; followup: string | null; dnc: boolean;
}

function LeadCard({ lead, onMove }: { lead: CardLead; onMove: (id: string, stage: string) => void }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: lead.id, data: { stage: lead.stage } });
  const late = isOverdue(lead.followup);
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform) }}
      className={cn("rounded-md border border-border bg-panel p-2.5 shadow-sm", isDragging && "z-10 opacity-80 shadow-lg")}
    >
      <div className="flex items-start gap-2">
        <button type="button" aria-label={`Arrastar ${lead.name}`} className="mt-0.5 cursor-grab touch-none text-faint hover:text-fg" {...listeners} {...attributes} tabIndex={-1}>
          ⠿
        </button>
        <div className="min-w-0 flex-1">
          <Link href={`/leads/${lead.id}`} className="block truncate text-[13px] font-medium hover:text-accent">{lead.name}</Link>
          <p className="truncate text-[11.5px] text-muted">{lead.city || "—"}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            <BandBadge band={lead.band} score={lead.score} />
            {lead.dnc ? <Badge tone="danger">Não contatar</Badge> : null}
            {lead.followup ? <Badge tone={late ? "danger" : "neutral"}>{late ? "Atrasado " : ""}{new Date(lead.followup).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" })}</Badge> : null}
          </div>
          <label className="mt-2 block">
            <span className="sr-only">Mover {lead.name} para</span>
            <Select value={lead.stage} onChange={(e) => onMove(lead.id, e.target.value)} className="h-7 text-[12px]">
              {Object.entries(STAGE_LABELS).map(([k, v]) => <option key={k} value={k}>{k === lead.stage ? v : `Mover para ${v}`}</option>)}
            </Select>
          </label>
        </div>
      </div>
    </li>
  );
}

function Column({ stage, leads, onMove }: { stage: string; leads: CardLead[]; onMove: (id: string, stage: string) => void }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage });
  return (
    <section ref={setNodeRef} aria-label={`${STAGE_LABELS[stage]}: ${leads.length} leads`} className={cn("flex w-[260px] shrink-0 flex-col rounded-lg border border-border bg-sunken/60", isOver && "border-accent bg-accent-soft/40")}>
      <header className="flex items-center justify-between px-3 py-2">
        <h2 className="text-[12.5px] font-semibold">{STAGE_LABELS[stage]}</h2>
        <span className="tabular text-[12px] text-muted">{leads.length}</span>
      </header>
      <ul className="flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
        {leads.map((l) => <LeadCard key={l.id} lead={l} onMove={onMove} />)}
      </ul>
    </section>
  );
}

export function Board({ leads, q, showDnc }: { leads: CardLead[]; q: string; showDnc: boolean }) {
  const router = useRouter();
  const [, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [optimistic, setOptimistic] = useOptimistic(leads, (state, m: { id: string; stage: string }) => state.map((l) => (l.id === m.id ? { ...l, stage: m.stage } : l)));
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }));

  function move(id: string, stage: string) {
    setError(null);
    start(async () => {
      setOptimistic({ id, stage });
      const r = await moveStageAction(id, stage);
      if (!r.ok) setError(r.error);
      router.refresh();
    });
  }
  function onDragEnd(e: DragEndEvent) {
    if (!e.over) return;
    const to = String(e.over.id);
    if (e.active.data.current?.stage !== to) move(String(e.active.id), to);
  }

  return (
    <div className="space-y-3">
      <form method="get" className="flex flex-wrap items-center gap-2">
        <Input name="q" defaultValue={q} placeholder="Filtrar por nome" aria-label="Filtrar por nome" className="w-56" />
        <label className="flex items-center gap-1.5 text-[12.5px] text-muted">
          <input type="checkbox" name="dnc" value="1" defaultChecked={showDnc} /> Mostrar “Não contatar”
        </label>
        <button type="submit" className="h-8 rounded-md border border-border px-3 text-[12.5px] hover:bg-sunken">Aplicar</button>
      </form>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <DndContext sensors={sensors} onDragEnd={onDragEnd}>
        <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-4 md:mx-0 md:px-0">
          {Object.keys(STAGE_LABELS).map((s) => (
            <Column key={s} stage={s} leads={optimistic.filter((l) => l.stage === s)} onMove={move} />
          ))}
        </div>
      </DndContext>
    </div>
  );
}
