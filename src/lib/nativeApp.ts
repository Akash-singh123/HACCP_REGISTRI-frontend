// src/lib/nativeApp.ts
// Rilevamento della piattaforma su cui gira l'app: browser oppure applicazione
// nativa (iOS/Android, tramite Capacitor).
//
// Serve a un solo scopo: scegliere a runtime il canale di stampa disponibile.
// Nel browser il Bluetooth è esposto dalle Web API (e su iPhone NON esiste);
// dentro l'app nativa è il plugin Bluetooth a dialogare con la stampante.

import { Capacitor } from '@capacitor/core';

export type AppPlatform = 'ios' | 'android' | 'web';

/** Piattaforma corrente. */
export function appPlatform(): AppPlatform {
  const platform = Capacitor.getPlatform();
  if (platform === 'ios') return 'ios';
  if (platform === 'android') return 'android';
  return 'web';
}

/** true quando l'app gira come applicazione nativa installata, non nel browser. */
export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}
