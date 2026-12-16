// src/printing/core/profiles.ts
// Formati etichetta predefiniti e cataloghi di supporto (protocolli, connessioni).

import type { LabelFormatConfig, PrinterConnection, PrintProtocol } from '@/lib/api';

export interface LabelFormatPreset {
  id: string;
  label: string;
  widthMm: number;
  heightMm: number;
}

/** Formati più diffusi per le etichette di conservazione alimentare. */
export const LABEL_PRESETS: LabelFormatPreset[] = [
  { id: '30x20', label: '30 × 20 mm', widthMm: 30, heightMm: 20 },
  { id: '50x25', label: '50 × 25 mm', widthMm: 50, heightMm: 25 },
  { id: '40x30', label: '40 × 30 mm', widthMm: 40, heightMm: 30 },
  { id: '50x30', label: '50 × 30 mm', widthMm: 50, heightMm: 30 },
  { id: '60x40', label: '60 × 40 mm', widthMm: 60, heightMm: 40 },
  // Etichetta 4×6 pollici: formato standard delle stampanti della famiglia
  // "Etichette 4×6" (UDY 420B, XP-420B, …). 4 in = 101,6 mm, 6 in = 152,4 mm,
  // arrotondati a 102 × 152 mm come da specifica delle testine a 203/300 dpi.
  { id: '4x6', label: '4 × 6 in (102 × 152 mm)', widthMm: 102, heightMm: 152 },
];

/** Risoluzioni tipiche delle stampanti termiche per etichette. */
export const DPI_OPTIONS = [
  { value: 203, label: '203 dpi (8 dot/mm)' },
  { value: 300, label: '300 dpi (11,8 dot/mm)' },
];

export interface ProtocolInfo {
  id: 'escpos' | 'tspl' | 'cpcl' | 'zpl' | 'raster';
  label: string;
  /** Costruttori/modelli tipici che usano questo linguaggio. */
  examples: string;
  /** Il protocollo consente di leggere lo stato della stampante. */
  supportsStatus: boolean;
}

/** Linguaggi di comando supportati e relative famiglie di stampanti. */
export const PROTOCOLS: ProtocolInfo[] = [
  { id: 'escpos', label: 'ESC/POS (raster)', examples: 'Epson, Xprinter, Goojprt, Bixolon, molte termiche economiche', supportsStatus: true },
  { id: 'tspl', label: 'TSPL / TSPL2', examples: 'TSC, Xprinter serie XP, Argox, Godex', supportsStatus: true },
  { id: 'cpcl', label: 'CPCL', examples: 'Zebra mobile (QLn, ZQ), Honeywell', supportsStatus: false },
  { id: 'zpl', label: 'ZPL / ZPL II', examples: 'Zebra desktop (GK, ZD, GX)', supportsStatus: true },
  { id: 'raster', label: 'Raster generico', examples: 'Fallback: solo bitmap, per stampanti non riconosciute', supportsStatus: false },
];

export interface ConnectionInfo {
  id: 'ble' | 'classic' | 'usb' | 'serial' | 'network' | 'agent' | 'relay';
  label: string;
  /** true se il browser può gestire la connessione direttamente (Web API). */
  browserNative: boolean;
  hint: string;
}

/**
 * Tipi di connessione. `browserNative` indica se la PWA può aprirla da sola
 * tramite le API del browser; in caso contrario serve il Print Agent locale.
 */
export const CONNECTIONS: ConnectionInfo[] = [
  { id: 'ble', label: 'Bluetooth Low Energy (BLE)', browserNative: true, hint: 'Chrome/Edge su desktop e Android. Nell\'app Alimex funziona anche su iPhone/iPad.' },
  { id: 'classic', label: 'Bluetooth Classic (SPP)', browserNative: false, hint: 'Non accessibile dai browser: richiede il Print Agent.' },
  { id: 'usb', label: 'USB', browserNative: true, hint: 'Chrome/Edge su desktop e Android. Non disponibile su iPhone/iPad.' },
  { id: 'serial', label: 'Seriale (COM)', browserNative: true, hint: 'Chrome/Edge su desktop. Supporto mobile limitato.' },
  { id: 'network', label: 'Rete locale (LAN)', browserNative: false, hint: 'Socket TCP non disponibili dai browser: richiede il Print Agent.' },
  { id: 'agent', label: 'Print Agent locale', browserNative: false, hint: 'Componente da installare una volta: copre LAN, USB e iOS/iPad.' },
  { id: 'relay', label: 'Ponte di stampa (qualsiasi dispositivo)', browserNative: false, hint: 'Stampa da qualsiasi telefono, iPhone/iPad inclusi: serve un piccolo dispositivo sempre acceso (il ponte).' },
];

