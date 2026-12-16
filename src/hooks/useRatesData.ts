import { useState, useEffect, useRef } from "react";
import { io } from "socket.io-client";
import { Rates, HistoryPoint, AppStatus, ToastItem } from "../types/rates";
import { safeStorage, getOrCreateDeviceId } from "../utils/storage";
import { decodeData } from "../utils/security";
import { processIncomingVersion } from "../utils/autoUpdater";
import { logErrorToServer } from "../utils/logger";
import { enablePush, disablePush, syncPushSubscription } from "../utils/pushNotifications";
import { DEFAULT_PRICE_THRESHOLD, IN_APP_DIGEST_INTERVAL, priceChanges, isQuietTime } from "../../shared/notifications";
import { useI18n } from "../i18n";
import { libyaDayKey, mergeHistoryPoints, retainedHistoryDay } from '../utils/rateHistory';

interface UseRatesDataOptions {
  playNotificationSound?: (type: 'up' | 'down') => void;
}

export function useRatesData(options?: UseRatesDataOptions) {
  const { t, itemName } = useI18n();
  const [rates, setRates] = useState<Rates | null>(null);
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastFetchTime, setLastFetchTime] = useState<Date | null>(null);
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  // Live socket connections (tabs included), as reported by the server.
  // Null until the first report and after a disconnect: showing a made-up
  // 1 before connecting, or a stale count while offline, is a false reading.
  const [onlineCount, setOnlineCount] = useState<number | null>(null);
  const [appStatus, setAppStatus] = useState<AppStatus | null>(null);
  const [configTerms, setConfigTerms] = useState<any[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [notificationThreshold, setNotificationThreshold] = useState(() => {
    const saved = Number(safeStorage.getItem('notificationThreshold'));
    return saved >= 0.001 && saved <= 0.1 ? saved : DEFAULT_PRICE_THRESHOLD;
  });
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [notificationBusy, setNotificationBusy] = useState(false);
  const [notificationError, setNotificationError] = useState('');
  const [inAppNotifications, setInAppNotifications] = useState(() => safeStorage.getItem('inAppNotifications') !== 'false');
  const inAppRef = useRef(inAppNotifications);
  const notificationBaseline = useRef<Rates | null>(null);
  const digestSnapshot = useRef<Rates | null>(null);
  const digestTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ratesRef = useRef<Rates | null>(null);
  const historyRef = useRef<HistoryPoint[]>([]);
  const socketRevisionRef = useRef(0);
  const historyRevisionRef = useRef(0);
  const liveHistoryRef = useRef<{ revision: number; point: HistoryPoint }[]>([]);
  const thresholdRef = useRef<number>(notificationThreshold);
  const configTermsRef = useRef<any[]>([]);

  useEffect(() => {
    ratesRef.current = rates;
  }, [rates]);
  useEffect(() => {
    historyRef.current = history;
  }, [history]);

  const applyRates = (next: Rates) => {
    if (!next || !next.parallel || !next.official ||
        typeof next.parallel !== 'object' || Array.isArray(next.parallel) ||
        typeof next.official !== 'object' || Array.isArray(next.official) ||
        !Object.values({ ...next.parallel, ...next.official }).every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0) ||
        !Number.isFinite(Date.parse(next.lastUpdated)) ||
        // A future-dated snapshot would block every real update until it passes.
        Date.parse(next.lastUpdated) > Date.now() + 5 * 60 * 1000) return false;
    const currentTime = Date.parse(ratesRef.current?.lastUpdated || '');
    if (Date.parse(next.lastUpdated) < currentTime) return false;
    ratesRef.current = next;
    setRates(next);
    setLastFetchTime(new Date());
    safeStorage.setItem('lyd_rates', JSON.stringify(next));
    return true;
  };

  const applyHistory = (next: HistoryPoint[]) => {
    const firstDay = retainedHistoryDay();
    const valid = next.filter(point => {
      const time = Date.parse(point?.time);
      return Number.isFinite(time) && libyaDayKey(time) >= firstDay && time <= Date.now() + 60000;
    }).map(point => ({ ...point, time: new Date(Date.parse(point.time)).toISOString() }));
    const ordered = mergeHistoryPoints(valid);
    historyRef.current = ordered;
    setHistory(ordered);
    safeStorage.setItem('lyd_history', JSON.stringify(ordered));
  };
  const appendRateHistory = (next: Rates, previous: Rates | null) => {
    // A full socket snapshot carries both markets; only changed markets are new live observations.
    const observedCodes = (market: 'parallel' | 'official') => Object.keys(next[market])
      .some(code => next[market][code] !== previous?.[market]?.[code]) ? Object.keys(next[market]) : [];
    const point: HistoryPoint = {
      time: next.lastUpdated,
      usdParallel: next.parallel.USD || 0,
      usdOfficial: next.official.USD || 0,
      ratesParallel: { ...next.parallel },
      ratesOfficial: { ...next.official },
      ...(previous ? { observed: { parallel: observedCodes('parallel'), official: observedCodes('official') } } : {}),
    };
    applyHistory([...historyRef.current, point]);
  };

  useEffect(() => {
    configTermsRef.current = configTerms;
  }, [configTerms]);

  useEffect(() => {
    thresholdRef.current = notificationThreshold;
  }, [notificationThreshold]);

  const addToast = (title: string, body: string, type: 'up' | 'down' | 'info') => {
    const id = Math.random().toString(36).substring(2, 9);
    setToasts(prev => [...prev.slice(-2), { id, title, body, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 5000);
  };

  const removeToast = (id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  };

  useEffect(() => {
    inAppRef.current = inAppNotifications;
    safeStorage.setItem('inAppNotifications', String(inAppNotifications));
  }, [inAppNotifications]);

  useEffect(() => {
    safeStorage.setItem('notificationThreshold', String(notificationThreshold));
  }, [notificationThreshold]);

  useEffect(() => {
    let active = true;
    syncPushSubscription().then(enabled => { if (active) setNotificationsEnabled(enabled); }).catch(() => {
      if (active) setNotificationError(t('hook.notifSyncError'));
    });
    const checkPermission = () => {
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') setNotificationsEnabled(false);
    };
    window.addEventListener('focus', checkPermission);
    return () => {
      active = false;
      window.removeEventListener('focus', checkPermission);
      if (digestTimer.current) clearTimeout(digestTimer.current);
      digestTimer.current = null;
    };
  }, []);

  const queuePriceDigest = (previous: Rates | null, next: Rates) => {
    if (!previous || Date.parse(next.lastUpdated) < Date.parse(previous.lastUpdated)) return;
    notificationBaseline.current ||= previous;
    if (!inAppRef.current || document.visibilityState !== 'visible') {
      notificationBaseline.current = next;
      digestSnapshot.current = null;
      return;
    }
    digestSnapshot.current = next;
    if (!priceChanges(notificationBaseline.current, next, thresholdRef.current, configTermsRef.current).length || digestTimer.current) return;
    const lastDigest = Number(safeStorage.getItem('last_inapp_digest')) || 0;
    digestTimer.current = setTimeout(() => {
      digestTimer.current = null;
      const snapshot = digestSnapshot.current, baseline = notificationBaseline.current;
      if (!snapshot || !baseline) return;
      const changes = priceChanges(baseline, snapshot, thresholdRef.current, configTermsRef.current);
      notificationBaseline.current = snapshot;
      digestSnapshot.current = null;
      if (!changes.length || !inAppRef.current || document.visibilityState !== 'visible') return;
      if (Date.now() - (Number(safeStorage.getItem('last_inapp_digest')) || 0) < IN_APP_DIGEST_INTERVAL) return;
      const body = changes.slice(0, 3).map(c => `${itemName(c.code, c.name)} ${t(c.market === 'official' ? 'hook.official' : 'hook.parallel')}: ${c.newPrice.toFixed(c.market === 'official' ? 4 : 2)} ${t('common.lyd')}`).join(' · ')
        + (changes.length > 3 ? ` · ${t('hook.digestMore', { count: changes.length - 3 })}` : '');
      addToast(t('hook.digestTitle'), body, 'info');
      safeStorage.setItem('last_inapp_digest', String(Date.now()));
      if (!isQuietTime()) options?.playNotificationSound?.(changes[0].newPrice > changes[0].oldPrice ? 'up' : 'down');
    }, Math.max(10000, IN_APP_DIGEST_INTERVAL - (Date.now() - lastDigest)));
  };

  const fetchConfig = async () => {
    try {
      const response = await fetch(`/api/config?t=${Date.now()}`);
      if (!response.ok) return;
      const contentType = response.headers.get("content-type");
      if (!contentType || !contentType.includes("application/json")) return;
      const data = await response.json();
      if (data && data.terms) {
        setConfigTerms(data.terms);
      }
    } catch (error) {
      console.error("Failed to fetch config:", error);
      logErrorToServer(error, "useRatesData: fetchConfig");
    }
  };

  const fetchData = async (forceRefresh = false) => {
    const socketRevision = socketRevisionRef.current;
    const historyRevision = historyRevisionRef.current;
    setIsRefreshing(true);
    try {
      if (forceRefresh) {
        await fetchConfig();
      }
      // Light mode for weak networks / data saver: prices first, the heavy
      // history payload waits for a manual refresh or a better connection.
      const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
      const lightMode = !forceRefresh && !!connection &&
        (connection.saveData === true || connection.effectiveType === 'slow-2g' || connection.effectiveType === '2g');
      const [ratesResult, historyResult] = await Promise.allSettled([
        fetch(forceRefresh ? "/api/rates?refresh=true" : "/api/rates", { cache: 'no-store', signal: AbortSignal.timeout(30000) }),
        lightMode
          ? Promise.reject(new Error('history deferred on weak network'))
          : fetch("/api/history", { cache: 'no-store', signal: AbortSignal.timeout(30000) }),
      ]);
      
      const historyRes = historyResult.status === 'fulfilled' ? historyResult.value : null;
      const historyJson = historyRes?.ok && historyRes.headers.get('content-type')?.includes('application/json')
        ? await historyRes.json().catch(() => null) : null;
      const newHistory = typeof historyJson === 'string' ? decodeData(historyJson) : historyJson;
      // A stale HTTP price snapshot must not discard valid historical rows or newer socket prices.
      const validHistory = Array.isArray(newHistory) && newHistory.every(point => Number.isFinite(Date.parse(point?.time)));
      if (validHistory && historyRevision === historyRevisionRef.current) {
        // Replace deleted/corrected cached rows, retaining only live arrivals after this request began.
        applyHistory([...newHistory, ...liveHistoryRef.current.filter(item => item.revision > socketRevision).map(item => item.point)]);
      }
      if (ratesResult.status === 'rejected') throw ratesResult.reason;
      const ratesRes = ratesResult.value;

      if (!ratesRes.ok) {
        if (ratesRes.status === 502) return;
        throw new Error("Network response was not ok");
      }

      const ratesContentType = ratesRes.headers.get("content-type");

      if (!ratesContentType?.includes("application/json")) {
        return;
      }

      const ratesJson = await ratesRes.json();
      
      const newRates: Rates | null = typeof ratesJson === 'string' ? decodeData(ratesJson) : ratesJson;
      
      if (!newRates) {
        console.error("Failed to decode rates or history");
        setIsRefreshing(false);
        return;
      }
      
      const currentRates = ratesRef.current;
      if (currentRates && (
        Date.parse(newRates.lastUpdated) < Date.parse(currentRates.lastUpdated) ||
        (socketRevision !== socketRevisionRef.current && Date.parse(newRates.lastUpdated) <= Date.parse(currentRates.lastUpdated))
      )) return;

      if (!applyRates(newRates)) return;
      queuePriceDigest(currentRates, newRates);
      if (!validHistory && historyRevision === historyRevisionRef.current) appendRateHistory(newRates, currentRates);

      // Fetch status
      try {
        const statusRes = await fetch("/api/status");
        if (statusRes.ok) {
          const contentType = statusRes.headers.get("content-type");
          if (contentType && contentType.includes("application/json")) {
            const statusData = await statusRes.json();
            setAppStatus(statusData);
          }
        }
      } catch (err) {
        logErrorToServer(err, "useRatesData: fetchStatus");
      }


    } catch (error) {
      const errName = error && typeof error === 'object' ? (error as any).name : '';
      const errMsg = error && typeof error === 'object' ? (error as any).message : '';
      
      if (error instanceof TypeError && errMsg === "Failed to fetch") {
        console.warn("Server might be restarting or network is down...");
      } else if (errName === 'AbortError' || errName === 'TimeoutError' || (typeof errMsg === 'string' && errMsg.includes('signal timed out'))) {
        console.warn("Fetch request timed out");
      } else {
        const isNetworkError = typeof errMsg === 'string' && errMsg.includes("Network response was not ok");
        if (!isNetworkError) {
          console.error("Failed to fetch data:", error);
          logErrorToServer(error, "useRatesData: fetchData");
        }
        if (forceRefresh) {
          addToast(t('hook.updateError'), t('hook.serverError'), "info");
        }
      }
    } finally {
      setLoading(false);
      setIsRefreshing(false);
    }
  };

  const requestNotificationPermission = async () => {
    setNotificationBusy(true);
    setNotificationError('');
    try {
      await enablePush();
      setNotificationsEnabled(true);
    } catch (error: any) { setNotificationError(t('hook.notifEnableError')); }
    finally { setNotificationBusy(false); }
  };

  const stopNotifications = async () => {
    setNotificationBusy(true);
    setNotificationError('');
    try { await disablePush(); setNotificationsEnabled(false); }
    catch (error: any) {
      if (safeStorage.getItem('pushEnabled') === 'false') setNotificationsEnabled(false);
      setNotificationError(t('hook.notifDisableError'));
    } finally { setNotificationBusy(false); }
  };

  // Socket.io Real-time connection
  useEffect(() => {
    let socket: any = null;
    let hasConnected = false;
    const allowTracking = navigator.doNotTrack !== '1' && !(navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl;
    let deviceHints: Promise<{ model?: string; platformVersion?: string }> | undefined;
    const currentPage = () => (window as Window & { __visitorPage?: string }).__visitorPage || '/';
    const onVisitorPage = (event: Event) => {
      if (!allowTracking || !socket?.connected) return;
      const page = (event as CustomEvent<string>).detail;
      if (typeof page === 'string') socket.emit('visitor_page', { page });
    };
    window.addEventListener('visitor-page', onVisitorPage);

    const connect = () => {
      try {
        // One stable first-party device identity shared by the socket log
        // and page analytics (see getOrCreateDeviceId). DNT/GPC: nothing
        // is read, written or sent.
        const deviceId = allowTracking ? getOrCreateDeviceId() : null;
        socket = io('/', {
          query: deviceId ? { deviceId } : {},
          auth: { tracking: allowTracking },
          transports: ['polling', 'websocket'],
          reconnectionAttempts: Infinity,
          reconnectionDelay: 2000,
          reconnectionDelayMax: 10000,
          timeout: 15000
        });
        socket.on('visitor_details_request', () => {
          if (!allowTracking) return;
          const uaData = (navigator as Navigator & { userAgentData?: {
            getHighEntropyValues?: (keys: string[]) => Promise<{ model?: string; platformVersion?: string }>
          } }).userAgentData;
          deviceHints ||= uaData?.getHighEntropyValues
            ? Promise.resolve().then(() => uaData.getHighEntropyValues!(['model', 'platformVersion'])).catch(() => ({}))
            : Promise.resolve({});
          void deviceHints.then(hints => {
            if (!socket?.connected) return;
            socket.emit('visitor_device', {
              model: hints.model,
              platformVersion: hints.platformVersion,
              screenWidth: Math.round(window.screen?.width || 0),
              screenHeight: Math.round(window.screen?.height || 0),
              language: navigator.language || '',
              page: currentPage()
            });
          });
        });
        socket.on('connect', () => {
          if (hasConnected) fetchData().catch(() => {});
          hasConnected = true;
        });

        socket.on('online_count', (data: any) => {
          if (Number.isInteger(data?.count) && data.count >= 0) setOnlineCount(data.count);
        });
        socket.on('disconnect', () => setOnlineCount(null));

        socket.on('rates_update', (data: any) => {
          const decodedRates = decodeData<Rates>(data?.rates);
          if (!decodedRates) return;

          const currentRates = ratesRef.current;
          if (!applyRates(decodedRates)) return;
          queuePriceDigest(currentRates, decodedRates);
          socketRevisionRef.current++;
          appendRateHistory(decodedRates, currentRates);
          const point = historyRef.current.find(item => Date.parse(item.time) === Date.parse(decodedRates.lastUpdated));
          if (point) liveHistoryRef.current = [...liveHistoryRef.current.slice(-119), { revision: socketRevisionRef.current, point }];
          setLoading(false);
        });
        socket.on('history_update', (data: any) => {
          const corrected = typeof data?.history === 'string' ? decodeData<HistoryPoint[]>(data.history) : data?.history;
          const readStartedAt = Date.parse(data?.readStartedAt);
          if (!Number.isFinite(readStartedAt) || !Array.isArray(corrected) || !corrected.every(point => Number.isFinite(Date.parse(point?.time)))) return;
          historyRevisionRef.current++;
          socketRevisionRef.current++;
          liveHistoryRef.current = liveHistoryRef.current.filter(item => Date.parse(item.point.time) > readStartedAt);
          applyHistory([...corrected, ...liveHistoryRef.current.map(item => item.point)]);
        });
        socket.on('config_update', (data: any) => {
          if (Array.isArray(data?.config?.terms)) setConfigTerms(data.config.terms);
        });

        socket.on('app_version', (data: any) => {
          if (data?.version) {
            processIncomingVersion(data.version);
          }
        });

        socket.on('connect_error', (err: any) => {
          console.warn('Socket.io connection notice (polling fallback active):', err?.message || err);
        });
      } catch (err) {
        console.warn('Socket.io initialization notice:', err);
      }
    };

    connect();

    // Online count arrives over the socket: the server sends it to each
    // socket on connect and broadcasts changes. (A former 30-second poll
    // of /api/stats/active hit a route that does not exist.)
    return () => {
      window.removeEventListener('visitor-page', onVisitorPage);
      if (socket) {
        socket.removeAllListeners();
        socket.disconnect();
      }
    };
  }, []);

  // Online / offline and cache load
  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    
    try {
      const savedRates = safeStorage.getItem('lyd_rates');
      const savedHistory = safeStorage.getItem('lyd_history');
      if (savedRates) applyRates(JSON.parse(savedRates));
      if (savedHistory) {
        const parsedHistory = JSON.parse(savedHistory);
        if (Array.isArray(parsedHistory)) applyHistory(parsedHistory);
      }
    } catch (err) {
      console.warn("Storage not available:", err);
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Initial fetch
  useEffect(() => {
    fetchConfig().catch(() => {});
    fetchData().catch(() => {});
  }, []);

  return {
    rates,
    setRates,
    history,
    setHistory,
    configTerms,
    loading,
    isRefreshing,
    lastFetchTime,
    isOffline,
    onlineCount,
    appStatus,
    toasts,
    addToast,
    removeToast,
    notificationsEnabled,
    notificationBusy,
    notificationError,
    inAppNotifications,
    setInAppNotifications,
    stopNotifications,
    notificationThreshold,
    setNotificationThreshold,
    requestNotificationPermission,
    fetchData,
    fetchConfig,
  };
}
