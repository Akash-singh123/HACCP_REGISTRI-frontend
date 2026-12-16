import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { HaccpForm } from '@/components/HaccpForm';
const AutoGenerator = lazy(() => import('@/components/AutoGenerator').then((m) => ({ default: m.AutoGenerator })));
const RecordsList = lazy(() => import('@/components/RecordsList'));
const DocumentsArchive = lazy(() => import('@/components/DocumentsArchive'));
import { CompanyInfo } from '@/types/haccp';
import { getRecords } from '@/lib/haccpUtils';
import { api } from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';
import {
  Archive,
  BookOpen,
  Bug,
  Building2,
  ChefHat,
  ClipboardList,
  Clock,
  CreditCard,
  FileStack,
  FolderOpen,
  Gauge,
  Loader2,
  LogOut,
  MapPin,
  PackagePlus,
  Printer,
  Route,
  Settings,
  ShieldAlert,
  Signature,
  Snowflake,
  Sparkles,
  TrendingUp,
  Users,
  Zap,
  type LucideIcon,
} from 'lucide-react';
const Semilavorati = lazy(() => import('@/components/Semilavorati'));
const Cruscotto = lazy(() => import('@/components/Cruscotto'));
const IncomingFoods = lazy(() => import('@/components/IncomingFoods'));
const Fornitori = lazy(() => import('@/components/Fornitori'));
const NonConformita = lazy(() => import('@/components/NonConformita'));
const Abbattimenti = lazy(() => import('@/components/Abbattimenti'));
const PianoSanificazione = lazy(() => import('@/components/PianoSanificazione'));
const OsaSignature = lazy(() => import('@/components/OsaSignature'));
const Allergeni = lazy(() => import('@/components/Allergeni'));
const Tracciabilita = lazy(() => import('@/components/Tracciabilita'));
const PacchettoIspezione = lazy(() => import('@/components/PacchettoIspezione'));
const ManualeAutocontrollo = lazy(() => import('@/components/ManualeAutocontrollo'));
const Billing = lazy(() => import('@/components/Billing'));
const PrinterManager = lazy(() => import('@/components/printing/PrinterManager'));
const PestControl = lazy(() => import('@/components/pest/PestControl'));
const Squadra = lazy(() => import('@/components/Squadra'));
const Sedi = lazy(() => import('@/components/Sedi'));
import { PushSettingsRow, PwaInstallBanner } from '@/components/Pwa';
import { OfflineSyncBanner } from '@/components/OfflineSyncBanner';
import { NotificationCenter } from '@/components/NotificationCenter';
import { ExpiryRulesSettings } from '@/components/ExpiryRulesSettings';
import PrivacyAccount from '@/components/PrivacyAccount';
import { CategoryGrid } from '@/components/CategoryGrid';
import { LocationSelect } from '@/components/LocationSelect';
import { DashboardSidebar, type SidebarGroup } from '@/components/DashboardSidebar';
import { useLocationsStore } from '@/store/locationsStore';
import { AREA } from '@/lib/areaIdentity';
import { startAutoRegisterScheduler } from '@/lib/autoRegisters';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

type TabKey = 'cruscotto' | 'daily' | 'auto' | 'archive' | 'ingresso' | 'fornitori' | 'nonconformita' | 'sanificazione' | 'cloud' | 'semilavorati' | 'abbattimenti' | 'firma-osa' | 'allergeni' | 'tracciabilita' | 'ispezione' | 'manuale' | 'infestanti' | 'sedi' | 'stampanti' | 'squadra' | 'abbonamento';

type TabGroup = 'operativo' | 'gestione' | 'archivio' | 'sistema';

interface NavItem {
  key: TabKey;
  label: string;
  short: string;
  description: string;
  icon: LucideIcon;
  /** Gruppo funzionale: separa operatività, aree gestionali, archivio e sistema. */
  group: TabGroup;
  /** Identità colore della categoria (due stop HSL per gradiente e tinta). */
  accent: { from: string; to: string };
}

