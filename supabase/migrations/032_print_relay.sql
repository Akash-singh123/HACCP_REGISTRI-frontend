-- 032_print_relay.sql
-- Ponte di stampa (relay): stampa da qualsiasi telefono, iPhone/iPad inclusi.
--
-- Problema: da una pagina web (PWA) su iOS non è possibile aprire Bluetooth/USB/
-- seriale, e da una pagina HTTPS non si può contattare un agent sulla rete locale
-- (contenuto misto bloccato). Soluzione: il telefono accoda il lavoro al backend
-- via HTTPS; un piccolo dispositivo sempre acceso (il "ponte") preleva il lavoro
-- e lo invia alla stampante fisica.
--
-- Aggiunge a print_jobs:
--   target  = destinazione LOCALE sul ponte (es. system:NomeStampante, serial:COM3, tcp://IP:9100)
--   data    = byte del lavoro (base64) caricati dal client e consumati dal ponte
-- E la tabella print_agents con il token che autentica il ponte.

alter table public.print_jobs
  add column if not exists target text,
  add column if not exists data   text;

-- =========================================================================
-- print_agents: un ponte per azienda, identificato da un token segreto.
-- =========================================================================
create table if not exists public.print_agents (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id) on delete cascade,
  name          text not null,
  -- Token opaco (32 byte esadecimali) usato dal ponte nell'header x-agent-token.
  token         text not null unique,
  last_seen_at  timestamptz,
  created_at    timestamptz not null default now()
);

create index if not exists print_agents_company_idx
  on public.print_agents (company_id, created_at);

-- RLS abilitata SENZA policy: nessun accesso diretto da anon/authenticated.
-- Solo il backend (service_role, che bypassa la RLS) può leggere/scrivere i token.
-- I client gestiscono i ponti esclusivamente tramite l'Edge Function "printing".
alter table public.print_agents enable row level security;
