import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import TableFooter from '../../../components/ui/TableFooter';
import Tooltip from '../../../components/ui/Tooltip';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterPanel, MasterToolbar, MasterTabs, MasterSubTabs, MasterSearch,
  MasterScrollArea, MasterTable, MasterListEmpty, MasterListEmptyAction, MasterIcon,
  MkSr, MkCode, MkEntity, MkLine, MkPill, MkActions, MkAction, MkSwitch,
  type MasterColumn,
} from '../../../components/master-kit';
import MasterBackButton from '../../../components/ui/MasterBackButton';
import api from '../../../api';
import { useToast } from '../../../contexts/ToastContext';
import { useAuth } from '../../../contexts/AuthContext';
import { loadFailed, PER_PAGE, paginate, clmFetchAll, clmListLoad } from '../shared/clmShared';
import { ICO } from '../shared/ClmPageShell';
import { ClmTableSkeleton } from '../shared/clmKitForm';
import ClmTncWizardModal from './ClmTncWizardModal';

export function deriveShortCode(name: string): string {
  const cleaned = (name ?? '').trim();
  if (!cleaned) return 'CAT';
  const words = cleaned
    .replace(/[^A-Za-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter(Boolean);
  const initials = words.map(w => w.charAt(0)).join('').toUpperCase();
  const result = initials || cleaned.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return (result || 'CAT').slice(0, 12);
}

type Stamp = {
  created_at?: string | null; created_by?: number | null;
  creator?: { id: number; name: string } | null; created_by_name?: string | null;
};
type Cat = { id: number; code: string; name: string; status?: string | null } & Stamp;
type Lib = {
  id: number; code: string; segment: string; regulatory?: 'highly' | 'less' | null; category: string; content?: string | null; has_content?: boolean;
  in_use?: boolean; used_count?: number; used_in?: string[];
  status?: string | null;
} & Stamp;
type GlobalTnc = {
  category_id: number; category_code: string; category: string;
  id: number | null; code: string | null; content: string | null;
  status: string; updated_at: string | null;
};
type Seg = { id: number; code: string; name: string; regulatory_status: 'highly' | 'less'; buyer_consignee?: string | null; status?: string | null };
type TabKey = 'seg' | 'glob' | 'cat';
type DocType = 'Domestic' | 'International';
const docTypeOf = (category: string): DocType => (/^\s*international\b/i.test(category) ? 'International' : 'Domestic');

const ico = (children: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const IC_SEG = ico(<><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></>);
const IC_GLOBE = ico(<><circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></>);
const IC_CAT = ico(<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />);
const IC_HOME = ico(<><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" /></>);

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtIdDate = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${String(d.getDate()).padStart(2, '0')}-${MON[d.getMonth()]}-${d.getFullYear()}`;
};
const splitList = (s?: string | null) => String(s ?? '').split(',').map(x => x.trim()).filter(Boolean);
const previewCache = new Map<string, string>();
function tncPreviewText(html: string | null | undefined): string {
  const src = String(html ?? '');
  if (!src) return '';
  const hit = previewCache.get(src);
  if (hit !== undefined) return hit;
  const el = document.createElement('div');
  el.innerHTML = src.replace(/<(br|\/p|\/div|\/li|\/h[1-6])>/gi, ' ');
  const out = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (previewCache.size > 400) previewCache.clear();
  previewCache.set(src, out);
  return out;
}

function TextCell({ html, written }: { html?: string | null; written?: boolean }) {
  if (html == null && written) return <MkPill tone="green" dot>Terms written</MkPill>;
  const plain = tncPreviewText(html ?? null);
  if (!plain) return <span className="tnc-nil">Not written yet</span>;
  return (
    <Tooltip label={plain} maxWidth={460}>
      <span className="tnc-txt">{plain.length > 260 ? `${plain.slice(0, 260)}…` : plain}</span>
    </Tooltip>
  );
}

const IC_SHIELD = ico(<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />);
const IC_USER = ico(<><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>);

function TypeLine({ category }: { category: string }) {
  const t = docTypeOf(category);
  return <span className="tnc-meta tnc-meta--type"><span>{t === 'International' ? IC_GLOBE : IC_HOME}{t}</span></span>;
}

function SegCell({ r, segs }: { r: Lib; segs: Map<string, Seg> }) {
  const names = splitList(r.segment);
  if (!names.length) return <span className="tnc-nil">All segments</span>;
  const first = names[0];
  const seg = segs.get(first.trim().toLowerCase());
  const low = (r.regulatory ?? seg?.regulatory_status) === 'less';
  const cc = seg ? (seg.buyer_consignee === 'allowed' ? 'C≠C Allowed' : 'C≠C Not Allowed') : '';
  return (
    <MkEntity
      size="lg"
      icon={<>{IC_SEG}<i className={`tnc-ibadge ${low ? 'is-green' : 'is-red'}`}>{IC_SHIELD}</i></>}
      title={first}
      maxChars={30}
      extra={<>
        {seg?.code && <span className="tnc-chip">{seg.code}</span>}
        {names.length > 1 && <Tooltip label={names.slice(1).join(', ')}><span className="tnc-more">+{names.length - 1}</span></Tooltip>}
      </>}
    >
      <span className="tnc-meta">
        <span className={low ? 'is-lo' : 'is-hi'}>{IC_SHIELD}{low ? 'Low Regulatory' : 'High Regulatory'}</span>
        {cc && <><i className="tnc-meta__dot" /><span>{IC_USER}{cc}</span></>}
      </span>
    </MkEntity>
  );
}

export default function ClmTncPage() {
  const toast = useToast();
  const { user: authUser } = useAuth();
  const creatorOf = (r: Stamp) => r.creator?.name || r.created_by_name
    || (r.created_by != null && authUser && r.created_by === authUser.id ? authUser.name : '');

  const [tab, setTab]   = useState<TabKey>('seg');
  const [glob, setGlob] = useState<GlobalTnc[]>([]);
  const [cats, setCats] = useState<Cat[]>([]);
  const [lib, setLib]   = useState<Lib[]>([]);
  const [segs, setSegs] = useState<Seg[]>([]);
  const [catsLoading, setCatsLoading] = useState(true);
  const [libLoading, setLibLoading]   = useState(true);
  const [globLoading, setGlobLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [sub, setSub] = useState<DocType>('Domestic');
  const [page, setPage]     = useState(1);
  const [rpp, setRpp]       = useState(PER_PAGE);

  const loadCats = () => {
    const { hit, fresh } = clmListLoad<{ status: boolean; data: Cat[] }>('/clm/tnc-categories', {});
    if (hit) setCats(hit.data ?? []);
    if (!fresh) { setCatsLoading(false); return; }
    setCatsLoading(!hit);
    fresh.then(c => setCats(c.data ?? []))
      .catch((e) => { if (!hit) loadFailed(toast, 'the Terms and Conditions data', e); })
      .finally(() => setCatsLoading(false));
  };
  const loadGlob = () => {
    api.get<{ status: boolean; data: GlobalTnc[] }>('/clm/tnc-global')
      .then(g => setGlob(g.data.data ?? []))
      .catch(() => setGlob([]))
      .finally(() => setGlobLoading(false));
  };
  const loadLib = () => {
    Promise.all([
      api.get<{ status: boolean; data: Lib[] }>('/clm/tnc-library'),
      clmFetchAll<Seg>('/clm/segments', { lite: 1 }),
    ]).then(([l, s]) => { setLib(l.data.data ?? []); setSegs(s); })
      .catch((e) => loadFailed(toast, 'the Terms and Conditions data', e))
      .finally(() => setLibLoading(false));
  };
  const reload = () => { loadCats(); loadLib(); loadGlob(); };
  useEffect(() => { reload(); }, []);

  const written = useMemo(() => glob.filter(r => r.id), [glob]);
  const pending = useMemo(() => glob.filter(r => !r.id), [glob]);

  const [libEdit, setLibEdit] = useState<Lib | null>(null);
  const [libOpen, setLibOpen] = useState(false);
  const [globEdit, setGlobEdit] = useState<GlobalTnc | null>(null);
  const [globOpen, setGlobOpen] = useState(false);
  const [globAdding, setGlobAdding] = useState(false);

  const openLib = (r: Lib | null) => { setLibEdit(r); setLibOpen(true); };
  const openGlob = (r: GlobalTnc | null) => { setGlobAdding(!r); setGlobEdit(r); setGlobOpen(true); };
  const closeGlob = () => { setGlobOpen(false); setGlobEdit(null); setGlobAdding(false); };
  const pickable = useMemo(
    () => (globAdding ? cats.filter(c => c.status !== 'inactive' && pending.some(p => p.category === c.name)) : cats.filter(c => c.name === globEdit?.category)),
    [cats, pending, globAdding, globEdit],
  );
  const activeCats = useMemo(() => cats.filter(c => c.status !== 'inactive'), [cats]);
  const segOpts = useMemo(
    () => segs.filter(s => s.name).map(s => ({ name: s.name, regulatory_status: s.regulatory_status, code: s.code, buyer_consignee: s.buyer_consignee, status: s.status })),
    [segs],
  );
  const nextTncCode = useMemo(() => {
    let maxN = 0;
    for (const code of [...lib.map(x => x.code), ...glob.map(x => x.code)]) {
      const m = /^TNC-(\d+)$/i.exec(code ?? '');
      if (m) { const n = parseInt(m[1], 10); if (n > maxN) maxN = n; }
    }
    return `TNC-${String(maxN + 1).padStart(3, '0')}`;
  }, [lib, glob]);

  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    const add = searchParams.get('add');
    if (!add) return;
    const next = new URLSearchParams(searchParams); next.delete('add');
    setSearchParams(next, { replace: true });
    if (add === 'global') { setTab('glob'); openGlob(null); } else { setTab('seg'); openLib(null); }
  }, [searchParams, setSearchParams]);

  const [statusBusy, setStatusBusy] = useState<number | null>(null);
  const [catBusy, setCatBusy] = useState<number | null>(null);
  const toggleCat = async (r: Cat) => {
    if (catBusy != null) return;
    const next = r.status === 'inactive' ? 'active' : 'inactive';
    setCatBusy(r.id);
    try {
      const res = await api.put<{ data?: { status?: string | null } }>(`/clm/tnc-categories/${r.id}`, { status: next });
      const saved = res.data?.data?.status ?? 'active';
      if (saved !== next) {
        toast.error(`Could not ${next === 'active' ? 'activate' : 'deactivate'} ${r.code}`, 'The status was not saved. Please try again.');
        return;
      }
      setCats(list => list.map(x => (x.id === r.id ? { ...x, status: next } : x)));
      loadGlob();
      toast.success(`Document Category ${r.code} ${next === 'active' ? 'activated' : 'deactivated'}`, r.name);
    } catch (e: any) {
      toast.error(`Could not ${next === 'active' ? 'activate' : 'deactivate'} ${r.code}`, e?.response?.data?.message ?? 'Please try again.');
    } finally {
      setCatBusy(null);
    }
  };
  const [libBusy, setLibBusy] = useState<number | null>(null);
  const toggleLib = async (r: Lib) => {
    if (libBusy != null) return;
    const next = r.status === 'inactive' ? 'active' : 'inactive';
    setLibBusy(r.id);
    try {
      const res = await api.put<{ data?: { status?: string | null } }>(`/clm/tnc-library/${r.id}`, { status: next });
      const saved = res.data?.data?.status ?? 'active';
      if (saved !== next) {
        toast.error(`Could not ${next === 'active' ? 'activate' : 'deactivate'} ${r.code}`, 'The status was not saved. Please try again.');
        return;
      }
      setLib(list => list.map(x => (x.id === r.id ? { ...x, status: next } : x)));
      toast.success(`T&C ${r.code} ${next === 'active' ? 'activated' : 'deactivated'}`, r.category);
    } catch (e: any) {
      toast.error(`Could not ${next === 'active' ? 'activate' : 'deactivate'} ${r.code}`, e?.response?.data?.message ?? 'Please try again.');
    } finally {
      setLibBusy(null);
    }
  };
  const toggleGlobal = async (r: GlobalTnc) => {
    if (statusBusy != null || !r.id) return;
    const next = r.status === 'inactive' ? 'active' : 'inactive';
    setStatusBusy(r.category_id);
    try {
      // Status only: the server keeps the existing text when content is not sent.
      await api.put('/clm/tnc-global', { category: r.category, status: next });
      setGlob(list => list.map(g => (g.category_id === r.category_id ? { ...g, status: next } : g)));
      toast.success(`T&C ${r.code ?? ''} ${next === 'active' ? 'activated' : 'deactivated'}`, r.category);
    } catch (e: any) {
      toast.error(`Could not ${next === 'active' ? 'activate' : 'deactivate'} ${r.code ?? 'the T&C'}`, e?.response?.data?.message ?? 'Please try again.');
    } finally {
      setStatusBusy(null);
    }
  };

  const q = search.trim().toLowerCase();
  const libOfType = useMemo(() => lib.filter(r => docTypeOf(r.category) === sub), [lib, sub]);
  const globOfType = useMemo(() => written.filter(r => docTypeOf(r.category) === sub), [written, sub]);
  const libRows = useMemo(() => (!q ? libOfType : libOfType.filter(r =>
    `${r.code} ${r.category} ${r.segment} ${r.regulatory === 'less' ? 'low regulatory' : 'high regulatory'} ${tncPreviewText(r.content ?? null).slice(0, 2000)}`.toLowerCase().includes(q))), [libOfType, q]);
  const globRows = useMemo(() => (!q ? globOfType : globOfType.filter(r =>
    `${r.code ?? ''} ${r.category} ${tncPreviewText(r.content).slice(0, 2000)}`.toLowerCase().includes(q))), [globOfType, q]);
  const inTab = tab === 'seg' ? lib : written;
  const domesticCount = inTab.filter(r => docTypeOf(r.category) === 'Domestic').length;
  const catRows = useMemo(() => (!q ? cats : cats.filter(r => `${r.code} ${r.name}`.toLowerCase().includes(q))), [cats, q]);

  const total = tab === 'seg' ? libRows.length : tab === 'glob' ? globRows.length : catRows.length;
  const loading = tab === 'seg' ? libLoading : tab === 'glob' ? globLoading : catsLoading;
  const libPage = paginate(libRows, page, rpp);
  const globPage = paginate(globRows, page, rpp);
  const catPage = paginate(catRows, page, rpp);
  const start = (tab === 'seg' ? libPage : tab === 'glob' ? globPage : catPage).start;
  const safePage = (tab === 'seg' ? libPage : tab === 'glob' ? globPage : catPage).safePage;

  const tabs = useMemo(() => [
    { key: 'seg' as const, label: "Segment wise T&C's", icon: IC_SEG, count: libLoading ? null : lib.length },
    { key: 'glob' as const, label: "Global T&C's", icon: IC_GLOBE, count: globLoading ? null : written.length },
    { key: 'cat' as const, label: 'Document Categories', icon: IC_CAT, count: catsLoading ? null : cats.length },
  ], [lib.length, written.length, cats.length, libLoading, globLoading, catsLoading]);

  const catCode = useMemo(() => new Map(cats.map(c => [c.name.trim().toLowerCase(), c.code])), [cats]);
  const segByName = useMemo(() => new Map(segs.map(x => [x.name.trim().toLowerCase(), x])), [segs]);
  const libCols: MasterColumn<Lib>[] = [
    { key: 'sr', label: 'Sr. No', width: 40, align: 'left', render: (_r, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'T&C ID', width: 84,
      render: r => <MkCode code={r.code} date={fmtIdDate(r.created_at) || undefined} dateTitle="T&C created on" /> },
    { key: 'cat', label: 'Document Category', width: 250, align: 'left',
      render: r => (
        <MkEntity size="lg" icon={IC_CAT} title={r.category} maxChars={30}
          extra={catCode.get(r.category.trim().toLowerCase()) ? <span className="tnc-chip">{catCode.get(r.category.trim().toLowerCase())}</span> : undefined}>
          <TypeLine category={r.category} />
        </MkEntity>
      ) },
    { key: 'seg', label: 'Segment', width: 330, align: 'left', render: r => <SegCell r={r} segs={segByName} /> },
    { key: 'txt', label: 'Terms & Conditions', width: 420, align: 'left', render: r => <TextCell html={r.content} written={r.has_content} /> },
    { key: 'act', label: 'Action', width: 130,
      render: r => (
        <MkActions>
          <MkAction icon={MasterIcon.edit()} label={`Edit ${r.code}`} onClick={() => openLib(r)} />
          <MkSwitch
            on={r.status !== 'inactive'}
            busy={libBusy === r.id}
            disabled={libBusy != null}
            onClick={() => void toggleLib(r)}
            label={r.status !== 'inactive' ? 'Active — click to deactivate' : 'Inactive — click to activate'}
          />
        </MkActions>
      ) },
  ];
  const globCols: MasterColumn<GlobalTnc>[] = [
    { key: 'sr', label: 'Sr. No', width: 40, align: 'left', render: (_r, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'T&C ID', width: 84,
      render: r => <MkCode code={r.code ?? '—'} date={fmtIdDate(r.updated_at) || undefined} dateTitle="T&C last updated on" /> },
    { key: 'cat', label: 'Document Category', width: 290, align: 'left',
      render: r => (
        <MkEntity size="lg" icon={IC_CAT} title={r.category} maxChars={34}
          extra={r.category_code ? <span className="tnc-chip">{r.category_code}</span> : undefined}>
          <TypeLine category={r.category} />
        </MkEntity>
      ) },
    { key: 'txt', label: 'Terms & Conditions', width: 620, align: 'left', render: r => <TextCell html={r.content} /> },
    { key: 'act', label: 'Action', width: 130,
      render: r => (
        <MkActions>
          <MkAction icon={MasterIcon.edit()} label={`Edit ${r.code ?? r.category}`} onClick={() => openGlob(r)} />
          <MkSwitch
            on={r.status !== 'inactive'}
            busy={statusBusy === r.category_id}
            disabled={statusBusy != null}
            onClick={() => void toggleGlobal(r)}
            label={r.status !== 'inactive' ? 'Active — click to deactivate' : 'Inactive — click to activate'}
          />
        </MkActions>
      ) },
  ];
  const catCols: MasterColumn<Cat>[] = [
    { key: 'sr', label: 'Sr. No', width: 40, align: 'left', render: (_r, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Document Category ID', width: 130,
      render: r => <MkCode code={r.code} date={fmtIdDate(r.created_at) || undefined} dateTitle="Category created on" /> },
    { key: 'name', label: 'Document Category', width: 900, align: 'left',
      render: r => (
        <MkEntity size="lg" icon={IC_CAT} title={r.name} maxChars={70}>
          <MkLine teal icon={MasterIcon.user()}>Created by {creatorOf(r) || 'Admin'}</MkLine>
        </MkEntity>
      ) },
    { key: 'act', label: 'Action', width: 130,
      render: r => (
        <MkActions>
          <MkSwitch
            on={r.status !== 'inactive'}
            busy={catBusy === r.id}
            disabled={catBusy != null}
            onClick={() => void toggleCat(r)}
            label={r.status !== 'inactive' ? 'Active — click to deactivate' : 'Inactive — click to activate'}
          />
        </MkActions>
      ) },
  ];

  const placeholder = tab === 'seg' ? 'Search by T&C ID, document category, segment or text...'
    : tab === 'glob' ? 'Search by T&C ID, document category or text...'
      : 'Search by document category ID or document category...';
  const unit = tab === 'cat' ? (total === 1 ? 'document category' : 'document categories') : (total === 1 ? 'T&C' : "T&C's");

  const empty = tab === 'seg' ? (
    <MasterListEmpty icon={IC_SEG} title={q ? "No segment wise T&C's match" : `No ${sub.toLowerCase()} segment wise T&C's yet`}>
      {q ? <>Try a different search.</> : <>Use <MasterListEmptyAction onClick={() => openLib(null)}>Add Segment wise T&amp;C</MasterListEmptyAction> to create the first record.</>}
    </MasterListEmpty>
  ) : tab === 'glob' ? (
    <MasterListEmpty icon={IC_GLOBE} title={q ? "No global T&C's match" : `No ${sub.toLowerCase()} global T&C's yet`}>
      {q ? <>Try a different search.</> : <>Use <MasterListEmptyAction onClick={() => openGlob(null)}>Add Global T&amp;C</MasterListEmptyAction> to create the first record.</>}
    </MasterListEmpty>
  ) : (
    <MasterListEmpty icon={IC_CAT} title={q ? 'No document categories match' : 'No document categories yet'}>
      {q ? <>Try a different search.</> : <>Document categories will appear here.</>}
    </MasterListEmpty>
  );

  return (
    <MasterPage className="clm-page tnc-kit">
      <style>{`
        .tnc-kit .mk-pill.is-red > i { box-shadow: 0 0 0 3px rgba(239, 68, 68, .18); }
        .tnc-kit .mk-tbl tbody tr.is-off .mk-entity__ico { background: linear-gradient(140deg,#cbd5e1,#94a3b8); box-shadow: none; }
        [data-bs-theme="dark"] .tnc-kit .mk-tbl tbody tr.is-off .mk-entity__ico { background: rgba(34, 211, 238, .12); box-shadow: inset 0 0 0 1px rgba(34, 211, 238, .28); }
        .tnc-kit .mk-entity__ico { position: relative; overflow: visible; }
        .tnc-kit .tnc-ibadge { box-sizing: border-box; position: absolute; right: -4px; bottom: -4px; width: 15px; height: 15px; display: flex; align-items: center; justify-content: center; border: 2px solid #fff; border-radius: 50%; color: #fff; }
        .tnc-kit .tnc-ibadge svg { width: 8px; height: 8px; fill: none; stroke: #fff; stroke-width: 2.8; }
        .tnc-kit .tnc-ibadge.is-red { background: #ef4444; }
        .tnc-kit .tnc-ibadge.is-green { background: #10b981; }
        .tnc-kit .tnc-chip { flex-shrink: 0; display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border: 1px solid #a5e6f1; border-radius: 6px; background: #ecfeff; font: 800 10.5px/1 var(--mk-font, 'DM Sans', sans-serif); color: #0e7490; white-space: nowrap; }
        .tnc-kit .tnc-meta { display: flex; align-items: center; gap: 6px; min-width: 0; margin-top: 3px; font: 500 11px/1.2 var(--mk-font, 'DM Sans', sans-serif); color: #64748b; white-space: nowrap; overflow: hidden; }
        .tnc-kit .tnc-meta > span { display: inline-flex; align-items: center; gap: 4px; }
        .tnc-kit .tnc-meta svg { flex: none; width: 12px; height: 12px; color: #0891b2; }
        .tnc-kit .tnc-meta .is-hi svg { color: #ef4444; }
        .tnc-kit .tnc-meta .is-lo svg { color: #10b981; }
        .tnc-kit .tnc-meta__dot { flex: none; width: 3px; height: 3px; border-radius: 50%; background: #a5c4cf; }
        .tnc-kit .tnc-meta--type { font-weight: 600; color: var(--mk-teal-700, #0e7490); }
        [data-bs-theme="dark"] .tnc-kit .tnc-meta.tnc-meta--type { color: #67e8f9; }
        [data-bs-theme="dark"] .tnc-kit .tnc-meta { color: #94a3b8; }
        .tnc-kit .mk-line svg { flex-shrink: 0; }
        .tnc-kit .mk-line--teal { align-items: center; gap: 5px; }
        [data-bs-theme="dark"] .tnc-kit .tnc-chip { background: rgba(34,211,238,.1); border-color: rgba(34,211,238,.3); color: #67e8f9; }
        [data-bs-theme="dark"] .tnc-kit .tnc-ibadge { border-color: #09141a; }
        .tnc-kit .tnc-txt { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; white-space: normal; overflow-wrap: anywhere; font: 500 11.5px/1.45 var(--mk-font, 'DM Sans', sans-serif); color: #334155; }
        .tnc-kit .tnc-nil { font: 600 11.5px/1 var(--mk-font, 'DM Sans', sans-serif); color: #94a3b8; }
        .tnc-kit .tnc-segs { display: inline-flex; flex-direction: column; align-items: flex-start; gap: 5px; }
        .tnc-kit .tnc-segs__row { display: inline-flex; align-items: center; gap: 5px; }
        .tnc-kit .tnc-seg { display: inline-flex; align-items: center; padding: 4px 10px; border-radius: 999px; background: #ecfeff; border: 1px solid #bfe9f1; font: 700 10.5px/1.2 var(--mk-font, 'DM Sans', sans-serif); color: #0e7490; white-space: nowrap; }
        .tnc-kit .tnc-more { display: inline-flex; align-items: center; justify-content: center; height: 21px; min-width: 28px; padding: 0 8px; border-radius: 999px; border: 1px solid #bfe9f1; background: #ecfeff; font: 800 10px/1 var(--mk-font, 'DM Sans', sans-serif); color: #0e7490; cursor: default; }
        [data-bs-theme="dark"] .tnc-kit .tnc-txt { color: #cbd5e1; }
        [data-bs-theme="dark"] .tnc-kit :is(.tnc-seg, .tnc-more) { background: rgba(34,211,238,.1); border-color: rgba(34,211,238,.3); color: #67e8f9; }
      `}</style>

      <MasterHeader
        icon={ICO.hTnc}
        title="Terms & Conditions"
        subtitle="Build reusable legal T&C structures and attach them to agreements and trade documents."
        actions={<>
          <MasterBackButton />
          <MasterHeaderButton onClick={() => { setTab('seg'); openLib(null); }}>{MasterIcon.plus(13, 2.6)}Add Segment wise T&amp;C</MasterHeaderButton>
          <Tooltip label={!globLoading && !pending.length ? 'Every document category already has a global T&C — edit it from the list' : ''}>
            <MasterHeaderButton onClick={() => { setTab('glob'); openGlob(null); }} disabled={globLoading || !pending.length}>{MasterIcon.plus(13, 2.6)}Add Global T&amp;C</MasterHeaderButton>
          </Tooltip>
        </>}
      />

      <MasterPanel>
        <MasterToolbar
          tabs={<MasterTabs<TabKey> ariaLabel="Terms and Conditions" value={tab} onChange={(k) => { setTab(k); setPage(1); setSearch(''); }} tabs={tabs} />}
        >
          <MasterSearch
            key={tab}
            name="tnc-list-search"
            value={search}
            onSearch={(v) => { setSearch(v.trim()); setPage(1); }}
            placeholder={placeholder}
          />
        </MasterToolbar>

        {tab !== 'cat' && (
          <MasterSubTabs<DocType>
            list
            ariaLabel="Document type"
            value={sub}
            onChange={(k) => { setSub(k); setPage(1); }}
            tabs={[
              { key: 'Domestic', label: 'Domestic Document Type', icon: IC_HOME, count: loading ? undefined : domesticCount },
              { key: 'International', label: 'International Document Type', icon: IC_GLOBE, count: loading ? undefined : inTab.length - domesticCount },
            ]}
          />
        )}

        <MasterScrollArea>
          {loading ? (
            tab === 'seg' ? <ClmTableSkeleton columns={libCols} /> : tab === 'glob' ? <ClmTableSkeleton columns={globCols} /> : <ClmTableSkeleton columns={catCols} />
          ) : total === 0 ? empty
            : tab === 'seg' ? <MasterTable columns={libCols} rows={libPage.slice} rowKey={r => r.id} rowClassName={r => (r.status === 'inactive' ? 'is-off' : undefined)} empty="" />
              : tab === 'glob' ? <MasterTable columns={globCols} rows={globPage.slice} rowKey={r => r.category_id} rowClassName={r => (r.status === 'inactive' ? 'is-off' : undefined)} empty="" />
                : <MasterTable columns={catCols} rows={catPage.slice} rowKey={r => r.id} rowClassName={r => (r.status === 'inactive' ? 'is-off' : undefined)} empty="" />}
        </MasterScrollArea>
        <TableFooter unit={unit}
          total={total}
          page={safePage}
          pageSize={rpp}
          onPage={setPage}
          onPageSize={(n) => { setRpp(n); setPage(1); }}
          pageSizeOptions={[10, 25, 50]}
          loading={loading}
        />
      </MasterPanel>

      <ClmTncWizardModal
        open={libOpen}
        existing={libEdit}
        cats={activeCats}
        segments={segOpts}
        library={lib}
        nextCode={libEdit?.code ?? nextTncCode}
        onClose={() => { setLibOpen(false); setLibEdit(null); }}
        onSaved={() => { setLibOpen(false); setLibEdit(null); reload(); }}
      />
      <ClmTncWizardModal
        open={globOpen}
        scope="global"
        existing={globEdit ? { id: globEdit.id ?? 0, code: globEdit.code ?? '', segment: '', regulatory: null, category: globEdit.category, content: globEdit.content } : null}
        cats={pickable}
        segments={[]}
        nextCode={nextTncCode}
        onClose={closeGlob}
        onSaved={() => { closeGlob(); reload(); }}
      />

    </MasterPage>
  );
}
