-- Descoberta gratuita pelo Overture Maps: novo valor de provedor nos leads.
alter table public.leads drop constraint if exists leads_provider_check;
alter table public.leads add constraint leads_provider_check
  check (provider in ('manual', 'csv', 'google_places', 'simulado', 'overture'));
