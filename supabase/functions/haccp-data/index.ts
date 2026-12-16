// supabase/functions/haccp-data/index.ts
// Dati di dominio dell'applicazione (registri HACCP, materie prime, modelli semilavorati).
// Il client è NON attendibile: isolamento per azienda e licenza verificati qui.

import { guard, audit, json, errorResponse, HttpError, corsHeaders, type GuardContext } from '../_shared/guard.ts';
import {
  loadLocations,
  pickLocationId,
  resolveLocationId,
  optionalLocationId,
  type LocationLite,
} from '../_shared/locations.ts';
import { sanitizeAllergens } from '../_shared/allergens.ts';

const MAX_NOTES = 2000;

/**
 * Verifica l'ordine cronologico di due date ISO (YYYY-MM-DD).
 * Ritorna `true` se una delle due è assente o se `later` NON precede `earlier`.
 * Il confronto lessicografico è corretto per date in formato ISO.
 * Serve a impedire registrazioni incoerenti (es. scadenza prima della
 * produzione), come richiesto dalla correttezza delle registrazioni di
 * autocontrollo (Reg. CE 852/2004, art. 5).
 */
function isDateOrderValid(earlier: unknown, later: unknown): boolean {
  const a = earlier ? String(earlier).slice(0, 10) : '';
  const b = later ? String(later).slice(0, 10) : '';
  if (!a || !b) return true;
  return b >= a;
}

/** Legge un UUID valido da un valore arbitrario, altrimenti `null`. */
function readUuid(value: unknown): string | null {
  const s = typeof value === 'string' ? value.trim() : '';
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) ? s : null;
}

/**
 * Tipo di data riportata in etichetta (audit etichette). Distingue il termine
 * perentorio ("da consumarsi entro", Reg. UE 1169/2011 art. 9(1)(f)) dal
 * termine minimo di conservazione ("da consumarsi preferibilmente entro",
 * art. 9(1)(g)) e dal termine interno di utilizzo adottato dall'azienda:
 * sono concetti distinti e non intercambiabili. Un valore non riconosciuto
 * viene scartato (diventa `null`) invece di essere scritto in modo arbitrario.
 */
function readDateType(value: unknown): 'use_by' | 'best_before' | 'internal' | null {
  const s = typeof value === 'string' ? value.trim() : '';
  return s === 'use_by' || s === 'best_before' || s === 'internal' ? s : null;
}

/**
 * Nome visualizzato dell'operatore, usato per l'attribuzione delle firme
 * (audit D8). È uno SNAPSHOT al momento della registrazione: se l'utente cambia
 * in seguito il nome del profilo, il registro storico resta attribuito a chi lo
 * ha realmente firmato. Ripiega sull'email se i metadati non hanno un nome.
 */
function actorName(user: GuardContext['user']): string | null {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const candidate =
    (meta.full_name as string) ?? (meta.name as string) ?? (meta.display_name as string) ?? null;
  const name = String(candidate ?? user.email ?? '').trim();
  return name ? name.slice(0, 200) : null;
}


async function assertFeature(ctx: GuardContext, feature: string): Promise<void> {
  const { data, error } = await ctx.admin
    .from('licenses')
    .select('status, features, current_period_end')
    .eq('company_id', ctx.companyId)
    .maybeSingle();
  if (error) throw new HttpError(500, 'Errore verifica licenza', 'license_error');

  const active =
    data &&
    ['trialing', 'active'].includes(data.status) &&
    (!data.current_period_end || new Date(data.current_period_end) > new Date()) &&
    ((data.features as string[]) ?? []).includes(feature);

  if (!active) throw new HttpError(402, 'Licenza non attiva per questa funzionalità', 'license_inactive');
}

function requireWrite(ctx: GuardContext, roles: string[] = ['owner', 'admin', 'staff']): void {
  if (!roles.includes(ctx.role)) {
    throw new HttpError(403, 'Permessi insufficienti per questa operazione', 'forbidden_role');
  }
}

/**
 * Verifica che l'utente sia un amministratore di piattaforma (gestore).
 * La generazione massiva dei registri è riservata a questo ruolo: il controllo
 * è ripetuto qui perché il client è considerato non attendibile.
 */
async function requirePlatformAdmin(ctx: GuardContext): Promise<void> {
  const { data, error } = await ctx.admin
    .from('platform_admins')
    .select('user_id')
    .eq('user_id', ctx.user.id)
    .maybeSingle();
  if (error) throw new HttpError(500, 'Errore verifica permessi', 'db_error');
  if (!data) throw new HttpError(403, 'Generazione automatica riservata al gestore', 'not_platform_admin');
}

interface RecordRow {
  record_date: string;
  location_id: string;
  temperatures: unknown;
  cleaning: unknown;
  cleaning_plan: unknown;
  notes: string | null;
  signature: string | null;
  created_at: string;
  updated_at: string | null;
  created_by: string | null;
  updated_by: string | null;
  signed_by: string | null;
  signed_by_name: string | null;
  signed_at: string | null;
}

/** Colonne lette/scritte per il registro giornaliero (evita stringhe divergenti). */
const RECORD_COLUMNS =
  'record_date, location_id, temperatures, cleaning, cleaning_plan, notes, signature, created_at, updated_at, created_by, updated_by, signed_by, signed_by_name, signed_at';

function mapRecord(r: RecordRow) {
  return {
    id: `haccp_${r.record_date}`,
    date: r.record_date,
    // Sede a cui appartiene il registro: con più sedi l'identità è (sede, data).
    locationId: r.location_id,
    temperatures: r.temperatures,
    cleaning: r.cleaning,
    // Esito della checklist guidata del piano di sanificazione (assente nei
    // registri storici, che restano leggibili).
    cleaningPlan: Array.isArray(r.cleaning_plan) ? r.cleaning_plan : [],
    notes: r.notes ?? '',
    signature: r.signature ?? '',
    // Attribuzione all'operatore (audit D8): conferma elettronica collegata
    // all'account, NON firma elettronica qualificata (eIDAS).
    createdBy: r.created_by ?? null,
    updatedBy: r.updated_by ?? null,
    signedBy: r.signed_by ?? null,
    signedByName: r.signed_by_name ?? null,
    signedAt: r.signed_at ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at ?? r.created_at,
  };
}

/** Riga del versionario dei registri (snapshot precedente a modifica/delete). */
interface VersionRow {
  id: string;
  record_date: string;
  location_id: string | null;
  change_kind: string;
  changed_by: string | null;
  version_at: string;
  temperatures: unknown;
  cleaning: unknown;
  cleaning_plan: unknown;
  notes: string | null;
  created_by: string | null;
  updated_by: string | null;
  signed_by: string | null;
  signed_by_name: string | null;
  signed_at: string | null;
  record_created_at: string | null;
  record_updated_at: string | null;
}

/** Colonne lette per la cronologia dei registri (senza la firma base64). */
const VERSION_COLUMNS =
  'id, record_date, location_id, change_kind, changed_by, version_at, temperatures, cleaning, cleaning_plan, notes, created_by, updated_by, signed_by, signed_by_name, signed_at, record_created_at, record_updated_at';

function mapVersion(r: VersionRow) {
  return {
    id: r.id,
    date: r.record_date,
    locationId: r.location_id,
    // 'update' = sovrascrittura di un registro esistente; 'delete' = rimozione.
    changeKind: r.change_kind === 'delete' ? 'delete' : 'update',
    changedBy: r.changed_by ?? null,
    versionAt: r.version_at,
    temperatures: r.temperatures,
    cleaning: r.cleaning,
    cleaningPlan: Array.isArray(r.cleaning_plan) ? r.cleaning_plan : [],
    notes: r.notes ?? '',
    createdBy: r.created_by ?? null,
    updatedBy: r.updated_by ?? null,
    signedBy: r.signed_by ?? null,
    signedByName: r.signed_by_name ?? null,
    signedAt: r.signed_at ?? null,
    createdAt: r.record_created_at,
    updatedAt: r.record_updated_at ?? r.record_created_at,
  };
}

interface BatchRow {
  id: string;
  product_name: string;
  lot: string | null;
  produced_on: string | null;
  expiry_date: string | null;
  quantity_initial: number | null;
  quantity_remaining: number | null;
  unit: string | null;
  category: string | null;
  date_type: string | null;
  storage_condition: string | null;
  ingredients: unknown;
  notes: string | null;
  status: string;
  archived_at: string | null;
  discarded_at: string | null;
  created_at: string;
}

function mapBatch(r: BatchRow) {
  return {
    id: r.id,
    prodotto: r.product_name,
    lotto: r.lot ?? '',
    dataProduzione: r.produced_on ?? '',
    dataScadenza: r.expiry_date ?? '',
    quantitaIniziale: r.quantity_initial ?? null,
    quantitaResidua: r.quantity_remaining ?? null,
    unita: r.unit ?? '',
    categoria: r.category ?? '',
    tipoData: (r.date_type ?? null) as 'use_by' | 'best_before' | 'internal' | null,
    conservazione: r.storage_condition ?? '',
    ingredienti: Array.isArray(r.ingredients) ? r.ingredients : [],
    note: r.notes ?? '',
    stato: (r.status ?? 'active') as 'active' | 'archived' | 'discarded',
    archiviatoIl: r.archived_at ?? null,
    scartatoIl: r.discarded_at ?? null,
    createdAt: r.created_at ? new Date(r.created_at).getTime() : 0,
  };
}

const BATCH_COLUMNS =
  'id, product_name, lot, produced_on, expiry_date, quantity_initial, quantity_remaining, unit, category, date_type, storage_condition, ingredients, notes, status, archived_at, discarded_at, created_at';

interface IncomingRow {
  id: string;
  name: string;
  lot: string | null;
  purchase_date: string | null;
  expiry_date: string | null;
  supplier: string | null;
  quantity_initial: number | null;
  quantity_remaining: number | null;
  unit: string | null;
  category: string | null;
  status: string | null;
  archived_at: string | null;
  discarded_at: string | null;
  created_at: string | null;
}

function mapIncoming(r: IncomingRow) {
  return {
    id: r.id,
    nome: r.name,
    lotto: r.lot ?? '',
    dataAcquisto: r.purchase_date ?? '',
    dataScadenza: r.expiry_date ?? '',
    fornitore: r.supplier ?? '',
    quantita: r.quantity_initial ?? null,
    quantitaResidua: r.quantity_remaining ?? null,
    unita: r.unit ?? '',
    categoria: r.category ?? '',
    stato: (r.status ?? 'active') as 'active' | 'archived' | 'discarded',
    archiviatoIl: r.archived_at ?? null,
    scartatoIl: r.discarded_at ?? null,
    createdAt: r.created_at ? new Date(r.created_at).getTime() : 0,
  };
}

/**
 * True se la data ISO (YYYY-MM-DD) è precedente a oggi. Usata per BLOCCARE il
 * consumo di lotti scaduti: il client non è attendibile, il controllo è ripetuto
 * qui con la stessa semantica del modulo puro condiviso `consumption`.
 */
function isPastDate(value: string | null | undefined): boolean {
  if (!value) return false;
  const today = new Date().toISOString().slice(0, 10);
  return String(value).slice(0, 10) < today;
}

/** Legge e valida la quantità consumata dal body della richiesta. */
function readConsumed(body: Record<string, unknown>): number {
  const consumed = Number(body.consumed);
  if (!Number.isFinite(consumed) || consumed <= 0) {
    throw new HttpError(400, 'Quantità consumata non valida', 'bad_qty');
  }
  return consumed;
}

/**
 * Applica la logica di consumo su una scorta senza scrivere: BLOCCA lotti
 * scaduti o non attivi e quantità non tracciata o eccedente. Ritorna la nuova
 * quantità residua (arrotondata) e segnala se la scorta si esaurisce.
 * I codici di errore sono allineati a `ConsumptionBlock` del client.
 */
function computeConsumption(
  row: { expiry_date: string | null; status: string | null; quantity_initial: number | null; quantity_remaining: number | null },
  consumed: number,
): { remaining: number; empties: boolean } {
  if ((row.status ?? 'active') !== 'active') {
    throw new HttpError(
      409,
      'Il lotto non è attivo: ripristinalo prima di registrarne il consumo',
      'lot_not_active',
    );
  }
  if (isPastDate(row.expiry_date)) {
    throw new HttpError(
      409,
      'Lotto scaduto: non può essere utilizzato. Registra lo scarto per smaltirlo.',
      'lot_expired',
    );
  }
  const available = row.quantity_remaining ?? row.quantity_initial;
  if (available == null) {
    throw new HttpError(
      409,
      'Quantità non tracciata: aggiorna la voce per registrare il consumo',
      'qty_not_tracked',
    );
  }
  if (consumed > Number(available)) {
    throw new HttpError(400, 'La quantità consumata supera la residua disponibile', 'qty_exceeds');
  }
  const remaining = Math.round((Number(available) - consumed) * 1e6) / 1e6;
  return { remaining, empties: remaining <= 0 };
}

/**
 * Azione del registro di archiviazione corrispondente allo stato di
 * destinazione. Usata per tracciare in modo uniforme archiviazioni, scarti e
 * ripristini (audit trail consultabile con l'azione 'stock.audit').
 */
