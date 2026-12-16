-- 041_haccp_record_versions.sql
-- VERSIONING DEI REGISTRI HACCP (audit punto D7 / B11).
--
-- Obiettivo: conservare una COPIA IMMUTABILE del registro ogni volta che viene
-- modificato o eliminato, così che in caso di verifica ufficiale sia
-- ricostruibile la cronologia delle correzioni (chi, quando, contenuto
-- precedente). Finora `audit_log` registrava l'azione ma NON il contenuto del
-- registro prima della correzione.
--
-- Meccanica: un trigger BEFORE UPDATE OR DELETE copia nel versionario la riga
-- PRECEDENTE (OLD). La tabella è di sola lettura per i clienti: non vengono
-- definite policy di INSERT/UPDATE/DELETE, quindi il versionario non è
-- alterabile dal client (le scritture avvengono solo dal trigger lato server).
--
-- Attribuzione (Regola: non dichiarare conformità) — `changed_by` è una
-- CONFERMA ELETTRONICA legata all'account, NON una firma elettronica
-- qualificata (eIDAS / Reg. UE 910/2014).
--
-- Retrocompatibilità: nessun dato storico viene toccato; il versionario parte
-- vuoto e si popola dalle modifiche/eliminazioni successive.
-- Reversibilità: `drop table public.haccp_record_versions;` e
-- `drop function public.haccp_record_version();` (nessun effetto sui registri
-- correnti né sui dati storici).

create table if not exists public.haccp_record_versions (
  id                uuid primary key default gen_random_uuid(),
  -- Riferimento informativo alla riga corrente (non FK: la riga può essere
  -- eliminata fisicamente, il versionario deve restare un documento a sé).
  record_id         uuid,
  company_id        uuid not null references public.companies(id) on delete cascade,
  location_id       uuid,
  record_date       date not null,
  temperatures      jsonb,
  cleaning          jsonb,
  cleaning_plan     jsonb,
  notes             text,
  signature         text,
  created_by        uuid,
  updated_by        uuid,
  signed_by         uuid,
  signed_by_name    text,
  signed_at         timestamptz,
  record_created_at timestamptz,
  record_updated_at timestamptz,
  -- Natura della variazione: modifica della riga o sua eliminazione.
  change_kind       text not null check (change_kind in ('update', 'delete')),
  -- Operatore della variazione (best effort: valore esplicito o sessione JWT).
  changed_by        uuid,
  version_at        timestamptz not null default now()
);

-- Cronologia per registro (sede, data) e scansione recente per azienda.
create index if not exists haccp_record_versions_company_date_idx
  on public.haccp_record_versions (company_id, record_date, version_at desc);

create index if not exists haccp_record_versions_location_idx
  on public.haccp_record_versions (company_id, location_id, version_at desc);

-- =========================================================================
-- RLS: lettura ai membri con licenza 'haccp'; nessuna scrittura dal client.
-- =========================================================================
alter table public.haccp_record_versions enable row level security;

drop policy if exists haccp_record_versions_select on public.haccp_record_versions;
create policy haccp_record_versions_select on public.haccp_record_versions
  for select using (public.is_member(company_id) and public.has_active_license(company_id, 'haccp'));

-- =========================================================================
-- Trigger di versionamento: copia la riga precedente prima di sovrascriverla
-- o eliminarla. Funziona anche con `INSERT ... ON CONFLICT DO UPDATE`
-- (il ramo di aggiornamento attiva il trigger UPDATE).
-- =========================================================================
create or replace function public.haccp_record_version()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.haccp_record_versions (
    record_id,
    company_id,
    location_id,
    record_date,
    temperatures,
    cleaning,
    cleaning_plan,
    notes,
    signature,
    created_by,
    updated_by,
    signed_by,
    signed_by_name,
    signed_at,
    record_created_at,
    record_updated_at,
    change_kind,
    changed_by
  ) values (
    old.id,
    old.company_id,
    old.location_id,
    old.record_date,
    old.temperatures,
    old.cleaning,
    old.cleaning_plan,
    old.notes,
    old.signature,
    old.created_by,
    old.updated_by,
    old.signed_by,
    old.signed_by_name,
    old.signed_at,
    old.created_at,
    old.updated_at,
    case when tg_op = 'DELETE' then 'delete' else 'update' end,
    case
      when tg_op = 'DELETE' then coalesce(auth.uid(), old.updated_by)
      else coalesce(new.updated_by, auth.uid())
    end
  );
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists haccp_records_version on public.haccp_records;
create trigger haccp_records_version
  before update or delete on public.haccp_records
  for each row execute function public.haccp_record_version();
