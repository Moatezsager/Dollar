import { lazy, type ComponentType } from "react";

// After a deploy, a visitor's cached shell can request a chunk from the
// previous build (or vice versa), which fails or lacks the named export.
// The old guard reloaded only once per tab session and never cleared its
// flag on success, so a second deploy in the same session (several landed
// on 2026-12-17) crashed the whole page at the next lazy section, e.g.
// "Cannot read properties of undefined (reading 'UsdChartPlot')".
//
// Recovery is now bounded but renewable: up to two reloads per ten minutes,
// the counter clears on any successful chunk load, stale shell caches are
// dropped before reloading, and when recovery is exhausted the section
// renders a local fallback instead of throwing to the page ErrorBoundary.

const ATTEMPTS_KEY = "lazy-chunk-reload-attempts";
const LEGACY_KEY = "lazy-chunk-reloaded";
const WINDOW_MS = 10 * 60 * 1000;
const MAX_RELOADS = 2;

export interface LazyRecoveryDeps {
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  now?: () => number;
  reload?: () => void;
  recover?: () => Promise<void>;
}

function defaultStorage(): LazyRecoveryDeps["storage"] {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage : null;
  } catch {
    return null;
  }
}

function readAttempts(storage: NonNullable<LazyRecoveryDeps["storage"]>, now: number): number[] {
  try {
    const raw = storage.getItem(ATTEMPTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (value): value is number =>
        typeof value === "number" && Number.isFinite(value) && now - value < WINDOW_MS && value <= now,
    );
  } catch {
    return [];
  }
}

/**
 * Claim one bounded recovery reload. Returns false when the budget for the
 * current window is spent or storage is unavailable (reloading then could
 * loop forever, since nothing would remember the attempt).
 */
export function claimChunkRecoveryReload(deps: LazyRecoveryDeps = {}): boolean {
  const storage = deps.storage === undefined ? defaultStorage() : deps.storage;
  if (!storage) return false;
  const now = (deps.now ?? Date.now)();
  const attempts = readAttempts(storage, now);
  if (attempts.length >= MAX_RELOADS) return false;
  try {
    storage.setItem(ATTEMPTS_KEY, JSON.stringify([...attempts, now]));
    storage.removeItem(LEGACY_KEY);
  } catch {
    return false;
  }
  return true;
}

function clearChunkRecoveryAttempts(deps: LazyRecoveryDeps = {}): void {
  const storage = deps.storage === undefined ? defaultStorage() : deps.storage;
  try {
    storage?.removeItem(ATTEMPTS_KEY);
    storage?.removeItem(LEGACY_KEY);
  } catch { /* storage unavailable: nothing to clear */ }
}

/**
 * Drop only the caches that can pin a stale shell (precache, navigation,
 * hashed build assets). Cached rates and fonts stay for offline use.
 * Best-effort and time-boxed so a weak network cannot hang recovery.
 */
async function recoverStaleShell(): Promise<void> {
  const work = (async () => {
    try {
      if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
        const registration = await navigator.serviceWorker.getRegistration();
        if (registration) {
          await registration.update().catch(() => {});
          registration.waiting?.postMessage({ type: "SKIP_WAITING" });
        }
      }
    } catch { /* fall through to cache cleanup */ }
    try {
      if (typeof caches !== "undefined") {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((key) => /precache|build-assets|navigation/i.test(key))
            .map((key) => caches.delete(key)),
        );
      }
    } catch { /* reload still gives the network a chance */ }
  })();
  await Promise.race([
    work,
    new Promise<void>((resolve) => setTimeout(resolve, 1500)),
  ]);
}

export async function resolveLazyModule<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  fallback: T,
  deps: LazyRecoveryDeps = {},
): Promise<{ default: T }> {
  try {
    const module = await factory();
    if (!module || typeof module.default === "undefined" || module.default === null) {
      throw new Error("lazy chunk missing export");
    }
    // A consistent build loaded: renew the recovery budget so the next
    // deploy in this same tab session can recover again.
    clearChunkRecoveryAttempts(deps);
    return module;
  } catch {
    if (claimChunkRecoveryReload(deps)) {
      try {
        await (deps.recover ?? recoverStaleShell)();
      } catch { /* reload regardless */ }
      (deps.reload ?? (() => window.location.reload()))();
      // Keep Suspense pending while the page reloads.
      return new Promise<{ default: T }>(() => {});
    }
    // Budget spent: degrade this section only, never crash the page.
    return { default: fallback };
  }
}

const EmptySection = (() => null) as ComponentType<any>;

export function lazyRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  fallback: T = EmptySection as T,
) {
  return lazy(() => resolveLazyModule(factory, fallback));
}
