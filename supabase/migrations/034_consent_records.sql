-- 034_consent_records.sql
-- ACCOUNTABILITY DEL CONSENSO (art. 7 GDPR).
--
-- Prova lato server della scelta di consenso: una riga per utente e per
-- versione dell'informativa, aggiornata ogni volta che l'utente modifica la
-- propria scelta. Serve a dimostrare "chi ha acconsentito, a cosa e quando".
--
-- Sicurezza:
--   - la tabella è accessibile SOLO dal backend (service_role) attraverso
--     l'Edge Function "account": nessuna policy RLS e nessun privilegio client.
--     Il client non può leggere né scrivere i consensi direttamente.
--   - user_id e company_id NON sono mai presi dal payload: li attribuisce il
--     server (guard.ts) in base al JWT reale e all'appartenenza verificata.

create table if not exists public.consent_records (
  id          uuid primary key default gen_random_uuid(),
  -- Attribuzione autorevole lato server (mai dal payload del client).
  user_id     uuid not null references auth.users(id) on delete cascade,
  company_id  uuid references public.companies(id) on delete set null,
  -- Versione dell'informativa/categorie a cui la scelta si riferisce.
  version     integer not null,
  -- Categorie accettate. "necessary" è sempre vera e non revocabile.
  necessary   boolean not null default true,
  analytics   boolean not null default false,
  marketing   boolean not null default false,
  -- Momento della scelta registrato dal client e momento di ricezione lato
  -- server (per l'ora autorevole si usa updated_at).
  decided_at  timestamptz,
  user_agent  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  -- Una sola scelta per utente e versione (upsert idempotente).
  unique (user_id, version)
);

create index if not exists consent_records_user_idx
  on public.consent_records (user_id);

-- Solo il backend (service_role) accede: nessuna policy RLS = nessun accesso client.
alter table public.consent_records enable row level security;
revoke all on public.consent_records from anon;
revoke all on public.consent_records from authenticated;
