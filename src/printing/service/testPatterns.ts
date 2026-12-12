// src/printing/service/testPatterns.ts
// Stampe di prova indipendenti, per capire ESATTAMENTE in quale fase si
// interrompe il processo (linguaggio, rendering o canale di invio).
//
// Ogni prova costruisce un documento etichetta minimale e lo fa passare dallo
// stesso percorso della stampa reale: documento → raster → linguaggio della
// stampante → canale. I dati NON vengono registrati nello storico: sono prove.
//
// Onestà del risultato: quando il canale non espone lo stato della stampante
// (BLE), l'invio riuscito viene dichiarato come "inviato", mai come "stampato".

import type { LabelPayload, PrinterConfig, PrintProtocol } from '@/lib/api';
import { buildLabelDocument } from '../core/labelRenderer';
import { resolveFormat, type LabelDocument, type LabelElement, type ResolvedLabelFormat } from '../core/types';
import { printerRegistry } from './printerRegistry';
import { buildDocumentBytes, sendBytes, type SendResult } from './printService';

export type TestPatternId = 'text' | 'product' | 'barcode' | 'qr' | 'template';

export interface PrintTestPattern {
  id: TestPatternId;
  label: string;
  description: string;
}

/** Le cinque prove richieste, indipendenti fra loro. */
export const TEST_PATTERNS: PrintTestPattern[] = [
  {
    id: 'text',
    label: 'Test 1 · Testo semplice',
    description: 'Solo testo: verifica che i byte raggiungano la stampante e che il linguaggio sia compreso.',
  },
  {
    id: 'product',
    label: 'Test 2 · Prodotto e data',
    description: 'Nome prodotto e data di scadenza, senza grafica.',
  },
  {
    id: 'barcode',
    label: 'Test 3 · Codice a barre',
    description: 'Codice a barre CODE128: verifica la rasterizzazione grafica.',
  },
  {
    id: 'qr',
    label: 'Test 4 · QR Code',
    description: 'QR Code: verifica la rasterizzazione grafica.',
  },
  {
    id: 'template',
    label: 'Test 5 · Etichetta completa',
    description: "Etichetta completa generata dal template attualmente configurato in Alimex.",
  },
];

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Dati campione per la prova "etichetta completa". */
function samplePayload(restaurantName?: string): LabelPayload {
  const oggi = new Date();
  const fra = new Date(oggi.getTime() + 3 * 24 * 3600 * 1000);
  return {
    prodotto: 'ETICHETTA DI PROVA',
    lottoProdotto: 'TEST' + oggi.toISOString().slice(2, 10).replace(/-/g, ''),
    dataProduzione: isoDay(oggi),
    dataScadenza: isoDay(fra),
    quantita: '1',
    unita: 'kg',
    ristorante: restaurantName,
    preparatoIl: oggi.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }),
  };
}

function textElement(
  text: string,
  x: number,
  y: number,
  w: number,
  h: number,
  fontMm: number,
  opts: Partial<Extract<LabelElement, { type: 'text' }>> = {}
): LabelElement {
  return { type: 'text', text, x, y, w, h, fontMm, maxLines: 1, autoShrink: true, ...opts };
}

/**
 * Costruisce il documento di una prova.
 * Test 1–4 sono minimali (per isolare una sola funzione); Test 5 usa il
 * template reale di Alimex.
 */
