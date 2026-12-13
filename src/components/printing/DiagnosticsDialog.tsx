// src/components/printing/DiagnosticsDialog.tsx
// Sezione Diagnostica della stampante: esegue i 10 test, le 5 stampe di prova
// indipendenti e la ricerca del protocollo realmente compreso.
//
// Trasparenza: quando il canale non espone lo stato della stampante (BLE),
// l'esito viene mostrato come «inviato», mai come «stampato».

import { useEffect, useState, type ReactNode } from 'react';
import type { PrinterConfig, PrintProtocol } from '@/lib/api';
import {
  TEST_PATTERNS,
  probeProtocols,
  runDiagnostics,
  runTestPattern,
  type DiagnosticReport,
  type DiagnosticStatus,
  type ProtocolProbeOutcome,
  type TestPatternId,
  type TestPrintOutcome,
} from '@/printing';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import {
  Activity,
  AlertTriangle,
  Barcode,
  CheckCircle2,
  FileText,
  Info,
  Loader2,
  MinusCircle,
  Play,
  Printer as PrinterIcon,
  QrCode,
  ScanLine,
  Tag,
  Wand2,
  XCircle,
} from 'lucide-react';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  printer: PrinterConfig | null;
  restaurantName?: string;
  /** Applica un protocollo alla stampante e restituisce la configurazione aggiornata. */
  onFixProtocol?: (printer: PrinterConfig, protocol: PrintProtocol) => Promise<PrinterConfig>;
}

/** Protocolli provati dalla ricerca del linguaggio compreso. */
const PROBE_PROTOCOLS: PrintProtocol[] = ['tspl', 'escpos', 'zpl', 'cpcl'];

const STATUS_META: Record<DiagnosticStatus, { label: string; className: string; icon: ReactNode }> = {
  passed: { label: 'Superato', className: 'border-success/50 text-success', icon: <CheckCircle2 className="h-3.5 w-3.5" /> },
  failed: { label: 'Fallito', className: 'border-destructive/50 text-destructive', icon: <XCircle className="h-3.5 w-3.5" /> },
  skipped: { label: 'Non verificabile', className: 'border-warning/50 text-warning', icon: <MinusCircle className="h-3.5 w-3.5" /> },
};

const PATTERN_ICON: Record<TestPatternId, ReactNode> = {
  text: <FileText className="h-4 w-4" />,
  product: <Tag className="h-4 w-4" />,
  barcode: <Barcode className="h-4 w-4" />,
  qr: <QrCode className="h-4 w-4" />,
  template: <ScanLine className="h-4 w-4" />,
};

