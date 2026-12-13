-- 033_print_deferred_queue.sql
-- Coda di stampa differita ("salva e metti in coda").
--
-- Consente di accodare un'etichetta da un dispositivo (es. iPhone) e stamparla
-- più tardi da un altro (es. Android) con la stampante configurata: così chi non
-- vuole configurare la stampa sul proprio telefono si limita ad accodare.
--
-- Il lavoro resta in print_jobs con status='queued' e deferred=true e conserva
-- SOLO il payload dell'etichetta (nessun byte raster): i byte sono rigenerati al
-- momento della stampa, quindi la coda non occupa memoria inutile.
--
-- La colonna distingue questi lavori da quelli del "Ponte di stampa" (anch'essi
-- 'queued' ma con target/data e stampante assegnata).

alter table public.print_jobs
  add column if not exists deferred boolean not null default false;

create index if not exists print_jobs_deferred_idx
  on public.print_jobs (company_id, deferred, status, created_at);
