import React, {useEffect, useState} from 'react';
import {Bell, X} from 'lucide-react';
import {safeStorage} from '../utils/storage';
import {pushSupport} from '../utils/pushNotifications';
import {RATE_PUSH_MAX_DAILY} from '../../shared/notifications';
import {useI18n} from '../i18n';

export default function PushNotificationPrompt({enabled, busy, error, onEnable, onOpenSettings}: {
  enabled: boolean; busy: boolean; error: string; onEnable: () => void; onOpenSettings: () => void;
}) {
  const {t, dir, formatNumber} = useI18n();
  const [visible, setVisible] = useState(false);
  const support = pushSupport();
  useEffect(() => {
    const dismissed = Number(safeStorage.getItem('pushPromptDismissed_v4')) || 0;
    if (enabled || support !== 'supported' || safeStorage.getItem('pushEnabled') === 'false'
      || Date.now() - dismissed < 30 * 86400000) return;
    const timer = setTimeout(() => { if (document.visibilityState === 'visible') setVisible(true); }, 30000);
    return () => clearTimeout(timer);
  }, [enabled]);
  const dismiss = () => { safeStorage.setItem('pushPromptDismissed_v4', String(Date.now())); setVisible(false); };
  if (!visible || enabled || safeStorage.getItem('pushEnabled') === 'false') return null;
  return <aside className="push-notice" aria-label={t('secondary.push.deviceNotifications')} dir={dir}>
    <Bell size={22} aria-hidden="true" />
    <div><strong>{t('secondary.push.title')}</strong><p>{t('secondary.push.body', {max: formatNumber(RATE_PUSH_MAX_DAILY)})}</p>
      {error && <p className="settings-notification-error" role="alert">{error}</p>}
      <div className="push-notice-actions"><button type="button" className="push-notice-enable" disabled={busy}
        onClick={onEnable}>
        {busy ? t('secondary.push.enabling') : t('secondary.push.enable')}</button>
        <button type="button" disabled={busy} onClick={() => { dismiss(); onOpenSettings(); }}>{t('secondary.push.preferences')}</button></div></div>
    <button type="button" className="push-notice-close" aria-label={t('secondary.push.dontRemind')} onClick={dismiss}><X size={19} /></button>
  </aside>;
}
