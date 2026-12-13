// src/printing/service/diagnostics.ts
// Diagnostica della stampa: una sequenza di test che individua il PRIMO punto
// in cui il processo si interrompe (rilevamento, connessione, canale, servizio,
// protocollo, generazione, dimensione, invio, risposta, errori/timeout).
//
// Regola di onestà: quando il canale non espone lo stato della stampante (BLE),
// l'esito dell'invio viene dichiarato come "inviato", MAI come "stampato".
// Nessun test simula un risultato positivo.

import type { PrinterConfig, PrintProtocol } from '@/lib/api';
import { protocolMismatch } from '../core/profiles';
import { resolveFormat } from '../core/types';
import { printerRegistry } from './printerRegistry';
import { buildDocumentBytes, sendBytes } from './printService';
import { patternDocument } from './testPatterns';
import type { PrintTransport, TransportInspection } from '../transports';

export type DiagnosticStatus = 'passed' | 'failed' | 'skipped';

/** Esito di un singolo test della diagnostica. */
export interface DiagnosticTestResult {
  id: string;
  /** Nome del test (numerato, come richiesto). */
  name: string;
  status: DiagnosticStatus;
  /** Descrizione tecnica del risultato. */
  description: string;
  /** Errore rilevato, se presente. */
  error?: string;
  /** Possibile soluzione, quando il test fallisce. */
  solution?: string;
  /** Correzione applicabile con un clic (es. cambio protocollo). */
  fix?: { protocol: PrintProtocol; label: string };
}

/** Report completo della diagnostica, pronto da mostrare e salvare. */
export interface DiagnosticReport {
  printerId: string;
  printerName: string;
  startedAt: string;
  durationMs: number;
  tests: DiagnosticTestResult[];
  summary: { passed: number; failed: number; skipped: number };
  /**
   * true solo se il canale consente di verificare che la stampa sia avvenuta.
   * Con BLE resta false: l'invio è certo, la stampa fisica no.
   */
  physicalPrintVerifiable: boolean;
}

/** Tempo massimo per singola operazione: oltre, è considerato un timeout. */
const TEST_TIMEOUT_MS = 20000;

