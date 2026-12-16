-- 038_record_operator.sql
-- ATTRIBUZIONE DELLE REGISTRAZIONI E DELLE FIRME ALL'OPERATORE.
--
-- Obiettivo (audit HACCP, punto D8 / B12): rendere tracciabile CHI ha compilato
-- e firmato un registro giornaliero. Finora esisteva solo l'immagine della
-- firma (`signature`, un dataURL canvas) SENZA alcun riferimento all'utente:
-- in caso di verifica non era possibile attribuire l'operazione a una persona.
--
-- Cosa viene introdotto:
--   - created_by      : utente che ha creato per primo la riga (immutabile)
--   - updated_by      : utente dell'ultima modifica
--   - signed_by       : utente che ha apposto la firma
--   - signed_by_name  : nome dell'operatore al momento della firma (snapshot)
--   - signed_at       : istante della firma
--
-- NOTA (Regola: non dichiarare conformità) — questa è una CONFERMA ELETTRONICA
-- con attribuzione all'account, NON una "firma elettronica qualificata"
-- (eIDAS / Reg. UE 910/2014). Serve a documentare la compilazione, non a
-- sostituire una firma qualificata.
--
-- Sicurezza e reversibilità: solo `ADD COLUMN` (nullable) e un trigger; nessun
-- dato storico viene modificato o cancellato. Le colonne sono eliminabili con
-- `alter table public.haccp_records drop column <nome>`.

alter table public.haccp_records
  add column if not exists created_by     uuid,
  add column if not exists updated_by     uuid,
  add column if not exists signed_by      uuid,
  add column if not exists signed_by_name text,
  add column if not exists signed_at      timestamptz;

-- Trigger: `created_by` è impostato una sola volta (all'inserimento) e non
-- viene più toccato dagli aggiornamenti, così l'attribuzione iniziale resta
-- veritiera anche dopo successive modifiche. L'operatore che ha effettuato la
-- scrittura arriva dall'Edge Function (client amministrativo: `auth.uid()` è
-- nullo perché il servizio usa la service role), quindi il valore è passato
-- esplicitamente in `updated_by`.
create or replace function public.haccp_record_actor()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by = coalesce(new.created_by, new.updated_by);
  else
    -- Immutabile: qualunque tentativo di riscrivere `created_by` viene annullato.
    new.created_by = old.created_by;
  end if;
  return new;
end;
$$;

drop trigger if exists haccp_records_actor on public.haccp_records;
create trigger haccp_records_actor
  before insert or update on public.haccp_records
  for each row execute function public.haccp_record_actor();

create index if not exists haccp_records_signed_by_idx
  on public.haccp_records (company_id, signed_by);
