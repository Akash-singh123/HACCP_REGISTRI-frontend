// src/printing/drivers/tspl.ts
// Driver TSPL / TSPL2: comando BITMAP.
//
// Linguaggio delle stampanti TSC, Xprinter serie XP, Argox, Godex e cloni
// (es. 4BARCODE 4B-2054L). In SIZE le dimensioni sono in millimetri; BITMAP
// invece lavora in dot, con la larghezza espressa in BYTE (8 dot per byte).
//
// Due dettagli di TSPL, se ignorati, rovinano la resa della stampa:
//   1. Polarità dei bit INVERTITA rispetto a ESC/POS e ZPL: in TSPL il bit 0
//      stampa un punto NERO e il bit 1 resta BIANCO. Il raster condiviso usa
//      1 = nero, quindi va invertito (b ^ 0xFF) prima dell'invio. L'inversione
//      sistema anche i bit di padding a fine riga, che in TSPL devono valere
//      1 (bianco), altrimenti compare una riga nera sul bordo destro.
//   2. Il sesto parametro di BITMAP è dati BINARI grezzi (larghezza × altezza
//      byte), NON una stringa esadecimale: inviando testo esadecimale la
//      stampante interpreta le cifre ASCII come se fossero pixel e produce
//      righe verticali casuali su tutta l'etichetta (effetto "negativo").

import { ascii, concatBytes, type PrinterDriver } from './types';
import type { RasterImage, ResolvedLabelFormat } from '../core/types';

/** Inverte i bit (0↔1): converte la convenzione 1=nero nel 0=nero richiesto da TSPL. */
export function invertBits(image: RasterImage): Uint8Array {
  const out = new Uint8Array(image.data.length);
  for (let i = 0; i < image.data.length; i++) out[i] = image.data[i] ^ 0xff;
  return out;
}

export const tsplDriver: PrinterDriver = {
  id: 'tspl',
  label: 'TSPL / TSPL2',
  description: 'TSC, Xprinter serie XP, Argox, Godex, 4BARCODE',
  build(image: RasterImage, format: ResolvedLabelFormat): Uint8Array {
    // BITMAP x, y, larghezza (BYTE), altezza (dot), modalità, dati binari.
    // I comandi testuali sono ASCII; i dati del bitmap seguono come byte grezzi
    // (non esadecimali) subito dopo l'ultima virgola dell'intestazione.
    // Nessuna CRLF dopo l'ultima virgola: i byte binari devono iniziare subito,
    // altrimenti ogni byte successivo risulta spostato (etichetta illeggibile).
    const header = ascii(
      [
        `SIZE ${format.widthMm} mm,${format.heightMm} mm`,
        'GAP 2 mm,0 mm',
        'DIRECTION 1',
        'CLS',
        `BITMAP 0,0,${image.rowBytes},${image.heightDots},0,`,
      ].join('\r\n')
    );
    const footer = ascii('\r\nPRINT 1,1\r\n');
    return concatBytes([header, invertBits(image), footer]);
  },
};
