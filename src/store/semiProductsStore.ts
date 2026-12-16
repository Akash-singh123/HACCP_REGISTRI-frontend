import { create } from 'zustand';
import {
  activeData,
  getActiveCompany,
  getActiveLocation,
  isOfflineError,
  type SemiProductBatch,
  type SemiProductBatchPayload,
  type SemiProductBatchPatch,
} from '@/lib/api';
import { type IngredientTemplate, type SemiProductTemplate } from '@/lib/schemas';
import {
  enqueueMutation,
  getPendingMutations,
  hasPendingMutations,
  removePendingMutation,
  type PendingMutation,
} from '@/lib/offlineQueue';
import { subscribeAfterFlush } from '@/lib/recordSync';
import { captureError } from '@/lib/observability';
import { newId } from '@/lib/utils';

/** Accoda una modifica se c'è un'azienda attiva (altrimenti è un no-op). */
function queueMutation(
  kind: Parameters<typeof enqueueMutation>[1],
  payload: Parameters<typeof enqueueMutation>[2],
  clientId?: string
): Promise<void> {
  const companyId = getActiveCompany();
  return companyId ? enqueueMutation(companyId, kind, payload, { clientId }) : Promise.resolve();
}

interface SemiProductsState {
  templates: SemiProductTemplate[];
  categories: string[];
  loaded: boolean;
  /** Lotti di produzione registrati (tracciabilità e scadenze). */
  batches: SemiProductBatch[];
  batchesLoaded: boolean;
  load: () => Promise<void>;
  loadBatches: () => Promise<void>;
  addBatch: (payload: SemiProductBatchPayload) => Promise<SemiProductBatch>;
  updateBatch: (patch: SemiProductBatchPatch) => Promise<void>;
  /**
   * Registra il consumo di una parte della quantità residua di un lotto.
   * BLOCCA i lotti scaduti o non attivi (stessa validazione del modulo
   * `consumption`). Non cancella mai la riga: la esaurisce archiviandola.
   */
  consumeBatch: (id: string, consumed: number, opts?: { note?: string; archiveIfEmpty?: boolean }) => Promise<void>;
  addTemplate: (template: SemiProductTemplate) => Promise<void>;
  removeTemplate: (nome: string) => Promise<void>;
  removeIngredient: (templateNome: string, index: number) => Promise<void>;
  addIngredient: (templateNome: string, ingredient: IngredientTemplate) => Promise<void>;
  updateTemplate: (nome: string, changes: Partial<SemiProductTemplate>) => Promise<void>;
  addCategory: (name: string) => Promise<void>;
  renameCategory: (oldName: string, newName: string) => Promise<void>;
  removeCategory: (name: string) => Promise<void>;
}

const DEFAULT_TEMPLATES: SemiProductTemplate[] = [
  { nome: 'Salsa base', allergeni: [], contaminazioneCrociata: [], ingredienti: [
    { nome: 'Pomodoro' }, { nome: 'Sale' }, { nome: 'Olio' }
  ] },
  { nome: 'Crema al latte', allergeni: [], contaminazioneCrociata: [], ingredienti: [
    { nome: 'Latte' }, { nome: 'Zucchero' }
  ] },
  { nome: 'Impasto pizza', allergeni: [], contaminazioneCrociata: [], ingredienti: [
    { nome: 'Farina' }, { nome: 'Acqua' }, { nome: 'Lievito' }, { nome: 'Sale' }, { nome: 'Olio' }
  ] }
];

const DEFAULT_CATEGORIES: string[] = ['Non assegnato', 'Antipasti', 'Salse', 'Impasti', 'Curry', 'Dolci'];

/**
 * Cache locale dell'anagrafica dei semilavorati (per azienda).
 *
 * L'anagrafica è la fonte di verità sul server (tabella `app_settings`), ma
 * all'avvio lo store partirebbe dai prodotti predefiniti: se la lettura
 * fallisce (rete assente, sessione/licenza non ancora pronta) o il server
 * risponde vuoto per un errore transitorio, i prodotti creati dall'utente
 * verrebbero sostituiti dai predefiniti e sembrerebbero "sparire" a ogni
 * rientro. Questa cache evita proprio quel caso: l'ultima anagrafica nota
 * viene mostrata finché il server non ne conferma una (o una più aggiornata).
 */
