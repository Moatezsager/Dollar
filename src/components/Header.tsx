import React, { useRef, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  BookOpen,
  Download,
  Search,
  RefreshCw,
  MoreVertical,
  FileText,
  Share2,
  Code2,
  Info,
  Mail,
  Settings2,
  Clock,
} from "lucide-react";
import { ThemeToggle } from './ui/ThemeToggle';
import { LanguageCard, useI18n } from '../i18n';

interface HeaderProps {
  showSectionNav: boolean;
  isRefreshing: boolean;
  lastFetchTime: Date | null;
  showSearchModal: boolean;
  setShowSearchModal: (show: boolean) => void;
  showMoreMenu: boolean;
  setShowMoreMenu: (show: boolean) => void;
  showInstallBanner: boolean;
  isStandalone: boolean;
  handleInstall: () => void;
  handleShare: () => void;
  fetchData: (force?: boolean) => void;
  triggerHaptic: (pattern?: number | number[]) => void;
  setCurrentPage: (page: 'dashboard' | 'api' | 'contact' | 'terms' | 'privacy' | 'about') => void;
  onOpenGuide: () => void;
  onOpenAnalysis: () => void;
  handleOpenPdfModal: () => void;
  isGeneratingPDF: boolean;
  setShowSettingsModal: (show: boolean) => void;
}

