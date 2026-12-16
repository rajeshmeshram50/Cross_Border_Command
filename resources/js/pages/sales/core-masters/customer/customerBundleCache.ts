import api from '../../../../api';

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
  inflight.clear(); // a request started before the edit may carry the old masters
  const storage = safeStorage();
  if (!storage) return;
  try {
    for (let i = storage.length - 1; i >= 0; i--) {
      const k = storage.key(i);
      if (k && k.startsWith(PREFIX)) storage.removeItem(k);
    }
  } catch { /* ignore */ }
}

/** One `states` row of the customer master bundle. */
export type MasterStateRow = { id: number; name: string | null; country_id: string | null };
/** `states_packed`: per country, the runs of consecutive state ids, [[country_id, [[first_id, [name, ...]], ...]], ...]. */
type PackedStates = Array<[string | null, Array<[number, Array<string | null>]>]>;

/** Unpacks `states_packed` into the `states` rows the API sends unpacked: {id, name, country_id}, ordered by id. */
export function unpackStates(packed: PackedStates): MasterStateRow[] {
  const rows: MasterStateRow[] = [];
  for (const [countryId, runs] of packed) {
    for (const [first, names] of runs) {
      names.forEach((name, i) => rows.push({ id: first + i, name, country_id: countryId }));
    }
  }
  return rows.sort((a, b) => a.id - b.id);
}

/* One request per user + branch at a time: the list's idle warm-up, the filter drawer and the
   Add / Edit form asked for the bundle (~85 KB) separately and could overlap. */
const inflight = new Map<string, Promise<unknown>>();

/** GET /customers/master-bundle with the states packed (about 80 KB instead of 270 KB), returned in the usual shape. */
export function fetchCustomerMasterBundle<T = Record<string, unknown>>(): Promise<T> {
  const key = cacheKey();
  const running = inflight.get(key);
  if (running) return running as Promise<T>;
  const p = (async () => {
    const data = (await api.get('/customers/master-bundle', { params: { packed: 1 } })).data ?? {};
    if (!Array.isArray(data.states_packed)) return data as T;
    const { states_packed: packed, ...rest } = data;
    return { ...rest, states: unpackStates(packed as PackedStates) } as T;
  })().finally(() => { if (inflight.get(key) === p) inflight.delete(key); });
  inflight.set(key, p);
  return p;
}
