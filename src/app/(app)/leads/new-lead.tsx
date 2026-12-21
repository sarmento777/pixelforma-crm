"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Plus } from "lucide-react";
import { createLeadAction } from "@/app/actions";
import { UFS } from "@/lib/domain/csv-import";
import { Button, Input, Label, Notice, Select } from "@/components/ui";
import { Modal } from "@/components/modal";
import { SITE_LABEL } from "@/components/labels";

export function NewLeadButton() {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  function submit(fd: FormData) {
    const data: Record<string, unknown> = {};
    for (const [k, v] of fd.entries()) if (String(v).trim() !== "") data[k] = String(v);
    start(async () => {
      const r = await createLeadAction(data);
      if (!r.ok) return setError(r.error);
      setOpen(false);
      router.push(`/leads/${r.data}`);
    });
  }

  return (
    <>
      <Button variant="primary" onClick={() => { setError(null); setOpen(true); }}><Plus /> Novo lead</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Cadastrar lead" wide>
        <form action={submit} className="grid grid-cols-2 gap-3">
          <div className="col-span-2"><Label htmlFor="n-name">Nome *</Label><Input id="n-name" name="name" required maxLength={200} /></div>
          <div className="col-span-2"><Label htmlFor="n-address">Endereço</Label><Input id="n-address" name="address" /></div>
          <div><Label htmlFor="n-nb">Bairro</Label><Input id="n-nb" name="neighborhood" /></div>
          <div><Label htmlFor="n-city">Cidade</Label><Input id="n-city" name="city" /></div>
          <div>
            <Label htmlFor="n-uf">UF</Label>
            <Select id="n-uf" name="uf" defaultValue=""><option value="">—</option>{UFS.map((u) => <option key={u}>{u}</option>)}</Select>
          </div>
          <div><Label htmlFor="n-ibge">Código IBGE</Label><Input id="n-ibge" name="city_ibge" inputMode="numeric" pattern="\d{7}" /></div>
          <div><Label htmlFor="n-phone">Telefone</Label><Input id="n-phone" name="phone" inputMode="tel" placeholder="(11) 98888-0000" /></div>
          <div><Label htmlFor="n-ig">Instagram</Label><Input id="n-ig" name="instagram_url" placeholder="instagram.com/perfil" /></div>
          <div><Label htmlFor="n-site">Site</Label><Input id="n-site" name="site_url" placeholder="https://" /></div>
          <div>
            <Label htmlFor="n-ss">Presença online</Label>
            <Select id="n-ss" name="site_status" defaultValue="">
              <option value="">Detectar pelo site</option>
              {Object.entries(SITE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </div>
          <div><Label htmlFor="n-rating">Nota (0–5)</Label><Input id="n-rating" name="rating" type="number" step="0.1" min={0} max={5} /></div>
          <div><Label htmlFor="n-count">Qtde. avaliações</Label><Input id="n-count" name="rating_count" type="number" min={0} /></div>
          {error ? <div className="col-span-2"><Notice tone="danger">{error}</Notice></div> : null}
          <div className="col-span-2 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" disabled={pending}>{pending ? "Salvando…" : "Salvar"}</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