function stockStatusAction(stato: string): string {
  if (stato === 'archived') return 'stock.archive.manual';
  if (stato === 'discarded') return 'stock.discard.manual';
  if (stato === 'active') return 'stock.restore.manual';
  return 'stock.update';
}


/**
 * Scrive in blocco un elenco di registri giornalieri per l'azienda indicata.
 * L'upsert è idempotente sulla chiave (azienda, data). Ritorna il numero di righe.
 */
async function bulkUpsertRecords(ctx: GuardContext, list: Record<string, unknown>[]): Promise<number> {
  if (!list.length) return 0;
  if (list.length > 500) throw new HttpError(400, 'Troppi registri in una sola richiesta', 'too_many');

  // Le sedi sono poche: caricate una sola volta, la sede di ciascun registro
  // viene risolta in memoria (indicata dal client oppure predefinita).
  const locations = await loadLocations(ctx);

  const now = new Date().toISOString();
  const actor = ctx.user.id;
  const signer = actorName(ctx.user);
  const rows: Record<string, unknown>[] = [];
  for (const item of list) {
    const date = String(item.date ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new HttpError(400, `Data non valida: ${date}`, 'bad_date');
    }
    const signature = item.signature ? String(item.signature) : null;
    rows.push({
      company_id: ctx.companyId,
      location_id: pickLocationId(locations, item.locationId),
      type: 'daily',
      title: `Registro ${date}`,
      record_date: date,
      temperatures: item.temperatures ?? null,
      cleaning: item.cleaning ?? null,
      cleaning_plan: readCleaningChecks(item.cleaningPlan),
      notes: item.notes ? String(item.notes).slice(0, MAX_NOTES) : null,
      signature,
      // Attribuzione all'operatore (audit D8).
      updated_by: actor,
      ...(signature ? { signed_by: actor, signed_by_name: signer, signed_at: now } : {}),
      updated_at: now,
    });
  }

  const { error } = await ctx.admin
    .from('haccp_records')
    .upsert(rows, { onConflict: 'company_id,location_id,record_date' });
  if (error) throw new HttpError(500, 'Errore salvataggio registri', 'db_error');
  return rows.length;
}

/** Ingrediente risolto verso un lotto di materia prima esistente. */
interface IngredientLink {
  name: string;
  lot: string | null;
  /** Id del lotto di materia prima collegato (NULL se non tracciato). */
  foodId: string | null;
}

/**
 * Valida e risolve gli ingredienti di una produzione verso i lotti di materia
 * prima registrati dall'azienda (audit D2). Un lotto indicato ma inesistente
 * interrompe la registrazione con `400 unknown_ingredient_lot`: senza questo
 * controllo un semilavorato potrebbe riferirsi a una materia prima mai
 * registrata, spezzando la catena di rintracciabilità (Reg. CE 178/2002,
 * art. 18). Gli ingredienti senza lotto (es. acqua) restano collegati solo per
 * nome.
 */
async function resolveIngredientLinks(
  ctx: GuardContext,
  ingredienti: unknown[]
): Promise<IngredientLink[]> {
  const links: IngredientLink[] = [];
  for (const raw of ingredienti) {
    const ing = (raw ?? {}) as Record<string, unknown>;
    const name = String(ing.nome ?? '').trim();
    if (!name) continue;
    const lot = String(ing.lotto ?? '').trim();
    if (!lot) {
      links.push({ name: name.slice(0, 200), lot: null, foodId: null });
      continue;
    }
    const { data, error } = await ctx.admin
      .from('incoming_foods')
      .select('id')
      .eq('company_id', ctx.companyId)
      .eq('name', name)
      .eq('lot', lot)
      .limit(1)
      .maybeSingle();
    if (error) throw new HttpError(500, 'Errore verifica ingredienti', 'db_error');
    if (!data) {
      throw new HttpError(
        400,
        `Lotto "${lot}" non registrato per "${name}"`,
        'unknown_ingredient_lot',
      );
    }
    links.push({ name: name.slice(0, 200), lot: lot.slice(0, 120), foodId: data.id as string });
  }
  return links;
}

/**
 * Inserisce il lotto garantendo l'unicità di `(azienda, sede, lotto)`.
 *
 * Se il lotto richiesto è già occupato da un'ALTRA produzione, riprova con un
 * suffisso progressivo (`LOTTO2`, `LOTTO3`, ...). L'indice unico del database
 * garantisce che due scritture concorrenti non ottengano mai lo stesso lotto:
 * è così risolto il rischio che due produzioni distinte collassino in un unico
 * lotto (Reg. CE 178/2002, art. 18).
 *
 * Un conflitto sulla CHIAVE DI REGISTRAZIONE (richiesta concorrente della
 * STESSA produzione) restituisce invece la riga già presente, mantenendo
 * l'idempotenza del replay.
 */
async function insertBatchWithUniqueLot(
  ctx: GuardContext,
  base: Record<string, unknown>,
  lotRequested: string,
  registrationKey: string
): Promise<{ data: BatchRow | null; error: unknown }> {
  const MAX_ATTEMPTS = 50;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    // Ai tentativi successivi verifica se la STESSA produzione (stessa chiave)
    // è nel frattempo comparsa: in tal caso è quella la riga da restituire.
    if (attempt > 0) {
      const { data: concurrent } = await ctx.admin
        .from('semi_product_batches')
        .select(BATCH_COLUMNS)
        .eq('company_id', ctx.companyId)
        .eq('registration_key', registrationKey)
        .maybeSingle();
      if (concurrent) return { data: concurrent as BatchRow, error: null };
    }

    const lot = attempt === 0 ? lotRequested : `${lotRequested}${attempt + 1}`;
    const { data, error } = await ctx.admin
      .from('semi_product_batches')
      .insert({ ...base, lot })
      .select(BATCH_COLUMNS)
      .single();
    if (!error && data) return { data: data as BatchRow, error: null };

    const code = (error as { code?: string } | null)?.code;
    const message = String((error as { message?: string } | null)?.message ?? '');
    if (code === '23505') {
      // Chiave di registrazione duplicata: recupera la riga concorrente.
      if (message.includes('regkey') || message.includes('registration_key')) {
        const { data: existing } = await ctx.admin
          .from('semi_product_batches')
          .select(BATCH_COLUMNS)
          .eq('company_id', ctx.companyId)
          .eq('registration_key', registrationKey)
          .maybeSingle();
        if (existing) return { data: existing as BatchRow, error: null };
      }
      // Lotto duplicato: prova il suffisso successivo.
      continue;
    }
    return { data: null, error };
  }
  return { data: null, error: new Error('Impossibile assegnare un lotto univoco') };
}

// ─────────────────────────────────────────────────────────────────────────
// ABBATTIMENTI TERMICI
// Registro del raffreddamento rapido (abbattimento positivo e surgelamento).
// Esito e durata sono calcolati QUI, non nel client: così un dispositivo non
// attendibile non può dichiarare conforme un ciclo che non lo è.
// ─────────────────────────────────────────────────────────────────────────

type BlastKind = 'abbattimento' | 'surgelamento';

/** Soglia di riferimento e tempo massimo per ciascun tipo di trattamento. */
const BLAST_DEFAULTS: Record<BlastKind, { targetTemp: number; maxMinutes: number }> = {
  abbattimento: { targetTemp: 10, maxMinutes: 120 },
  surgelamento: { targetTemp: -18, maxMinutes: 240 },
};

/** Temperatura minima richiesta in partenza: il cibo deve essere ben cotto. */
const BLAST_START_MIN_TEMP = 65;

const BLAST_COLUMNS =
  'id, location_id, product_name, lot, kind, started_at, ended_at, start_temp, end_temp, target_temp, max_minutes, duration_minutes, equipment, operator, outcome, notes, signature, created_at';

interface BlastRow {
  id: string;
  location_id: string;
  product_name: string;
  lot: string | null;
  kind: string;
  started_at: string;
  ended_at: string | null;
  start_temp: number | null;
  end_temp: number | null;
  target_temp: number;
  max_minutes: number;
  duration_minutes: number | null;
  equipment: string | null;
  operator: string | null;
  outcome: string;
  notes: string | null;
  signature: string | null;
  created_at: string;
}

function mapBlast(r: BlastRow) {
  return {
    id: r.id,
    locationId: r.location_id,
    prodotto: r.product_name,
    lotto: r.lot ?? '',
    tipo: (r.kind ?? 'abbattimento') as BlastKind,
    iniziatoIl: r.started_at,
    terminatoIl: r.ended_at ?? null,
    temperaturaIniziale: r.start_temp ?? null,
    temperaturaFinale: r.end_temp ?? null,
    temperaturaObiettivo: Number(r.target_temp),
    minutiMassimi: Number(r.max_minutes),
    durataMinuti: r.duration_minutes ?? null,
    attrezzatura: r.equipment ?? '',
    operatore: r.operator ?? '',
    esito: (r.outcome ?? 'in_corso') as 'in_corso' | 'conforme' | 'non_conforme',
    note: r.notes ?? '',
    firma: r.signature ?? '',
    createdAt: r.created_at ? new Date(r.created_at).getTime() : 0,
  };
}

/**
 * Valuta un ciclo di abbattimento: calcola la durata e l'esito. Resta
 * "in_corso" finché mancano l'orario di fine o la temperatura finale. È
 * conforme se la partenza è >= +65 °C, la temperatura finale ha raggiunto la
 * soglia e il tempo non ha superato il massimo consentito.
 */
function evaluateBlast(input: {
  startedAt: number;
  endedAt: number | null;
  startTemp: number | null;
  endTemp: number | null;
  targetTemp: number;
  maxMinutes: number;
}): { durationMinutes: number | null; outcome: 'in_corso' | 'conforme' | 'non_conforme' } {
  if (input.endedAt == null || input.endTemp == null) {
    return { durationMinutes: null, outcome: 'in_corso' };
  }
  const durationMinutes = Math.max(0, Math.round((input.endedAt - input.startedAt) / 60000));
  const startOk = input.startTemp != null && input.startTemp >= BLAST_START_MIN_TEMP;
  const endOk = input.endTemp <= input.targetTemp;
  const timeOk = durationMinutes <= input.maxMinutes;
  return { durationMinutes, outcome: startOk && endOk && timeOk ? 'conforme' : 'non_conforme' };
}

/** Legge e valida una temperatura dal body (null se assente). */
function readBlastTemp(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new HttpError(400, 'Temperatura non valida', 'bad_temp');
  if (n < -60 || n > 120) throw new HttpError(400, 'Temperatura fuori intervallo', 'temp_range');
  return n;
}

// ─────────────────────────────────────────────────────────────────────────
// ANAGRAFICA FORNITORI
// Elenco strutturato dei fornitori dell'azienda, collegato agli alimenti in
// ingresso (tracciabilità di filiera). CRUD semplice per azienda.
// ─────────────────────────────────────────────────────────────────────────

const SUPPLIER_COLUMNS =
  'id, name, category, vat, address, phone, email, contact_person, notes, created_at';

interface SupplierRow {
  id: string;
  name: string;
  category: string | null;
  vat: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  contact_person: string | null;
  notes: string | null;
  created_at: string;
}

function mapSupplier(r: SupplierRow) {
  return {
    id: r.id,
    nome: r.name,
    categoria: r.category ?? '',
    partitaIva: r.vat ?? '',
    indirizzo: r.address ?? '',
    telefono: r.phone ?? '',
    email: r.email ?? '',
    referente: r.contact_person ?? '',
    note: r.notes ?? '',
    createdAt: r.created_at ? new Date(r.created_at).getTime() : 0,
  };
}

/** Legge e normalizza un campo testuale opzionale (null se vuoto). */
function readOptionalText(value: unknown, max: number): string | null {
  const s = value === undefined || value === null ? '' : String(value).trim();
  return s ? s.slice(0, max) : null;
}

// ─────────────────────────────────────────────────────────────────────────
// PIANO DI SANIFICAZIONE
// Anagrafica configurabile delle attività di pulizia/sanificazione, base della
// checklist giornaliera guidata nel registro HACCP.
// ─────────────────────────────────────────────────────────────────────────

const CLEANING_PLAN_COLUMNS =
  'id, area, activity, frequency, product, dosage, responsible, notes, position, created_at';

const CLEANING_FREQUENCIES = [
  'giornaliera',
  'settimanale',
  'quindicinale',
  'mensile',
  'trimestrale',
  'semestrale',
  'annuale',
] as const;
type CleaningFrequency = (typeof CLEANING_FREQUENCIES)[number];

interface CleaningPlanRow {
  id: string;
  area: string;
  activity: string;
  frequency: string;
  product: string | null;
  dosage: string | null;
  responsible: string | null;
  notes: string | null;
  position: number | null;
  created_at: string;
}

function mapCleaningPlanItem(r: CleaningPlanRow) {
  return {
    id: r.id,
    area: r.area,
    activity: r.activity,
    frequency: r.frequency,
    product: r.product ?? '',
    dosage: r.dosage ?? '',
    responsible: r.responsible ?? '',
    notes: r.notes ?? '',
    position: r.position ?? 0,
    createdAt: r.created_at ? new Date(r.created_at).getTime() : 0,
  };
}

