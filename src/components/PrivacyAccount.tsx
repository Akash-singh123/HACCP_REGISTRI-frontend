// src/components/PrivacyAccount.tsx
// Sezione "Privacy e dati" dell'area impostazioni.
// Raccoglie in un unico punto i diritti dell'interessato (GDPR):
//   - gestione delle preferenze cookie (revoca/modifica del consenso);
//   - esportazione dei propri dati (portabilità/accesso, artt. 15 e 20);
//   - cancellazione dell'account (cancellazione, art. 17).
// Le operazioni su dati e account sono sempre verificate lato server.

import { useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { useAuth } from '@/hooks/useAuth';
import { ApiError, api } from '@/lib/api';
import { openConsentPreferences } from '@/lib/consent';
import MfaSettings from '@/components/MfaSettings';
import { toast } from 'sonner';
import { Cookie, Download, Loader2, ShieldCheck, Trash2 } from 'lucide-react';

/** Conferma testuale richiesta per la cancellazione (coerente con il backend). */
const DELETE_CONFIRMATION = 'ELIMINA';

export default function PrivacyAccount() {
  const { company, signOut } = useAuth();
  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmText, setConfirmText] = useState('');

  const handleExport = async () => {
    if (!company?.id) return;
    setExporting(true);
    try {
      const data = await api.account.exportData(company.id);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `alimex-dati-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('Esportazione completata', { description: 'Il file con i tuoi dati è stato scaricato.' });
    } catch (e) {
      const err = e as ApiError;
      toast.error('Esportazione non riuscita', { description: err?.message });
    } finally {
      setExporting(false);
    }
  };

  const handleDelete = async () => {
    if (!company?.id) return;
    setDeleting(true);
    try {
      await api.account.deleteAccount(company.id, confirmText);
      toast.success('Account cancellato', { description: 'A presto.' });
      await signOut();
    } catch (e) {
      const err = e as ApiError;
      if (err?.code === 'owner_transfer_required') {
        toast.error('Prima trasferisci la titolarità', { description: err.message });
      } else if (err?.code === 'confirm_required') {
        toast.error('Conferma errata', { description: 'Digita esattamente ELIMINA per confermare.' });
      } else {
        toast.error('Cancellazione non riuscita', { description: err?.message });
      }
      setDeleting(false);
    }
  };

  return (
    <>
      <MfaSettings />
      <Card className="mb-6 border-border/70 shadow-card">
      <CardHeader>
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <ShieldCheck className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <CardTitle>Privacy e dati</CardTitle>
            <CardDescription>
              Gestisci il consenso, scarica i tuoi dati o cancelli l'account.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Consenso cookie */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-4">
          <div className="min-w-0">
            <p className="text-sm font-semibold">Preferenze cookie</p>
            <p className="text-xs text-muted-foreground">
              Modifica o revoca le categorie di cookie non necessari in qualsiasi momento.
            </p>
          </div>
          <Button variant="outline" onClick={() => openConsentPreferences()}>
            <Cookie className="h-4 w-4" />
            Gestisci preferenze
          </Button>
        </div>

        {/* Esportazione dati */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-4">
          <div className="min-w-0">
            <p className="text-sm font-semibold">Scarica i tuoi dati</p>
            <p className="text-xs text-muted-foreground">
              Ricevi un file JSON con i tuoi dati personali e, se sei titolare o amministratore, i
              dati dell'azienda.
            </p>
          </div>
          <Button variant="outline" onClick={handleExport} disabled={exporting || !company?.id}>
            {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            Esporta dati
          </Button>
        </div>

        {/* Cancellazione account */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-destructive">Cancella account</p>
            <p className="text-xs text-muted-foreground">
              Elimina definitivamente il tuo account. Se sei l'unico membro, vengono cancellati anche
              l'azienda e tutti i suoi dati.
            </p>
          </div>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="destructive" disabled={!company?.id}>
                <Trash2 className="h-4 w-4" />
                Cancella account
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Cancellare l'account?</AlertDialogTitle>
                <AlertDialogDescription>
                  L'operazione è <strong>irreversibile</strong>. Verranno rimossi il tuo accesso e, se sei
                  l'unico membro dell'azienda, tutti i registri e i documenti collegati. I registri HACCP
                  possono essere soggetti a obblighi di conservazione: assicurati di aver esportato
                  quanto ti serve. Digita <strong>ELIMINA</strong> per confermare.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <div className="space-y-1.5">
                <Label htmlFor="delete-confirm" className="field-label">
                  Conferma
                </Label>
                <Input
                  id="delete-confirm"
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  placeholder="ELIMINA"
                  autoComplete="off"
                />
              </div>
              <AlertDialogFooter>
                <AlertDialogCancel onClick={() => setConfirmText('')}>Annulla</AlertDialogCancel>
                <AlertDialogAction
                  onClick={(e) => {
                    e.preventDefault();
                    void handleDelete();
                  }}
                  disabled={deleting || confirmText.trim().toUpperCase() !== DELETE_CONFIRMATION}
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                >
                  {deleting && <Loader2 className="h-4 w-4 animate-spin" />}
                  Elimina definitivamente
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </CardContent>
      </Card>
    </>
  );
}
