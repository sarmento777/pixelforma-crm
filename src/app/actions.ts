"use server";

import { after } from "next/server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getEnv } from "@/lib/env";
import { AppError } from "@/lib/server/context";
import { DEMO_USERS, LOCAL_COOKIE, makeLocalToken, requireCtx, supabaseServer } from "@/lib/server/session";
import * as leads from "@/lib/server/leads";
import * as contact from "@/lib/server/contact";
import * as messages from "@/lib/server/messages";
import * as imports from "@/lib/server/imports";
import * as jobs from "@/lib/server/jobs";
import * as enrich from "@/lib/server/enrich";
import { saveSettings } from "@/lib/server/settings";
import { jobRuntime, providerConfig, runWorkerNow } from "@/lib/server/runtime";
import { makeProvider } from "@/lib/queue/providers";
import type { Channel, Tone } from "@/lib/ai/facts";

export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

async function run<T>(fn: () => Promise<T>, paths: string[] = []): Promise<ActionResult<T>> {
  try {
    const data = await fn();
    for (const p of paths) revalidatePath(p);
    return { ok: true, data };
  } catch (e) {
    if (e instanceof AppError) return { ok: false, error: e.message };
    if ((e as { digest?: string }).digest?.startsWith("NEXT_REDIRECT")) throw e;
    console.error("[acao] erro inesperado:", (e as Error).message?.slice(0, 200));
    return { ok: false, error: "Erro inesperado. Tente novamente." };
  }
}

// ---------------- Sessão ----------------

export async function loginLocal(userId: string) {
  const env = getEnv();
  if (env.mode !== "local" || !DEMO_USERS.some((u) => u.id === userId)) throw new Error("Indisponível");
  const store = await cookies();
  store.set(LOCAL_COOKIE, makeLocalToken(userId, env.localSessionSecret), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 7 });
  redirect("/");
}

export async function logout() {
  const env = getEnv();
  if (env.mode === "local") (await cookies()).delete(LOCAL_COOKIE);
  else await (await supabaseServer()).auth.signOut();
  redirect("/login");
}

// ---------------- Leads ----------------

export async function createLeadAction(input: unknown) {
  const ctx = await requireCtx();
  return run(() => leads.createLead(ctx, input), ["/leads", "/"]);
}

export async function updateLeadAction(id: string, input: unknown) {
  const ctx = await requireCtx();
  return run(() => leads.updateLead(ctx, id, input), [`/leads/${id}`, "/leads"]);
}

export async function moveStageAction(id: string, stage: string) {
  const ctx = await requireCtx();
  return run(() => leads.moveStage(ctx, id, stage), ["/pipeline", `/leads/${id}`]);
}

export async function addNoteAction(id: string, note: string) {
  const ctx = await requireCtx();
  return run(() => leads.addNote(ctx, id, note), [`/leads/${id}`]);
}

export async function setFollowupAction(id: string, when: string | null, note?: string) {
  const ctx = await requireCtx();
  return run(() => leads.setFollowup(ctx, id, when, note), [`/leads/${id}`, "/"]);
}

export async function setDncAction(id: string, value: boolean, reason?: string) {
  const ctx = await requireCtx();
  return run(() => leads.setDoNotContact(ctx, id, value, reason), [`/leads/${id}`, "/leads", "/pipeline"]);
}

export async function deleteLeadAction(id: string) {
  const ctx = await requireCtx();
  const r = await run(() => leads.deleteLead(ctx, id), ["/leads", "/", "/pipeline"]);
  if (r.ok) redirect("/leads");
  return r;
}

export async function deleteLeadsAction(search: Record<string, string>, scope: "pagina" | "filtro", expected: number) {
  const ctx = await requireCtx();
  if (scope !== "pagina" && scope !== "filtro") return { ok: false as const, error: "Escolha o que excluir." };
  return run(() => leads.deleteLeadsByFilter(ctx, leads.parseFilters(search), scope, Number(expected)), ["/leads", "/", "/pipeline"]);
}

export async function setConsentAction(id: string, consent: "autorizado" | "recusado" | "nao_registrada", note: string | null, confirmChannel: boolean) {
  const ctx = await requireCtx();
  return run(() => leads.setWhatsappConsent(ctx, id, consent, note, confirmChannel), [`/leads/${id}`]);
}

// ---------------- Mensagens e contato ----------------

export async function generateAction(id: string, channel: Channel, tone: Tone, force: boolean) {
  const ctx = await requireCtx();
  return run(async () => {
    const r = await messages.generateMessage(ctx, id, channel, tone, force);
    return { reused: r.reused, versionId: r.version.id as string };
  }, [`/leads/${id}`]);
}

export async function saveEditAction(leadId: string, versionId: string, body: string) {
  const ctx = await requireCtx();
  return run(async () => (await messages.saveEditedVersion(ctx, versionId, body)).id as string, [`/leads/${leadId}`]);
}

export async function openChannelAction(id: string, channel: "whatsapp" | "instagram" | "ligacao", versionId: string | null) {
  const ctx = await requireCtx();
  return run(() => contact.openChannel(ctx, id, channel, versionId), [`/leads/${id}`]);
}

