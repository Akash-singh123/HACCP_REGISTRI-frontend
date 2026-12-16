-- 044_product_declaration.sql
-- Dichiarazione di prodotto sull'etichetta e in registro: tipo di data e
-- condizioni di conservazione.
--
-- Riferimenti:
--  - Reg. (UE) 1169/2011, art. 9(1)(f) e art. 10: distinzione tra
--    "da consumarsi entro" (data di scadenza) e "da consumarsi preferibilmente
--    entro" (TMC). Per le preparazioni interne si aggiunge il "termine interno
--    di utilizzo", che è una scelta organizzativa dell'operatore.
--  - Reg. (UE) 1169/2011, art. 9(1)(g): condizioni di conservazione e/o di
--    utilizzo, quando pertinenti.
--
-- Tutte le colonne sono NULLABLE: nessun dato esistente viene modificato e le
-- registrazioni storiche restano valide (il client le tratta come "non
-- specificate"). I vincoli CHECK sono in NOT VALID per non bloccare i dati
-- preesistenti. Reversibile con DROP COLUMN / DROP CONSTRAINT.

alter table public.semi_product_batches
  add column if not exists date_type text;

alter table public.semi_product_batches
  add column if not exists storage_condition text;

-- Valori ammessi: use_by (da consumarsi entro), best_before (TMC /
-- da consumarsi preferibilmente entro), internal (termine interno di utilizzo).
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'semi_product_batches_date_type_chk'
  ) then
    alter table public.semi_product_batches
      add constraint semi_product_batches_date_type_chk
      check (date_type is null or date_type in ('use_by', 'best_before', 'internal'))
      not valid;
  end if;
end $$;

comment on column public.semi_product_batches.date_type is
  'Tipo di data: use_by (scadenza), best_before (TMC), internal (termine interno di utilizzo). NULL = non specificato.';
comment on column public.semi_product_batches.storage_condition is
  'Condizioni di conservazione dichiarate (es. "Refrigerato 0-4 °C"). Reg. UE 1169/2011 art. 9(1)(g).';
