-- Canonical numbered chain: worker_server/supabase/migrations/0006_optional_analytics_index.sql (index only; do not schedule its pg_cron job)
-- See worker_server/supabase/migrations/README-AR.md for status. This file is kept for existing references.
-- OPTIONAL ALTERNATIVE ONLY. The Web app now deletes analytics_events older
-- than 90 days itself, daily and in bounded batches
-- (server/services/retention.service.ts), so this pg_cron job is NOT needed.
-- Do not schedule it alongside the app cleanup; keep this file only as a
-- documented fallback if app-side retention is ever removed. The created_at
-- index in section 2 is still useful and safe to create once.
--
-- Prepared for review. Enable Supabase Cron before scheduling the job.
-- In the SQL editor, run each numbered section separately, with autocommit on.

-- 1. Confirm the column type before any change.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'analytics_events'
      AND column_name = 'created_at' AND data_type = 'timestamp with time zone'
  ) THEN
    RAISE EXCEPTION 'Expected public.analytics_events.created_at to be timestamp with time zone';
  END IF;
END $$;

-- 2. Run this statement on its own. Reuse an existing equivalent index if present.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_analytics_events_created_at
  ON public.analytics_events (created_at);

-- 3. Run after verifying that the index is valid. Re-running replaces the named job.
-- Stagger away from the top of the hour and bound the delete to 2,000 rows per run.
SELECT cron.schedule('analytics-events-retention-90d', '23 * * * *', $job$
  WITH expired AS (
    SELECT ctid FROM public.analytics_events
    WHERE created_at < now() - interval '90 days'
    ORDER BY created_at
    LIMIT 2000
    FOR UPDATE SKIP LOCKED
  )
  DELETE FROM public.analytics_events AS events
  USING expired
  WHERE events.ctid = expired.ctid;
$job$);

-- To stop future deletes, run separately:
-- SELECT cron.unschedule('analytics-events-retention-90d');
