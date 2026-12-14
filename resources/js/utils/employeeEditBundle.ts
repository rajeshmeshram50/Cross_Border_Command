import api from '../api';

/**
 * The record, its documents and its salary structure, in one request.
 *
 * Opening Edit Employee used to fetch the three separately. They run 18 ms of
 * SQL between them; on the server each was a full round trip. Keyed by employee
 * id and deduped while in flight, so the three effects that need them make one
 * request between them.
 */
export type EmployeeEditBundle = {
  employee: any | null;
  documents: any | null;
  salary: any | null;
  /** The three asset pickers, so the form does not ask for them separately. */
  assets?: { laptop: any[] | null; mobile: any[] | null; other: any[] | null } | null;
};

const EMPTY: EmployeeEditBundle = { employee: null, documents: null, salary: null, assets: null };

/* Short: the form is opened, read and closed. Long enough only to let the
   three effects of one open share a single request. */
const TTL_MS = 30_000;

type Entry = { at: number; value: EmployeeEditBundle };

const cache = new Map<number, Entry>();
const inFlight = new Map<number, Promise<EmployeeEditBundle>>();

export function getEmployeeEditBundle(id: number, force = false): Promise<EmployeeEditBundle> {
  if (!Number.isFinite(id) || id <= 0) return Promise.resolve(EMPTY);

  if (!force) {
    const hit = cache.get(id);
    if (hit && Date.now() - hit.at < TTL_MS) return Promise.resolve(hit.value);
    const running = inFlight.get(id);
    if (running) return running;
  }

  const p = api.get<EmployeeEditBundle>(`/hr/employee-edit-bundle/${id}`)
    .then(({ data }) => {
      const value = data ?? EMPTY;
      cache.set(id, { at: Date.now(), value });
      return value;
    })
    .catch(() => cache.get(id)?.value ?? EMPTY)
    .finally(() => { inFlight.delete(id); });

  inFlight.set(id, p);
  return p;
}

/**
 * The same bundle, asked for by employee CODE.
 *
 * Opening Edit from a code had to resolve it to an id first — GET
 * /employees/{code} — before this route could be called: two round trips in a
 * row for a record the bundle returns anyway. The server resolves the code
 * now, so the lookup is gone, and the answer is filed under the id it came
 * back with, which is what every later effect asks for.
 */
export function getEmployeeEditBundleByCode(code: string): Promise<EmployeeEditBundle> {
  return api.get<EmployeeEditBundle>(`/hr/employee-edit-bundle/${encodeURIComponent(code)}`)
    .then(({ data }) => {
      const value = data ?? EMPTY;
      const id = Number((value.employee as any)?.id);
      if (Number.isFinite(id) && id > 0) cache.set(id, { at: Date.now(), value });
      return value;
    });
}

/** After a save, so the next open does not read the stale copy. */
export function forgetEmployeeEditBundle(id?: number): void {
  if (id === undefined) cache.clear();
  else cache.delete(id);
}
