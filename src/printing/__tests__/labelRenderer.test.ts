// src/printing/__tests__/labelRenderer.test.ts
// Verifica del layout dell'etichetta semilavorati:
//   - il corpo del testo informativo è FISSO e non si riduce all'aumentare dei
//     campi compilati (prima era `infoH / righe`);
//   - le voci essenziali (scadenza, lotto) restano quando lo spazio è poco;
//   - le diciture lunghe vanno a capo senza perdere parole.

import { describe, it, expect } from 'vitest';
import { buildLabelDocument } from '@/printing/core/labelRenderer';
import type { LabelPayload } from '@/lib/api';
import type { LabelDocument, LabelElement, ResolvedLabelFormat } from '@/printing/core/types';

/** Formato etichetta 50×25 (default) usato nella stampa dei semilavorati. */
const FORMAT: ResolvedLabelFormat = {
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

/** Corpo (mm) atteso del testo informativo, allineato alla costante del motore. */
const INFO_FONT_MM = 2.6;
const INFO_LINE_H = INFO_FONT_MM / 0.66;

type TextEl = Extract<LabelElement, { type: 'text' }>;

/** Righе informative: testo allineato a sinistra su una sola riga (esclude nome
 * prodotto — 2 righe — e nome ristorante — centrato). */
function infoLines(doc: LabelDocument): TextEl[] {
  return doc.elements.filter(
    (e): e is TextEl => e.type === 'text' && e.align === 'left' && (e.maxLines ?? 1) === 1
  );
}

function infoText(doc: LabelDocument): string {
  return infoLines(doc)
    .map((e) => e.text)
    .join(' ');
}

const BASE: LabelPayload = {
  prodotto: 'Sugo di pomodoro',
  lottoProdotto: 'SL251210',
  dataProduzione: '2026-12-10',
  dataScadenza: '2026-12-20',
};

describe('labelRenderer - corpo del testo informativo fisso', () => {
  it('non riduce il font quando aumentano i campi compilati', () => {
    const minimal = buildLabelDocument(BASE, FORMAT);
    const rich = buildLabelDocument(
      {
        ...BASE,
        dateType: 'best_before',
        conservazione: 'Conservare a +4 °C',
        quantita: '5',
        unita: 'kg',
        allergeni: ['Latte', 'Uova', 'Glutine'],
        contaminazioneCrociata: ['Frutta a guscio'],
      },
      FORMAT
    );

    const fonts = new Set([...infoLines(minimal), ...infoLines(rich)].map((e) => e.fontMm));
    expect(fonts.size).toBeGreaterThan(0);
    expect([...fonts]).toEqual([INFO_FONT_MM]);
  });

  it('usa la stessa altezza riga per tutte le righe informative', () => {
    const rich = buildLabelDocument(
      { ...BASE, allergeni: ['Latte'], conservazione: 'Conservare a +4 °C' },
      FORMAT
    );
    for (const el of infoLines(rich)) {
      expect(el.fontMm).toBeCloseTo(INFO_FONT_MM, 5);
      expect(el.h).toBeCloseTo(INFO_LINE_H, 5);
    }
  });
});

describe('labelRenderer - selezione delle voci per priorità', () => {
  it('mantiene le voci essenziali (scadenza e lotto) anche con molti campi', () => {
    const rich = buildLabelDocument(
      {
        ...BASE,
        dateType: 'best_before',
        conservazione: 'Conservare a +4 °C',
        quantita: '5',
        unita: 'kg',
        allergeni: ['Latte', 'Uova', 'Glutine'],
        contaminazioneCrociata: ['Frutta a guscio'],
      },
      FORMAT
    );
    const text = infoText(rich);
    // La scadenza può andare a capo: verifico che la dicitura completa ci sia.
    expect(text).toContain('Da consumarsi preferibilmente entro');
    expect(text).toContain('20/12/2026');
    expect(text).toContain('Lotto: SL251210');
  });

  it('scarta per prime le voci a priorità più bassa', () => {
    const rich = buildLabelDocument(
      {
        ...BASE,
        quantita: '5',
        unita: 'kg',
        conservazione: 'Conservare a +4 °C',
      },
      FORMAT
    );
    const text = infoText(rich);
    expect(text).not.toContain('Quantità');
    expect(text).not.toContain('Conservazione');
    expect(text).toContain('Lotto: SL251210');
    expect(text).toContain('Scadenza: 20/12/2026');
  });
});

describe('labelRenderer - nessun troncamento', () => {
  it('spezza su più righe le diciture lunghe senza perdere parole', () => {
    const doc = buildLabelDocument({ ...BASE, dateType: 'use_by' }, FORMAT);
    const text = infoText(doc);
    expect(text).toContain('Da consumarsi entro');
    expect(text).toContain('20/12/2026');
  });

  it('mostra la scadenza completa con la dicitura neutra quando il tipo non è scelto', () => {
    const doc = buildLabelDocument(BASE, FORMAT);
    expect(infoText(doc)).toContain('Scadenza: 20/12/2026');
  });
});
