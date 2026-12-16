-- 036_stock_data_integrity.sql
-- INTEGRITÀ DEI DATI DI SCORTE E PRODUZIONI (audit HACCP).
--
-- Obiettivo: impedire a livello di database situazioni incoerenti che rendono
-- inattendibile la registrazione di autocontrollo, es. scadenza precedente alla
-- produzione/acquisto o quantità negative. I controlli applicativi (client e
-- Edge Function) da soli non bastano: il client è non attendibile.
--
-- Riferimenti:
--   Reg. (CE) 178/2002, art. 18  -> rintracciabilità e dati non incoerenti
--   Reg. (CE) 852/2004, art. 5   -> correttezza delle procedure di autocontrollo
--
-- SICUREZZA E REVERSIBILITÀ:
--   * I vincoli sono aggiunti con NOT VALID: le righe GIÀ PRESENTI non vengono
--     controllate (la migrazione non può fallire su dati storici), mentre da qui
--     in avanti OGNI nuovo inserimento/aggiornamento viene verificato.
--   * Nessun dato viene cancellato o modificato.
--   * Per annullare: alter table ... drop constraint <nome>.
--
-- Nota: l'archiviazione/scarto delle scorte avviene via `status`
-- (active|archived|discarded). La cancellazione fisica delle materie prime è
-- disabilitata in fondo a questa migrazione per preservare la rintracciabilità.

-- =========================================================================
-- 1. LOTTI DI SEMILAVORATI: date coerenti e quantità non negative
-- =========================================================================
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'semi_product_batches_dates_chk') then
    alter table public.semi_product_batches
      add constraint semi_product_batches_dates_chk
      check (expiry_date is null or produced_on is null or expiry_date >= produced_on)
      not valid;
  end if;

  if not exists (select 1 from pg_constraint where conname = 'semi_product_batches_qty_chk') then
    alter table public.semi_product_batches
      add constraint semi_product_batches_qty_chk
      check (
        (quantity_initial   is null or quantity_initial   >= 0)
        and (quantity_remaining is null or quantity_remaining >= 0)
      )
      not valid;
  end if;
end $$;

-- =========================================================================
-- 2. MATERIE PRIME IN INGRESSO: date coerenti e quantità non negative
-- =========================================================================
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'incoming_foods_dates_chk') then
    alter table public.incoming_foods
      add constraint incoming_foods_dates_chk
      check (expiry_date is null or purchase_date is null or expiry_date >= purchase_date)
      not valid;
  end if;

  if not exists (select 1 from pg_constraint where conname = 'incoming_foods_qty_chk') then
    alter table public.incoming_foods
      add constraint incoming_foods_qty_chk
      check (
        (quantity_initial   is null or quantity_initial   >= 0)
        and (quantity_remaining is null or quantity_remaining >= 0)
      )
      not valid;
  end if;
end $$;

-- =========================================================================
-- 3. TRACCIABILITÀ: nessuna cancellazione fisica delle materie prime
-- =========================================================================
-- Si rimuove la policy DELETE diretta dal client: la materia prima esce dalle
-- viste tramite `status` (archiviazione/scarto), mai con una DELETE. Le Edge
-- Function usano il client amministrativo e restano operative.
drop policy if exists incoming_foods_delete on public.incoming_foods;
