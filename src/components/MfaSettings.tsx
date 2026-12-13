// src/components/MfaSettings.tsx
// SICUREZZA DEL PROPRIO ACCOUNT — iscrizione e gestione del secondo fattore (TOTP).
//
// Riservato agli account con privilegi elevati (titolare, amministratore o
// gestore della piattaforma): sono quelli che possono modificare dati, membri e
// impostazioni dell'azienda, quindi quelli per cui un secondo fattore aggiunge
// la protezione più significativa in caso di password compromessa.

import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { useAuth, type MfaFactor } from '@/hooks/useAuth';
import { Loader2, KeyRound, ShieldCheck, Smartphone, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

export default function MfaSettings() {
  const { role, isPlatformAdmin, listMfaFactors, enrollMfa, activateMfa, removeMfa } = useAuth();

  const [factors, setFactors] = useState<MfaFactor[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{ factorId: string; qrCode: string; secret: string } | null>(
    null,
  );
  const [code, setCode] = useState('');

  const canManage = isPlatformAdmin || role === 'owner' || role === 'admin';

  const refresh = useCallback(async () => {
    try {
      setFactors(await listMfaFactors());
    } catch (err) {
      console.error('[mfa] lettura fattori fallita', err);
    } finally {
      setLoading(false);
    }
  }, [listMfaFactors]);

  useEffect(() => {
    if (canManage) void refresh();
    else setLoading(false);
  }, [canManage, refresh]);

  if (!canManage) return null;

  const verified = factors.filter((f) => f.status === 'verified');

  const handleStartEnroll = async () => {
    setBusy(true);
    try {
      // Rimuove eventuali iscrizioni rimaste incomplete per non accumularle.
      const unverified = factors.filter((f) => f.status === 'unverified');
      for (const f of unverified) {
        await removeMfa(f.id).catch(() => undefined);
      }
      const result = await enrollMfa('Alimex');
      setPending(result);
      setCode('');
    } catch (err) {
      toast.error('Iscrizione non avviata', { description: (err as Error)?.message });
    } finally {
      setBusy(false);
    }
  };

  const handleActivate = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      await activateMfa(pending.factorId, code.trim());
      toast.success('Secondo fattore attivo', {
        description: 'Da ora all’accesso ti verrà chiesto il codice di verifica.',
      });
      setPending(null);
      setCode('');
      await refresh();
    } catch {
      toast.error('Codice non valido', { description: 'Controlla il codice e riprova.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (factorId: string) => {
    setBusy(true);
    try {
      await removeMfa(factorId);
      toast.success('Secondo fattore disattivato');
      await refresh();
    } catch (err) {
      toast.error('Operazione non riuscita', { description: (err as Error)?.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="mb-6 border-border/70 shadow-card">
      <CardHeader>
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <KeyRound className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <CardTitle>Sicurezza dell'account</CardTitle>
            <CardDescription>
              Aggiungi un secondo fattore (codice temporaneo) per proteggere l'accesso con privilegi.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Lettura dello stato…
          </p>
        ) : verified.length > 0 && !pending ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-semibold">
                <ShieldCheck className="h-4 w-4 text-primary" />
                Verifica a due fattori attiva
                <Badge variant="secondary">Attivo</Badge>
              </p>
              <p className="text-xs text-muted-foreground">
                {verified[0].name}. All'accesso ti viene chiesto il codice dell'app di autenticazione.
              </p>
            </div>
            <Button
              variant="outline"
              onClick={() => void handleRemove(verified[0].id)}
              disabled={busy}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              Disattiva
            </Button>
          </div>
        ) : pending ? (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Inquadra il codice con la tua app di autenticazione (Google Authenticator, Authy,
              Microsoft Authenticator…) oppure inserisci la chiave manualmente.
            </p>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
              <div className="grid h-44 w-44 shrink-0 place-items-center rounded-xl border bg-white p-2">
                <img
                  src={`data:image/svg+xml;utf-8,${encodeURIComponent(pending.qrCode)}`}
                  alt="Codice QR per l'app di autenticazione"
                  className="h-full w-full"
                />
              </div>
              <div className="min-w-0 flex-1 space-y-3">
                <div className="space-y-1.5">
                  <Label className="field-label">Chiave manuale</Label>
                  <Input readOnly value={pending.secret} className="font-mono text-xs" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="mfa-activate-code" className="field-label">
                    Codice di verifica (6 cifre)
                  </Label>
                  <Input
                    id="mfa-activate-code"
                    inputMode="numeric"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="000000"
                    className="text-center tracking-[0.4em]"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => void handleActivate()} disabled={busy || code.length !== 6}>
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                    Attiva
                  </Button>
                  <Button variant="ghost" onClick={() => setPending(null)} disabled={busy}>
                    Annulla
                  </Button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-semibold">
                <Smartphone className="h-4 w-4" />
                Verifica a due fattori non attiva
              </p>
              <p className="text-xs text-muted-foreground">
                Consigliata per gli account con privilegi di amministrazione.
              </p>
            </div>
            <Button onClick={() => void handleStartEnroll()} disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
              Attiva
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
