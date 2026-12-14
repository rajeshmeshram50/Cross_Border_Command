const PREFIX = 'customer:master-bundle:v5';
const TTL_MS = 5 * 60 * 1000; // 5 minutes

/* Keyed per user + branch: the bundle depends on the client and the branch_id api.ts sends. */
function cacheKey(): string {
  try {
    const user = JSON.parse(localStorage.getItem('cbc_user') ?? 'null') as { id?: number } | null;
    const branch = user?.id ? localStorage.getItem(`cbc_selected_branch_id_${user.id}`) : null;
    return `${PREFIX}:${user?.id ?? 0}:${branch && branch !== 'null' ? branch : 0}`;
  } catch {
    return PREFIX;
  }
}

type Envelope<T> = { v: 1; ts: number; data: T };

function safeStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

/** Read the cached bundle if it's still within TTL, otherwise return null. */
export function readCustomerMasterBundle<T = unknown>(): T | null {
  const storage = safeStorage();
  if (!storage) return null;
  try {
    const key = cacheKey();
    const raw = storage.getItem(key);
    if (!raw) return null;
    const env = JSON.parse(raw) as Envelope<T>;
    if (!env || env.v !== 1 || typeof env.ts !== 'number') return null;
    if (Date.now() - env.ts > TTL_MS) {
      storage.removeItem(key);
      return null;
    }
    return env.data;
  } catch {
    return null;
  }
}

/** Just fetched (e.g. by the list a moment ago): callers can skip their own re-check instead of downloading it twice. */
const JUST_FETCHED_MS = 60 * 1000;
export function isCustomerMasterBundleJustFetched(): boolean {
  const storage = safeStorage();
  if (!storage) return false;
  try {
    const raw = storage.getItem(cacheKey());
    if (!raw) return false;
    const env = JSON.parse(raw) as Envelope<unknown>;
    return !!env && env.v === 1 && typeof env.ts === 'number' && Date.now() - env.ts < JUST_FETCHED_MS;
  } catch {
    return false;
  }
}

/** Write the bundle to cache. Silently no-op if storage is unavailable. */
export function writeCustomerMasterBundle<T = unknown>(data: T): void {
  const storage = safeStorage();
  if (!storage) return;
  try {
    const env: Envelope<T> = { v: 1, ts: Date.now(), data };
    storage.setItem(cacheKey(), JSON.stringify(env));
  } catch {
    /* quota exceeded or other write failure — fine, next fetch will re-populate */
  }
}


/** A master was edited: drop every branch's entry (masters are shared across the client's branches). */
export function bustCustomerMasterBundle(): void {
  const storage = safeStorage();
  if (!storage) return;
  try {
    for (let i = storage.length - 1; i >= 0; i--) {
      const k = storage.key(i);
      if (k && k.startsWith(PREFIX)) storage.removeItem(k);
    }
  } catch { /* ignore */ }
}
