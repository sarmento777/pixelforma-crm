-- PixelForma CRM — schema principal.
-- Todas as tabelas de negócio têm account_id e RLS habilitado.
-- Em produção (Supabase) os papéis `authenticated`/`anon` e a função auth.uid() já existem.
-- No modo local/testes o arquivo db/local/00_supabase_shim.sql cria equivalentes.

create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);

create table public.account_members (
  account_id uuid not null references public.accounts(id) on delete cascade,
  user_id uuid not null,
  role text not null default 'owner' check (role in ('owner', 'member')),
  created_at timestamptz not null default now(),
  primary key (account_id, user_id)
);
create index account_members_user_idx on public.account_members(user_id);

-- Função usada por todas as políticas. security definer para evitar recursão de RLS.
create or replace function public.is_member(acc uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.account_members m
    where m.account_id = acc and m.user_id = auth.uid()
  );
$$;

create table public.account_settings (
  account_id uuid primary key references public.accounts(id) on delete cascade,
  score_config jsonb not null,
  generation jsonb not null default '{"defaultTone":"amigavel","defaultChannel":"whatsapp"}',
  budget jsonb not null default '{"defaultJobCapUsd":2,"aiJobCapUsd":1}',
  updated_at timestamptz not null default now()
);

create table public.leads (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  provider text not null default 'manual' check (provider in ('manual', 'csv', 'google_places', 'simulado')),
  external_id text,
  name text not null check (length(name) between 1 and 200),
  address text,
  neighborhood text,
  city text,
  city_ibge text check (city_ibge is null or city_ibge ~ '^[0-9]{7}$'),
  uf char(2),
  lat double precision,
  lng double precision,
  phone_raw text,
  phone_e164 text,
  phone_is_mobile boolean,
  whatsapp_status text not null default 'desconhecido'
    check (whatsapp_status in ('desconhecido', 'provavel', 'confirmado', 'nao_whatsapp')),
  whatsapp_consent text not null default 'nao_registrada'
    check (whatsapp_consent in ('nao_registrada', 'autorizado', 'recusado')),
  whatsapp_consent_at timestamptz,
  whatsapp_consent_note text,
  rating numeric(2,1) check (rating is null or (rating >= 0 and rating <= 5)),
  rating_count integer check (rating_count is null or rating_count >= 0),
  site_status text not null default 'desconhecido'
    check (site_status in ('site_proprio', 'rede_social', 'ausencia_verificada', 'desconhecido')),
  site_url text,
  instagram_url text,
  opening_hours text,
  business_status text not null default 'desconhecido'
    check (business_status in ('ativo', 'temporariamente_fechado', 'permanentemente_fechado', 'desconhecido')),
  maps_url text,
  stage text not null default 'novo'
    check (stage in ('novo', 'contatado', 'respondeu', 'reuniao', 'proposta', 'fechado', 'perdido')),
  do_not_contact boolean not null default false,
  dnc_reason text,
  dnc_at timestamptz,
  next_followup_at timestamptz,
  score integer not null default 0 check (score between 0 and 100),
  score_band text not null default 'frio' check (score_band in ('quente', 'morno', 'frio')),
  score_reasons jsonb not null default '[]',
  -- Proveniência por campo: {"rating": {"source":"google_places","checkedAt":"...","expiresAt":"...","uses":["exibicao"]}}
  field_sources jsonb not null default '{}',
  -- Campos corrigidos manualmente pelo usuário: provedores não sobrescrevem.
  manual_overrides text[] not null default '{}',
  chain_key text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Idempotência: um mesmo ID externo por provedor e conta.
create unique index leads_external_uniq on public.leads(account_id, provider, external_id)
  where external_id is not null;
create index leads_account_score_idx on public.leads(account_id, score desc);
create index leads_account_stage_idx on public.leads(account_id, stage);
create index leads_account_city_idx on public.leads(account_id, uf, city_ibge);
create index leads_account_phone_idx on public.leads(account_id, phone_e164);

-- Registro de oposição ("Não contatar") que sobrevive a reimportações e atualizações.
create table public.dnc_registry (
  account_id uuid not null references public.accounts(id) on delete cascade,
  kind text not null check (kind in ('telefone', 'externo', 'nome_cidade')),
  value text not null,
  reason text,
  created_at timestamptz not null default now(),
  primary key (account_id, kind, value)
);

create or replace function public.lead_dnc_keys(l public.leads)
returns table(kind text, value text)
language plpgsql immutable as $$
begin
  -- plpgsql (não inlinável): evita erro do planner com linha inteira + RLS.
  if l.phone_e164 is not null then kind := 'telefone'; value := l.phone_e164; return next; end if;
  if l.external_id is not null then kind := 'externo'; value := l.provider || ':' || l.external_id; return next; end if;
  -- Inclui o endereço: unidades distintas de uma rede na mesma cidade não se confundem.
  kind := 'nome_cidade';
  value := lower(trim(l.name)) || '|' || coalesce(l.city_ibge, lower(trim(coalesce(l.city, ''))))
    || '|' || lower(regexp_replace(coalesce(l.address, ''), '\s+', ' ', 'g'));
  return next;
end $$;

create or replace function public.leads_apply_dnc()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  if exists (
    select 1 from public.dnc_registry r
    join public.lead_dnc_keys(new) k on k.kind = r.kind and k.value = r.value
    where r.account_id = new.account_id
  ) then
    new.do_not_contact := true;
    new.dnc_at := coalesce(new.dnc_at, now());
  end if;
  -- Uma vez marcado, só sai por ação explícita que também limpa o registro.
  if tg_op = 'UPDATE' and old.do_not_contact and not new.do_not_contact then
    if exists (
      select 1 from public.dnc_registry r
      join public.lead_dnc_keys(new) k on k.kind = r.kind and k.value = r.value
      where r.account_id = new.account_id
    ) then
      new.do_not_contact := true;
    end if;
  end if;
  return new;
end $$;

create trigger leads_dnc_trg before insert or update on public.leads
  for each row execute function public.leads_apply_dnc();

create table public.lead_evidence (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  lead_id uuid not null references public.leads(id) on delete cascade,
  kind text not null check (kind in ('avaliacao', 'site', 'instagram', 'manual')),
  source text not null,
  body text not null check (length(body) <= 2000),
  rating integer check (rating is null or rating between 1 and 5),
  author_label text,
  published_label text,
  retrieved_at timestamptz not null default now(),
  expires_at timestamptz,
  uses text[] not null default '{}',
  position integer not null default 0,
  created_at timestamptz not null default now()
);
create index lead_evidence_lead_idx on public.lead_evidence(lead_id);

create table public.message_versions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  lead_id uuid not null references public.leads(id) on delete cascade,
  channel text not null check (channel in ('whatsapp', 'instagram', 'ligacao')),
  tone text not null check (tone in ('amigavel', 'direto', 'premium')),
  version integer not null,
  status text not null check (status in ('gerado', 'editado', 'dados_insuficientes', 'erro')),
  diagnosis jsonb,
  body text,
  evidence_ids text[] not null default '{}',
  missing text[] not null default '{}',
  input_hash text,
  prompt_version text,
  model text,
  simulated boolean not null default false,
  parent_id uuid references public.message_versions(id) on delete set null,
  error text,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (lead_id, channel, version)
);
create index message_versions_hash_idx on public.message_versions(account_id, input_hash);

