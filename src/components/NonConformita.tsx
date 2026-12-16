import { useEffect, useMemo, useState } from 'react';
import { useNonconformitiesStore, type NonconformityInput } from '@/store/nonconformitiesStore';
import { useConfirm } from '@/components/ConfirmDialog';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import type { Nonconformity, NonconformitySeverity, NonconformitySource, NonconformityStatus } from '@/types/haccp';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';

/** Etichette leggibili dell'origine di una non conformità. */
const SOURCE_LABELS: Record<NonconformitySource, string> = {
  temperature: 'Temperatura',
  cleaning: 'Sanificazione',
  expiry: 'Scadenza',
  allergen: 'Allergeni',
  receiving: 'Ricevimento merci',
  blast: 'Abbattimento termico',
  pest: 'Infestanti',
  manual: 'Segnalazione manuale',
};

const SEVERITY_LABELS: Record<NonconformitySeverity, string> = {
  low: 'Bassa',
  medium: 'Media',
  high: 'Alta',
};

const STATUS_LABELS: Record<NonconformityStatus, string> = {
  open: 'Aperta',
  in_progress: 'In gestione',
  closed: 'Chiusa',
};

/** Tinte coerenti per gravità (usate in badge e righe). */
const SEVERITY_CLASSES: Record<NonconformitySeverity, string> = {
  low: 'border-border bg-muted text-muted-foreground',
  medium: 'border-warning/30 bg-warning/10 text-warning',
  high: 'border-destructive/30 bg-destructive/10 text-destructive',
};

/** Tinte coerenti per stato del ciclo di vita. */
const STATUS_CLASSES: Record<NonconformityStatus, string> = {
  open: 'border-destructive/30 bg-destructive/10 text-destructive',
  in_progress: 'border-info/30 bg-info/10 text-info',
  closed: 'border-success/30 bg-success/10 text-success',
};

const EMPTY_FORM: NonconformityInput = {
  source: 'manual',
  severity: 'medium',
  title: '',
  description: '',
  detectedOn: new Date().toISOString().split('T')[0],
};

/** Non conformità → campi del modulo di modifica. */
function formFrom(item: Nonconformity): NonconformityInput {
  return {
    source: item.source,
    severity: item.severity,
    title: item.title,
    description: item.description,
    detectedOn: item.detectedOn ?? undefined,
    affectedProduct: item.affectedProduct ?? '',
    riskAssessment: item.riskAssessment ?? '',
    productDecision: item.productDecision ?? '',
  };
}

