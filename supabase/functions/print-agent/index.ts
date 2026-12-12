// supabase/functions/print-agent/index.ts
// Endpoint per il "ponte" di stampa (Print Agent sempre acceso).
//
// Flusso: il telefono accoda il lavoro (printing → jobs.record con data+target);
// il ponte, con il proprio token, preleva i lavori e li invia alla stampante
// fisica, poi conferma l'esito. Così si stampa da QUALSIASI dispositivo,
// iPhone/iPad inclusi, senza esporre la rete locale e senza contenuto misto.
//
// Autenticazione: header `x-agent-token` verificato contro public.print_agents.
// verify_jwt = false (il ponte non è un utente); la RLS è comunque bypassata
// solo dal service_role di questa funzione.

import { adminClient, corsHeaders, HttpError, errorResponse, json } from '../_shared/guard.ts';

const MAX_JOBS = 10;

interface AgentRow {
  id: string;
  company_id: string;
  name: string;
}

async function resolveAgent(admin: ReturnType<typeof adminClient>, req: Request): Promise<AgentRow> {
  const token = (req.headers.get('x-agent-token') ?? '').trim();
  if (!token) throw new HttpError(401, 'Token del ponte mancante', 'no_token');
  const { data, error } = await admin
    .from('print_agents')
    .select('id, company_id, name')
    .eq('token', token)
    .maybeSingle();
  if (error) throw new HttpError(500, 'Errore verifica ponte', 'db_error');
  if (!data) throw new HttpError(401, 'Token del ponte non valido', 'invalid_token');
  return data as AgentRow;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      throw new HttpError(400, 'Body JSON non valido', 'bad_body');
    }

    const action = String(body.action ?? '');
    const admin = adminClient();
    const agent = await resolveAgent(admin, req);

    // Battito: registra che il ponte è vivo (utile in UI per lo stato).
    await admin
      .from('print_agents')
      .update({ last_seen_at: new Date().toISOString() })
      .eq('id', agent.id);

    switch (action) {
      // Il ponte chiede i lavori in attesa per la propria azienda.
      case 'poll': {
        const limit = Math.min(Math.max(Number(body.limit ?? 5) || 5, 1), MAX_JOBS);

        const { data: jobs, error } = await admin
          .from('print_jobs')
          .select('id, target, data, protocol, driver, copies, lotto, created_at')
          .eq('company_id', agent.company_id)
          .eq('status', 'queued')
          .not('data', 'is', null)
          .not('target', 'is', null)
          .order('created_at', { ascending: true })
          .limit(limit);
        if (error) throw new HttpError(500, 'Errore lettura lavori', 'db_error');

        const ids = (jobs ?? []).map((j) => j.id as string);
        let claimed: string[] = [];
        if (ids.length) {
          // "Prenotazione" atomica: solo i lavori ancora 'queued' passano a
          // 'sending'. La select finale restituisce solo quelli prenotati da
          // QUESTA chiamata, evitando che due ponti stampino lo stesso lavoro.
          const { data: moved, error: upErr } = await admin
            .from('print_jobs')
            .update({ status: 'sending', updated_at: new Date().toISOString() })
            .in('id', ids)
            .eq('company_id', agent.company_id)
            .eq('status', 'queued')
            .select('id');
          if (upErr) throw new HttpError(500, 'Errore prenotazione lavori', 'db_error');
          claimed = (moved ?? []).map((r) => r.id as string);
        }

        const out = (jobs ?? []).filter((j) => claimed.includes(j.id as string));
        return json({ agent: agent.name, jobs: out });
      }

      // Il ponte conferma l'esito di un lavoro.
      case 'ack': {
        const id = String(body.id ?? '').trim();
        if (!id) throw new HttpError(400, 'Lavoro non specificato', 'bad_id');
        const ok = body.ok !== false;
        const errorText = ok ? null : (String(body.error ?? '').trim().slice(0, 500) || 'Errore di stampa');

        const { error } = await admin
          .from('print_jobs')
          .update({ status: ok ? 'sent' : 'failed', error: errorText, updated_at: new Date().toISOString() })
          .eq('id', id)
          .eq('company_id', agent.company_id);
        if (error) throw new HttpError(500, 'Errore aggiornamento lavoro', 'db_error');
        return json({ ok: true });
      }

      default:
        throw new HttpError(400, 'Azione non riconosciuta', 'unknown_action');
    }
  } catch (err) {
    return errorResponse(err);
  }
});
