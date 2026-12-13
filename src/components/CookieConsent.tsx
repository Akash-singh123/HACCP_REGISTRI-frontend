// src/components/CookieConsent.tsx
// BANNER DI CONSENSO COOKIE (conforme GDPR e linee guida del Garante Privacy).
//
// Comportamento:
//   - compare alla prima visita finché l'utente non ha espresso una scelta;
//   - offre "Accetta tutti", "Rifiuta tutti" e "Personalizza";
//   - in "Personalizza" mostra un interruttore per ogni categoria NON necessaria,
//     con la categoria dei cookie necessari sempre attiva e non disattivabile;
//   - memorizza la scelta e consente di modificarla o revocarla in qualsiasi
//     momento (pannello richiamabile dal footer e dalle pagine legali);
//   - non blocca l'uso del sito: i cookie non necessari restano bloccati finché
//     non c'è un consenso esplicito.
//
// Il "blocco preventivo" è garantito a monte dal motore `src/lib/consent.ts`
// (hasConsent() restituisce false finché non c'è una scelta esplicita): nessuno
// script non necessario viene caricato senza consenso.

import { useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { Cookie, ShieldCheck } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import {
  CATEGORY_INFO,
  OPTIONAL_CATEGORIES,
  acceptAllConsent,
  closeConsentPreferences,
  getConsentSnapshot,
  openConsentPreferences,
  rejectAllConsent,
  saveConsent,
  subscribeConsent,
  type OptionalCategory,
} from '@/lib/consent';

function useConsentSnapshot() {
  return useSyncExternalStore(subscribeConsent, getConsentSnapshot, getConsentSnapshot);
}

export default function CookieConsent() {
  const { consent, decided, preferencesOpen } = useConsentSnapshot();
  const [draft, setDraft] = useState<Record<OptionalCategory, boolean>>({
    analytics: consent.analytics,
    marketing: consent.marketing,
  });

  // Il banner resta nascosto dopo la scelta; ricompare solo se l'utente apre
  // esplicitamente il pannello delle preferenze.
  const showBanner = !decided || preferencesOpen;
  if (!showBanner) return null;

  // Nel pannello preferenze si modificano le scelte correnti; dal banner iniziale
  // (senza preferenze aperte) i valori di partenza sono quelli memorizzati.
  const effective = preferencesOpen
    ? draft
    : { analytics: consent.analytics, marketing: consent.marketing };

  function handleCustomize() {
    setDraft({ analytics: consent.analytics, marketing: consent.marketing });
    openConsentPreferences();
  }

  const toggle = (category: OptionalCategory) =>
    setDraft((prev) => ({ ...prev, [category]: !prev[category] }));

  return (
    <div
      role="dialog"
      aria-label="Preferenze cookie"
      className="fixed inset-x-0 bottom-0 z-[60] px-3 pb-3 sm:px-4 sm:pb-4"
    >
      <div className="mx-auto w-full max-w-3xl rounded-2xl border border-border/70 bg-background/95 p-5 shadow-float backdrop-blur-xl sm:p-6">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <Cookie className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-semibold">
              {preferencesOpen ? 'Preferenze cookie' : 'Uso dei cookie'}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Utilizziamo cookie e archiviazione locale <strong>necessari</strong> al funzionamento del
              servizio (accesso, sicurezza, uso offline). Non usiamo cookie di profilazione, analytics
              o marketing di terze parti: le categorie sotto restano disattivate finché non le accetti.
              Puoi modificare la scelta in qualsiasi momento. Vedi la{' '}
              <Link to="/cookie" className="font-medium text-primary underline underline-offset-2">
                Cookie Policy
              </Link>{' '}
              e la{' '}
              <Link to="/privacy" className="font-medium text-primary underline underline-offset-2">
                Privacy Policy
              </Link>
              .
            </p>
          </div>
        </div>

        {preferencesOpen && (
          <div className="mt-5 space-y-3">
            {/* Categoria necessaria: sempre attiva, non disattivabile. */}
            <CategoryRow
              label={CATEGORY_INFO.necessary.label}
              description={CATEGORY_INFO.necessary.description}
              checked
              disabled
            />
            {OPTIONAL_CATEGORIES.map((category) => (
              <CategoryRow
                key={category}
                label={CATEGORY_INFO[category].label}
                description={CATEGORY_INFO[category].description}
                checked={effective[category]}
                onChange={() => toggle(category)}
              />
            ))}
          </div>
        )}

        <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
          {preferencesOpen ? (
            <>
              <Button variant="ghost" className="sm:mr-auto" onClick={() => closeConsentPreferences()}>
                Annulla
              </Button>
              <Button variant="outline" onClick={() => rejectAllConsent()}>
                Rifiuta tutti
              </Button>
              <Button onClick={() => saveConsent(draft)}>Salva preferenze</Button>
            </>
          ) : (
            <>
              <Button variant="ghost" className="sm:mr-auto" onClick={() => rejectAllConsent()}>
                Rifiuta tutti
              </Button>
              <Button variant="outline" onClick={handleCustomize}>
                Personalizza
              </Button>
              <Button onClick={() => acceptAllConsent()}>Accetta tutti</Button>
            </>
          )}
        </div>

        <p className="mt-3 flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <ShieldCheck className="h-3.5 w-3.5" />
          Puoi continuare a usare il sito anche senza accettare i cookie non necessari.
        </p>
      </div>
    </div>
  );
}

function CategoryRow({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange?: () => void;
}) {
  const id = `cookie-cat-${label.replace(/\s+/g, '-').toLowerCase()}`;
  return (
    <div
      className={cn(
        'flex items-start justify-between gap-4 rounded-xl border border-border/70 bg-card/50 p-4',
        disabled && 'opacity-80',
      )}
    >
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-semibold">
          {label}
        </label>
        <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
      </div>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}
