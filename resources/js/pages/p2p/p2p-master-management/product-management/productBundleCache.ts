const KEY = 'product:master-bundle:v7';   // v7: rows carry status, inactive ones included
const TTL_MS = 5 * 60 * 1000; // 5 minutes

type Envelope<T> = { v: 1; ts: number; data: T };

function safeStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

/** Read the cached bundle if it's still within TTL, otherwise return null. */
export function readProductMasterBundle<T = unknown>(): T | null {
  const storage = safeStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return null;
    const env = JSON.parse(raw) as Envelope<T>;
    if (!env || env.v !== 1 || typeof env.ts !== 'number') return null;
    if (Date.now() - env.ts > TTL_MS) {
      storage.removeItem(KEY);
      return null;
    }
    return env.data;
  } catch {
    return null;
  }
}

/** Just fetched (e.g. by the list a moment ago): callers can skip their own re-check instead of downloading it twice. */
const JUST_FETCHED_MS = 60 * 1000;
export function isProductMasterBundleJustFetched(): boolean {
  const storage = safeStorage();
  if (!storage) return false;
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return false;
    const env = JSON.parse(raw) as Envelope<unknown>;
    return !!env && env.v === 1 && typeof env.ts === 'number' && Date.now() - env.ts < JUST_FETCHED_MS;
  } catch {
    return false;
  }
}

/** Write the bundle to cache. Silently no-op if storage is unavailable. */
export function writeProductMasterBundle<T = unknown>(data: T): void {
  const storage = safeStorage();
  if (!storage) return;
  try {
    const env: Envelope<T> = { v: 1, ts: Date.now(), data };
    storage.setItem(KEY, JSON.stringify(env));
  } catch {
    /* quota exceeded: the next fetch re-populates */
  }
}

export function bustProductMasterBundle(): void {
  const storage = safeStorage();
  if (!storage) return;
  try { storage.removeItem(KEY); } catch { /* ignore */ }
}
