import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import ErrorBoundary from './components/ErrorBoundary.tsx';
import { safeStorage } from './utils/storage.ts';
import './index.css';

import { logErrorToServer } from './utils/logger';

import { initAutoUpdater } from './utils/autoUpdater';

// Restore here too when a cached HTML page lacks the external theme bootstrap.
const savedTheme = safeStorage.getItem('colorTheme');
document.documentElement.dataset.theme =
  savedTheme === 'light' || savedTheme === 'dark'
    ? savedTheme
    : (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
// Follow later phone-setting changes only while no manual choice is saved.
window.matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', (event) => {
  const manual = safeStorage.getItem('colorTheme');
  if (manual !== 'light' && manual !== 'dark') {
    document.documentElement.dataset.theme = event.matches ? 'light' : 'dark';
  }
});

// Global error handlers
window.addEventListener('error', (event) => {
  logErrorToServer(event.error || event.message, 'Global Error Handler');
});

window.addEventListener('unhandledrejection', (event) => {
  logErrorToServer(event.reason, 'Unhandled Promise Rejection');
});

// Initialize background auto-updater & stale bundle repair
initAutoUpdater();

// Register unified Service Worker (Caching + Push)
// Avoid registering inside in-app WebViews (Facebook, Instagram) where module SWs can cause blank screens
try {
  const isFbOrInApp = typeof navigator !== 'undefined' && /FBAN|FBAV|Instagram|Twitter|Snapchat|Line|MicroMessenger|wv/i.test(navigator.userAgent);
  if ('serviceWorker' in navigator && window.self === window.top && !isFbOrInApp) {
    navigator.serviceWorker.register('/push-sw.js', { scope: '/' })
      .then(reg => {
        console.log('[SW] Unified Service Worker Registered. Scope:', reg.scope);
        
        // Listen for new worker updates
        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (newWorker) {
            newWorker.addEventListener('statechange', () => {
              if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                console.log('[SW] New ServiceWorker installed, activating immediately...');
                newWorker.postMessage({ type: 'SKIP_WAITING' });
              }
            });
          }
        });
      })
      .catch(err => {
        console.warn('[SW] Service Worker registration notice:', err?.message || err);
      });
  }
} catch (swErr) {
  console.warn('[SW] Service Worker initialization error:', swErr);
}

// Legacy admin tokens from the removed on-site panel: clean them up.
safeStorage.removeItem('admin_device_token');
safeStorage.removeItem('adminToken');

const rootEl = document.getElementById('root');
if (rootEl) {
  try {
    createRoot(rootEl).render(
      <StrictMode>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </StrictMode>,
    );
  } catch (renderErr) {
    console.error('Fatal render error:', renderErr);
    logErrorToServer(renderErr, 'main.tsx createRoot');
    rootEl.innerHTML = `
      <div style="min-height:100vh;background-color:#091121;display:flex;align-items:center;justify-content:center;color:#fff;text-align:center;padding:20px;font-family:sans-serif;" dir="rtl">
        <div style="background:rgba(15,23,42,0.9);border:1px solid #334155;border-radius:24px;padding:24px;max-width:400px;width:100%;">
          <h2 style="font-size:18px;margin-bottom:12px;">حدث خطأ في تحميل التطبيق</h2>
          <p style="color:#94a3b8;font-size:14px;margin-bottom:20px;">يرجى إعادة تحميل الصفحة أو فتح الرابط في متصفح خارجي مثل Chrome أو Safari.</p>
          <button onclick="window.location.reload()" style="background:#10b981;color:#000;border:none;padding:10px 24px;border-radius:12px;font-weight:bold;cursor:pointer;">إعادة المحاولة</button>
        </div>
      </div>
    `;
  }
}