/** Etichette e ordine dei gruppi nella navigazione laterale. */
const NAV_GROUP_ORDER: { id: TabGroup; label: string }[] = [
  { id: 'operativo', label: 'Operatività' },
  { id: 'gestione', label: 'Aree gestionali' },
  { id: 'archivio', label: 'Registri e archivio' },
  { id: 'sistema', label: 'Sistema' },
];

const NAV_ITEMS: NavItem[] = [
  { key: 'cruscotto', label: 'Cruscotto di Conformità', short: 'Cruscotto', description: "Indice di conformità, trend e non conformità.", icon: Gauge, group: 'operativo', accent: AREA.haccp },
  { key: 'daily', label: 'Compilazione Giornaliera', short: 'Compila', description: 'Annota temperatura e sanificazione di oggi.', icon: ClipboardList, group: 'operativo', accent: AREA.temperature },
  { key: 'firma-osa', label: 'Firma OSA', short: 'Firma OSA', description: "Apponi la firma dell'operatore OSA.", icon: Signature, group: 'operativo', accent: AREA.sanificazione },
  { key: 'ingresso', label: 'Alimenti in Ingresso', short: 'Ingresso', description: 'Registra gli alimenti con lotto, fornitore e scadenza.', icon: PackagePlus, group: 'gestione', accent: AREA.traceability },
  { key: 'fornitori', label: 'Anagrafica Fornitori', short: 'Fornitori', description: 'Fornitori con contatti e referenti per la tracciabilità di filiera.', icon: Building2, group: 'gestione', accent: AREA.traceability },
  { key: 'nonconformita', label: 'Registro Non Conformità', short: 'Non conformità', description: 'Non conformità con azione correttiva e verifica di efficacia.', icon: ShieldAlert, group: 'gestione', accent: AREA.pest },
  { key: 'semilavorati', label: 'Prodotti Semilavorati', short: 'Semilavorati', description: 'Prodotti, categorie e lotti di produzione.', icon: ChefHat, group: 'gestione', accent: AREA.semilavorati },
  { key: 'abbattimenti', label: 'Abbattimenti Termici', short: 'Abbattimenti', description: 'Registro del raffreddamento rapido con esito di conformità.', icon: Snowflake, group: 'gestione', accent: AREA.temperature },
  { key: 'sanificazione', label: 'Piano di Sanificazione', short: 'Sanificazione', description: 'Attività di pulizia e sanificazione con frequenze e checklist.', icon: Sparkles, group: 'gestione', accent: AREA.sanificazione },
  { key: 'allergeni', label: 'Tabella Allergeni', short: 'Allergeni', description: 'Tabella allergeni per prodotto, pronta da stampare.', icon: ShieldAlert, group: 'gestione', accent: AREA.allergeni },
  { key: 'tracciabilita', label: 'Tracciabilità a Ritroso', short: 'Tracciabilità', description: 'Rintraccia un lotto o ingrediente in tutte le sedi e ricostruisci i movimenti.', icon: Route, group: 'gestione', accent: AREA.traceability },
  { key: 'ispezione', label: 'Pacchetto Ispezione ASL', short: 'Ispezione', description: 'Fascicolo PDF con registri, tracciabilità, allergeni e infestanti per il controllo ASL.', icon: FileStack, group: 'gestione', accent: AREA.documenti },
  { key: 'manuale', label: 'Manuale di Autocontrollo', short: 'Manuale', description: 'Genera il piano di autocontrollo personalizzabile con i dati reali dell\'azienda.', icon: BookOpen, group: 'gestione', accent: AREA.documenti },
  { key: 'infestanti', label: 'Controllo Infestanti', short: 'Infestanti', description: 'Monitoraggio, postazioni e interventi di disinfestazione.', icon: Bug, group: 'gestione', accent: AREA.pest },
  { key: 'archive', label: 'Archivio e Consultazione', short: 'Archivio', description: 'Consulta e scarica i registri per mese e semestre.', icon: Archive, group: 'archivio', accent: AREA.haccp },
  { key: 'cloud', label: 'Archivio Documenti', short: 'Documenti', description: 'Tutti i documenti PDF archiviati nel cloud.', icon: FolderOpen, group: 'archivio', accent: AREA.documenti },
  { key: 'stampanti', label: 'Stampanti ed Etichette', short: 'Stampanti', description: 'Collega le stampanti e configura i formati.', icon: Printer, group: 'sistema', accent: AREA.sistema },
  { key: 'sedi', label: 'Sedi Aziendali', short: 'Sedi', description: 'Gestisci le sedi: registri e abbattimenti separati per sede.', icon: MapPin, group: 'sistema', accent: AREA.sistema },
  { key: 'squadra', label: 'Utenti e Inviti', short: 'Utenti', description: 'Collaboratori, ruoli e inviti via email.', icon: Users, group: 'sistema', accent: AREA.sistema },
  { key: 'abbonamento', label: 'Abbonamento', short: 'Piano', description: 'Stato del piano e gestione del pagamento.', icon: CreditCard, group: 'sistema', accent: AREA.sistema },
];

