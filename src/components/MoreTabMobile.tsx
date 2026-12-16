import React from "react";
import {
  Settings2, FileText, Share2, Bell, Send, Facebook, Mail,
  ChevronLeft, ArrowUpLeft, Code2, Info, ShieldAlert, Lock, Users, BookOpen,
} from "lucide-react";
import AppInstallUninstall from "./AppInstallUninstall";
import { LanguageCard, useI18n } from "../i18n";

interface MoreTabMobileProps {
  activeTab: string;
  triggerHaptic: (pattern?: number | number[]) => void;
  setShowSettingsModal: (show: boolean) => void;
  handleOpenPdfModal: () => void;
  handleShare: () => void;
  setSettingsTab: (tab: 'general' | 'notifications' | 'appearance') => void;
  setCurrentPage: (page: 'dashboard' | 'api' | 'contact' | 'terms' | 'privacy' | 'about') => void;
  onlineCount: number | null;
  onOpenGuide: () => void;
}

export const MoreTabMobile: React.FC<MoreTabMobileProps> = ({
  activeTab, triggerHaptic, setShowSettingsModal, handleOpenPdfModal,
  handleShare, setSettingsTab, setCurrentPage, onlineCount, onOpenGuide,
}) => {
  const { t, formatNumber } = useI18n();
  return (
    <section id="more-section" aria-label={t('nav.more')} className={activeTab === 'more' ? 'more-section md:hidden' : 'hidden'}>
      <div className="more-brand">
        <img src="/logo.png" alt="" width="48" height="48" />
        <div>
          <h2>{t('brand.name')}</h2>
          <p>Dinar Index Libya</p>
        </div>
      </div>

      <LanguageCard className="more-language" />

      <section className="more-group" aria-labelledby="more-tools-heading">
        <h3 id="more-tools-heading">{t('secondary.more.tools')}</h3>
        <div className="more-tools">
          <button onClick={() => { triggerHaptic(10); setSettingsTab('general'); setShowSettingsModal(true); }}>
            <Settings2 aria-hidden="true" /><span>{t('secondary.common.settings')}</span>
          </button>
          <button onClick={handleOpenPdfModal}>
            <FileText aria-hidden="true" /><span>{t('secondary.more.printPdf')}</span>
          </button>
          <button onClick={() => { triggerHaptic(10); handleShare(); }}>
            <Share2 aria-hidden="true" /><span>{t('secondary.common.share')}</span>
          </button>
          <button onClick={() => { triggerHaptic(10); setShowSettingsModal(true); setSettingsTab('notifications'); }}>
            <Bell aria-hidden="true" /><span>{t('secondary.common.notifications')}</span>
          </button>
        </div>
      </section>

      <section className="more-group" aria-labelledby="more-social-heading">
        <h3 id="more-social-heading">{t('secondary.more.social')}</h3>
        <div className="more-links">
          <a href="https://t.me/libya_index_dollar" target="_blank" rel="noopener noreferrer">
            <Send aria-hidden="true" className="more-link-icon" />
            <span><strong>{t('secondary.more.telegramChannel')}</strong><small dir="ltr">@libya_index_dollar</small></span>
            <ArrowUpLeft aria-hidden="true" className="more-link-arrow ltr:-scale-x-100" />
          </a>
          <a href="https://www.facebook.com/profile.php?id=61593953519936" target="_blank" rel="noopener noreferrer">
            <Facebook aria-hidden="true" className="more-link-icon" />
            <span><strong>{t('secondary.more.facebookPage')}</strong><small>{t('brand.name')}</small></span>
            <ArrowUpLeft aria-hidden="true" className="more-link-arrow ltr:-scale-x-100" />
          </a>
          <button onClick={() => { triggerHaptic(10); setCurrentPage('contact'); }}>
            <Mail aria-hidden="true" className="more-link-icon" />
            <span><strong>{t('secondary.common.contactUs')}</strong><small>{t('secondary.more.contactSub')}</small></span>
            <ChevronLeft aria-hidden="true" className="more-link-arrow ltr:rotate-180" />
          </button>
        </div>
      </section>

      <section className="more-group" aria-labelledby="more-info-heading">
        <h3 id="more-info-heading">{t('secondary.common.aboutPlatform')}</h3>
        <div className="more-links">
          <button onClick={() => { triggerHaptic(10); onOpenGuide(); }}>
            <BookOpen aria-hidden="true" className="more-link-icon" />
            <span><strong>{t('header.guide')}</strong><small>{t('secondary.more.guideSub')}</small></span>
            <ChevronLeft aria-hidden="true" className="more-link-arrow ltr:rotate-180" />
          </button>
          <button onClick={() => { triggerHaptic(10); setCurrentPage('api'); }}>
            <Code2 aria-hidden="true" className="more-link-icon" />
            <span><strong>{t('header.developers')}</strong><small>{t('secondary.more.apiSub')}</small></span>
            <ChevronLeft aria-hidden="true" className="more-link-arrow ltr:rotate-180" />
          </button>
          <button onClick={() => { triggerHaptic(10); setCurrentPage('about'); }}>
            <Info aria-hidden="true" className="more-link-icon" />
            <span><strong>{t('secondary.common.aboutPlatform')}</strong><small>{t('secondary.more.aboutSub')}</small></span>
            <ChevronLeft aria-hidden="true" className="more-link-arrow ltr:rotate-180" />
          </button>
          <button onClick={() => { triggerHaptic(10); setCurrentPage('terms'); }}>
            <ShieldAlert aria-hidden="true" className="more-link-icon" />
            <span><strong>{t('secondary.more.usagePolicy')}</strong><small>{t('secondary.more.usageSub')}</small></span>
            <ChevronLeft aria-hidden="true" className="more-link-arrow ltr:rotate-180" />
          </button>
          <button onClick={() => { triggerHaptic(10); setCurrentPage('privacy'); }}>
            <Lock aria-hidden="true" className="more-link-icon" />
            <span><strong>{t('secondary.common.privacyPolicy')}</strong><small>{t('secondary.more.privacySub')}</small></span>
            <ChevronLeft aria-hidden="true" className="more-link-arrow ltr:rotate-180" />
          </button>
        </div>
      </section>

      <div className="more-install"><AppInstallUninstall /></div>
      <div className="more-footer">
        {onlineCount !== null && <span className="more-online"><Users aria-hidden="true" /><span>{t('secondary.common.onlineCount', { count: formatNumber(onlineCount) })}</span></span>}
        <small dir="ltr">GreenBox © 2026</small>
      </div>
    </section>
  );
};
