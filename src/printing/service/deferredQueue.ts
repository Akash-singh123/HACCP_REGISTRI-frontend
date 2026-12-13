// src/printing/service/deferredQueue.ts
// Coda di stampa differita ("salva e metti in coda").
//
// Un lavoro viene registrato sul server con status 'queued' e deferred=true,
// conservando SOLO il payload dell'etichetta (niente byte raster): può così
// essere accodato da un dispositivo (es. iPhone) e stampato più tardi da un
// altro (es. Android) con la stampante configurata.
//
// I byte sono rigenerati al momento della stampa, quindi la coda non occupa
// memoria inutile: a database restano solo i dati testuali dell'etichetta.

import type { LabelPayload, PrintJob, PrinterConfig } from '@/lib/api';
import { activePrinting } from '@/lib/api';
import { buildJobBytes, newIdempotencyKey, sendBytes } from './printService';

export interface DeferredJobInput {
  payload: LabelPayload;
  lotto: string;
  copies: number;
}

export interface DeferredPrintOutcome {
  ok: boolean;
  status?: PrintJob['status'];
  error?: string;
}

/** Riporta i dati di un lavoro al payload originale dell'etichetta. */
function toPayload(job: PrintJob): LabelPayload {
  const p = (job.payload ?? {}) as Partial<LabelPayload>;
  return {
    prodotto: String(p.prodotto ?? ''),
    lottoProdotto: String(p.lottoProdotto ?? job.lotto ?? ''),
    dataProduzione: String(p.dataProduzione ?? ''),
    dataScadenza: String(p.dataScadenza ?? ''),
    quantita: p.quantita,
    unita: p.unita,
    ristorante: p.ristorante,
    preparatoIl: p.preparatoIl,
  };
}

/** Accoda un'etichetta per la stampa differita (visibile da tutti i dispositivi). */
export async function enqueueDeferredJob(input: DeferredJobInput): Promise<PrintJob> {
  const { job } = await activePrinting.recordJob({
    idempotencyKey: newIdempotencyKey(),
    status: 'queued',
    copies: input.copies,
    lotto: input.lotto,
    payload: input.payload,
    deferred: true,
  });
  return job;
}

/** Elenca i lavori in attesa di stampa (coda condivisa tra dispositivi). */
export async function listDeferredJobs(): Promise<PrintJob[]> {
  const { jobs } = await activePrinting.listJobs({ deferred: true, status: 'queued', limit: 200 });
  return jobs;
}

/**
 * Stampa un lavoro della coda con la stampante indicata.
 * I byte sono rigenerati qui in locale; in caso di errore il lavoro resta in
 * coda (status 'queued') così può essere ritentato più tardi.
 */
export async function printDeferredJob(
  job: PrintJob,
  printer: PrinterConfig
): Promise<DeferredPrintOutcome> {
  let bytes: Uint8Array;
  try {
    bytes = await buildJobBytes(printer, toPayload(job), job.copies || 1);
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Generazione etichetta non riuscita.';
    await activePrinting.updateJob({ id: job.id, status: 'queued', error: message }).catch(() => undefined);
    return { ok: false, error: message };
  }

  const sent = await sendBytes(printer, bytes);
  if (!sent.ok) {
    await activePrinting.updateJob({ id: job.id, status: 'queued', error: sent.error }).catch(() => undefined);
    return { ok: false, error: sent.error };
  }

  await activePrinting.updateJob({ id: job.id, status: sent.status }).catch(() => undefined);
  return { ok: true, status: sent.status };
}

/** Rimuove un lavoro dalla coda senza stamparlo. */
export async function removeDeferredJob(id: string): Promise<void> {
  await activePrinting.deleteJob(id);
}
