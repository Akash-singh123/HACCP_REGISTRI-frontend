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
import { modelPresetById, protocolMismatch, suggestModelByName } from '@/printing/core/profiles';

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
