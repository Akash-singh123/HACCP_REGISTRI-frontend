import { lazy, Suspense } from 'react';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@/lib/queryClient';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from '@/hooks/useAuth';
import { Loader2 } from 'lucide-react';

// Code-splitting a livello di rotta: la shell iniziale resta minima e ogni
// percorso scarica solo il codice che gli serve davvero (il gestionale
// completo, le pagine del sito pubblico, l'area accesso, il pannello admin
// o il QR allergeni).
const Index = lazy(() => import('./pages/Index'));
const NotFound = lazy(() => import('./pages/NotFound'));
const OsaSignature = lazy(() => import('./components/OsaSignature'));
const AllergeniPubblico = lazy(() => import('./pages/AllergeniPubblico'));
const Login = lazy(() => import('./pages/Login'));
const Registrati = lazy(() => import('./pages/Registrati'));
const Attiva = lazy(() => import('./pages/Attiva'));
const Invito = lazy(() => import('./pages/Invito'));
const Homepage = lazy(() => import('./pages/Home'));
const Funzionalita = lazy(() => import('./pages/Funzionalita'));
const Prezzi = lazy(() => import('./pages/Prezzi'));
const AdminClienti = lazy(() => import('./pages/AdminClienti'));
const AdminOsservabilita = lazy(() => import('./pages/AdminOsservabilita'));
const LicenseBlocked = lazy(() => import('./components/LicenseBlocked'));
const PrivacyPolicy = lazy(() => import('./pages/PrivacyPolicy'));
const CookiePolicy = lazy(() => import('./pages/CookiePolicy'));
const TerminiServizio = lazy(() => import('./pages/TerminiServizio'));
const InformazioniLegali = lazy(() => import('./pages/InformazioniLegali'));
const CookieConsent = lazy(() => import('./components/CookieConsent'));
const ConsentReceipt = lazy(() => import('./components/ConsentReceipt'));
const MfaChallenge = lazy(() => import('./components/MfaChallenge'));

function FullScreenLoader() {
  return (
    <div className="min-h-screen flex items-center justify-center">
      <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
    </div>
  );
}

function Protected({ children }: { children: React.ReactNode }) {
  const { user, loading, mfaRequired } = useAuth();
  if (loading) return <FullScreenLoader />;
  if (!user) return <Navigate to="/login" replace />;
  // Sessione valida ma secondo fattore non ancora verificato: si chiede il codice
  // prima di usare l'applicazione (il backend rifiuta comunque le API senza aal2).
  if (mfaRequired) return <MfaChallenge />;
  return <>{children}</>;
}

/**
 * Blocca l'accesso alle pagine operative quando la licenza dell'azienda non è
 * valida: l'utente vede una schermata dedicata invece di errori sparsi.
 * Il gestore dell'applicazione non è soggetto a questo controllo.
 */
function LicenseGate({ children }: { children: React.ReactNode }) {
  const { company, isPlatformAdmin, license, licenseLoading } = useAuth();
  if (licenseLoading) return <FullScreenLoader />;
  if (!isPlatformAdmin && company && license && !license.active) return <LicenseBlocked />;
  return <>{children}</>;
}

/** Riservato al gestore dell'applicazione. */
function PlatformAdminOnly({ children }: { children: React.ReactNode }) {
  const { isPlatformAdmin, loading, mfaRequired } = useAuth();
  if (loading) return <FullScreenLoader />;
  if (mfaRequired) return <MfaChallenge />;
  return isPlatformAdmin ? <>{children}</> : <Navigate to="/" replace />;
}

/** Il gestore senza azienda viene indirizzato al pannello clienti. */
function DashboardHome() {
  const { company, isPlatformAdmin, loading } = useAuth();
  if (loading) return <FullScreenLoader />;
  if (!company && isPlatformAdmin) return <Navigate to="/admin" replace />;
  return <Index />;
}

/**
 * Voce pubblica del sito: chi non ha effettuato l'accesso vede la homepage
 * commerciale, mentre gli utenti autenticati entrano direttamente nel gestionale.
 */
function HomeRoute() {
  const { user, loading, mfaRequired } = useAuth();
  if (loading) return <FullScreenLoader />;
  if (!user) return <Homepage />;
  if (mfaRequired) return <MfaChallenge />;
  return (
    <LicenseGate>
      <DashboardHome />
    </LicenseGate>
  );
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <TooltipProvider>
        <Toaster />
        <BrowserRouter>
          <Suspense fallback={<FullScreenLoader />}>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/registrati" element={<Registrati />} />
              <Route path="/attiva" element={<Attiva />} />
              <Route path="/invito" element={<Invito />} />
              <Route path="/funzionalita" element={<Funzionalita />} />
              <Route path="/prezzi" element={<Prezzi />} />
              <Route path="/allergeni" element={<AllergeniPubblico />} />
              <Route path="/privacy" element={<PrivacyPolicy />} />
              <Route path="/cookie" element={<CookiePolicy />} />
              <Route path="/termini" element={<TerminiServizio />} />
              <Route path="/informazioni-legali" element={<InformazioniLegali />} />
              <Route path="/admin" element={<PlatformAdminOnly><AdminClienti /></PlatformAdminOnly>} />
              <Route path="/admin/osservabilita" element={<PlatformAdminOnly><AdminOsservabilita /></PlatformAdminOnly>} />
              <Route path="/" element={<HomeRoute />} />
              <Route path="/firma-osa" element={<Protected><LicenseGate><OsaSignature /></LicenseGate></Protected>} />
              <Route path="*" element={<NotFound />} />
            </Routes>
            {/* Banner di consenso cookie: presente su tutto il sito pubblico e
                nell'area autenticata, senza interferire con le route. */}
            <CookieConsent />
            {/* Ricevuta del consenso: registra lato server la prova della scelta
                (accountability art. 7 GDPR) quando l'utente è autenticato. */}
            <ConsentReceipt />
          </Suspense>
        </BrowserRouter>
      </TooltipProvider>
    </AuthProvider>
  </QueryClientProvider>
);

export default App;
