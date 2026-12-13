// src/lib/legalContent.ts
// DATI LEGALI CENTRALIZZATI
//
// Questo file contiene l'unico punto in cui sono definiti i dati identificativi
// del titolare del trattamento e del fornitore del servizio.
//
// IMPORTANTE: i campi marcati con il valore segnaposto "[DA COMPLETARE]" NON
// devono essere pubblicati online così come sono. Vanno compilati con i dati
// reali dell'azienda prima della messa in produzione. Tenerli centralizzati
// evita di dover modificare più pagine quando i dati saranno disponibili.
//
// Nota: nessuno di questi valori è inventato. Se un dato manca, resta il
// segnaposto e viene elencato nel report finale (sezione "C – Informazioni che
// devo fornirti").

/** Valore mostrato quando un dato aziendale non è ancora stato fornito. */
export const PLACEHOLDER = '[DA COMPLETARE]';

export interface LegalEntity {
  /** Ragione sociale / denominazione del titolare del trattamento. */
  ragioneSociale: string;
  /** Forma giuridica (es. "S.r.l.", "S.n.c.", "Ditta individuale"). */
  formaGiuridica: string;
  /** Indirizzo della sede legale. */
  sedeLegale: string;
  /** Partita IVA (obbligatoria nei rapporti commerciali). */
  partitaIva: string;
  /** Codice fiscale, se diverso dalla P.IVA. */
  codiceFiscale: string;
  /** Numero di iscrizione alla Camera di Commercio / REA, se applicabile. */
  rea: string;
  /** Email di contatto generale. */
  email: string;
  /** Email dedicata alla privacy e all'esercizio dei diritti degli interessati. */
  emailPrivacy: string;
  /** Recapito telefonico ufficiale. */
  telefono: string;
  /** Eventuale responsabile della protezione dei dati (DPO), se nominato. */
  dpo: string;
  /** Paese/fornitore di hosting dove risiedono i dati. */
  hosting: string;
}

/**
 * Dati del titolare. Sostituire i segnaposto con i dati reali.
 * Vedi la sezione "C – Informazioni che devo fornirti" del report.
 */
export const LEGAL_ENTITY: LegalEntity = {
  ragioneSociale: PLACEHOLDER,
  formaGiuridica: PLACEHOLDER,
  sedeLegale: PLACEHOLDER,
  partitaIva: PLACEHOLDER,
  codiceFiscale: '',
  rea: '',
  email: PLACEHOLDER,
  emailPrivacy: PLACEHOLDER,
  telefono: PLACEHOLDER,
  dpo: '',
  hosting: PLACEHOLDER,
};

/** True quando un campo contiene ancora il segnaposto o è vuoto. */
export function isMissing(value: string): boolean {
  return !value || value === PLACEHOLDER;
}

/**
 * Versione dell'informativa: va incrementata a ogni modifica sostanziale di
 * Privacy/Cookie Policy. (La versione del consenso è in `consent.ts`.)
 */
export const LEGAL_DOC_VERSION = '1.0';
/** Data di ultimo aggiornamento mostrata nelle pagine legali (formato IT). */
export const LEGAL_LAST_UPDATE = '—';

/** Elenco dei dati mancanti, utili per il report e per la checklist interna. */
export function missingLegalFields(): { field: string; label: string }[] {
  const checks: { field: keyof LegalEntity; label: string }[] = [
    { field: 'ragioneSociale', label: 'Ragione sociale' },
    { field: 'formaGiuridica', label: 'Forma giuridica' },
    { field: 'sedeLegale', label: 'Sede legale' },
    { field: 'partitaIva', label: 'Partita IVA' },
    { field: 'email', label: 'Email di contatto' },
    { field: 'emailPrivacy', label: 'Email privacy' },
    { field: 'telefono', label: 'Telefono' },
    { field: 'hosting', label: 'Fornitore di hosting / ubicazione dati' },
  ];
  return checks
    .filter(({ field }) => isMissing(LEGAL_ENTITY[field]))
    .map(({ field, label }) => ({ field, label }));
}
