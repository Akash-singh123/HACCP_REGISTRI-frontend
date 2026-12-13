import { Link } from 'react-router-dom';
import { DataToFill, LegalList, LegalPage, LegalSection } from '@/components/public/LegalLayout';
import { LEGAL_ENTITY, isMissing } from '@/lib/legalContent';
import { BRAND } from '@/lib/publicContent';

function Field({ value }: { value: string }) {
  if (isMissing(value)) return <DataToFill>[da completare]</DataToFill>;
  return <>{value}</>;
}

export default function TerminiServizio() {
  return (
    <LegalPage
      title="Termini e condizioni di servizio"
      intro={
        <>
          Le presenti condizioni regolano l'uso della piattaforma {BRAND} da parte di aziende e
          professionisti del settore alimentare. Utilizzando il servizio accetti queste condizioni.
        </>
      }
    >
      <LegalSection title="1. Oggetto">
        <p>
          {BRAND} è un software gestionale in modalità SaaS (Software as a Service) per la gestione di
          registri HACCP, temperature, sanificazione, tracciabilità, semilavorati, allergeni e controllo
          infestanti. Il servizio è accessibile via browser da computer, tablet e smartphone.
        </p>
      </LegalSection>

      <LegalSection title="2. Fornitore del servizio">
        <p>
          Il servizio è fornito da <Field value={LEGAL_ENTITY.ragioneSociale} />,{' '}
          <Field value={LEGAL_ENTITY.formaGiuridica} />, sede <Field value={LEGAL_ENTITY.sedeLegale} />,
          P. IVA <Field value={LEGAL_ENTITY.partitaIva} />, contatti <Field value={LEGAL_ENTITY.email} />.
        </p>
      </LegalSection>

      <LegalSection title="3. Account e credenziali">
        <p>
          L'accesso richiede la creazione di un account. L'utente è responsabile della correttezza dei
          dati forniti, della custodia delle credenziali e di ogni attività svolta tramite il proprio
          account. Le password devono essere adeguatamente robuste.
        </p>
      </LegalSection>

      <LegalSection title="4. Prova gratuita, abbonamento e pagamenti">
        <LegalList
          items={[
            <>
              Il servizio può prevedere un periodo di prova gratuita senza carta di credito; alla
              scadenza l'accesso alle funzionalità può essere limitato in assenza di un piano attivo.
            </>,
            <>
              I piani a pagamento sono gestiti tramite il fornitore di pagamenti <strong>Stripe</strong>;
              i dati della carta non transitano né sono conservati sui sistemi di {BRAND}.
            </>,
            <>
              Prezzi, periodicità di rinnovo e durata sono indicati nella pagina dedicata. Le condizioni
              economiche definitive possono richiedere conferma contrattuale:{' '}
              <DataToFill>[da definire]</DataToFill>.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection title="5. Obblighi dell'utente">
        <LegalList
          items={[
            'Usare il servizio in conformità alla legge e alla normativa sulla sicurezza alimentare.',
            'Inserire dati veritieri e trattare i dati personali di dipendenti e collaboratori nel rispetto del GDPR.',
            'Non tentare di accedere a dati di altre aziende, né compromettere la sicurezza della piattaforma.',
            'Non effettuare operazioni di reverse engineering o uso improprio del servizio.',
          ]}
        />
      </LegalSection>

      <LegalSection title="6. Responsabilità e limitazioni">
        <p>
          {BRAND} fornisce uno strumento di supporto alla gestione documentale. La {BRAND}{' '}
          <strong>non sostituisce</strong> gli obblighi di legge in materia di sicurezza alimentare, che
          restano in capo all'operatore del settore alimentare (OSA). L'utente rimane responsabile della
          correttezza e completezza dei dati registrati e dell'osservanza delle procedure HACCP.
        </p>
        <p className="text-muted-foreground">
          Eventuali limitazioni di responsabilità, penali e SLA devono essere definite nel contratto di
          servizio: <DataToFill>[da definire]</DataToFill>.
        </p>
      </LegalSection>

      <LegalSection title="7. Disponibilità del servizio">
        <p>
          Il fornitore adotta misure ragionevoli per garantire la continuità del servizio, fatti salvi
          interventi di manutenzione e cause di forza maggiore. I livelli di servizio (SLA) e le finestre
          di manutenzione, se previsti, sono da formalizzare: <DataToFill>[da definire]</DataToFill>.
        </p>
      </LegalSection>

      <LegalSection title="8. Proprietà intellettuale">
        <p>
          Il software, il marchio {BRAND} e i relativi contenuti sono tutelati. I dati inseriti
          dall'azienda cliente restano di proprietà del cliente.
        </p>
      </LegalSection>

      <LegalSection title="9. Recesso e cessazione">
        <p>
          L'abbonamento non ha vincoli di durata e può essere gestito o disdetto in autonomia. Alla
          cessazione, i dati sono resi disponibili per l'esportazione e successivamente cancellati secondo
          le modalità e i tempi previsti dalla{' '}
          <Link to="/privacy" className="text-primary underline underline-offset-2">
            Privacy Policy
          </Link>
          . Modalità operative di recesso e tempi di cancellazione dati:{' '}
          <DataToFill>[da definire]</DataToFill>.
        </p>
      </LegalSection>

      <LegalSection title="10. Legge applicabile e foro competente">
        <p>
          Le presenti condizioni sono regolate dalla legge italiana. È competente il foro del luogo del
          fornitore, salva diversa disposizione inderogabile di legge a tutela del consumatore:{' '}
          <DataToFill>[da confermare con consulente]</DataToFill>.
        </p>
      </LegalSection>

      <LegalSection title="11. Modifiche">
        <p>
          Il fornitore può aggiornare le presenti condizioni dandone comunicazione agli utenti registrati.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