export function presetById(id: string): LabelFormatPreset | undefined {
  return LABEL_PRESETS.find((p) => p.id === id);
}

/**
 * Preset per modello/famiglia di stampante.
 *
 * Serve a evitare l'errore più insidioso: una stampante etichette collegata e
 * "pronta" che però non stampa nulla perché riceve comandi in un linguaggio che
 * non comprende. Il preset imposta il protocollo corretto per la famiglia.
 *
 * NOTA (verificata): le stampanti etichette 4×6 della famiglia "420B" — che
 * comprende la UDY 420B (UdyamaPOS), la Xprinter XP-420B, la vretti 420B e la
 * 4BARCODE 4B-2054x — NON emulano ESC/POS: parlano TSPL (con emulazione
 * ZPL/EPL/DPL). Inviare ESC/POS a queste stampanti non produce alcuna stampa.
 */
export interface PrinterModelPreset {
  id: string;
  label: string;
  protocol: PrintProtocol;
  /** Tipo di connessione suggerito (facoltativo: non sempre vincolante). */
  connection?: PrinterConnection;
  /** Frammento di nome modello che attiva il riconoscimento automatico. */
  match?: RegExp;
  note: string;
}

export const PRINTER_MODELS: PrinterModelPreset[] = [
  {
    id: 'label-420b',
    label: 'Etichette 4×6 (UDY 420B, XP-420B, vretti, 4Barcode)',
    protocol: 'tspl',
    connection: 'ble',
    match: /(420b|420\s*b|udy|vretti|4barcode|4b-?\d|xp-?4\d\d|phomemo|rollo|tspl|label)/i,
    note: 'Stampante etichette: usa TSPL. Questa famiglia NON emula ESC/POS.',
  },
  {
    id: 'tsc-tspl',
    label: 'TSC / Argox / Godex (etichette)',
    protocol: 'tspl',
    match: /(tsc|argox|godex|te2\d\d|te3\d\d|da2\d\d|tx\d\d\d)/i,
    note: 'Stampanti etichette: TSPL / TSPL2.',
  },
  {
    id: 'receipt-escpos',
    label: 'Termica scontrini / etichette ESC/POS',
    protocol: 'escpos',
    match: /(58mm|80mm|xp-?5\d|xp-?8\d|goojprt|bixolon|epson|tm-?t|tm-?20|receipt|scontrin)/i,
    note: 'Stampante termica generica: ESC/POS (raster).',
  },
  {
    id: 'zebra-zpl',
    label: 'Zebra desktop (GK, ZD, GX)',
    protocol: 'zpl',
    match: /(zebra|zpl|zd\d\d\d|gk420|gx4\d\d|zt\d\d\d)/i,
    note: 'Zebra desktop: ZPL II.',
  },
  {
    id: 'zebra-mobile-cpcl',
    label: 'Zebra mobile / Honeywell (QLn, ZQ)',
    protocol: 'cpcl',
    match: /(qln|zq\d\d|cpcl|honeywell|rpx)/i,
    note: 'Zebra mobile e Honeywell: CPCL.',
  },
];

export function modelPresetById(id: string): PrinterModelPreset | undefined {
  return PRINTER_MODELS.find((m) => m.id === id);
}

/** Suggerisce una famiglia di stampante a partire dal nome rilevato dal Bluetooth. */
export function suggestModelByName(name?: string | null): PrinterModelPreset | null {
  if (!name) return null;
  return PRINTER_MODELS.find((m) => m.match?.test(name)) ?? null;
}

/**
 * Verifica di coerenza fra il modello dichiarato e il protocollo configurato.
 * Restituisce un avviso quando il modello riconosciuto richiede un protocollo
 * diverso da quello scelto (causa tipica della "connessione pronta ma non
 * stampa"). `null` = nessuna incoerenza rilevata.
 */
export function protocolMismatch(
  protocol: PrintProtocol,
  model?: string | null,
  manufacturer?: string | null
): PrinterModelPreset | null {
  const sample = `${manufacturer ?? ''} ${model ?? ''}`;
  const suggested = suggestModelByName(sample);
  if (!suggested) return null;
  if (suggested.protocol === protocol) return null;
  return suggested;
}

/** Formato iniziale di default per una nuova stampante. */
export function defaultFormat(): LabelFormatConfig {
  return {
    widthMm: 50,
    heightMm: 25,
    dpi: 203,
    marginMm: 1.5,
    fontScale: 1,
    copies: 1,
    orientation: 'portrait',
    showQr: true,
    showBarcode: false,
    barcodeFormat: 'CODE128',
    showRestaurant: true,
  };
}
