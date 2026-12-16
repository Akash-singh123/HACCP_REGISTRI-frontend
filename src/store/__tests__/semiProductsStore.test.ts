import { describe, it, expect, vi, beforeEach } from 'vitest';

// API sostituita da uno stub controllabile: la logica dello store (anteprima
// ottimistica, corsa lettura/scrittura, separazione anagrafica/lotti) è quella
// vera. Le letture vengono risolte manualmente per simulare richieste lente.
vi.mock('@/lib/api', () => {
  let active: string | null = 'co-test';
  class ApiError extends Error {
    status: number;
    code?: string;
    constructor(message: string, status = 500, code?: string) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
      this.code = code;
    }
  }
  const batchFrom = (p: Record<string, unknown>) => ({
    id: (p.id as string) ?? 'srv-batch',
    prodotto: (p.prodotto as string) ?? '',
    lotto: (p.lotto as string) ?? '',
    dataProduzione: (p.dataProduzione as string) ?? '',
    dataScadenza: (p.dataScadenza as string) ?? '',
    quantitaIniziale: (p.quantitaIniziale as number) ?? null,
    quantitaResidua: (p.quantitaResidua as number) ?? (p.quantitaIniziale as number) ?? null,
    unita: (p.unita as string) ?? '',
    categoria: (p.categoria as string) ?? '',
    ingredienti: (p.ingredienti as unknown[]) ?? [],
    note: (p.note as string) ?? '',
    stato: 'active' as const,
    archiviatoIl: null,
    scartatoIl: null,
    createdAt: 0,
  });
  return {
    ApiError,
    isOfflineError: (err: unknown) => err instanceof ApiError && err.status === 0,
    getActiveCompany: () => active,
    setActiveCompany: (id: string | null) => {
      active = id;
    },
    getActiveLocation: () => 'loc-1',
    activeData: {
      semi: {
        get: vi.fn(async () => ({ templates: [], categories: [] })),
        save: vi.fn(async () => ({ ok: true })),
        batches: {
          list: vi.fn(async () => ({ items: [] })),
          upsert: vi.fn(async (p: Record<string, unknown>) => ({ item: batchFrom(p) })),
          update: vi.fn(async (p: Record<string, unknown>) => ({ item: batchFrom(p) })),
          consume: vi.fn(async () => ({ item: batchFrom({}) })),
        },
      },
    },
  };
});

import { activeData, ApiError, setActiveCompany } from '@/lib/api';
import { countPendingMutations, getPendingMutations, removePendingMutation } from '@/lib/offlineQueue';
import { useSemiProductsStore } from '@/store/semiProductsStore';

const get = vi.mocked(activeData.semi.get);
const save = vi.mocked(activeData.semi.save);
const listBatches = vi.mocked(activeData.semi.batches.list);
const companyId = 'co-test';

beforeEach(async () => {
  vi.clearAllMocks();
  get.mockResolvedValue({ templates: [], categories: [] });
  save.mockImplementation(async () => ({ ok: true }));
  listBatches.mockResolvedValue({ items: [] });
  setActiveCompany(companyId);
  // Isola i test: svuota la cache locale dell'anagrafica e la coda offline.
  localStorage.clear();
  for (const mutation of await getPendingMutations(companyId)) {
    await removePendingMutation(mutation.key);
  }
  useSemiProductsStore.setState({
    templates: [],
    categories: [],
    loaded: false,
    batches: [],
    batchesLoaded: false,
  });
});

