/* The list logic of the Customer and Consignee pages: Domestic / International tabs, search, paging,
   filter drawer and export. Each page passes what differs (endpoint, row mapping, its filters) and
   keeps its own columns, buttons and popups.

   How a load works: the drawer filters go to the API, except the ones it cannot filter (the page's
   clientSecs, e.g. State or Compliant Status). When one of those is set, the list is read unpaged
   with the API filters and the rest is filtered and paged here. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../../../api';
import { useToast } from '../../../contexts/ToastContext';
import type { MasterFilterOption, MasterFilterValue } from '../../../components/master-kit';
import { filtCount, loadPartyBundle, passAll, plainOpt, segOptions, statesOf, withSeed, CATEGORY_OPTS, FLAG_OPTS, type Facet, type SegFacet, type Sec } from './PartyListKit';

export type PartyScope = 'international' | 'domestic';
type Params = Record<string, string | string[]>;
/* Last good filter-options per endpoint (this tab's session): reopening the drawer shows them at once. */
const LAST_OPTS = new Map<string, unknown>();

/** GET <endpoint>/filter-options: each facet's values with a count. */
export type PartyFilterOptions = Partial<Record<'type' | 'classification' | 'country' | 'origin', Facet[]>> & { segment?: SegFacet[] };

const PAGE_SIZE = 10;

export type PartyListConfig<R, K extends string, O extends PartyFilterOptions> = {
  /** '/customers' or '/consignees'. */
  endpoint: string;
  /** Sent with every list call, before the tab and search (Customer: { tab: 'all' }). */
  baseParams?: Params;
  toRow: (d: any) => R; // eslint-disable-line @typescript-eslint/no-explicit-any -- each page maps its own API row
  secs: Sec<K, R>[];
  emptyFilt: () => Record<K, string[]>;
  /** The drawer filters the API understands, as query params. */
  serverParams: (f: Record<K, string[]>) => Params;
  /** True when a filter the API cannot apply is set: the list is then filtered here with clientSecs. */
  needsClient: (f: Record<K, string[]>) => boolean;
  clientSecs: Sec<K, R>[];
  canView: boolean;
  /** Toast title when the list fails to load ("Failed to load customers"). */
  loadError: string;
  /** Called with the drawer options once they load (Customer keeps the stored risk values). */
  onOptions?: (o: O) => void;
  /** Runs once when the browser is idle: warm the Add form's chunk. */
  warm: () => void;
};

