import React from "react";
import { pushSupport } from '../../utils/pushNotifications';
import {RATE_PUSH_INTERVAL, RATE_PUSH_MAX_DAILY, IN_APP_DIGEST_INTERVAL} from '../../../shared/notifications';
import { motion, AnimatePresence } from "motion/react";
import { Settings2, X, RefreshCw, CheckCircle2, Bell, Palette, Volume2, Smartphone } from "lucide-react";
import { safeStorage } from "../../utils/storage";
import { purgeAllCachesAndReload } from "../../utils/autoUpdater";
import { useDialogAccessibility } from "../../hooks/useDialogAccessibility";
import { ThemeToggle } from "../ui/ThemeToggle";
import { LanguageSwitcher, useI18n } from "../../i18n";

interface SettingsModalProps {
  showSettingsModal: boolean;
  setShowSettingsModal: (show: boolean) => void;
  settingsTab: 'general' | 'notifications' | 'appearance';
  setSettingsTab: (tab: 'general' | 'notifications' | 'appearance') => void;
  hapticEnabled: boolean;
  setHapticEnabled: (enabled: boolean) => void;
  soundEnabled: boolean;
  setSoundEnabled: (enabled: boolean) => void;
  notificationsEnabled: boolean;
  notificationBusy: boolean;
  notificationError: string;
  inAppNotifications: boolean;
  setInAppNotifications: (enabled: boolean) => void;
  stopNotifications: () => void;
  requestNotificationPermission: () => void;
  notificationThreshold: number;
  setNotificationThreshold: (val: number) => void;
  compactMode: boolean;
  setCompactMode: (val: boolean) => void;
  animationsEnabled: boolean;
  setAnimationsEnabled: (val: boolean) => void;
  fontSizePreference: 'small' | 'medium' | 'large';
  setFontSizePreference: (val: 'small' | 'medium' | 'large') => void;
  triggerHaptic: (pattern?: number | number[]) => void;
  addToast: (title: string, body: string, type: 'up' | 'down' | 'info') => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  showSettingsModal, setShowSettingsModal, settingsTab, setSettingsTab,
  hapticEnabled, setHapticEnabled, soundEnabled, setSoundEnabled,
  notificationsEnabled, requestNotificationPermission, notificationThreshold, setNotificationThreshold,
  notificationBusy, notificationError, inAppNotifications, setInAppNotifications, stopNotifications,
  compactMode, setCompactMode, animationsEnabled, setAnimationsEnabled,
  fontSizePreference, setFontSizePreference, triggerHaptic, addToast,
}) => {
  const { t, dir, formatNumber } = useI18n();
  const dialogRef = useDialogAccessibility(showSettingsModal, () => setShowSettingsModal(false));
  const support = pushSupport();
  const tabs = [
    { id: 'general', label: t('secondary.settings.general'), icon: Settings2 },
    { id: 'notifications', label: t('secondary.common.notifications'), icon: Bell },
    { id: 'appearance', label: t('secondary.settings.appearance'), icon: Palette },
  ] as const;

  return (
    <AnimatePresence>
      {showSettingsModal && (
        <div className="settings-overlay">
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            onClick={() => setShowSettingsModal(false)} className="settings-backdrop" />
          <motion.div
            initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }}
            ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="settings-dialog-title"
            tabIndex={-1} className="settings-dialog" dir={dir}
          >
            <div className="settings-header">
              <div><h2 id="settings-dialog-title">{t('secondary.common.settings')}</h2><p>{t('secondary.settings.subtitle')}</p></div>
              <button aria-label={t('secondary.settings.close')} onClick={() => setShowSettingsModal(false)} className="settings-close">
                <X size={20} aria-hidden="true" />
              </button>
            </div>

            <div role="tablist" aria-label={t('secondary.settings.sections')} className="settings-tabs"
              onKeyDown={event => {
                const index = tabs.findIndex(tab => tab.id === settingsTab);
                const forward = dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
                const next = event.key === forward ? (index + 1) % tabs.length :
                  event.key === (dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft') ? (index + tabs.length - 1) % tabs.length :
                  event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
                if (next < 0) return;
                event.preventDefault();
                setSettingsTab(tabs[next].id);
                event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next].focus();
              }}
            >
              {tabs.map(({ id, label, icon: Icon }) => (
                <button key={id} id={`settings-tab-${id}`} role="tab"
                  aria-selected={settingsTab === id} aria-controls={`settings-panel-${id}`}
                  tabIndex={settingsTab === id ? 0 : -1} onClick={() => setSettingsTab(id)}>
                  <Icon size={18} aria-hidden="true" /><span>{label}</span>
                </button>
              ))}
            </div>

            <div className="settings-content" role="tabpanel" id={`settings-panel-${settingsTab}`}
              aria-labelledby={`settings-tab-${settingsTab}`} tabIndex={0}>
              {settingsTab === 'general' && (
                <>
                  <div className="settings-row">
                    <div className="settings-copy"><h3>{t('secondary.settings.language')}</h3><p>{t('secondary.settings.languageSub')}</p></div>
                    <LanguageSwitcher />
                  </div>
                  <div className="settings-row">
                    <Volume2 className="settings-row-icon" aria-hidden="true" />
                    <div className="settings-copy"><h3>{t('secondary.settings.sound')}</h3><p>{t('secondary.settings.soundSub')}</p></div>
                    <button role="switch" aria-label={t('secondary.settings.sound')} aria-checked={soundEnabled} className="settings-switch"
                      onClick={() => { setSoundEnabled(!soundEnabled); safeStorage.setItem('soundEnabled', String(!soundEnabled)); triggerHaptic(10); }}>
                      <span><span /></span>
                    </button>
                  </div>
                  <div className="settings-row">
                    <Smartphone className="settings-row-icon" aria-hidden="true" />
                    <div className="settings-copy"><h3>{t('secondary.settings.haptics')}</h3><p>{t('secondary.settings.hapticsSub')}</p></div>
                    <button role="switch" aria-label={t('secondary.settings.haptics')} aria-checked={hapticEnabled} className="settings-switch"
                      onClick={() => {
                        setHapticEnabled(!hapticEnabled);
                        safeStorage.setItem('hapticEnabled', String(!hapticEnabled));
                        if (!hapticEnabled && navigator.vibrate) navigator.vibrate(10);
                      }}>
                      <span><span /></span>
                    </button>
                  </div>
                  <details className="settings-maintenance">
                    <summary>{t('secondary.settings.fixDisplay')}</summary>
                    <div>
                      <button className="settings-repair" onClick={() => {
                        triggerHaptic(10);
                        addToast(t('secondary.settings.updatingToast'), t('secondary.settings.clearingToast'), 'info');
                        setTimeout(() => { purgeAllCachesAndReload(); }, 300);
                      }}><RefreshCw size={18} aria-hidden="true" />{t('secondary.settings.clearCacheReopen')}</button>
                      <p>{t('secondary.settings.clearCacheNote')}</p>
                    </div>
                  </details>
                </>
              )}

              {settingsTab === 'notifications' && (
                <>
                  <div className="settings-permission">
                    {notificationsEnabled ? <CheckCircle2 aria-hidden="true" /> : <Bell aria-hidden="true" />}
                    <div className="settings-copy">
                      <h3>{t('secondary.push.deviceNotifications')}</h3>
                      <p>{support === 'install' ? t('secondary.settings.pushInstall') :
                        support === 'unsupported' ? t('secondary.settings.pushUnsupported') :
                        support === 'denied' ? t('secondary.settings.pushDenied') :
                        notificationsEnabled ? t('secondary.settings.pushEnabled') : t('secondary.settings.pushNotEnabled')}</p>
                    </div>
                    {(support === 'supported' || notificationsEnabled) && (
                      <button className="settings-enable" disabled={notificationBusy}
                        onClick={notificationsEnabled ? stopNotifications : requestNotificationPermission}>
                        {notificationBusy ? t('secondary.settings.saving') : notificationsEnabled ? t('secondary.settings.disable') : t('secondary.settings.enable')}</button>
                    )}
                  </div>
                  <div className="settings-threshold">
                    {support === 'install' && <p>{t('secondary.settings.iosPushNote')}</p>}
                    {notificationError && <p role="alert" className="settings-notification-error">{notificationError}</p>}
                    <p className="settings-notification-policy">{t('secondary.settings.pushPolicy', { max: formatNumber(RATE_PUSH_MAX_DAILY), interval: formatNumber(RATE_PUSH_INTERVAL / 60000) })}</p>
                  </div>
                  <div className="settings-row">
                    <Bell className="settings-row-icon" aria-hidden="true" />
                    <div className="settings-copy"><h3>{t('secondary.settings.inApp')}</h3><p>{t('secondary.settings.inAppSub', { minutes: formatNumber(IN_APP_DIGEST_INTERVAL / 60000) })}</p></div>
                    <button role="switch" aria-label={t('secondary.settings.inApp')} aria-checked={inAppNotifications} className="settings-switch"
                      onClick={() => setInAppNotifications(!inAppNotifications)}><span><span /></span></button>
                  </div>
                  <div className="settings-threshold">
                    <div><label htmlFor="settings-threshold">{t('secondary.settings.threshold')}</label>
                      <output htmlFor="settings-threshold"><span dir="ltr">{notificationThreshold.toFixed(3)}</span> {t('common.lyd')}</output></div>
                    <input id="settings-threshold" type="range" min="0.001" max="0.1" step="0.001"
                      disabled={!inAppNotifications}
                      value={notificationThreshold} aria-label={t('secondary.settings.thresholdLabel')}
                      aria-valuetext={t('secondary.settings.thresholdValue', { value: notificationThreshold.toFixed(3) })}
                      onChange={event => {
                        const value = Number(event.target.value);
                        setNotificationThreshold(value);
                        safeStorage.setItem('notificationThreshold', String(value));
                      }} />
                    <div className="settings-range-labels"><span dir="ltr">0.001 {t('common.lyd')}</span><span dir="ltr">0.100 {t('common.lyd')}</span></div>
                    <p>{t('secondary.settings.thresholdNote')}</p>
                  </div>
                </>
              )}

              {settingsTab === 'appearance' && (
                <>
                  <div className="settings-row">
                    <div className="settings-copy"><h3>{t('secondary.settings.theme')}</h3></div><ThemeToggle />
                  </div>
                  <div className="settings-field">
                    <label htmlFor="settings-font-size">{t('secondary.settings.fontSize')}</label>
                    <select id="settings-font-size" aria-label={t('secondary.settings.fontSize')} value={fontSizePreference}
                      onChange={event => {
                        const value = event.target.value as 'small' | 'medium' | 'large';
                        setFontSizePreference(value); safeStorage.setItem('fontSizePreference', value); triggerHaptic(10);
                      }}>
                      <option value="small">{t('secondary.settings.fontSmall')}</option><option value="medium">{t('secondary.settings.fontMedium')}</option><option value="large">{t('secondary.settings.fontLarge')}</option>
                    </select>
                  </div>
                  <div className="settings-row">
                    <div className="settings-copy"><h3>{t('secondary.settings.compact')}</h3><p>{t('secondary.settings.compactSub')}</p></div>
                    <button role="switch" aria-label={t('secondary.settings.compact')} aria-checked={compactMode} className="settings-switch"
                      onClick={() => { setCompactMode(!compactMode); safeStorage.setItem('compactMode', String(!compactMode)); triggerHaptic(10); }}>
                      <span><span /></span>
                    </button>
                  </div>
                  <div className="settings-row">
                    <div className="settings-copy"><h3>{t('secondary.settings.animations')}</h3></div>
                    <button role="switch" aria-label={t('secondary.settings.motion')} aria-checked={animationsEnabled} className="settings-switch"
                      onClick={() => { setAnimationsEnabled(!animationsEnabled); safeStorage.setItem('animationsEnabled', String(!animationsEnabled)); triggerHaptic(10); }}>
                      <span><span /></span>
                    </button>
                  </div>
                </>
              )}
            </div>
            <div className="settings-footer">
              <span><CheckCircle2 size={16} aria-hidden="true" />{t('secondary.settings.savedAuto')}</span>
              <button onClick={() => setShowSettingsModal(false)}>{t('secondary.settings.done')}</button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
