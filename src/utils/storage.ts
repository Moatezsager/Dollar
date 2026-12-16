/**
 * Safe storage wrapper with in-memory fallback.
 * Prevents crashes in embedded WebViews (Facebook, Instagram, Safari private mode, etc.)
 * where accessing window.localStorage or window.sessionStorage throws SecurityError or DOMException.
 */

class MemoryStorage {
  private store = new Map<string, string>();

  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }

  key(index: number): string | null {
    const keys = Array.from(this.store.keys());
    return keys[index] ?? null;
  }

  get length(): number {
    return this.store.size;
  }
}

function createSafeStorage(type: 'localStorage' | 'sessionStorage'): Storage {
  const memory = new MemoryStorage();

  let isAvailable = false;
  try {
    if (typeof window !== 'undefined' && type in window && window[type] !== null) {
      const testKey = `__test_${type}_access__`;
      window[type].setItem(testKey, '1');
      window[type].removeItem(testKey);
      isAvailable = true;
    }
  } catch {
    isAvailable = false;
  }

  return {
    getItem(key: string): string | null {
      if (!isAvailable) {
        return memory.getItem(key);
      }
      try {
        return window[type].getItem(key);
      } catch {
        return memory.getItem(key);
      }
    },

    setItem(key: string, value: string): void {
      if (!isAvailable) {
        memory.setItem(key, value);
        return;
      }
      try {
        window[type].setItem(key, value);
      } catch {
        memory.setItem(key, value);
      }
    },

    removeItem(key: string): void {
      if (!isAvailable) {
        memory.removeItem(key);
        return;
      }
      try {
        window[type].removeItem(key);
      } catch {
        memory.removeItem(key);
      }
    },

    clear(): void {
      if (!isAvailable) {
        memory.clear();
        return;
      }
      try {
        window[type].clear();
      } catch {
        memory.clear();
      }
    },

    key(index: number): string | null {
      if (!isAvailable) {
        return memory.key(index);
      }
      try {
        return window[type].key(index);
      } catch {
        return memory.key(index);
      }
    },

    get length(): number {
      if (!isAvailable) {
        return memory.length;
      }
      try {
        return window[type].length;
      } catch {
        return memory.length;
      }
    }
  };
}

export const safeStorage = createSafeStorage('localStorage');
export const safeSessionStorage = createSafeStorage('sessionStorage');
export default safeStorage;

/**
 * One stable first-party device identity shared by the socket visitor log
 * and page analytics. Both sides must resolve it through here: when they
 * validated different lengths and only one read the cookie mirror, the same
 * browser could flip between two device ids (duplicate cards, split
 * pageviews). Callers gate on DNT/GPC first; nothing is read or written
 * for opted-out visitors.
 */
export const isValidDeviceId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(value);

export function getOrCreateDeviceId(): string {
  const cookieId = typeof document !== 'undefined'
    ? document.cookie.split('; ').find(part => part.startsWith('__deviceId='))?.slice('__deviceId='.length)
    : undefined;
  let deviceId = [safeStorage.getItem('__deviceId'), safeStorage.getItem('analytics_visitor'), cookieId ?? null]
    .find(isValidDeviceId) ?? null;
  if (!deviceId) {
    deviceId = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID()
      : Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
  }
  safeStorage.setItem('__deviceId', deviceId);
  safeStorage.setItem('analytics_visitor', deviceId);
  try {
    if (typeof document !== 'undefined') {
      const secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = `__deviceId=${deviceId}; Path=/; Max-Age=${180 * 86400}; SameSite=Lax${secure}`;
    }
  } catch { /* Cookie mirror is best-effort; localStorage remains. */ }
  return deviceId;
}
