-- 043_receiving_checks.sql
-- CONTROLLO RICEVIMENTO MERCI (audit D3 / B7).
--
-- Normativa: Reg. (CE) 852/2004, Allegato II (igiene); Reg. (CE) 853/2004 per
-- gli alimenti di origine animale. Documenta la verifica all'ingresso delle
-- merci: temperatura di trasporto, integrità della confezione/mezzo, esito
-- (accettato / accettato con riserva / respinto) e note.
--
-- Sicurezza e reversibilità: le colonne sono NULLABLE e aggiunte con
-- `add column if not exists`, quindi le righe storiche restano invariate e i
-- flussi esistenti continuano a funzionare. Il vincolo sull'esito è aggiunto
-- in `NOT VALID` (le righe storiche non vengono controllate). Tutto è
-- eliminabile con `drop column` / `drop constraint` / `drop index`.

alter table public.incoming_foods
  add column if not exists receiving_temp       numeric,
  add column if not exists receiving_intact     boolean,
  add column if not exists receiving_outcome    text,
  add column if not exists receiving_notes      text,
  add column if not exists receiving_checked_at timestamptz,
  add column if not exists receiving_checked_by uuid;

-- Esito del controllo di ricevimento: solo i valori previsti (o NULL per le
-- righe storiche/non ancora verificate).
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'incoming_foods_receiving_outcome_chk'
  ) then
    alter table public.incoming_foods
      add constraint incoming_foods_receiving_outcome_chk
      check (
        receiving_outcome is null
        or receiving_outcome in ('accettato', 'accettato_con_riserva', 'respinto')
      )
      not valid;
  end if;
end $$;

create index if not exists incoming_foods_receiving_outcome_idx
  on public.incoming_foods(company_id, receiving_outcome)
  where receiving_outcome is not null;

comment on column public.incoming_foods.receiving_outcome is
  'Esito del controllo di ricevimento: accettato | accettato_con_riserva | respinto (audit D3).';