export function DiagnosticsDialog({ open, onOpenChange, printer, restaurantName, onFixProtocol }: Props) {
  const [report, setReport] = useState<DiagnosticReport | null>(null);
  const [diagRunning, setDiagRunning] = useState(false);
  const [fixing, setFixing] = useState(false);

  const [testingId, setTestingId] = useState<TestPatternId | null>(null);
  const [testResults, setTestResults] = useState<Partial<Record<TestPatternId, TestPrintOutcome>>>({});

  const [probing, setProbing] = useState(false);
  const [probeResults, setProbeResults] = useState<ProtocolProbeOutcome[] | null>(null);

  // Cambiando stampante il report precedente non è più valido.
  const [lastPrinterId, setLastPrinterId] = useState<string | null>(null);
  useEffect(() => {
    if (!open || !printer || printer.id === lastPrinterId) return;
    setLastPrinterId(printer.id);
    setReport(null);
    setTestResults({});
    setProbeResults(null);
  }, [open, printer, lastPrinterId]);

  const handleDiagnose = async () => {
    if (!printer) return;
    setDiagRunning(true);
    try {
      setReport(await runDiagnostics(printer, restaurantName));
    } finally {
      setDiagRunning(false);
    }
  };

  // Applica il protocollo suggerito e ripete subito la diagnostica, così la
  // correzione viene confermata da un nuovo test invece che solo descritta.
  const handleFix = async (protocol: PrintProtocol) => {
    if (!printer || !onFixProtocol) return;
    setFixing(true);
    try {
      const updated = await onFixProtocol(printer, protocol);
      setReport(await runDiagnostics(updated, restaurantName));
    } catch (e) {
      toast.error('Correzione non riuscita', { description: e instanceof Error ? e.message : undefined });
    } finally {
      setFixing(false);
    }
  };

  const handleTestPattern = async (id: TestPatternId) => {
    if (!printer) return;
    setTestingId(id);
    try {
      const outcome = await runTestPattern(printer, id, restaurantName);
      setTestResults((prev) => ({ ...prev, [id]: outcome }));
    } finally {
      setTestingId(null);
    }
  };

  const handleProbe = async () => {
    if (!printer) return;
    setProbing(true);
    try {
      setProbeResults(await probeProtocols(printer, PROBE_PROTOCOLS, restaurantName));
    } finally {
      setProbing(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Activity className="h-5 w-5 text-primary" />
            Diagnostica stampa
          </DialogTitle>
          <DialogDescription>
            {printer
              ? `Verifica passo passo dove si interrompe la stampa verso «${printer.name}».`
              : 'Nessuna stampante selezionata.'}
          </DialogDescription>
        </DialogHeader>

        {printer && (
          <div className="space-y-6">
            {/* Diagnostica completa */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-semibold">Diagnostica completa</h4>
                <Button onClick={() => void handleDiagnose()} disabled={diagRunning}>
                  {diagRunning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                  Esegui diagnostica completa
                </Button>
              </div>

              {report && (
                <DiagnosticReportView report={report} onFix={onFixProtocol ? handleFix : undefined} fixing={fixing} />
              )}
            </div>

            <Separator />

            {/* Stampe di prova */}
            <div className="space-y-3">
              <div>
                <h4 className="text-sm font-semibold">Stampe di prova</h4>
                <p className="text-xs text-muted-foreground">
                  Ogni prova è indipendente: individua la fase precisa (protocollo, rendering o invio) che non funziona.
                </p>
              </div>

              <div className="space-y-2">
                {TEST_PATTERNS.map((pattern) => {
                  const outcome = testResults[pattern.id];
                  const busy = testingId === pattern.id;
                  return (
                    <div key={pattern.id} className="rounded-lg border border-border/70 bg-card p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-start gap-2">
                          <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                            {PATTERN_ICON[pattern.id]}
                          </span>
                          <div className="min-w-0">
                            <p className="text-sm font-medium">{pattern.label}</p>
                            <p className="text-xs text-muted-foreground">{pattern.description}</p>
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => void handleTestPattern(pattern.id)}
                          disabled={busy}
                        >
                          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <PrinterIcon className="h-4 w-4" />}
                          Stampa
                        </Button>
                      </div>

                      {outcome && (
                        <div
                          className={cn(
                            'mt-2 flex items-start gap-2 rounded-md border px-3 py-2 text-xs',
                            outcome.ok
                              ? outcome.confirmed
                                ? 'border-success/40 bg-success/10 text-success'
                                : 'border-info/40 bg-info/10 text-info'
                              : 'border-destructive/40 bg-destructive/10 text-destructive'
                          )}
                        >
                          {outcome.ok ? (
                            outcome.confirmed ? (
                              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            ) : (
                              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            )
                          ) : (
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          )}
                          <span>{outcome.message}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <Separator />

            {/* Ricerca del protocollo */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold">Individua il protocollo</h4>
                  <p className="text-xs text-muted-foreground">
                    Invia la stessa prova con ogni linguaggio: guarda quale etichetta esce e imposta quel protocollo.
                  </p>
                </div>
                <Button variant="outline" onClick={() => void handleProbe()} disabled={probing}>
                  {probing ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanLine className="h-4 w-4" />}
                  Prova i protocolli
                </Button>
              </div>

              {probeResults && (
                <div className="space-y-1.5">
                  {probeResults.map((r) => (
                    <div
                      key={r.protocol}
                      className={cn(
                        'flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs',
                        r.ok ? 'border-border bg-card' : 'border-destructive/40 bg-destructive/10 text-destructive'
                      )}
                    >
                      <span className="font-medium uppercase">{r.protocol}</span>
                      <span className="text-muted-foreground">
                        {r.ok ? `${r.bytes} byte inviati` : (r.error ?? 'invio non riuscito')}
                      </span>
                    </div>
                  ))}
                  <p className="text-xs text-muted-foreground">
                    L'invio non conferma la stampa: conta quale etichetta è realmente uscita dalla stampante.
                  </p>
                </div>
              )}
            </div>

            <Alert className="border-info/40 bg-info/10">
              <Info className="h-4 w-4 text-info" />
              <AlertDescription className="text-xs">
                Sui canali Bluetooth (BLE) la stampante non comunica lo stato: Alimex può confermare l'invio dei dati, non la
                stampa fisica. Per questo motivo non mostreremo mai «stampato» ciò che non possiamo verificare.
              </AlertDescription>
            </Alert>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DiagnosticReportView({
  report,
  onFix,
  fixing,
}: {
  report: DiagnosticReport;
  onFix?: (protocol: PrintProtocol) => void;
  fixing?: boolean;
}) {
  const { summary } = report;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Badge variant="outline" className="gap-1 border-success/50 text-success">
          <CheckCircle2 className="h-3 w-3" />
          {summary.passed} superati
        </Badge>
        <Badge variant="outline" className="gap-1 border-destructive/50 text-destructive">
          <XCircle className="h-3 w-3" />
          {summary.failed} falliti
        </Badge>
        <Badge variant="outline" className="gap-1 border-warning/50 text-warning">
          <MinusCircle className="h-3 w-3" />
          {summary.skipped} non verificabili
        </Badge>
        <Badge variant="outline" className="text-muted-foreground">
          {(report.durationMs / 1000).toFixed(1)} s
        </Badge>
      </div>

      {!report.physicalPrintVerifiable && summary.failed === 0 && (
        <Alert className="border-info/40 bg-info/10">
          <Info className="h-4 w-4 text-info" />
          <AlertDescription className="text-xs">
            Tutti i test tecnici sono superati: i dati sono stati inviati correttamente. La stampa fisica non è verificabile
            automaticamente su questo canale: controlla che l'etichetta sia realmente uscita.
          </AlertDescription>
        </Alert>
      )}

      <div className="space-y-2">
        {report.tests.map((t) => {
          const meta = STATUS_META[t.status];
          return (
            <div key={t.id} className="rounded-lg border border-border/70 bg-card p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">{t.name}</p>
                <Badge variant="outline" className={cn('gap-1', meta.className)}>
                  {meta.icon}
                  {meta.label}
                </Badge>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{t.description}</p>
              {t.error && (
                <p className="mt-1 text-xs text-destructive">
                  <span className="font-medium">Errore:</span> {t.error}
                </p>
              )}
              {t.solution && (
                <p className="mt-1 text-xs text-info">
                  <span className="font-medium">Possibile soluzione:</span> {t.solution}
                </p>
              )}
              {t.fix && onFix && (
                <Button size="sm" className="mt-2" onClick={() => onFix(t.fix!.protocol)} disabled={fixing}>
                  {fixing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
                  Applica {t.fix.label} e riprova
                </Button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
