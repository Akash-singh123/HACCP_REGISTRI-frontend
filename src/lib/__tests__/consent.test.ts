import { describe, it, expect, beforeEach } from 'vitest';
import {
  __resetConsentForTests,
  acceptAllConsent,
  closeConsentPreferences,
  getConsentSnapshot,
  hasConsent,
  isConsentDecided,
  openConsentPreferences,
  rejectAllConsent,
  resetConsent,
  saveConsent,
  subscribeConsent,
} from '@/lib/consent';

const STORAGE_KEY = 'alimex-consent-v1';

beforeEach(() => {
  localStorage.clear();
  __resetConsentForTests();
});

describe('motore di consenso', () => {
  it('applica il blocco preventivo prima di qualsiasi scelta', () => {
    expect(isConsentDecided()).toBe(false);
    expect(hasConsent('analytics')).toBe(false);
    expect(hasConsent('marketing')).toBe(false);
    // I cookie necessari sono sempre attivi.
    expect(hasConsent('necessary')).toBe(true);
  });

  it('"Accetta tutti" attiva tutte le categorie e registra la scelta', () => {
    acceptAllConsent();
    expect(isConsentDecided()).toBe(true);
    expect(hasConsent('analytics')).toBe(true);
    expect(hasConsent('marketing')).toBe(true);
    expect(getConsentSnapshot().consent.decidedAt).toBeGreaterThan(0);
  });

  it('"Rifiuta tutti" mantiene attivi solo i necessari ma registra la scelta', () => {
    rejectAllConsent();
    expect(isConsentDecided()).toBe(true);
    expect(hasConsent('analytics')).toBe(false);
    expect(hasConsent('marketing')).toBe(false);
    expect(hasConsent('necessary')).toBe(true);
  });

  it('accetta solo la categoria selezionata con una scelta personalizzata', () => {
    saveConsent({ analytics: true, marketing: false });
    expect(hasConsent('analytics')).toBe(true);
    expect(hasConsent('marketing')).toBe(false);
  });

  it('memorizza le preferenze localmente', () => {
    saveConsent({ analytics: true, marketing: true });
    const raw = localStorage.getItem(STORAGE_KEY);
    expect(raw).toBeTruthy();
    expect(JSON.parse(raw!)).toMatchObject({ analytics: true, marketing: true });
  });

  it('consente di revocare la scelta (il banner ricompare)', () => {
    acceptAllConsent();
    expect(isConsentDecided()).toBe(true);
    resetConsent();
    expect(isConsentDecided()).toBe(false);
    expect(hasConsent('analytics')).toBe(false);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('apre e chiude il pannello preferenze senza alterare la scelta', () => {
    acceptAllConsent();
    openConsentPreferences();
    expect(getConsentSnapshot().preferencesOpen).toBe(true);
    closeConsentPreferences();
    expect(getConsentSnapshot().preferencesOpen).toBe(false);
    expect(hasConsent('analytics')).toBe(true);
  });

  it('notifica gli iscritti a ogni cambiamento', () => {
    let calls = 0;
    const unsubscribe = subscribeConsent(() => {
      calls += 1;
    });
    acceptAllConsent();
    rejectAllConsent();
    unsubscribe();
    resetConsent();
    expect(calls).toBe(2);
  });
});