export const Header: React.FC<HeaderProps> = ({
  showSectionNav,
  isRefreshing,
  lastFetchTime,
  showSearchModal,
  setShowSearchModal,
  showMoreMenu,
  setShowMoreMenu,
  showInstallBanner,
  isStandalone,
  handleInstall,
  handleShare,
  fetchData,
  triggerHaptic,
  setCurrentPage,
  onOpenGuide,
  onOpenAnalysis,
  handleOpenPdfModal,
  isGeneratingPDF,
  setShowSettingsModal,
}) => {
  const { t, formatDateTime } = useI18n();
  const moreMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
        setShowMoreMenu(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && showMoreMenu) {
        setShowMoreMenu(false);
        moreMenuRef.current?.querySelector<HTMLButtonElement>('#more-menu-btn')?.focus();
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [setShowMoreMenu, showMoreMenu]);

  return (
    <header className="app-header sticky top-0 z-50 pt-safe border-b border-slate-800 bg-[#070b14]">
      <div className="header-inner max-w-7xl mx-auto px-3 sm:px-6 min-h-[64px] lg:min-h-[76px] py-2 flex items-center justify-between gap-2 sm:gap-4">
        {/* Site Title / Brand Bar */}
        <a href="/" aria-label={t('brand.home')}
          className="header-brand flex items-center gap-2 sm:gap-3 select-none min-w-0"
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            triggerHaptic(8);
            setCurrentPage('dashboard');
          }}
          title={t('brand.home')}
        >
          {/* Logo */}
          <div className="header-logo w-9 h-9 sm:w-11 sm:h-11 rounded-lg bg-emerald-500/10 p-1 flex items-center justify-center shrink-0">
            <img src="/icons/icon-192.png" alt={t('brand.name')} width="44" height="44" className="w-full h-full object-contain rounded-lg" />
          </div>

          {/* Title & Subtitle */}
          <div className="flex flex-col min-w-0 justify-center">
            <h1 className="header-brand-title text-base sm:text-xl font-bold text-white leading-tight truncate">
              {t('brand.name')}
            </h1>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span className="brand-subtitle hidden sm:block text-xs text-zinc-400 font-medium truncate">{t('brand.subtitle')}</span>
            </div>
          </div>
        </a>
        
        {showSectionNav && (
          <nav aria-label={t('nav.sections')} className="header-section-nav">
            {[
              ['rates-section', t('nav.rates')],
              ['metals-grid', t('nav.metals')],
              ['charts-section', t('nav.analysis')],
              ['currency-converter-section', t('nav.converter')],
            ].map(([id, label]) => (
              <a key={id} href={`#${id}`} onClick={event => {
                if (id === 'charts-section' && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                  event.preventDefault();
                  onOpenAnalysis();
                  document.getElementById(id)?.scrollIntoView({ block: 'start' });
                }
              }}>{label}</a>
            ))}
          </nav>
        )}
        {/* Header Action Icons */}
        <div className="header-actions flex items-center gap-1 sm:gap-2 shrink-0">
          <div className="header-theme"><ThemeToggle /></div>

          <div className="header-primary-tools">
          {/* Smart Search Button */}
          <button 
            onClick={() => {
              triggerHaptic(8);
              setShowSearchModal(!showSearchModal);
            }}
            className={`header-tool header-search inline-flex ${showSearchModal ? 'is-selected' : ''}`}
            title={t('header.searchTitle')}
            aria-label={t('header.searchSmart')}
          >
            <Search className="w-4 h-4 shrink-0 text-emerald-400" />
            <span className="header-search-label">{t('header.search')}</span>
          </button>

          {/* Refresh Button */}
          <button 
            onClick={() => {
              triggerHaptic(10);
              fetchData(true);
            }}
            className="header-tool header-action-refresh inline-flex"
            title={t('header.refreshTitle')}
            aria-label={t('header.refresh')}
          >
            <RefreshCw className={`w-4 h-4 text-emerald-400 shrink-0 ${isRefreshing ? 'animate-spin' : ''}`} />
          </button>

          {/* More Menu */}
          <div className="relative" ref={moreMenuRef}>
            <button
              id="more-menu-btn"
              onClick={() => {
                triggerHaptic(10);
                setShowMoreMenu(!showMoreMenu);
              }}
              className={`header-tool inline-flex ${showMoreMenu ? 'is-selected' : ''}`}
              title={t('header.moreOptions')}
              aria-label={t('header.moreOptions')}
              aria-expanded={showMoreMenu}
              aria-controls="header-more-panel"
            >
              <MoreVertical className="w-4 h-4 shrink-0" />
            </button>

            <AnimatePresence>
              {showMoreMenu && (
                <motion.div
                  id="header-more-panel"
                  initial={{ opacity: 0, y: 10, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 10, scale: 0.95 }}
                  transition={{ duration: 0.18, ease: "easeOut" }}
                  className="header-more-panel absolute end-0 top-full mt-2 w-72 max-w-[calc(100vw-24px)] max-h-[calc(100dvh-160px)] rounded-lg bg-[#0a0f1d] border border-white/10 shadow-lg p-2 z-50 overflow-y-auto overscroll-contain"
                >
                  <div className="flex flex-col gap-0.5">
                    <LanguageCard className="mb-1" />
                    <div className="header-menu-sync flex items-center gap-2 px-3 py-3 text-xs text-zinc-400" aria-live="polite">
                      <Clock className="w-4 h-4" aria-hidden="true" />
                      <span>{t('header.lastSync')}</span>
                      <span className="font-mono text-slate-200" dir="ltr">
                        {isRefreshing ? t('header.updating') : (lastFetchTime ? formatDateTime(lastFetchTime, { dateStyle: undefined, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }) : '...')}
                      </span>
                    </div>
                    <div className="compact-theme items-center justify-between px-3 py-2 text-sm">
                      <span>{t('header.appearance')}</span>
                      <ThemeToggle />
                    </div>
                    {/* Guide item for Mobile */}
                    <button
                      onClick={() => {
                        triggerHaptic(10);
                        setShowMoreMenu(false);
                        onOpenGuide();
                      }}
                      className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs sm:text-sm text-zinc-300 hover:text-white hover:bg-white/[0.07] transition-all w-full text-start"
                    >
                      <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
                        <BookOpen className="w-4 h-4" />
                      </div>
                      <span className="font-semibold">{t('header.guide')}</span>
                    </button>

                    {showInstallBanner && !isStandalone && (
                      <button
                        onClick={() => {
                          setShowMoreMenu(false);
                          handleInstall();
                        }}
                        className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs sm:text-sm text-zinc-300 hover:text-white hover:bg-white/[0.07] transition-all w-full text-start"
                      >
                        <div className="w-8 h-8 rounded-lg bg-blue-500/15 border border-blue-500/20 text-blue-400 flex items-center justify-center shrink-0">
                          <Download className="w-4 h-4" />
                        </div>
                        <span className="font-semibold">{t('header.install')}</span>
                      </button>
                    )}

                    <button
                      id="export-pdf-btn"
                      onClick={handleOpenPdfModal}
                      disabled={isGeneratingPDF}
                      className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs sm:text-sm text-zinc-300 hover:text-white hover:bg-white/[0.07] transition-all w-full text-start ${isGeneratingPDF ? 'opacity-50 cursor-not-allowed' : ''}`}
                    >
                      <div className="w-8 h-8 rounded-lg bg-blue-500/15 border border-blue-500/20 text-blue-400 flex items-center justify-center shrink-0">
                        <FileText className="w-4 h-4" />
                      </div>
                      <span className="font-semibold">{isGeneratingPDF ? t('header.loading') : t('header.printPdf')}</span>
                    </button>

                    <button
                      onClick={() => {
                        triggerHaptic(10);
                        setShowMoreMenu(false);
                        handleShare();
                      }}
                      className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs sm:text-sm text-zinc-300 hover:text-white hover:bg-white/[0.07] transition-all w-full text-start"
                    >
                      <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
                        <Share2 className="w-4 h-4" />
                      </div>
                      <span className="font-semibold">{t('header.shareApp')}</span>
                    </button>

                    <button
                      onClick={() => {
                        triggerHaptic(10);
                        setShowMoreMenu(false);
                        setCurrentPage('api');
                      }}
                      className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs sm:text-sm text-zinc-300 hover:text-white hover:bg-white/[0.07] transition-all w-full text-start"
                    >
                      <div className="w-8 h-8 rounded-lg bg-purple-500/15 border border-purple-500/20 text-purple-400 flex items-center justify-center shrink-0">
                        <Code2 className="w-4 h-4" />
                      </div>
                      <span className="font-semibold">{t('header.developers')}</span>
                    </button>

                    <div className="h-px bg-white/[0.08] my-1 mx-2" />

                    <button
                      onClick={() => {
                        triggerHaptic(10);
                        setShowMoreMenu(false);
                        setCurrentPage('about');
                      }}
                      className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs sm:text-sm text-zinc-300 hover:text-white hover:bg-white/[0.07] transition-all w-full text-start"
                    >
                      <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-500/20 text-cyan-400 flex items-center justify-center shrink-0">
                        <Info className="w-4 h-4" />
                      </div>
                      <span className="font-semibold">{t('header.about')}</span>
                    </button>

                    <button
                      onClick={() => {
                        triggerHaptic(10);
                        setShowMoreMenu(false);
                        setCurrentPage('contact');
                      }}
                      className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs sm:text-sm text-zinc-300 hover:text-white hover:bg-white/[0.07] transition-all w-full text-start"
                    >
                      <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/20 text-amber-400 flex items-center justify-center shrink-0">
                        <Mail className="w-4 h-4" />
                      </div>
                      <span className="font-semibold">{t('header.contact')}</span>
                    </button>

                    <div className="h-px bg-white/[0.08] my-1 mx-2" />

                    <button
                      id="notification-settings-btn"
                      onClick={() => {
                        triggerHaptic(10);
                        setShowMoreMenu(false);
                        setShowSettingsModal(true);
                      }}
                      className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs sm:text-sm text-zinc-300 hover:text-white hover:bg-white/[0.07] transition-all w-full text-start"
                    >
                      <div className="w-8 h-8 rounded-lg bg-zinc-800 border border-white/10 text-zinc-300 flex items-center justify-center shrink-0">
                        <Settings2 className="w-4 h-4" />
                      </div>
                      <span className="font-semibold">{t('header.settings')}</span>
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          </div>
        </div>
      </div>
    </header>
  );
};
