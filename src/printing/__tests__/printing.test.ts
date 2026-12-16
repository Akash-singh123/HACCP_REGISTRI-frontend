// src/printing/__tests__/printing.test.ts
// Verifica della logica pura corretta per la stampa su Android:
//   - scelta del canale BLE (profilo 420B in testa, esclusione dei servizi GATT
//     standard, rifiuto di servizi senza caratteristica scrivibile);
//   - riconoscimento del modello e avviso di incoerenza di protocollo.
// Sono test senza stampante reale: verificano il comportamento deterministico.

import { describe, it, expect } from 'vitest';
import type { BleService } from '@capacitor-community/bluetooth-le';
import { pickBleChannel } from '@/printing/transports/nativebluetooth';
import {
  BLE_PRINTER_PROFILES,
  isKnownPrinterChannel,
  isStandardGattService,
  printerFamilyFor,
} from '@/printing/transports/webbluetooth';
import { modelPresetById, protocolMismatch, suggestModelByName, LABEL_PRESETS } from '@/printing/core/profiles';
import { tsplDriver } from '@/printing/drivers/tspl';
import { resolveFormat, type RasterImage, type ResolvedLabelFormat } from '@/printing/core/types';

const PROFILE_420B = BLE_PRINTER_PROFILES[0];

/** Costruisce un servizio BLE fittizio per i test. */
function service(uuid: string, chars: Array<{ uuid: string; write?: boolean; writeWithoutResponse?: boolean }>): BleService {
  return {
    uuid,
    characteristics: chars.map((c) => ({
      uuid: c.uuid,
      properties: {
        write: c.write ?? false,
        writeWithoutResponse: c.writeWithoutResponse ?? false,
        read: false,
        notify: false,
        indicate: false,
        broadcast: false,
      },
    })),
  } as unknown as BleService;
}

describe('pickBleChannel - famiglia etichette 4×6 (420B)', () => {
  it('sceglie il profilo 420B quando il servizio è presente', () => {
    const services = [
      // Servizio standard in cima (verrebbe scartato in ogni caso).
      service('00001800-0000-1000-8000-00805f9b34fb', [{ uuid: '00002a00-0000-1000-8000-00805f9b34fb' }]),
      service(PROFILE_420B.service, [
        { uuid: PROFILE_420B.write, writeWithoutResponse: true },
      ]),
    ];
    const channel = pickBleChannel(services);
    expect(channel).not.toBeNull();
    expect(channel!.service).toBe(PROFILE_420B.service);
    expect(channel!.write).toBe(PROFILE_420B.write);
    expect(channel!.known).toBe(true);
    expect(channel!.family).toBe(PROFILE_420B.label);
  });

  it('riconosce il canale come noto per la diagnostica', () => {
    expect(isKnownPrinterChannel(PROFILE_420B.service, PROFILE_420B.write)).toBe(true);
    expect(printerFamilyFor(PROFILE_420B.service)).toBe(PROFILE_420B.label);
  });

  it('confronta gli UUID ignorando il maiuscolo (iOS restituisce maiuscolo)', () => {
    expect(isKnownPrinterChannel(PROFILE_420B.service.toUpperCase(), PROFILE_420B.write.toUpperCase())).toBe(true);
  });
});

describe('pickBleChannel - esclusione dei servizi GATT standard', () => {
  it('riconosce i servizi standard', () => {
    expect(isStandardGattService('0000180a-0000-1000-8000-00805f9b34fb')).toBe(true);
    expect(isStandardGattService('00001800-0000-1000-8000-00805f9b34fb')).toBe(true);
    expect(isStandardGattService(PROFILE_420B.service)).toBe(false);
  });

  it('NON sceglie un servizio standard anche se ha una caratteristica scrivibile', () => {
    const services = [
      // Device Information con una caratteristica scrivibile fittizia: NON è un canale di stampa.
      service('0000180a-0000-1000-8000-00805f9b34fb', [{ uuid: '00002a29-0000-1000-8000-00805f9b34fb', write: true }]),
    ];
    expect(pickBleChannel(services)).toBeNull();
  });

  it('ripiega su un servizio non standard scrivibile, marcandolo come non noto', () => {
    const services = [
      service('00001800-0000-1000-8000-00805f9b34fb', [{ uuid: '00002a00-0000-1000-8000-00805f9b34fb', write: true }]),
      service('12345678-1234-5678-1234-56789abcdef0', [{ uuid: '12345678-1234-5678-1234-56789abcdef1', write: true }]),
    ];
    const channel = pickBleChannel(services);
    expect(channel).not.toBeNull();
    expect(channel!.service).toBe('12345678-1234-5678-1234-56789abcdef0');
    expect(channel!.known).toBe(false);
  });

  it('restituisce null se nessun servizio ha una caratteristica scrivibile', () => {
    const services = [service('12345678-1234-5678-1234-56789abcdef0', [{ uuid: 'abc', write: false }])];
    expect(pickBleChannel(services)).toBeNull();
  });
});

