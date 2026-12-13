import { Button } from '@/components/ui/button';
import { LegalList, LegalPage, LegalSection } from '@/components/public/LegalLayout';
import { BRAND } from '@/lib/publicContent';
import { openConsentPreferences } from '@/lib/consent';
import { Settings2 } from 'lucide-react';

/** Riga della tabella dei cookie/storage tecnici realmente usati da Alimex. */
interface CookieRow {
  name: string;
  type: 'Cookie' | 'localStorage' | 'IndexedDB';
  purpose: string;
  duration: string;
}

// Elenco verificato direttamente nel codice sorgente. Tutte le voci sono
// strettamente tecniche e necessarie al funzionamento del servizio.
const TECHNICAL_STORAGE: CookieRow[] = [
  {
    name: 'sb-<progetto>-auth-token',
    type: 'localStorage',
    purpose: 'Gestione della sessione di accesso (token di autenticazione cifrato).',
    duration: 'Fino alla scadenza della sessione / logout',
  },
  {
    name: 'alimex-consent-v1',
    type: 'localStorage',
    purpose: 'Memorizza le preferenze espresse sui cookie.',
    duration: 'Persistente (fino a revoca)',
  },
  {
    name: 'sidebar:state',
    type: 'Cookie',
    purpose: 'Ricorda se la barra laterale del gestionale è aperta o chiusa.',
    duration: '7 giorni',
  },
  {
    name: 'haccp-pwa-banner-dismissed',
    type: 'localStorage',
    purpose: 'Ricorda che l’utente ha chiuso il banner di installazione dell’app.',
    duration: 'Persistente',
  },
  {
    name: 'alimex.semi.v1.<azienda>',
    type: 'localStorage',
    purpose: 'Cache locale di prodotti e categorie dei semilavorati per l’uso offline.',
    duration: 'Persistente (per azienda)',
  },
  {
    name: 'alimex-offline',
    type: 'IndexedDB',
    purpose: 'Coda locale delle registrazioni effettuate offline, inviate al server alla riconnessione.',
    duration: 'Fino all’invio',
  },
  {
    name: 'haccp.print.queue.<azienda>',
    type: 'localStorage',
    purpose: 'Coda dei lavori di stampa in attesa.',
    duration: 'Fino alla stampa',
  },
  {
    name: 'haccp.print.default.<azienda>',
    type: 'localStorage',
    purpose: 'Ricorda la stampante predefinita su questo dispositivo.',
    duration: 'Persistente (per dispositivo)',
  },
  {
    name: 'alimex-observability-queue',
    type: 'localStorage',
    purpose: 'Coda di eventi tecnici e diagnostici interni, inviati al backend del servizio.',
    duration: 'Fino all’invio',
  },
];

export default function CookiePolicy() {
  return (
    <LegalPage
      title="Cookie Policy"
      intro={
        <>
          {BRAND} utilizza esclusivamente cookie e tecnologie di archiviazione{' '}
          <strong>tecniche e necessarie</strong> al funzionamento del servizio. Non sono presenti
          cookie di profilazione, di analytics o di marketing di terze parti.
        </>
      }
    >
      <div className="rounded-2xl border border-border/70 bg-card/50 p-5">
        <p className="text-sm text-foreground/90">
          Puoi modificare o revocare le tue preferenze in qualsiasi momento.
        </p>
        <Button className="mt-3" variant="outline" onClick={() => openConsentPreferences()}>
          <Settings2 className="h-4 w-4" />
          Gestisci preferenze cookie
        </Button>
      </div>

      <LegalSection title="1. Cosa sono cookie e storage locale">
        <p>
          I cookie sono piccoli file di testo che il sito salva nel browser. Tecnologie analoghe
          (localStorage, IndexedDB) permettono di conservare dati localmente sul dispositivo. In questa
          pagina indichiamo tutte quelle effettivamente utilizzate da {BRAND}.
        </p>
      </LegalSection>

      <LegalSection title="2. Cookie tecnici (necessari)">
        <p>
          Sono indispensabili per far funzionare il servizio: autenticazione, sicurezza, continuità
          della sessione e utilizzo offline. Non richiedono consenso (art. 122 Codice Privacy e
          linee guida del Garante) e non possono essere disattivati.
        </p>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-border/70 text-[11px] uppercase tracking-wide text-muted-foreground">
                <th className="py-2 pr-4 font-semibold">Nome</th>
                <th className="py-2 pr-4 font-semibold">Tipo</th>
                <th className="py-2 pr-4 font-semibold">Finalità</th>
                <th className="py-2 font-semibold">Durata</th>
              </tr>
            </thead>
            <tbody>
              {TECHNICAL_STORAGE.map((row) => (
                <tr key={row.name} className="border-b border-border/40 align-top">
                  <td className="py-3 pr-4 font-medium">
                    <code className="rounded bg-muted px-1.5 py-0.5 text-[11px]">{row.name}</code>
                  </td>
                  <td className="py-3 pr-4 text-muted-foreground">{row.type}</td>
                  <td className="py-3 pr-4 text-foreground/90">{row.purpose}</td>
                  <td className="py-3 text-muted-foreground">{row.duration}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </LegalSection>

      <LegalSection title="3. Cookie statistici e di marketing">
        <p>
          <strong>Non utilizzati.</strong> Alla data di questa informativa {BRAND} non impiega strumenti
          di analytics, profilazione o marketing di terze parti. Se in futuro verranno introdotti,
          saranno attivati <strong>solo previo consenso</strong> e le categorie corrispondenti compariranno
          nel pannello delle preferenze.
        </p>
      </LegalSection>

      <LegalSection title="4. Come gestire le preferenze">
        <LegalList
          items={[
            <>
              Dal pulsante «Gestisci preferenze cookie» in cima a questa pagina o dal banner che appare
              alla prima visita.
            </>,
            <>
              Rifiutare è semplice quanto accettare: sono disponibili «Accetta tutti», «Rifiuta tutti» e
              «Personalizza».
            </>,
            <>
              Puoi inoltre cancellare cookie e dati locali dalle impostazioni del browser (Privacy /
              Cancella dati di navigazione).
            </>,
            <>
              La navigazione del sito resta possibile anche senza prestare il consenso ai cookie non
              necessari; alcune funzionalità offline potrebbero richiedere lo storage tecnico.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection title="5. Modifiche">
        <p>
          Questa Cookie Policy può essere aggiornata per riflettere cambiamenti tecnici o normativi. La
          versione corrente è indicata in cima alla pagina.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
