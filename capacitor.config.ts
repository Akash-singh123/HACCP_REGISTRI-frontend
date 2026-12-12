import type { CapacitorConfig } from '@capacitor/cli';

// Configurazione dell'app nativa Alimex (Capacitor).
//
// Il bundle web viene compilato da Vite in "dist" e copiato dentro il progetto
// iOS/Android: l'app nativa non carica nulla da remoto, quindi funziona anche
// con rete assente e non dipende dal dominio di pubblicazione.
const config: CapacitorConfig = {
  appId: 'it.alimex.app',
  appName: 'Alimex',
  webDir: 'dist',
  backgroundColor: '#ffffff',
  ios: {
    // Rispetta le aree sicure (notch e barra home) senza sovrapporre i contenuti.
    contentInset: 'always',
  },
  android: {
    allowMixedContent: false,
  },
};

export default config;