describe('protocolMismatch - incoerenza modello/protocollo', () => {
  it('riconosce la UDY 420B come famiglia etichette TSPL', () => {
    const preset = suggestModelByName('UDY 420B');
    expect(preset?.id).toBe('label-420b');
    expect(preset?.protocol).toBe('tspl');
  });

  it('segnala ESC/POS come incompatibile con la UDY 420B', () => {
    const mismatch = protocolMismatch('escpos', 'UDY 420B', 'UdyamaPOS');
    expect(mismatch).not.toBeNull();
    expect(mismatch!.protocol).toBe('tspl');
  });

  it('non segnala nulla quando il protocollo TSPL è già corretto', () => {
    expect(protocolMismatch('tspl', 'UDY 420B', 'UdyamaPOS')).toBeNull();
  });

  it('suggerisce ESC/POS per una termica scontrini', () => {
    expect(modelPresetById(suggestModelByName('Xprinter XP-58')?.id ?? '')?.protocol).toBe('escpos');
  });
});

describe('tsplDriver - BITMAP binario e polarità invertita', () => {
  const format: ResolvedLabelFormat = {
    widthMm: 50,
    heightMm: 25,
    dpi: 203,
    marginMm: 1.5,
    fontScale: 1,
    copies: 1,
    orientation: 'portrait',
    showQr: false,
    showBarcode: false,
    barcodeFormat: 'CODE128',
    showRestaurant: false,
  };

  it('invia i dati BITMAP come byte binari grezzi (non esadecimale)', () => {
    // 8 dot di larghezza = 1 byte per riga; 2 righe. 1 = nero nella convenzione condivisa.
    const image: RasterImage = {
      widthDots: 8,
      heightDots: 2,
      rowBytes: 1,
      data: new Uint8Array([0x81, 0x00]),
    };
    const bytes = tsplDriver.build(image, format);
    const text = new TextDecoder('latin1').decode(bytes);
    const marker = 'BITMAP 0,0,1,2,0,';
    const at = text.indexOf(marker);
    expect(at).toBeGreaterThanOrEqual(0);

    // Subito dopo l'intestazione devono esserci i 2 byte del raster, non del testo esadecimale.
    const dataStart = at + marker.length;
    expect(bytes[dataStart]).toBe(0x81 ^ 0xff); // 0x7E: bit invertito
    expect(bytes[dataStart + 1]).toBe(0x00 ^ 0xff); // 0xFF: bianco diventa 1
    // Se fosse esadecimale, dopo l'intestazione troveremmo '8' (0x38) e '1' (0x31).
    expect(bytes[dataStart]).not.toBe(0x38);
    // Il comando si chiude regolarmente con la stampa.
    expect(text).toContain('PRINT 1,1');
  });

  it('dichiara la larghezza in BYTE e non in dot', () => {
    // 400 dot di larghezza = 50 byte per riga: il parametro deve essere 50, non 400.
    const image: RasterImage = { widthDots: 400, heightDots: 2, rowBytes: 50, data: new Uint8Array(100) };
    const text = new TextDecoder('latin1').decode(tsplDriver.build(image, format));
    expect(text).toContain('BITMAP 0,0,50,2,0,');
  });

  it('usa il formato etichetta 50 × 25 mm nel comando SIZE', () => {
    const image: RasterImage = { widthDots: 8, heightDots: 1, rowBytes: 1, data: new Uint8Array([0x00]) };
    const text = new TextDecoder('latin1').decode(tsplDriver.build(image, format));
    expect(text).toContain('SIZE 50 mm,25 mm');
  });
});

describe('resolveFormat - orientamento dell\'etichetta', () => {
  it('mantiene le dimensioni in verticale (portrait)', () => {
    const f = resolveFormat({ widthMm: 50, heightMm: 25, orientation: 'portrait' });
    expect(f.widthMm).toBe(50);
    expect(f.heightMm).toBe(25);
    expect(f.orientation).toBe('portrait');
  });

  it('scambia larghezza e altezza in orizzontale (landscape)', () => {
    const f = resolveFormat({ widthMm: 50, heightMm: 25, orientation: 'landscape' });
    // La rotazione di 90° deve risultare in un\'etichetta 25 × 50, sia in
    // anteprima sia nel comando SIZE inviato alla stampante.
    expect(f.widthMm).toBe(25);
    expect(f.heightMm).toBe(50);
    expect(f.orientation).toBe('landscape');
  });

  it('applica la rotazione anche al comando SIZE del driver', () => {
    const f = resolveFormat({ widthMm: 50, heightMm: 25, orientation: 'landscape' });
    const image: RasterImage = { widthDots: 8, heightDots: 1, rowBytes: 1, data: new Uint8Array([0x00]) };
    const text = new TextDecoder('latin1').decode(tsplDriver.build(image, f));
    expect(text).toContain('SIZE 25 mm,50 mm');
  });
});

describe('LABEL_PRESETS - formato 4 × 6 pollici', () => {
  it('include il preset 4 × 6 in (102 × 152 mm)', () => {
    const preset = LABEL_PRESETS.find((p) => p.id === '4x6');
    expect(preset).toBeDefined();
    expect(preset!.widthMm).toBe(102);
    expect(preset!.heightMm).toBe(152);
  });
});
