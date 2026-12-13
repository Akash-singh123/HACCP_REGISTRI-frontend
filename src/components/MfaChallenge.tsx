// src/components/MfaChallenge.tsx
// VERIFICA DEL SECONDO FATTORE (MFA/TOTP) durante l'accesso.
//
// Quando l'account ha un fattore TOTP attivo, la sessione ottenuta con la sola
// password resta a livello `aal1`: il backend rifiuta le operazioni finché non
// viene presentato anche il codice a 6 cifre. Questo componente (mostrato al
// posto dell'applicazione) chiede il codice e promuove la sessione ad `aal2`.

import { useEffect, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import AuthShell from '@/components/public/AuthShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { AlertCircle, Loader2, LogOut, ShieldCheck } from 'lucide-react';

export default function MfaChallenge() {
  const { listMfaFactors, verifyMfa, signOut } = useAuth();

  const [factorId, setFactorId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingFactors, setLoadingFactors] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const factors = await listMfaFactors();
        if (cancelled) return;
        const verified = factors.find((f) => f.status === 'verified');
        if (verified) setFactorId(verified.id);
        else setError('Nessun fattore a due fattori configurato per questo account.');
      } catch {
        if (!cancelled) setError('Impossibile leggere i fattori configurati.');
      } finally {
        if (!cancelled) setLoadingFactors(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [listMfaFactors]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!factorId) return;
    setError(null);
    setLoading(true);
    try {
      await verifyMfa(factorId, code.trim());
      // Verifica riuscita: la sessione diventa aal2 e il gate lascia entrare
      // nell'applicazione, quindi questo componente viene smontato.
    } catch {
      setError('Codice non valido o scaduto. Inserisci il codice corrente e riprova.');
      setLoading(false);
    }
  };

  return (
    <AuthShell>
      <Card className="surface overflow-hidden">
        <CardHeader className="border-b bg-muted/30">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
              <ShieldCheck className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <CardTitle className="text-base">Verifica a due fattori</CardTitle>
              <CardDescription>
                Inserisci il codice a 6 cifre mostrato dall'app di autenticazione associata al tuo
                account.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="pt-5">
          {error && (
            <Alert variant="destructive" className="mb-5">
              <AlertCircle className="h-4 w-4" />
              <AlertTitle>Verifica non riuscita</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="mfa-code" className="field-label">
                Codice di verifica
              </Label>
              <Input
                id="mfa-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                placeholder="000000"
                className="text-center text-lg tracking-[0.5em]"
              />
            </div>
            <Button
              type="submit"
              className="w-full"
              disabled={loading || loadingFactors || !factorId || code.length !== 6}
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Verifica in corso…
                </>
              ) : (
                <>
                  <ShieldCheck className="h-4 w-4" />
                  Verifica
                </>
              )}
            </Button>
          </form>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mt-3 w-full text-muted-foreground"
            onClick={() => void signOut()}
          >
            <LogOut className="h-4 w-4" />
            Esci e accedi con un altro account
          </Button>
        </CardContent>
      </Card>
    </AuthShell>
  );
}
