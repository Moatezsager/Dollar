import dotenv from "dotenv";
dotenv.config({ override: true });

import { createServer } from "http";
import { createApp } from "./server/app";
import { initSocketIO, broadcastRatesUpdate } from "./server/socket/socket.service";
import { initCronSchedulers } from "./server/schedulers/cron.scheduler";
import { initBackgroundTasks } from "./server/schedulers/tasks.scheduler";
import { 
  loadBroadcastStateFromStorageAndSupabase 
} from "./server/services/maintenance.service";
import { 
  initializeRatesFromDB, 
  loadLatestRatesFromSupabase,
  logErrorArabic 
} from "./server/services/db.service";
import { loadConfigFromSupabase } from "./server/config";
import { loadRecentBroadcastTimestamps } from "./server/services/social.service";
import { rates } from "./server/state";
import { getWorkerServerUrl } from "./server/services/worker-url";
import { checkAndAlertIfCritical } from "./server/services/alert.service";

// ─── Environment Validation on Bootstrap ───
if (process.env.NODE_ENV === "production") {
  const SECURITY_CHECKS: Array<{ name: string; minLen: number; isCritical: boolean }> = [
    { name: "ADMIN_PASSWORD", minLen: 8, isCritical: true },
    { name: "API_HMAC_SECRET", minLen: 32, isCritical: false },
    { name: "CRON_SECRET", minLen: 16, isCritical: false },
    { name: "WORKER_INTERNAL_SECRET", minLen: 16, isCritical: false },
  ];

  for (const check of SECURITY_CHECKS) {
    const val = process.env[check.name];
    if (!val || val.length < check.minLen) {
      if (check.isCritical) {
        console.warn(`⚠️ [SECURITY WARNING] '${check.name}' is missing or shorter than ${check.minLen} chars. Please configure it in Render environment settings.`);
      } else {
        console.warn(`ℹ️ [CONFIG NOTICE] '${check.name}' is not set. Some features may be unavailable.`);
      }
    }
  }

  if (!getWorkerServerUrl()) {
    console.warn(`⚠️ [CONFIG NOTICE] 'WORKER_SERVER_URL' (or legacy 'WORKER_URL') is not set. Worker jobs, publishing and mutual health checks will not work.`);
  }
}

// ─── Global Error Handlers ───
process.on("unhandledRejection", async (reason, promise) => {
  console.error("Unhandled Rejection at:", promise, "reason:", reason);
  await logErrorArabic(`خطأ غير معالج في السيرفر: ${reason}`, "unhandledRejection", reason instanceof Error ? reason.stack || String(reason) : String(reason));
});

process.on("uncaughtException", async (error) => {
  console.error("Uncaught Exception:", error);
  // Deliver the admin alert before exiting (bounded), otherwise the exit
  // kills the in-flight Telegram request. logErrorArabic then records it;
  // its duplicate alert is suppressed by the alert cooldown signature.
  await Promise.race([
    checkAndAlertIfCritical(error.message, "uncaughtException", { stack: error.stack || "" }).catch(() => {}),
    new Promise(resolve => setTimeout(resolve, 3000)),
  ]);
  await logErrorArabic(`خطأ فادح في السيرفر: ${error.message}`, "uncaughtException", error.stack || "").catch(() => {});
  process.exit(1);
});

// ─── Graceful Shutdown ───
// Web Server is now lightweight — no Telegram or WhatsApp connections to close.
const gracefulShutdown = async () => {
  console.log("[Server] Shutting down gracefully...");
  process.exit(0);
};

process.on("SIGTERM", gracefulShutdown);
process.on("SIGINT", gracefulShutdown);

// ─── Server Startup ───
async function startServer() {
  console.log("==========================================");
  console.log("🚀 Starting Web Server (Visitor-Facing)");
  console.log("   Role: UI, Socket.IO, API, Admin Panel");
  console.log("==========================================");

  // 1. Initial database and configuration loading
  await initializeRatesFromDB();
  await loadConfigFromSupabase();
  await loadBroadcastStateFromStorageAndSupabase();

  // 2. Initialize HTTP server and Socket.IO
  const PORT = Number(process.env.PORT) || 3000;
  const app = await createApp(null as any);
  const server = createServer(app);
  const io = initSocketIO(server);

  // 3. Initialize lightweight background tasks and (no-op) cron schedulers
  initCronSchedulers();
  initBackgroundTasks(PORT);

  // 4. Start listening
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`[Server] ✅ Web Server running on http://localhost:${PORT}`);

    // Load latest rates from Supabase on startup (populated by Worker Server)
    (async () => {
      try {
        await loadLatestRatesFromSupabase();
        await loadRecentBroadcastTimestamps();
        broadcastRatesUpdate(rates);
        console.log("[Startup] ✅ Rates loaded from Supabase and broadcast to Socket.IO clients.");
      } catch (err) {
        console.error("[Startup] Failed to load initial rates from Supabase:", err);
      }
    })();
  });
}

startServer().catch(async (err) => {
  console.error("Failed to start server:", err);
  await Promise.race([
    checkAndAlertIfCritical(`فشل إقلاع خدمة Dollar: ${err?.message || err}`, "uncaughtException startup", { stack: err?.stack || "" }).catch(() => {}),
    new Promise(resolve => setTimeout(resolve, 3000)),
  ]);
  process.exit(1);
});


