-- Novas empresas pelos dados abertos do CNPJ (Receita Federal).
alter table public.leads drop constraint if exists leads_provider_check;
alter table public.leads add constraint leads_provider_check
  check (provider in ('manual', 'csv', 'google_places', 'simulado', 'overture', 'cnpj'));

alter table public.leads add column if not exists cnpj text check (cnpj is null or cnpj ~ '^[0-9]{14}$');
alter table public.leads add column if not exists email text check (email is null or length(email) <= 200);
alter table public.leads add column if not exists opened_at date;
alter table public.leads add column if not exists cnae text check (cnae is null or cnae ~ '^[0-9]{7}$');

create index if not exists leads_cnpj_idx on public.leads(account_id, cnpj) where cnpj is not null;