describe('semiProductsStore', () => {
  it('applica lo snapshot del server quando non ci sono scritture locali', async () => {
    get.mockResolvedValueOnce({
      templates: [{ nome: 'Ragù', categoria: 'Salse', allergeni: [], contaminazioneCrociata: [], ingredienti: [{ nome: 'Carne' }] }],
      categories: ['Salse'],
    });

    await useSemiProductsStore.getState().load();

    const { templates, categories } = useSemiProductsStore.getState();
    expect(templates.map((t) => t.nome)).toEqual(['Ragù']);
    expect(categories).toContain('Salse');
    expect(categories).toContain('Non assegnato');
  });

  it('non perde un prodotto creato mentre una lettura è in volo (corsa lettura/scrittura)', async () => {
    // Lettura che resta in sospeso finché non la risolviamo noi.
    let resolveGet: (v: { templates: unknown[]; categories: string[] }) => void = () => {};
    get.mockImplementationOnce(
      () => new Promise((r) => {
        resolveGet = r as typeof resolveGet;
      }),
    );

    const loading = useSemiProductsStore.getState().load();

    // L'utente crea il prodotto mentre la lettura è ancora in volo.
    await useSemiProductsStore.getState().addTemplate({
      nome: 'Sugo Bolognese',
      allergeni: [],
      contaminazioneCrociata: [],
      ingredienti: [{ nome: 'Carne macinata' }, { nome: 'Passata di pomodoro' }],
    });

    // Lo snapshot del server è più vecchio: non contiene il nuovo prodotto.
    resolveGet({ templates: [], categories: [] });
    await loading;

    const nomi = useSemiProductsStore.getState().templates.map((t) => t.nome);
    expect(nomi).toContain('Sugo Bolognese');
  });

  it('registrare una preparazione non altera l\'anagrafica dei prodotti', async () => {
    useSemiProductsStore.setState({
      templates: [{ nome: 'Sugo Bolognese', allergeni: [], contaminazioneCrociata: [], ingredienti: [{ nome: 'Carne macinata' }] }],
    });

    await useSemiProductsStore.getState().addBatch({
      prodotto: 'Sugo Bolognese',
      lotto: 'SB-20261210-01',
      dataProduzione: '2026-12-10',
      dataScadenza: '2026-12-13',
      ingredienti: [{ nome: 'Carne macinata', lotto: 'L1' }],
    });

    const state = useSemiProductsStore.getState();
    expect(state.templates.map((t) => t.nome)).toEqual(['Sugo Bolognese']);
    expect(state.templates[0].ingredienti).toEqual([{ nome: 'Carne macinata' }]);
    expect(state.batches).toHaveLength(1);
    expect(state.batches[0].prodotto).toBe('Sugo Bolognese');
  });

  it('non perde un lotto registrato mentre una lettura lotti è in volo', async () => {
    let resolveList: (v: { items: unknown[] }) => void = () => {};
    listBatches.mockImplementationOnce(
      () => new Promise((r) => {
        resolveList = r as typeof resolveList;
      }),
    );

    const loading = useSemiProductsStore.getState().loadBatches();

    await useSemiProductsStore.getState().addBatch({ prodotto: 'Ragù', lotto: 'RG-1' });

    resolveList({ items: [] });
    await loading;

    expect(useSemiProductsStore.getState().batches).toHaveLength(1);
    expect(useSemiProductsStore.getState().batches[0].lotto).toBe('RG-1');
  });

  it('serializza i salvataggi: il server riceve per ultimo lo snapshot più recente', async () => {
    // Salvataggi bloccati finché non li risolviamo: la serializzazione deve
    // impedire al secondo di partire prima che il primo sia concluso.
    const resolvers: Array<(v: { ok: boolean }) => void> = [];
    save.mockImplementation(
      () => new Promise((resolve) => {
        resolvers.push(resolve);
      }),
    );

    const first = useSemiProductsStore.getState().addTemplate({
      nome: 'Sugo Bolognese',
      allergeni: [],
      contaminazioneCrociata: [],
      ingredienti: [{ nome: 'Carne macinata' }],
    });
    const second = useSemiProductsStore.getState().addTemplate({
      nome: 'Ragù',
      allergeni: [],
      contaminazioneCrociata: [],
      ingredienti: [{ nome: 'Carne macinata' }],
    });

    await new Promise((r) => setTimeout(r, 0));
    // Il secondo salvataggio non è ancora partito.
    expect(save).toHaveBeenCalledTimes(1);

    resolvers[0]({ ok: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(save).toHaveBeenCalledTimes(2);

    // L'ultima scrittura contiene entrambi i prodotti: nessuna sovrascrittura
    // da parte di uno snapshot più vecchio.
    const last = save.mock.calls[1][0] as { templates: { nome: string }[] };
    expect(last.templates.map((t) => t.nome)).toEqual(
      expect.arrayContaining(['Sugo Bolognese', 'Ragù']),
    );

    resolvers[1]({ ok: true });
    await Promise.all([first, second]);
  });

  it('rimuove dalla coda un salvataggio superato da una scrittura diretta riuscita', async () => {
    // Primo salvataggio offline: finisce in coda.
    save.mockRejectedValueOnce(new ApiError('offline', 0));
    await useSemiProductsStore.getState().addTemplate({
      nome: 'Sugo Bolognese',
      allergeni: [],
      contaminazioneCrociata: [],
      ingredienti: [{ nome: 'Carne macinata' }],
    });
    expect(await countPendingMutations(companyId)).toBe(1);

    // Torna online: un nuovo salvataggio diretto riesce e rende superata la
    // voce in coda, che altrimenti al prossimo flush riporterebbe il server
    // allo stato precedente (senza il prodotto appena creato).
    await useSemiProductsStore.getState().addTemplate({
      nome: 'Ragù',
      allergeni: [],
      contaminazioneCrociata: [],
      ingredienti: [{ nome: 'Carne macinata' }],
    });
    expect(await countPendingMutations(companyId)).toBe(0);
  });

  it('a ogni rientro mostra i prodotti creati offline anche se la lettura fallisce', async () => {
    // Creazione offline: il salvataggio fallisce e finisce in coda.
    save.mockRejectedValueOnce(new ApiError('offline', 0));
    await useSemiProductsStore.getState().addTemplate({
      nome: 'Pesto',
      allergeni: [],
      contaminazioneCrociata: [],
      ingredienti: [{ nome: 'Basilico' }, { nome: 'Pinoli' }],
    });
    expect(await countPendingMutations(companyId)).toBe(1);

    // Rientro nell'app: lo store riparte dai valori iniziali e la lettura dal
    // server fallisce (nessuna rete). Il prodotto accodato deve riapparire,
    // altrimenti "sparisce" a ogni riapertura senza connessione.
    useSemiProductsStore.setState({
      templates: [],
      categories: [],
      loaded: false,
      batches: [],
      batchesLoaded: false,
    });
    get.mockRejectedValueOnce(new ApiError('offline', 0));

    await useSemiProductsStore.getState().load();

    expect(useSemiProductsStore.getState().templates.map((t) => t.nome)).toContain('Pesto');
  });

  it('non riporta ai predefiniti quando il server risponde vuoto ma i prodotti sono noti', async () => {
    // L'utente crea un prodotto: oltre al salvataggio viene memorizzata la
    // cache locale dell'anagrafica.
    await useSemiProductsStore.getState().addTemplate({
      nome: 'Pesto',
      allergeni: [],
      contaminazioneCrociata: [],
      ingredienti: [{ nome: 'Basilico' }, { nome: 'Pinoli' }],
    });
    expect(localStorage.getItem('alimex.semi.v1.' + companyId)).toBeTruthy();

    // Rientro nell'app: lo store riparte dai predefiniti e il server risponde
    // vuoto (errore transitorio / salvataggio non ancora arrivato). I prodotti
    // dell'utente NON devono essere sostituiti dai tre predefiniti.
    useSemiProductsStore.setState({
      templates: [],
      categories: [],
      loaded: false,
      batches: [],
      batchesLoaded: false,
    });
    get.mockResolvedValueOnce({ templates: [], categories: [] });

    await useSemiProductsStore.getState().load();

    const nomi = useSemiProductsStore.getState().templates.map((t) => t.nome);
    expect(nomi).toContain('Pesto');
    expect(nomi).not.toContain('Salsa base');
  });

  it('rimuove dalla coda un lotto superato da una scrittura diretta riuscita', async () => {
    const upsert = vi.mocked(activeData.semi.batches.upsert);
    upsert.mockRejectedValueOnce(new ApiError('offline', 0));
    await useSemiProductsStore.getState().addBatch({ prodotto: 'Ragù', lotto: 'RG-1' });
    expect(await countPendingMutations(companyId)).toBe(1);

    upsert.mockImplementation(async (p) => ({
      item: {
        id: 'srv-batch',
        prodotto: p.prodotto,
        lotto: p.lotto,
        dataProduzione: p.dataProduzione ?? '',
        dataScadenza: p.dataScadenza ?? '',
        quantitaIniziale: p.quantitaIniziale ?? null,
        quantitaResidua: p.quantitaResidua ?? null,
        unita: p.unita ?? '',
        categoria: p.categoria ?? '',
        tipoData: p.tipoData ?? null,
        conservazione: p.conservazione ?? '',
        ingredienti: p.ingredienti ?? [],
        note: p.note ?? '',
        stato: 'active' as const,
        archiviatoIl: null,
        scartatoIl: null,
        createdAt: 0,
      },
    }));
    await useSemiProductsStore.getState().addBatch({ prodotto: 'Ragù', lotto: 'RG-1' });
    expect(await countPendingMutations(companyId)).toBe(0);
  });

  it('salva e recupera gli allergeni come proprietà permanente del prodotto', async () => {
    await useSemiProductsStore.getState().addTemplate({
      nome: 'Burro fatto in casa',
      allergeni: ['latte'],
      contaminazioneCrociata: [],
      ingredienti: [{ nome: 'Latte' }],
    });

    const created = useSemiProductsStore.getState().templates.find((t) => t.nome === 'Burro fatto in casa');
    expect(created?.allergeni).toEqual(['latte']);

    // Gli allergeni sono modificabili: aggiunta e rimozione si riflettono sul
    // prodotto e vengono persistite nel salvataggio successivo.
    await useSemiProductsStore.getState().updateTemplate('Burro fatto in casa', {
      allergeni: ['latte', 'frutta_guscio'],
    });
    expect(
      useSemiProductsStore.getState().templates.find((t) => t.nome === 'Burro fatto in casa')?.allergeni,
    ).toEqual(['latte', 'frutta_guscio']);

    const last = save.mock.calls[save.mock.calls.length - 1][0] as {
      templates: { nome: string; allergeni?: string[] }[];
    };
    expect(last.templates.find((t) => t.nome === 'Burro fatto in casa')?.allergeni).toEqual([
      'latte',
      'frutta_guscio',
    ]);
  });
});
