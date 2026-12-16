import { create } from 'zustand';
import {
  activeData,
  getActiveLocation,
  isOfflineError,
  type NonconformityPayload,
  type NonconformityEvent,
} from '@/lib/api';
import type { Nonconformity } from '@/types/haccp';
import { deriveRecordEvents } from '@/lib/compliance';
import type { Equipment, HaccpRecord } from '@/types/haccp';

/** Campi di una non conformità privi dell'id (assegnato dal backend). */
export type NonconformityInput = Omit<NonconformityPayload, 'id'>;

interface NonconformityState {
  items: Nonconformity[];
  loading: boolean;
  /** Carica il registro centrale (tutte le sedi dell'azienda). */
  load: () => Promise<void>;
  create: (input: NonconformityInput) => Promise<void>;
  update: (id: string, input: NonconformityInput) => Promise<void>;
  setStatus: (
    id: string,
    payload: { status: Nonconformity['status']; correctiveAction?: string; verification?: string }
  ) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /**
   * Genera automaticamente le non conformità dagli eventi dei registri
   * (temperature fuori range, sanificazione non eseguita). Idempotente lato
   * server: le voci già presenti non vengono ricreate. Ritorna il numero di
   * nuove voci effettivamente create.
   */
  syncFromRecords: (records: HaccpRecord[], equipment: Equipment[]) => Promise<number>;
}

/** Stato prevalente: prima le aperte, poi quelle in gestione e infine le chiuse. */
const STATUS_RANK: Record<Nonconformity['status'], number> = {
  open: 0,
  in_progress: 1,
  closed: 2,
};

const SEVERITY_RANK: Record<Nonconformity['severity'], number> = {
  high: 0,
  medium: 1,
  low: 2,
};

/** Ordina per stato, poi gravità, poi data di rilevazione decrescente. */
function sortItems(items: Nonconformity[]): Nonconformity[] {
  return [...items].sort(
    (a, b) =>
      STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      (b.detectedOn ?? '').localeCompare(a.detectedOn ?? '') ||
      b.createdAt.localeCompare(a.createdAt)
  );
}

export const useNonconformitiesStore = create<NonconformityState>((set, get) => ({
  items: [],
  loading: false,
  load: async () => {
    set({ loading: true });
    try {
      const { items } = await activeData.nonconformities.list();
      set({ items: sortItems(items) });
    } finally {
      set({ loading: false });
    }
  },
  create: async (input) => {
    const { item } = await activeData.nonconformities.upsert(input);
    set({ items: sortItems([...get().items, item]) });
  },
  update: async (id, input) => {
    const { item } = await activeData.nonconformities.upsert({ id, ...input });
    set({ items: sortItems(get().items.map((i) => (i.id === id ? item : i))) });
  },
  setStatus: async (id, payload) => {
    const previous = get().items;
    // Aggiornamento ottimistico: la risposta del server è comunque autorevole.
    set({
      items: sortItems(
        previous.map((i) =>
          i.id === id
            ? {
                ...i,
                status: payload.status,
                correctiveAction: payload.correctiveAction ?? i.correctiveAction,
                verification: payload.verification ?? i.verification,
              }
            : i
        )
      ),
    });
    try {
      const { item } = await activeData.nonconformities.setStatus({ id, ...payload });
      set({ items: sortItems(get().items.map((i) => (i.id === id ? item : i))) });
    } catch (err) {
      if (!isOfflineError(err)) set({ items: previous });
      throw err;
    }
  },
  remove: async (id) => {
    const previous = get().items;
    set({ items: previous.filter((i) => i.id !== id) });
    try {
      await activeData.nonconformities.remove(id);
    } catch (err) {
      if (!isOfflineError(err)) set({ items: previous });
      throw err;
    }
  },
  syncFromRecords: async (records, equipment) => {
    const events: NonconformityEvent[] = [];
    for (const record of records) {
      events.push(...deriveRecordEvents(record, equipment));
    }
    if (events.length === 0) return 0;
    const { created } = await activeData.nonconformities.syncEvents(events, getActiveLocation() ?? undefined);
    if (created > 0) {
      const { items } = await activeData.nonconformities.list();
      set({ items: sortItems(items) });
    }
    return created;
  },
}));