export function patternDocument(
  id: TestPatternId,
  format: ResolvedLabelFormat,
  restaurantName?: string
): LabelDocument {
  if (id === 'template') return buildLabelDocument(samplePayload(restaurantName), format);

  const { widthMm, heightMm, marginMm } = format;
  const innerX = marginMm;
  const innerW = Math.max(widthMm - marginMm * 2, 8);
  const now = new Date();
  const when = now.toLocaleString('it-IT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const title = id === 'product' ? 'POMODORI PELATI' : id === 'barcode' ? 'CODICE A BARRE' : id === 'qr' ? 'QR CODE' : 'TEST STAMPA ALIMEX';
  const titleH = Math.min(heightMm * 0.3, 9);
  const dateH = Math.min(heightMm * 0.16, 4.5);

  const elements: LabelElement[] = [
    textElement(title, innerX, marginMm, innerW, titleH, Math.min(titleH * 0.52, 4.4), {
      bold: true,
      align: 'center',
    }),
    textElement(when, innerX, marginMm + titleH, innerW, dateH, Math.min(dateH * 0.6, 2.6), { align: 'center' }),
  ];

  const lowerY = marginMm + titleH + dateH;
  const lowerH = Math.max(heightMm - marginMm - lowerY, 6);

  if (id === 'barcode') {
    elements.push({
      type: 'barcode',
      data: 'ALIMEX-TEST-123',
      format: 'CODE128',
      x: innerX,
      y: lowerY,
      w: innerW,
      h: Math.max(lowerH - 1, 8),
    });
  } else if (id === 'qr') {
    const size = Math.max(Math.min(lowerH, innerW), 10);
    elements.push({
      type: 'qr',
      data: 'https://alimex.app/test',
      x: innerX + Math.max((innerW - size) / 2, 0),
      y: lowerY,
      size,
    });
  } else if (id === 'product') {
    const fra = new Date(now.getTime() + 3 * 24 * 3600 * 1000);
    elements.push(
      textElement(`Scadenza: ${fra.toLocaleDateString('it-IT')}`, innerX, lowerY, innerW, lowerH, Math.min(lowerH * 0.5, 4), {
        align: 'center',
      })
    );
  }

  return { format, elements };
}

export interface TestPrintOutcome extends SendResult {
  pattern: PrintTestPattern;
  /** Numero di byte effettivamente generati e inviati al canale. */
  bytes: number;
  /** Messaggio pronto da mostrare, senza dichiarare più di quanto sia vero. */
  message: string;
}

function describeOutcome(sent: SendResult, size: number): string {
  if (!sent.ok) return `Invio non riuscito: ${sent.error ?? 'errore sconosciuto'}.`;
  if (sent.confirmed) return `Dati inviati (${size} byte) e stampa confermata dalla stampante.`;
  return `Dati inviati al canale (${size} byte). Il canale non consente di verificare la stampa fisica: controlla che l'etichetta sia realmente uscita.`;
}

/** Esegue una prova: genera i byte e li invia alla stampante. */
export async function runTestPattern(
  printer: PrinterConfig,
  id: TestPatternId,
  restaurantName?: string
): Promise<TestPrintOutcome> {
  const pattern = TEST_PATTERNS.find((p) => p.id === id) ?? TEST_PATTERNS[0];
  const format = resolveFormat(printer.labelFormat);

  let bytes: Uint8Array;
  try {
    bytes = await buildDocumentBytes(printer, patternDocument(pattern.id, format, restaurantName), 1);
  } catch (e) {
    return {
      pattern,
      bytes: 0,
      ok: false,
      status: 'failed',
      confirmed: false,
      hardwareUnverifiable: true,
      error: e instanceof Error ? e.message : 'Generazione dei dati non riuscita.',
      message: 'Generazione dei dati non riuscita: il problema è nel rendering dell’etichetta, non nella connessione.',
    };
  }

  const sent = await sendBytes(printer, bytes);
  return { pattern, bytes: bytes.length, ...sent, message: describeOutcome(sent, bytes.length) };
}

/** Esito dell'invio di una stessa prova con un protocollo diverso. */
export interface ProtocolProbeOutcome {
  protocol: PrintProtocol;
  ok: boolean;
  bytes: number;
  error?: string;
}

/**
 * Invia lo stesso provino (Testo semplice) con ciascun protocollo indicato,
 * sullo STESSO canale. Serve a individuare il linguaggio che la stampante
 * comprende davvero: l'utente deve poi indicare quale etichetta è uscita.
 */
export async function probeProtocols(
  printer: PrinterConfig,
  protocols: PrintProtocol[],
  restaurantName?: string
): Promise<ProtocolProbeOutcome[]> {
  const format = resolveFormat(printer.labelFormat);
  const results: ProtocolProbeOutcome[] = [];

  for (const protocol of protocols) {
    let bytes: Uint8Array;
    try {
      // I byte cambiano con il protocollo; il documento e il canale restano gli stessi.
      bytes = await buildDocumentBytes({ ...printer, protocol }, patternDocument('text', format, restaurantName), 1);
    } catch (e) {
      results.push({ protocol, ok: false, bytes: 0, error: e instanceof Error ? e.message : 'Generazione non riuscita.' });
      continue;
    }
    try {
      const transport = await printerRegistry.acquire(printer);
      await transport.write(bytes);
      results.push({ protocol, ok: true, bytes: bytes.length });
    } catch (e) {
      results.push({
        protocol,
        ok: false,
        bytes: bytes.length,
        error: e instanceof Error ? e.message : 'Invio non riuscito.',
      });
    }
  }

  return results;
}
