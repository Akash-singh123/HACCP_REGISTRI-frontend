// supabase/functions/account/index.ts
// DIRITTI DEGLI INTERESSATI (GDPR artt. 15, 17, 20) E ACCOUNTABILITY DEL CONSENSO (art. 7).
//
// Tre azioni, sempre con JWT utente valido e verifica dell'appartenenza:
//   - account.export : esporta i dati personali dell'utente e, per owner/admin,
//                      i dati dell'azienda attiva, in un unico file JSON.
//   - account.delete : cancella il proprio account. Se l'utente è l'unico membro
//                      di un'azienda, viene cancellata anche l'azienda con tutti
//                      i suoi dati (cascade). Se è l'unico titolare di un'azienda
//                      con altri membri, l'operazione è bloccata: va prima
//                      trasferito il ruolo di titolare.
//   - consent.record : registra lato server la prova della scelta di consenso
//                      (chi ha acconsentito, a quali categorie e quando).
//
// Il client è NON attendibile: il companyId proviene dal JWT/header e ogni
// cancellazione richiede una conferma esplicita digitata ("ELIMINA").

import {
  guard,
  audit,
  auditStrict,
  HttpError,
  json,
  errorResponse,
  corsHeaders,
  type GuardContext,
} from '../_shared/guard.ts';
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.50.3';

/** Conferma testuale richiesta per la cancellazione (evita azioni accidentali). */
const DELETE_CONFIRMATION = 'ELIMINA';

/**
 * Tabelle con colonna `company_id` esportate nell'archivio aziendale.
 * L'elenco include tutte le aree di dominio del gestionale. Tabelle assenti o
 * non accessibili vengono semplicemente saltate (l'export non deve fallire).
 */
const COMPANY_TABLES = [
  'locations',
  'haccp_records',
  'allergen_products',
  'semi_products',
  'semi_product_batches',
  'incoming_foods',
  'blast_chillings',
  'suppliers',
  'cleaning_plan_items',
  'company_equipment',
  'printer_configs',
  'print_jobs',
  'print_agents',
  'pest_plans',
  'pest_areas',
  'pest_floorplans',
  'pest_station_types',
  'pest_products',
  'pest_external_companies',
  'pest_stations',
  'pest_inspections',
  'pest_interventions',
  'pest_anomalies',
  'pest_corrective_actions',
  'pest_schedules',
  'pest_documents',
  'company_invitations',
  'app_settings',
];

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
    if (
      action !== 'account.export' &&
      action !== 'account.delete' &&
      action !== 'consent.record'
    ) {
      throw new HttpError(400, `Azione non supportata: ${action}`, 'bad_action');
    }

    const rateLimit =
      action === 'account.delete'
        ? { limit: 5, windowSeconds: 3600 }
        : action === 'consent.record'
          ? { limit: 30, windowSeconds: 3600 }
          : undefined;

    const ctx = await guard(req, body, { rateLimit });

    if (action === 'account.export') {
      return await handleExport(ctx);
    }
    if (action === 'consent.record') {
      return await handleConsent(ctx, body, req);
    }
    return await handleDelete(ctx, body);
  } catch (err) {
    return errorResponse(err);
  }
});