/** Avvolge una promessa con un limite di tempo, così la diagnostica non si blocca. */
function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout di ${ms} ms durante ${label}.`)), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

/** true se la famiglia di stampanti riconosciuta suggerisce TSPL (evita ESC/POS). */
function familySuggestsTspl(note?: string): boolean {
  return !!note && /4×6|420b|vretti|4barcode|xp-?420/i.test(note);
}

/**
 * Esegue la diagnostica completa su una stampante.
 * Non lancia mai: ogni errore diventa l'esito di un test, con la soluzione.
 */
export async function runDiagnostics(printer: PrinterConfig, restaurantName?: string): Promise<DiagnosticReport> {
  const startedAt = new Date();
  const t0 = Date.now();
  const tests: DiagnosticTestResult[] = [];
  const errorLog: string[] = [];

  const add = (r: DiagnosticTestResult) => {
    if (r.status === 'failed' && r.error) errorLog.push(`${r.name}: ${r.error}`);
    tests.push(r);
  };

  const isRelay = printer.connection === 'relay';

  // --- Test 1: rilevamento della stampante ---------------------------------
  const addressKeys = printer.address ? Object.keys(printer.address).length : 0;
  if (isRelay ? !!printer.target : addressKeys > 0) {
    add({
      id: 'detection',
      name: '1. Rilevamento della stampante',
      status: 'passed',
      description: isRelay
        ? `Destinazione sul ponte configurata: ${printer.target}.`
        : `Identificativo del dispositivo memorizzato (${addressKeys} parametri di indirizzo).`,
    });
  } else {
    add({
      id: 'detection',
      name: '1. Rilevamento della stampante',
      status: 'skipped',
      description: 'Nessun identificativo memorizzato: la stampa dipenderà dalla selezione del dispositivo in fase di connessione.',
      solution: 'Usa «Cerca stampante» nella configurazione per memorizzare il dispositivo, così la connessione non richiederà una selezione manuale.',
    });
  }

  // --- Test 2: connessione Bluetooth / canale fisico -----------------------
  let transport: PrintTransport | null = null;
  let acquireError: string | null = null;
  if (isRelay) {
    add({
      id: 'connection',
      name: '2. Connessione Bluetooth',
      status: 'skipped',
      description: 'Ponte di stampa: non esiste un canale locale da aprire. La connessione è gestita dal dispositivo ponte.',
    });
  } else {
    try {
      transport = await withTimeout(printerRegistry.acquire(printer), TEST_TIMEOUT_MS, 'la connessione');
      add({
        id: 'connection',
        name: '2. Connessione Bluetooth',
        status: 'passed',
        description: `Canale aperto verso ${transport.describe()}.`,
      });
    } catch (e) {
      acquireError = e instanceof Error ? e.message : 'Connessione non riuscita.';
      add({
        id: 'connection',
        name: '2. Connessione Bluetooth',
        status: 'failed',
        description: 'Non è stato possibile aprire la connessione verso la stampante.',
        error: acquireError,
        solution:
          'Verifica che la stampante sia accesa e vicina, che il Bluetooth sia attivo e il permesso concesso all\'app. Se compare il selettore, scegli la stampante dall\'elenco.',
      });
    }
  }

  // --- Ispezione tecnica del canale (dati per i test 3 e 4) ----------------
  const inspection: TransportInspection | null = transport?.inspect?.() ?? null;

  // --- Test 3: apertura del canale di comunicazione ------------------------
  if (!transport) {
    add({
      id: 'channel',
      name: '3. Apertura del canale di comunicazione',
      status: 'failed',
      description: 'Canale non disponibile: la connessione (test 2) non è stata stabilita.',
      error: acquireError ?? 'Nessun canale aperto.',
      solution: 'Risolvi prima il test 2: senza connessione non può esistere alcun canale di scrittura.',
    });
  } else {
    const open = transport.isConnected() && (inspection?.channelOpen ?? true);
    add({
      id: 'channel',
      name: '3. Apertura del canale di comunicazione',
      status: open ? 'passed' : 'failed',
      description: open
        ? `Canale di scrittura attivo${inspection?.characteristicUuid ? ` (caratteristica ${inspection.characteristicUuid})` : ''}.`
        : 'La connessione risulta chiusa o senza caratteristica di scrittura.',
      error: open ? undefined : 'Canale non aperto.',
      solution: open ? undefined : 'Ripeti il collegamento dalla sezione Stampanti. Se persiste, il canale è stato chiuso dal sistema operativo: allontana e riavvicina la stampante.',
    });
  }

  // --- Test 4: disponibilità del servizio di stampa ------------------------
  if (!transport || !inspection) {
    add({
      id: 'service',
      name: '4. Servizio di stampa',
      status: 'skipped',
      description: 'Ispezione del servizio non disponibile per questo tipo di canale.',
    });
  } else if (inspection.knownProfile) {
    add({
      id: 'service',
      name: '4. Servizio di stampa',
      status: 'passed',
      description: inspection.note
        ? `Servizio di scrittura riconosciuto: ${inspection.note}.`
        : 'Servizio di scrittura riconosciuto tra i profili supportati.',
    });
  } else if (inspection.channelOpen) {
    add({
      id: 'service',
      name: '4. Servizio di stampa',
      status: 'failed',
      description: 'Il canale è aperto ma il servizio di scrittura NON appartiene a un profilo stampante riconosciuto: i byte potrebbero andare a una caratteristica sbagliata e non produrre alcuna stampa.',
      error: `Servizio ${inspection.serviceUuid ?? 'sconosciuto'} non riconosciuto.`,
      solution:
        'Nella configurazione della stampante indica a mano «UUID servizio» e «UUID caratteristica» corretti, oppure seleziona il preset del modello. Serve la scheda tecnica del produttore.',
    });
  } else {
    add({
      id: 'service',
      name: '4. Servizio di stampa',
      status: 'failed',
      description: 'Nessun servizio di scrittura disponibile sul dispositivo.',
      error: 'Servizio di stampa assente.',
      solution: 'Verifica che la stampante sia accesa e non già collegata a un altro telefono (il Bluetooth ammette un solo collegamento per volta).',
    });
  }

  // --- Test 5: compatibilità del protocollo --------------------------------
  const mismatch = protocolMismatch(printer.protocol, printer.model, printer.manufacturer);
  const familyNote = inspection?.note;
  if (mismatch) {
    add({
      id: 'protocol',
      name: '5. Compatibilità del protocollo',
      status: 'failed',
      description: `Il modello riconosciuto («${mismatch.label}») non usa il linguaggio configurato (${printer.protocol.toUpperCase()}). Con il protocollo sbagliato la stampante resta muta.`,
      error: `Protocollo ${printer.protocol.toUpperCase()} incompatibile con il modello.`,
      solution: `Imposta il protocollo «${mismatch.protocol.toUpperCase()}» nella configurazione della stampante.`,
      fix: { protocol: mismatch.protocol, label: mismatch.protocol.toUpperCase() },
    });
  } else if (familySuggestsTspl(familyNote) && printer.protocol !== 'tspl') {
    add({
      id: 'protocol',
      name: '5. Compatibilità del protocollo',
      status: 'failed',
      description: `La famiglia di stampanti rilevata (${familyNote}) parla TSPL e NON emula ESC/POS: con il protocollo ${printer.protocol.toUpperCase()} la stampa non parte.`,
      error: 'Protocollo incompatibile con la famiglia rilevata.',
      solution: 'Imposta il protocollo «TSPL / TSPL2» nella configurazione della stampante.',
      fix: { protocol: 'tspl', label: 'TSPL' },
    });
  } else {
    add({
      id: 'protocol',
      name: '5. Compatibilità del protocollo',
      status: 'passed',
      description: `Protocollo ${printer.protocol.toUpperCase()}: nessuna incompatibilità nota con il modello o la famiglia rilevata.`,
    });
  }

  // --- Test 6 e 7: generazione dei dati e dimensione del payload -----------
  let bytes: Uint8Array | null = null;
  const format = resolveFormat(printer.labelFormat);
  try {
    bytes = await withTimeout(
      buildDocumentBytes(printer, patternDocument('template', format, restaurantName), 1),
      TEST_TIMEOUT_MS,
      'la generazione dei dati'
    );
    add({
      id: 'payload',
      name: '6. Generazione dei dati di stampa',
      status: 'passed',
      description: `Etichetta generata: documento → raster → linguaggio ${printer.protocol.toUpperCase()}.`,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Generazione non riuscita.';
    add({
      id: 'payload',
      name: '6. Generazione dei dati di stampa',
      status: 'failed',
      description: 'Non è stato possibile generare i byte dell\'etichetta: il problema è nel rendering, non nel Bluetooth.',
      error: msg,
      solution: 'Controlla il formato etichetta (larghezza/altezza) e gli elementi del template. Un\'etichetta vuota o senza elementi produce dati nulli.',
    });
  }

  if (bytes) {
    const size = bytes.length;
    const plausible = size > 0;
    add({
      id: 'size',
      name: '7. Dimensione del payload',
      status: plausible ? 'passed' : 'failed',
      description: plausible
        ? `Payload generato: ${size} byte (${(size / 1024).toFixed(1)} KB).`
        : 'Il payload generato è vuoto: la stampante non riceverebbe nulla.',
      error: plausible ? undefined : 'Payload di 0 byte.',
      solution: plausible
        ? undefined
        : 'Il documento etichetta non contiene elementi stampabili. Verifica template e formato.',
    });
  } else {
    add({
      id: 'size',
      name: '7. Dimensione del payload',
      status: 'skipped',
      description: 'Nessun payload da misurare: la generazione (test 6) è fallita.',
    });
  }

  // --- Test 8: invio dei dati alla stampante -------------------------------
  if (isRelay) {
    add({
      id: 'send',
      name: '8. Invio dei dati alla stampante',
      status: 'skipped',
      description: 'Ponte di stampa: l\'invio avviene dal dispositivo ponte, non da qui. Verifica sul ponte.',
    });
  } else if (!bytes) {
    add({
      id: 'send',
      name: '8. Invio dei dati alla stampante',
      status: 'skipped',
      description: 'Invio non eseguito: manca un payload valido (test 6).',
    });
  } else {
    const sent = await sendBytes(printer, bytes);
    if (!sent.ok) {
      add({
        id: 'send',
        name: '8. Invio dei dati alla stampante',
        status: 'failed',
        description: 'La scrittura sul canale è fallita: i byte non sono arrivati alla stampante.',
        error: sent.error ?? 'Invio non riuscito.',
        solution: 'Riduci la «dimensione pacchetto» nella configurazione (es. 20 byte) e riprova: alcune stampanti rifiutano pacchetti grandi.',
      });
    } else {
      add({
        id: 'send',
        name: '8. Invio dei dati alla stampante',
        status: 'passed',
        description: sent.hardwareUnverifiable
          ? `Dati inviati al canale (${bytes.length} byte). L'invio è certo; la stampa fisica NON è verificabile automaticamente su questo canale.`
          : `Dati inviati (${bytes.length} byte) e ricevuti dalla stampante.`,
      });
    }
  }

  // --- Test 9: risposta della stampante, se supportata ---------------------
  const canReadStatus = !!transport?.capabilities.canReadStatus && typeof transport?.readStatus === 'function';
  if (!transport) {
    add({
      id: 'response',
      name: '9. Risposta della stampante',
      status: 'skipped',
      description: 'Canale non disponibile: impossibile interrogare la stampante.',
    });
  } else if (!canReadStatus) {
    add({
      id: 'response',
      name: '9. Risposta della stampante',
      status: 'skipped',
      description: 'Questo canale (Bluetooth Low Energy) non espone lo stato della stampante: la stampa fisica NON è verificabile automaticamente. Controlla che l\'etichetta esca.',
    });
  } else {
    try {
      const st = await withTimeout(transport.readStatus!(), TEST_TIMEOUT_MS, 'lettura dello stato');
      add({
        id: 'response',
        name: '9. Risposta della stampante',
        status: st?.ready ? 'passed' : 'failed',
        description: st?.detail ?? (st?.ready ? 'Stampante pronta.' : 'La stampante segnala un problema.'),
        error: st?.ready ? undefined : 'Stato non pronto.',
        solution: st?.ready ? undefined : 'Verifica carta, coperchio chiuso e nessun errore sul pannello della stampante.',
      });
    } catch (e) {
      add({
        id: 'response',
        name: '9. Risposta della stampante',
        status: 'failed',
        description: 'La lettura dello stato non ha ricevuto risposta.',
        error: e instanceof Error ? e.message : 'Nessuna risposta.',
        solution: 'La stampante non risponde alle richieste di stato: verifica il collegamento e riprova.',
      });
    }
  }

  // --- Test 10: errori e timeout -------------------------------------------
  const durationMs = Date.now() - t0;
  if (errorLog.length === 0) {
    add({
      id: 'errors',
      name: '10. Errori e timeout',
      status: 'passed',
      description: `Nessun errore né timeout rilevato durante la diagnostica (${durationMs} ms).`,
    });
  } else {
    add({
      id: 'errors',
      name: '10. Errori e timeout',
      status: 'failed',
      description: `Rilevati ${errorLog.length} problemi durante la diagnostica: ${errorLog.join(' | ')}`,
      error: errorLog.join(' | '),
      solution: 'Risolvi i test falliti indicati sopra, iniziando dal primo (il più probabile è la causa degli altri).',
    });
  }

  const summary = {
    passed: tests.filter((t) => t.status === 'passed').length,
    failed: tests.filter((t) => t.status === 'failed').length,
    skipped: tests.filter((t) => t.status === 'skipped').length,
  };

  return {
    printerId: printer.id,
    printerName: printer.name,
    startedAt: startedAt.toISOString(),
    durationMs,
    tests,
    summary,
    physicalPrintVerifiable: canReadStatus,
  };
}
