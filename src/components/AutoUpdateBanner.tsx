import React, {useEffect, useRef, useState} from 'react';
import {AnimatePresence, motion, useReducedMotion} from 'motion/react';
import {RefreshCw, X} from 'lucide-react';
import {onUpdateAvailable, purgeAllCachesAndReload} from '../utils/autoUpdater';
import {useI18n} from '../i18n';

const UPDATE_DELAY = 3;

export const AutoUpdateBanner: React.FC = () => {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [countdown, setCountdown] = useState(UPDATE_DELAY);
  const [isUpdating, setIsUpdating] = useState(false);
  const updatingRef = useRef(false);
  const reduceMotion = useReducedMotion();
  const {t, dir, formatNumber} = useI18n();

  useEffect(() => {
    const showUpdate = () => setUpdateAvailable(true);
    const unsubscribe = onUpdateAvailable(showUpdate);
    window.addEventListener('dinar:update-available', showUpdate);
    return () => {
      unsubscribe();
      window.removeEventListener('dinar:update-available', showUpdate);
    };
  }, []);

  useEffect(() => {
    if (!updateAvailable || isUpdating) return;
    const timer = setInterval(() => setCountdown(previous => Math.max(0, previous - 1)), 1000);
    return () => clearInterval(timer);
  }, [updateAvailable, isUpdating]);

  const triggerUpdate = async () => {
    if (updatingRef.current) return;
    updatingRef.current = true;
    setIsUpdating(true);
    await purgeAllCachesAndReload();
  };

  useEffect(() => {
    if (updateAvailable && countdown === 0) triggerUpdate();
  }, [updateAvailable, countdown]);

  const dismiss = () => {
    setUpdateAvailable(false);
    setCountdown(UPDATE_DELAY);
  };

  return <AnimatePresence>
    {updateAvailable && <motion.aside
      className="update-notice" dir={dir} aria-labelledby="update-notice-title"
      initial={{opacity: 0, y: reduceMotion ? 0 : 12}}
      animate={{opacity: 1, y: 0}}
      exit={{opacity: 0, y: reduceMotion ? 0 : 8}}
      transition={{duration: reduceMotion ? 0 : 0.18}}
    >
      <div className="update-notice-header">
        <img src="/icon-192.png" alt="" width={38} height={38} />
        <div role="status" aria-atomic="true">
          <h2 id="update-notice-title">{isUpdating ? t('secondary.update.updatingTitle') : t('secondary.update.newTitle')}</h2>
        </div>
        <button type="button" className="update-notice-dismiss" aria-label={t('secondary.update.closeNotice')}
          title={t('secondary.update.closeNotice')} disabled={isUpdating} onClick={dismiss}><X size={19} aria-hidden="true" /></button>
      </div>
      <div className="update-notice-actions">
        <p className="update-notice-countdown">
          {isUpdating ? t('secondary.update.applying') : <>
            <span>{t('secondary.update.autoIn')}</span>
            <span className="update-notice-time"><output aria-live="off">{formatNumber(countdown)}</output><span>{countdown === 1 ? t('secondary.update.second') : t('secondary.update.seconds')}</span></span>
          </>}
        </p>
        <button type="button" className="update-notice-primary" onClick={triggerUpdate} disabled={isUpdating}>
          <RefreshCw size={18} className={isUpdating ? 'update-notice-spinner' : ''} aria-hidden="true" />
          <span>{isUpdating ? t('secondary.update.updating') : t('secondary.update.now')}</span>
        </button>
      </div>
      {!isUpdating && <div className="update-notice-progress" role="progressbar" aria-label={t('secondary.update.remaining')}
        aria-valuemin={0} aria-valuemax={UPDATE_DELAY} aria-valuenow={countdown} aria-valuetext={t('secondary.update.remainingValue', {count: formatNumber(countdown), unit: countdown === 1 ? t('secondary.update.second') : t('secondary.update.seconds')})}>
        <span style={{transform: 'scaleX(' + countdown / UPDATE_DELAY + ')'}} />
      </div>}
    </motion.aside>}
  </AnimatePresence>;
};
