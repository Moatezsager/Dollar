/**
 * Single source for the Worker Server base URL.
 * Primary name: WORKER_SERVER_URL. Legacy WORKER_URL is accepted as a
 * fallback so an existing Render setup keeps working whichever name was set.
 */
export function getWorkerServerUrl(env: NodeJS.ProcessEnv = process.env): string {
  const primary = (env.WORKER_SERVER_URL || '').trim();
  const legacy = (env.WORKER_URL || '').trim();
  return (primary || legacy).replace(/\/+$/, '');
}