/** Esporta i dati personali dell'utente e (per owner/admin) i dati aziendali. */
async function handleExport(ctx: GuardContext): Promise<Response> {
  const isPrivileged = ctx.role === 'owner' || ctx.role === 'admin';

  // Dati personali dell'utente richiedente.
  const personal = {
    user_id: ctx.user.id,
    email: ctx.user.email ?? null,
    created_at: ctx.user.created_at ?? null,
    last_sign_in_at: ctx.user.last_sign_in_at ?? null,
    app_metadata: ctx.user.app_metadata ?? {},
  };

  // Appartenenze dell'utente a tutte le aziende (con nome leggibile).
  const { data: memberships } = await ctx.admin
    .from('memberships')
    .select('company_id, role, created_at')
    .eq('user_id', ctx.user.id);

  const companyIds = (memberships ?? []).map((m) => m.company_id as string);
  const nameById = new Map<string, string>();
  if (companyIds.length > 0) {
    const { data: companies } = await ctx.admin
      .from('companies')
      .select('id, name')
      .in('id', companyIds);
    for (const c of companies ?? []) nameById.set(c.id as string, c.name as string);
  }

  const membershipList = (memberships ?? []).map((m) => ({
    company_id: m.company_id,
    company_name: nameById.get(m.company_id as string) ?? null,
    role: m.role,
    since: m.created_at,
  }));

  // Ricevute del consenso registrate lato server (accountability art. 7):
  // fanno parte dei dati personali dell'interessato e vanno esportate.
  const { data: consents } = await ctx.admin
    .from('consent_records')
    .select('version, necessary, analytics, marketing, decided_at, updated_at')
    .eq('user_id', ctx.user.id);

  // Dati dell'azienda attiva: solo per owner/admin (il cliente è titolare del
  // trattamento dei dati aziendali; uno staff non deve poter scaricare tutto).
  let company: Record<string, unknown> | null = null;
  if (isPrivileged) {
    const { data: companyRow } = await ctx.admin
      .from('companies')
      .select('*')
      .eq('id', ctx.companyId)
      .maybeSingle();

    const tables: Record<string, unknown> = {};
    for (const table of COMPANY_TABLES) {
      try {
        const { data, error } = await ctx.admin
          .from(table)
          .select('*')
          .eq('company_id', ctx.companyId);
        tables[table] = error ? { error: error.message } : (data ?? []);
      } catch (err) {
        tables[table] = { error: String((err as Error)?.message ?? err) };
      }
    }

    company = {
      company: companyRow ?? null,
      tables,
    };
  }

  const payload = {
    exported_at: new Date().toISOString(),
    schema_version: 1,
    personal,
    memberships: membershipList,
    consents: consents ?? [],
    company,
  };

  // L'accesso ai dati personali viene tracciato (best-effort: non blocca l'export).
  await audit(ctx, 'account.export', 'user', ctx.user.id, { scope: isPrivileged ? 'company' : 'self' });

  return new Response(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="alimex-dati-${ctx.user.id}.json"`,
    },
  });
}

/** Cancella l'account dell'utente (e le aziende di cui è unico membro). */
async function handleDelete(ctx: GuardContext, body: Record<string, unknown>): Promise<Response> {
  if (String(body.confirm ?? '') !== DELETE_CONFIRMATION) {
    throw new HttpError(400, 'Conferma mancante o errata', 'confirm_required');
  }

  const admin = ctx.admin;

  // Appartenenze dell'utente.
  const { data: memberships, error: memErr } = await admin
    .from('memberships')
    .select('company_id, role')
    .eq('user_id', ctx.user.id);
  if (memErr) throw new HttpError(500, 'Errore lettura appartenenze', 'db_error');

  const companyIds = (memberships ?? []).map((m) => m.company_id as string);

  // Mappa company_id -> elenco membri (per stabilire i casi da bloccare).
  const membersByCompany = new Map<string, { user_id: string; role: string }[]>();
  if (companyIds.length > 0) {
    const { data: allMembers } = await admin
      .from('memberships')
      .select('company_id, user_id, role')
      .in('company_id', companyIds);
    for (const m of allMembers ?? []) {
      const key = m.company_id as string;
      const list = membersByCompany.get(key) ?? [];
      list.push({ user_id: m.user_id as string, role: m.role as string });
      membersByCompany.set(key, list);
    }
  }

  const soleMemberCompanyIds: string[] = [];
  const blockedCompanyIds: string[] = [];

  for (const companyId of companyIds) {
    const members = membersByCompany.get(companyId) ?? [];
    const others = members.filter((m) => m.user_id !== ctx.user.id);
    if (others.length === 0) {
      // L'azienda ha come unico membro l'utente: verrà cancellata con i suoi dati.
      soleMemberCompanyIds.push(companyId);
      continue;
    }
    const self = members.find((m) => m.user_id === ctx.user.id);
    const otherOwners = others.filter((m) => m.role === 'owner');
    // Titolare unico di un'azienda con altri membri: la cancellazione lascerebbe
    // l'azienda senza titolare → va prima trasferito il ruolo.
    if (self?.role === 'owner' && otherOwners.length === 0) {
      blockedCompanyIds.push(companyId);
    }
  }

  if (blockedCompanyIds.length > 0) {
    const { data: blockedCompanies } = await admin
      .from('companies')
      .select('id, name')
      .in('id', blockedCompanyIds);
    const names = (blockedCompanies ?? []).map((c) => c.name as string).filter(Boolean);
    // Traccia comunque il tentativo bloccato (best-effort).
    await audit(ctx, 'account.delete_blocked', 'user', ctx.user.id, {
      companies: blockedCompanyIds,
    });
    throw new HttpError(
      409,
      `Sei l'unico titolare di: ${names.join(', ') || 'una o più aziende'}. ` +
        'Nomina un altro titolare prima di cancellare l\'account.',
      'owner_transfer_required'
    );
  }

  const remainingIds = companyIds.filter((id) => !soleMemberCompanyIds.includes(id));

  // Traccia GARANTITA della cancellazione PRIMA di agire: se l'audit non riesce
  // l'operazione si interrompe senza cancellare nulla (nessuna azione senza traccia).
  await auditStrict(ctx, 'account.delete', 'user', ctx.user.id, {
    companies_deleted: soleMemberCompanyIds,
    memberships_removed: remainingIds.length,
  });

  // 1) Cancella le aziende di cui l'utente è unico membro (cascade su tutti i dati).
  if (soleMemberCompanyIds.length > 0) {
    const { error } = await admin.from('companies').delete().in('id', soleMemberCompanyIds);
    if (error) throw new HttpError(500, 'Errore cancellazione azienda', 'db_error');
  }

  // 2) Rimuove l'appartenenza alle aziende rimanenti.
  if (remainingIds.length > 0) {
    const { error } = await admin
      .from('memberships')
      .delete()
      .eq('user_id', ctx.user.id)
      .in('company_id', remainingIds);
    if (error) throw new HttpError(500, 'Errore rimozione appartenenza', 'db_error');
  }

  // 3) Cancella l'utente di autenticazione (cascade su memberships, push, alerts).
  const { error: delErr } = await admin.auth.admin.deleteUser(ctx.user.id);
  if (delErr) throw new HttpError(500, 'Errore cancellazione account', 'auth_error');

  return json({ ok: true, deleted_companies: soleMemberCompanyIds.length });
}

