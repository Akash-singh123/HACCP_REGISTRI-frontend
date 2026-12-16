export type EquipmentKind = 'freezer' | 'fridge';

/** Attrezzatura di conservazione dell'azienda (frigorifero o congelatore). */
export interface Equipment {
  id: string;
  kind: EquipmentKind;
  name: string;
  position: number;
}

/**
 * Esito di una voce del piano di sanificazione nella checklist di una giornata.
 * Distingue tre situazioni (D5):
 *   - "programmata": voce prevista dal piano per la data, non ancora svolta e
 *     senza giustificazione (`done = false`, `justification` assente);
 *   - "eseguita": `done = true`;
 *   - "non eseguita con giustificazione": `done = false` ma `justification`
 *     valorizzata con la motivazione dello scostamento.
 * `done` resta il campo storico (retro-compatibile); la giustificazione è
 * opzionale nei registri precedenti a questa funzione.
 */
export interface CleaningCheck {
  itemId: string;
  area: string;
  activity: string;
  done: boolean;
  /** Motivazione del mancato svolgimento (richiesta solo se `done = false`). */
  justification?: string;
}

export interface HaccpRecord {
    id: string;
    date: string; // YYYY-MM-DD format
    /**
     * Sede a cui appartiene il registro. Con più sedi l'identità del registro
     * giornaliero è (sede, data); le aziende a sede unica usano la predefinita.
     */
    locationId?: string;
    /**
     * Mappa dinamica delle temperature rilevate: chiave = id attrezzatura,
     * valore = temperatura in °C. I registri storici usano le chiavi
     * {freezer, fridge1, fridge2}, mantenute come id delle attrezzature di default.
     */
    temperatures: Record<string, number>;
    cleaning: {
      equipment: boolean;
      surfaces: boolean;
      utensils: boolean;
      floors: boolean;
      refrigerators: boolean;
      walls: boolean;
      lighting: boolean;
      doors: boolean;
      shelves: boolean;
      toilets: boolean;
      wasteContainers: boolean;
      ovens: boolean;
    };
    /**
     * Esito della checklist guidata del piano di sanificazione (opzionale:
     * assente nei registri storici, che restano leggibili).
     */
    cleaningPlan?: CleaningCheck[];
    notes?: string;
    signature?: string; // base64 image
    /**
     * Attribuzione all'operatore (audit D8). È una CONFERMA ELETTRONICA legata
     * all'account, NON una firma elettronica qualificata (eIDAS).
     * Assenti nei registri storici, precedenti a questa funzione.
     */
    createdBy?: string | null;
    updatedBy?: string | null;
    signedBy?: string | null;
    signedByName?: string | null;
    signedAt?: string | null;
    createdAt: string;
    updatedAt: string;
  }
  
  export interface CompanyInfo {
    name: string;
    piva: string;
    address?: string;
  }

  /**
   * Snapshot precedente di un registro giornaliero (versioning, audit D7/B11).
   * Conservato quando il registro viene modificato (`update`) o eliminato
   * (`delete`), così da rendere tracciabili le correzioni.
   */
  export interface HaccpRecordVersion {
    id: string;
    date: string;
    locationId?: string | null;
    changeKind: 'update' | 'delete';
    /** Operatore della variazione (conferma elettronica legata all'account). */
    changedBy?: string | null;
    versionAt: string;
    temperatures: Record<string, number> | null;
    cleaning: HaccpRecord['cleaning'] | null;
    cleaningPlan: CleaningCheck[];
    notes: string;
    createdBy?: string | null;
    updatedBy?: string | null;
    signedBy?: string | null;
    signedByName?: string | null;
    signedAt?: string | null;
    createdAt: string | null;
    updatedAt: string | null;
  }

  /** Origine di una non conformità: evento che l'ha generata. */
  export type NonconformitySource =
    | 'temperature'
    | 'cleaning'
    | 'expiry'
    | 'allergen'
    | 'receiving'
    | 'blast'
    | 'pest'
    | 'manual';

  export type NonconformitySeverity = 'low' | 'medium' | 'high';
  export type NonconformityStatus = 'open' | 'in_progress' | 'closed';

  /**
   * Non conformità registrata (audit D4/B8). A differenza dell'elenco DERIVATO
   * del cruscotto (calcolato a runtime dagli avvisi), questa è una voce
   * PERSISTENTE con azione correttiva e verifica di efficacia, generata
   * automaticamente da eventi o inserita manualmente (Reg. CE 852/2004, art. 5).
   */
  export interface Nonconformity {
    id: string;
    locationId?: string | null;
    source: NonconformitySource;
    severity: NonconformitySeverity;
    title: string;
    description: string;
    /** Giorno a cui si riferisce l'evento (YYYY-MM-DD). */
    detectedOn?: string | null;
    status: NonconformityStatus;
    correctiveAction: string;
    verification: string;
    /** Prodotto/lotto coinvolto (audit §3, §7). */
    affectedProduct?: string;
    /** Valutazione del rischio sul prodotto/processo (Reg. CE 852/2004 art. 5). */
    riskAssessment?: string;
    /** Decisione sul prodotto: mantenuto, isolato, scartato/distrutto. */
    productDecision?: string;
    /** Riferimento all'evento origine (es. id attrezzatura, voce del piano). */
    sourceRef?: string | null;
    createdBy?: string | null;
    updatedBy?: string | null;
    closedBy?: string | null;
    closedAt?: string | null;
    createdAt: string;
    updatedAt: string;
  }

  export interface HaccpSettings {
    company: CompanyInfo;
    defaultSignature?: string;
  }
  
  export interface GenerationRequest {
    startDate: string;
    endDate: string;
    signature: string;
    company: CompanyInfo;
  }