const AUTO_ITEM: NavItem = {
  key: 'auto',
  label: 'Generazione Automatica',
  short: 'Auto',
  description: 'Genera automaticamente i registri del periodo.',
  icon: Zap,
  group: 'operativo',
  accent: AREA.sanificazione,
};

export default function HaccpDashboard() {
  const { company: authCompany, signOut, refreshCompany, isPlatformAdmin } = useAuth();
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [showSettings, setShowSettings] = useState(false);
  const [activeTab, setActiveTab] = useState<TabKey>('cruscotto');
  const [pestToken, setPestToken] = useState<string | null>(null);
  // Deep-link puntuale: elemento da evidenziare nella sezione di destinazione
  // (es. un lotto specifico aperto dal centro notifiche). `nonce` forza il
  // ri-scroll anche quando si tocca due volte lo stesso avviso.
  const [focusTarget, setFocusTarget] = useState<{ id: string; nonce: number } | null>(null);
  const [stats, setStats] = useState<{ total: number; thisMonth: number; thisYear: number; lastRecord: string | null }>({
    total: 0,
    thisMonth: 0,
    thisYear: 0,
    lastRecord: null,
  });
  const [profileForm, setProfileForm] = useState({ name: '', piva: '', address: '' });
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [statsLoading, setStatsLoading] = useState(true);
  // Barra di navigazione mobile: contenitore scorrevole e voce attiva da portare in vista.
  const mobileNavRef = useRef<HTMLDivElement>(null);
  const activeNavRef = useRef<HTMLButtonElement>(null);
  const loadLocations = useLocationsStore((s) => s.load);
  const activeLocationId = useLocationsStore((s) => s.activeId);

  // Info azienda per i componenti (nome, P.IVA, indirizzo) derivate dal tenant attivo.
  const companyInfo: CompanyInfo = useMemo(() => {
    const info = (authCompany?.info ?? {}) as Record<string, unknown>;
    return {
      name: authCompany?.name ?? '',
      piva: info.piva ? String(info.piva) : '',
      address: info.address ? String(info.address) : '',
    };
  }, [authCompany]);

  // La generazione automatica è riservata al gestore dell'applicazione: la voce
  // di navigazione compare soltanto per gli amministratori di piattaforma.
  const navItems = useMemo(
    () => (isPlatformAdmin ? [...NAV_ITEMS.slice(0, 1), AUTO_ITEM, ...NAV_ITEMS.slice(1)] : NAV_ITEMS),
    [isPlatformAdmin],
  );

  const activeItem = useMemo(() => navItems.find((n) => n.key === activeTab) ?? NAV_ITEMS[0], [navItems, activeTab]);

  // Voci raggruppate per area funzionale: alimenta la navigazione laterale.
  const navGroups = useMemo<SidebarGroup[]>(
    () =>
      NAV_GROUP_ORDER.map((group) => ({
        label: group.label,
        items: navItems.filter((item) => item.group === group.id),
      })).filter((group) => group.items.length > 0),
    [navItems],
  );

  // Mantiene la voce attiva centrata nella barra di navigazione mobile scorrevole.
  useEffect(() => {
    const nav = mobileNavRef.current;
    const btn = activeNavRef.current;
    if (!nav || !btn) return;
    const target = btn.offsetLeft - nav.clientWidth / 2 + btn.clientWidth / 2;
    nav.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
  }, [activeTab]);

  // Sincronizza il form impostazioni con l'azienda attiva.
  useEffect(() => {
    if (!authCompany) return;
    const info = (authCompany.info ?? {}) as Record<string, unknown>;
    setProfileForm({
      name: authCompany.name,
      piva: info.piva ? String(info.piva) : '',
      address: info.address ? String(info.address) : '',
    });
    setLogoUrl(authCompany.logoUrl ?? null);
  }, [authCompany]);

  // Statistiche registri (ricaricate a ogni aggiornamento).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setStatsLoading(true);
      try {
        const records = await getRecords();
        if (cancelled) return;
        const now = new Date();
        const thisMonth = records.filter((r) => {
          const d = new Date(r.date);
          return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
        }).length;
        const thisYear = records.filter((r) => new Date(r.date).getFullYear() === now.getFullYear()).length;
        const lastRecord = records.length
          ? records.slice().sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0].date
          : null;
        setStats({ total: records.length, thisMonth, thisYear, lastRecord });
      } catch (e) {
        console.error('Errore caricamento statistiche:', e);
      } finally {
        if (!cancelled) setStatsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshTrigger, activeLocationId]);

  // Sedi dell'azienda: caricate all'avvio per stabilire la sede attiva di
  // contesto, condivisa da registri HACCP, abbattimenti e archivio.
  useEffect(() => {
    if (!authCompany) return;
    void loadLocations();
  }, [loadLocations, authCompany?.id]);

  // Avvio scheduler automatico registri HACCP (Temperature e Sanificazione)
  useEffect(() => {
    if (!companyInfo.name) return;
    const { cancel } = startAutoRegisterScheduler(companyInfo);
    return () => {
      try {
        cancel();
      } catch {
        /* cleanup fallito, ignora */
      }
    };
  }, [companyInfo]);

  // Deep-link QR di una postazione (?pest=<token>): apre il modulo infestanti
  // direttamente sulla scheda della postazione scansionata.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('pest');
    if (!token) return;
    setPestToken(token);
    setActiveTab('infestanti');
    params.delete('pest');
    const query = params.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  }, []);

  // Ritorno da Stripe Checkout / portale: aggiorna lo stato della licenza.
  // Il webhook può arrivare con qualche secondo di ritardo, quindi ritentiamo.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const flag = params.get('billing');
    if (!flag) return;

    // Rimuove il parametro dall'URL per non rieseguire al reload.
    params.delete('billing');
    const query = params.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}`);

    let timer: number | undefined;

    if (flag === 'cancel') {
      toast.info('Pagamento annullato', { description: 'Non è stato addebitato nulla.' });
    } else if (flag === 'success') {
      setActiveTab('abbonamento');
      toast.success('Pagamento completato', { description: 'Stiamo attivando il tuo abbonamento…' });
      let attempts = 0;
      timer = window.setInterval(() => {
        attempts += 1;
        void refreshCompany();
        if (attempts >= 6 && timer) window.clearInterval(timer);
      }, 2500);
      void refreshCompany();
    } else if (flag === 'portal') {
      setActiveTab('abbonamento');
      void refreshCompany();
    }

    return () => {
      if (timer) window.clearInterval(timer);
    };
  }, [refreshCompany]);

  const saveCompanyInfo = async () => {
    if (!authCompany) return;
    setSavingProfile(true);
    try {
      const info = { ...(authCompany.info ?? {}), piva: profileForm.piva, address: profileForm.address };
      await api.company.updateProfile(authCompany.id, { name: profileForm.name, info });
      await refreshCompany();
      setShowSettings(false);
      toast.success('Impostazioni salvate');
    } catch (e) {
      console.error(e);
      toast.error('Errore nel salvataggio delle impostazioni');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleLogoUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || !authCompany) return;
    setUploadingLogo(true);
    try {
      const url = await api.company.uploadLogo(authCompany.id, file);
      setLogoUrl(url);
      await refreshCompany();
      toast.success('Logo aggiornato');
    } catch (e) {
      console.error(e);
      toast.error('Errore nel caricamento del logo');
    } finally {
      setUploadingLogo(false);
      event.target.value = '';
    }
  };

  const handleRecordUpdate = () => {
    setRefreshTrigger((prev) => prev + 1);
  };

  // Naviga a una sezione. Se viene fornito `focusId`, la sezione di
  // destinazione evidenzia e porta in vista quel singolo elemento (deep-link
  // puntuale dal centro notifiche).
  const goTo = (key: TabKey, focusId?: string | null) => {
    setActiveTab(key);
    setFocusTarget(focusId ? { id: focusId, nonce: Date.now() } : null);
  };

  const statCards: { label: string; value: React.ReactNode; icon: LucideIcon; tone: string; tile: string }[] = [
    {
      label: 'Registri totali',
      value: statsLoading ? '—' : stats.total,
      icon: ClipboardList,
      tone: 'text-primary',
      tile: 'bg-primary/10 text-primary',
    },
    {
      label: 'Questo mese',
      value: statsLoading ? '—' : stats.thisMonth,
      icon: TrendingUp,
      tone: 'text-success',
      tile: 'bg-success/10 text-success',
    },
    {
      label: "Quest'anno",
      value: statsLoading ? '—' : stats.thisYear,
      icon: Archive,
      tone: 'text-info',
      tile: 'bg-info/10 text-info',
    },
    {
      label: 'Ultimo registro',
      value: stats.lastRecord ? new Date(stats.lastRecord).toLocaleDateString('it-IT') : 'Nessuno',
      icon: Clock,
      tone: 'text-warning',
      tile: 'bg-warning/10 text-warning',
    },
  ];

  const renderContent = () => {
    switch (activeTab) {
      case 'cruscotto':
        return (
          <Cruscotto
            companyId={authCompany?.id ?? null}
            company={companyInfo}
            logoUrl={logoUrl}
            refreshTrigger={refreshTrigger}
            onNavigate={(tab) => goTo(tab as TabKey)}
          />
        );
      case 'daily':
        return <HaccpForm company={companyInfo} onRecordSaved={handleRecordUpdate} />;
      case 'auto':
        // Funzionalità riservata al gestore: anche se la voce non è visibile,
        // la sezione non viene mai resa per gli altri utenti.
        return isPlatformAdmin ? (
          <AutoGenerator company={companyInfo} onGenerationComplete={handleRecordUpdate} />
        ) : null;
      case 'archive':
        return <RecordsList company={companyInfo} refreshTrigger={refreshTrigger} />;
      case 'ingresso':
        return <IncomingFoods focusId={focusTarget?.id ?? null} focusNonce={focusTarget?.nonce ?? 0} />;
      case 'fornitori':
        return <Fornitori />;
      case 'nonconformita':
        return <NonConformita />;
      case 'cloud':
        return <DocumentsArchive />;
      case 'semilavorati':
        return <Semilavorati focusId={focusTarget?.id ?? null} focusNonce={focusTarget?.nonce ?? 0} />;
      case 'abbattimenti':
        return <Abbattimenti />;
      case 'sanificazione':
        return <PianoSanificazione />;
      case 'firma-osa':
        return <OsaSignature />;
      case 'allergeni':
        return <Allergeni />;
      case 'tracciabilita':
        return <Tracciabilita />;
      case 'ispezione':
        return (
          <PacchettoIspezione
            companyId={authCompany?.id ?? null}
            company={companyInfo}
            logoUrl={logoUrl}
          />
        );
      case 'manuale':
        return (
          <ManualeAutocontrollo
            companyId={authCompany?.id ?? null}
            company={companyInfo}
            logoUrl={logoUrl}
            settings={authCompany?.settings ?? null}
            onSaved={refreshCompany}
          />
        );
      case 'infestanti':
        return <PestControl initialToken={pestToken} onTokenConsumed={() => setPestToken(null)} />;
      case 'stampanti':
        return <PrinterManager />;
      case 'sedi':
        return <Sedi />;
      case 'squadra':
        return <Squadra />;
      case 'abbonamento':
        return <Billing />;
      default:
        return null;
    }
  };

  return (
    <div className="app-shell">
      {/* ── Header ───────────────────────────────────────────── */}
      <header className="sticky top-0 z-40 border-b border-border/60 bg-background/85 shadow-[0_1px_2px_rgba(15,23,42,0.04)] backdrop-blur-xl">
        <div
          aria-hidden
          className="h-0.5 w-full transition-[background-image] duration-500"
          style={{ backgroundImage: `linear-gradient(90deg, hsl(${activeItem.accent.from}), hsl(${activeItem.accent.to}), hsl(${activeItem.accent.from} / 0.25))` }}
        />
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <img src="/brand/alimex_logo.svg" alt="Alimex" className="h-12 w-auto shrink-0" />
            <p className="hidden select-none text-xs text-muted-foreground sm:block">
              Gestionale per HACCP, tracciabilità e sicurezza alimentare
            </p>
          </div>

          <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
            <div className="hidden items-center gap-2.5 rounded-full border border-border/70 bg-card py-1.5 pl-1.5 pr-3.5 shadow-card md:flex">
              {logoUrl ? (
                <img src={logoUrl} alt="Logo azienda" className="h-7 w-7 rounded-full object-contain" />
              ) : (
                <span className="grid h-7 w-7 place-items-center rounded-full bg-accent text-accent-foreground">
                  <Building2 className="h-3.5 w-3.5" />
                </span>
              )}
              <div className="leading-tight">
                <div className="max-w-[180px] truncate text-xs font-semibold">{companyInfo.name || '—'}</div>
                <div className="text-[11px] text-muted-foreground">P.IVA {companyInfo.piva || '—'}</div>
              </div>
            </div>
            <NotificationCenter
              companyId={authCompany?.id ?? null}
              onNavigate={(tab, entityId) => goTo(tab as TabKey, entityId)}
            />
            <Button
              variant={showSettings ? 'secondary' : 'ghost'}
              size="icon"
              onClick={() => setShowSettings((v) => !v)}
              title="Impostazioni azienda"
              aria-label="Impostazioni azienda"
            >
              <Settings />
            </Button>
            <Button variant="ghost" size="icon" onClick={() => signOut()} title="Esci" aria-label="Esci">
              <LogOut />
            </Button>
          </div>
        </div>

      </header>

      <div className="mx-auto flex w-full max-w-7xl gap-6 px-4 pt-6 sm:px-6 lg:px-8">
        {/* Navigazione laterale (desktop): ogni categoria è una scheda autonoma. */}
        <aside className="hidden w-72 shrink-0 lg:block">
          {/* Altezza limitata alla viewport e scroll interno: così anche su tablet
              in orizzontale tutte le voci (fino a "Sistema") restano raggiungibili. */}
          <div className="sticky top-24 max-h-[calc(100dvh-7rem)] overflow-y-auto overscroll-contain pr-1">
            <DashboardSidebar
              groups={navGroups}
              activeKey={activeTab}
              onSelect={(key) => goTo(key as TabKey)}
            />
          </div>
        </aside>

        <main className="min-w-0 flex-1 pb-36 lg:pb-10">
        {/* Intestazione sezione */}
        <div
          className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-4 shadow-card sm:p-5"
          style={{
            borderColor: `hsl(${activeItem.accent.from} / 0.22)`,
            backgroundImage: `linear-gradient(120deg, hsl(${activeItem.accent.from} / 0.12), hsl(${activeItem.accent.to} / 0.06) 55%, transparent)`,
          }}
        >
          <div className="flex items-center gap-3.5">
            <span
              className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-white shadow-elevated"
              style={{ backgroundImage: `linear-gradient(140deg, hsl(${activeItem.accent.from}), hsl(${activeItem.accent.to}))` }}
            >
              <activeItem.icon className="h-6 w-6" />
            </span>
            <div>
              <h2 className="text-xl font-bold tracking-tight sm:text-2xl">{activeItem.label}</h2>
              <p className="mt-0.5 text-sm text-muted-foreground">{activeItem.description}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <LocationSelect />
            {isPlatformAdmin && (
              <Badge variant="secondary" className="gap-1.5">
                <Zap className="h-3 w-3" />
                Modalità gestore
              </Badge>
            )}
          </div>
        </div>

        {/* Impostazioni azienda */}
        {showSettings && (
          <Card className="mb-6 animate-slide-up border-border/70 shadow-card">
            <CardHeader className="flex-row items-center justify-between space-y-0">
              <CardTitle className="flex items-center gap-2 text-lg">
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary/10 text-primary">
                  <Building2 className="h-4 w-4" />
                </span>
                Informazioni Azienda
              </CardTitle>
              <Button variant="ghost" size="sm" onClick={() => setShowSettings(false)}>
                Chiudi
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="companyName" className="field-label">
                    Nome azienda
                  </Label>
                  <Input
                    id="companyName"
                    value={profileForm.name}
                    onChange={(e) => setProfileForm((prev) => ({ ...prev, name: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="companyPiva" className="field-label">
                    P.IVA
                  </Label>
                  <Input
                    id="companyPiva"
                    value={profileForm.piva}
                    onChange={(e) => setProfileForm((prev) => ({ ...prev, piva: e.target.value }))}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="companyAddress" className="field-label">
                  Indirizzo (opzionale)
                </Label>
                <Input
                  id="companyAddress"
                  value={profileForm.address}
                  onChange={(e) => setProfileForm((prev) => ({ ...prev, address: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="companyLogo" className="field-label">
                  Logo aziendale (PNG/JPG)
                </Label>
                <div className="flex items-center gap-3">
                  {logoUrl && <img src={logoUrl} alt="Anteprima logo" className="h-10 w-10 rounded-lg border border-border/70 object-contain" />}
                  <Input
                    id="companyLogo"
                    type="file"
                    accept="image/png,image/jpeg"
                    onChange={handleLogoUpload}
                    disabled={uploadingLogo}
                    className="flex-1"
                  />
                  {uploadingLogo && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />}
                </div>
              </div>
              <Button onClick={saveCompanyInfo} disabled={savingProfile}>
                {savingProfile && <Loader2 className="h-4 w-4 animate-spin" />}
                Salva impostazioni
              </Button>

              <div className="flex flex-wrap items-center gap-3 border-t border-border/60 pt-4">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">Stampanti ed etichette</p>
                  <p className="text-xs text-muted-foreground">
                    Collega le stampanti del ristorante e configura i formati delle etichette.
                  </p>
                </div>
                <Button variant="outline" onClick={() => { setShowSettings(false); setActiveTab('stampanti'); }}>
                  <Printer className="h-4 w-4" />
                  Gestisci stampanti
                </Button>
              </div>

              <PushSettingsRow companyId={authCompany?.id ?? null} />
            </CardContent>
          </Card>
        )}

        {/* Regole di scadenza configurabili per l'azienda (preavviso + archiviazione) */}
        {showSettings && (
          <ExpiryRulesSettings
            companyId={authCompany?.id ?? null}
            settings={authCompany?.settings}
            onSaved={refreshCompany}
          />
        )}

        {/* Privacy e dati: consenso cookie, esportazione e cancellazione account */}
        {showSettings && <PrivacyAccount />}

        {/* Stato dei registri salvati offline (compare solo se c'è qualcosa da sincronizzare) */}
        <OfflineSyncBanner />

        {/* Installazione PWA / attivazione notifiche (compare solo se utile) */}
        <PwaInstallBanner companyId={authCompany?.id ?? null} />

        {/* Statistiche generali: il cruscotto espone le proprie metriche, quindi qui non servono */}
        {activeTab !== 'cruscotto' && (
          <div className={cn('mb-8 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4', activeTab !== 'daily' && 'hidden lg:grid')}>
            {statCards.map((s) => (
              <Card
                key={s.label}
                className="rounded-2xl border-border/70 shadow-card transition-all duration-300 hover:-translate-y-1 hover:shadow-elevated"
              >
                <CardContent className="flex items-center justify-between gap-3 p-4 sm:p-5">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-muted-foreground sm:text-sm">{s.label}</p>
                    {statsLoading ? (
                      <Skeleton className="mt-2 h-8 w-16" />
                    ) : (
                      <p className={`mt-1 truncate text-2xl font-bold tracking-tight sm:text-3xl ${s.tone}`}>{s.value}</p>
                    )}
                  </div>
                  <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${s.tile} sm:h-12 sm:w-12`}>
                    <s.icon className="h-5 w-5" />
                  </span>
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        {/* Contenuto sezione */}
        <div key={activeTab} className="animate-fade-in">
          <Suspense fallback={<div className="flex h-64 items-center justify-center"><Loader2 className="h-7 w-7 animate-spin text-muted-foreground" /></div>}>
            {renderContent()}
          </Suspense>
        </div>

        {/* Accesso rapido alle sezioni: ogni categoria è una scheda distinta e cliccabile. */}
        {activeTab === 'cruscotto' && (
          <section className="mt-10">
            <div className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="text-lg font-bold tracking-tight">Tutte le sezioni</h3>
              <p className="text-sm text-muted-foreground">
                Apri una qualsiasi area del gestionale con un clic.
              </p>
            </div>
            <CategoryGrid
              items={navItems.filter((item) => item.key !== 'cruscotto')}
              activeKey={activeTab}
              onSelect={(key) => goTo(key as TabKey)}
            />
          </section>
        )}
      </main>
      </div>

      {/* ── Navigazione mobile ───────────────────────────────── */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-border/60 bg-background/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_30px_-12px_rgba(15,23,42,0.18)] backdrop-blur-xl lg:hidden">
        <div className="relative">
          {/* Sfumature ai lati: indicano che ci sono altre voci oltre lo schermo */}
          <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 z-10 w-6 bg-gradient-to-r from-background to-transparent" />
          <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 z-10 w-6 bg-gradient-to-l from-background to-transparent" />
          <div
            ref={mobileNavRef}
            className="flex snap-x items-stretch gap-1.5 overflow-x-auto overscroll-x-contain scroll-px-3 px-3 py-2 [scrollbar-width:none] [touch-action:pan-x] [&::-webkit-scrollbar]:hidden"
          >
            {navItems.map((item) => {
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  ref={active ? activeNavRef : undefined}
                  type="button"
                  onClick={() => goTo(item.key)}
                  aria-label={item.label}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'group flex min-h-[72px] min-w-[84px] shrink-0 snap-center flex-col items-center justify-center gap-1 rounded-2xl px-2 py-1.5 text-[12px] font-semibold leading-none transition-all duration-200',
                    !active && 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                  )}
                  style={active ? { backgroundColor: `hsl(${item.accent.from} / 0.12)`, color: `hsl(${item.accent.from})` } : undefined}
                >
                  <span
                    className={cn(
                      'grid h-9 w-9 place-items-center rounded-2xl transition-all duration-200',
                      active ? 'text-white shadow-glow' : 'group-hover:scale-105',
                    )}
                    style={
                      active
                        ? { backgroundImage: `linear-gradient(140deg, hsl(${item.accent.from}), hsl(${item.accent.to}))` }
                        : { backgroundColor: `hsl(${item.accent.from} / 0.13)`, color: `hsl(${item.accent.from})` }
                    }
                  >
                    <item.icon className="h-5 w-5" />
                  </span>
                  <span className="max-w-[72px] truncate">{item.short}</span>
                </button>
              );
            })}
          </div>
        </div>
      </nav>
    </div>
  );
}
