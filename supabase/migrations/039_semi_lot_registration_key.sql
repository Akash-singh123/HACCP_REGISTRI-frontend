-- 039_semi_lot_registration_key.sql
-- INDIVIDUAZIONE UNIVOCA DELLA PRODUZIONE (idempotenza dei replay offline).
--
-- Obiettivo (audit HACCP, punto D1 / B5): impedire che due produzioni DISTINTE
-- collassino nello stesso lotto e che un replay offline SOVRASCRIVA una riga
-- esistente.
--
-- Problema attuale: l'identità dell'upsert è il lotto
-- (`onConflict: company_id, location_id, lot`). Se due dispositivi producono lo
-- stesso semilavorato nello stesso giorno, generano lo stesso lotto e il
-- secondo upsert sovrascrive la riga del primo: in caso di richiamo non è più
-- possibile distinguere le due produzioni (Reg. CE 178/2002, art. 18).
--
-- Soluzione: una chiave di registrazione stabile (`registration_key`) generata
-- la PRIMA volta dal client e riutilizzata identica a ogni replay. L'Edge
-- Function usa questa chiave come identità dell'upsert (idempotenza reale) e
-- risolve le COLLISIONI di lotto aggiungendo un suffisso progressivo (`-2`,
-- `-3`, ...), così ogni produzione resta una riga distinta con un lotto unico.
--
-- Reversibilità: colonna eliminabile con
-- `alter table public.semi_product_batches drop column registration_key;`
-- Nessun dato esistente viene modificato (il backfill assegna una chiave nuova
-- a ciascuna riga storica, che resta invariata negli altri campi).

alter table public.semi_product_batches
  add column if not exists registration_key uuid;

-- Backfill: ogni riga esistente riceve una chiave distinta (le produzioni
-- storiche restano righe distinte, come già lo erano per il lotto unico).
update public.semi_product_batches
  set registration_key = gen_random_uuid()
  where registration_key is null;

-- Idempotenza: una sola riga per (azienda, chiave di registrazione).
create unique index if not exists semi_product_batches_company_regkey_uidx
  on public.semi_product_batches (company_id, registration_key);
