# PixelForma® CRM

Prospecting CRM built by PixelForma for local businesses in Brazil (starting with burger restaurants). It discovers or imports leads, computes an explainable opportunity score, drafts tailored outreach messages with AI, opens the contact channel and tracks every lead until the deal closes.

Journey: **region or spreadsheet → review leads → understand the score → generate/edit outreach → open the channel → log the outcome → schedule a follow-up.**

> The app's interface is in Brazilian Portuguese because it targets Brazilian businesses. Screen and button names below are quoted as they appear in the app (e.g. *Descoberta* = Discovery, *Leads*, *Importar leads* = Import leads).

---

## Quick start (local mode, no credentials needed)

```bash
npm install
npm run dev            # http://localhost:3000
```

Without `DATABASE_URL` the app starts in **local mode**:

- Embedded Postgres (**PGlite**, real Postgres compiled to WASM) in `.data/pglite`, with the same migrations and RLS policies as production.
- Two fictitious demo accounts (A and B) to verify tenant isolation.
- Fictitious seed data (made-up names, phones and ratings, tagged `[SIMULADO]`).
- A **simulated** discovery provider and a **simulated** message generator, both flagged in the UI as “Simulado / Resposta simulada”. Displayed costs are simulated.

To reset: delete `.data/`.

## Using it on your own computer with real leads

Local mode also works for real use, with all data kept only on your machine.

