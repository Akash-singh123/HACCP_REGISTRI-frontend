import { Link } from 'react-router-dom';
import { DataToFill, LegalList, LegalPage, LegalSection } from '@/components/public/LegalLayout';
import { LEGAL_ENTITY, isMissing } from '@/lib/legalContent';
import { BRAND } from '@/lib/publicContent';

/**
 * Mostra il dato reale se disponibile, altrimenti un segnaposto evidenziato.
 * In questo modo la pagina non pubblica mai dati inventati.
 */
function Field({ value }: { value: string }) {
  if (isMissing(value)) return <DataToFill>[da completare]</DataToFill>;
  return <>{value}</>;
}

export default function PrivacyPolicy() {
  return (
    <LegalPage
      title="Informativa sulla privacy"
      intro={
        <>
          Questa informativa descrive come {BRAND} tratta i dati personali ai sensi del Regolamento
          (UE) 2016/679 («GDPR») e della normativa italiana applicabile. È redatta in base alle
          funzionalità <em>effettivamente presenti</em> nella piattaforma.
        </>
      }
    >
      <LegalSection title="1. Titolare del trattamento">
        <p>
          Il titolare del trattamento è <Field value={LEGAL_ENTITY.ragioneSociale} />,{' '}
          <Field value={LEGAL_ENTITY.formaGiuridica} />, con sede in{' '}
          <Field value={LEGAL_ENTITY.sedeLegale} />, P. IVA <Field value={LEGAL_ENTITY.partitaIva} />.
        </p>
        <p>
          Contatti: email <Field value={LEGAL_ENTITY.email} />, email dedicata alla privacy{' '}
          <Field value={LEGAL_ENTITY.emailPrivacy} />, telefono <Field value={LEGAL_ENTITY.telefono} />.
        </p>
        <p className="text-muted-foreground">
          Per i dati trattati <strong>dall'azienda cliente</strong> (es. dati di dipendenti e registri
          HACCP della singola attività), titolare è la stessa azienda cliente; {BRAND} opera come
          <strong> responsabile del trattamento</strong> per suo conto (vedi §10).
        </p>
      </LegalSection>

      <LegalSection title="2. Categorie di dati trattati">
        <p>{BRAND} è un gestionale per la sicurezza alimentare (HACCP). Tratta le seguenti categorie:</p>
        <LegalList
          items={[
            <>
              <strong>Dati di account e autenticazione:</strong> indirizzo email, password (conservata
              in forma cifrata dal sistema di autenticazione), nome e ruolo dell'utente, log di accesso.
            </>,
            <>
              <strong>Dati dell'azienda/attività:</strong> denominazione, sede, recapiti, dati fiscali
              dell'attività che attiva il servizio.
            </>,
            <>
              <strong>Dati degli operatori/OSA:</strong> nome, ruolo e <em>firma apposta</em> dagli
              operatori per attestare lo svolgimento delle attività.
            </>,
            <>
              <strong>Dati dei registri HACCP:</strong> temperature rilevate, controlli di pulizia e
              sanificazione, tracciabilità e accettazione merci, semilavorati ed etichette,
              monitoraggio infestanti, allergeni, scadenze e note operative.
            </>,
            <>
              <strong>Documenti e allegati:</strong> manuali, attestati, certificazioni, PDF esportati
              e immagini caricate dall'utente.
            </>,
            <>
              <strong>Dati di pagamento e abbonamento:</strong> gestiti tramite il fornitore di pagamenti
              (nessun dato di carta viene memorizzato sui nostri sistemi).
            </>,
            <>
              <strong>Dati tecnici e di sicurezza:</strong> indirizzo IP, tipo di dispositivo/browser,
              log applicativi e diagnostici necessari alla sicurezza e al funzionamento del servizio.
            </>,
          ]}
        />
        <p>
          Il servizio <strong>non richiede</strong> dati particolari (categorie ex art. 9 GDPR). Ti
          invitiamo a non inserire nei campi liberi informazioni eccedenti rispetto alle finalità
          lavorative.
        </p>
      </LegalSection>

      <LegalSection title="3. Finalità e basi giuridiche">
        <LegalList
          items={[
            <>
              <strong>Erogazione del servizio</strong> (creazione account, gestione registri,
              archiviazione documenti): base giuridica l'esecuzione del contratto (art. 6.1.b GDPR).
            </>,
            <>
              <strong>Adempimenti fiscali, contabili e di legge</strong>: obbligo legale (art. 6.1.c
              GDPR), inclusa la tenuta e conservazione della documentazione HACCP dell'attività.
            </>,
            <>
              <strong>Sicurezza del servizio, prevenzione abusi e integrità</strong>: legittimo
              interesse del titolare (art. 6.1.f GDPR).
            </>,
            <>
              <strong>Comunicazioni di servizio</strong> (avvisi tecnici, scadenze, sicurezza):
              esecuzione del contratto o legittimo interesse.
            </>,
            <>
              <strong>Cookie non necessari ed eventuali strumenti di misurazione</strong>: consenso
              dell'interessato (art. 6.1.a GDPR), revocabile in qualsiasi momento (vedi{' '}
              <Link to="/cookie" className="text-primary underline underline-offset-2">
                Cookie Policy
              </Link>
              ).
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection title="4. Natura del conferimento">
        <p>
          Il conferimento dei dati è necessario per usare il servizio: senza i dati di account non è
          possibile autenticarsi, senza i dati dell'attività e dei registri non è possibile erogare le
          funzionalità HACCP. Il conferimento dei dati per finalità basate sul consenso è facoltativo e
          la mancata prestazione non impedisce l'uso delle funzionalità essenziali.
        </p>
      </LegalSection>

      <LegalSection title="5. Modalità del trattamento">
        <p>
          I dati sono trattati con strumenti informatici e con misure tecniche e organizzative adeguate
          (art. 32 GDPR): isolamento dei dati per singola azienda a livello di database (Row Level
          Security), verifica dei permessi e delle licenze lato server, trasmissione cifrata (HTTPS),
          cifratura delle password, controllo degli accessi e registrazione degli eventi rilevanti.
        </p>
      </LegalSection>

      <LegalSection title="6. Destinatari e fornitori tecnologici">
        <p>
          I dati possono essere comunicati a fornitori che operano come <strong>responsabili del
          trattamento</strong> (art. 28 GDPR), limitatamente a quanto necessario all'erogazione del
          servizio. La piattaforma si avvale dei seguenti servizi:
        </p>
        <LegalList
          items={[
            <>
              <strong>Supabase</strong> — database, autenticazione e archiviazione documenti (backend).
            </>,
            <>
              <strong>Stripe</strong> — gestione degli abbonamenti e dei pagamenti (solo per i clienti
              che attivano un piano a pagamento).
            </>,
            <>
              <strong>Vercel</strong> — hosting e distribuzione dell'applicazione web.
            </>,
            <>
              <strong>Fornitore di intelligenza artificiale per la lettura delle etichette</strong>
              (OpenAI o Google, in base alla configurazione del servizio) — riceve la
              <em> fotografia dell'etichetta</em> solo quando l'utente sceglie la modalità di lettura
              «AI», esclusivamente in memoria e senza conservazione. È sempre disponibile una modalità
              di scansione <strong>interamente locale sul dispositivo</strong> che non invia l'immagine a
              terzi.
            </>,
          ]}
        />
        <p>
          Per ciascun fornitore occorre verificare e conservare il relativo accordo sul trattamento
          (DPA) e l'ubicazione dei data center. Sulla lettura etichette, il fornitore AI effettivamente
          attivo (OpenAI o Google) dipende dalla chiave configurata e va confermato prima della
          pubblicazione: <DataToFill>[da completare]</DataToFill>. Dettagli quali ragione sociale dei
          fornitori, regione di conservazione dei dati e accordi sottoscritti:{' '}
          <DataToFill>[da completare]</DataToFill>. Non sono attivi strumenti di analytics, profilazione
          o marketing di terze parti.
        </p>
      </LegalSection>

      <LegalSection title="7. Trasferimento dei dati extra-UE">
        <p>
          Qualora un fornitore conservi o tratti i dati al di fuori dello Spazio Economico Europeo, il
          trasferimento avviene sulla base di garanzie adeguate (decisioni di adeguatezza o Clausole
          Contrattuali Standard). Regione effettiva di conservazione dei dati:{' '}
          <DataToFill>[da completare]</DataToFill>.
        </p>
      </LegalSection>

      <LegalSection title="8. Periodo di conservazione">
        <p>
          I dati di account sono conservati per il tempo di utilizzo del servizio e successivamente
          cancellati o anonimizzati. I dati dei <strong>registri HACCP</strong> e la documentazione
          dell'attività sono conservati per il periodo previsto dalla normativa applicabile alla
          sicurezza alimentare e dagli obblighi civilistici/fiscali.
        </p>
        <p>
          I tempi di conservazione specifici devono essere confermati con il consulente legale/HACCP
          dell'attività in base alla categoria merceologica:{' '}
          <DataToFill>[da completare]</DataToFill>.
        </p>
      </LegalSection>

      <LegalSection title="9. Diritti degli interessati">
        <p>
          Puoi esercitare in qualsiasi momento i diritti previsti dagli artt. 15–22 GDPR: accesso,
          rettifica, cancellazione, limitazione, opposizione, portabilità e revoca del consenso.
        </p>
        <LegalList
          items={[
            <>
              Puoi gestire autonomamente le preferenze sui cookie dalla{' '}
              <Link to="/cookie" className="text-primary underline underline-offset-2">
                Cookie Policy
              </Link>
              .
            </>,
            <>
              Puoi <strong>esportare</strong> i tuoi dati e <strong>cancellare l'account</strong> in
              autonomia dall'area impostazioni della piattaforma (sezione «Privacy e dati»). In
              alternativa puoi scrivere all'indirizzo privacy indicato al §1.
            </>,
            <>
              Hai diritto di proporre reclamo al Garante per la protezione dei dati personali
              (www.garanteprivacy.it).
            </>,
          ]}
        />
        <p className="text-muted-foreground">
          Le richieste di accesso, esportazione e cancellazione relative a un'azienda cliente possono
          richiedere la conferma dell'amministratore dell'account.
        </p>
      </LegalSection>

      <LegalSection title="10. Ruoli tra gestore e clienti" id="ruoli">
        <p>
          Quando un ristorante o un'attività usa {BRAND}, il cliente è{' '}
          <strong>titolare del trattamento</strong> dei dati che inserisce (personale, registri,
          documenti). {BRAND} agisce come <strong>responsabile del trattamento</strong> e tratta tali
          dati esclusivamente secondo le istruzioni del cliente e le finalità contrattuali.
        </p>
        <p>
          È disponibile un <strong>accordo sul trattamento dei dati (DPA)</strong>, con allegato
          tecnico (misure di sicurezza, sub-responsabili, eventuali trasferimenti):{' '}
          <DataToFill>[fornire DPA]</DataToFill>.
        </p>
      </LegalSection>

      <LegalSection title="11. Modifiche">
        <p>
          La presente informativa può essere aggiornata in caso di modifiche alla piattaforma o alla
          normativa. In caso di modifiche sostanziali l'utente è invitato a prenderne visione e, ove
          richiesto, a rinnovare il consenso.
        </p>
      </LegalSection>

      <LegalSection title="12. Contatti">
        <p>
          Per qualsiasi richiesta relativa ai tuoi dati personali scrivi a{' '}
          <Field value={LEGAL_ENTITY.emailPrivacy} />.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