create table public.interactions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  lead_id uuid not null references public.leads(id) on delete cascade,
  kind text not null check (kind in ('nota', 'canal_aberto', 'envio_confirmado', 'tentativa_ligacao',
    'resultado', 'etapa', 'followup', 'nao_contatar', 'consentimento', 'edicao')),
  channel text,
  message_version_id uuid references public.message_versions(id) on delete set null,
  body_snapshot text,
  outcome text,
  from_stage text,
  to_stage text,
  note text,
  occurred_at timestamptz not null default now(),
  created_by uuid,
  created_at timestamptz not null default now()
);
create index interactions_lead_idx on public.interactions(lead_id, occurred_at desc);

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  kind text not null check (kind in ('descoberta', 'mensagens')),
  status text not null default 'aguardando' check (status in
    ('aguardando', 'em_andamento', 'pausado', 'concluido', 'concluido_com_falhas', 'cancelado')),
  provider text not null,
  params jsonb not null,
  estimate jsonb,
  budget_cap_usd numeric(12,4) not null check (budget_cap_usd >= 0),
  reserved_usd numeric(12,4) not null default 0,
  spent_usd numeric(12,4) not null default 0,
  pause_reason text,
  results_unique integer not null default 0,
  confirmed_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  -- Garantia no banco: nada é reservado acima do teto, mesmo com consumidores concorrentes.
  constraint jobs_reserved_within_cap check (reserved_usd <= budget_cap_usd),
  constraint jobs_spent_within_reserved check (spent_usd <= reserved_usd)
);
create index jobs_account_idx on public.jobs(account_id, created_at desc);