/** Normalizza il testo per la ricerca (minuscole, senza accenti). */
function normalize(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/** Data leggibile (gg/mm/aaaa) da una stringa ISO, con fallback. */
function formatDate(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString('it-IT');
}

export default function NonConformita() {
  const { items, loading, load, create, update, setStatus, remove } = useNonconformitiesStore();
  const { confirm, confirmDialog } = useConfirm();
  const [form, setForm] = useState<NonconformityInput>({ ...EMPTY_FORM });
  const [editId, setEditId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | NonconformityStatus>('all');
  const [managing, setManaging] = useState<Nonconformity | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = normalize(query);
    return items.filter((it) => {
      if (statusFilter !== 'all' && it.status !== statusFilter) return false;
      if (!q) return true;
      return [it.title, it.description, SOURCE_LABELS[it.source], it.correctiveAction, it.verification, it.affectedProduct, it.riskAssessment, it.productDecision]
        .some((field) => normalize(field ?? '').includes(q));
    });
  }, [items, query, statusFilter]);

  const openCount = items.filter((it) => it.status === 'open').length;
  const inProgressCount = items.filter((it) => it.status === 'in_progress').length;

  const resetForm = () => {
    setForm({ ...EMPTY_FORM });
    setEditId(null);
  };

  const set = <K extends keyof NonconformityInput>(key: K, value: NonconformityInput[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const onSave = async () => {
    if (!form.title.trim()) {
      toast.error('Il titolo della non conformità è obbligatorio');
      return;
    }
    setSaving(true);
    try {
      if (editId) {
        await update(editId, form);
        toast.success('Non conformità aggiornata');
      } else {
        await create(form);
        toast.success('Non conformità registrata');
      }
      resetForm();
    } catch (e) {
      console.error(e);
      toast.error('Errore durante il salvataggio della non conformità');
    } finally {
      setSaving(false);
    }
  };

  const onEdit = (it: Nonconformity) => {
    setEditId(it.id);
    setForm(formFrom(it));
    setManaging(null);
  };

  const onDelete = (it: Nonconformity) => {
    confirm({
      title: 'Eliminare questa non conformità?',
      description: `${it.title} verrà rimossa dal registro. L'operazione non è reversibile.`,
      confirmLabel: 'Elimina',
      destructive: true,
      onConfirm: async () => {
        try {
          await remove(it.id);
          toast.success('Non conformità eliminata');
          if (editId === it.id) resetForm();
        } catch (e) {
          console.error(e);
          toast.error("Errore durante l'eliminazione della non conformità");
        }
      },
    });
  };

  const onManageSave = async (payload: {
    status: NonconformityStatus;
    correctiveAction: string;
    verification: string;
  }) => {
    if (!managing) return;
    if (payload.status === 'closed' && !payload.verification.trim()) {
      toast.error('Per chiudere la non conformità indica la verifica di efficacia');
      return;
    }
    setSaving(true);
    try {
      await setStatus(managing.id, payload);
      toast.success(payload.status === 'closed' ? 'Non conformità chiusa' : 'Non conformità aggiornata');
      setManaging(null);
    } catch (e) {
      console.error(e);
      toast.error('Errore durante l\'aggiornamento della non conformità');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* ------------------------------------------------------------ INSERIMENTO */}
      <Card className="surface overflow-hidden">
        <CardHeader className="border-b bg-muted/30">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-warning/10 text-warning">
              <ShieldAlert className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <CardTitle>{editId ? 'Modifica non conformità' : 'Registra una non conformità'}</CardTitle>
              <CardDescription>
                Registro delle non conformità con azione correttiva e verifica di efficacia (Reg. CE
                852/2004, art. 5). Le anomalie di temperatura e sanificazione vengono registrate
                automaticamente alla compilazione del registro giornaliero.
              </CardDescription>
            </div>
            {editId && <Badge variant="outline" className="border-info/30 bg-info/10 text-info">In modifica</Badge>}
          </div>
        </CardHeader>

        <CardContent className="space-y-5 pt-5">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div>
              <Label className="field-label">Origine *</Label>
              <Select value={form.source} onValueChange={(v) => set('source', v as NonconformitySource)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(SOURCE_LABELS) as NonconformitySource[]).map((key) => (
                    <SelectItem key={key} value={key}>
                      {SOURCE_LABELS[key]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="field-label">Gravità *</Label>
              <Select value={form.severity} onValueChange={(v) => set('severity', v as NonconformitySeverity)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(SEVERITY_LABELS) as NonconformitySeverity[]).map((key) => (
                    <SelectItem key={key} value={key}>
                      {SEVERITY_LABELS[key]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="field-label">Data rilevazione</Label>
              <Input
                type="date"
                value={form.detectedOn ?? ''}
                onChange={(e) => set('detectedOn', e.target.value)}
              />
            </div>
            <div className="md:col-span-3">
              <Label className="field-label">Titolo *</Label>
              <Input
                value={form.title}
                onChange={(e) => set('title', e.target.value)}
                placeholder="es. Temperatura cella 2 fuori range"
              />
            </div>
            <div className="md:col-span-3">
              <Label className="field-label">Descrizione</Label>
              <Textarea
                value={form.description}
                onChange={(e) => set('description', e.target.value)}
                placeholder="Descrivi il problema rilevato, quando e dove"
                rows={2}
              />
            </div>
            {/* Dettagli strutturati della gestione del prodotto (audit §3, §7):
                prodotto coinvolto, valutazione del rischio e decisione assunta. */}
            <div className="md:col-span-3">
              <Label className="field-label">Prodotto/lotto coinvolto</Label>
              <Input
                value={form.affectedProduct ?? ''}
                onChange={(e) => set('affectedProduct', e.target.value)}
                placeholder="es. Salsa curry – lotto SB-20251216"
              />
            </div>
            <div className="md:col-span-3">
              <Label className="field-label">Valutazione del rischio</Label>
              <Textarea
                value={form.riskAssessment ?? ''}
                onChange={(e) => set('riskAssessment', e.target.value)}
                placeholder="Valuta il rischio per il consumatore e per il processo"
                rows={2}
              />
            </div>
            <div className="md:col-span-3">
              <Label className="field-label">Decisione sul prodotto</Label>
              <Select
                value={form.productDecision ?? 'none'}
                onValueChange={(v) => set('productDecision', v === 'none' ? '' : v)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Non indicata" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Non indicata</SelectItem>
                  <SelectItem value="Mantenuto in osservazione">Mantenuto in osservazione</SelectItem>
                  <SelectItem value="Isolato">Isolato</SelectItem>
                  <SelectItem value="Scartato/distrutto">Scartato/distrutto</SelectItem>
                  <SelectItem value="Restituito al fornitore">Restituito al fornitore</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            L'azione correttiva e la verifica di efficacia si registrano dalla scheda della voce
            (pulsante «Gestisci»).
          </p>

          <div className="flex flex-wrap gap-2">
            <Button onClick={onSave} disabled={saving} className="shadow-sm">
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              {editId ? 'Aggiorna non conformità' : 'Registra non conformità'}
            </Button>
            {editId ? (
              <Button variant="ghost" onClick={resetForm}>
                <Plus className="mr-2 h-4 w-4 rotate-45" /> Annulla modifica
              </Button>
            ) : (
              <Button variant="outline" onClick={resetForm}>
                <Plus className="mr-2 h-4 w-4" /> Pulisci campi
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ------------------------------------------------------------ ELENCO */}
      <Card className="surface overflow-hidden">
        <CardHeader className="border-b bg-muted/30">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-warning/10 text-warning">
                <ClipboardCheck className="h-5 w-5" />
              </span>
              <div>
                <CardTitle>Registro non conformità</CardTitle>
                <CardDescription>
                  {items.length} voci · {openCount} aperte · {inProgressCount} in gestione
                </CardDescription>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as typeof statusFilter)}>
                <SelectTrigger className="w-[160px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Tutti gli stati</SelectItem>
                  {(Object.keys(STATUS_LABELS) as NonconformityStatus[]).map((key) => (
                    <SelectItem key={key} value={key}>
                      {STATUS_LABELS[key]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="relative w-full max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="pl-9"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Cerca per titolo, origine, azione..."
                />
              </div>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4 pt-5">
          {loading && items.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-10 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Caricamento non conformità...
            </div>
          ) : filtered.length === 0 ? (
            <p className="py-10 text-center text-muted-foreground">
              {items.length === 0
                ? 'Nessuna non conformità registrata.'
                : 'Nessuna non conformità corrisponde ai filtri.'}
            </p>
          ) : (
            <>
              {/* Vista tabella (desktop) */}
              <div className="hidden overflow-x-auto lg:block">
                <Table className="min-w-[900px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Non conformità</TableHead>
                      <TableHead>Origine</TableHead>
                      <TableHead>Gravità</TableHead>
                      <TableHead>Rilevata il</TableHead>
                      <TableHead>Stato</TableHead>
                      <TableHead className="text-right">Azioni</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((it) => (
                      <TableRow key={it.id} className={cn(editId === it.id && 'bg-primary/5')}>
                        <TableCell className="max-w-[320px]">
                          <div className="space-y-0.5">
                            <span className="font-medium">{it.title}</span>
                            {it.description && (
                              <p className="text-xs font-normal text-muted-foreground">{it.description}</p>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <span className="text-sm">{SOURCE_LABELS[it.source]}</span>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className={cn(SEVERITY_CLASSES[it.severity])}>
                            {SEVERITY_LABELS[it.severity]}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm">{formatDate(it.detectedOn)}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={cn(STATUS_CLASSES[it.status])}>
                            {STATUS_LABELS[it.status]}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              title="Gestisci"
                              aria-label={`Gestisci ${it.title}`}
                              onClick={() => setManaging(it)}
                            >
                              <ClipboardCheck className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              title="Modifica"
                              aria-label={`Modifica ${it.title}`}
                              onClick={() => onEdit(it)}
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              title="Elimina"
                              aria-label={`Elimina ${it.title}`}
                              className="text-destructive hover:text-destructive"
                              onClick={() => onDelete(it)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {/* Vista card (mobile/tablet) */}
              <div className="space-y-3 lg:hidden">
                {filtered.map((it) => (
                  <div
                    key={it.id}
                    className={cn('rounded-xl border bg-card p-4', editId === it.id && 'ring-1 ring-primary/40')}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold">{it.title}</p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          <Badge variant="outline" className={cn(STATUS_CLASSES[it.status])}>
                            {STATUS_LABELS[it.status]}
                          </Badge>
                          <Badge variant="outline" className={cn(SEVERITY_CLASSES[it.severity])}>
                            {SEVERITY_LABELS[it.severity]}
                          </Badge>
                          <Badge variant="outline" className="border-border bg-muted text-muted-foreground">
                            {SOURCE_LABELS[it.source]}
                          </Badge>
                        </div>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Gestisci"
                          aria-label={`Gestisci ${it.title}`}
                          onClick={() => setManaging(it)}
                        >
                          <ClipboardCheck className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Modifica"
                          aria-label={`Modifica ${it.title}`}
                          onClick={() => onEdit(it)}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Elimina"
                          aria-label={`Elimina ${it.title}`}
                          className="text-destructive hover:text-destructive"
                          onClick={() => onDelete(it)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                    <Separator className="my-3" />
                    <div className="grid gap-1.5 text-xs text-muted-foreground">
                      <span>Rilevata il {formatDate(it.detectedOn)}</span>
                      {it.description && <span>{it.description}</span>}
                      {it.affectedProduct && (
                        <span className="text-foreground">
                          <span className="font-medium">Prodotto coinvolto: </span>
                          {it.affectedProduct}
                        </span>
                      )}
                      {it.riskAssessment && (
                        <span className="text-foreground">
                          <span className="font-medium">Valutazione del rischio: </span>
                          {it.riskAssessment}
                        </span>
                      )}
                      {it.productDecision && (
                        <span className="text-foreground">
                          <span className="font-medium">Decisione sul prodotto: </span>
                          {it.productDecision}
                        </span>
                      )}
                      {it.correctiveAction && (
                        <span className="text-foreground">
                          <span className="font-medium">Azione correttiva: </span>
                          {it.correctiveAction}
                        </span>
                      )}
                      {it.verification && (
                        <span className="text-foreground">
                          <span className="font-medium">Verifica: </span>
                          {it.verification}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {managing && (
        <ManageDialog
          item={managing}
          saving={saving}
          onClose={() => setManaging(null)}
          onSave={onManageSave}
        />
      )}

      {confirmDialog}
    </div>
  );
}

/** Dialog di gestione: azione correttiva, verifica di efficacia e cambio stato. */
function ManageDialog({
  item,
  saving,
  onClose,
  onSave,
}: {
  item: Nonconformity;
  saving: boolean;
  onClose: () => void;
  onSave: (payload: { status: NonconformityStatus; correctiveAction: string; verification: string }) => void;
}) {
  const [status, setStatusValue] = useState<NonconformityStatus>(item.status);
  const [correctiveAction, setCorrectiveAction] = useState(item.correctiveAction ?? '');
  const [verification, setVerification] = useState(item.verification ?? '');

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-warning/10 text-warning">
              <AlertTriangle className="h-4 w-4" />
            </span>
            Gestione non conformità
          </DialogTitle>
          <DialogDescription>{item.title}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            <Badge variant="outline" className={cn(SEVERITY_CLASSES[item.severity])}>
              Gravità {SEVERITY_LABELS[item.severity]}
            </Badge>
            <Badge variant="outline" className="border-border bg-muted text-muted-foreground">
              {SOURCE_LABELS[item.source]}
            </Badge>
            <Badge variant="outline" className="border-border bg-muted text-muted-foreground">
              Rilevata il {formatDate(item.detectedOn)}
            </Badge>
          </div>

          <div className="space-y-1.5">
            <Label className="field-label">Stato</Label>
            <Select value={status} onValueChange={(v) => setStatusValue(v as NonconformityStatus)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(STATUS_LABELS) as NonconformityStatus[]).map((key) => (
                  <SelectItem key={key} value={key}>
                    {STATUS_LABELS[key]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label className="field-label">Azione correttiva</Label>
            <Textarea
              value={correctiveAction}
              onChange={(e) => setCorrectiveAction(e.target.value)}
              placeholder="Cosa è stato fatto per rimuovere la causa e ripristinare la conformità"
              rows={3}
            />
          </div>

          <div className="space-y-1.5">
            <Label className="field-label">Verifica di efficacia</Label>
            <Textarea
              value={verification}
              onChange={(e) => setVerification(e.target.value)}
              placeholder="Esito del controllo che conferma che l'azione ha risolto il problema (obbligatoria per chiudere)"
              rows={3}
            />
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={onClose}>
            <RotateCcw className="mr-2 h-4 w-4" /> Annulla
          </Button>
          <Button onClick={() => onSave({ status, correctiveAction, verification })} disabled={saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}
            {status === 'closed' ? 'Chiudi non conformità' : 'Salva'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