1. Install [Node.js 22 LTS](https://nodejs.org).
2. Start it with the launcher:
   - **Windows:** double-click `scripts\iniciar-crm.bat`.
   - **macOS/Linux:** `./scripts/iniciar-crm.sh`.

   On first run it creates `.env.local` with `LOCAL_SEED=false` (no fictitious leads), `LOCAL_DATA_DIR=.data/real` and a freshly generated `LOCAL_SESSION_SECRET`. It then installs dependencies, starts the app and opens http://localhost:3000. An existing `.env.local` is never overwritten. Keep the window open while you use the app; close it to stop.
3. Sign in with **Conta Demo A** (Demo account A). It starts empty.
4. Bring in leads:
   - **Import a list:** fill in `exemplos/modelo-leads.csv` in Excel and upload **the .xlsx file itself** under *Importar leads* (up to 5 MB). No need to save as CSV. The first sheet is read; formulas come in as their computed values. CSV also works (comma or semicolon, from Excel or Google Sheets). Columns are recognized automatically.
     - **Before typing phones and codes** (e.g. IBGE city code, external ID), select those columns and format them as **Text**. If Excel stores them as numbers, leading zeros are lost (`00123` becomes `123`). Decimal commas (e.g. rating `4,6`) are read correctly.
   - **Manual entry:** *Leads → Novo lead*.
   - **Free automatic discovery (Overture Maps):** in *Descoberta*, pick “Overture Maps”, the state and the city (or the whole state) and click *Iniciar descoberta*. No key and no cost (see “Discovery with Overture Maps”).
   - **Newly opened companies across Brazil (federal CNPJ registry):** in *Descoberta*, “Base do CNPJ” panel, click *Baixar base do CNPJ* once. Then choose the provider “Receita Federal — novas empresas”, the activity (CNAE code), the period and the region (see “New companies from the CNPJ registry”).
   - **Google Places:** requires an API key and permissions (see “Setting up Google Places”).
5. **Real AI (optional):** in `.env.local`, replace `# ANTHROPIC_API_KEY=sk-ant-...` with `ANTHROPIC_API_KEY=your-key` and restart. Without a key, generation stays simulated and is flagged in the UI.
   - If you see `SELF_SIGNED_CERT_IN_CHAIN`, an antivirus (e.g. Kaspersky) is inspecting HTTPS traffic. The launcher already starts Node with `--use-system-ca` (Node 22.15+), so Node trusts the same certificates as Windows and the browser. If it persists, update Node or add `api.anthropic.com` to the antivirus' encrypted-connection scanning exclusions. Never use `NODE_TLS_REJECT_UNAUTHORIZED=0`.
6. **Backup:** copy the `.data/real` folder from time to time. Deleting it deletes your leads.

`.env.local` and `.data/` are git-ignored; a CI test fails if any tracked file contains a filled-in session secret or an `sk-ant-` key.

## Checks

```bash
npm run lint
npm run typecheck
npm test               # Vitest: domain logic + real Postgres (PGlite) with RLS
npm run build
# Optional end-to-end run in a real browser:
npm start -- -p 3100 & node scripts/e2e-local.mjs   # requires Chrome (CHROME_PATH)
```

---

## Architecture

| Layer | Choice |
|---|---|
| Web | Next.js 16 (App Router, Server Actions), TypeScript, Tailwind 4, shadcn/ui-style components in `src/components` |
| Data | Supabase Postgres via `DATABASE_URL` (pooler, transaction mode). Local/tests: PGlite |
| Auth | Supabase Auth (email/password). Local: demo accounts with an HMAC-signed cookie |
| Isolation | **Every** user query runs in a transaction with `set local role authenticated` + `request.jwt.claims`, so Postgres RLS applies. On top of that, every query filters by `account_id` |
| Queue | Postgres (`job_units` + `FOR UPDATE SKIP LOCKED`) |
| AI | Anthropic Messages API with structured output (tool use) and server-side validation |
| Discovery | Google Places API (New) Text Search with field masks; Overture Maps open data; CNPJ open data (local mode); simulated provider in local mode |
| Regions | IBGE localities API (with a small built-in list for offline use) |

Main folders:

```
supabase/migrations/      schema + RLS (single source for production, local mode and tests)
db/local/                 minimal Supabase shim (roles + auth.uid()) for PGlite only
prompts/abordagem.v1.md   AI system prompt (editable)
src/lib/domain/           pure rules: score, phone, CSV, export, SSRF, pricing, provenance
src/lib/ai/               facts with IDs, validation, generation (Anthropic and simulated)
src/lib/providers/        Places (real and simulated), Overture Maps, IBGE
src/lib/cnpj/             CNPJ open data: zip reading, WebDAV download, local index, monthly refresh
src/lib/queue/            queue worker, enabled providers
src/lib/server/           services (leads, imports, messages, contact, jobs, limits)
src/app/                  pages, Server Actions and API routes
tests/                    tests (tests/db uses real Postgres with RLS)
```

### Tables

`accounts`, `account_members`, `account_settings` (score weights/bands, preferences, budget), `leads` (with `field_sources` = per-field provenance, and `manual_overrides`), `dnc_registry` (persistent do-not-contact), `lead_evidence`, `message_versions`, `interactions` (history), `jobs`, `job_units`, `provider_calls`, `imports`, `import_rows`, `usage_counters`. All have RLS (`is_member(account_id)`); `anon` has no privileges at all. No files are persisted (uploads are processed in memory and exports are generated on demand), so **there are no Storage buckets or Storage policies**.

---

## Decisions that affect behavior, cost or deployment

1. **Queue inside Postgres, no extra service.** Work units with a lease (`locked_until`), `SKIP LOCKED`, attempts, exponential backoff with *full jitter* and `Retry-After` support. Checkpoints per Text Search page are written in the same transaction as the leads; upserts by `(account, provider, external ID)` mean resuming never duplicates.
2. **The queue consumer is triggered three ways:** (a) `after()` right after a job is created/resumed (processes for ~25 s); (b) the job screen calls `/api/jobs/:id?avancar=1` every 3 s while open (only the user's own account units); (c) **Vercel Cron** on `/api/queue/run` (protected by `CRON_SECRET`). State lives in the database, so progress does not depend on an open tab.
3. **Cron and Vercel plan.** On **Hobby**, cron runs at most once a day (more frequent expressions fail at deploy time), so `vercel.json` ships with `17 6 * * *`. On **Pro**, switch to `*/2 * * * *` so long jobs (state/nationwide) progress without an open tab. Hobby alternatives: Vercel Schedules (check the frequency your plan allows) or an external scheduler calling `/api/queue/run` with `Authorization: Bearer $CRON_SECRET`.
4. **Atomic budget.** Before each paid request: `update jobs set reserved_usd = reserved_usd + cost where reserved_usd + cost <= budget_cap_usd`, and a database `CHECK` prevents reserving above the cap even with direct writes. When a reservation fails, the job **pauses** and asks for confirmation to raise the cap. Reservations are not refunded (conservative).
5. **Calls with an uncertain outcome.** Every external call is recorded as `pendente` **before** it is sent. A network failure or killed process makes it `incerto`, and it is **counted as spent** (it may have been billed). Estimates include headroom for retries.
6. **Text Search Enterprise instead of Pro + Place Details per lead.** Phone, website, rating and review count require the Enterprise SKU. One Text Search Enterprise page (up to 20 places) costs US$ 0.035 → ~US$ 0.00175 per lead; Place Details per lead would cost ≥ US$ 0.018. Reviews (Atmosphere) are loaded **on demand** on the lead page. Prices live in `src/lib/domain/pricing.ts`, from the price table checked on **2026-12-21** (the Place Details Enterprise + Atmosphere SKU is marked *unverified*).
7. **The free tier is an explicit assumption** and is not subtracted from estimates.
8. **The 60-result cap** per query is treated as a sign of partial coverage: the unit is marked “limite” and split into IBGE subdistricts/districts when available (otherwise marked partial).
9. **AI on the server, with identified facts.** Each fact gets an ID (`fato:nota`, `ev:2`); the output must cite existing IDs. Server-side validation: shape (Zod), per-channel limits (WhatsApp ≤ 400 chars; Instagram ≤ 300; phone script 50–110 words), no links, no meeting requests, no promises, greeting with the business name, closing question, “recurring” only with ≥ 2 pieces of evidence. One retry with the rejection reason, then state `erro`. Without enough facts the model is **not called** and the app returns “Dados insuficientes” (insufficient data) naming what is missing.
10. **Generation reuse** by hash of (facts, channel, tone, prompt version, model). “Regenerar” creates a new version; a manual edit creates an `editado` version with `parent_id`.
11. **WhatsApp requires recorded consent.** A valid mobile number only marks WhatsApp as *probable*; channel confirmation and contact consent are separate fields. `wa.me` only opens with recorded consent.
12. **Persistent “do not contact”.** When set, the lead's keys (E.164 phone, provider + external ID, name + city + address) go to `dnc_registry`; a trigger re-applies the flag on inserts/updates — including re-imports and provider refreshes — and prevents clearing it without clearing the registry.
13. **Manual corrections win.** Edited fields go into `manual_overrides`; provider upserts and CSV merges never overwrite them.
14. **Per-field retention.** The `place_id` is kept; location expires after `PLACES_RETENTION_LOCATION_DAYS`; other content is only stored if `retencao` is authorized and `PLACES_RETENTION_CONTENT_DAYS > 0`. The worker deletes expired fields on every run (manual corrections stay). There is no generic TTL for the whole response.
15. **Export:** every result of the current filter (up to 20,000); fields without `exportacao` permission come out as `[não exportável]`, and values starting with `= + - @` (and variants) get an apostrophe (CSV injection). In XLSX, values are written as literal text.
16. **Overture Maps as a free discovery source.** Open data (CDLA-Permissive-2.0 / Apache-2.0) that may be stored, scored, sent to the AI and exported, with no expiry (`field_sources.source = "overture"`). It has no rating, review count or opening hours: those fields stay unrecorded (unknown, not “absent”), so these leads tend to score lower. Details in “Discovery with Overture Maps”.
17. **CNPJ data in local mode only, with its own index instead of the database.** The federal registry is tens of GB uncompressed; the CRM streams the .zip files (no extraction to disk), keeps only recent active companies in a compressed NDJSON file and deletes the .zip files. A search is one scan of the index (seconds), with a cached preview. On Supabase/Vercel the provider is off (`CNPJ_ENABLED`).

---

## Lead list: best chances, page size and bulk delete

- **Mais chances de fechar** (“most likely to close”, button above the filters, `chances=1`): shows only open, contactable leads (not “do not contact”, not in the *Fechado*/*Perdido* won/lost stages, score > 0, with a phone, Instagram or email). Sorted by score; ties go to leads further along the pipeline (proposal, meeting, replied, contacted), then those with a phone and more reviews. CSV/XLSX export follows the same filter and order.
- **Mostrar por página** (page size): 10, 25, 50, 100, 250 or 500.
- **Excluir…** (delete): removes the leads on the visible page or every lead in the current filter (up to 20,000), confirmed by typing EXCLUIR. The server re-runs the query and only deletes if the count still matches what was on screen. History and messages go with them; the do-not-contact registry keeps blocking anyone who comes back.

## Discovery with Overture Maps (free)

[Overture Maps](https://overturemaps.org) publishes a monthly open dataset with more than 60 million places (name, category, address, phone, website and social links). The CRM reads it straight from the public files, with no key and no cost:

1. The STAC catalog (`stac.overturemaps.org`) gives the latest release and the bounding box of each GeoParquet file.
2. The official municipality boundary (IBGE mesh API) gives the search area.
3. Only the footers of the files that intersect that area are read (HTTP `Range` requests); each row group's `bbox` statistics tell which groups to download. The CRM refuses non-partial responses (anything other than 206), so it never downloads a whole file by mistake.
4. Each place must be inside the municipality polygon, have confidence ≥ `OVERTURE_MIN_CONFIDENCE` (default 0.5), not be permanently closed, and match the search term (category such as `burger`, or by name only when the category is food-related, so “Novo Hamburgo Imóveis” — a real-estate agency in the city of Novo Hamburgo — is not picked up).
5. The plan (row groups to read) lives in the unit checkpoint; each group is written in the same transaction as the checkpoint. The unit yields back to the queue every ~15 s, so pause, cancel and resume work and nothing is duplicated (upsert by `overture` + GERS ID).

Scopes: **city** and **state** (state asks for confirmation; it may download a few hundred MB). **Nationwide** is disabled. Variables: `OVERTURE_ENABLED`, `OVERTURE_MIN_CONFIDENCE`, `OVERTURE_RELEASE` (pin a release).

**Attribution and license.** Data © Overture Maps Foundation, under CDLA-Permissive-2.0 and Apache-2.0. When you pass on an export containing these leads, include that attribution. Brazil's data protection law (LGPD) still applies: a sole proprietor's (MEI) phone is often personal, so use “do not contact” and an appropriate legal basis.

**Quick read-only test:** `npm run overture:testar -- 4310207 hamburgueria` prints the release, how many MB were downloaded and the first results for the given IBGE city code.

## New companies from the CNPJ registry (free, local mode only)

Brazil's federal revenue service (Receita Federal) publishes the CNPJ company registry as open data every month (every company in the country). The CRM uses it to find **recently opened companies**, which usually don't have a website yet.

**Automatic refresh and cleanup.** The first time, the user clicks *Baixar base do CNPJ* (about 7 GB in December 2026: `Estabelecimentos*.zip`, `Empresas*.zip` and `Municipios.zip`). The CRM then:
1. finds the latest month on Receita Federal's public WebDAV share (`arquivos.receitafederal.gov.br`; URL and token configurable through `CNPJ_WEBDAV_URL` and `CNPJ_SHARE_TOKEN`, because the agency already changed them in 2026);
2. downloads the files with resume support (`Range`): if the app closes, it picks up where it stopped;
3. builds a **local index** (`indice-YYYY-MM.ndjson.gz`) with only **active** establishments opened in the last `CNPJ_JANELA_DIAS` days (default 180): name (trade name, or legal name **without the owner's CPF** for sole proprietors), primary and secondary CNAE codes, address, municipality (matched to the IBGE code by name), phones and email;
4. **deletes the downloaded .zip files** and any index or download from previous months. Only the current month's index remains (a few hundred MB).

**Another drive.** To keep the data on another drive (e.g. `D:`), set the folder in the “Base do CNPJ” panel (*Pasta da base*), which writes `.data/cnpj-config.json` (`{"pasta": "D:\\PixelForma\\cnpj"}`), or use `CNPJ_DATA_DIR`. The CRM checks that it can write there before saving, and deletes the old default folder (`.data/cnpj`) when it starts downloading to the new one.

From then on, every time *Descoberta* opens, the CRM checks (at most every 6 h) whether a new month was published; if so it downloads it, swaps the index and deletes the old one on its own (`CNPJ_AUTO_ATUALIZAR=false` turns this off). The panel shows download progress and, while the index is built, the current file and how many million lines were read. It can also be run from the terminal: `npm run cnpj:atualizar`.

**Search.** Provider “Receita Federal — novas empresas”: preset activity groups (snack bars and burger places, restaurants and pizzerias, delivery, bars, bakeries, beauty salons) or free CNAE codes, “opened in the last 30/60/90/180/365 days”, city, state or **all of Brazil**, optional secondary activity, and a maximum number of leads (most recent first). The review step shows how many companies match before importing. Import uses the same queue (checkpoint every 100, resume, pause) and upserts by `cnpj` + CNPJ, so repeating a search never duplicates; “do not contact” and manual corrections apply as usual.

**What goes into the lead:** name, address, neighborhood, city/state/IBGE code, phone, email, CNPJ, CNAE and opening date (`field_sources.source = "receita"`). Website, Instagram, rating and operating status stay **unknown**. The opening date becomes the `fato:abertura` fact for the AI (“company opened in November 2026, 26 days ago”), so outreach can be generated even without a rating or website.

**LGPD.** This is public data, but sole proprietors' phones and emails are often personal. Prospecting relies on legitimate interest: identify yourself, offer an opt-out and use “do not contact” for anyone who asks. The CPF that appears in sole proprietors' legal names is never stored.

## Setting up Supabase

1. Create a project at supabase.com.
2. Apply the migrations:
   - with the CLI: `supabase link --project-ref <ref>` and `supabase db push`; or
   - paste `supabase/migrations/*.sql` into the SQL Editor (in order).
   **Do not** apply `db/local/00_supabase_shim.sql` to Supabase (it is only for PGlite).
3. Auth → Providers: enable *Email*. Under URL Configuration, add `https://YOUR-DOMAIN/auth/callback` as a Redirect URL.
4. Database → Connection string → **Transaction pooler** (port 6543) → `DATABASE_URL`.
5. Project Settings → API → `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
6. `SUPABASE_SERVICE_ROLE_KEY` is **not used**. Internal routines (queue, account bootstrap) use the `DATABASE_URL` connection as table owner and always filter `account_id` explicitly.

On first sign-in, each user gets their own account (`ensureAccount`).

## Setting up Google Places (and billing)

1. In Google Cloud: create/choose a project, **enable billing**, enable **Places API (New)**.
2. Create a **server** key restricted to Places API (New) (and, if possible, to your egress IPs) → `GOOGLE_PLACES_API_KEY`.
3. Set budgets and alerts in Cloud Billing and per-minute quotas on the API (protection beyond the app's own cap).
4. **Before production, read the current terms and policies** (Google Maps Platform Terms, Service Specific Terms and Places API policies, including caching, attribution and map display). Record your conclusion and declare only the authorized uses:
   ```
   PLACES_AUTHORIZED_USES=consulta,exibicao,retencao,score    # example
   PLACES_RETENTION_CONTENT_DAYS=...                          # per the applicable policy
   ```
   What **depends on authorization** and is off by default: content retention, batch search (state/nationwide), export, use in the score and sending to the AI. Without `consulta` + `retencao`, Places discovery is disabled and the UI explains why; manual entry, CSV, score, pipeline and AI keep working.
5. Map: Places data is only displayed on **Google Maps**. For the dashboard map, create a **separate key** restricted to the Maps JavaScript API and your domains → `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY`. Without it, only non-Places leads appear in the schematic preview.
6. Reviews shown on the lead page state their order (relevance) and attribution. Nothing from the Places payload goes to logs, to the persistent queue (unit payloads only keep the term/region) or to Anthropic without the `ia` use authorized.

## Setting up Anthropic

`ANTHROPIC_API_KEY` and, optionally, `ANTHROPIC_MODEL` (default `claude-haiku-5-5` — confirm the current ID in the official docs at docs.claude.com). Set `AI_ESTIMATED_COST_PER_CALL_USD` to your model's price; it only feeds estimates and caps. The prompt lives in `prompts/abordagem.v1.md`; its version (name + hash) is saved with every draft and is part of the reuse key.

## Deploying to Vercel

1. Import the repository into Vercel (Next.js is detected).
2. Upload limit: CSV/XLSX up to 5 MB. Vercel rejects request bodies above roughly 4.5 MB in Functions, so files between 4.5 and 5 MB may fail in production; split the list if so.
3. Set the variables from `.env.example` (at least `DATABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `CRON_SECRET`, any `LOCAL_SESSION_SECRET`). **Do not** set `APP_MODE=local` — the app refuses to run in local mode on Vercel.
4. Required resources:
   - **Vercel:** Node.js Functions with Fluid compute (the default 300 s duration covers short batches; the cron route uses `maxDuration = 60`), **Cron Jobs** (once a day on Hobby; frequent on Pro — see decision 3).
   - **Supabase:** Postgres + Auth (the Free plan works to start; the transaction-mode pooler is required for serverless).
   - **Google Cloud:** project with billing enabled and Places API (New); Maps JavaScript API optional.
   - **Anthropic:** account with API credits.
5. After deploying, sign in, set the score weights under *Configurações* (Settings) and run a city discovery with a low budget cap.

---

## Privacy and LGPD (operational summary)

Leads are businesses, but phones, partner names inside legal names, reviews with author names and social profiles can be **personal data** — publicly available data is still subject to Brazil's LGPD.

- **Purpose:** B2B prospecting for digital-presence services.
- **Applicable legal basis:** usually **legitimate interest** (art. 7, IX) for B2B contact, with a documented balancing test (LIA) and respect for the data subject's expectations. Validate with legal counsel.
- **Minimization:** only the necessary fields; reviews capped at 5 pieces of evidence; no provider payloads in logs; the AI only receives authorized facts.
- **Retention:** Places data per the field policy above; own data while there is a business relationship or legitimate interest — set a period (e.g. 12 months without interaction) and run periodic cleanup.
- **Deletion:** “Excluir lead definitivamente” (on the lead page) and the bulk *Excluir…* on the list remove history, evidence and versions in cascade. To also remove the opposition record, clear the “do not contact” flag first (the registry exists precisely to honor the opposition). Deleting the `accounts` row removes all of the account's data in cascade.
- **Opposition:** “do not contact” blocks outreach, batches and re-imports (persistent registry). The outcome “Pediu para não ser contatado” (asked not to be contacted) sets the flag automatically.
- **Security:** RLS on every table; session and scope checked in actions, routes, jobs, export and history; private keys only on the server; SSRF protection when reading websites; security headers; per-account limits.

## Security details

- Website reading (Instagram lookup): HTTP/HTTPS only, ports 80/443, no credentials in the URL, blocks private/loopback/link-local/CGNAT/multicast/ULA and IPv4-mapped addresses, validation on **every redirect**, 5 s timeout, 512 KB limit. A theoretical *DNS rebinding* window remains between the check and the connection; to close it, use an egress proxy with an allowlist.
- Per-account limits (`LIMIT_*`): discoveries/day, generations/day, exports/hour, enrichments/day — atomic counter in the database.
- Logs: operational messages only (job/unit IDs, HTTP status), no personal data or payloads.

---

## What is tested

`tests/` (117 tests) covers:

- CSV import, duplicate review (merge/skip/new location), keeping separate locations of a chain, leading zeros, accents and phones.
- .xlsx import: generated in the test with exceljs; header, leading zero in codes, phone, decimal rating (`4,6`), empty cell, formula (computed value), accents; invalid or unsupported files rejected; full flow up to `commitImport`; protection against zip bombs and oversized sheets.
- Score: unknown ≠ verified absence; permanently closed = 0 and hidden; max 80; exclusivity rules; editable weights with validation; max 0 → 0.
- Pipeline, outcome and follow-up.
- Isolation between two accounts **at the application and database level** (leads, history, jobs, units, imports, versions, evidence, calls, counters, do-not-contact registry, export; forged context; `anon`).
- Queue: resuming an interrupted job without duplicates; 40 concurrent reservations never exceed the cap; pause at the cap and resume after raising it with confirmation; backoff/`Retry-After`; uncertain calls counted; cancel keeps results; batches only with eligible hot leads.
- AI: channel respected, available evidence, non-existent IDs rejected, insufficient data without calling the model, external content isolated, fields without permission kept out of the prompt.
- Contact: opening WhatsApp neither logs a send nor changes the stage; confirmation saves the exact version; “do not contact” blocks and survives re-imports and provider refreshes.
- CSV/XLSX export follows the filter and permissions; neutralizes formulas.
- Lead list: “most likely to close” filter and ordering (and the same order in export), page size, bulk delete of the page or the whole filter with count check, isolation, do-not-contact still blocking after deletion.
- Places per-field retention; SSRF.
- CNPJ: fictitious zips in the Receita Federal layout (`tests/fixtures/make_cnpj_fixture.py`, ISO-8859-1): quoted CSV, only active companies within the window, names without CPF, secondary CNAE, IBGE municipality; simulated WebDAV (PROPFIND), download resumed via `Range` and after a dropped connection; refresh that deletes the .zip files and the previous month; the first download never starts on its own; a failed status write does not block the next attempt; in the database: preview, free import, opening-date fact enabling the AI, nationwide search with limit and time slices, re-import without duplicates keeping “do not contact”, account isolation.
- Overture: reading a fictitious GeoParquet with the Overture schema (generated by `tests/fixtures/make_overture_fixture.py`), row-group selection by `bbox` statistics, polygon with a hole, term/confidence/status filters, simulated STAC catalog, rejection of non-partial responses; in the database: free job with no paid calls, re-runs without duplicates, manual corrections and “do not contact” preserved, checkpoint and resume, pause, retry and permanent failure, account isolation.

`scripts/e2e-local.mjs` walks through the whole journey in real Chrome in local mode (screenshots in `e2e-shots/`).

The original product specification, in Portuguese, is in [`ESPECIFICACAO.md`](ESPECIFICACAO.md).
