import React, { useState, useEffect } from 'react';
import { X, Share, PlusSquare, BellRing } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { safeStorage } from '../utils/storage';
import { useI18n } from '../i18n';

export default function InstallPrompt() {
  const { t } = useI18n();
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [showPrompt, setShowPrompt] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [showIOSInstructions, setShowIOSInstructions] = useState(false);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('installPromptVisibility', { detail: showPrompt }));
  }, [showPrompt]);

  useEffect(() => {
    let promptTimer: number | undefined;

    // Install counting is independent of the prompt: previously a
    // dismissed prompt (or standalone mode) returned before this listener
    // was registered, so installs from the browser menu were never
    // counted, while nothing stopped the same browser counting twice.
    // One recorded install event per browser profile, DNT/GPC respected.
    const handleAppInstalled = async () => {
      setShowPrompt(false);
      setDeferredPrompt(null);
      if (navigator.doNotTrack === '1' || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl) return;
      if (safeStorage.getItem('installCounted')) return;
      safeStorage.setItem('installCounted', String(Date.now()));
      try {
        await fetch('/api/track/install', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ platform: 'appinstalled_event' })
        });
      } catch {}
    };
    window.addEventListener('appinstalled', handleAppInstalled);

    const dismissed = safeStorage.getItem('installPromptDismissed');
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as any).standalone === true;
    // Detect iOS (incl. iPadOS reporting as MacIntel)
    const isIosDevice = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    // iOS guidance shows once ever: closing it (or the older duplicate
    // prompt) means never nagging again. Android keeps a 7-day snooze.
    const iosSeen = isIosDevice && (dismissed || safeStorage.getItem('iosPromptDismissed'));
    if (isStandalone || iosSeen || (!isIosDevice && dismissed && Date.now() - parseInt(dismissed, 10) < 7 * 24 * 60 * 60 * 1000)) {
      return () => window.removeEventListener('appinstalled', handleAppInstalled);
    }
    if (isIosDevice) {
      setIsIOS(true);
      promptTimer = window.setTimeout(() => setShowPrompt(true), 3000);
    }

    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
      promptTimer = window.setTimeout(() => setShowPrompt(true), 3000);
    };
    window.addEventListener('beforeinstallprompt', handler);

    return () => {
      if (promptTimer) window.clearTimeout(promptTimer);
      window.removeEventListener('beforeinstallprompt', handler);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const handleInstallClick = async () => {
    if (isIOS) {
      setShowIOSInstructions(true);
      return;
    }

    if (!deferredPrompt) return;
    
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    
    if (outcome === 'accepted') {
      try {
// Tracked by appinstalled event instead to prevent double counting
      } catch (e) {
        console.error('Failed to track install', e);
      }
    }
    
    setDeferredPrompt(null);
    setShowPrompt(false);
  };

  const handleDismiss = () => {
    setShowPrompt(false);
    setShowIOSInstructions(false);
    safeStorage.setItem('installPromptDismissed', Date.now().toString());
    safeStorage.setItem('iosPromptDismissed', 'true');
  };

  if (!showPrompt) return null;

  return (
    <AnimatePresence>
      {showPrompt && (
        <motion.div 
          initial={{ opacity: 0, y: 50, x: '-50%' }}
          animate={{ opacity: 1, y: 0, x: '-50%' }}
          exit={{ opacity: 0, y: 20, x: '-50%' }}
          className="fixed bottom-6 left-1/2 w-[calc(100%-2rem)] max-w-md z-[100]"
        >
          <div className="bg-[#1a1a1a]/90 backdrop-blur-xl border border-white/10 p-4 rounded-2xl shadow-2xl flex flex-col gap-4">
            
            {showIOSInstructions ? (
              <motion.div 
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                className="flex flex-col gap-3 text-start"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-white font-bold text-sm">{t('secondary.install.iosTitle')}</h3>
                  <button onClick={handleDismiss} className="p-2.5 -m-1 text-white/50 hover:text-white rounded-full" aria-label={t('secondary.common.close')}>
                    <X className="w-5 h-5" />
                  </button>
                </div>
                <div className="flex items-center gap-3 text-sm text-zinc-300 bg-white/5 p-3 rounded-xl border border-white/5">
                  <div className="bg-blue-500/20 p-2 rounded-lg text-blue-400">
                    <Share className="w-5 h-5" />
                  </div>
                  <p>{t('secondary.install.iosStep1')}</p>
                </div>
                <div className="flex items-center gap-3 text-sm text-zinc-300 bg-white/5 p-3 rounded-xl border border-white/5">
                  <div className="bg-emerald-500/20 p-2 rounded-lg text-emerald-400">
                    <PlusSquare className="w-5 h-5" />
                  </div>
                  <p>{t('secondary.install.iosStep2Prefix')} <strong>{t('secondary.install.iosStep2Strong')}</strong></p>
                </div>
                <div className="flex items-center gap-3 text-sm text-zinc-300 bg-white/5 p-3 rounded-xl border border-white/5">
                  <div className="bg-amber-500/20 p-2 rounded-lg text-amber-400">
                    <BellRing className="w-5 h-5" />
                  </div>
                  <p>{t('secondary.install.iosStep3')}</p>
                </div>
              </motion.div>
            ) : (
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <img src="/icons/icon-192.png" alt="" className="w-12 h-12 rounded-xl flex-shrink-0 border border-white/10" />
                  <div className="text-start">
                    <h3 className="text-white font-bold text-sm sm:text-base">{t('secondary.install.title')}</h3>
                    <p className="text-zinc-400 text-xs sm:text-sm">{t('secondary.install.subtitle')}</p>
                  </div>
                </div>
                
                <div className="flex items-center gap-2" dir="ltr">
                  <button 
                    onClick={handleInstallClick}
                    className="px-5 py-2.5 bg-emerald-500 hover:bg-emerald-600 active:scale-95 text-white font-bold text-sm rounded-xl transition-all shadow-lg shadow-emerald-500/20 whitespace-nowrap"
                  >
                    {t('secondary.install.install')}
                  </button>
                  <button 
                    onClick={handleDismiss}
                    className="p-2.5 text-white/40 hover:text-white hover:bg-white/10 rounded-xl transition-colors"
                    aria-label={t('secondary.common.dismiss')}
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
