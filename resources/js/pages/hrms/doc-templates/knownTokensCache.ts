import api from '../../../api';

/**
 * Cache + prefetch for /hr-custom-fields/known-tokens (the editor's merge-field
 * sidebar). The Template Design step fetched this on mount, putting a request on
 * the step-2 -> step-3 move. Prefetching it in the background when the wizard
 * opens (step 1) means the editor reads it from memory when it mounts, and a
 * second editor open in the same session reuses it. Busted when a custom field
 * is created so a new {{token}} shows up without a reload.
 */
export type KnownTokens = { employee: string[]; custom_fields: any[] };

const EMPTY: KnownTokens = { employee: [], custom_fields: [] };
const TTL_MS = 5 * 60_000;

let cache: KnownTokens | null = null;
let filledAt = 0;
let inFlight: Promise<KnownTokens> | null = null;

/** Fetch into the cache (or reuse a fresh copy). Safe to call eagerly and
 *  ignore the promise — that's the "prefetch, don't block" path. */
export function prefetchKnownTokens(): Promise<KnownTokens> {
  if (cache && Date.now() - filledAt < TTL_MS) return Promise.resolve(cache);
  if (inFlight) return inFlight;
  inFlight = api.get<KnownTokens>('/hr-custom-fields/known-tokens')
    .then(({ data }) => {
      cache = data ?? EMPTY;
      filledAt = Date.now();
      return cache;
    })
    .catch(() => cache ?? EMPTY)
    .finally(() => { inFlight = null; });
  return inFlight;
}

/** Same cache as prefetchKnownTokens, but resolves null when the fetch fails,
 *  so a caller can tell "no tokens" from "could not load". */
export function loadKnownTokens(): Promise<KnownTokens | null> {
  if (cache && Date.now() - filledAt < TTL_MS) return Promise.resolve(cache);
  return api.get<KnownTokens>('/hr-custom-fields/known-tokens')
    .then(({ data }) => {
      cache = data ?? EMPTY;
      filledAt = Date.now();
      return cache;
    })
    .catch(() => null);
}

export function bustKnownTokens(): void {
  cache = null;
  filledAt = 0;
}