export async function confirmSentAction(id: string, versionId: string, channel: "whatsapp" | "instagram") {
  const ctx = await requireCtx();
  return run(() => contact.confirmSent(ctx, id, versionId, channel), [`/leads/${id}`]);
}

export async function recordOutcomeAction(id: string, outcome: string, note: string, channel?: string) {
  const ctx = await requireCtx();
  return run(() => contact.recordOutcome(ctx, id, outcome, note, channel), [`/leads/${id}`]);
}

// ---------------- Enriquecimento ----------------

export async function findInstagramAction(id: string) {
  const ctx = await requireCtx();
  return run(() => enrich.findInstagramOnSite(ctx, id), [`/leads/${id}`]);
}

export async function loadReviewsAction(id: string, providerId: string) {
  const ctx = await requireCtx();
  const env = getEnv();
  return run(() => enrich.loadReviews(ctx, id, makeProvider(providerId, providerConfig()), env.placesUses, env.placesRetention.contentDays), [`/leads/${id}`]);
}

export async function addEvidenceAction(id: string, body: string, rating: number | null) {
  const ctx = await requireCtx();
  return run(() => enrich.addManualEvidence(ctx, id, body, rating), [`/leads/${id}`]);
}

export async function removeEvidenceAction(leadId: string, evidenceId: string) {
  const ctx = await requireCtx();
  return run(() => enrich.removeEvidence(ctx, evidenceId), [`/leads/${leadId}`]);
}

// ---------------- Importação ----------------

/** Lê o arquivo enviado em FormData (campo "arquivo"), com o limite de tamanho do servidor. */
async function readUpload(formData: FormData): Promise<{ name: string; bytes: Uint8Array }> {
  const file = formData.get("arquivo");
  if (!(file instanceof File)) throw new AppError("Selecione um arquivo .csv ou .xlsx.", "invalid");
  if (file.size > imports.MAX_CSV_BYTES) throw new AppError("Arquivo maior que 5 MB.", "invalid");
  return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
}

export async function previewImportAction(formData: FormData) {
  await requireCtx();
  return run(async () => {
    const { name, bytes } = await readUpload(formData);
    return imports.previewImportFile(name, bytes);
  });
}

export async function createImportAction(formData: FormData, mapping: unknown) {
  const ctx = await requireCtx();
  return run(async () => {
    const { name, bytes } = await readUpload(formData);
    return imports.createImportFile(ctx, name, bytes, mapping);
  });
}

export async function resolveDuplicateAction(importId: string, row: number, action: "mesclar" | "nova_unidade" | "ignorar") {
  const ctx = await requireCtx();
  return run(() => imports.resolveDuplicate(ctx, importId, row, action), [`/importar/${importId}`]);
}

export async function commitImportAction(importId: string) {
  const ctx = await requireCtx();
  return run(() => imports.commitImport(ctx, importId), [`/importar/${importId}`, "/leads", "/"]);
}

// ---------------- Jobs ----------------

function kick(accountId: string) {
  after(async () => {
    try {
      await runWorkerNow({ accountId, deadlineMs: 25_000 });
    } catch (e) {
      console.error("[fila] disparo imediato falhou:", (e as Error).message?.slice(0, 200));
    }
  });
}

export async function estimateDiscoveryAction(params: unknown) {
  const ctx = await requireCtx();
  return run(() => jobs.estimateDiscoveryJob(ctx, params, jobRuntime()));
}

export async function createDiscoveryAction(params: unknown, capUsd: number, confirmed: boolean) {
  const ctx = await requireCtx();
  const r = await run(() => jobs.createDiscoveryJob(ctx, params, { capUsd, confirmed }, jobRuntime()), ["/descoberta"]);
  if (r.ok) kick(ctx.accountId);
  return r;
}

export async function estimateMessagesAction() {
  const ctx = await requireCtx();
  return run(() => jobs.estimateMessageJob(ctx, jobRuntime()));
}

export async function createMessagesAction(params: unknown, capUsd: number) {
  const ctx = await requireCtx();
  const r = await run(() => jobs.createMessageJob(ctx, params, capUsd, jobRuntime()), ["/descoberta"]);
  if (r.ok) kick(ctx.accountId);
  return r;
}

export async function controlJobAction(id: string, action: "pausar" | "retomar" | "cancelar" | "ampliar", capUsd?: number, confirmed?: boolean) {
  const ctx = await requireCtx();
  const r = await run(() => jobs.controlJob(ctx, id, action, { capUsd, confirmed }), [`/jobs/${id}`, "/descoberta"]);
  if (r.ok && (action === "retomar" || action === "ampliar")) kick(ctx.accountId);
  return r;
}

// ---------------- Configurações ----------------

export async function saveSettingsAction(input: unknown) {
  const ctx = await requireCtx();
  return run(async () => {
    await saveSettings(ctx, input);
  }, ["/configuracoes", "/leads", "/"]);
}
