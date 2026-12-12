// src/printing/transports/nativebluetooth.ts
// Trasporto Bluetooth Low Energy tramite il plugin nativo (Capacitor).
//
// Su iPhone/iPad il browser non espone alcuna API Bluetooth: nessuna pagina web
// può dialogare con la stampante. Dentro l'app nativa Alimex, invece, è il
// plugin nativo a farlo. Questo trasporto espone la stessa interfaccia degli
// altri, quindi il resto del sottosistema di stampa non cambia.
//
// Fuori dall'app nativa non viene mai istanziato: la fabbrica dei trasporti
// sceglie Web Bluetooth nel browser e questo plugin nell'app installata.

import type { BleService } from '@capacitor-community/bluetooth-le';
import type { PrinterConnection } from '@/lib/api';
import {
  BLE_PRINTER_PROFILES,
  isKnownPrinterChannel,
  isStandardGattService,
  printerFamilyFor,
} from './webbluetooth';
import {
  TransportError,
  type DiscoveredDevice,
  type PrintTransport,
  type TransportCapabilities,
  type TransportConnectOptions,
  type TransportInspection,
  type TransportStatus,
} from './types';

/** Servizi dichiarati al plugin in fase di selezione del dispositivo. */
const OPTIONAL_SERVICES = [...new Set(BLE_PRINTER_PROFILES.map((p) => p.service))];
/** Dimensione predefinita di un pacchetto BLE (byte). Configurabile per stampante. */
const DEFAULT_CHUNK = 180;
/** Pausa predefinita tra i pacchetti, per non saturare il buffer della stampante. */
const DEFAULT_WRITE_DELAY = 12;

/** Il plugin viene caricato su richiesta: nel browser non pesa sul bundle. */
type BleModule = typeof import('@capacitor-community/bluetooth-le');
type BleClientApi = BleModule['BleClient'];

let bleModulePromise: Promise<BleModule> | null = null;
function loadBle(): Promise<BleModule> {
  if (!bleModulePromise) bleModulePromise = import('@capacitor-community/bluetooth-le');
  return bleModulePromise;
}

interface BleAddress {
  deviceId?: string;
  serviceUuid?: string;
  characteristicUuid?: string;
  /** Dimensione dei pacchetti BLE; utile per stampanti che rifiutano pacchetti grandi. */
  chunkSize?: number;
  /** Pausa tra i pacchetti in millisecondi. */
  writeDelayMs?: number;
}

/** Canale di scrittura individuato sulla stampante. */
export interface ResolvedBleChannel {
  service: string;
  write: string;
  /** true se la caratteristica accetta scritture senza risposta (più veloci). */
  withoutResponse: boolean;
  /** true se il canale appartiene a un profilo stampante riconosciuto. */
  known: boolean;
  /** Famiglia di stampanti riconosciuta (per la diagnostica). */
  family?: string;
}