create table public.job_units (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs(id) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete cascade,
  unit_key text not null,
  payload jsonb not null,
  status text not null default 'pendente' check (status in
    ('pendente', 'em_andamento', 'concluida', 'falhou', 'limite', 'cancelada')),
  attempts integer not null default 0,
  max_attempts integer not null default 4,
  next_run_at timestamptz not null default now(),
  locked_until timestamptz,
  checkpoint jsonb not null default '{}',
  result jsonb,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (job_id, unit_key)
);
create index job_units_claim_idx on public.job_units(status, next_run_at);

-- Cada chamada externa paga. "incerto" = pode ter sido cobrada sem resposta registrada.
create table public.provider_calls (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  job_id uuid references public.jobs(id) on delete cascade,
  unit_id uuid references public.job_units(id) on delete set null,
  provider text not null,
  sku text not null,
  cost_usd numeric(12,6) not null,
  status text not null default 'pendente' check (status in ('pendente', 'ok', 'erro', 'incerto')),
  http_status integer,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index provider_calls_job_idx on public.provider_calls(job_id);

create table public.imports (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  filename text not null,
  status text not null default 'revisao' check (status in ('revisao', 'concluida', 'descartada')),
  mapping jsonb not null,
  total integer not null default 0,
  created_by uuid,
  created_at timestamptz not null default now()
);

create table public.import_rows (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null references public.imports(id) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete cascade,
  row_number integer not null,
  raw jsonb not null,
  normalized jsonb,
  status text not null check (status in ('valida', 'rejeitada', 'possivel_duplicata', 'importada', 'ignorada', 'mesclada')),
  errors text[] not null default '{}',
  duplicate_of uuid references public.leads(id) on delete set null,
  duplicate_row integer,
  duplicate_reason text,
  lead_id uuid references public.leads(id) on delete set null,
  unique (import_id, row_number)
);

-- Contadores para limites por conta (buscas, IA, exportações).
create table public.usage_counters (
  account_id uuid not null references public.accounts(id) on delete cascade,
  period text not null,
  kind text not null,
  count integer not null default 0,
  primary key (account_id, period, kind)
);

-- ===================== RLS =====================
alter table public.accounts enable row level security;
alter table public.account_members enable row level security;
alter table public.account_settings enable row level security;
alter table public.leads enable row level security;
alter table public.dnc_registry enable row level security;
alter table public.lead_evidence enable row level security;
alter table public.message_versions enable row level security;
alter table public.interactions enable row level security;
alter table public.jobs enable row level security;
alter table public.job_units enable row level security;
alter table public.provider_calls enable row level security;
alter table public.imports enable row level security;
alter table public.import_rows enable row level security;
alter table public.usage_counters enable row level security;

create policy accounts_member_read on public.accounts
  for select to authenticated using (public.is_member(id));
create policy members_self_read on public.account_members
  for select to authenticated using (user_id = auth.uid());

do $$
declare t text;
begin
  foreach t in array array['account_settings', 'leads', 'dnc_registry', 'lead_evidence', 'message_versions',
    'interactions', 'jobs', 'job_units', 'provider_calls', 'imports', 'import_rows', 'usage_counters']
  loop
    execute format(
      'create policy %I on public.%I for all to authenticated using (public.is_member(account_id)) with check (public.is_member(account_id))',
      t || '_member_all', t);
  end loop;
end $$;

grant usage on schema public to authenticated;
grant select on public.accounts, public.account_members to authenticated;
grant select, insert, update, delete on
  public.account_settings, public.leads, public.dnc_registry, public.lead_evidence, public.message_versions,
  public.interactions, public.jobs, public.job_units, public.provider_calls, public.imports,
  public.import_rows, public.usage_counters
  to authenticated;
grant execute on function public.is_member(uuid) to authenticated;
-- anon não recebe nenhum privilégio nas tabelas.
