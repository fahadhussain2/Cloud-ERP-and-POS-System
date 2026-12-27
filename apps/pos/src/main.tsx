import { initBrowserSentry } from '@erp/observability/browser';
import '@erp/ui/fonts';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { registerSW } from 'virtual:pwa-register';

import { App } from './App';
import { browserCounter } from './counter-browser';
import { i18n } from './i18n';
import { isUnattended } from './pwa/unattended';
import { keepUpdated } from './pwa/update';
import './styles.css';
import { CLIENT_VERSION } from './version';

// Errors to Sentry (erp-web, D-086); the DSN and release are baked in at build time.
initBrowserSentry({
  app: 'pos',
  dsn: import.meta.env.VITE_SENTRY_DSN,
  release: import.meta.env.VITE_ERP_VERSION ?? 'dev',
});

const counter = browserCounter();

// The app shell offline (POS spec §8). The counter looks for a new version by itself and loads it only when nobody is
// unlocked (D-173).
registerSW({
  onRegisteredSW: (_url, registration) => {
    if (!registration) return;
    keepUpdated({
      registration,
      unattended: isUnattended,
      reload: () => {
        // In the counter's own log (architecture §11.3); a stopped counter has none to write to.
        void counter
          .log('app.new_version', { from: CLIENT_VERSION })
          .catch(() => undefined)
          .then(() => window.location.reload());
      },
    });
  },
  // The page loads again above, in its own time: not whenever another window's new version takes over.
  onNeedReload: () => undefined,
});

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

document.title = i18n.t('app.title');

createRoot(root).render(
  <StrictMode>
    <I18nextProvider i18n={i18n}>
      <App counter={counter} />
    </I18nextProvider>
  </StrictMode>,
);