/** Confronto fra UUID: iOS li restituisce in maiuscolo, i profili sono minuscoli. */
function sameUuid(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/**
 * Sceglie il canale di scrittura: prima i profili noti con la caratteristica
 * preferita, poi qualunque caratteristica scrivibile (escludendo i servizi
 * GATT standard, che non sono canali di stampa). Funzione pura, così è
 * verificabile senza una stampante reale.
 */
export function pickBleChannel(services: BleService[]): ResolvedBleChannel | null {
  for (const profile of BLE_PRINTER_PROFILES) {
    const service = services.find((s) => sameUuid(s.uuid, profile.service));
    if (!service) continue;
    const preferred = service.characteristics.find((c) => sameUuid(c.uuid, profile.write));
    const target =
      preferred ?? service.characteristics.find((c) => c.properties.write || c.properties.writeWithoutResponse);
    if (target) {
      return {
        service: service.uuid,
        write: target.uuid,
        withoutResponse: target.properties.writeWithoutResponse,
        known: true,
        family: profile.label,
      };
    }
  }
  for (const service of services) {
    if (isStandardGattService(service.uuid)) continue;
    const target = service.characteristics.find((c) => c.properties.write || c.properties.writeWithoutResponse);
    if (target) {
      return {
        service: service.uuid,
        write: target.uuid,
        withoutResponse: target.properties.writeWithoutResponse,
        known: false,
        family: printerFamilyFor(service.uuid),
      };
    }
  }
  return null;
}

export class NativeBluetoothTransport implements PrintTransport {
  readonly kind: PrinterConnection = 'ble';
  readonly label = 'Bluetooth Low Energy (nativo)';
  readonly capabilities: TransportCapabilities = {
    canDiscover: true,
    // Come per Web Bluetooth: il canale aperto non equivale a stampa avvenuta.
    canReadStatus: false,
    autoReconnect: true,
  };

  private deviceId: string | null = null;
  private deviceName: string | null = null;
  private serviceUuid: string | null = null;
  private characteristicUuid: string | null = null;
  private serviceKnown = false;
  private writeWithoutResponse = true;
  private chunkSize = DEFAULT_CHUNK;
  private writeDelayMs = DEFAULT_WRITE_DELAY;
  private disconnectHandler: ((reason?: string) => void) | null = null;

  describe(): string {
    if (!this.deviceId) return 'Bluetooth (non collegata)';
    return this.deviceName ? `${this.deviceName} (Bluetooth)` : `Dispositivo Bluetooth ${this.deviceId}`;
  }

  isConnected(): boolean {
    return !!this.deviceId && !!this.characteristicUuid;
  }

  inspect(): TransportInspection {
    return {
      deviceFound: !!this.deviceId,
      deviceLabel: this.deviceName ?? this.deviceId ?? undefined,
      channelOpen: this.isConnected(),
      serviceUuid: this.serviceUuid,
      characteristicUuid: this.characteristicUuid,
      knownProfile: this.serviceKnown,
      writeWithoutResponse: this.writeWithoutResponse,
      chunkSize: this.chunkSize,
      note: this.serviceUuid
        ? printerFamilyFor(this.serviceUuid) ?? 'Canale di scrittura non riconosciuto tra i profili noti.'
        : undefined,
    };
  }

  /** Apre il selettore nativo e restituisce il dispositivo scelto. */
  async discover(): Promise<DiscoveredDevice | null> {
    const { BleClient } = await loadBle();
    await this.prepare(BleClient);
    const device = await BleClient.requestDevice({ optionalServices: OPTIONAL_SERVICES });
    // Risolviamo subito il canale per compilare la configurazione: se fallisce,
    // l'utente potrà comunque indicare servizio e caratteristica a mano.
    const channel = await this.resolveChannel(BleClient, device.deviceId).catch(() => null);
    return {
      id: device.deviceId,
      name: device.name ?? 'Stampante Bluetooth',
      manufacturer: 'Bluetooth Low Energy',
      model: device.name ?? undefined,
      address: {
        deviceId: device.deviceId,
        serviceUuid: channel?.service,
        characteristicUuid: channel?.write,
      },
    };
  }

  async connect(opts: TransportConnectOptions): Promise<void> {
    const { BleClient } = await loadBle();
    const address = (opts.address ?? {}) as BleAddress;
    this.disconnectHandler = opts.onDisconnect ?? null;
    if (typeof address.chunkSize === 'number' && address.chunkSize >= 20) this.chunkSize = address.chunkSize;
    if (typeof address.writeDelayMs === 'number' && address.writeDelayMs >= 0) this.writeDelayMs = address.writeDelayMs;

    await this.prepare(BleClient);

    // Senza un dispositivo memorizzato serve un gesto dell'utente: il selettore.
    const picked = address.deviceId ? null : await BleClient.requestDevice({ optionalServices: OPTIONAL_SERVICES });
    const deviceId = address.deviceId ?? picked?.deviceId;
    if (!deviceId) throw new TransportError('Nessuna stampante selezionata.', 'ble_no_device');
    this.deviceName = picked?.name ?? null;

    await BleClient.connect(deviceId, () => {
      // Il collegamento è caduto: azzeriamo il canale e avvisiamo il servizio.
      this.characteristicUuid = null;
      this.serviceUuid = null;
      this.disconnectHandler?.('Dispositivo Bluetooth disconnesso');
    });
    this.deviceId = deviceId;

    const services = await BleClient.getServices(deviceId);
    let service = address.serviceUuid;
    let characteristic = address.characteristicUuid;
    let known = false;

    if (service && characteristic) {
      // Canale indicato a mano: va verificato che esista davvero, altrimenti
      // la stampante risulterebbe "collegata" pur non avendo un canale valido.
      const found = services
        .find((s) => sameUuid(s.uuid, service as string))
        ?.characteristics.find((c) => sameUuid(c.uuid, characteristic as string));
      if (!found) {
        await BleClient.disconnect(deviceId).catch(() => undefined);
        this.deviceId = null;
        throw new TransportError(
          `Il servizio o la caratteristica indicati a mano non esistono su questa stampante (servizio ${service}, caratteristica ${characteristic}). Lascia vuoti i campi UUID per il riconoscimento automatico.`,
          'ble_manual_channel_missing'
        );
      }
      this.writeWithoutResponse = found.properties.writeWithoutResponse ?? true;
      known = isKnownPrinterChannel(service, characteristic);
    } else {
      const channel = pickBleChannel(services);
      if (!channel) {
        await BleClient.disconnect(deviceId).catch(() => undefined);
        this.deviceId = null;
        throw new TransportError(
          'Nessun servizio di scrittura riconosciuto su questa stampante. Indica servizio e caratteristica nella configurazione manuale.',
          'ble_service_not_found'
        );
      }
      service = channel.service;
      characteristic = channel.write;
      this.writeWithoutResponse = channel.withoutResponse;
      known = channel.known;
    }

    this.serviceUuid = service;
    this.characteristicUuid = characteristic;
    this.serviceKnown = known;
  }

  async disconnect(): Promise<void> {
    const deviceId = this.deviceId;
    this.deviceId = null;
    this.serviceUuid = null;
    this.characteristicUuid = null;
    this.serviceKnown = false;
    if (!deviceId) return;
    try {
      const { BleClient } = await loadBle();
      await BleClient.disconnect(deviceId);
    } catch {
      /* nessuna azione: la disconnessione è best-effort */
    }
  }

  async write(bytes: Uint8Array): Promise<void> {
    const { BleClient } = await loadBle();
    const deviceId = this.deviceId;
    const service = this.serviceUuid;
    const characteristic = this.characteristicUuid;
    if (!deviceId || !service || !characteristic) {
      throw new TransportError('Stampante Bluetooth non collegata.', 'ble_not_connected');
    }
    for (let offset = 0; offset < bytes.length; offset += this.chunkSize) {
      const chunk = bytes.subarray(offset, Math.min(offset + this.chunkSize, bytes.length));
      const value = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      try {
        if (this.writeWithoutResponse) {
          await BleClient.writeWithoutResponse(deviceId, service, characteristic, value);
        } else {
          await BleClient.write(deviceId, service, characteristic, value);
        }
      } catch (e) {
        const detail = e instanceof Error ? e.message : String(e);
        throw new TransportError(
          `Invio Bluetooth interrotto dopo ${offset} byte: ${detail}. Se si ripete, riduci la "dimensione pacchetto" nella configurazione della stampante.`,
          'ble_write_failed'
        );
      }
      if (this.writeDelayMs > 0) await new Promise((r) => setTimeout(r, this.writeDelayMs));
    }
  }

  async readStatus(): Promise<TransportStatus | null> {
    // Il canale BLE non espone lo stato fisico della stampante: possiamo dire
    // solo se il canale è aperto, non se la stampa è avvenuta.
    return this.isConnected()
      ? { ready: true, detail: 'Canale Bluetooth aperto (stato della stampante non leggibile)' }
      : { ready: false, detail: 'Bluetooth non collegato' };
  }

  /** Verifica il permesso Bluetooth e che l'adattatore sia acceso. */
  private async prepare(BleClient: BleClientApi): Promise<void> {
    try {
      await BleClient.initialize();
    } catch {
      throw new TransportError(
        'Permesso Bluetooth non concesso. Abilitalo in Impostazioni → Alimex → Bluetooth.',
        'ble_permission'
      );
    }
    const enabled = await BleClient.isEnabled().catch(() => true);
    if (!enabled) await BleClient.requestEnable().catch(() => undefined);
  }

  /** Elenca i servizi della stampante e individua il canale di scrittura. */
  private async resolveChannel(BleClient: BleClientApi, deviceId: string): Promise<ResolvedBleChannel | null> {
    const services = await BleClient.getServices(deviceId);
    return pickBleChannel(services);
  }
}