/** Legge e valida la frequenza; in assenza ripiega su 'giornaliera'. */
function readCleaningFrequency(value: unknown): CleaningFrequency {
  const s = String(value ?? '').trim();
  return (CLEANING_FREQUENCIES as readonly string[]).includes(s)
    ? (s as CleaningFrequency)
    : 'giornaliera';
}

/**
 * Legge e normalizza l'esito della checklist guidata salvato nel registro.
 * Accetta solo un array di voci con i campi attesi: il dispositivo non può
 * iniettare dati arbitrari nel jsonb del registro.
 * `justification` documenta la motivazione di un'attività non eseguita (D5) e
 * viene valorizzata solo in quel caso.
 */
function readCleaningChecks(
  value: unknown,
): Array<{ itemId: string; area: string; activity: string; done: boolean; justification: string | null }> | null {
  if (!Array.isArray(value)) return null;
  const items = value.slice(0, 500).map((raw) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const done = r.done === true;
    const justification = String(r.justification ?? '').trim().slice(0, 300);
    return {
      itemId: String(r.itemId ?? '').slice(0, 64),
      area: String(r.area ?? '').slice(0, 120),
      activity: String(r.activity ?? '').slice(0, 200),
      done,
      // La motivazione ha senso solo per un'attività non eseguita.
      justification: !done && justification ? justification : null,
    };
  });
  return items;
}

// ─────────────────────────────────────────────────────────────────────────
// SEDI (MULTI-SEDE)
// Anagrafica delle sedi dell'azienda. I registri HACCP e gli abbattimenti sono
// legati a una sede: l'identità del registro giornaliero è (sede, data).
// ─────────────────────────────────────────────────────────────────────────

const LOCATION_COLUMNS = 'id, name, address, city, notes, position, is_default, created_at';

interface LocationRow {
  id: string;
  name: string;
  address: string | null;
  city: string | null;
  notes: string | null;
  position: number | null;
  is_default: boolean;
  created_at: string;
}

function mapLocation(r: LocationRow) {
  return {
    id: r.id,
    nome: r.name,
    indirizzo: r.address ?? '',
    citta: r.city ?? '',
    note: r.notes ?? '',
    posizione: r.position ?? 0,
    predefinita: r.is_default === true,
    createdAt: r.created_at ? new Date(r.created_at).getTime() : 0,
  };
}

// ─────────────────────────────────────────────────────────────────────────
// NON CONFORMITÀ E AZIONI CORRETTIVE (audit D4/B8)
// Registro centrale: una temperatura fuori limite o una sanificazione non
// eseguita genera una voce strutturata con azione correttiva e verifica di
// efficacia (Reg. CE 852/2004, art. 5; Reg. UE 2021/382). La generazione
// automatica è idempotente grazie a (sede, origine, riferimento).
// ─────────────────────────────────────────────────────────────────────────

const NC_COLUMNS =
  'id, location_id, source, severity, title, description, detected_on, status, corrective_action, verification, affected_product, risk_assessment, product_decision, source_ref, created_by, updated_by, closed_by, closed_at, created_at, updated_at';

const NC_SOURCES = ['temperature', 'cleaning', 'expiry', 'allergen', 'receiving', 'blast', 'pest', 'manual'] as const;
const NC_SEVERITIES = ['low', 'medium', 'high'] as const;
const NC_STATUSES = ['open', 'in_progress', 'closed'] as const;

type NcSource = (typeof NC_SOURCES)[number];
type NcSeverity = (typeof NC_SEVERITIES)[number];
type NcStatus = (typeof NC_STATUSES)[number];

