import { requireCtx } from "@/lib/server/session";
import { pipelineBoard } from "@/lib/server/leads";
import { PageHeader } from "@/components/ui";
import { Board } from "./board";

export default async function PipelinePage({ searchParams }: { searchParams: Promise<{ q?: string; dnc?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireCtx();
  const leads = await pipelineBoard(ctx, { q: sp.q, showDnc: sp.dnc === "1" });
  return (
    <>
      <PageHeader title="Pipeline" description="Arraste os cards, ou use “Mover para” (teclado e toque). Leads “Não contatar” ficam ocultos por padrão." />
      <Board
        q={sp.q ?? ""}
        showDnc={sp.dnc === "1"}
        leads={leads.map((l) => ({
          id: l.id, name: l.name, stage: l.stage, score: l.score, band: l.score_band, city: [l.neighborhood, l.city].filter(Boolean).join(" · "),
          followup: l.next_followup_at ? new Date(l.next_followup_at).toISOString() : null, dnc: l.do_not_contact,
        }))}
      />
    </>
  );
}
