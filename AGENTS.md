<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

# PixelForma® CRM — rules for agents

Prospecting CRM by PixelForma for local businesses in Brazil (starting with burger restaurants). Before any task, read this file, `README.md` (architecture and decisions) and `ESPECIFICACAO.md` (original requirements, in Portuguese).

**Language:** the app's interface and every user-facing message (UI text, `AppError` messages, AI prompts and outputs) stay in **Brazilian Portuguese**. Everything on GitHub is in **English**: commit messages, branch names, PR titles and descriptions, `README.md`, this file and configuration comments (`.env.example`).

## Commands

```bash
npm ci                 # install
npm run dev            # local mode (no DATABASE_URL): PGlite + fictitious seed + simulated AI
npm run lint
npm run typecheck
npm test               # Vitest; tests/db uses real Postgres (PGlite) with RLS
npm run build
```

All four (`lint`, `typecheck`, `test`, `build`) must pass before opening a PR. CI (`.github/workflows/ci.yml`) runs the same steps.

## Where things live

| Path | Contents |
|---|---|
| `supabase/migrations/` | Schema + RLS. Single source for production, local mode and tests |
| `db/local/00_supabase_shim.sql` | Supabase shim for PGlite only. Never apply it to Supabase |
| `prompts/abordagem.v1.md` | AI system prompt |
| `src/lib/domain/` | Pure rules: score, phone, CSV, export, SSRF, pricing, provenance |
| `src/lib/ai/` | Facts with IDs, output validation, generators (Anthropic and simulated) |
| `src/lib/providers/` | Google Places (real and simulated), Overture Maps (open data), IBGE |
| `src/lib/cnpj/` | CNPJ open data from Receita Federal: zip reading, WebDAV download, local index and monthly refresh |
| `src/lib/queue/` | Postgres queue worker, enabled providers |
| `src/lib/server/` | Services (leads, imports, messages, contact, jobs, limits, session) |
| `src/app/` | Pages (App Router), Server Actions (`actions.ts`), API routes |
| `src/components/` | shadcn-style UI (`ui.tsx`), shell, modal, map |
| `tests/` | Domain tests and, in `tests/db/`, database integration tests |

## Non-negotiable rules

### Data and security
- **Every new table has `account_id` and RLS** (`using/with check (public.is_member(account_id))`) and grants for `authenticated`. Never for `anon`.
- User access always goes through `asUser(ctx, …)` (a transaction with `role authenticated`) **and** an explicit `account_id = ctx.accountId` filter. `db.system` is only for internal routines (queue, bootstrap), always filtering by `account_id`.
- Schema change = **new migration** in `supabase/migrations/` (never edit a published one) + a test in `tests/db/`.
- Never commit `.env*` (except `.env.example`), keys, tokens or real lead data. No personal data or provider payloads in logs.
- Inputs validated on the server (Zod). User-facing errors via `AppError` with a Portuguese message.
- `SUPABASE_SERVICE_ROLE_KEY` is not used. Do not introduce it.

### Business rules that must not regress
- **Unknown ≠ verified absence** in the score; permanently closed = score 0 and hidden.
- **“Não contatar” (do not contact)** blocks outreach and batches and survives re-imports/refreshes (`dnc_registry` + trigger).
- **Opening a channel does not log a send or change the stage.** Only the manual confirmation saves the exact text version.
- WhatsApp only opens with **recorded consent**; a valid mobile number is only “probable”.
- **Manual corrections** (`manual_overrides`) are never overwritten by a provider or CSV.
- Google Places data follows `field_sources` (uses and expiry per field). Nothing from Places goes to the AI, export or score without the authorized use.
- Job budgets: atomic reservation before every paid call; never above the cap.
- AI: only authorized facts, each with an ID; output validated on the backend (channel, length, IDs, no links/meetings/promises).

### Code and UI
- Next.js 16 App Router: Server Components by default; `"use client"` only where interaction is needed. Middleware is called `proxy.ts`.
- Use the components in `src/components/ui.tsx` and the theme colors (`bg-panel`, `text-muted`, `text-accent`, `bg-hot-soft`, etc.). No hard-coded colors: light and dark themes must both work.
- Classification always in text as well as color. Loading, empty and error states on every new screen. Mobile: essential data and contact actions first.
- Accessibility: labels on every field, keyboard actions (the Kanban has “Mover para” besides drag and drop).
- Simulated responses or fictitious data are always flagged in the UI.

## Workflow

1. Create a branch (`feat/…`, `fix/…`, `docs/…`). Never push directly to `main`.
2. For a bug, write the failing test first. For a feature, add a service test in `tests/` (with a database test in `tests/db/` when it touches data).
3. Run `lint`, `typecheck`, `test`, `build`.
4. Open a PR in English explaining what, why and how it was tested. Decisions that affect behavior, cost or deployment also go into `README.md`.
5. Do not merge without the repository owner's approval.
