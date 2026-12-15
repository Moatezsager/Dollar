import express from 'express';
import { requireAdmin, requireWorkerSecret } from '../../middleware/auth';
import { DeviceLogEntry, Rates } from '../../types';

// Admin Sub-routers
import authRouter from './auth.routes';
import messagesRouter from './messages.routes';
import { createAdminConfigRouter } from './config.routes';
import { createAdminRatesRouter } from './rates.routes';
import { createAdminDatabaseRouter } from './database.routes';
import telegramRouter from './telegram.routes';
import aiRouter from './ai.routes';
import whatsappRouter from './whatsapp.routes';
import { createAdminSystemRouter } from './system.routes';
import logsRouter from './logs.routes';
import pushRouter from './push.routes';

export interface AdminRouterDeps {
  io?: any;
  publicApiLimiter?: any;
  getPublicApiLimiter?: () => any;
  getUserLogs: () => DeviceLogEntry[];
  clearUserLogs: () => void;
  getOnlineUsers: () => number;
  apiStats: any;
  broadcastRatesUpdate: (rates: Rates) => void;
  broadcastConfigUpdate: () => void;
  broadcastUserLogs: () => void;
}

export function createAdminRouter(deps: AdminRouterDeps): express.Router {
  const router = express.Router();

  // 1. Auth routes (public within /api/admin context - handles /login)
  router.use('/', authRouter);

  // 2. Authentication Middleware - Protect all subsequent admin endpoints
  router.use(requireAdmin);
  router.use('/weekly-harvest/send-telegram', express.json({ limit: '8mb' }));

  router.use('/', pushRouter);

  // 3. Messages management
  router.use('/', messagesRouter);

  // 4. Configuration & API Settings
  router.use('/', createAdminConfigRouter({
    apiStats: deps.apiStats,
    publicApiLimiter: deps.publicApiLimiter,
    getPublicApiLimiter: deps.getPublicApiLimiter,
    getUserLogs: deps.getUserLogs,
    clearUserLogs: deps.clearUserLogs,
    broadcastRatesUpdate: deps.broadcastRatesUpdate,
    broadcastConfigUpdate: deps.broadcastConfigUpdate,
    broadcastUserLogs: deps.broadcastUserLogs,
  }));

  // 5. Rates & Scraper endpoints
  router.use('/', createAdminRatesRouter({
    broadcastRatesUpdate: deps.broadcastRatesUpdate,
  }));

  // 6. Database & Records management
  router.use('/', createAdminDatabaseRouter({
    broadcastRatesUpdate: deps.broadcastRatesUpdate,
    clearUserLogs: deps.clearUserLogs,
  }));

  // 7. Telegram & Social broadcast
  router.use('/', telegramRouter);

  // 8. AI Market Analysis
  router.use('/', aiRouter);

  // 9. WhatsApp management
  router.use('/', whatsappRouter);

  // 10. System, diagnostics, analytics & reports
  router.use('/', createAdminSystemRouter({
    io: deps.io,
    getOnlineUsers: deps.getOnlineUsers,
    apiStats: deps.apiStats,
    getUserLogs: deps.getUserLogs,
  }));

  // 11. Error logs & Broadcast logs
  router.use('/', logsRouter);

  return router;
}

export default createAdminRouter;

/**
 * Same visitor-data sections (messages, push, logs, analytics/report) for the
 * Worker dashboard, guarded by the internal secret instead of the admin token.
 * Data and sending stay in Web; Worker only displays and requests.
 */
export function createInternalAdminRouter(deps: AdminRouterDeps): express.Router {
  const router = express.Router();
  router.use(requireWorkerSecret);
  router.use('/weekly-harvest/send-telegram', express.json({ limit: '8mb' }));
  router.use('/', pushRouter);
  router.use('/', messagesRouter);
  router.use('/', logsRouter);
  // Price records / recent changes: correction stays in Web so history_update
  // broadcasting and record rules keep a single owner.
  router.use('/', createAdminDatabaseRouter({
    broadcastRatesUpdate: deps.broadcastRatesUpdate,
    clearUserLogs: deps.clearUserLogs,
  }));
  router.use('/', createAdminSystemRouter({
    io: deps.io,
    getOnlineUsers: deps.getOnlineUsers,
    apiStats: deps.apiStats,
    getUserLogs: deps.getUserLogs,
  }));
  // Weekly harvest dispatch, bot status/tests, extraction/manual save and
  // developer-API policy. The Worker proxy allowlist decides which of these
  // paths its dashboard may actually reach; config/refresh/broadcast stay out.
  router.use('/', telegramRouter);
  router.use('/', createAdminRatesRouter({
    broadcastRatesUpdate: deps.broadcastRatesUpdate,
  }));
  router.use('/', createAdminConfigRouter({
    apiStats: deps.apiStats,
    publicApiLimiter: deps.publicApiLimiter,
    getPublicApiLimiter: deps.getPublicApiLimiter,
    getUserLogs: deps.getUserLogs,
    clearUserLogs: deps.clearUserLogs,
    broadcastRatesUpdate: deps.broadcastRatesUpdate,
    broadcastConfigUpdate: deps.broadcastConfigUpdate,
    broadcastUserLogs: deps.broadcastUserLogs,
  }));
  return router;
}