export function usePartyList<R extends { c: { db_id?: number } }, K extends string, O extends PartyFilterOptions>(config: PartyListConfig<R, K, O>) {
  type Filt = Record<K, string[]>;
  const toast = useToast();
  /* The page passes a new config object every render; reading it through a ref keeps the loaders stable,
     so only a real change (tab, search, filters, page) reloads the list. */
  const cfg = useRef(config);
  cfg.current = config;
  const { canView } = config;

  const [scope, setScope] = useState<PartyScope>('international');
  /* The search the list uses: the box hands it over after a 300 ms pause (cleared at once), back on page 1. */
  const [needle, setNeedle] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [filt, setFilt] = useState<Filt>(config.emptyFilt);
  const [drawerOpen, setDrawerOpen] = useState(false);
  /* Drawer options, read when the drawer opens. */
  const [opts, setOpts] = useState<O | null>(null);
  const [stateOpts, setStateOpts] = useState<string[]>([]);

  const [rows, setRows] = useState<R[]>([]);
  const [total, setTotal] = useState(0);
  const [originCounts, setOriginCounts] = useState<Partial<Record<PartyScope, number>>>({});
  const [loading, setLoading] = useState(true);
  const reqIdRef = useRef(0);

  /* The list params for the filters f - shared by the list and its export. 'all' = both tabs. */
  const listParams = useCallback((f: Filt, origin: PartyScope | 'all' = scope) => (
    { ...cfg.current.baseParams, ...(origin !== 'all' ? { origin } : {}), ...(needle ? { q: needle } : {}), ...cfg.current.serverParams(f) }
  ), [scope, needle]);

  /* One page of the list for the filters f (a count only with size 1). */
  const query = useCallback(async (f: Filt, pg: number, size: number, origin: PartyScope | 'all' = scope) => {
    const { endpoint, toRow, needsClient, clientSecs } = cfg.current;
    const params = listParams(f, origin);
    if (!needsClient(f)) {
      const b = (await api.get(endpoint, { params: { ...params, page: pg, per_page: size } })).data ?? {};
      return { rows: (Array.isArray(b.data) ? b.data : []).map(toRow) as R[], total: Number(b.count ?? 0), counts: b.origin_counts };
    }
    const b = (await api.get(endpoint, { params })).data ?? {};
    const all = (Array.isArray(b.data) ? b.data : []).map(toRow).filter((r: R) => passAll(clientSecs, r, f)) as R[];
    return { rows: all.slice((pg - 1) * size, pg * size), total: all.length, counts: b.origin_counts };
  }, [listParams, scope]);

  /* Export exactly the list on screen: filters applied in the browser go to the server as the matching rows' ids. */
  const exportParams = async (): Promise<Record<string, unknown>> => cfg.current.needsClient(filt)
    ? { ...listParams(filt), ids: (await query(filt, 1, Number.MAX_SAFE_INTEGER)).rows.map(r => r.c.db_id).filter(Boolean) }
    : listParams(filt);

  /* Set by Show Results: if the open tab comes back empty and the other tab has matches, open that one. */
  const jumpToMatchesRef = useRef(false);

  const reload = useCallback(() => {
    if (!canView) return;
    const reqId = ++reqIdRef.current;
    setLoading(true);
    const other: PartyScope = scope === 'domestic' ? 'international' : 'domestic';
    // The server counts both tabs with its own filters; filters applied in the browser need the other tab counted too.
    const otherCount = cfg.current.needsClient(filt) ? query(filt, 1, 1, other).then(r => r.total) : Promise.resolve(null);
    Promise.all([query(filt, page, pageSize), otherCount])
      .then(([r, there]) => {
        if (reqId !== reqIdRef.current) return;
        const counts = there === null ? r.counts : { [scope]: r.total, [other]: there };
        const jump = jumpToMatchesRef.current;
        jumpToMatchesRef.current = false;
        if (jump && r.total === 0 && Number(counts?.[other] ?? 0) > 0) {
          // Show Results matched only on the other tab: open it (its own load follows).
          setScope(other); setPage(1);
          return;
        }
        setRows(r.rows); setTotal(r.total);
        if (counts) setOriginCounts(counts);
      })
      .catch((e: { response?: { data?: { message?: string } } }) => {
        if (reqId !== reqIdRef.current) return;
        toast.error(cfg.current.loadError, e?.response?.data?.message ?? 'Please try again.');
        setRows([]); setTotal(0);
      })
      .finally(() => { if (reqId === reqIdRef.current) setLoading(false); });
    // toast left out on purpose: a new toast object must not refetch the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, query, filt, page, pageSize, scope]);
  useEffect(() => { reload(); }, [reload]);

  /* A delete, an unmap or a narrower filter can leave the page past the end: go to the last page. */
  useEffect(() => {
    const last = Math.max(1, Math.ceil(total / pageSize));
    if (!loading && page > last) setPage(last);
  }, [loading, total, page, pageSize]);

  useEffect(() => {
    if (!drawerOpen) return;
    let live = true;
    /* Reopening shows the last options at once while they refresh; a failed call is retried twice
       before the drawer falls back to them (or to empty facets) instead of spinning forever. */
    const endpoint = cfg.current.endpoint;
    const last = LAST_OPTS.get(endpoint) as O | undefined;
    setOpts(last ?? null);
    const fetchOpts = async (): Promise<O | null> => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const r = await api.get(`${endpoint}/filter-options`);
          const d = r.data?.data;
          if (d && typeof d === 'object') return d as O;
        } catch { /* retried below */ }
        if (!live) return null;
        await new Promise(res => setTimeout(res, 400 * (attempt + 1)));
      }
      return null;
    };
    (async () => {
      const [fresh, bundle] = await Promise.all([fetchOpts(), loadPartyBundle().catch(() => null)]);
      if (!live) return;
      const o = (fresh ?? last ?? {}) as O;
      if (fresh) LAST_OPTS.set(endpoint, fresh);
      cfg.current.onOptions?.(o);
      if (bundle) setStateOpts(statesOf(bundle, o.country));
      setOpts(o);
    })();
    return () => { live = false; };
  }, [drawerOpen]);

  useEffect(() => {
    const warm = () => { cfg.current.warm(); };
    if ('requestIdleCallback' in window) {
      const h = window.requestIdleCallback(warm);
      return () => window.cancelIdleCallback(h);
    }
    const t = setTimeout(warm, 800);
    return () => clearTimeout(t);
  }, []);

  /* The filters cover both tabs, so a switch keeps them (and the search) and starts again on page 1. */
  const switchScope = (s: PartyScope) => {
    if (s === scope) return;
    setScope(s); setPage(1);
  };

  return {
    scope, switchScope,
    needle, onSearch: (next: string) => { setNeedle(next); setPage(1); },
    page, setPage, pageSize, onPageSize: (n: number) => { setPageSize(n); setPage(1); },
    rows, total, originCounts, loading, reload, exportParams,
    filt, nFilt: filtCount(config.secs, filt),
    drawer: {
      open: drawerOpen,
      setOpen: setDrawerOpen,
      opts,
      stateOpts,
      optsLoading: drawerOpen && !opts,
      /** Show Results: apply the draft on page 1 (and jump to the other tab if only it has matches). */
      apply: (draft: MasterFilterValue) => { jumpToMatchesRef.current = true; setFilt({ ...config.emptyFilt(), ...draft } as Filt); setPage(1); },
      /** The drawer's "of M": every record on both tabs (filter-options counts each side). */
      scopeTotal: (opts?.origin ?? []).reduce((n, o) => n + Number(o.count || 0), 0)
        || (Number(originCounts.domestic ?? 0) + Number(originCounts.international ?? 0)),
    },
  };
}

