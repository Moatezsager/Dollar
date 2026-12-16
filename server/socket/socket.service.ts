import { Server as SocketIOServer } from 'socket.io';
import { Server as HttpServer } from 'http';
import { appConfig } from '../config';
import { userLogs } from '../services/maintenance.service';
import { getAppBuildSignature, serverStartTime } from '../utils/version';
import { obfuscateData } from '../utils/helpers';
import { DeviceLogEntry, Rates } from '../types';
import { applyVisitorPage, describeVisitor, locateVisitor, mergeVisitorLogs, normalizeVisitorPage, visitorIp } from '../services/visitor-details.service';
import { rates } from '../state';
import { queueRatePush } from '../services/push.service';

let ioInstance: SocketIOServer | null = null;
let onlineUsers = 0;
let lastBroadcastedOnlineCount = -1;
let onlineCountDebounceTimer: NodeJS.Timeout | null = null;
let lastBroadcastedRatesSignature = '';

const activeDeviceSockets = new Map<string, Set<string>>(); // deviceKey -> socketIds

export function getIO(): SocketIOServer | null {
  return ioInstance;
}

export function getOnlineUsers(): number {
  return onlineUsers;
}

/**
 * Throttled broadcast for online users count to prevent burst flooding
 */
export function broadcastOnlineCount(immediate: boolean = false) {
  if (!ioInstance) return;

  const doEmit = () => {
    if (onlineUsers !== lastBroadcastedOnlineCount && ioInstance) {
      lastBroadcastedOnlineCount = onlineUsers;
      ioInstance.emit('online_count', { count: onlineUsers });
    }
  };

  if (immediate) {
    if (onlineCountDebounceTimer) {
      clearTimeout(onlineCountDebounceTimer);
      onlineCountDebounceTimer = null;
    }
    doEmit();
    return;
  }

  if (!onlineCountDebounceTimer) {
    onlineCountDebounceTimer = setTimeout(() => {
      onlineCountDebounceTimer = null;
      doEmit();
    }, 2000); // 2-second debounce window
  }
}

/**
 * Visitor logs are read through the internal admin link; there is no admin
 * Socket.IO room anymore. Kept as a no-op for existing internal callers.
 */
export function broadcastUserLogs() {}

export function broadcastConfigUpdate() {
  // Public sockets only ever receive extraction terms, never full config.
  if (ioInstance) ioInstance.emit('config_update', { config: { terms: appConfig.terms } });
}

/**
 * Broadcast rates update only when price or update timestamp actually changed
 */
export function broadcastRatesUpdate(updatedRates: Rates) {
  if (!ioInstance || !updatedRates) return;

  // Fast signature check to eliminate duplicate / no-op broadcasts
  const sig = JSON.stringify({
    o: updatedRates.official,
    p: updatedRates.parallel,
    u: updatedRates.lastUpdated
  });

  if (sig === lastBroadcastedRatesSignature) {
    return; // Rates identical to last broadcast, skip redundant network bandwidth
  }

  lastBroadcastedRatesSignature = sig;
  ioInstance.emit('rates_update', { rates: obfuscateData(updatedRates) });
  queueRatePush(updatedRates);
}

