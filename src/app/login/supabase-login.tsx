"use client";

import { createBrowserClient } from "@supabase/ssr";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Input, Label, Notice } from "@/components/ui";

export function SupabaseLogin({ url, anonKey }: { url: string; anonKey: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState<{ tone: "danger" | "ok"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const sb = createBrowserClient(url, anonKey);

  async function submit(kind: "entrar" | "criar") {
    setBusy(true);
    setMsg(null);
    const res =
      kind === "entrar"
        ? await sb.auth.signInWithPassword({ email, password })
        : await sb.auth.signUp({ email, password, options: { emailRedirectTo: `${window.location.origin}/auth/callback` } });
    setBusy(false);
    if (res.error) return setMsg({ tone: "danger", text: "Não foi possível autenticar. Confira e-mail e senha." });
    if (kind === "criar" && !res.data.session) return setMsg({ tone: "ok", text: "Conta criada. Confirme pelo link enviado ao seu e-mail." });
    router.replace("/");
    router.refresh();
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit("entrar");
      }}
    >
      <div>
        <Label htmlFor="email">E-mail</Label>
        <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div>
        <Label htmlFor="password">Senha</Label>
        <Input id="password" type="password" autoComplete="current-password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      {msg ? <Notice tone={msg.tone}>{msg.text}</Notice> : null}
      <Button type="submit" variant="primary" className="w-full" disabled={busy}>
        {busy ? "Entrando…" : "Entrar"}
      </Button>
      <Button type="button" variant="ghost" className="w-full" disabled={busy} onClick={() => submit("criar")}>
        Criar conta
      </Button>
    </form>
  );
}