interface NcRow {
  id: string;
  location_id: string | null;
  source: string;
  severity: string;
  title: string;
  description: string | null;
  detected_on: string | null;
  status: string;
  corrective_action: string | null;
  verification: string | null;
  affected_product: string | null;
  risk_assessment: string | null;
  product_decision: string | null;
  source_ref: string | null;
  created_by: string | null;
  updated_by: string | null;
  closed_by: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapNc(r: NcRow) {
  return {
    id: r.id,
    locationId: r.location_id,
    source: r.source,
    severity: r.severity,
    title: r.title,
    description: r.description ?? '',
    detectedOn: r.detected_on,
    status: r.status,
    correctiveAction: r.corrective_action ?? '',
    verification: r.verification ?? '',
    affectedProduct: r.affected_product ?? '',
    riskAssessment: r.risk_assessment ?? '',
    productDecision: r.product_decision ?? '',
    sourceRef: r.source_ref,
    createdBy: r.created_by,
    updatedBy: r.updated_by,
    closedBy: r.closed_by,
    closedAt: r.closed_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** Normalizza l'origine dell'evento; sconosciuta -> 'manual'. */
function readSource(value: unknown): NcSource {
  const s = String(value ?? '').trim().toLowerCase();
  return (NC_SOURCES as readonly string[]).includes(s) ? (s as NcSource) : 'manual';
}

/** Normalizza la gravità; sconosciuta -> 'medium'. */
function readSeverity(value: unknown): NcSeverity {
  const s = String(value ?? '').trim().toLowerCase();
  return (NC_SEVERITIES as readonly string[]).includes(s) ? (s as NcSeverity) : 'medium';
}

/** Normalizza lo stato; sconosciuto -> 'open'. */
function readStatus(value: unknown): NcStatus {
  const s = String(value ?? '').trim().toLowerCase();
  return (NC_STATUSES as readonly string[]).includes(s) ? (s as NcStatus) : 'open';
}

/** Data ISO (YYYY-MM-DD) valida o null. */
function readIsoDate(value: unknown): string | null {
  const s = String(value ?? '').trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

// ── Controllo ricevimento merci (audit D3 / B7) ────────────────────────────

const RECEIVING_OUTCOMES = ['accettato', 'accettato_con_riserva', 'respinto'] as const;
type ReceivingOutcome = (typeof RECEIVING_OUTCOMES)[number];

/** Normalizza l'esito del controllo di ricevimento; assente/non valido -> null. */
function readReceivingOutcome(value: unknown): ReceivingOutcome | null {
  const s = String(value ?? '').trim().toLowerCase();
  return (RECEIVING_OUTCOMES as readonly string[]).includes(s) ? (s as ReceivingOutcome) : null;
}

/** Riga materia prima rilevante per la non conformità di ricevimento. */
interface ReceivingFoodRow {
  id: string;
  location_id: string | null;
  name: string;
  lot: string | null;
  supplier: string | null;
  purchase_date: string | null;
}

/**
 * Crea o aggiorna la non conformità collegata a un ricevimento NON conforme
 * (accettato con riserva / respinto), secondo il Reg. (CE) 852/2004, art. 5.
 * Idempotente su (azienda, origine, riferimento): una voce già CHIUSA non
 * viene riaperta, così la cronologia resta immutabile.
 */
async function syncReceivingNonconformity(
  ctx: GuardContext,
  food: ReceivingFoodRow,
  outcome: ReceivingOutcome,
  extra: { temp: number | null; intact: boolean | null; notes: string | null },
): Promise<void> {
  if (outcome === 'accettato') return;

  const severity: NcSeverity = outcome === 'respinto' ? 'high' : 'medium';
  const label = outcome === 'respinto' ? 'Ricevimento respinto' : 'Ricevimento accettato con riserva';
  const title = `${label} – ${food.name}`.slice(0, 200);
  const details: string[] = [];
  if (food.lot) details.push(`Lotto ${food.lot}`);
  if (food.supplier) details.push(`Fornitore ${food.supplier}`);
  if (extra.temp !== null) details.push(`Temperatura di trasporto ${extra.temp} °C`);
  if (extra.intact === false) details.push('Confezione o mezzo di trasporto non integro');
  if (extra.notes) details.push(extra.notes);
  const description = details.join('. ').slice(0, MAX_NOTES) || null;
  const sourceRef = `incoming:${food.id}`;
  const detectedOn = readIsoDate(food.purchase_date) ?? readIsoDate(new Date().toISOString());
  const actor = ctx.user.id;

  const { data: existing, error: findErr } = await ctx.admin
    .from('nonconformities')
    .select('id, status')
    .eq('company_id', ctx.companyId)
    .eq('source', 'receiving')
    .eq('source_ref', sourceRef)
    .maybeSingle();
  if (findErr) throw new HttpError(500, 'Errore verifica non conformità', 'db_error');

  if (existing) {
    if ((existing as { status: string }).status === 'closed') return;
    const { error } = await ctx.admin
      .from('nonconformities')
      .update({ severity, title, description, detected_on: detectedOn, updated_by: actor })
      .eq('company_id', ctx.companyId)
      .eq('id', (existing as { id: string }).id);
    if (error) throw new HttpError(500, 'Errore aggiornamento non conformità', 'db_error');
    return;
  }

  const { error: insertErr } = await ctx.admin.from('nonconformities').insert({
    company_id: ctx.companyId,
    location_id: food.location_id,
    source: 'receiving',
    severity,
    title,
    description,
    detected_on: detectedOn,
    status: 'open',
    source_ref: sourceRef,
    created_by: actor,
    updated_by: actor,
  });
  if (insertErr) throw new HttpError(500, 'Errore generazione non conformità', 'db_error');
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
    const ctx = await guard(req, body, { rateLimit: { limit: 120, windowSeconds: 60 } });

    switch (action) {
      // ------------------------------------------------------------ RECORDS
      case 'records.list': {
        await assertFeature(ctx, 'haccp');
        // I registri sono letti per una specifica sede (quella attiva nel
        // client); in assenza di indicazione vale la sede predefinita.
        const locationId = await resolveLocationId(ctx, body.locationId);
        const { data, error } = await ctx.admin
          .from('haccp_records')
          .select(RECORD_COLUMNS)
          .eq('company_id', ctx.companyId)
          .eq('location_id', locationId)
          .not('record_date', 'is', null)
          .order('record_date', { ascending: true });
        if (error) throw new HttpError(500, 'Errore lettura registri', 'db_error');
        return json({ records: (data ?? []).map((r) => mapRecord(r as RecordRow)) });
      }

      // Cronologia (versioning) dei registri: gli snapshot precedenti a ogni
      // modifica o eliminazione, così da rendere tracciabili le correzioni.
      case 'records.versions': {
        await assertFeature(ctx, 'haccp');
        const locationId = await resolveLocationId(ctx, body.locationId);
        const limit = Math.min(Math.max(Number(body.limit) || 100, 1), 500);
        let query = ctx.admin
          .from('haccp_record_versions')
          .select(VERSION_COLUMNS)
          .eq('company_id', ctx.companyId)
          .eq('location_id', locationId);
        const date = typeof body.date === 'string' ? body.date.trim() : '';
        if (/^\d{4}-\d{2}-\d{2}$/.test(date)) query = query.eq('record_date', date);
        const { data, error } = await query
          .order('version_at', { ascending: false })
          .limit(limit);
        if (error) throw new HttpError(500, 'Errore lettura storico registri', 'db_error');
        return json({ versions: (data ?? []).map((r) => mapVersion(r as VersionRow)) });
      }

      case 'records.upsert': {
        await assertFeature(ctx, 'haccp');
        requireWrite(ctx);

        const date = String(body.date ?? '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          throw new HttpError(400, 'Data non valida', 'bad_date');
        }
        const notes = body.notes === undefined ? null : String(body.notes).slice(0, MAX_NOTES);
        const signature = body.signature ? String(body.signature) : null;
        const locationId = await resolveLocationId(ctx, body.locationId);
        const now = new Date().toISOString();
        const actor = ctx.user.id;

        const { data, error } = await ctx.admin
          .from('haccp_records')
          .upsert(
            {
              company_id: ctx.companyId,
              location_id: locationId,
              type: 'daily',
              title: `Registro ${date}`,
              record_date: date,
              temperatures: body.temperatures ?? null,
              cleaning: body.cleaning ?? null,
              cleaning_plan: readCleaningChecks(body.cleaningPlan),
              notes,
              signature,
              // Attribuzione all'operatore (audit D8): chi ha scritto e, se
              // presente, chi ha firmato. `created_by` è gestito dal trigger DB.
              updated_by: actor,
              ...(signature
                ? { signed_by: actor, signed_by_name: actorName(ctx.user), signed_at: now }
                : {}),
              updated_at: now,
            },
            { onConflict: 'company_id,location_id,record_date' }
          )
          .select(RECORD_COLUMNS)
          .single();
        if (error) throw new HttpError(500, 'Errore salvataggio registro', 'db_error');
        await audit(ctx, 'record.upsert', 'haccp_records', date);
        return json({ record: mapRecord(data as RecordRow) });
      }

      case 'records.upsertMany': {
        await assertFeature(ctx, 'haccp');
        requireWrite(ctx);

        const list = Array.isArray(body.records) ? (body.records as Record<string, unknown>[]) : [];
        const saved = await bulkUpsertRecords(ctx, list);
        if (saved) await audit(ctx, 'record.upsertMany', 'haccp_records', String(saved));
        return json({ saved });
      }

      // Generazione massiva dei registri: riservata al gestore dell'applicazione.
      // A differenza di records.upsertMany (usata anche dalla sincronizzazione
      // offline dei registri giornalieri) questa azione richiede i privilegi di
      // amministratore di piattaforma, verificati qui e non solo nel client.
      case 'records.generateRange': {
        await assertFeature(ctx, 'haccp');
        await requirePlatformAdmin(ctx);

        const list = Array.isArray(body.records) ? (body.records as Record<string, unknown>[]) : [];
        const saved = await bulkUpsertRecords(ctx, list);
        if (saved) await audit(ctx, 'record.generateRange', 'haccp_records', String(saved));
        return json({ saved });
      }

      case 'records.deleteByDate': {
        await assertFeature(ctx, 'haccp');
        requireWrite(ctx, ['owner', 'admin', 'staff']);
        const date = String(body.date ?? '');
        // Senza sede indicata l'eliminazione vale su tutte le sedi.
        const locationId = await optionalLocationId(ctx, body.locationId);
        const base = ctx.admin
          .from('haccp_records')
          .delete()
          .eq('company_id', ctx.companyId)
          .eq('record_date', date);
        const { error } = await (locationId ? base.eq('location_id', locationId) : base);
        if (error) throw new HttpError(500, 'Errore eliminazione registro', 'db_error');
        await audit(ctx, 'record.delete', 'haccp_records', date);
        return json({ ok: true });
      }

      case 'records.deleteByMonth': {
        await assertFeature(ctx, 'haccp');
        requireWrite(ctx, ['owner', 'admin']);
        const year = Number(body.year);
        const month = Number(body.month);
        if (!year || !month || month < 1 || month > 12) throw new HttpError(400, 'Periodo non valido', 'bad_period');

        const start = `${year}-${String(month).padStart(2, '0')}-01`;
        const endDate = new Date(year, month, 1);
        const end = `${endDate.getFullYear()}-${String(endDate.getMonth() + 1).padStart(2, '0')}-01`;

        const locationId = await optionalLocationId(ctx, body.locationId);
        const base = ctx.admin
          .from('haccp_records')
          .delete()
          .eq('company_id', ctx.companyId)
          .gte('record_date', start)
          .lt('record_date', end);
        const { error } = await (locationId ? base.eq('location_id', locationId) : base);
        if (error) throw new HttpError(500, 'Errore eliminazione registri', 'db_error');
        await audit(ctx, 'record.deleteMonth', 'haccp_records', `${year}-${month}`);
        return json({ ok: true });
      }

      case 'records.deleteAll': {
        await assertFeature(ctx, 'haccp');
        requireWrite(ctx, ['owner', 'admin']);
        // Senza sede indicata l'azzeramento vale su tutte le sedi.
        const locationId = await optionalLocationId(ctx, body.locationId);
        const base = ctx.admin.from('haccp_records').delete().eq('company_id', ctx.companyId);
        const { error } = await (locationId ? base.eq('location_id', locationId) : base);
        if (error) throw new HttpError(500, 'Errore eliminazione registri', 'db_error');
        await audit(ctx, 'record.deleteAll', 'haccp_records');
        return json({ ok: true });
      }

      // --------------------------------------------------------------- SEDI
      // Anagrafica delle sedi (multi-sede): i registri e gli abbattimenti sono
      // organizzati per sede. L'id può essere generato dal client, così una sede
      // creata offline mantiene un identificativo stabile.
      case 'locations.list': {
        await assertFeature(ctx, 'haccp');
        const { data, error } = await ctx.admin
          .from('locations')
          .select(LOCATION_COLUMNS)
          .eq('company_id', ctx.companyId)
          .order('is_default', { ascending: false })
          .order('position', { ascending: true })
          .order('created_at', { ascending: true });
        if (error) throw new HttpError(500, 'Errore lettura sedi', 'db_error');
        return json({ items: (data ?? []).map((r) => mapLocation(r as LocationRow)) });
      }

      case 'locations.upsert': {
        await assertFeature(ctx, 'haccp');
        requireWrite(ctx, ['owner', 'admin']);

        const nome = String(body.nome ?? '').trim().slice(0, 120);
        if (!nome) throw new HttpError(400, 'Il nome della sede è obbligatorio', 'bad_name');

        const positionRaw = Number(body.posizione);
        const fields = {
          name: nome,
          address: readOptionalText(body.indirizzo, 200),
          city: readOptionalText(body.citta, 120),
          notes: body.note ? String(body.note).slice(0, MAX_NOTES) : null,
          position: Number.isFinite(positionRaw) ? Math.trunc(positionRaw) : 0,
          updated_at: new Date().toISOString(),
        };

        // L'id può essere generato dal client, così una sede creata offline
        // mantiene un identificativo stabile (i registri vi fanno riferimento).
        // Se l'id esiste già si aggiorna, altrimenti si crea.
        const id = body.id ? String(body.id) : '';
        if (id) {
          const { data: existing, error: findErr } = await ctx.admin
            .from('locations')
            .select('id')
            .eq('company_id', ctx.companyId)
            .eq('id', id)
            .maybeSingle();
          if (findErr) throw new HttpError(500, 'Errore verifica sede', 'db_error');

          if (existing) {
            const { data, error } = await ctx.admin
              .from('locations')
              .update(fields)
              .eq('company_id', ctx.companyId)
              .eq('id', id)
              .select(LOCATION_COLUMNS)
              .single();
            if (error) throw new HttpError(500, 'Errore aggiornamento sede', 'db_error');
            await audit(ctx, 'location.update', 'locations', id);
            return json({ item: mapLocation(data as LocationRow) });
          }
        }

        // Nuova sede: la prima diventa quella predefinita dell'azienda.
        const { count } = await ctx.admin
          .from('locations')
          .select('id', { count: 'exact', head: true })
          .eq('company_id', ctx.companyId);
        const row: Record<string, unknown> = {
          company_id: ctx.companyId,
          ...fields,
          is_default: (count ?? 0) === 0,
        };
        if (id) row.id = id;

        const { data, error } = await ctx.admin
          .from('locations')
          .insert(row)
          .select(LOCATION_COLUMNS)
          .single();
        if (error) throw new HttpError(500, 'Errore creazione sede', 'db_error');
        await audit(ctx, 'location.create', 'locations', (data as LocationRow).id);
        return json({ item: mapLocation(data as LocationRow) });
      }

      case 'locations.delete': {
        await assertFeature(ctx, 'haccp');
        requireWrite(ctx, ['owner', 'admin']);

        const id = String(body.id ?? '');
        if (!id) throw new HttpError(400, 'Sede non specificata', 'bad_id');

        const { data: existing, error: findErr } = await ctx.admin
          .from('locations')
          .select('id, is_default')
          .eq('company_id', ctx.companyId)
          .eq('id', id)
          .maybeSingle();
        if (findErr) throw new HttpError(500, 'Errore verifica sede', 'db_error');
        if (!existing) throw new HttpError(404, 'Sede non trovata', 'not_found');
        if (existing.is_default) {
          throw new HttpError(409, 'La sede predefinita non può essere eliminata', 'default_location');
        }

        // Registri, abbattimenti, scorte e schede allergeni sono documenti HACCP:
        // una sede che ne contiene non può essere eliminata (vincolo
        // ON DELETE RESTRICT e controllo esplicito per un messaggio chiaro).
        const countFor = (table: string) =>
          ctx.admin
            .from(table)
            .select('id', { count: 'exact', head: true })
            .eq('company_id', ctx.companyId)
            .eq('location_id', id);
        const [records, blasts, incoming, semi, allergens] = await Promise.all([
          countFor('haccp_records'),
          countFor('blast_chillings'),
          countFor('incoming_foods'),
          countFor('semi_product_batches'),
          countFor('allergen_products'),
        ]);
        const inUse =
          (records.count ?? 0) +
          (blasts.count ?? 0) +
          (incoming.count ?? 0) +
          (semi.count ?? 0) +
          (allergens.count ?? 0);
        if (inUse > 0) {
          throw new HttpError(
            409,
            'La sede contiene registri, scorte o prodotti e non può essere eliminata',
            'location_in_use',
          );
        }

        const { error } = await ctx.admin
          .from('locations')
          .delete()
          .eq('company_id', ctx.companyId)
          .eq('id', id);
        if (error) throw new HttpError(500, 'Errore eliminazione sede', 'db_error');
        await audit(ctx, 'location.delete', 'locations', id);
        return json({ ok: true });
      }

      // ----------------------------------------------------------- INCOMING
      case 'incoming.list': {
        await assertFeature(ctx, 'allergeni');
        // Le scorte sono lette per la sede attiva; in assenza di indicazione
        // vale la sede predefinita (aziende a sede unica invariate).
        const locationId = await resolveLocationId(ctx, body.locationId);
        const { data, error } = await ctx.admin
          .from('incoming_foods')
          .select('id, name, lot, purchase_date, expiry_date, supplier, quantity_initial, quantity_remaining, unit, category, status, archived_at, discarded_at, created_at, allergens, receiving_temp, receiving_intact, receiving_outcome, receiving_notes')
          .eq('company_id', ctx.companyId)
          .eq('location_id', locationId)
          .order('purchase_date', { ascending: true });
        if (error) throw new HttpError(500, 'Errore lettura materie prime', 'db_error');
        return json({
          items: (data ?? []).map((r) => ({
            id: r.id,
            nome: r.name,
            lotto: r.lot ?? '',
            dataAcquisto: r.purchase_date ?? '',
            dataScadenza: r.expiry_date ?? '',
            fornitore: r.supplier ?? '',
            quantita: r.quantity_initial ?? null,
            quantitaResidua: r.quantity_remaining ?? null,
            unita: r.unit ?? '',
            categoria: r.category ?? '',
            stato: (r.status ?? 'active') as 'active' | 'archived' | 'discarded',
            archiviatoIl: r.archived_at ?? null,
            scartatoIl: r.discarded_at ?? null,
            allergeni: Array.isArray(r.allergens) ? r.allergens : [],
            receivingTemp: r.receiving_temp ?? null,
            receivingIntact: r.receiving_intact ?? null,
            receivingOutcome: r.receiving_outcome ?? null,
            receivingNotes: r.receiving_notes ?? '',
            createdAt: r.created_at ? new Date(r.created_at).getTime() : 0,
          })),
        });
      }

      case 'incoming.upsert': {
        await assertFeature(ctx, 'allergeni');
        requireWrite(ctx);
        const nome = String(body.nome ?? '').trim();
        if (!nome) throw new HttpError(400, 'Il nome è obbligatorio', 'bad_name');
        // Coerenza cronologica: la scadenza non può precedere l'acquisto.
        if (!isDateOrderValid(body.dataAcquisto, body.dataScadenza)) {
          throw new HttpError(
            400,
            'La data di scadenza non può precedere la data di acquisto',
            'bad_dates',
          );
        }

        const numOrNull = (v: unknown): number | null => {
          if (v === null || v === undefined || v === '') return null;
          const n = Number(v);
          return Number.isFinite(n) ? n : null;
        };

        const quantita = numOrNull(body.quantita);
        const quantitaResidua = numOrNull(body.quantitaResidua);

        // Controllo di ricevimento (audit D3): esito, temperatura di trasporto,
        // integrità e note. Se valorizzato, registra chi ha effettuato il check.
        const receivingOutcome = readReceivingOutcome(body.receivingOutcome);
        const receivingTemp = numOrNull(body.receivingTemp);
        const receivingIntact = typeof body.receivingIntact === 'boolean' ? body.receivingIntact : null;
        const receivingNotes = body.receivingNotes ? String(body.receivingNotes).slice(0, MAX_NOTES) : null;

        // Allergeni della materia prima (audit D6): alimentano la derivazione
        // automatica degli allergeni delle preparazioni. Se il campo non è
        // inviato (client storici), gli allergeni esistenti restano invariati.
        const hasAllergens = Array.isArray(body.allergeni);

        const payload: Record<string, unknown> = {
          company_id: ctx.companyId,
          name: nome.slice(0, 200),
          lot: body.lotto ? String(body.lotto).slice(0, 100) : null,
          purchase_date: body.dataAcquisto ? String(body.dataAcquisto) : null,
          expiry_date: body.dataScadenza ? String(body.dataScadenza) : null,
          supplier: body.fornitore ? String(body.fornitore).slice(0, 200) : null,
          quantity_initial: quantita,
          // Se non specificata, la quantità residua parte dal valore iniziale.
          quantity_remaining: quantitaResidua ?? quantita,
          unit: body.unita ? String(body.unita).slice(0, 20) : null,
          category: body.categoria ? String(body.categoria).slice(0, 80) : null,
          receiving_outcome: receivingOutcome,
          receiving_temp: receivingTemp,
          receiving_intact: receivingIntact,
          receiving_notes: receivingNotes,
          receiving_checked_at: receivingOutcome ? new Date().toISOString() : null,
          receiving_checked_by: receivingOutcome ? ctx.user.id : null,
          updated_at: new Date().toISOString(),
        };
        if (hasAllergens) payload.allergens = sanitizeAllergens(body.allergeni);

        const stato = String(body.stato ?? '');
        if (stato === 'active' || stato === 'archived' || stato === 'discarded') {
          payload.status = stato;
          payload.archived_at = stato === 'archived' ? new Date().toISOString() : null;
          payload.discarded_at = stato === 'discarded' ? new Date().toISOString() : null;
        }

        if (body.id) {
          const { data, error } = await ctx.admin
            .from('incoming_foods')
            .update(payload)
            .eq('id', String(body.id))
            .eq('company_id', ctx.companyId)
            .select('id, location_id, name, lot, supplier, purchase_date')
            .maybeSingle();
          if (error) throw new HttpError(500, 'Errore aggiornamento', 'db_error');
          if (!data) throw new HttpError(404, 'Voce non trovata', 'not_found');
          await audit(ctx, 'incoming.update', 'incoming_foods', String(body.id));
          if (receivingOutcome) {
            await syncReceivingNonconformity(ctx, data as ReceivingFoodRow, receivingOutcome, {
              temp: receivingTemp,
              intact: receivingIntact,
              notes: receivingNotes,
            });
          }
          return json({ id: data.id });
        }

        const locationId = await resolveLocationId(ctx, body.locationId);
        const { data, error } = await ctx.admin
          .from('incoming_foods')
          .insert({ ...payload, location_id: locationId })
          .select('id, location_id, name, lot, supplier, purchase_date')
          .single();
        if (error) throw new HttpError(500, 'Errore creazione', 'db_error');
        await audit(ctx, 'incoming.create', 'incoming_foods', data.id);
        if (receivingOutcome) {
          await syncReceivingNonconformity(ctx, data as ReceivingFoodRow, receivingOutcome, {
            temp: receivingTemp,
            intact: receivingIntact,
            notes: receivingNotes,
          });
        }
        return json({ id: data.id });
      }

      // Cambio di stato del ciclo di vita SENZA cancellare la riga:
      // 'active' | 'archived' (storico) | 'discarded' (scartato). Preserva la
      // tracciabilità richiesta dalla normativa HACCP.
      case 'incoming.setStatus': {
        await assertFeature(ctx, 'allergeni');
        requireWrite(ctx);
        const id = String(body.id ?? '');
        const stato = String(body.stato ?? '');
        if (!id) throw new HttpError(400, 'Voce non specificata', 'bad_id');
        if (!['active', 'archived', 'discarded'].includes(stato)) {
          throw new HttpError(400, 'Stato non valido', 'bad_status');
        }
        const now = new Date().toISOString();
        const { data, error } = await ctx.admin
          .from('incoming_foods')
          .update({
            status: stato,
            archived_at: stato === 'archived' ? now : null,
            discarded_at: stato === 'discarded' ? now : null,
            updated_at: now,
          })
          .eq('id', id)
          .eq('company_id', ctx.companyId)
          .select('id, name, lot')
          .maybeSingle();
        if (error) throw new HttpError(500, 'Errore aggiornamento stato', 'db_error');
        if (!data) throw new HttpError(404, 'Voce non trovata', 'not_found');
        const voce = data as { id: string; name: string; lot: string | null };
        // Audit trail: archiviazione/scarto/ripristino con autore e motivo.
        await audit(ctx, stockStatusAction(stato), 'incoming_foods', id, {
          source: 'user',
          kind: 'incoming',
          status: stato,
          reason: 'manual',
          label: voce.name,
          lot: voce.lot,
        });
        return json({ id: voce.id, stato });
      }

      // Il comando di eliminazione NON cancella la riga: la degrada ad
      // ARCHIVIAZIONE logica (status='archived'). L'immutabilità e la
      // rintracciabilità della materia prima sono richieste dal Reg. (CE)
      // 178/2002, art. 18: la scorta esce dalle viste operative ma resta
      // consultabile nello storico.
      case 'incoming.delete': {
        await assertFeature(ctx, 'allergeni');
        requireWrite(ctx);
        const id = String(body.id ?? '');
        if (!id) throw new HttpError(400, 'Voce non specificata', 'bad_id');
        const now = new Date().toISOString();
        const { data, error } = await ctx.admin
          .from('incoming_foods')
          .update({ status: 'archived', archived_at: now, updated_at: now })
          .eq('id', id)
          .eq('company_id', ctx.companyId)
          .select('id, name, lot')
          .maybeSingle();
        if (error) throw new HttpError(500, 'Errore archiviazione', 'db_error');
        if (!data) throw new HttpError(404, 'Voce non trovata', 'not_found');
        const voce = data as { id: string; name: string; lot: string | null };
        await audit(ctx, 'incoming.archive', 'incoming_foods', id, {
          source: 'user',
          kind: 'incoming',
          status: 'archived',
          reason: 'soft_delete',
          label: voce.name,
          lot: voce.lot,
        });
        return json({ ok: true, id: voce.id, stato: 'archived' });
      }

      // Consumo residuo di una materia prima: riduce `quantity_remaining` senza
      // mai cancellare la riga. BLOCCA i lotti scaduti o non attivi e le quantità
      // non tracciate o eccedenti (stessa semantica del modulo `consumption`).
      case 'incoming.consume': {
        await assertFeature(ctx, 'allergeni');
        requireWrite(ctx);
        const id = String(body.id ?? '');
        if (!id) throw new HttpError(400, 'Voce non specificata', 'bad_id');

        const { data: row, error } = await ctx.admin
          .from('incoming_foods')
          .select('id, name, lot, expiry_date, status, quantity_initial, quantity_remaining')
          .eq('id', id)
          .eq('company_id', ctx.companyId)
          .maybeSingle();
        if (error) throw new HttpError(500, 'Errore lettura materia prima', 'db_error');
        if (!row) throw new HttpError(404, 'Voce non trovata', 'not_found');

        const consumed = readConsumed(body);
        const { remaining, empties } = computeConsumption(row, consumed);

        const now = new Date().toISOString();
        const archiveIfEmpty = body.archiveIfEmpty !== false;
        const patch: Record<string, unknown> = { quantity_remaining: remaining, updated_at: now };
        if (archiveIfEmpty && empties) {
          patch.status = 'archived';
          patch.archived_at = now;
        }

        const { data, error: upErr } = await ctx.admin
          .from('incoming_foods')
          .update(patch)
          .eq('id', id)
          .eq('company_id', ctx.companyId)
          .select('id, status, quantity_remaining')
          .maybeSingle();
        if (upErr) throw new HttpError(500, 'Errore aggiornamento consumo', 'db_error');
        if (!data) throw new HttpError(404, 'Voce non trovata', 'not_found');
        await audit(ctx, 'stock.consume', 'incoming_foods', id, {
          source: 'user',
          kind: 'incoming',
          consumed,
          remaining,
          label: row.name,
          lot: row.lot,
        });
        // Se il consumo esaurisce la scorta e la archivia, lo si traccia a parte.
        if (archiveIfEmpty && empties) {
          await audit(ctx, 'stock.archive.consumed', 'incoming_foods', id, {
            source: 'user',
            kind: 'incoming',
            reason: 'consumed',
            label: row.name,
            lot: row.lot,
          });
        }
        return json({
          id: data.id,
          quantitaResidua: data.quantity_remaining ?? remaining,
          stato: (data.status ?? 'active') as 'active' | 'archived' | 'discarded',
        });
      }

      // --------------------------------------------------------------- SEMI
      case 'semi.get': {
        await assertFeature(ctx, 'allergeni');
        const { data, error } = await ctx.admin
          .from('app_settings')
          .select('data')
          .eq('company_id', ctx.companyId)
          .eq('key', 'semi_products')
          .maybeSingle();
        if (error) throw new HttpError(500, 'Errore lettura modelli', 'db_error');
        const payload = (data?.data ?? {}) as { templates?: unknown; categories?: unknown };
        return json({
          templates: Array.isArray(payload.templates) ? payload.templates : null,
          categories: Array.isArray(payload.categories) ? payload.categories : null,
        });
      }

      case 'semi.save': {
        await assertFeature(ctx, 'allergeni');
        requireWrite(ctx);
        const templates = Array.isArray(body.templates) ? body.templates : [];
        const categories = Array.isArray(body.categories) ? body.categories : [];
        const { error } = await ctx.admin
          .from('app_settings')
          .upsert(
            {
              company_id: ctx.companyId,
              key: 'semi_products',
              data: { templates, categories },
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'company_id,key' }
          );
        if (error) throw new HttpError(500, 'Errore salvataggio modelli', 'db_error');
        await audit(ctx, 'semi.save', 'app_settings', 'semi_products');
        return json({ ok: true });
      }

      // ------------------------------------------------ SEMI: LOTTI DI PRODUZIONE
      // Ogni produzione registrata è una riga tracciabile (scadenze, avvisi,
      // archiviazione). Il CSV su Storage resta il documento ufficiale.
      case 'semi.batches.list': {
        await assertFeature(ctx, 'allergeni');
        // I lotti sono letti per la sede attiva; in assenza di indicazione vale
        // la sede predefinita.
        const locationId = await resolveLocationId(ctx, body.locationId);
        const { data, error } = await ctx.admin
          .from('semi_product_batches')
          .select(BATCH_COLUMNS)
          .eq('company_id', ctx.companyId)
          .eq('location_id', locationId)
          .order('produced_on', { ascending: false })
          .order('created_at', { ascending: false });
        if (error) throw new HttpError(500, 'Errore lettura lotti semilavorati', 'db_error');
        return json({ items: (data ?? []).map((r) => mapBatch(r as BatchRow)) });
      }

      case 'semi.batches.upsert': {
        await assertFeature(ctx, 'allergeni');
        requireWrite(ctx);

        const prodotto = String(body.prodotto ?? '').trim();
        const lotto = String(body.lotto ?? '').trim();
        if (!prodotto) throw new HttpError(400, 'Il prodotto è obbligatorio', 'bad_product');
        if (!lotto) throw new HttpError(400, 'Il lotto è obbligatorio', 'bad_lot');
        // Coerenza cronologica: la scadenza non può precedere la produzione.
        if (!isDateOrderValid(body.dataProduzione, body.dataScadenza)) {
          throw new HttpError(
            400,
            'La data di scadenza non può precedere la data di produzione',
            'bad_dates',
          );
        }

        const numOrNull = (v: unknown): number | null => {
          if (v === null || v === undefined || v === '') return null;
          const n = Number(v);
          return Number.isFinite(n) ? n : null;
        };
        const quantitaIniziale = numOrNull(body.quantitaIniziale);
        const quantitaResidua = numOrNull(body.quantitaResidua);

        const locationId = await resolveLocationId(ctx, body.locationId);

        // Chiave di registrazione STABILE: identifica la PRODUZIONE e rende
        // idempotente il replay offline (stessa produzione -> stessa riga).
        // È il client a generarla e a riutilizzarla identica; se assente (client
        // precedente) ne viene generata una, così ogni richiesta resta una
        // produzione distinta invece di sovrascrivere un lotto esistente.
        const registrationKey = readUuid(body.registrationKey) ?? crypto.randomUUID();

        // Replay idempotente: la produzione è già stata registrata.
        const { data: already, error: alreadyErr } = await ctx.admin
          .from('semi_product_batches')
          .select(BATCH_COLUMNS)
          .eq('company_id', ctx.companyId)
          .eq('registration_key', registrationKey)
          .maybeSingle();
        if (alreadyErr) throw new HttpError(500, 'Errore salvataggio lotto semilavorato', 'db_error');
        if (already) return json({ item: mapBatch(already as BatchRow) });

        // Validazione ingredienti (audit D2): ogni lotto indicato deve esistere
        // tra le materie prime dell'azienda. Il client non è attendibile: il
        // vincolo è imposto qui, non solo nella UI.
        const ingredienti = Array.isArray(body.ingredienti) ? body.ingredienti : [];
        const links = await resolveIngredientLinks(ctx, ingredienti);

        const base: Record<string, unknown> = {
          company_id: ctx.companyId,
          location_id: locationId,
          product_name: prodotto.slice(0, 200),
          produced_on: body.dataProduzione ? String(body.dataProduzione) : null,
          expiry_date: body.dataScadenza ? String(body.dataScadenza) : null,
          date_type: readDateType(body.tipoData),
          storage_condition: body.conservazione
            ? String(body.conservazione).slice(0, 120)
            : null,
          quantity_initial: quantitaIniziale,
          quantity_remaining: quantitaResidua ?? quantitaIniziale,
          unit: body.unita ? String(body.unita).slice(0, 20) : null,
          category: body.categoria ? String(body.categoria).slice(0, 80) : null,
          ingredients: ingredienti,
          notes: body.note ? String(body.note).slice(0, MAX_NOTES) : null,
          registration_key: registrationKey,
          updated_at: new Date().toISOString(),
        };

        // Inserimento con risoluzione ATOMICA delle collisioni di lotto.
        const { data, error } = await insertBatchWithUniqueLot(
          ctx,
          base,
          lotto.slice(0, 120),
          registrationKey,
        );
        if (error || !data) throw new HttpError(500, 'Errore salvataggio lotto semilavorato', 'db_error');
        const row = data as BatchRow;

        // Collegamento ingredienti -> lotti di materia prima (audit D2).
        await ctx.admin.from('semi_batch_ingredients').delete().eq('batch_id', row.id);
        if (links.length) {
          await ctx.admin.from('semi_batch_ingredients').insert(
            links.map((l) => ({
              company_id: ctx.companyId,
              batch_id: row.id,
              ingredient_name: l.name,
              lot: l.lot,
              incoming_food_id: l.foodId,
            })),
          );
        }

        await audit(ctx, 'semi.batch.upsert', 'semi_product_batches', row.id);
        return json({ item: mapBatch(row) });
      }

      // Consumo (riduzione quantità residua) e scarto: nessuna cancellazione.
      case 'semi.batches.update': {
        await assertFeature(ctx, 'allergeni');
        requireWrite(ctx);
        const id = String(body.id ?? '');
        if (!id) throw new HttpError(400, 'Lotto non specificato', 'bad_id');

        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        if (body.quantitaResidua !== undefined) {
          const n = Number(body.quantitaResidua);
          if (!Number.isFinite(n) || n < 0) throw new HttpError(400, 'Quantità residua non valida', 'bad_qty');
          patch.quantity_remaining = n;
        }
        if (body.note !== undefined) {
          patch.notes = body.note ? String(body.note).slice(0, MAX_NOTES) : null;
        }
        const stato = String(body.stato ?? '');
        if (stato === 'active' || stato === 'archived' || stato === 'discarded') {
          const now = new Date().toISOString();
          patch.status = stato;
          patch.archived_at = stato === 'archived' ? now : null;
          patch.discarded_at = stato === 'discarded' ? now : null;
        }

        const { data, error } = await ctx.admin
          .from('semi_product_batches')
          .update(patch)
          .eq('id', id)
          .eq('company_id', ctx.companyId)
          .select(BATCH_COLUMNS)
          .maybeSingle();
        if (error) throw new HttpError(500, 'Errore aggiornamento lotto', 'db_error');
        if (!data) throw new HttpError(404, 'Lotto non trovato', 'not_found');
        const lotto = data as BatchRow;
        // Audit trail: archiviazioni, scarti e ripristini tracciati con motivo.
        await audit(
          ctx,
          stato ? stockStatusAction(stato) : 'semi.batch.update',
          'semi_product_batches',
          id,
          {
            source: 'user',
            kind: 'semi',
            ...(stato ? { status: stato, reason: 'manual' } : {}),
            label: lotto.product_name,
            lot: lotto.lot,
          },
        );
        return json({ item: mapBatch(lotto) });
      }

      // Consumo residuo di un lotto semilavorato: riduce `quantity_remaining`
      // senza cancellare la riga e BLOCCA i lotti scaduti o non attivi.
      case 'semi.batches.consume': {
        await assertFeature(ctx, 'allergeni');
        requireWrite(ctx);
        const id = String(body.id ?? '');
        if (!id) throw new HttpError(400, 'Lotto non specificato', 'bad_id');

        const { data: row, error } = await ctx.admin
          .from('semi_product_batches')
          .select('id, product_name, lot, expiry_date, status, quantity_initial, quantity_remaining')
          .eq('id', id)
          .eq('company_id', ctx.companyId)
          .maybeSingle();
        if (error) throw new HttpError(500, 'Errore lettura lotto', 'db_error');
        if (!row) throw new HttpError(404, 'Lotto non trovato', 'not_found');

        const consumed = readConsumed(body);
        const { remaining, empties } = computeConsumption(row, consumed);

        const now = new Date().toISOString();
        const archiveIfEmpty = body.archiveIfEmpty !== false;
        const patch: Record<string, unknown> = { quantity_remaining: remaining, updated_at: now };
        if (body.note !== undefined) {
          patch.notes = body.note ? String(body.note).slice(0, MAX_NOTES) : null;
        }
        if (archiveIfEmpty && empties) {
          patch.status = 'archived';
          patch.archived_at = now;
        }

        const { data, error: upErr } = await ctx.admin
          .from('semi_product_batches')
          .update(patch)
          .eq('id', id)
          .eq('company_id', ctx.companyId)
          .select(BATCH_COLUMNS)
          .maybeSingle();
        if (upErr) throw new HttpError(500, 'Errore aggiornamento consumo lotto', 'db_error');
        if (!data) throw new HttpError(404, 'Lotto non trovato', 'not_found');
        await audit(ctx, 'stock.consume', 'semi_product_batches', id, {
          source: 'user',
          kind: 'semi',
          consumed,
          remaining,
          label: row.product_name,
          lot: row.lot,
        });
        // Se il consumo esaurisce il lotto e lo archivia, lo si traccia a parte.
        if (archiveIfEmpty && empties) {
          await audit(ctx, 'stock.archive.consumed', 'semi_product_batches', id, {
            source: 'user',
            kind: 'semi',
            reason: 'consumed',
            label: row.product_name,
            lot: row.lot,
          });
        }
        return json({ item: mapBatch(data as BatchRow) });
      }

      // ------------------------------------------------------------ EQUIPMENT
      // Attrezzature di conservazione personalizzabili (frigoriferi/congelatori).
      case 'equipment.list': {
        await assertFeature(ctx, 'haccp');
        const { data, error } = await ctx.admin
          .from('company_equipment')
          .select('id, kind, name, position')
          .eq('company_id', ctx.companyId)
          .order('kind', { ascending: true }) // 'freezer' prima di 'fridge'
          .order('position', { ascending: true })
          .order('created_at', { ascending: true });
        if (error) throw new HttpError(500, 'Errore lettura attrezzature', 'db_error');
        return json({ equipment: data ?? [] });
      }

      case 'equipment.upsert': {
        await assertFeature(ctx, 'haccp');
        requireWrite(ctx);

        const kind = String(body.kind ?? '');
        if (kind !== 'freezer' && kind !== 'fridge') {
          throw new HttpError(400, 'Tipo attrezzatura non valido', 'bad_kind');
        }
        const name = String(body.name ?? '').trim().slice(0, 80);
        if (!name) throw new HttpError(400, 'Il nome è obbligatorio', 'bad_name');

        const id = body.id ? String(body.id) : `eq_${crypto.randomUUID()}`;

        const { data: existing, error: findErr } = await ctx.admin
          .from('company_equipment')
          .select('id')
          .eq('company_id', ctx.companyId)
          .eq('id', id)
          .maybeSingle();
        if (findErr) throw new HttpError(500, 'Errore verifica attrezzatura', 'db_error');

        if (existing) {
          const { error } = await ctx.admin
            .from('company_equipment')
            .update({ kind, name, updated_at: new Date().toISOString() })
            .eq('company_id', ctx.companyId)
            .eq('id', id);
          if (error) throw new HttpError(500, 'Errore aggiornamento attrezzatura', 'db_error');
          await audit(ctx, 'equipment.update', 'company_equipment', id);
          return json({ equipment: { id, kind, name } });
        }

        const { data: last, error: posErr } = await ctx.admin
          .from('company_equipment')
          .select('position')
          .eq('company_id', ctx.companyId)
          .eq('kind', kind)
          .order('position', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (posErr) throw new HttpError(500, 'Errore calcolo posizione', 'db_error');
        const position = (Number(last?.position ?? -1) + 1);

        const { error } = await ctx.admin
          .from('company_equipment')
          .insert({ id, company_id: ctx.companyId, kind, name, position });
        if (error) throw new HttpError(500, 'Errore creazione attrezzatura', 'db_error');
        await audit(ctx, 'equipment.create', 'company_equipment', id);
        return json({ equipment: { id, kind, name, position } });
      }

      case 'equipment.delete': {
        await assertFeature(ctx, 'haccp');
        requireWrite(ctx);

        const id = String(body.id ?? '');
        if (!id) throw new HttpError(400, 'Attrezzatura non specificata', 'bad_id');

        const { error } = await ctx.admin
          .from('company_equipment')
          .delete()
          .eq('company_id', ctx.companyId)
          .eq('id', id);
        if (error) throw new HttpError(500, 'Errore eliminazione attrezzatura', 'db_error');
        await audit(ctx, 'equipment.delete', 'company_equipment', id);
        return json({ ok: true });
      }

      // ------------------------------------------------ STOCK AUDIT TRAIL
      // Storico dell'archiviazione delle scorte (chi, cosa, quando, perché),
      // letto dall'audit log dell'azienda. Comprende sia le archiviazioni
      // manuali sia quelle automatiche del job di scadenza (source: 'auto').
      case 'stock.audit': {
        await assertFeature(ctx, 'allergeni');
        if (ctx.role === 'viewer') {
          throw new HttpError(403, 'Permessi insufficienti per consultare lo storico', 'forbidden_role');
        }
        const limit = Math.min(Math.max(Number(body.limit) || 100, 1), 200);
        const entity = typeof body.entity === 'string' ? body.entity : '';
        if (entity && entity !== 'incoming_foods' && entity !== 'semi_product_batches') {
          throw new HttpError(400, 'Entità non valida', 'bad_entity');
        }

        let query = ctx.admin
          .from('audit_log')
          .select('id, action, entity, entity_id, user_id, meta, created_at')
          .eq('company_id', ctx.companyId)
          .like('action', 'stock.%')
          .order('created_at', { ascending: false })
          .limit(limit);
        if (entity) query = query.eq('entity', entity);

        const { data, error } = await query;
        if (error) throw new HttpError(500, 'Errore lettura storico scorte', 'db_error');

        const rows = (data ?? []) as Array<{
          id: number;
          action: string;
          entity: string | null;
          entity_id: string | null;
          user_id: string | null;
          meta: Record<string, unknown> | null;
          created_at: string;
        }>;

        // Risolve il nome dell'utente una volta per ogni utente distinto.
        // Le voci automatiche non hanno autore: vengono mostrate come "Sistema".
        const userIds = [...new Set(rows.map((r) => r.user_id).filter((v): v is string => Boolean(v)))];
        const nameById = new Map<string, string>();
        await Promise.all(
          userIds.map(async (uid) => {
            try {
              const { data: u } = await ctx.admin.auth.admin.getUserById(uid);
              const md = (u?.user?.user_metadata ?? {}) as Record<string, unknown>;
              const full = String(md.full_name ?? md.name ?? '').trim();
              nameById.set(uid, full || u?.user?.email || 'Utente');
            } catch {
              nameById.set(uid, 'Utente');
            }
          }),
        );

        return json({
          items: rows.map((r) => ({
            id: String(r.id),
            action: r.action,
            entity: r.entity,
            entityId: r.entity_id,
            userId: r.user_id,
            userName: r.user_id ? nameById.get(r.user_id) ?? 'Utente' : 'Sistema',
            meta: r.meta ?? {},
            createdAt: r.created_at,
          })),
        });
      }

      // ------------------------------------------------ TRACCIABILITÀ A RITROSO
      // Ricerca per lotto (o prodotto/fornitore) che ricostruisce la catena di
      // filiera: alimento in ingresso -> impiego nei semilavorati e negli
      // abbattimenti, con i movimenti registrati (consumi, archiviazione,
      // scarti). La ricerca copre l'INTERA AZIENDA e non la sola sede attiva:
      // un lotto contaminato può essere stato distribuito su più sedi.
      case 'trace.recall': {
        await assertFeature(ctx, 'allergeni');
        if (ctx.role === 'viewer') {
          throw new HttpError(403, 'Permessi insufficienti per la tracciabilità', 'forbidden_role');
        }

        const query = String(body.query ?? '').trim();
        if (query.length < 2) {
          throw new HttpError(400, 'Inserisci almeno 2 caratteri per la ricerca', 'bad_query');
        }
        const needle = query.toLowerCase();
        const matches = (...values: Array<string | null | undefined>): boolean =>
          values.some((v) => v != null && String(v).toLowerCase().includes(needle));

        const readIngredients = (raw: unknown): Array<{ nome?: string; lotto?: string }> =>
          Array.isArray(raw)
            ? raw.filter((i): i is { nome?: string; lotto?: string } => i != null && typeof i === 'object')
            : [];

        // Sedi dell'azienda: nome leggibile su ogni risultato.
        const { data: locRows, error: locError } = await ctx.admin
          .from('locations')
          .select('id, name, city')
          .eq('company_id', ctx.companyId);
        if (locError) throw new HttpError(500, 'Errore lettura sedi', 'db_error');
        const locationName = new Map<string, string>();
        for (const l of (locRows ?? []) as Array<{ id: string; name: string; city: string | null }>) {
          locationName.set(l.id, l.city ? `${l.name} (${l.city})` : l.name);
        }

        // Entità di tracciabilità dell'azienda. Il filtro testuale è applicato
        // qui in memoria: i volumi di una singola azienda sono contenuti e si
        // evita di dipendere dagli operatori JSON di PostgREST (poco leggibili),
        // restando tolleranti a maiuscole/minuscole.
        const [incomingRes, batchRes, blastRes, supplierRes] = await Promise.all([
          ctx.admin
            .from('incoming_foods')
            .select('id, location_id, name, lot, purchase_date, expiry_date, supplier, quantity_initial, quantity_remaining, unit, category, status, archived_at, discarded_at, created_at')
            .eq('company_id', ctx.companyId),
          ctx.admin
            .from('semi_product_batches')
            .select(`location_id, ${BATCH_COLUMNS}`)
            .eq('company_id', ctx.companyId),
          ctx.admin
            .from('blast_chillings')
            .select('id, location_id, product_name, lot, kind, started_at, outcome')
            .eq('company_id', ctx.companyId),
          ctx.admin.from('suppliers').select(SUPPLIER_COLUMNS).eq('company_id', ctx.companyId),
        ]);
        if (incomingRes.error || batchRes.error || blastRes.error || supplierRes.error) {
          throw new HttpError(500, 'Errore lettura dati di tracciabilità', 'db_error');
        }

        // Anagrafica fornitori indicizzata per nome: arricchisce i risultati con
        // i recapiti del fornitore collegato all'alimento.
        const supplierByName = new Map<string, ReturnType<typeof mapSupplier>>();
        for (const s of (supplierRes.data ?? []) as SupplierRow[]) {
          supplierByName.set(s.name.trim().toLowerCase(), mapSupplier(s));
        }

        type IncomingTraceRow = IncomingRow & { location_id: string };
        type BatchTraceRow = BatchRow & { location_id: string };
        type BlastTraceRow = {
          id: string;
          location_id: string;
          product_name: string;
          lot: string | null;
          kind: string;
          started_at: string;
          outcome: string;
        };

        const incomingItems = ((incomingRes.data ?? []) as IncomingTraceRow[])
          .filter((r) => matches(r.lot, r.name, r.supplier))
          .map((r) => ({
            id: r.id,
            nome: r.name,
            lotto: r.lot ?? '',
            fornitore: r.supplier ?? '',
            fornitoreDettaglio: r.supplier
              ? supplierByName.get(r.supplier.trim().toLowerCase()) ?? null
              : null,
            dataAcquisto: r.purchase_date ?? '',
            dataScadenza: r.expiry_date ?? '',
            quantita: r.quantity_initial ?? null,
            quantitaResidua: r.quantity_remaining ?? null,
            unita: r.unit ?? '',
            categoria: r.category ?? '',
            stato: (r.status ?? 'active') as 'active' | 'archived' | 'discarded',
            sede: locationName.get(r.location_id) ?? '',
            createdAt: r.created_at ? new Date(r.created_at).getTime() : 0,
          }));

        const semiItems = ((batchRes.data ?? []) as BatchTraceRow[])
          .map((r) => {
            const ingredients = readIngredients(r.ingredients);
            const matchedIngredients = ingredients.filter((i) => matches(i.lotto, i.nome));
            const lotMatch = matches(r.lot);
            if (!lotMatch && !matches(r.product_name) && matchedIngredients.length === 0) return null;
            return {
              id: r.id,
              prodotto: r.product_name,
              lotto: r.lot ?? '',
              dataProduzione: r.produced_on ?? '',
              dataScadenza: r.expiry_date ?? '',
              quantitaIniziale: r.quantity_initial ?? null,
              quantitaResidua: r.quantity_remaining ?? null,
              unita: r.unit ?? '',
              categoria: r.category ?? '',
              stato: (r.status ?? 'active') as 'active' | 'archived' | 'discarded',
              sede: locationName.get(r.location_id) ?? '',
              // 'lot': il codice lotto coincide; 'ingredient': trovato tra gli
              // ingredienti impiegati nella produzione.
              matchType: lotMatch ? ('lot' as const) : ('ingredient' as const),
              matchedIngredients: matchedIngredients.map((i) => ({ nome: i.nome ?? '', lotto: i.lotto ?? '' })),
              ingredienti: ingredients.map((i) => ({ nome: i.nome ?? '', lotto: i.lotto ?? '' })),
              createdAt: r.created_at ? new Date(r.created_at).getTime() : 0,
            };
          })
          .filter((v): v is NonNullable<typeof v> => v !== null);

        const blastItems = ((blastRes.data ?? []) as BlastTraceRow[])
          .filter((r) => matches(r.lot, r.product_name))
          .map((r) => ({
            id: r.id,
            prodotto: r.product_name,
            lotto: r.lot ?? '',
            tipo: (r.kind ?? 'abbattimento') as BlastKind,
            iniziatoIl: r.started_at,
            esito: r.outcome ?? 'in_corso',
            sede: locationName.get(r.location_id) ?? '',
          }));

        // Movimenti (consumi, archiviazione, scarti) delle scorte individuate:
        // completa la catena con "chi / quando / cosa".
        const entityIds = [...incomingItems.map((i) => i.id), ...semiItems.map((b) => b.id)];
        let events: Array<{
          id: string;
          action: string;
          entity: string | null;
          entityId: string | null;
          userName: string;
          meta: Record<string, unknown>;
          createdAt: string;
        }> = [];
        if (entityIds.length > 0) {
          const { data: auditRows, error: auditError } = await ctx.admin
            .from('audit_log')
            .select('id, action, entity, entity_id, user_id, meta, created_at')
            .eq('company_id', ctx.companyId)
            .like('action', 'stock.%')
            .in('entity_id', entityIds)
            .order('created_at', { ascending: false })
            .limit(300);
          if (auditError) throw new HttpError(500, 'Errore lettura movimenti', 'db_error');

          const rows = (auditRows ?? []) as Array<{
            id: number;
            action: string;
            entity: string | null;
            entity_id: string | null;
            user_id: string | null;
            meta: Record<string, unknown> | null;
            created_at: string;
          }>;
          const userIds = [...new Set(rows.map((r) => r.user_id).filter((v): v is string => Boolean(v)))];
          const nameById = new Map<string, string>();
          await Promise.all(
            userIds.map(async (uid) => {
              try {
                const { data: u } = await ctx.admin.auth.admin.getUserById(uid);
                const md = (u?.user?.user_metadata ?? {}) as Record<string, unknown>;
                const full = String(md.full_name ?? md.name ?? '').trim();
                nameById.set(uid, full || u?.user?.email || 'Utente');
              } catch {
                nameById.set(uid, 'Utente');
              }
            }),
          );
          events = rows.map((r) => ({
            id: String(r.id),
            action: r.action,
            entity: r.entity,
            entityId: r.entity_id,
            userName: r.user_id ? nameById.get(r.user_id) ?? 'Utente' : 'Sistema',
            meta: r.meta ?? {},
            createdAt: r.created_at,
          }));
        }

        return json({
          query,
          generatedAt: new Date().toISOString(),
          summary: {
            incoming: incomingItems.length,
            semiBatches: semiItems.length,
            blast: blastItems.length,
            events: events.length,
          },
          incoming: incomingItems,
          semiBatches: semiItems,
          blast: blastItems,
          events,
        });
      }

      // -------------------------------------------------------- ABBATTIMENTI
      // Registro del raffreddamento rapido (abbattimento positivo / surgelamento).
      case 'blast.list': {
        await assertFeature(ctx, 'haccp');
        // Come i registri, gli abbattimenti si leggono per sede (attiva).
        const locationId = await resolveLocationId(ctx, body.locationId);
        const { data, error } = await ctx.admin
          .from('blast_chillings')
          .select(BLAST_COLUMNS)
          .eq('company_id', ctx.companyId)
          .eq('location_id', locationId)
          .order('started_at', { ascending: false });
        if (error) throw new HttpError(500, 'Errore lettura abbattimenti', 'db_error');
        return json({ items: (data ?? []).map((r) => mapBlast(r as BlastRow)) });
      }

      case 'blast.upsert': {
        await assertFeature(ctx, 'haccp');
        requireWrite(ctx);

        const prodotto = String(body.prodotto ?? '').trim().slice(0, 120);
        if (!prodotto) throw new HttpError(400, 'Il prodotto è obbligatorio', 'bad_product');

        // Il tipo decide soglia e tempo massimo: default sicuri lato server.
        const tipo: BlastKind = body.tipo === 'surgelamento' ? 'surgelamento' : 'abbattimento';
        const defaults = BLAST_DEFAULTS[tipo];

        const startedAt = String(body.iniziatoIl ?? '').trim();
        const startedMs = Date.parse(startedAt);
        if (!startedAt || Number.isNaN(startedMs)) {
          throw new HttpError(400, 'Orario di inizio non valido', 'bad_start');
        }

        let endedMs: number | null = null;
        if (body.terminatoIl) {
          const endedAt = String(body.terminatoIl).trim();
          endedMs = Date.parse(endedAt);
          if (Number.isNaN(endedMs)) throw new HttpError(400, 'Orario di fine non valido', 'bad_end');
          if (endedMs < startedMs) throw new HttpError(400, "L'orario di fine precede l'inizio", 'bad_range');
        }

        const startTemp = readBlastTemp(body.temperaturaIniziale);
        const endTemp = readBlastTemp(body.temperaturaFinale);

        // Esito e durata derivano dai dati: il client non può dichiararli.
        const { durationMinutes, outcome } = evaluateBlast({
          startedAt: startedMs,
          endedAt: endedMs,
          startTemp,
          endTemp,
          targetTemp: defaults.targetTemp,
          maxMinutes: defaults.maxMinutes,
        });

        const fields = {
          product_name: prodotto,
          lot: body.lotto ? String(body.lotto).trim().slice(0, 80) : null,
          kind: tipo,
          started_at: new Date(startedMs).toISOString(),
          ended_at: endedMs == null ? null : new Date(endedMs).toISOString(),
          start_temp: startTemp,
          end_temp: endTemp,
          target_temp: defaults.targetTemp,
          max_minutes: defaults.maxMinutes,
          duration_minutes: durationMinutes,
          equipment: body.attrezzatura ? String(body.attrezzatura).trim().slice(0, 80) : null,
          operator: body.operatore ? String(body.operatore).trim().slice(0, 80) : null,
          outcome,
          notes: body.note ? String(body.note).slice(0, MAX_NOTES) : null,
          signature: body.firma ? String(body.firma) : null,
          updated_at: new Date().toISOString(),
        };

        if (body.id) {
          const id = String(body.id);
          const { data: existing, error: findErr } = await ctx.admin
            .from('blast_chillings')
            .select('id')
            .eq('company_id', ctx.companyId)
            .eq('id', id)
            .maybeSingle();
          if (findErr) throw new HttpError(500, 'Errore verifica abbattimento', 'db_error');
          if (!existing) throw new HttpError(404, 'Abbattimento non trovato', 'not_found');

          const { data, error } = await ctx.admin
            .from('blast_chillings')
            .update(fields)
            .eq('company_id', ctx.companyId)
            .eq('id', id)
            .select(BLAST_COLUMNS)
            .single();
          if (error) throw new HttpError(500, 'Errore aggiornamento abbattimento', 'db_error');
          await audit(ctx, 'blast.update', 'blast_chillings', id);
          return json({ item: mapBlast(data as BlastRow) });
        }

        // La sede è fissata alla creazione: una modifica successiva non sposta
        // l'abbattimento su un'altra sede.
        const locationId = await resolveLocationId(ctx, body.locationId);
        const { data, error } = await ctx.admin
          .from('blast_chillings')
          .insert({ company_id: ctx.companyId, location_id: locationId, ...fields })
          .select(BLAST_COLUMNS)
          .single();
        if (error) throw new HttpError(500, 'Errore creazione abbattimento', 'db_error');
        await audit(ctx, 'blast.create', 'blast_chillings', (data as BlastRow).id);
        return json({ item: mapBlast(data as BlastRow) });
      }

      case 'blast.delete': {
        await assertFeature(ctx, 'haccp');
        requireWrite(ctx, ['owner', 'admin']);

        const id = String(body.id ?? '');
        if (!id) throw new HttpError(400, 'Abbattimento non specificato', 'bad_id');

        const { error } = await ctx.admin
          .from('blast_chillings')
          .delete()
          .eq('company_id', ctx.companyId)
          .eq('id', id);
        if (error) throw new HttpError(500, 'Errore eliminazione abbattimento', 'db_error');
        await audit(ctx, 'blast.delete', 'blast_chillings', id);
        return json({ ok: true });
      }

      // ---------------------------------------------------------- FORNITORI
      // Anagrafica dei fornitori (tracciabilità di filiera).
      case 'suppliers.list': {
        await assertFeature(ctx, 'allergeni');
        const { data, error } = await ctx.admin
          .from('suppliers')
          .select(SUPPLIER_COLUMNS)
          .eq('company_id', ctx.companyId)
          .order('name', { ascending: true });
        if (error) throw new HttpError(500, 'Errore lettura fornitori', 'db_error');
        return json({ items: (data ?? []).map((r) => mapSupplier(r as SupplierRow)) });
      }

      case 'suppliers.upsert': {
        await assertFeature(ctx, 'allergeni');
        requireWrite(ctx);

        const nome = String(body.nome ?? '').trim().slice(0, 120);
        if (!nome) throw new HttpError(400, 'Il nome del fornitore è obbligatorio', 'bad_name');

        const fields = {
          name: nome,
          category: readOptionalText(body.categoria, 80),
          vat: readOptionalText(body.partitaIva, 40),
          address: readOptionalText(body.indirizzo, 200),
          phone: readOptionalText(body.telefono, 40),
          email: readOptionalText(body.email, 160),
          contact_person: readOptionalText(body.referente, 120),
          notes: body.note ? String(body.note).slice(0, MAX_NOTES) : null,
          updated_at: new Date().toISOString(),
        };

        if (body.id) {
          const id = String(body.id);
          const { data: existing, error: findErr } = await ctx.admin
            .from('suppliers')
            .select('id')
            .eq('company_id', ctx.companyId)
            .eq('id', id)
            .maybeSingle();
          if (findErr) throw new HttpError(500, 'Errore verifica fornitore', 'db_error');
          if (!existing) throw new HttpError(404, 'Fornitore non trovato', 'not_found');

          const { data, error } = await ctx.admin
            .from('suppliers')
            .update(fields)
            .eq('company_id', ctx.companyId)
            .eq('id', id)
            .select(SUPPLIER_COLUMNS)
            .single();
          if (error) throw new HttpError(500, 'Errore aggiornamento fornitore', 'db_error');
          await audit(ctx, 'supplier.update', 'suppliers', id);
          return json({ item: mapSupplier(data as SupplierRow) });
        }

        const { data, error } = await ctx.admin
          .from('suppliers')
          .insert({ company_id: ctx.companyId, ...fields })
          .select(SUPPLIER_COLUMNS)
          .single();
        if (error) throw new HttpError(500, 'Errore creazione fornitore', 'db_error');
        await audit(ctx, 'supplier.create', 'suppliers', (data as SupplierRow).id);
        return json({ item: mapSupplier(data as SupplierRow) });
      }

      case 'suppliers.delete': {
        await assertFeature(ctx, 'allergeni');
        requireWrite(ctx, ['owner', 'admin']);

        const id = String(body.id ?? '');
        if (!id) throw new HttpError(400, 'Fornitore non specificato', 'bad_id');

        const { error } = await ctx.admin
          .from('suppliers')
          .delete()
          .eq('company_id', ctx.companyId)
          .eq('id', id);
        if (error) throw new HttpError(500, 'Errore eliminazione fornitore', 'db_error');
        await audit(ctx, 'supplier.delete', 'suppliers', id);
        return json({ ok: true });
      }

      // ------------------------------------------ PIANO DI SANIFICAZIONE
      // Anagrafica delle attività di pulizia/sanificazione; alimenta la
      // checklist guidata del registro giornaliero.
      case 'cleaningPlan.list': {
        await assertFeature(ctx, 'haccp');
        const { data, error } = await ctx.admin
          .from('cleaning_plan_items')
          .select(CLEANING_PLAN_COLUMNS)
          .eq('company_id', ctx.companyId)
          .order('position', { ascending: true })
          .order('created_at', { ascending: true });
        if (error) throw new HttpError(500, 'Errore lettura piano di sanificazione', 'db_error');
        return json({ items: (data ?? []).map((r) => mapCleaningPlanItem(r as CleaningPlanRow)) });
      }

      case 'cleaningPlan.upsert': {
        await assertFeature(ctx, 'haccp');
        requireWrite(ctx);

        const area = String(body.area ?? '').trim().slice(0, 120);
        const activity = String(body.activity ?? '').trim().slice(0, 200);
        if (!area) throw new HttpError(400, "La zona è obbligatoria", 'bad_area');
        if (!activity) throw new HttpError(400, "L'attività è obbligatoria", 'bad_activity');

        const positionRaw = Number(body.position);
        const fields = {
          area,
          activity,
          frequency: readCleaningFrequency(body.frequency),
          product: readOptionalText(body.product, 120),
          dosage: readOptionalText(body.dosage, 80),
          responsible: readOptionalText(body.responsible, 120),
          notes: body.notes ? String(body.notes).slice(0, MAX_NOTES) : null,
          position: Number.isFinite(positionRaw) ? Math.trunc(positionRaw) : 0,
          updated_at: new Date().toISOString(),
        };

        if (body.id) {
          const id = String(body.id);
          const { data: existing, error: findErr } = await ctx.admin
            .from('cleaning_plan_items')
            .select('id')
            .eq('company_id', ctx.companyId)
            .eq('id', id)
            .maybeSingle();
          if (findErr) throw new HttpError(500, 'Errore verifica voce del piano', 'db_error');
          if (!existing) throw new HttpError(404, 'Voce del piano non trovata', 'not_found');

          const { data, error } = await ctx.admin
            .from('cleaning_plan_items')
            .update(fields)
            .eq('company_id', ctx.companyId)
            .eq('id', id)
            .select(CLEANING_PLAN_COLUMNS)
            .single();
          if (error) throw new HttpError(500, 'Errore aggiornamento voce del piano', 'db_error');
          await audit(ctx, 'cleaningPlan.update', 'cleaning_plan_items', id);
          return json({ item: mapCleaningPlanItem(data as CleaningPlanRow) });
        }

        const { data, error } = await ctx.admin
          .from('cleaning_plan_items')
          .insert({ company_id: ctx.companyId, ...fields })
          .select(CLEANING_PLAN_COLUMNS)
          .single();
        if (error) throw new HttpError(500, 'Errore creazione voce del piano', 'db_error');
        await audit(ctx, 'cleaningPlan.create', 'cleaning_plan_items', (data as CleaningPlanRow).id);
        return json({ item: mapCleaningPlanItem(data as CleaningPlanRow) });
      }

      case 'cleaningPlan.delete': {
        await assertFeature(ctx, 'haccp');
        requireWrite(ctx, ['owner', 'admin']);

        const id = String(body.id ?? '');
        if (!id) throw new HttpError(400, 'Voce del piano non specificata', 'bad_id');

        const { error } = await ctx.admin
          .from('cleaning_plan_items')
          .delete()
          .eq('company_id', ctx.companyId)
          .eq('id', id);
        if (error) throw new HttpError(500, 'Errore eliminazione voce del piano', 'db_error');
        await audit(ctx, 'cleaningPlan.delete', 'cleaning_plan_items', id);
        return json({ ok: true });
      }

      // --------------------------------------------- NON CONFORMITÀ (D4/B8)
      // Registro centrale delle non conformità e delle azioni correttive.
      // L'elenco può essere filtrato per sede e per stato.
      case 'nonconformities.list': {
        await assertFeature(ctx, 'haccp');
        const locationId = await optionalLocationId(ctx, body.locationId);
        const limit = Math.min(Math.max(Number(body.limit) || 200, 1), 500);
        let query = ctx.admin
          .from('nonconformities')
          .select(NC_COLUMNS)
          .eq('company_id', ctx.companyId);
        if (locationId) query = query.eq('location_id', locationId);
        const status = String(body.status ?? '').trim();
        if ((NC_STATUSES as readonly string[]).includes(status)) query = query.eq('status', status);
        const { data, error } = await query
          .order('status', { ascending: true })
          .order('detected_on', { ascending: false, nullsFirst: false })
          .order('created_at', { ascending: false })
          .limit(limit);
        if (error) throw new HttpError(500, 'Errore lettura non conformità', 'db_error');
        return json({ items: (data ?? []).map((r) => mapNc(r as NcRow)) });
      }

      // Creazione/modifica manuale di una non conformità.
      case 'nonconformities.upsert': {
        await assertFeature(ctx, 'haccp');
        requireWrite(ctx);

        const title = String(body.title ?? '').trim().slice(0, 200);
        if (!title) throw new HttpError(400, 'Il titolo è obbligatorio', 'bad_title');

        const status = readStatus(body.status);
        const now = new Date().toISOString();
        const actor = ctx.user.id;
        const fields = {
          source: readSource(body.source),
          severity: readSeverity(body.severity),
          title,
          description: body.description ? String(body.description).slice(0, MAX_NOTES) : null,
          detected_on: readIsoDate(body.detectedOn),
          status,
          corrective_action: body.correctiveAction ? String(body.correctiveAction).slice(0, MAX_NOTES) : null,
          verification: body.verification ? String(body.verification).slice(0, MAX_NOTES) : null,
          affected_product: body.affectedProduct ? String(body.affectedProduct).slice(0, 200) : null,
          risk_assessment: body.riskAssessment ? String(body.riskAssessment).slice(0, MAX_NOTES) : null,
          product_decision: body.productDecision ? String(body.productDecision).slice(0, 200) : null,
          updated_by: actor,
        };

        if (body.id) {
          const id = String(body.id);
          const { data: existing, error: findErr } = await ctx.admin
            .from('nonconformities')
            .select('id, status')
            .eq('company_id', ctx.companyId)
            .eq('id', id)
            .maybeSingle();
          if (findErr) throw new HttpError(500, 'Errore verifica non conformità', 'db_error');
          if (!existing) throw new HttpError(404, 'Non conformità non trovata', 'not_found');

          const wasClosed = (existing as { status: string }).status === 'closed';
          const { data, error } = await ctx.admin
            .from('nonconformities')
            .update({
              ...fields,
              ...(status === 'closed' && !wasClosed ? { closed_by: actor, closed_at: now } : {}),
              ...(status !== 'closed' ? { closed_by: null, closed_at: null } : {}),
            })
            .eq('company_id', ctx.companyId)
            .eq('id', id)
            .select(NC_COLUMNS)
            .single();
          if (error) throw new HttpError(500, 'Errore aggiornamento non conformità', 'db_error');
          await audit(ctx, 'nonconformity.update', 'nonconformities', id);
          return json({ item: mapNc(data as NcRow) });
        }

        const locationId = await resolveLocationId(ctx, body.locationId);
        const { data, error } = await ctx.admin
          .from('nonconformities')
          .insert({
            company_id: ctx.companyId,
            location_id: locationId,
            ...fields,
            created_by: actor,
            ...(status === 'closed' ? { closed_by: actor, closed_at: now } : {}),
          })
          .select(NC_COLUMNS)
          .single();
        if (error) throw new HttpError(500, 'Errore creazione non conformità', 'db_error');
        await audit(ctx, 'nonconformity.create', 'nonconformities', (data as NcRow).id);
        return json({ item: mapNc(data as NcRow) });
      }

      // Cambio di stato (es. apertura -> in gestione -> chiusa con verifica).
      case 'nonconformities.setStatus': {
        await assertFeature(ctx, 'haccp');
        requireWrite(ctx);

        const id = String(body.id ?? '');
        if (!id) throw new HttpError(400, 'Non conformità non specificata', 'bad_id');
        const status = readStatus(body.status);
        const now = new Date().toISOString();
        const actor = ctx.user.id;

        const { data, error } = await ctx.admin
          .from('nonconformities')
          .update({
            status,
            ...(body.correctiveAction !== undefined
              ? { corrective_action: body.correctiveAction ? String(body.correctiveAction).slice(0, MAX_NOTES) : null }
              : {}),
            ...(body.verification !== undefined
              ? { verification: body.verification ? String(body.verification).slice(0, MAX_NOTES) : null }
              : {}),
            updated_by: actor,
            ...(status === 'closed' ? { closed_by: actor, closed_at: now } : { closed_by: null, closed_at: null }),
          })
          .eq('company_id', ctx.companyId)
          .eq('id', id)
          .select(NC_COLUMNS)
          .maybeSingle();
        if (error) throw new HttpError(500, 'Errore aggiornamento stato', 'db_error');
        if (!data) throw new HttpError(404, 'Non conformità non trovata', 'not_found');
        await audit(ctx, 'nonconformity.setStatus', 'nonconformities', id, { status });
        return json({ item: mapNc(data as NcRow) });
      }

      case 'nonconformities.delete': {
        await assertFeature(ctx, 'haccp');
        requireWrite(ctx, ['owner', 'admin']);

        const id = String(body.id ?? '');
        if (!id) throw new HttpError(400, 'Non conformità non specificata', 'bad_id');

        const { error } = await ctx.admin
          .from('nonconformities')
          .delete()
          .eq('company_id', ctx.companyId)
          .eq('id', id);
        if (error) throw new HttpError(500, 'Errore eliminazione non conformità', 'db_error');
        await audit(ctx, 'nonconformity.delete', 'nonconformities', id);
        return json({ ok: true });
      }

      // Generazione automatica da eventi rilevati (temperature fuori range,
      // sanificazione non eseguita, lotti in scadenza, ...). Idempotente: una
      // voce per (sede, origine, riferimento); non riapre quelle già chiuse.
      case 'nonconformities.syncEvents': {
        await assertFeature(ctx, 'haccp');
        requireWrite(ctx);

        const events = Array.isArray(body.events) ? (body.events as Record<string, unknown>[]) : [];
        const locationId = await resolveLocationId(ctx, body.locationId);
        const actor = ctx.user.id;
        let created = 0;

        for (const event of events.slice(0, 200)) {
          const sourceRef = String(event.sourceRef ?? '').trim().slice(0, 200);
          const title = String(event.title ?? '').trim().slice(0, 200);
          if (!sourceRef || !title) continue;
          const source = readSource(event.source);

          // Idempotenza: se esiste già una voce per (sede, origine, riferimento)
          // non viene ricreata (né riaperta se chiusa).
          const { data: existing, error: findErr } = await ctx.admin
            .from('nonconformities')
            .select('id')
            .eq('company_id', ctx.companyId)
            .eq('location_id', locationId)
            .eq('source', source)
            .eq('source_ref', sourceRef)
            .maybeSingle();
          if (findErr) throw new HttpError(500, 'Errore verifica non conformità', 'db_error');
          if (existing) continue;

          const { error: insertErr } = await ctx.admin.from('nonconformities').insert({
            company_id: ctx.companyId,
            location_id: locationId,
            source,
            severity: readSeverity(event.severity),
            title,
            description: event.description ? String(event.description).slice(0, MAX_NOTES) : null,
            detected_on: readIsoDate(event.detectedOn),
            status: 'open',
            source_ref: sourceRef,
            created_by: actor,
            updated_by: actor,
          });
          if (insertErr) throw new HttpError(500, 'Errore generazione non conformità', 'db_error');
          created += 1;
        }

        if (created) await audit(ctx, 'nonconformity.syncEvents', 'nonconformities', String(created));
        return json({ created });
      }

      default:
        throw new HttpError(400, `Azione non supportata: ${action}`, 'bad_action');
    }
  } catch (err) {
    return errorResponse(err);
  }
});
