-- 045_nonconformity_details.sql
-- DETTAGLI STRUTTURATI DELLA NON CONFORMITÀ (audit §3, §7).
--
-- Perché: una temperatura fuori limite, un prodotto scaduto o un problema di
-- ricezione devono poter documentare, oltre alla descrizione e all'azione
-- correttiva, anche il PRODOTTO COINVOLTO, la VALUTAZIONE DEL RISCHIO e la
-- DECISIONE SUL PRODOTTO (es. mantenuto, isolato, scartato/distrutto).
-- Sono i passaggi richiesti da una corretta procedura di autocontrollo
-- (Reg. CE 852/2004, art. 5 – analisi dei pericoli e misure di controllo).
--
-- Tutte le colonne sono NULLABLE: nessun dato esistente viene modificato e le
-- non conformità storiche restano valide (i campi risultano "non indicati").
-- Reversibile con DROP COLUMN.

alter table public.nonconformities
  add column if not exists affected_product text;

alter table public.nonconformities
  add column if not exists risk_assessment text;

alter table public.nonconformities
  add column if not exists product_decision text;

comment on column public.nonconformities.affected_product is
  'Prodotto coinvolto nella non conformità (lotto, nome o riferimento).';
comment on column public.nonconformities.risk_assessment is
  'Valutazione del rischio sul prodotto/processo interessato (Reg. CE 852/2004 art. 5).';
comment on column public.nonconformities.product_decision is
  'Decisione sul prodotto: es. mantenuto in osservazione, isolato, scartato/distrutto.';
