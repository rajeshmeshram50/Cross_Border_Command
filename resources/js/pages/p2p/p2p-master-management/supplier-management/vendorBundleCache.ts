/** Vendor master bundle cache (sessionStorage, 5-min TTL), owned by the vendor module like productBundleCache. */

import api from '../../../../api';

// Bump the version whenever the bundle's shape or scoping changes, so stale (possibly leaky) entries are dropped.
const KEY = 'vendor:master-bundle:v5';   // v5: risk levels, segments, countries and states carry status (inactive ones included). v4: states only for state-code countries (others fetched per country)
const TTL_MS = 5 * 60 * 1000;

type Envelope<T> = { v: 1; ts: number; data: T };

function safeStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

/** Read the cached bundle if it's still within TTL, otherwise return null. */
export function readVendorMasterBundle<T = unknown>(): T | null {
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

/** Write the bundle to cache. Silently no-op if storage is unavailable. */
export function writeVendorMasterBundle<T = unknown>(data: T): void {
  const storage = safeStorage();
  if (!storage) return;
  try {
    const env: Envelope<T> = { v: 1, ts: Date.now(), data };
    storage.setItem(KEY, JSON.stringify(env));
  } catch {
    /* quota exceeded or other write failure — fine, next fetch will re-populate */
  }
}

/** Clear the cached bundle after a quick-add creates a master, so the next open refetches. */
export function bustVendorMasterBundle(): void {
  const storage = safeStorage();
  if (!storage) return;
  try { storage.removeItem(KEY); } catch { /* ignore */ }
}

/* The Edit detail request, started on the Edit click and handed to the form once (not a cache). */
const detailInFlight = new Map<number, Promise<unknown>>();

export function prefetchVendorDetail<T = unknown>(id: number): Promise<T> {
  let p = detailInFlight.get(id);
  if (!p) {
    p = api.get(`/vendors/${id}`).then(r => r.data);
    detailInFlight.set(id, p);
    p.catch(() => detailInFlight.delete(id));
  }
  return p as Promise<T>;
}

/** The started request for this supplier (removed from the map), else null. */
export function takeVendorDetail<T = unknown>(id: number): Promise<T> | null {
  const p = detailInFlight.get(id) ?? null;
  detailInFlight.delete(id);
  return p as Promise<T> | null;
}
