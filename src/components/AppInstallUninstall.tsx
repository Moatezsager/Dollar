import React, { useState } from 'react';
import { Download, Trash2, X, Share, PlusSquare, AlertCircle, Smartphone } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { usePWA } from '../hooks/usePWA';
import { useI18n } from '../i18n';

/** Renders **bold** segments of a translated string as <strong>. */
const rich = (text: string) => text.split('**').map((part, i) => i % 2 ? <strong key={i}>{part}</strong> : part);

export default function AppInstallUninstall() {
  const { dir, t } = useI18n();
  const { isInstalled, canInstall, promptInstall, os } = usePWA();
  const [showUninstallInfo, setShowUninstallInfo] = useState(false);
  const [showIOSInstallInfo, setShowIOSInstallInfo] = useState(false);
  const [showDesktopInstallInfo, setShowDesktopInstallInfo] = useState(false);

  const handleInstallClick = () => {
    if (os === 'ios') {
      setShowIOSInstallInfo(true);
    } else if (canInstall) {
      promptInstall();
    } else {
      // Fallback if beforeinstallprompt hasn't fired
      if (os === 'desktop' || os === 'unknown') {
        setShowDesktopInstallInfo(true);
      } else {
        alert(t('legal.install.alertFallback'));
      }
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-center gap-4 mt-6 w-full">
        {!isInstalled ? (
          <button
            onClick={handleInstallClick}
            className="flex items-center gap-2 px-5 py-2.5 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 rounded-xl transition-all shadow-[0_0_15px_rgba(16,185,129,0.1)] hover:shadow-[0_0_20px_rgba(16,185,129,0.2)]"
          >
            <Download className="w-4 h-4" />
            <span className="font-bold text-sm">{t('legal.install.install')}</span>
          </button>
        ) : (
          <button
            onClick={() => setShowUninstallInfo(true)}
            className="flex items-center gap-2 px-5 py-2.5 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-400 rounded-xl transition-all shadow-[0_0_15px_rgba(244,63,94,0.1)] hover:shadow-[0_0_20px_rgba(244,63,94,0.2)]"
          >
            <Trash2 className="w-4 h-4" />
            <span className="font-bold text-sm">{t('legal.install.uninstall')}</span>
          </button>
        )}
      </div>

      <AnimatePresence>

        {showDesktopInstallInfo && (
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-[#111] border border-white/10 rounded-3xl p-6 max-w-sm w-full shadow-2xl relative"
              dir={dir}
            >
              <button 
                onClick={() => setShowDesktopInstallInfo(false)}
                className="absolute top-4 end-4 p-2 bg-white/5 hover:bg-white/10 rounded-full text-zinc-400 hover:text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
              
              <div className="w-12 h-12 bg-emerald-500/20 rounded-2xl flex items-center justify-center mb-4 border border-emerald-500/30 text-emerald-400">
                <Download className="w-6 h-6" />
              </div>
              <h3 className="text-lg font-bold text-white mb-2">{t('legal.install.desktopTitle')}</h3>
              <p className="text-sm text-zinc-400 mb-6">{t('legal.install.desktopIntro')}</p>
              
              <div className="space-y-4">
                <div className="flex items-center gap-4 bg-white/5 p-3 rounded-xl border border-white/5">
                  <div className="w-10 h-10 bg-blue-500/20 rounded-lg flex items-center justify-center text-blue-400 shrink-0 font-bold font-mono">
                    ⋮
                  </div>
                  <p className="text-sm text-zinc-300">{rich(t('legal.install.desktopStep1'))}</p>
                </div>
                <div className="flex items-center gap-4 bg-white/5 p-3 rounded-xl border border-white/5">
                  <div className="w-10 h-10 bg-emerald-500/20 rounded-lg flex items-center justify-center text-emerald-400 shrink-0">
                    <Download className="w-5 h-5" />
                  </div>
                  <p className="text-sm text-zinc-300">{rich(t('legal.install.desktopStep2'))}</p>
                </div>
                <div className="flex items-center gap-4 bg-white/5 p-3 rounded-xl border border-white/5">
                  <div className="w-10 h-10 bg-purple-500/20 rounded-lg flex items-center justify-center text-purple-400 shrink-0 font-bold text-xl pb-2">
                    ⤓
                  </div>
                  <p className="text-sm text-zinc-300">{rich(t('legal.install.desktopNote'))}</p>
                </div>
              </div>
              
              <button
                onClick={() => setShowDesktopInstallInfo(false)}
                className="w-full mt-6 py-3 bg-emerald-500 hover:bg-emerald-600 text-white font-bold rounded-xl transition-colors"
              >
                {t('legal.install.ok')}
              </button>
            </motion.div>
          </div>
        )}
        {showIOSInstallInfo && (
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-[#111] border border-white/10 rounded-3xl p-6 max-w-sm w-full shadow-2xl relative"
              dir={dir}
            >
              <button 
                onClick={() => setShowIOSInstallInfo(false)}
                className="absolute top-4 end-4 p-2 bg-white/5 hover:bg-white/10 rounded-full text-zinc-400 hover:text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
              
              <div className="w-12 h-12 bg-emerald-500/20 rounded-2xl flex items-center justify-center mb-4 border border-emerald-500/30 text-emerald-400">
                <Download className="w-6 h-6" />
              </div>
              <h3 className="text-lg font-bold text-white mb-2">{t('legal.install.iosTitle')}</h3>
              <p className="text-sm text-zinc-400 mb-6">{t('legal.install.iosIntro')}</p>
              
              <div className="space-y-4">
                <div className="flex items-center gap-4 bg-white/5 p-3 rounded-xl border border-white/5">
                  <div className="w-10 h-10 bg-blue-500/20 rounded-lg flex items-center justify-center text-blue-400 shrink-0">
                    <Share className="w-5 h-5" />
                  </div>
                  <p className="text-sm text-zinc-300">{rich(t('legal.install.iosStep1'))}</p>
                </div>
                <div className="flex items-center gap-4 bg-white/5 p-3 rounded-xl border border-white/5">
                  <div className="w-10 h-10 bg-emerald-500/20 rounded-lg flex items-center justify-center text-emerald-400 shrink-0">
                    <PlusSquare className="w-5 h-5" />
                  </div>
                  <p className="text-sm text-zinc-300">{rich(t('legal.install.iosStep2'))}</p>
                </div>
              </div>
              
              <button
                onClick={() => setShowIOSInstallInfo(false)}
                className="w-full mt-6 py-3 bg-emerald-500 hover:bg-emerald-600 text-white font-bold rounded-xl transition-colors"
              >
                {t('legal.install.ok')}
              </button>
            </motion.div>
          </div>
        )}

        {showUninstallInfo && (
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-[#111] border border-white/10 rounded-3xl p-6 max-w-sm w-full shadow-2xl relative"
              dir={dir}
            >
              <button 
                onClick={() => setShowUninstallInfo(false)}
                className="absolute top-4 end-4 p-2 bg-white/5 hover:bg-white/10 rounded-full text-zinc-400 hover:text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
              
              <div className="w-12 h-12 bg-rose-500/20 rounded-2xl flex items-center justify-center mb-4 border border-rose-500/30 text-rose-400">
                <Trash2 className="w-6 h-6" />
              </div>
              <h3 className="text-lg font-bold text-white mb-2">{t('legal.install.uninstallTitle')}</h3>
              
              <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-3 mb-6 flex gap-3">
                <AlertCircle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                <p className="text-xs text-amber-400/90 leading-relaxed">
                  {t('legal.install.uninstallWarning')}
                </p>
              </div>

              <div className="space-y-3">
                {os === 'android' && (
                  <div className="bg-white/5 p-4 rounded-xl border border-white/5">
                    <h4 className="text-white font-bold text-sm mb-2 flex items-center gap-2">
                      <Smartphone className="w-4 h-4 text-emerald-400" />
                      {t('legal.install.android')}
                    </h4>
                    <ul className="text-xs text-zinc-400 space-y-1.5 list-disc list-inside">
                      <li>{t('legal.install.homeStep')}</li>
                      <li>{rich(t('legal.install.longPressStep'))}</li>
                      <li>{rich(t('legal.install.androidRemove'))}</li>
                    </ul>
                  </div>
                )}
                
                {os === 'ios' && (
                  <div className="bg-white/5 p-4 rounded-xl border border-white/5">
                    <h4 className="text-white font-bold text-sm mb-2 flex items-center gap-2">
                      <Smartphone className="w-4 h-4 text-emerald-400" />
                      {t('legal.install.ios')}
                    </h4>
                    <ul className="text-xs text-zinc-400 space-y-1.5 list-disc list-inside">
                      <li>{t('legal.install.homeStep')}</li>
                      <li>{rich(t('legal.install.longPressStep'))}</li>
                      <li>{rich(t('legal.install.iosRemove'))}</li>
                    </ul>
                  </div>
                )}
                
                {(os === 'desktop' || os === 'unknown') && (
                  <div className="bg-white/5 p-4 rounded-xl border border-white/5">
                    <h4 className="text-white font-bold text-sm mb-2 flex items-center gap-2">
                      <Smartphone className="w-4 h-4 text-emerald-400" />
                      {t('legal.install.desktop')}
                    </h4>
                    <ul className="text-xs text-zinc-400 space-y-1.5 list-disc list-inside">
                      <li>{t('legal.install.desktopOpen')}</li>
                      <li>{rich(t('legal.install.desktopMenu'))}</li>
                      <li>{rich(t('legal.install.desktopRemove'))}</li>
                    </ul>
                  </div>
                )}
              </div>
              
              <button
                onClick={() => setShowUninstallInfo(false)}
                className="w-full mt-6 py-3 bg-white/10 hover:bg-white/15 text-white font-bold rounded-xl transition-colors"
              >
                {t('legal.install.close')}
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
