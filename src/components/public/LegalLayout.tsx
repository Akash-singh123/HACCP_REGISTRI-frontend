// src/components/public/LegalLayout.tsx
// Struttura condivisa delle pagine legali (Privacy, Cookie, Termini, Informazioni
// legali): intestazione, indice rapido e tipografia di lettura uniforme.

import type { ReactNode } from 'react';
import PublicLayout from '@/components/public/PublicLayout';
import { LEGAL_DOC_VERSION, LEGAL_LAST_UPDATE } from '@/lib/legalContent';

export function LegalPage({
  title,
  intro,
  children,
}: {
  title: string;
  intro?: ReactNode;
  children: ReactNode;
}) {
  return (
    <PublicLayout>
      <div className="mx-auto w-full max-w-3xl px-4 py-14 lg:py-20">
        <header>
          <p className="text-[11px] font-semibold uppercase tracking-widest text-primary">Documenti legali</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">{title}</h1>
          <p className="mt-2 text-xs text-muted-foreground">
            Versione {LEGAL_DOC_VERSION} · Ultimo aggiornamento: {LEGAL_LAST_UPDATE}
          </p>
          {intro && <p className="mt-5 text-sm leading-relaxed text-muted-foreground">{intro}</p>}
        </header>

        <div className="mt-10 space-y-8">{children}</div>
      </div>
    </PublicLayout>
  );
}

export function LegalSection({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24">
      <h2 className="text-lg font-semibold tracking-tight sm:text-xl">{title}</h2>
      <div className="mt-3 space-y-3 text-sm leading-relaxed text-foreground/90">{children}</div>
    </section>
  );
}

/** Elenco puntato uniforme nelle pagine legali. */
export function LegalList({ items }: { items: ReactNode[] }) {
  return (
    <ul className="list-disc space-y-1.5 pl-5 marker:text-muted-foreground">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  );
}

/** Evidenzia un dato mancante che l'utente dovrà fornire. */
export function DataToFill({ children }: { children: ReactNode }) {
  return (
    <span className="rounded bg-warning/15 px-1.5 py-0.5 font-medium text-warning-foreground">{children}</span>
  );
}
