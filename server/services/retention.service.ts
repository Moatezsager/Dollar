import { supabase } from "../db";

/**
 * Cloud retention for tables that only grow. Runs from the app itself on the
 * free Supabase tier, so no pg_cron or manual dashboard step is required.
 * Deletes are batched by id and capped per run; a failure only logs and the
 * next daily run retries. Analytics UI needs at most 60 days (30 + previous
 * period), so 90 days is a safe margin.
 */
export const RETENTION_POLICIES = [
  { table: "analytics_events", days: 90 },
  { table: "visitor_messages", days: 180 },
  { table: "installs", days: 365 },
] as const;

export const RETENTION_BATCH_SIZE = 1000;
export const RETENTION_MAX_BATCHES = 20;

let running: Promise<Record<string, number>> | null = null;

async function deleteExpired(client: any, table: string, cutoff: string): Promise<number> {
  let deleted = 0;
  for (let batch = 0; batch < RETENTION_MAX_BATCHES; batch++) {
    const found = await client.from(table).select("id")
      .lt("created_at", cutoff).order("created_at", { ascending: true })
      .limit(RETENTION_BATCH_SIZE).abortSignal(AbortSignal.timeout(10000));
    if (found.error) throw found.error;
    const ids = (found.data || []).map((row: any) => row.id).filter((id: any) => id !== null && id !== undefined);
    if (!ids.length) break;
    const result = await client.from(table).delete({ count: "exact" })
      .in("id", ids).abortSignal(AbortSignal.timeout(10000));
    if (result.error) throw result.error;
    deleted += result.count ?? ids.length;
    if (ids.length < RETENTION_BATCH_SIZE) break;
  }
  return deleted;
}

export function cleanupCloudRetention(client: any = supabase, now = Date.now()): Promise<Record<string, number>> {
  if (!client) return Promise.resolve({});
  if (running) return running;
  running = (async () => {
    const removed: Record<string, number> = {};
    for (const policy of RETENTION_POLICIES) {
      const cutoff = new Date(now - policy.days * 86400000).toISOString();
      try {
        removed[policy.table] = await deleteExpired(client, policy.table, cutoff);
      } catch (error: any) {
        // Missing table or rejected delete must never break the site.
        console.warn(`[Retention] ${policy.table} cleanup skipped:`, error?.message || "database request failed");
        removed[policy.table] = 0;
      }
    }
    const total = Object.values(removed).reduce((sum, count) => sum + count, 0);
    if (total > 0) console.log("[Retention] Deleted expired cloud rows:", removed);
    return removed;
  })().finally(() => { running = null; });
  return running;
}
