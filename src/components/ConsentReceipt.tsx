// src/components/ConsentReceipt.tsx
// ACCOUNTABILITY DEL CONSENSO (art. 7 GDPR) — invio lato server della prova.
//
// Il motore di consenso (src/lib/consent.ts) memorizza la scelta solo in locale.
// Questo componente, quando l'utente è autenticato e ha espresso una scelta,
// registra la ricevuta sul server (tabella `consent_records`, accessibile solo
// al backend). L'operazione è idempotente per (utente, versione): si invia una
// sola volta per ogni combinazione di versione e categorie accettate.
//
// Non mostra nulla: è un componente "invisibile" montato a livello di app.

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { api } from '@/lib/api';
import { getConsentSnapshot, subscribeConsent } from '@/lib/consent';

/** Chiave locale che ricorda l'ultima ricevuta inviata con successo. */
const SENT_KEY = 'alimex-consent-receipt';

function useConsentSnapshot() {
  return useSyncExternalStore(subscribeConsent, getConsentSnapshot, getConsentSnapshot);
}

export default function ConsentReceipt() {
  const { user, company, mfaRequired } = useAuth();
  const { consent, decided } = useConsentSnapshot();
  const inFlight = useRef<string | null>(null);
  const companyId = company?.id;

  useEffect(() => {
    // Con il secondo fattore ancora da verificare la sessione non è ancora
    // utilizzabile dal backend (aal1): si invia la ricevuta solo dopo la verifica.
    if (!user || !companyId || !decided || mfaRequired) return;

    const signature = `${consent.version}:${consent.analytics ? 1 : 0}:${consent.marketing ? 1 : 0}`;
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(SENT_KEY);
    } catch {
      /* storage non disponibile: si ritenta al prossimo cambiamento */
    }
    if (stored === signature || inFlight.current === signature) return;

    inFlight.current = signature;
    void api.account
      .recordConsent(companyId, {
        version: consent.version,
        analytics: consent.analytics,
        marketing: consent.marketing,
        decided_at: consent.decidedAt,
      })
      .then(() => {
        try {
          localStorage.setItem(SENT_KEY, signature);
        } catch {
          /* niente: la ricevuta è comunque stata registrata sul server */
        }
      })
      .catch(() => {
        // Fallimento (offline, server non raggiungibile): si riprova al
        // prossimo cambiamento di stato senza disturbare l'utente.
        inFlight.current = null;
      });
  }, [user, companyId, decided, mfaRequired, consent.version, consent.analytics, consent.marketing, consent.decidedAt]);

  return null;
}
