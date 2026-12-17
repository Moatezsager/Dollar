import React, { lazy, Suspense, useEffect, useState, useRef, useMemo, useCallback } from "react";
import { lazyRetry } from "./lib/lazyRetry";
import { motion, AnimatePresence, MotionConfig } from "motion/react";
import { ErrorBoundary } from "./components/ErrorBoundary";
import InstallPrompt from "./components/InstallPrompt";
import PushNotificationPrompt from "./components/PushNotificationPrompt";
import { AutoUpdateBanner } from "./components/AutoUpdateBanner";
import type { TourSection } from "./components/ui/AppTour";
const AppTour = lazyRetry(() => import("./components/ui/AppTour").then(module => ({ default: module?.AppTour })));
import { FloatingSocialButtons } from "./components/ui/FloatingSocialButtons";
import { OfflineBanner } from "./components/ui/OfflineBanner";
import { PostInstallNotification } from "./components/ui/PostInstallNotification";
import { AppToasts } from "./components/ui/AppToasts";
import { PullToRefreshIndicator } from "./components/ui/PullToRefreshIndicator";
import { ScrollToTop } from "./components/ui/ScrollToTop";
import { Header } from "./components/Header";
import { MobileNav } from "./components/MobileNav";
import { Footer } from "./components/Footer";

// Pages
const PdfExportModal = lazyRetry(() => import("./components/modals/PdfExportModal").then(module => ({ default: module?.PdfExportModal })));
const Developers = lazyRetry(() => import("./Developers").then(module => ({ default: module?.Developers })));
const Terms = lazyRetry(() => import("./components/Terms").then(module => ({ default: module?.Terms })));
const Privacy = lazyRetry(() => import("./components/Privacy").then(module => ({ default: module?.Privacy })));
const Contact = lazyRetry(() => import("./Contact").then(module => ({ default: module?.Contact })));
const About = lazyRetry(() => import("./components/About"));

// Sections
import { MainRatesGrid } from "./components/rates/MainRatesGrid";
import { GoldMetalsSection } from "./components/rates/GoldMetalsSection";
const AdvancedChartsSection = lazyRetry(() => import("./components/charts/AdvancedChartsSection").then(module => ({ default: module?.AdvancedChartsSection })));
import { CurrencyConverterSection } from "./components/CurrencyConverterSection";
const MoreTabMobile = lazyRetry(() => import("./components/MoreTabMobile").then(module => ({ default: module?.MoreTabMobile })));

// Modals
const CurrencyChartModal = lazyRetry(() => import("./components/modals/CurrencyChartModal").then(module => ({ default: module?.CurrencyChartModal })));
const SettingsModal = lazyRetry(() => import("./components/modals/SettingsModal").then(module => ({ default: module?.SettingsModal })));
const SearchModal = lazyRetry(() => import("./components/modals/SearchModal").then(module => ({ default: module?.SearchModal })));
const AppGuide = lazyRetry(() => import('./components/modals/AppGuide'));
import { PrintableBulletin } from "./components/PrintableBulletin";

// Custom Hooks
import { useAppSettings } from "./hooks/useAppSettings";
import { useVisitorAnalytics } from "./hooks/useVisitorAnalytics";
import { trackEvent, installLinkTracking } from "./utils/trackEvent";
import { useRatesData } from "./hooks/useRatesData";
import { useRatesCalculations } from "./hooks/useRatesCalculations";
import { usePullToRefresh } from "./hooks/usePullToRefresh";
import { usePWA } from "./hooks/usePWA";
import { useShareImage } from "./hooks/useShareImage";

// Utilities
import { safeStorage } from "./utils/storage";
import { useI18n } from "./i18n";
import { searchRates } from "./utils/smartSearch";
import { logErrorToServer } from "./utils/logger";
import { manualCachePurgeAndReload } from "./utils/autoUpdater";

