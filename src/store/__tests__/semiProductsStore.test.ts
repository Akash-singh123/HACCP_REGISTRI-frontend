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

import { activeData, setActiveCompany } from '@/lib/api';
import { useSemiProductsStore } from '@/store/semiProductsStore';

const get = vi.mocked(activeData.semi.get);
const listBatches = vi.mocked(activeData.semi.batches.list);
const companyId = 'co-test';

beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue({ templates: [], categories: [] });
  listBatches.mockResolvedValue({ items: [] });
  setActiveCompany(companyId);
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
      templates: [{ nome: 'Ragù', categoria: 'Salse', ingredienti: [{ nome: 'Carne' }] }],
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
      templates: [{ nome: 'Sugo Bolognese', ingredienti: [{ nome: 'Carne macinata' }] }],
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
});
