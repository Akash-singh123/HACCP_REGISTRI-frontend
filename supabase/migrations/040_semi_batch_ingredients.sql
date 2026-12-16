-- 040_semi_batch_ingredients.sql
-- COLLEGAMENTO INGREDIENTI (con chiave esterna verso i lotti di materia prima).
--
-- Obiettivo (audit HACCP, punto D2 / B6): la ricetta di ogni produzione era
-- memorizzata come JSONB `ingredients = [{ nome, lotto }]`, senza alcun
-- vincolo verso la tabella delle materie prime: era quindi possibile
-- registrare un semilavorato collegato a un lotto materia prima INESISTENTE,
-- con la verifica eseguita soltanto lato client (non attendibile).
--
-- Questa tabella normalizza il legame: per ogni ingrediente della produzione
-- una riga con il lotto usato e, quando risolvibile, la chiave esterna al
-- lotto di materia prima (`incoming_food_id`). La validazione di esistenza dei
-- lotti è applicata dall'Edge Function (lato server).
--
-- La colonna JSONB `ingredients` su `semi_product_batches` RESTA (è il
-- documento storico della registrazione e la fonte della rintracciabilità a
-- ritroso `trace.recall`): non viene rimossa né modificata.
--
-- Reversibilità: `drop table public.semi_batch_ingredients;` (nessun effetto
-- sui dati esistenti di altre tabelle).

create table if not exists public.semi_batch_ingredients (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies(id) on delete cascade,
  batch_id         uuid not null references public.semi_product_batches(id) on delete cascade,
  ingredient_name  text not null,
  lot              text,
  -- Lotto di materia prima collegato (NULL se non risolvibile, es. acqua/sale).
  incoming_food_id uuid references public.incoming_foods(id) on delete set null,
  created_at       timestamptz not null default now()
);

create index if not exists semi_batch_ingredients_batch_idx
  on public.semi_batch_ingredients (batch_id);
create index if not exists semi_batch_ingredients_company_idx
  on public.semi_batch_ingredients (company_id);
create index if not exists semi_batch_ingredients_food_idx
  on public.semi_batch_ingredients (incoming_food_id);

alter table public.semi_batch_ingredients enable row level security;

-- Lettura per i membri con licenza attiva; le scritture avvengono tramite Edge
-- Function (service role) e sono comunque consentite a owner/admin per coerenza
-- con le altre tabelle di dominio.
drop policy if exists semi_batch_ingredients_select on public.semi_batch_ingredients;
create policy semi_batch_ingredients_select on public.semi_batch_ingredients
  for select using (
    public.is_member(company_id) and public.has_active_license(company_id, 'allergeni')
  );

drop policy if exists semi_batch_ingredients_write on public.semi_batch_ingredients;
create policy semi_batch_ingredients_write on public.semi_batch_ingredients
  for all using (
    public.is_member(company_id)
    and public.has_role(company_id, array['owner', 'admin'])
    and public.has_active_license(company_id, 'allergeni')
  ) with check (
    public.is_member(company_id)
    and public.has_role(company_id, array['owner', 'admin'])
    and public.has_active_license(company_id, 'allergeni')
  );

revoke all on public.semi_batch_ingredients from anon;
grant select, insert, update, delete on public.semi_batch_ingredients to authenticated;