const CACHE_PREFIX = 'alimex.semi.v1.';

interface SemiCache {
  templates: SemiProductTemplate[];
  categories: string[];
}

function readCache(companyId: string | null): SemiCache | null {
  if (!companyId || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + companyId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { templates?: unknown; categories?: unknown };
    // Un elenco vuoto in cache equivale a "nessuna anagrafica nota": meglio i
    // predefiniti che uno stato vuoto.
    if (!Array.isArray(parsed.templates) || parsed.templates.length === 0) return null;
    return {
      templates: parsed.templates as SemiProductTemplate[],
      categories:
        Array.isArray(parsed.categories) && parsed.categories.length > 0
          ? (parsed.categories as string[])
          : DEFAULT_CATEGORIES,
    };
  } catch {
    return null;
  }
}

function writeCache(
  companyId: string | null,
  templates: SemiProductTemplate[],
  categories: string[]
): void {
  if (!companyId || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(CACHE_PREFIX + companyId, JSON.stringify({ templates, categories }));
  } catch {
    /* cache non critica: se non scrive, l'app continua a funzionare */
  }
}

export const useSemiProductsStore = create<SemiProductsState>((set, get) => {
  /**
   * Salvataggi in corso. Se una lettura (`load`) termina mentre un salvataggio
   * è ancora in volo, lo snapshot letto potrebbe essere precedente alla
   * modifica locale: in quel caso non va applicato, altrimenti il prodotto
   * appena creato "sparirebbe" dall'interfaccia.
   */
  let pendingSaves = 0;

  /**
   * Registrazioni di lotti in corso. Analogo a `pendingSaves`, ma per i lotti
   * di produzione: evita che una lettura (`loadBatches`) sovrascriva un lotto
   * appena registrato e ancora non presente sul server.
   */
  let pendingBatchSaves = 0;

  /**
   * Revisione locale, incrementata a ogni scrittura locale (modelli o lotti).
   * Una lettura (`load`/`loadBatches`) registra la revisione all'inizio della
   * richiesta e scarta lo snapshot ricevuto se nel frattempo è avvenuta una
   * scrittura: quello snapshot precederebbe la modifica locale e la farebbe
   * "sparire". Copre la corsa in cui la lettura PARTE prima di un salvataggio
   * ma si conclude dopo, quando `pendingSaves` è già tornato a zero.
   */
  let localRevision = 0;

  /**
   * Catena dei salvataggi dei modelli: le scritture vengono inviate una alla
   * volta, in ordine di chiamata. Senza serializzazione due salvataggi
   * ravvicinati (es. aggiunta del prodotto e poi di un ingrediente) possono
   * arrivare al server in ordine inverso: vincerebbe lo snapshot più vecchio e
   * la modifica più recente sparirebbe dal server.
   */
  let writeChain: Promise<void> = Promise.resolve();

  /**
   * Rimuove dalla coda le mutazioni ormai superate da una scrittura diretta
   * andata a buon fine. Lasciarle in coda verrebbero rieseguite al flush
   * successivo riportando il server a uno stato precedente: è proprio ciò che
   * fa "sparire" i dati aggiunti dopo un fallimento offline.
   */
  const dropSuperseded = async (
    predicate: (mutation: PendingMutation) => boolean
  ): Promise<void> => {
    const companyId = getActiveCompany();
    if (!companyId) return;
    const pending = await getPendingMutations(companyId);
    for (const mutation of pending) {
      if (predicate(mutation)) await removePendingMutation(mutation.key);
    }
  };

  /** Vero se la mutazione in coda riguarda lo stesso lotto/riga indicati. */
  const matchesBatch = (
    mutation: PendingMutation,
    target: { id?: string; lotto?: string; registrationKey?: string }
  ): boolean => {
    if (mutation.kind === 'semi.batch.upsert') {
      const p = mutation.payload as SemiProductBatchPayload;
      // La chiave di registrazione identifica la PRODUZIONE anche quando il
      // server ha assegnato al lotto un suffisso anti-collisione (il lotto
      // locale non coincide più): senza questo confronto una mutazione superata
      // resterebbe in coda e verrebbe rieseguita al flush successivo.
      if (target.registrationKey && p.registrationKey) {
        return p.registrationKey === target.registrationKey;
      }
      if (!target.lotto) return false;
      return String(p.lotto ?? '').trim().toLowerCase() === target.lotto.trim().toLowerCase();
    }
    if (mutation.kind === 'semi.batch.update') {
      if (!target.id) return false;
      const p = mutation.payload as SemiProductBatchPatch;
      return p.id === target.id;
    }
    return false;
  };

  /**
   * Salva la lista dei modelli. Le scritture sono serializzate: l'ultimo
   * snapshot chiamato è l'ultimo a raggiungere il server, quindi lo stato finale
   * coincide sempre con l'ultima modifica locale. In caso di errore di rete la
   * modifica viene accodata (sincronizzata al ritorno della connessione); per
   * ogni altro errore l'eccezione viene propagata, così il chiamante può
   * annullare la modifica ottimistica e segnalare il fallimento all'utente.
   */
  const saveOrQueue = (
    templates: SemiProductTemplate[],
    categories: string[]
  ): Promise<void> => {
    const run = writeChain.then(async () => {
      try {
        await activeData.semi.save({ templates, categories });
        // Scrittura diretta riuscita: eventuali snapshot dei modelli rimasti in
        // coda sono ora superati e vanno rimossi, altrimenti il prossimo flush
        // riscriverebbe una versione precedente facendo sparire i prodotti
        // creati dopo il fallimento offline.
        await dropSuperseded((m) => m.kind === 'semi.templates.save');
      } catch (err) {
        if (isOfflineError(err)) {
          await queueMutation('semi.templates.save', { templates, categories });
          return;
        }
        throw err;
      }
    });
    // La catena prosegue anche quando questo salvataggio fallisce.
    writeChain = run.catch(() => {});
    return run;
  };

  /**
   * Applica una modifica ottimistica allo stato (prodotti e categorie) e la
   * persiste. Se il salvataggio fallisce in modo definitivo (non offline) lo
   * stato viene ripristinato e l'eccezione rilanciata: niente più modifiche
   * "fantasma" che sembrano salvate ma svaniscono al successivo ricaricamento.
   */
  const apply = async (
    mutate: (state: { templates: SemiProductTemplate[]; categories: string[] }) => {
      templates: SemiProductTemplate[];
      categories: string[];
    }
  ) => {
    const previous = { templates: get().templates, categories: get().categories };
    const next = mutate(previous);
    set({ templates: next.templates, categories: next.categories });
    // Memorizza subito l'anagrafica: anche se il salvataggio resta in coda
    // offline (o fallisce), al rientro l'utente ritrova i suoi prodotti invece
    // dei predefiniti.
    writeCache(getActiveCompany(), next.templates, next.categories);
    localRevision += 1;
    pendingSaves += 1;
    try {
      await saveOrQueue(next.templates, next.categories);
    } catch (err) {
      set(previous);
      throw err;
    } finally {
      pendingSaves -= 1;
    }
  };

  const initial = readCache(getActiveCompany());

  return {
    templates: initial?.templates ?? DEFAULT_TEMPLATES,
    categories: initial?.categories ?? DEFAULT_CATEGORIES,
    loaded: false,
    batches: [],
    batchesLoaded: false,
    loadBatches: async () => {
      // Revisione al momento della richiesta: se durante l'attesa avviene una
      // scrittura locale, lo snapshot letto è più vecchio e va scartato.
      const revisionAtStart = localRevision;
      const { items } = await activeData.semi.batches.list();
      if (localRevision !== revisionAtStart) return;
      // Non applicare lo snapshot se un lotto è appena stato registrato
      // (scrittura in corso) o è ancora accodato offline: il server non lo
      // conosce ancora e l'elenco lo farebbe sparire.
      if (pendingBatchSaves > 0) return;
      if (await hasPendingMutations(getActiveCompany(), (k) => k.startsWith('semi.batch.'))) return;
      set({ batches: items, batchesLoaded: true });
    },
    addBatch: async (payload) => {
      // Id provvisorio sul client: il lotto compare subito in elenco. Il backend
      // assegna l'id definitivo (upsert per azienda+lotto) e al flush l'id locale
      // viene riconciliato (vedi subscribeAfterFlush).
      // La sede attiva viene fissata qui: i lotti sono organizzati per sede e il
      // backend ricade sulla sede predefinita solo se non ne riceve una.
      const nextPayload: SemiProductBatchPayload = {
        ...payload,
        locationId: payload.locationId ?? getActiveLocation() ?? undefined,
      };
      const tempId = newId();
      const created: SemiProductBatch = {
        id: tempId,
        prodotto: nextPayload.prodotto,
        lotto: nextPayload.lotto,
        dataProduzione: nextPayload.dataProduzione ?? '',
        dataScadenza: nextPayload.dataScadenza ?? '',
        quantitaIniziale: nextPayload.quantitaIniziale ?? null,
        quantitaResidua: nextPayload.quantitaResidua ?? nextPayload.quantitaIniziale ?? null,
        unita: nextPayload.unita ?? '',
        categoria: nextPayload.categoria ?? '',
        tipoData: nextPayload.tipoData ?? null,
        conservazione: nextPayload.conservazione ?? '',
        ingredienti: nextPayload.ingredienti ?? [],
        note: nextPayload.note ?? '',
        stato: 'active',
        archiviatoIl: null,
        scartatoIl: null,
        createdAt: Date.now(),
      };
      const previous = get().batches;
      set({ batches: [created, ...previous] });
      localRevision += 1;
      pendingBatchSaves += 1;
      try {
        const { item } = await activeData.semi.batches.upsert(nextPayload);
        set({ batches: get().batches.map((b) => (b.id === tempId ? item : b)) });
        // Un upsert della stessa produzione rimasto in coda è ormai superato da
        // questa scrittura diretta: rimuoverlo evita che il flush successivo lo
        // riscriva con dati più vecchi. Il confronto usa la chiave di
        // registrazione (stabile) e, in mancanza, il lotto.
        await dropSuperseded(
          (m) =>
            m.kind === 'semi.batch.upsert' &&
            matchesBatch(m, {
              lotto: nextPayload.lotto,
              registrationKey: nextPayload.registrationKey,
            })
        );
        return item;
      } catch (err) {
        if (isOfflineError(err)) {
          await queueMutation('semi.batch.upsert', nextPayload, tempId);
          return created;
        }
        set({ batches: previous });
        throw err;
      } finally {
        pendingBatchSaves -= 1;
      }
    },
    updateBatch: async (patch) => {
      const previous = get().batches;
      const current = previous.find((b) => b.id === patch.id);
      if (!current) return;
      const now = new Date().toISOString();
      const merged: SemiProductBatch = {
        ...current,
        ...(patch.quantitaResidua !== undefined ? { quantitaResidua: patch.quantitaResidua } : {}),
        ...(patch.note !== undefined ? { note: patch.note } : {}),
        ...(patch.stato !== undefined
          ? {
              stato: patch.stato,
              archiviatoIl: patch.stato === 'archived' ? now : null,
              scartatoIl: patch.stato === 'discarded' ? now : null,
            }
          : {}),
      };
      set({ batches: previous.map((b) => (b.id === patch.id ? merged : b)) });
      localRevision += 1;
      pendingBatchSaves += 1;
      try {
        const { item } = await activeData.semi.batches.update(patch);
        set({ batches: get().batches.map((b) => (b.id === item.id ? item : b)) });
        // Un upsert/update dello stesso lotto ancora in coda riscriverebbe una
        // versione precedente (es. la quantità già consumata): va rimosso perché
        // superato da questa scrittura diretta.
        await dropSuperseded((m) => matchesBatch(m, { id: item.id, lotto: current.lotto }));
      } catch (err) {
        if (isOfflineError(err)) {
          await queueMutation('semi.batch.update', patch);
          return;
        }
        set({ batches: previous });
        throw err;
      } finally {
        pendingBatchSaves -= 1;
      }
    },
    consumeBatch: async (id, consumed, opts) => {
      const { item } = await activeData.semi.batches.consume({
        id,
        consumed,
        note: opts?.note,
        archiveIfEmpty: opts?.archiveIfEmpty,
      });
      set({ batches: get().batches.map((b) => (b.id === item.id ? item : b)) });
      // Un upsert ancora in coda per lo stesso lotto riporterebbe la quantità
      // residua a quella iniziale: va rimosso perché superato dal consumo.
      const lotto = get().batches.find((b) => b.id === item.id)?.lotto;
      await dropSuperseded((m) => matchesBatch(m, { id: item.id, lotto }));
    },
    load: async () => {
      // La risposta è già validata e normalizzata dal layer API (schema Zod):
      // qui restano solo le regole di presentazione — categoria di fallback per
      // i template storici e "Non assegnato" sempre presente.
      // Revisione al momento della richiesta: se durante l'attesa avviene una
      // scrittura locale, lo snapshot letto è più vecchio e va scartato.
      const revisionAtStart = localRevision;

      // Intenzione locale ancora in coda (salvataggio dei modelli non ancora
      // sincronizzato, tipicamente dopo un fallimento offline). È più recente
      // dello snapshot del server — che non la contiene — quindi va applicata
      // SIA quando la lettura riesce SIA quando fallisce. Applicarla solo a
      // lettura riuscita faceva sparire i prodotti creati offline a ogni rientro
      // nell'app senza rete: la lettura falliva e si usciva prima di leggerla.
      const companyId = getActiveCompany();
      const queued = companyId
        ? (await getPendingMutations(companyId)).filter((m) => m.kind === 'semi.templates.save')
        : [];

      let templates: SemiProductTemplate[] | null = null;
      let categories: string[] | null = null;
      try {
        const res = await activeData.semi.get();
        templates = res.templates;
        categories = res.categories;
      } catch (err) {
        // Lettura fallita (rete o payload non valido): NON sovrascrivere lo
        // stato locale con i valori predefiniti, altrimenti i modelli già
        // mostrati all'utente verrebbero sostituiti da prodotti fittizi.
        // L'errore va però segnalato all'osservabilità: senza questa traccia un
        // guasto della sola lettura resterebbe invisibile e l'utente vedrebbe
        // soltanto i prodotti "sparire" al rientro nell'app.
        captureError(err, { source: 'api', level: 'warning', context: { action: 'semi.get' } });
      }
      // Corsa lettura/scrittura: una modifica locale avvenuta mentre la richiesta
      // era in volo rende lo snapshot obsoleto (anche quando il salvataggio è già
      // concluso e `pendingSaves` è tornato a zero). Applicarlo farebbe sparire
      // dall'interfaccia il prodotto appena creato.
      if (localRevision !== revisionAtStart) return;
      // Se un salvataggio è appena partito, lo snapshot letto può essere più
      // vecchio della modifica locale: non applicarlo (evita di far sparire
      // dall'interfaccia un prodotto appena creato).
      if (pendingSaves > 0) return;
      // Applico l'ultima intenzione locale in coda, indipendentemente dall'esito
      // della lettura: è la verità più recente sull'anagrafica.
      if (queued.length > 0) {
        const payload = queued[queued.length - 1].payload as {
          templates: SemiProductTemplate[];
          categories: string[];
        };
        const queuedTemplates = payload.templates.length > 0
          ? payload.templates.map(t => (t.categoria ? t : { ...t, categoria: 'Non assegnato' }))
          : DEFAULT_TEMPLATES;
        const queuedCategories = payload.categories.length > 0 ? payload.categories : DEFAULT_CATEGORIES;
        const nextQueuedCategories = queuedCategories.includes('Non assegnato')
          ? queuedCategories
          : ['Non assegnato', ...queuedCategories];
        writeCache(companyId, queuedTemplates, nextQueuedCategories);
        set({
          templates: queuedTemplates,
          categories: nextQueuedCategories,
          loaded: true,
        });
        return;
      }
      if (templates === null || categories === null) {
        // Lettura fallita e nessuna modifica locale in coda: mantieni lo stato
        // corrente (niente prodotti fittizi, niente perdita di quanto mostrato).
        if (!get().loaded) set({ loaded: true });
        return;
      }
      // Lettura riuscita. Un elenco VUOTO non deve cancellare i prodotti noti:
      // il server può rispondere vuoto per un errore transitorio o perché il
      // salvataggio non è ancora arrivato. In tal caso preferiamo la cache
      // locale, così i prodotti non vengono rimpiazzati dai predefiniti.
      let sourceTemplates = templates;
      let sourceCategories = categories;
      if (templates.length === 0) {
        const cached = readCache(companyId);
        if (cached) {
          sourceTemplates = cached.templates;
          sourceCategories = cached.categories;
        }
      }
      const loadedTemplates = sourceTemplates.length > 0
        ? sourceTemplates.map(t => (t.categoria ? t : { ...t, categoria: 'Non assegnato' }))
        : DEFAULT_TEMPLATES;
      const loadedCategories = sourceCategories.length > 0 ? sourceCategories : DEFAULT_CATEGORIES;
      const nextCategories = loadedCategories.includes('Non assegnato')
        ? loadedCategories
        : ['Non assegnato', ...loadedCategories];
      writeCache(companyId, loadedTemplates, nextCategories);
      set({ templates: loadedTemplates, categories: nextCategories, loaded: true });
    },
    addTemplate: (template) => apply((s) => ({ ...s, templates: [...s.templates, template] })),
    removeTemplate: (nome) => apply((s) => ({
      ...s,
      templates: s.templates.filter(t => t.nome !== nome),
    })),
    removeIngredient: (templateNome, index) => apply((s) => ({
      ...s,
      templates: s.templates.map(t => {
        if (t.nome !== templateNome) return t;
        const ing = [...t.ingredienti];
        if (index >= 0 && index < ing.length) ing.splice(index, 1);
        return { ...t, ingredienti: ing };
      }),
    })),
    addIngredient: (templateNome, ingredient) => apply((s) => ({
      ...s,
      templates: s.templates.map(t => (
        t.nome === templateNome ? { ...t, ingredienti: [...t.ingredienti, ingredient] } : t
      )),
    })),
    updateTemplate: (nome, changes) => apply((s) => ({
      ...s,
      templates: s.templates.map(t => (t.nome === nome ? { ...t, ...changes } : t)),
    })),
    addCategory: async (name) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      if (get().categories.includes(trimmed)) return;
      await apply((s) => ({ ...s, categories: [...s.categories, trimmed] }));
    },
    renameCategory: async (oldName, newName) => {
      const trimmed = newName.trim();
      if (!trimmed || oldName === trimmed) return;
      const cats = get().categories;
      const idx = cats.indexOf(oldName);
      if (idx === -1) return;
      await apply((s) => {
        const nextCats = [...s.categories];
        nextCats[idx] = trimmed;
        // Aggiorna anche i template che usavano la vecchia categoria
        const nextTemplates = s.templates.map(t => (
          t.categoria === oldName ? { ...t, categoria: trimmed } : t
        ));
        return { templates: nextTemplates, categories: nextCats };
      });
    },
    removeCategory: (name) => apply((s) => ({
      categories: s.categories.filter(c => c !== name),
      // Rimuovi la categoria dai template che la usavano
      templates: s.templates.map(t => (
        t.categoria === name ? { ...t, categoria: undefined } : t
      )),
    })),
  };
});

// Dopo la sincronizzazione riallinea gli elenchi: i modelli/lotti accodati
// offline sono ora sul server e lo snapshot locale (eventualmente saltato in
// lettura per non perdere le modifiche) può essere sostituito da quello reale.
subscribeAfterFlush((kinds, idRemap) => {
  if (kinds.includes('semi.templates.save')) {
    void useSemiProductsStore.getState().load();
  }
  if (!kinds.some((k) => k.startsWith('semi.batch.'))) return;
  const { batches } = useSemiProductsStore.getState();
  let changed = false;
  const next = batches.map((batch) => {
    const real = idRemap[batch.id];
    if (!real) return batch;
    changed = true;
    return { ...batch, id: real };
  });
  if (changed) useSemiProductsStore.setState({ batches: next });
  void useSemiProductsStore.getState().loadBatches();
});