/** Registra la prova della scelta di consenso (accountability, art. 7 GDPR). */
async function handleConsent(
  ctx: GuardContext,
  body: Record<string, unknown>,
  req: Request
): Promise<Response> {
  const consent = (body.consent ?? {}) as Record<string, unknown>;

  const version = Number(consent.version);
  if (!Number.isInteger(version) || version < 1) {
    throw new HttpError(400, 'Versione del consenso non valida', 'bad_consent');
  }

  // L'ora di ricezione lato server è quella autorevole; `decided_at` è il
  // momento locale della scelta, utile solo come informazione di contesto.
  const decidedAtRaw = Number(consent.decided_at);
  const decidedAt =
    Number.isFinite(decidedAtRaw) && decidedAtRaw > 0
      ? new Date(decidedAtRaw).toISOString()
      : new Date().toISOString();

  const record = {
    user_id: ctx.user.id,
    company_id: ctx.companyId,
    version,
    necessary: true,
    analytics: consent.analytics === true,
    marketing: consent.marketing === true,
    decided_at: decidedAt,
    user_agent: (req.headers.get('user-agent') ?? '').slice(0, 300) || null,
    updated_at: new Date().toISOString(),
  };

  const { error } = await ctx.admin
    .from('consent_records')
    .upsert(record, { onConflict: 'user_id,version' });
  if (error) throw new HttpError(500, 'Errore registrazione consenso', 'db_error');

  return json({ ok: true });
}
