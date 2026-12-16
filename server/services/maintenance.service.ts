import { db, supabase, supabaseAnonKey } from "../db";
import { lastBroadcastState } from "./social.service";
import { cleanupOldBroadcastLogs } from "./broadcastLog.service";
import { clearDbCache, cleanupOldData } from "./db.service";
import { DeviceLogEntry } from "../types";
import { mergeVisitorLogs } from "./visitor-details.service";

export let userLogs: DeviceLogEntry[] = [];

export function getUserLogs(): DeviceLogEntry[] {
  // Read-time dedupe, in place so the socket layer keeps the same array:
  // one card per deviceId however duplicates accumulated.
  const merged = mergeVisitorLogs(userLogs);
  if (merged.length !== userLogs.length) userLogs.splice(0, userLogs.length, ...merged);
  return userLogs;
}

export function setUserLogs(logs: DeviceLogEntry[]): void {
  // Mutate in place: the socket layer holds this array, and rebinding the
  // export would leave it writing to an orphaned copy nobody reads.
  userLogs.splice(0, userLogs.length, ...logs);
}

export function clearUserLogs(): void {
  userLogs.splice(0, userLogs.length);
}

export const monitorMemory = () => {
  const mem = process.memoryUsage();
  const heapUsedMB = Math.round(mem.heapUsed / 1024 / 1024);
  const rssMB = Math.round(mem.rss / 1024 / 1024);

  console.log(`[Watchdog] Memory Check: Heap=${heapUsedMB}MB, RSS=${rssMB}MB`);

  // If memory is getting high (Render free tier is 512MB), clear internal caches
  if (heapUsedMB > 400 || rssMB > 450) {
    console.warn(`[Watchdog] HIGH MEMORY DETECTED (${heapUsedMB}MB). Triggering emergency cache cleanup...`);
    clearDbCache();
    
    // Suggest GC to V8 if exposed
    if (global && typeof (global as any).gc === 'function') {
      try { (global as any).gc(); } catch (e) {}
    }
  }
};

export const cleanupUserLogs = () => {
  const twentyFourHoursAgo = Date.now() - (24 * 60 * 60 * 1000);
  const initialCount = userLogs.length;
  const kept = userLogs.filter(log => log.isOnline ||
    new Date(log.last_active || log.timestamp).getTime() > twentyFourHoursAgo);
  userLogs.splice(0, userLogs.length, ...kept);
  if (userLogs.length !== initialCount) {
    console.log(`[Cleanup] Removed ${initialCount - userLogs.length} old user logs.`);
  }
};

/**
 * Local SQLite retention, mirroring the cloud policies where the local copy
 * is what the admin actually reads: analytics 60 days (the report needs
 * 30 + previous 30; cloud keeps 90), messages 180 and installs 365 like
 * Supabase, telegram_visits 90 (only today's count is read; the all-time
 * total lives in telegram_counter). Installs and telegram_visits were
 * previously never deleted locally and grew without bound.
 */
export const LOCAL_RETENTION = [
  { table: 'analytics_events', days: 60 },
  { table: 'messages', days: 180 },
  { table: 'installs', days: 365 },
  { table: 'telegram_visits', days: 90 },
] as const;

export const cleanupLocalDatabase = () => {
  try {
    let deleted = 0;
    for (const { table, days } of LOCAL_RETENTION) {
      const result = db.prepare(
        `DELETE FROM ${table} WHERE created_at < datetime('now', '-${days} days')`
      ).run();
      deleted += result.changes;
      if (result.changes > 0) {
        console.log(`[Local DB] Deleted ${result.changes} old ${table} rows.`);
      }
    }

    // Delete broadcast logs older than 45 days
    cleanupOldBroadcastLogs().catch(err => {
      console.error("[Local DB] Error cleaning up broadcast logs:", err);
    });

    // VACUUM rewrites the whole file and blocks writers; only pay for it
    // when something was actually deleted.
    if (deleted > 0) {
      db.exec('VACUUM');
      console.log("[Local DB] VACUUM completed successfully.");
    }

  } catch (error) {
    console.error("[Local DB] Error during cleanup:", error);
  }
};

export async function loadBroadcastStateFromStorageAndSupabase() {
  try {
    // 1. Fetch from Supabase (if available)
    let supabaseRows: any[] = [];
    if (supabase && supabaseAnonKey && !supabaseAnonKey.includes('dummy')) {
      try {
        const { data, error } = await supabase.from('broadcast_state').select('term_id, last_price, last_broadcast_time');
        if (!error && data) {
          supabaseRows = data;
        } else if (error && error.message.includes('relation "broadcast_state" does not exist')) {
          console.warn("[BroadcastState] Supabase table 'broadcast_state' does not exist yet.");
        }
      } catch (err) {
        console.error("[BroadcastState] Supabase load error:", err);
      }
    }
    
    // 2. Merge Supabase into local DB
    if (supabaseRows.length > 0) {
      const insertStmt = db.prepare(`
        INSERT INTO broadcast_state (term_id, last_price, last_broadcast_time)
        VALUES (?, ?, ?)
        ON CONFLICT(term_id) DO UPDATE SET
          last_price = excluded.last_price,
          last_broadcast_time = excluded.last_broadcast_time
        WHERE excluded.last_broadcast_time > broadcast_state.last_broadcast_time
      `);
      db.transaction(() => {
        for (const row of supabaseRows) {
          insertStmt.run(row.term_id, row.last_price, row.last_broadcast_time);
        }
      })();
    }
    
    // 3. Load whatever is in SQLite into memory
    const finalRows = db.prepare('SELECT term_id, last_price, last_broadcast_time FROM broadcast_state').all() as any[];
    for (const r of finalRows) {
      lastBroadcastState[r.term_id] = { price: r.last_price, time: r.last_broadcast_time };
    }
    console.log(`[BroadcastState] Loaded ${finalRows.length} state records into memory.`);
  } catch (err) {
    console.error("[BroadcastState] Error loading state:", err);
  }
}
