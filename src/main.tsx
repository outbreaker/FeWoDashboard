import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import LegalPage, { legalPageForPath } from './LegalPages';
import { pushSupported, registerPushServiceWorker } from './pushNotifications';
import './styles.css';

if (pushSupported()) void registerPushServiceWorker().catch(() => undefined);

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {legalPageForPath(window.location.pathname)
      ? <LegalPage page={legalPageForPath(window.location.pathname)!} />
      : <App />}
  </React.StrictMode>,
);
