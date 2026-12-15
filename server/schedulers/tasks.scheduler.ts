import { cleanupLocalDatabase, cleanupUserLogs } from "../services/maintenance.service";
import { cleanupCloudRetention } from "../services/retention.service";
import { createPeerMonitor } from "../services/peer-monitor.service";
import { getWorkerServerUrl } from "../services/worker-url";
import { sendCriticalErrorAlert } from "../services/alert.service";

/**
 * [Web Server] Background Tasks — SIMPLIFIED
 *
 * Heavy tasks (scraping, social broadcasting, Telegram/WhatsApp reconnect,
 * memory watchdog, DB cleanup) have been moved to the Worker Server.
 *
 * This module only keeps:
 * 1. Optional Keep-Alive ping for deployments that explicitly need it.
 * 2. Lightweight in-memory log cleanup.
 */

export function initBackgroundTasks(port: number) {
  // Lightweight in-memory log rotation every 15 minutes
  setInterval(cleanupUserLogs, 15 * 60 * 1000);

  // Daily retention: local SQLite plus batched Supabase deletes for tables
  // that only grow (analytics 90d, visitor messages 180d, installs 365d).
  // First run is delayed so startup and price sync are never delayed.
  const runRetention = () => {
    cleanupLocalDatabase();
    cleanupCloudRetention().catch(() => {});
  };
  setTimeout(runRetention, 5 * 60 * 1000);
  setInterval(runRetention, 24 * 60 * 60 * 1000);

  // Mutual health watch: Web checks the Worker every 15 minutes (96 small
  // requests/day) so a fully stopped Worker still alerts the admin.
  const workerMonitor = createPeerMonitor({
    peerName: 'خدمة Worker',
    url: getWorkerServerUrl,
    fetchImpl: fetch,
    alert: (kind, detail) => sendCriticalErrorAlert({
      title: kind === 'down' ? 'تنبيه: خدمة Worker لا ترد' : 'تعافت خدمة Worker',
      context: 'المراقبة المتبادلة',
      severity: kind === 'down' ? 'critical' : 'warning',
      description: detail,
    }),
  });
  const runPeerCheck = () => { workerMonitor.check().catch(() => {}); };
  setTimeout(runPeerCheck, 2 * 60 * 1000);
  setInterval(runPeerCheck, 15 * 60 * 1000);

  // Self-pinging is opt-in because it adds traffic without guaranteeing uptime on Render.
  if (process.env.KEEP_ALIVE_ENABLED === 'true') {
    setInterval(() => {
      const url = `http://127.0.0.1:${port}/api/health`;
      fetch(url, { headers: { 'User-Agent': 'Dollar-Price-Web/1.0' } }).catch(() => {});
    }, 4 * 60 * 1000);
  }

  console.log(`[Tasks] Web Server background tasks initialized (${process.env.KEEP_ALIVE_ENABLED === 'true' ? 'Keep-Alive + ' : ''}Log Cleanup).`);
}