/** Drawer options for the filters both pages have; the page handles its own extra keys first. */
export function partyFilterOptions<K extends string, R>(k: K, secs: Sec<K, R>[], opts: PartyFilterOptions | null, stateOpts: string[]): MasterFilterOption[] {
  const o = opts ?? {};
  switch (k as string) {
    case 'category': return withSeed(CATEGORY_OPTS, o.type).map(plainOpt);
    case 'flag':     return withSeed(FLAG_OPTS, o.classification).map(plainOpt);
    case 'country':  return withSeed([], o.country).map(plainOpt);
    case 'state':    return stateOpts.map(plainOpt);
    case 'segment':  return segOptions(o.segment);
    default:         return (secs.find(s => s.key === k)?.opts ?? []).map(plainOpt);
  }
}

/** The drawer's field groups: each group's fields in two columns, an odd last field full width. */
export function partyFilterGroups<K extends string, R>(
  groups: { title: string; sub: string; keys: K[]; ico: ReactNode }[], secs: Sec<K, R>[],
  optionsFor: (k: K) => MasterFilterOption[], optsLoading: boolean,
) {
  return groups.map(g => ({
    key: g.title, title: g.title, sub: g.sub, icon: g.ico,
    fields: g.keys.map((k, i) => {
      const sec = secs.find(x => x.key === k)!;
      return {
        key: k, label: sec.title, icon: sec.ico, wide: g.keys.length % 2 === 1 && i === g.keys.length - 1,
        menuMinWidth: k === 'segment' ? 380 : undefined,
        loading: optsLoading && !sec.opts,
        options: optionsFor(k),
      };
    }),
  }));
}

/** The drawer's quick-filter cards. */
export const partyQuickFilters = <K extends string>(presets: { key: K; vals: string[]; title: string; sub: string; ico: ReactNode }[]) =>
  presets.map(p => ({ key: p.title, title: p.title, sub: p.sub, icon: p.ico, field: p.key, values: p.vals }));

/** Header Quick Links ("Add …") open the page with ?add=1: open the Add popup once, then drop the flag
    so a refresh or Back does not open it again. */
export function useAddLink(canAdd: boolean, openAdd: () => void) {
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get('add') !== '1') return;
    const next = new URLSearchParams(searchParams);
    next.delete('add');
    setSearchParams(next, { replace: true });
    if (canAdd) openAdd();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, canAdd]);
}
