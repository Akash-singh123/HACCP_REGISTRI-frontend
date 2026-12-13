// src/lib/consent.ts
// GESTIONE DEL CONSENSO (cookie e tecnologie di tracciamento).
//
// Riferimenti: Regolamento (UE) 2016/679 (GDPR) e linee guida del Garante
// Privacy sui cookie e altri strumenti di tracciamento.
//
// Alimex NON utilizza cookie o script di profilazione, analytics o marketing di
// terze parti. Questo modulo implementa comunque un gestore di consenso reale e
// riutilizzabile, con categorie e preferenze revocabili, così che eventuali
// future integrazioni siano già vincolate al consenso dell'utente.
//
// Regole applicate:
//   - i cookie/lo storage "necessari" (login, sicurezza, funzionamento offline)
//     non richiedono consenso e non possono essere disattivati;
//   - le categorie NON necessarie sono attive solo dopo un consenso esplicito
//     e sono bloccate per impostazione predefinita ("blocco preventivo");
//   - rifiutare o revocare il consenso è semplice quanto accettarlo;
//   - la scelta è memorizzata localmente (chiave tecnica) e può essere
//     modificata in qualsiasi momento.

/** Categorie di consenso. `necessary` è sempre attiva e non revocabile. */
export type ConsentCategory = 'necessary' | 'analytics' | 'marketing';

/** Consenso non necessario attivabile dall'utente. */
export type OptionalCategory = Exclude<ConsentCategory, 'necessary'>;

export const OPTIONAL_CATEGORIES: OptionalCategory[] = ['analytics', 'marketing'];

export interface ConsentState {
  /** Versione dell'informativa: al cambio le preferenze vanno rinnovate. */
  version: number;
  /** Categorie non necessarie accettate. */
  analytics: boolean;
  marketing: boolean;
  /** Momento della scelta (epoch ms). 0 = nessuna scelta registrata. */
  decidedAt: number;
}

const STORAGE_KEY = 'alimex-consent-v1';
/** Incrementare quando cambia l'informativa o l'elenco delle categorie. */
export const CONSENT_VERSION = 1;

const EMPTY: ConsentState = {
  version: CONSENT_VERSION,
  analytics: false,
  marketing: false,
  decidedAt: 0,
};

/** Etichette e descrizioni mostrate all'utente nel banner e nelle preferenze. */
export const CATEGORY_INFO: Record<
  ConsentCategory,
  { label: string; description: string }
> = {
  necessary: {
    label: 'Necessari (sempre attivi)',
    description:
      'Indispensabili per il funzionamento del servizio: accesso sicuro, gestione della sessione, sicurezza e conservazione dei dati in locale per l’uso offline. Non possono essere disattivati.',
  },
  analytics: {
    label: 'Statistici',
    description:
      'Servirebbero a misurare in forma aggregata l’uso del servizio. Al momento non è attivo alcuno strumento statistico di terze parti.',
  },
  marketing: {
    label: 'Marketing e profilazione',
    description:
      'Servirebbero a mostrare annunci o contenuti personalizzati. Al momento non è attivo alcuno strumento di marketing o profilazione.',
  },
};

// ── Lettura e scrittura su storage locale ──────────────────────────────────

function read(): ConsentState {
  try {
    if (typeof localStorage === 'undefined') return { ...EMPTY };
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...EMPTY };
    const parsed = JSON.parse(raw) as Partial<ConsentState>;
    // Preferenze di una versione precedente dell'informativa: si richiede di
    // nuovo la scelta (decidedAt azzerato).
    if (parsed.version !== CONSENT_VERSION) return { ...EMPTY };
    return {
      version: CONSENT_VERSION,
      analytics: parsed.analytics === true,
      marketing: parsed.marketing === true,
      decidedAt: typeof parsed.decidedAt === 'number' ? parsed.decidedAt : 0,
    };
  } catch {
    return { ...EMPTY };
  }
}

function persist(next: ConsentState): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* storage non disponibile: la scelta resta solo in memoria */
  }
}

// ── Store osservabile ──────────────────────────────────────────────────────

interface Snapshot {
  consent: ConsentState;
  /** True quando l'utente ha già espresso una scelta valida. */
  decided: boolean;
  /** Apertura del pannello preferenze (da footer, Cookie Policy, ecc.). */
  preferencesOpen: boolean;
}

let current: ConsentState = read();
let preferencesOpen = false;
let snapshot: Snapshot = build();
const listeners = new Set<() => void>();

function build(): Snapshot {
  return {
    consent: current,
    decided: current.decidedAt > 0,
    preferencesOpen,
  };
}

function notify(): void {
  snapshot = build();
  for (const listener of listeners) listener();
}

export function subscribeConsent(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getConsentSnapshot(): Snapshot {
  return snapshot;
}

// ── API pubblica ───────────────────────────────────────────────────────────

/** True se l'utente ha già scelto (accettato o rifiutato). */
export function isConsentDecided(): boolean {
  return current.decidedAt > 0;
}

/** True se la categoria indicata è attiva. `necessary` è sempre attiva. */
export function hasConsent(category: ConsentCategory): boolean {
  if (category === 'necessary') return true;
  if (current.decidedAt === 0) return false; // blocco preventivo
  return current[category] === true;
}

/** Salva una scelta personalizzata per le sole categorie opzionali. */
export function saveConsent(choice: Partial<Record<OptionalCategory, boolean>>): void {
  current = {
    version: CONSENT_VERSION,
    analytics: choice.analytics === true,
    marketing: choice.marketing === true,
    decidedAt: Date.now(),
  };
  persist(current);
  preferencesOpen = false;
  notify();
}

/** Accetta tutte le categorie opzionali. */
export function acceptAllConsent(): void {
  saveConsent({ analytics: true, marketing: true });
}

/** Rifiuta tutte le categorie opzionali (solo necessari). */
export function rejectAllConsent(): void {
  saveConsent({ analytics: false, marketing: false });
}

/** Azzera la scelta: alla prossima visita il banner ricompare. */
export function resetConsent(): void {
  current = { ...EMPTY };
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* niente da pulire */
  }
  notify();
}

/** Apre il pannello delle preferenze (banner o link nel footer/Cookie Policy). */
export function openConsentPreferences(): void {
  preferencesOpen = true;
  notify();
}

/** Chiude il pannello delle preferenze senza modificare la scelta. */
export function closeConsentPreferences(): void {
  preferencesOpen = false;
  notify();
}

/** Solo per i test: riporta il modulo allo stato iniziale. */
export function __resetConsentForTests(): void {
  current = { ...EMPTY };
  preferencesOpen = false;
  notify();
}
