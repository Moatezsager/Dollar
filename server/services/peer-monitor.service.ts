/**
 * Mutual health watch: Web checks the Worker /health endpoint so a fully
 * stopped Worker still produces an admin alert (it cannot alert for itself).
 * One small request per check; alert only after consecutive failures so a
 * single network blip never pages the admin.
 */
export interface PeerMonitorDeps {
  peerName: string;
  url: () => string;
  fetchImpl: typeof fetch;
  alert: (kind: 'down' | 'recovered', detail: string) => Promise<boolean>;
  now?: () => number;
  failureThreshold?: number;
  reminderMs?: number;
}

export function createPeerMonitor(deps: PeerMonitorDeps) {
  const now = deps.now || (() => Date.now());
  const threshold = deps.failureThreshold ?? 2;
  const reminderMs = deps.reminderMs ?? 6 * 60 * 60 * 1000;
  let failures = 0;
  let checking: Promise<{ configured: boolean; ok: boolean | null; failures: number }> | null = null;
  let alertedAt = 0;
  let lastCheckAt = 0;
  let ok: boolean | null = null;

  async function check(): Promise<{ configured: boolean; ok: boolean | null; failures: number }> {
    if (checking) return checking;
    checking = checkOnce().finally(() => { checking = null; });
    return checking;
  }

  async function checkOnce(): Promise<{ configured: boolean; ok: boolean | null; failures: number }> {
    const base = (deps.url() || '').trim().replace(/\/+$/, '');
    if (!base) return { configured: false, ok, failures };
    lastCheckAt = now();
    let healthy = false;
    let detail = '';
    try {
      const res = await deps.fetchImpl(`${base}/api/health`, {
        headers: { 'User-Agent': 'Dollar-Price-Web/1.0' },
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      });
      if (!res.ok) detail = `HTTP ${res.status}`;
      else {
        // A 200 HTML shell (wrong URL / SPA fallback) is not health.
        const body: any = await res.json().catch(() => null);
        healthy = body?.status === 'online';
        if (!healthy) detail = 'رد غير متوقع من فحص الصحة';
      }
    } catch {
      detail = 'تعذر الاتصال';
    }

    if (healthy) {
      const wasAlerted = alertedAt > 0;
      failures = 0;
      ok = true;
      if (wasAlerted) {
        alertedAt = 0;
        await deps.alert('recovered', `${deps.peerName} عادت للعمل وترد على فحص الصحة.`);
      }
      return { configured: true, ok, failures };
    }

    failures += 1;
    ok = false;
    const due = failures >= threshold && (alertedAt === 0 || now() - alertedAt >= reminderMs);
    if (due) {
      const sent = await deps.alert('down',
        `${deps.peerName} لا ترد على فحص الصحة (${failures} فشل متتالٍ، آخرها: ${detail}). أول خطوة: افتح لوحة Render وتحقق من حالة الخدمة وسجلاتها.`);
      if (sent) alertedAt = now();
    }
    return { configured: true, ok, failures };
  }

  function status() {
    return { configured: !!(deps.url() || '').trim(), ok, failures, lastCheckAt: lastCheckAt || null };
  }

  return { check, status };
}
