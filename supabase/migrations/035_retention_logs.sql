-- 035_retention_logs.sql
-- CONSERVAZIONE (RETENTION) DEI LOG OPERATIVI — periodo: 365 giorni.
--
-- Perimetrazione del principio di minimizzazione (art. 5.1.e GDPR): i dati che
-- non servono più vengono eliminati automaticamente. Questa migrazione copre i
-- tre registri che, senza limite, crescevano indefinitamente:
--
--   1) alert_reads        -> stato "letto" degli avvisi, per utente.
--   2) alert_dispatch_log -> dedup giornaliero delle push di riepilogo.
--   3) print_jobs         -> storico dei lavori di stampa (ristampe differite).
--
-- Modello: come per error_reports (migrazione 021): una funzione di pulizia
-- (security definer, riservata al backend) + un job pg_cron giornaliero.
--
-- Sicurezza:
--   - le funzioni sono revocate ad anon/authenticated: possono girare solo dallo
--     scheduler o dal service_role (nessun accesso client);
--   - per print_jobs si eliminano SOLO i lavori in stato terminale
--     (sent/confirmed/failed): la coda (queued/sending) non viene mai toccata.

-- =========================================================================
-- 1. FUNZIONI DI PULIZIA (periodo configurabile, default 365 giorni)
-- =========================================================================
-- Stato "letto" degli avvisi: non ha più valore una volta che l'avviso non è più
-- calcolabile (le finestre HACCP sono nell'ordine di giorni/mesi).
create or replace function public.prune_alert_reads(p_keep_days integer default 365)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted integer;
begin
  delete from public.alert_reads
  where read_at < now() - make_interval(days => greatest(coalesce(p_keep_days, 365), 1));
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.prune_alert_reads(integer) from anon;
revoke all on function public.prune_alert_reads(integer) from authenticated;

-- Log del dispatch: serve solo alla dedup giornaliera, quindi è il registro
-- con il minor valore storico e il più sicuro da potare.
create or replace function public.prune_alert_dispatch_log(p_keep_days integer default 365)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted integer;
begin
  delete from public.alert_dispatch_log
  where created_at < now() - make_interval(days => greatest(coalesce(p_keep_days, 365), 1));
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.prune_alert_dispatch_log(integer) from anon;
revoke all on function public.prune_alert_dispatch_log(integer) from authenticated;

-- Storico dei lavori di stampa: viene potato SOLO per i lavori conclusi (inviati,
-- confermati o falliti). I lavori ancora in coda/in invio non vengono mai toccati,
-- così la coda differita resta integra.
create or replace function public.prune_print_jobs(p_keep_days integer default 365)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted integer;
begin
  delete from public.print_jobs
  where status in ('sent', 'confirmed', 'failed')
    and created_at < now() - make_interval(days => greatest(coalesce(p_keep_days, 365), 1));
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.prune_print_jobs(integer) from anon;
revoke all on function public.prune_print_jobs(integer) from authenticated;

-- Wrapper unico invocato dal job: pg_cron esegue un solo statement, quindi
-- accentra qui le tre pulizie con lo stesso periodo di conservazione.
create or replace function public.prune_logs(p_keep_days integer default 365)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.prune_alert_reads(p_keep_days);
  perform public.prune_alert_dispatch_log(p_keep_days);
  perform public.prune_print_jobs(p_keep_days);
end;
$$;

revoke all on function public.prune_logs(integer) from anon;
revoke all on function public.prune_logs(integer) from authenticated;

-- =========================================================================
-- 2. JOB GIORNALIERO DI PULIZIA (best-effort: solo se pg_cron è disponibile)
-- =========================================================================
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      perform cron.unschedule('logs-retention');
    exception when others then
      null; -- job non ancora presente
    end;
    perform cron.schedule(
      'logs-retention',
      '45 3 * * *',
      'select public.prune_logs(365);'
    );
    raise notice 'Job logs-retention schedulato';
  else
    raise notice 'pg_cron assente: retention log da schedulare manualmente';
  end if;
exception when others then
  raise notice 'Schedulazione retention log non completata: %', sqlerrm;
end $$;
