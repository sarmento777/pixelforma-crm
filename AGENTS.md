<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

# PixelForma® CRM — regras para agentes

CRM de prospecção da PixelForma para negócios locais (início: hamburguerias). Leia antes de qualquer tarefa: este arquivo, `README.md` (arquitetura e decisões) e `ESPECIFICACAO.md` (requisitos originais). Interface, mensagens, commits e PRs em **português brasileiro**.

## Comandos

```bash
npm ci                 # instalar
npm run dev            # modo local (sem DATABASE_URL): PGlite + seed fictício + IA simulada
npm run lint
npm run typecheck
npm test               # Vitest; tests/db usa Postgres real (PGlite) com RLS
npm run build
```

Antes de abrir um PR, os quatro precisam passar: `lint`, `typecheck`, `test`, `build`. O CI (`.github/workflows/ci.yml`) roda os mesmos passos.

## Onde fica cada coisa

| Caminho | Conteúdo |
|---|---|
| `supabase/migrations/` | Schema + RLS. Fonte única para produção, modo local e testes |
| `db/local/00_supabase_shim.sql` | Shim do Supabase só para PGlite. Nunca aplicar no Supabase |
| `prompts/abordagem.v1.md` | Prompt de sistema da IA |
| `src/lib/domain/` | Regras puras: score, telefone, CSV, exportação, SSRF, preços, proveniência |
| `src/lib/ai/` | Fatos com IDs, validação da saída, geradores (Anthropic e simulado) |
| `src/lib/providers/` | Google Places (real e simulado), Overture Maps (dados abertos), IBGE |
| `src/lib/cnpj/` | CNPJ aberto da Receita: leitura dos .zip, download WebDAV, índice local e atualização mensal |
| `src/lib/queue/` | Worker da fila no Postgres, provedores habilitados |
| `src/lib/server/` | Serviços (leads, importação, mensagens, contato, jobs, limites, sessão) |
| `src/app/` | Páginas (App Router), Server Actions (`actions.ts`), rotas de API |
| `src/components/` | UI no estilo shadcn (`ui.tsx`), shell, modal, mapa |
| `tests/` | Testes de domínio e, em `tests/db/`, integração com banco |

## Regras inegociáveis

### Dados e segurança
- **Toda tabela nova tem `account_id` e RLS** (`using/with check (public.is_member(account_id))`) e grants para `authenticated`. Nunca para `anon`.
- Acesso de usuário sempre via `asUser(ctx, …)` (transação com `role authenticated`) **e** filtro explícito `account_id = ctx.accountId`. `db.system` só para rotinas internas (fila, bootstrap), sempre filtrando `account_id`.
- Mudança de schema = **nova migration** em `supabase/migrations/` (nunca editar uma já publicada) + teste em `tests/db/`.
- Nunca commitar `.env*` (exceto `.env.example`), chaves, tokens ou dados reais de leads. Nada de dados pessoais ou payloads de provedores em logs.
- Entradas validadas no servidor (Zod). Erros para o usuário via `AppError` com mensagem em português.
- `SUPABASE_SERVICE_ROLE_KEY` não é usada. Não introduza.

### Regras de negócio que não podem regredir
- **Desconhecido ≠ ausência verificada** no score; permanentemente fechado = score 0 e oculto.
- **“Não contatar”** bloqueia abordagens e lotes e sobrevive a reimportação/atualização (`dnc_registry` + trigger).
- **Abrir um canal não registra envio nem muda etapa.** Só a confirmação manual salva a versão exata do texto.
- WhatsApp só abre com **autorização registrada**; celular válido é só “provável”.
- **Correções manuais** (`manual_overrides`) nunca são sobrescritas por provedor ou CSV.
- Uso de dados do Google Places respeita `field_sources` (usos e expiração por campo). Nada do Places vai para a IA, exportação ou score sem o uso autorizado.
- Orçamento dos jobs: reserva atômica antes de cada chamada paga; nunca acima do teto.
- IA: só fatos autorizados, cada fato com ID; saída validada no backend (canal, tamanho, IDs, sem links/reunião/promessas).

### Código e UI
- Next.js 16 App Router: Server Components por padrão; `"use client"` só onde precisa de interação. Middleware se chama `proxy.ts`.
- Use os componentes de `src/components/ui.tsx` e as cores do tema (`bg-panel`, `text-muted`, `text-accent`, `bg-hot-soft` etc.). Nada de cores fixas: tema claro e escuro precisam funcionar.
- Classificação sempre em texto além da cor. Estados de carregamento, vazio e erro em toda tela nova. Celular: dados essenciais e ações de contato primeiro.
- Acessibilidade: labels em todos os campos, ações por teclado (o Kanban tem “Mover para” além do arrastar).
- Respostas simuladas ou dados fictícios sempre sinalizados na interface.

## Fluxo de trabalho

1. Crie uma branch (`feat/…`, `fix/…`, `docs/…`). Nunca faça push direto na `main`.
2. Para bug: escreva primeiro o teste que falha. Para funcionalidade: teste do serviço em `tests/` (com banco em `tests/db/` quando tocar dados).
3. Rode `lint`, `typecheck`, `test`, `build`.
4. Abra um PR em português explicando o quê, por quê e como foi testado. Decisões que afetam funcionamento, custo ou deploy vão também para o `README.md`.
5. Não faça merge sem aprovação do dono do repositório.