export function initSocketIO(server: HttpServer): SocketIOServer {
  const io = new SocketIOServer(server, {
    cors: {
      origin: process.env.ALLOWED_ORIGIN || "https://dollar-price-qp14.onrender.com",
      methods: ["GET", "POST"]
    },
    // Standard optimized heartbeat intervals (60% bandwidth reduction over 10s ping)
    pingInterval: 25000,
    pingTimeout: 20000,
    connectTimeout: 10000,
    httpCompression: true,
    perMessageDeflate: {
      threshold: 1024 // Only compress payloads larger than 1KB
    },
    transports: ['polling', 'websocket'],
    allowUpgrades: true
  });

  ioInstance = io;

  io.on('connection', (socket: any) => {
    const req = socket.request;
    onlineUsers++;
    // The new socket gets the count immediately; the debounced broadcast
    // alone could skip it when join/leave net out inside one window.
    socket.emit('online_count', { count: onlineUsers });
    broadcastOnlineCount();

    // Send current app build signature to client for smart auto-updater
    try {
      socket.emit('app_version', {
        version: getAppBuildSignature(),
        serverStartTime: serverStartTime.getTime()
      });
    } catch (e) {}

    // Immediately push latest rates over socket for sub-second real-time render
    try {
      if (rates && rates.lastUpdated) {
        socket.emit('rates_update', { rates: obfuscateData(rates) });
      }
    } catch (e) {}

    const ip = visitorIp(req.headers, req.socket?.remoteAddress);
    const ua = String(req.headers['user-agent'] || '').slice(0, 500);
    const suppliedId = socket.handshake?.query?.deviceId;
    // Only a validated, client-persisted deviceId identifies a device.
    // Connections without one (storage blocked, legacy client, raw socket)
    // still get live prices and count as online, but never create a device
    // record: keying them by the ephemeral socket.id made every reconnect
    // a new duplicate card for the same device.
    const clientDeviceId = typeof suppliedId === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(suppliedId) ? suppliedId : null;
    const trackingAllowed = () => appConfig.enableUserTracking && socket.handshake.auth?.tracking !== false &&
      req.headers.dnt !== '1' && req.headers['sec-gpc'] !== '1';

    const deviceKey = clientDeviceId || socket.id;
    const wasOnline = (activeDeviceSockets.get(deviceKey)?.size || 0) > 0;
    if (!activeDeviceSockets.has(deviceKey)) activeDeviceSockets.set(deviceKey, new Set());
    activeDeviceSockets.get(deviceKey)!.add(socket.id);

    if (clientDeviceId && trackingAllowed()) {
      const details = describeVisitor(ua, req.headers);
      const nowIso = new Date().toISOString();
      // Write-time dedupe: collapse any duplicate records for this device
      // (however they accumulated) into one before updating it.
      const merged = mergeVisitorLogs(userLogs);
      if (merged.length !== userLogs.length) userLogs.splice(0, userLogs.length, ...merged);
      let visitorLog = userLogs.find(log => log.deviceId === clientDeviceId);
      const previousActive = Date.parse(visitorLog?.last_active || visitorLog?.timestamp || '');
      const ipChanged = !!visitorLog && visitorLog.ip !== ip;
      if (!visitorLog) {
        visitorLog = {
          id: clientDeviceId,
          deviceId: clientDeviceId,
          ip,
          userAgent: ua,
          timestamp: nowIso,
          last_active: nowIso,
          firstVisit: nowIso,
          lastVisit: nowIso,
          visits: 0,
          connections: 0,
          pageViews: 0,
          currentPage: null,
          pages: [],
          screenWidth: null,
          screenHeight: null,
          ...details,
          isOnline: true,
          location: 'جاري التحديد...'
        };
        userLogs.unshift(visitorLog);
        // Bounded snapshot: evict oldest offline records only. An online
        // record is never evicted to make room — that deleted live devices
        // (and reset their counters on reconnect) whenever more than 200
        // devices were connected at once; the snapshot simply exceeds the
        // cap while that many devices are actually online.
        while (userLogs.length > 200) {
          const evict = [...userLogs].reverse().findIndex(log => !log.isOnline && log !== visitorLog);
          if (evict === -1) break;
          userLogs.splice(userLogs.length - 1 - evict, 1);
        }
      } else {
        userLogs.splice(userLogs.indexOf(visitorLog), 1);
        userLogs.unshift(visitorLog);
        const knownModel = visitorLog.deviceModel;
        const knownModelSource = visitorLog.modelSource;
        Object.assign(visitorLog, details);
        // A browser-reported model survives reconnects whose reduced UA
        // cannot name the device again.
        if (!visitorLog.deviceModel && knownModel) {
          visitorLog.deviceModel = knownModel;
          visitorLog.deviceName = knownModel;
          visitorLog.modelSource = knownModelSource;
        }
        visitorLog.ip = ip;
        visitorLog.userAgent = ua;
        if (!visitorLog.firstVisit) visitorLog.firstVisit = visitorLog.timestamp || nowIso;
      }
      visitorLog.timestamp = nowIso;
      visitorLog.last_active = nowIso;
      visitorLog.isOnline = true;
      visitorLog.activeSockets = activeDeviceSockets.get(deviceKey)!.size;
      visitorLog.connections = (visitorLog.connections ?? visitorLog.visits ?? 0) + 1;
      // A visit is a new session: first ever, or back after 30+ minutes
      // with no live socket. Tabs and reconnects only add connections.
      if (!wasOnline && (!Number.isFinite(previousActive) || Date.now() - previousActive > 30 * 60000)) {
        visitorLog.visits = (visitorLog.visits || 0) + 1;
        visitorLog.lastVisit = nowIso;
      }
      if (!visitorLog.lastVisit) visitorLog.lastVisit = visitorLog.firstVisit || nowIso;
      if (details.deviceType === 'Bot') {
        visitorLog.location = 'غير متاح';
        visitorLog.locationStatus = 'unavailable';
        visitorLog.locationAccuracy = 'unavailable';
      } else if (ipChanged || visitorLog.locationStatus !== 'approximate') {
        // Keep the previous honest label while retrying the same address;
        // flipping to "pending" on every reconnect made the reading look
        // unstable even when nothing had changed.
        if (ipChanged || !visitorLog.locationStatus) {
          visitorLog.location = 'جاري التحديد...';
          visitorLog.locationStatus = 'pending';
          visitorLog.locationAccuracy = 'pending';
        }
        // The edge country header is only trusted when the IP itself came
        // from the trusted edge path, not from a direct public peer.
        void locateVisitor(ip, ip !== String(req.socket?.remoteAddress || '').replace(/^::ffff:/i, '')
          ? req.headers['cf-ipcountry'] : undefined).then(location => {
          if (!trackingAllowed() || !userLogs.includes(visitorLog) || visitorLog.ip !== ip) return;
          Object.assign(visitorLog, location);
          broadcastUserLogs();
        });
      }
      broadcastUserLogs();

      // One details report per connection: model/platform from Client
      // Hints when the browser offers them, plus screen, language and the
      // page the visitor is on. All values are validated browser claims.
      socket.once('visitor_device', (data: unknown) => {
        if (!trackingAllowed() || !userLogs.includes(visitorLog)) return;
        const claim = (data || {}) as Record<string, unknown>;
        const model = claim.model;
        if (typeof model === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9 ._()+-]{1,79}$/.test(model) && model !== 'Unknown') {
          visitorLog.deviceModel = model.trim();
          visitorLog.deviceName = visitorLog.deviceVendor
            ? `${visitorLog.deviceVendor} ${model.trim()}` : model.trim();
          visitorLog.modelSource = 'browser';
        }
        const platformVersion = claim.platformVersion;
        if (typeof platformVersion === 'string' && /^\d+(\.\d+){0,3}$/.test(platformVersion)) {
          if (visitorLog.osName === 'Android') {
            visitorLog.osVersion = platformVersion.replace(/(\.0)+$/, '');
            visitorLog.os = `Android ${visitorLog.osVersion}`;
          } else if (visitorLog.osName === 'Windows') {
            visitorLog.osVersion = Number(platformVersion.split('.')[0]) >= 13 ? '11' : '10';
            visitorLog.os = `Windows ${visitorLog.osVersion}`;
          }
        }
        const dimension = (value: unknown) =>
          Number.isInteger(value) && (value as number) >= 200 && (value as number) <= 10000 ? value as number : null;
        const width = dimension(claim.screenWidth), height = dimension(claim.screenHeight);
        if (width && height) { visitorLog.screenWidth = width; visitorLog.screenHeight = height; }
        if (typeof claim.language === 'string' && /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(claim.language)) {
          visitorLog.language = claim.language;
        }
        const page = normalizeVisitorPage(claim.page);
        if (page) applyVisitorPage(visitorLog, page, new Date().toISOString());
        broadcastUserLogs();
      });
      socket.emit('visitor_details_request');
      // SPA page changes after connect (known public paths only).
      // Throttled per socket: alternating pages in a loop must not inflate
      // pageViews or keep a record alive forever.
      let lastPageAt = 0;
      socket.on('visitor_page', (data: unknown) => {
        if (!trackingAllowed() || !userLogs.includes(visitorLog)) return;
        const nowMs = Date.now();
        if (nowMs - lastPageAt < 1000) return;
        const page = normalizeVisitorPage((data as { page?: unknown })?.page);
        if (page && page !== visitorLog.currentPage) {
          lastPageAt = nowMs;
          applyVisitorPage(visitorLog, page, new Date().toISOString());
          broadcastUserLogs();
        }
      });
    }

    socket.on("disconnect", () => {
      onlineUsers = Math.max(0, onlineUsers - 1);
      broadcastOnlineCount();

      const sockets = activeDeviceSockets.get(deviceKey);
      if (sockets) {
        sockets.delete(socket.id);
        const log = clientDeviceId ? userLogs.find(l => l.deviceId === clientDeviceId) : undefined;
        if (log) {
          log.activeSockets = sockets.size;
          log.last_active = new Date().toISOString();
          if (sockets.size === 0) log.isOnline = false;
          broadcastUserLogs();
        }
        if (sockets.size === 0) activeDeviceSockets.delete(deviceKey);
      }
    });
  });

  return io;
}