export default function App() {
  const { t, dir, itemName } = useI18n();
  // Navigation & Page State
  const [currentPage, setCurrentPage] = useState<'dashboard' | 'api' | 'contact' | 'terms' | 'privacy' | 'about'>('dashboard');
  const [activeTab, setActiveTab] = useState<'main' | 'gold' | 'charts' | 'converter' | 'more'>(() => {
    // PWA home-screen shortcuts land on /?tab=gold|converter|main.
    const tab = new URLSearchParams(window.location.search).get('tab');
    return tab === 'gold' || tab === 'charts' || tab === 'converter' || tab === 'more' ? tab : 'main';
  });
  useVisitorAnalytics(currentPage, activeTab);
  useEffect(() => { installLinkTracking(); }, []);

  // App Settings Hook
  const {
    hapticEnabled,
    setHapticEnabled,
    soundEnabled,
    setSoundEnabled,
    animationsEnabled,
    setAnimationsEnabled,
    compactMode,
    setCompactMode,
    fontSizePreference,
    setFontSizePreference,
    expandedSections,
    toggleSection,
    triggerHaptic,
    playNotificationSound,
  } = useAppSettings();

  // Rates Data & WebSockets Hook
  const {
    rates,
    history,
    configTerms,
    isRefreshing,
    lastFetchTime,
    isOffline,
    onlineCount,
    appStatus,
    toasts,
    addToast,
    removeToast,
    notificationsEnabled,
    notificationBusy, notificationError, inAppNotifications, setInAppNotifications, stopNotifications,
    notificationThreshold,
    setNotificationThreshold,
    requestNotificationPermission,
    fetchData,
  } = useRatesData({ playNotificationSound });

  // PWA Hook
  const { isInstalled, promptInstall } = usePWA();
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [showInstallBanner, setShowInstallBanner] = useState(false);
  const [showPostInstall, setShowPostInstall] = useState(false);

  // Selected Rate for Detailed Modal
  const [selectedRate, setSelectedRate] = useState<{
    code: string;
    name: string;
    market: 'official' | 'parallel';
  } | null>(null);

  useEffect(() => { if (selectedRate?.code) trackEvent(`item_view:${selectedRate.code}`); }, [selectedRate]);

  // Calculations & Derivatives Hook
  const {
    chartRange,
    setChartRange,
    dynamicCurrencies,
    officialCurrencyList,
    chartData,
    chartStats,
    advancedStats,
    trends24h,
    staleCurrencies,
    convActiveField,
    setConvActiveField,
    convInputValue,
    setConvInputValue,
    convCurrency,
    setConvCurrency,
    topAmount,
    parallelAmount,
    officialAmount,
    usdRate,
    prevUsdRate,
    usdFlash,
    usdChecksRate,
    prevUsdChecksRate,
    usdChecksFlash,
    usdChecksLastChanged,
    usdLastChanged,
    officialUsdRate,
    prevOfficialUsdRate,
    officialUsdFlash,
    officialUsdLastChanged,
    allSearchableItems,
  } = useRatesCalculations({
    rates,
    history,
    configTerms,
    selectedRate,
  });

  useEffect(() => { if (convInputValue && Number(convInputValue) > 0) trackEvent('converter_use'); }, [convInputValue]);

  // Pull to Refresh Hook
  const {
    pullY,
    pullOpacity,
    pullScale,
    pullRotate,
    handleTouchStart,
    handleTouchMove,
    handleTouchEnd,
  } = usePullToRefresh(() => fetchData(true), triggerHaptic);

  // Share Image Hook
  const { handleShareCardImage, shareData } = useShareImage(history, triggerHaptic, addToast);

  // Search Modal State
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchCategory, setSearchCategory] = useState<'all' | 'parallel' | 'metals' | 'checks' | 'official' | 'transfers'>('all');

  const searchResults = useMemo(() => {
    if (!searchQuery.trim()) return [];
    let results = searchRates(searchQuery, allSearchableItems);
    if (searchCategory !== 'all') {
      results = results.filter(r => r.item.category === searchCategory);
    }
    return results;
  }, [searchQuery, searchCategory, allSearchableItems]);

  useEffect(() => { if (searchQuery.trim().length >= 2) trackEvent('search'); }, [searchQuery]);

  // Settings Modal State
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'general' | 'notifications' | 'appearance'>('general');

  // Header More Menu & Tour
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [runTour, setRunTour] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [tourStartIndex, setTourStartIndex] = useState(0);
  const navigateTour = useCallback((section: TourSection) => {
    setCurrentPage('dashboard');
    setActiveTab(section);
  }, []);

  // Advanced Charts Section State
  const [chartAnalysisView, setChartAnalysisView] = useState<'prices' | 'spread'>('prices');
  const [chartAnalysisCurrency, setChartAnalysisCurrency] = useState('USD_CASH');
  const [chartAnalysisRange, setChartAnalysisRange] = useState<'1w' | '1m' | '6m' | '1y' | 'all'>('1m');

  // PDF Export Modal & Report State
  const [showCurrencyModal, setShowCurrencyModal] = useState(false);
  const [selectedCurrencies, setSelectedCurrencies] = useState<string[]>([]);
  const [selectedOfficialCurrencies, setSelectedOfficialCurrencies] = useState<string[]>([]);
  const [isGeneratingPDF, setIsGeneratingPDF] = useState(false);
  const reportRef = useRef<HTMLDivElement>(null);

  // Initialize PWA and iOS Prompts
  useEffect(() => {
    const handleBeforeInstallPrompt = (e: any) => {
      e.preventDefault();
      setDeferredPrompt(e);
      if (!isInstalled) {
        setShowInstallBanner(true);
      }
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    // iOS install guidance lives in InstallPrompt only; a second prompt
    // here used to stack two banners on iPhone at the same time.

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setShowInstallBanner(false);
      setShowPostInstall(true);
      triggerHaptic([50, 30, 50]);
    };

    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, [isInstalled, triggerHaptic]);

  // Dynamic Theme Color for Mobile Status Bar: both scheme metas follow
  // the actual theme (offline stays a warning red in either scheme).
  useEffect(() => {
    const apply = () => {
      const light = document.documentElement.dataset.theme === 'light';
      document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
        meta.setAttribute('content', isOffline ? '#f43f5e' : light ? '#f4f6f3' : '#0b3d2e');
      });
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, [isOffline]);

  const handleInstall = async () => {
    triggerHaptic(20);
    if (deferredPrompt) {
      try {
        deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        if (outcome === 'accepted') {
          setDeferredPrompt(null);
          setShowInstallBanner(false);
        }
      } catch (err) {
        console.error("Install prompt failed:", err);
      }
    } else {
      promptInstall();
    }
  };

  const handleShare = async () => {
    trackEvent('share');
    triggerHaptic(15);
    if (navigator.share) {
      try {
        await navigator.share({
          title: t('app.shareTitle'),
          text: t('app.shareText'),
          url: 'https://dollar-price-qp14.onrender.com/',
        });
      } catch (error: any) {
        if (error.name !== 'AbortError') {
          console.error('Error sharing', error);
          try {
            await navigator.clipboard.writeText('https://dollar-price-qp14.onrender.com/');
            addToast(t('common.notice'), t('app.linkCopied'), 'info');
          } catch { addToast(t('common.notice'), t('app.shareFailed'), 'info'); }
        }
      }
    } else {
      try {
        await navigator.clipboard.writeText('https://dollar-price-qp14.onrender.com/');
        addToast(t('app.copied'), t('app.linkCopiedShare'), 'info');
      } catch { addToast(t('common.notice'), t('app.copyFailed'), 'info'); }
    }
  };

  const handleOpenPdfModal = () => {
    triggerHaptic(15);
    setShowMoreMenu(false);
    
    if (selectedCurrencies.length === 0 && selectedOfficialCurrencies.length === 0) {
      const activeParallelAndMetals = configTerms
        .filter(c => c.id !== 'OFFICIAL_USD' && !staleCurrencies.has(c.id))
        .map(c => c.id);
      setSelectedCurrencies(activeParallelAndMetals);
      setSelectedOfficialCurrencies([]);
    }
    setShowCurrencyModal(true);
  };

  const generatePDF = async (parallelList?: string[], officialList?: string[]) => {
    const parallelToPrint = parallelList !== undefined ? parallelList : selectedCurrencies;
    const officialToPrint = officialList !== undefined ? officialList : selectedOfficialCurrencies;

    if (parallelToPrint.length === 0 && officialToPrint.length === 0) {
      addToast(t('common.notice'), t('app.selectOne'), "info");
      return;
    }

    setIsGeneratingPDF(true);
    addToast(t('app.preparingPrint'), t('app.fetchingLatest'), "info");
    
    try {
      await fetchData(true);
      setSelectedCurrencies(parallelToPrint);
      setSelectedOfficialCurrencies(officialToPrint);
      
      setTimeout(() => {
        try {
          window.print();
          addToast(t('app.prepared'), t('app.printOpened'), "up");
        } catch (err: any) {
          console.error('Error during native print:', err);
          logErrorToServer(err, "App.tsx: generatePDF");
          addToast(t('app.reportError'), t('app.printError'), "info");
        } finally {
          setIsGeneratingPDF(false);
          setShowCurrencyModal(false);
        }
      }, 1000);
    } catch (err) {
      console.error('Error fetching data for PDF:', err);
      setIsGeneratingPDF(false);
      addToast(t('app.fetchError'), t('app.fetchErrorText'), "info");
    }
  };

  const isInstallPromptVisible = showInstallBanner;

  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user" transition={animationsEnabled ? undefined : { duration: 0 }}>
        <div 
          className={`app-shell min-h-screen bg-transparent text-white font-sans selection:bg-emerald-500/20 relative overflow-hidden transition-all duration-300 ${
            fontSizePreference === 'small' ? 'text-xs' : fontSizePreference === 'large' ? 'text-base' : 'text-sm'
          }`} 
          dir={dir}
          data-font-size={fontSizePreference}
        >

          {/* Installation Prompts & Banners */}
          <InstallPrompt />
          <PushNotificationPrompt enabled={notificationsEnabled} busy={notificationBusy} error={notificationError} onEnable={requestNotificationPermission}
            onOpenSettings={() => { setSettingsTab('notifications'); setShowSettingsModal(true); }} />
          <AutoUpdateBanner />

          {/* App Tour */}
          {runTour && <Suspense fallback={null}><AppTour runTour={runTour} initialStep={tourStartIndex} onNavigate={navigateTour} setRunTour={setRunTour} triggerHaptic={triggerHaptic} /></Suspense>}
          {showGuide && <Suspense fallback={null}><AppGuide
              onClose={() => {
                setShowGuide(false);
                requestAnimationFrame(() => {
                  if (document.activeElement === document.body) document.getElementById('more-menu-btn')?.focus();
                });
              }}
              onTryConverter={() => {
                setShowGuide(false);
                setCurrentPage('dashboard');
                setActiveTab('converter');
                requestAnimationFrame(() => {
                  document.getElementById('currency-converter-section')?.scrollIntoView({ block: 'start' });
                  document.getElementById('converter-foreign')?.focus({ preventScroll: true });
                });
              }}
              onStartTour={(index = 0) => {
                setShowGuide(false);
                setTourStartIndex(index);
                setCurrentPage('dashboard');
                setActiveTab('main');
                safeStorage.removeItem('tourCompleted');
                setRunTour(true);
              }}
            /></Suspense>}


          {/* Floating Telegram & Facebook Action Buttons (Desktop Only) */}
          <FloatingSocialButtons isInstallPromptVisible={isInstallPromptVisible} />

          {/* Offline & Stale Data Warnings */}
          <OfflineBanner isOffline={isOffline} appStatus={appStatus} lastUpdated={rates?.lastUpdated} />

          {/* Post-Install Welcome */}
          {showPostInstall && (
            <PostInstallNotification onClose={() => setShowPostInstall(false)} />
          )}

          {/* Global In-App Toast Notifications */}
          <AppToasts toasts={toasts} removeToast={removeToast} />

          {/* Pull to Refresh Indicator */}
          <PullToRefreshIndicator
            pullY={pullY}
            pullOpacity={pullOpacity}
            pullScale={pullScale}
            pullRotate={pullRotate}
            isRefreshing={isRefreshing}
          />

          {currentPage === 'dashboard' && <a href="#dashboard-main" className="fixed top-2 start-2 z-[1100] -translate-y-24 focus:translate-y-0 bg-emerald-300 text-black px-4 py-3 rounded-lg font-semibold">{t('common.skipToRates')}</a>}
          {/* Main Top Header */}
          <Header
            showSectionNav={currentPage === 'dashboard'}
            isRefreshing={isRefreshing}
            lastFetchTime={lastFetchTime}
            showSearchModal={showSearchModal}
            setShowSearchModal={setShowSearchModal}
            showMoreMenu={showMoreMenu}
            setShowMoreMenu={setShowMoreMenu}
            showInstallBanner={showInstallBanner}
            isStandalone={isInstalled}
            handleInstall={handleInstall}
            handleShare={handleShare}
            fetchData={fetchData}
            triggerHaptic={triggerHaptic}
            setCurrentPage={setCurrentPage}
            onOpenGuide={() => setShowGuide(true)}
            onOpenAnalysis={() => setActiveTab('charts')}
            handleOpenPdfModal={handleOpenPdfModal}
            isGeneratingPDF={isGeneratingPDF}
            setShowSettingsModal={setShowSettingsModal}
          />

          {/* Page Routing / Subpages View */}
          <Suspense fallback={<div className="min-h-[180px] flex items-center justify-center text-slate-400" role="status">{t('common.loadingSection')}</div>}>
          <AnimatePresence mode="wait">
            {currentPage === 'api' ? (
              <motion.div key="api" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <Developers onBack={() => setCurrentPage('dashboard')} onContact={() => setCurrentPage('contact')} />
              </motion.div>
            ) : currentPage === 'terms' ? (
              <motion.div key="terms" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <Terms onBack={() => setCurrentPage('dashboard')} onNavigate={setCurrentPage} />
              </motion.div>
            ) : currentPage === 'privacy' ? (
              <motion.div key="privacy" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <Privacy onBack={() => setCurrentPage('dashboard')} onNavigate={setCurrentPage} />
              </motion.div>
            ) : currentPage === 'contact' ? (
              <motion.div key="contact" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <Contact onBack={() => setCurrentPage('dashboard')} />
              </motion.div>
            ) : currentPage === 'about' ? (
              <motion.div key="about" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <About onBack={() => setCurrentPage('dashboard')} onNavigate={setCurrentPage} />
              </motion.div>
            ) : (
              /* Main Dashboard Content */
              <motion.main
                key="dashboard"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                onTouchStart={handleTouchStart}
                onTouchMove={handleTouchMove}
                onTouchEnd={handleTouchEnd}
                style={{ y: pullY }}
                data-compact={compactMode}
                data-animations={animationsEnabled}
                id="dashboard-main"
                tabIndex={-1}
                className="dashboard-content max-w-7xl mx-auto px-3.5 sm:px-6 pt-2.5 sm:pt-6 pb-32 md:pb-16 relative z-10"
              >
                {/* ===================== TAB: MAIN ===================== */}
                <MainRatesGrid
                  activeTab={activeTab}
                  rates={rates}
                  history={history}
                  isOffline={isOffline}
                  onOpenSpread={() => {
                    setChartAnalysisView('spread'); setActiveTab('charts');
                    document.getElementById('analysis-tab-spread')?.focus();
                  }}
                  configTerms={configTerms}
                  dynamicCurrencies={dynamicCurrencies}
                  staleCurrencies={staleCurrencies}
                  trends24h={trends24h}
                  usdRate={usdRate}
                  prevUsdRate={prevUsdRate}
                  usdFlash={usdFlash}
                  usdLastChanged={usdLastChanged}
                  usdChecksRate={usdChecksRate}
                  prevUsdChecksRate={prevUsdChecksRate}
                  usdChecksFlash={usdChecksFlash}
                  usdChecksLastChanged={usdChecksLastChanged}
                  officialUsdRate={officialUsdRate}
                  prevOfficialUsdRate={prevOfficialUsdRate}
                  officialUsdFlash={officialUsdFlash}
                  officialUsdLastChanged={officialUsdLastChanged}
                  expandedSections={expandedSections}
                  toggleSection={toggleSection}
                  setSelectedRate={setSelectedRate}
                />

                {/* ===================== TAB: GOLD ===================== */}
                <GoldMetalsSection
                  activeTab={activeTab}
                  rates={rates}
                  configTerms={configTerms}
                  staleCurrencies={staleCurrencies}
                  trends24h={trends24h}
                  setSelectedRate={setSelectedRate}
                />

                {/* ===================== TAB: CHARTS ===================== */}
                {activeTab === 'charts' && <AdvancedChartsSection
                  activeTab={activeTab}
                  view={chartAnalysisView}
                  setView={setChartAnalysisView}
                  chartAnalysisCurrency={chartAnalysisCurrency}
                  setChartAnalysisCurrency={setChartAnalysisCurrency}
                  chartAnalysisRange={chartAnalysisRange}
                  setChartAnalysisRange={setChartAnalysisRange}
                  history={history}
                  rates={rates}
                  isOffline={isOffline}
                />}

                {/* ===================== TAB: CONVERTER ===================== */}
                <CurrencyConverterSection
                  activeTab={activeTab}
                  configTerms={configTerms}
                  convCurrency={convCurrency}
                  setConvCurrency={setConvCurrency}
                  convActiveField={convActiveField}
                  setConvActiveField={setConvActiveField}
                  convInputValue={convInputValue}
                  setConvInputValue={setConvInputValue}
                  topAmount={topAmount}
                  parallelAmount={parallelAmount}
                  officialAmount={officialAmount}
                  triggerHaptic={triggerHaptic}
                />

                {/* ===================== TAB: MORE (Mobile) ===================== */}
                {activeTab === 'more' && <MoreTabMobile
                  activeTab={activeTab}
                  triggerHaptic={triggerHaptic}
                  setShowSettingsModal={setShowSettingsModal}
                  handleOpenPdfModal={handleOpenPdfModal}
                  handleShare={handleShare}
                  setSettingsTab={setSettingsTab}
                  setCurrentPage={setCurrentPage}
                  onlineCount={onlineCount}
                  onOpenGuide={() => setShowGuide(true)}
                />}

                {/* Desktop Inner Footer */}
                <Footer
                  onlineCount={onlineCount}
                  triggerHaptic={triggerHaptic}
                  setCurrentPage={setCurrentPage}
                  addToast={addToast}
                  manualCachePurgeAndReload={manualCachePurgeAndReload}
                />
              </motion.main>
            )}
          </AnimatePresence>

          {/* Mobile Bottom Navigation Bar */}
          <MobileNav
            activeTab={activeTab}
            setActiveTab={(tab) => { setCurrentPage('dashboard'); setActiveTab(tab); }}
            triggerHaptic={triggerHaptic}
          />

          {/* ===================== MODALS & DIALOGS ===================== */}

          {/* Currency Chart Details Modal */}
          {selectedRate && <CurrencyChartModal
            selectedRate={selectedRate}
            setSelectedRate={setSelectedRate}
            rates={rates}
            configTerms={configTerms}
            chartData={chartData}
            chartStats={chartStats}
            advancedStats={advancedStats}
            chartRange={chartRange}
            setChartRange={setChartRange}
            triggerHaptic={triggerHaptic}
          />}

          {/* Settings Modal */}
          {showSettingsModal && <SettingsModal
            showSettingsModal={showSettingsModal}
            setShowSettingsModal={setShowSettingsModal}
            settingsTab={settingsTab}
            setSettingsTab={setSettingsTab}
            hapticEnabled={hapticEnabled}
            setHapticEnabled={setHapticEnabled}
            soundEnabled={soundEnabled}
            setSoundEnabled={setSoundEnabled}
            notificationsEnabled={notificationsEnabled}
            notificationBusy={notificationBusy}
            notificationError={notificationError}
            inAppNotifications={inAppNotifications}
            setInAppNotifications={setInAppNotifications}
            stopNotifications={stopNotifications}
            requestNotificationPermission={requestNotificationPermission}
            notificationThreshold={notificationThreshold}
            setNotificationThreshold={setNotificationThreshold}
            compactMode={compactMode}
            setCompactMode={setCompactMode}
            animationsEnabled={animationsEnabled}
            setAnimationsEnabled={setAnimationsEnabled}
            fontSizePreference={fontSizePreference}
            setFontSizePreference={setFontSizePreference}
            triggerHaptic={triggerHaptic}
            addToast={addToast}
          />}

          {/* Global Smart Search Modal */}
          {showSearchModal && <SearchModal
            showSearchModal={showSearchModal}
            setShowSearchModal={setShowSearchModal}
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            searchResults={searchResults}
            triggerHaptic={triggerHaptic}
            setSelectedRate={setSelectedRate}
            handleShareCardImage={handleShareCardImage}
          />}

          {/* PDF Customization & Export Modal */}
          {showCurrencyModal && <PdfExportModal
            showCurrencyModal={showCurrencyModal}
            setShowCurrencyModal={setShowCurrencyModal}
            configTerms={configTerms}
            staleCurrencies={staleCurrencies}
            officialCurrencyList={officialCurrencyList}
            selectedCurrencies={selectedCurrencies}
            setSelectedCurrencies={setSelectedCurrencies}
            selectedOfficialCurrencies={selectedOfficialCurrencies}
            setSelectedOfficialCurrencies={setSelectedOfficialCurrencies}
            rates={rates}
            triggerHaptic={triggerHaptic}
            generatePDF={generatePDF}
          />}

          {/* Hidden PDF Printable Bulletin */}
          <PrintableBulletin
            ref={reportRef}
            rates={rates}
            configTerms={configTerms}
            staleCurrencies={staleCurrencies}
            officialCurrencyList={officialCurrencyList}
            selectedCurrencies={selectedCurrencies}
            selectedOfficialCurrencies={selectedOfficialCurrencies}
            usdRate={usdRate}
            prevUsdRate={prevUsdRate}
            usdChecksRate={usdChecksRate}
            prevUsdChecksRate={prevUsdChecksRate}
          />
          </Suspense>

                    {/* Hidden share-image card, captured by useShareImage */}
          {shareData && (
            <div id="share-card-node" dir={dir} aria-hidden="true"
              style={{ position: 'fixed', top: -9999, insetInlineStart: -9999, width: 540, padding: 36, background: '#0c1322', color: '#fff', fontFamily: "'Cairo', Arial, sans-serif" }}>
              <div style={{ fontSize: 20, fontWeight: 800 }}>{t('brand.name')}</div>
              <div style={{ fontSize: 17, color: '#94a3b8', marginTop: 18 }}>{shareData.name}</div>
              <div style={{ fontSize: 56, fontWeight: 900 }} dir="ltr">{shareData.price.toFixed(shareData.isGold ? 0 : 2)} <span style={{ fontSize: 20 }}>{t('common.lyd')}</span></div>
              {shareData.max !== null && shareData.min !== null && shareData.avg !== null && (
                <div style={{ display: 'flex', gap: 24, marginTop: 20, fontSize: 16, color: '#cbd5e1' }}>
                  <span>{t('share.high24')} <b dir="ltr">{shareData.max.toFixed(shareData.isGold ? 0 : 2)}</b></span>
                  <span>{t('share.low')} <b dir="ltr">{shareData.min.toFixed(shareData.isGold ? 0 : 2)}</b></span>
                  <span>{t('share.avg')} <b dir="ltr">{shareData.avg.toFixed(shareData.isGold ? 0 : 2)}</b></span>
                </div>
              )}
              <div style={{ fontSize: 14, color: '#64748b', marginTop: 24 }}>{t('share.footer')}</div>
            </div>
          )}

          {/* Scroll To Top Floating Button */}
          <ScrollToTop triggerHaptic={triggerHaptic} />
        </div>
      </MotionConfig>
    </ErrorBoundary>
  );
}
