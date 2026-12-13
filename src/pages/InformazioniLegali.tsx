import { Link } from 'react-router-dom';
import { DataToFill, LegalList, LegalPage, LegalSection } from '@/components/public/LegalLayout';
import { LEGAL_ENTITY, isMissing } from '@/lib/legalContent';
import { BRAND } from '@/lib/publicContent';

function Field({ value }: { value: string }) {
  if (isMissing(value)) return <DataToFill>[da completare]</DataToFill>;
  return <>{value}</>;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-border/50 py-3 sm:flex-row sm:items-baseline sm:gap-4">
      <dt className="w-full text-xs font-semibold uppercase tracking-wide text-muted-foreground sm:w-52">
        {label}
      </dt>
      <dd className="text-sm text-foreground/90">
        <Field value={value} />
      </dd>
    </div>
  );
}

export default function InformazioniLegali() {
  return (
    <LegalPage
      title="Informazioni legali e contatti"
      intro={
        <>
          Dati identificativi del fornitore del servizio {BRAND} e del titolare del trattamento dei dati
          personali, ai sensi della normativa applicabile.
        </>
      }
    >
      <LegalSection title="Titolare del servizio">
        <dl className="mt-2">
          <Row label="Ragione sociale" value={LEGAL_ENTITY.ragioneSociale} />
          <Row label="Forma giuridica" value={LEGAL_ENTITY.formaGiuridica} />
          <Row label="Sede legale" value={LEGAL_ENTITY.sedeLegale} />
          <Row label="Partita IVA" value={LEGAL_ENTITY.partitaIva} />
          {LEGAL_ENTITY.codiceFiscale && <Row label="Codice fiscale" value={LEGAL_ENTITY.codiceFiscale} />}
          {LEGAL_ENTITY.rea && <Row label="REA / CCIAA" value={LEGAL_ENTITY.rea} />}
        </dl>
      </LegalSection>

      <LegalSection title="Contatti">
        <dl className="mt-2">
          <Row label="Email" value={LEGAL_ENTITY.email} />
          <Row label="Email privacy" value={LEGAL_ENTITY.emailPrivacy} />
          <Row label="Telefono" value={LEGAL_ENTITY.telefono} />
          {LEGAL_ENTITY.dpo && <Row label="DPO" value={LEGAL_ENTITY.dpo} />}
        </dl>
      </LegalSection>

      <LegalSection title="Trattamento dei dati e hosting">
        <p>
          Titolare del trattamento dei dati della piattaforma è la ragione sociale indicata sopra.
          L'infrastruttura e la conservazione dei dati si basano sui fornitori tecnologici elencati nella{' '}
          <Link to="/privacy" className="text-primary underline underline-offset-2">
            Privacy Policy
          </Link>
          . Ubicazione dei data center: <Field value={LEGAL_ENTITY.hosting} />.
        </p>
        <p className="text-muted-foreground">
          Per i dati inseriti dalle aziende clienti (dipendenti, registri HACCP, documenti), titolare del
          trattamento è la singola azienda cliente; {BRAND} opera come responsabile del trattamento.
        </p>
      </LegalSection>

      <LegalSection title="Documenti legali">
        <LegalList
          items={[
            <>
              <Link to="/privacy" className="text-primary underline underline-offset-2">
                Informativa sulla privacy
              </Link>
            </>,
            <>
              <Link to="/cookie" className="text-primary underline underline-offset-2">
                Cookie Policy
              </Link>
            </>,
            <>
              <Link to="/termini" className="text-primary underline underline-offset-2">
                Termini e condizioni di servizio
              </Link>
            </>,
          ]}
        />
      </LegalSection>
    </LegalPage>
  );
}
