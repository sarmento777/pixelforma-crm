import Link from "next/link";
import { ArrowDown, ArrowUp, Download, Phone, Target } from "lucide-react";
import { requireCtx } from "@/lib/server/session";
import { listLeads, parseFilters, STAGES, type LeadFilters } from "@/lib/server/leads";
import { UFS } from "@/lib/domain/csv-import";
import { Button, Card, EmptyState, Input, Label, PageHeader, Select, Badge } from "@/components/ui";
import { BandBadge, SITE_LABEL, STAGE_LABELS, STATUS_LABEL, StatusBadge, WA_LABEL } from "@/components/labels";
import { NewLeadButton } from "./new-lead";
import { BulkDeleteButton } from "./bulk-delete";

const PAGE_SIZES = [10, 25, 50, 100, 250, 500];

type SP = Promise<Record<string, string | string[] | undefined>>;

function qs(f: LeadFilters, patch: Partial<Record<keyof LeadFilters, string | number | undefined>>) {
  const p = new URLSearchParams();
  const merged = { ...f, ...patch } as Record<string, unknown>;
  for (const [k, v] of Object.entries(merged)) {
    if (v === undefined || v === "" || v === null) continue;
    if ((k === "page" && v === 1) || (k === "pageSize" && v === 25) || (k === "sort" && v === "score") || (k === "dir" && v === "desc")) continue;
    p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

function SortHead({ f, col, children, className }: { f: LeadFilters; col: LeadFilters["sort"]; children: React.ReactNode; className?: string }) {
  const activeCol = f.sort === col;
  const nextDir = activeCol && f.dir === "desc" ? "asc" : "desc";
  return (
    <th scope="col" className={`px-3 py-2 text-left font-medium ${className ?? ""}`} aria-sort={activeCol ? (f.dir === "asc" ? "ascending" : "descending") : "none"}>
      <Link href={`/leads${qs(f, { sort: col, dir: nextDir, page: 1 })}`} className="inline-flex items-center gap-1 hover:text-fg">
        {children}
        {activeCol ? f.dir === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" /> : null}
      </Link>
    </th>
  );
}

export default async function LeadsPage({ searchParams }: { searchParams: SP }) {
  const ctx = await requireCtx();
  const f = parseFilters(await searchParams);
  const { total, rows } = await listLeads(ctx, f);
  const pages = Math.max(1, Math.ceil(total / f.pageSize));
  const exportQs = qs(f, { page: undefined });
  // Filtros atuais como objeto simples, para a exclusão em lote repetir exatamente a mesma busca no servidor.
  const search = Object.fromEntries(new URLSearchParams(qs(f, {}).slice(1)));


  return (
    <>
      <PageHeader
        title="Leads"
        description={`${total.toLocaleString("pt-BR")} resultado(s) com os filtros atuais${f.chances ? ", ordenados por mais chances de fechar" : ""}.`}
        actions={
          <>
            <BulkDeleteButton search={search} onPage={rows.length} total={total} />
            <Button asChild size="md"><a href={`/api/export${exportQs ? exportQs + "&" : "?"}format=csv`}><Download /> CSV</a></Button>
            <Button asChild size="md"><a href={`/api/export${exportQs ? exportQs + "&" : "?"}format=xlsx`}><Download /> XLSX</a></Button>
            <NewLeadButton />
          </>
        }
      />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        {f.chances ? (
          <>
            <Button asChild size="md" variant="primary"><Link href={`/leads${qs(f, { chances: undefined, page: 1 })}`}><Target /> Mais chances de fechar · ligado</Link></Button>
            <span className="text-[12.5px] text-muted">Só contatáveis em aberto (sem “Não contatar”, fechados ou perdidos), com telefone, Instagram ou e-mail. Maior score primeiro; empate: quem já avançou no funil.</span>
          </>
        ) : (
          <Button asChild size="md"><Link href={`/leads${qs(f, { chances: "1", page: 1 })}`}><Target /> Mais chances de fechar</Link></Button>
        )}
      </div>

      <Card className="mb-4 p-3">
        <form method="get" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <div className="col-span-2 sm:col-span-3 lg:col-span-2">
            <Label htmlFor="q">Busca</Label>
            <Input id="q" name="q" defaultValue={f.q} placeholder="Nome, bairro ou cidade" />
          </div>
          <div>
            <Label htmlFor="uf">UF</Label>
            <Select id="uf" name="uf" defaultValue={f.uf ?? ""}>
              <option value="">Todas</option>
              {UFS.map((u) => <option key={u}>{u}</option>)}
            </Select>
          </div>
          <div>
            <Label htmlFor="city">Cód. IBGE da cidade</Label>
            <Input id="city" name="city" defaultValue={f.city} inputMode="numeric" pattern="\d{7}" placeholder="3550308" />
          </div>
          <div>
            <Label htmlFor="band">Faixa</Label>
            <Select id="band" name="band" defaultValue={f.band ?? ""}>
              <option value="">Todas</option>
              <option value="quente">Quente</option>
              <option value="morno">Morno</option>
              <option value="frio">Frio</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="scoreMin">Score mínimo</Label>
            <Input id="scoreMin" name="scoreMin" type="number" min={0} max={100} defaultValue={f.scoreMin} />
          </div>
          <div>
            <Label htmlFor="stage">Etapa</Label>
            <Select id="stage" name="stage" defaultValue={f.stage ?? ""}>
              <option value="">Todas</option>
              {STAGES.map((s) => <option key={s} value={s}>{STAGE_LABELS[s]}</option>)}
            </Select>
          </div>
          <div>
            <Label htmlFor="ratingMin">Nota mín.</Label>
            <Input id="ratingMin" name="ratingMin" type="number" step="0.1" min={0} max={5} defaultValue={f.ratingMin} />
          </div>
          <div>
            <Label htmlFor="reviewsMin">Avaliações mín.</Label>
            <Input id="reviewsMin" name="reviewsMin" type="number" min={0} defaultValue={f.reviewsMin} />
          </div>
          <div>
            <Label htmlFor="site">Presença online</Label>
            <Select id="site" name="site" defaultValue={f.site ?? ""}>
              <option value="">Todas</option>
              {Object.entries(SITE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </div>
          <div>
            <Label htmlFor="whatsapp">WhatsApp</Label>
            <Select id="whatsapp" name="whatsapp" defaultValue={f.whatsapp ?? ""}>
              <option value="">Todos</option>
              {Object.entries(WA_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </div>
          <div>
            <Label htmlFor="status">Situação</Label>
            <Select id="status" name="status" defaultValue={f.status ?? ""}>
              <option value="">Ativos e desconhecidos</option>
              {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </div>
          <div>
            <Label htmlFor="dnc">Não contatar</Label>
            <Select id="dnc" name="dnc" defaultValue={f.dnc ?? ""}>
              <option value="">Todos</option>
              <option value="nao">Somente contatáveis</option>
              <option value="sim">Somente “Não contatar”</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="pageSize">Mostrar por página</Label>
            <Select id="pageSize" name="pageSize" defaultValue={String(f.pageSize)}>
              {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
            </Select>
          </div>
          {f.chances ? <input type="hidden" name="chances" value="1" /> : null}
          <input type="hidden" name="sort" value={f.sort} />
          <input type="hidden" name="dir" value={f.dir} />
          <div className="col-span-2 flex items-end gap-2 sm:col-span-3 lg:col-span-6">
            <Button type="submit" variant="primary">Aplicar filtros</Button>
            <Button asChild variant="ghost"><Link href="/leads">Limpar</Link></Button>
          </div>
        </form>
      </Card>

      <Card>
        {rows.length === 0 ? (
          <EmptyState title="Nenhum lead encontrado">Ajuste os filtros, importe um CSV ou rode uma descoberta.</EmptyState>
        ) : (
          <>
            {/* Tabela (tablet/desktop) */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-[13px]">
                <thead className="border-b border-border text-[12px] text-muted">
                  <tr>
                    <SortHead f={f} col="name">Nome</SortHead>
                    <SortHead f={f} col="score">Score</SortHead>
                    <th scope="col" className="px-3 py-2 text-left font-medium">Motivos</th>
                    <SortHead f={f} col="rating">Nota</SortHead>
                    <SortHead f={f} col="rating_count">Aval.</SortHead>
                    <th scope="col" className="px-3 py-2 text-left font-medium">Presença</th>
                    <th scope="col" className="px-3 py-2 text-left font-medium">WhatsApp</th>
                    <th scope="col" className="px-3 py-2 text-left font-medium">Etapa</th>
                    <SortHead f={f} col="next_followup_at">Follow-up</SortHead>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((l) => (
                    <tr key={l.id} className="hover:bg-sunken">
                      <td className="max-w-[260px] px-3 py-2">
                        <Link href={`/leads/${l.id}`} className="block truncate font-medium hover:text-accent">{l.name}</Link>
                        <span className="flex items-center gap-1.5 truncate text-[12px] text-muted">
                          {[l.neighborhood, l.city, l.uf].filter(Boolean).join(" · ") || "—"}
                          <StatusBadge status={l.business_status} />
                          {l.do_not_contact ? <Badge tone="danger">Não contatar</Badge> : null}
                        </span>
                      </td>
                      <td className="px-3 py-2"><BandBadge band={l.score_band} score={l.score} /></td>
                      <td className="max-w-[240px] px-3 py-2 text-[12px] text-muted">
                        {l.score_reasons.filter((r) => r.points > 0).map((r) => `${r.label} +${r.points}`).join(" · ") || "Sem pontos"}
                      </td>
                      <td className="tabular px-3 py-2">{l.rating !== null ? l.rating.toLocaleString("pt-BR") : <span className="text-faint">?</span>}</td>
                      <td className="tabular px-3 py-2">{l.rating_count ?? <span className="text-faint">?</span>}</td>
                      <td className="px-3 py-2 text-[12px]">{SITE_LABEL[l.site_status]}</td>
                      <td className="px-3 py-2 text-[12px]">{WA_LABEL[l.whatsapp_status]}</td>
                      <td className="px-3 py-2 text-[12px]">{STAGE_LABELS[l.stage]}</td>
                      <td className="tabular px-3 py-2 text-[12px] text-muted">{l.next_followup_at ? new Date(l.next_followup_at).toLocaleDateString("pt-BR") : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Lista (celular): dados essenciais e ação de contato */}
            <ul className="divide-y divide-border md:hidden">
              {rows.map((l) => (
                <li key={l.id} className="flex items-center gap-3 px-3 py-3">
                  <Link href={`/leads/${l.id}`} className="min-w-0 flex-1">
                    <p className="truncate font-medium">{l.name}</p>
                    <p className="truncate text-[12px] text-muted">{[l.neighborhood, l.city].filter(Boolean).join(" · ")} · {STAGE_LABELS[l.stage]}</p>
                    <div className="mt-1"><BandBadge band={l.score_band} score={l.score} /></div>
                  </Link>
                  {l.phone_e164 && !l.do_not_contact ? (
                    <Button asChild size="icon" aria-label={`Ligar para ${l.name}`}><a href={`tel:${l.phone_e164}`}><Phone /></a></Button>
                  ) : null}
                </li>
              ))}
            </ul>
            <div className="flex items-center justify-between border-t border-border px-3 py-2 text-[12.5px] text-muted">
              <span className="tabular">
                Página {f.page} de {pages} · mostrando {rows.length.toLocaleString("pt-BR")} de {total.toLocaleString("pt-BR")}
              </span>
              <div className="flex gap-2">
                {f.page > 1 ? <Button asChild size="sm"><Link href={`/leads${qs(f, { page: f.page - 1 })}`}>Anterior</Link></Button> : null}
                {f.page < pages ? <Button asChild size="sm"><Link href={`/leads${qs(f, { page: f.page + 1 })}`}>Próxima</Link></Button> : null}
              </div>
            </div>
          </>
        )}
      </Card>
    </>
  );
}
