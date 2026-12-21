import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { AppError } from "@/lib/server/context";
import { getJob } from "@/lib/server/jobs";
import { requireCtx } from "@/lib/server/session";
import { JobView } from "./job-view";

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireCtx();
  let data;
  try {
    data = await getJob(ctx, id);
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  }
  return (
    <div className="space-y-4">
      <Link href="/descoberta" className="inline-flex items-center gap-1 text-[12.5px] text-muted hover:text-fg"><ChevronLeft className="size-3.5" /> Descoberta</Link>
      <JobView id={id} initial={JSON.parse(JSON.stringify(data))} />
    </div>
  );
}
