-- 042_nonconformities.sql
-- REGISTRO CENTRALE DELLE NON CONFORMITÀ E DELLE AZIONI CORRETTIVE (audit D4/B8).
--
-- Perché: una temperatura fuori limite o una sanificazione non eseguita devono
-- produrre una non conformità STRUTTURATA, con azione correttiva e verifica di
-- efficacia. Finora il gestionale mostrava solo un elenco DERIVATO a runtime
-- (cruscotto/avvisi) senza traccia persistente né possibilità di annotare
-- l'azione correttiva e chiuderla (Reg. CE 852/2004, art. 5; Reg. UE 2021/382).
--
-- Convenzioni (come le altre tabelle di dominio):
--   - company_id uuid not null -> isolamento multi-tenant (RLS)
--   - PK uuid default gen_random_uuid()
--   - created_at / updated_at timestamptz default now()
--   - feature di licenza richiesta: 'haccp'
--
-- Reversibilità: la rimozione della funzione si ottiene con
--   drop table if exists public.nonconformities;
--   drop function if exists public.set_updated_at();  -- NON eseguire: condiviso
-- (il trigger `set_updated_at` è condiviso con le altre tabelle e va lasciato).

create table if not exists public.nonconformities (
  id                uuid primary key default gen_random_uuid(),
  company_id        uuid not null references public.companies(id) on delete cascade,
  -- Sede a cui appartiene la non conformità (i registri sono per sede).
  location_id       uuid references public.locations(id) on delete set null,
  -- Origine dell'evento: uniforma la generazione automatica e l'inserimento manuale.
  source            text not null default 'manual'
                      check (source in ('temperature','cleaning','expiry','allergen','receiving','blast','pest','manual')),
  severity          text not null default 'medium'
                      check (severity in ('low','medium','high')),
  title             text not null,
  description       text,
  -- Giorno a cui si riferisce l'evento (coerente con il registro giornaliero).
  detected_on       date,
  -- Ciclo di gestione: aperta -> in gestione -> chiusa (con verifica di efficacia).
  status            text not null default 'open'
                      check (status in ('open','in_progress','closed')),
  -- Azione correttiva adottata e relativa verifica di efficacia (art. 5).
  corrective_action text,
  verification      text,
  -- Riferimento all'evento origine (es. id attrezzatura, id voce del piano,
  -- lotto): rende IDEMPOTENTE la generazione automatica.
  source_ref        text,
  created_by        uuid,
  updated_by        uuid,
  closed_by         uuid,
  closed_at         timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- Idempotenza della generazione automatica: una sola non conformità per
-- (azienda, sede, origine, riferimento). Esclude gli inserimenti manuali
-- (source_ref null) che possono essere molteplici con lo stesso testo.
create unique index if not exists nonconformities_auto_uidx
  on public.nonconformities (company_id, location_id, source, source_ref)
  where source_ref is not null;

-- Elenco operativo: per azienda e stato, dal più recente.
create index if not exists nonconformities_company_idx
  on public.nonconformities (company_id, status, detected_on desc, created_at desc);

create index if not exists nonconformities_location_idx
  on public.nonconformities (company_id, location_id, detected_on desc);

-- `updated_at` sempre aggiornato a ogni modifica.
drop trigger if exists set_updated_at on public.nonconformities;
create trigger set_updated_at before update on public.nonconformities
  for each row execute function public.set_updated_at();

-- =========================================================================
-- RLS: isolamento per azienda + licenza 'haccp' attiva.
-- Lettura: membro con licenza. Scrittura: ruoli attivi. Eliminazione: owner/admin.
-- =========================================================================
alter table public.nonconformities enable row level security;

drop policy if exists nonconformities_select on public.nonconformities;
create policy nonconformities_select on public.nonconformities
  for select using (public.is_member(company_id) and public.has_active_license(company_id, 'haccp'));

drop policy if exists nonconformities_insert on public.nonconformities;
create policy nonconformities_insert on public.nonconformities
  for insert with check (
    public.is_member(company_id)
    and public.has_role(company_id, array['owner','admin','staff'])
    and public.has_active_license(company_id, 'haccp')
  );

drop policy if exists nonconformities_update on public.nonconformities;
create policy nonconformities_update on public.nonconformities
  for update using (
    public.is_member(company_id)
    and public.has_role(company_id, array['owner','admin','staff'])
    and public.has_active_license(company_id, 'haccp')
  )
  with check (public.is_member(company_id));

drop policy if exists nonconformities_delete on public.nonconformities;
create policy nonconformities_delete on public.nonconformities
  for delete using (
    public.is_member(company_id)
    and public.has_role(company_id, array['owner','admin'])
    and public.has_active_license(company_id, 'haccp')
  );
