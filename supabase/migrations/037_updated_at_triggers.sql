-- 037_updated_at_triggers.sql
-- TRIGGER `updated_at` sulle tabelle di dominio (audit HACCP).
--
-- Obiettivo: garantire che la colonna `updated_at` sia SEMPRE aggiornata a ogni
-- modifica, anche se la scrittura non passa dalle Edge Function. Finora
-- l'aggiornamento era responsabilità dell'applicativo: un percorso che lo
-- dimenticasse lascerebbe un timestamp non veritiero, rendendo meno attendibile
-- la cronologia delle modifiche (Reg. CE 852/2004, art. 5).
--
-- Sicurezza e reversibilità: il trigger viene aggiunto solo alle tabelle che
-- hanno davvero la colonna `updated_at`; ogni trigger è eliminabile con
-- `drop trigger set_updated_at on <tabella>`.

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'companies',
    'locations',
    'allergen_products',
    'semi_products',
    'incoming_foods',
    'haccp_records',
    'suppliers',
    'cleaning_plan_items',
    'semi_product_batches',
    'blast_chillings',
    'company_equipment',
    'printer_configs'
  ]
  loop
    if exists (
      select 1
      from information_schema.columns
      where table_schema = 'public'
        and table_name = t
        and column_name = 'updated_at'
    ) then
      execute format('drop trigger if exists set_updated_at on public.%I;', t);
      execute format(
        'create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at();',
        t
      );
    end if;
  end loop;
end $$;
