import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import TableFooter from '../../../components/ui/TableFooter';
import Tooltip from '../../../components/ui/Tooltip';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterPanel, MasterToolbar, MasterToolbarTitle, MasterSearch,
  MasterScrollArea, MasterTable, MasterListEmpty, MasterListEmptyAction, MasterIcon,
  MkSr, MkCode, MkEntity, MkLine, MkPill, MkActions, MkAction, MkSwitch, MkSpin,
  MasterFormOverlay, MasterFormBox, MasterFormBody, MasterPopupHeader, MasterPopupFooter, MasterPopupCard,
  MasterPopupNote, MasterPopupButton, MasterFormGrid, MasterField, MasterInput, MasterPicker,
  type MasterColumn, type MasterPickOption,
} from '../../../components/master-kit';
import MasterBackButton from '../../../components/ui/MasterBackButton';
import api from '../../../api';
import { lazyPage } from '../../../utils/lazyPage';
import { saveBlobResponse } from '../../../utils/downloadFile';
import { useToast } from '../../../contexts/ToastContext';
import { useAuth } from '../../../contexts/AuthContext';
import { PER_PAGE, clmBlobProblem, clmListLoad } from './clmShared';
import { ClmKitFormStyles, ClmAutoCode, ClmCharCount, ClmTableSkeleton } from './clmKitForm';
import { AuthorityForm } from '../compliance/ClmAuthorityPage';

export type ClmDocMasterConfig = {
  key: string;
  endpoint: string;
  headerIcon: ReactNode;
  icon: ReactNode;
  title: string;
  subtitle: string;
  detailsTitle: string;
  detailsSub: string;
  searchPlaceholder: string;
  idLabel: string;
  nameLabel: string;
  codeLabel: string;
  statusLabel: string;
  authFieldLabel: string;
  namePlaceholder: string;
  noun: string;
  nounPlural: string;
  Noun: string;
  NounPlural: string;
  formAddSub: string;
  formEditSub: string;
  cardTitle: string;
  cardSub: string;
  exportFile: string;
  sample: { name: string; auth: string };
};

type Doc = {
  id: number; code: string; name: string; authority: string; authority_names?: string;
  status: 'active' | 'inactive'; in_use?: boolean; used_in?: string[];
  created_at?: string | null; created_by?: number | null;
  creator?: { id: number; name: string } | null; created_by_name?: string | null;
};
type Authority = {
  id: number; code: string; name: string; status?: string; description?: string | null;
  created_by?: number | null; creator?: { id: number; name: string } | null; created_by_name?: string | null;
};
type DocStatus = 'active' | 'inactive';
type ListBody = { status: boolean; data: Doc[]; count?: number; total?: number; next_code?: string };

const loadImport = () => import('./ClmDocMasterImport');
const ClmDocMasterImport = lazyPage(loadImport);
const warmImport = () => { void loadImport().catch(() => {}); };

const AUTH_ICO = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="6" /><path d="M15.48 12.89 17 22l-5-3-5 3 1.52-9.11" /></svg>;
const NAME_MAX = 255;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtIdDate = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${String(d.getDate()).padStart(2, '0')}-${MON[d.getMonth()]}-${d.getFullYear()}`;
};
const fmtDate = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB');
};
const splitList = (s?: string | null) => String(s ?? '').split(',').map(x => x.trim()).filter(Boolean);
const findAuth = (list: Authority[], token: string, name?: string) => {
  const t = token.trim().toLowerCase();
  const n = (name ?? '').trim().toLowerCase();
  return list.find(a => String(a.id) === token.trim())
    ?? list.find(a => a.name.trim().toLowerCase() === t || (!!n && a.name.trim().toLowerCase() === n));
};

function AuthCell({ names, onMore }: { names: string[]; onMore: () => void }) {
  if (!names.length) return <span className="cdm-nil">—</span>;
  const first = names[0];
  const short = first.length > 22 ? `${first.slice(0, 22).trimEnd()}…` : first;
  return (
    <span className="cdm-auths">
      <Tooltip label={first}><span className="cdm-auth">{AUTH_ICO}{short}</span></Tooltip>
      {names.length > 1 && (
        <Tooltip label={`View all ${names.length} issuing authorities`}>
          <button type="button" className="cdm-amore" onClick={onMore} aria-label={`View all ${names.length} issuing authorities`}>+{names.length - 1}</button>
        </Tooltip>
      )}
    </span>
  );
}

export default function ClmDocMasterPage({ cfg }: { cfg: ClmDocMasterConfig }) {
  const toast = useToast();
  const { user: authUser } = useAuth();
  const creatorOf = (r: Doc) => r.creator?.name || r.created_by_name
    || (r.created_by != null && authUser && r.created_by === authUser.id ? authUser.name : '');

  const [rows, setRows]         = useState<Doc[]>([]);
  const [count, setCount]       = useState(0);
  const [nextCode, setNextCode] = useState('');
  const [auths, setAuths]       = useState<Authority[]>([]);
  const [loading, setLoading]   = useState(true);
  const [search, setSearch]     = useState('');
  const [page, setPage]         = useState(1);
  const [rpp, setRpp]           = useState(PER_PAGE);

  const [editing, setEditing]       = useState<Doc | null>(null);
  const [modalOpen, setModalOpen]   = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exporting, setExporting]   = useState(false);
  useEffect(() => { const t = window.setTimeout(warmImport, 1200); return () => window.clearTimeout(t); }, []);

  const authsReq = useRef<Promise<Authority[]> | null>(null);
  const ensureAuths = () => {
    authsReq.current ??= api.get<{ status: boolean; data: Authority[] }>('/clm/authorities', { params: { next_code: 0 } })
      .then(({ data }) => { const list = data.data ?? []; setAuths(list); return list; })
      .catch(() => { authsReq.current = null; return [] as Authority[]; });
    return authsReq.current;
  };
  const openForm = (row: Doc | null) => { void ensureAuths().then(() => { setEditing(row); setModalOpen(true); }); };
  const openAdd = () => openForm(null);
  const [authView, setAuthView] = useState<Doc | null>(null);
  const openAuthView = (row: Doc) => { void ensureAuths().then(() => setAuthView(row)); };

  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get('add') !== '1') return;
    openAdd();
    const next = new URLSearchParams(searchParams); next.delete('add');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const reqRef = useRef(0);
  const reload = () => {
    const token = ++reqRef.current;
    const apply = (data: ListBody) => {
      if (token !== reqRef.current) return;
      setRows(data.data ?? []);
      setCount(Number(data.total ?? data.count ?? 0));
      if (data.next_code) setNextCode(data.next_code);
    };
    const { hit, fresh } = clmListLoad<ListBody>(cfg.endpoint, {
      page, per_page: rpp,
      ...(search ? { search } : {}),
      ...(page > 1 || search ? { next_code: 0 } : {}),
    });
    if (hit) apply(hit);
    if (!fresh) { setLoading(false); return; }
    setLoading(!hit);
    fresh.then(apply)
      .catch(() => { if (token === reqRef.current && !hit) toast.error('Load failed', `Could not load ${cfg.nounPlural}`); })
      .finally(() => { if (token === reqRef.current) setLoading(false); });
  };
  useEffect(() => {
    const t = setTimeout(() => { reload(); }, 60);
    return () => clearTimeout(t);
  }, [page, rpp, search]);

  const [statusBusy, setStatusBusy] = useState<number | null>(null);
  const [statusNow, setStatusNow] = useState<Record<number, DocStatus>>({});
  useEffect(() => { setStatusNow({}); }, [rows]);
  const statusOf = (r: Doc): DocStatus => statusNow[r.id] ?? (r.status === 'inactive' ? 'inactive' : 'active');
  const toggleStatus = async (r: Doc) => {
    if (statusBusy != null) return;
    const next: DocStatus = statusOf(r) === 'active' ? 'inactive' : 'active';
    setStatusBusy(r.id);
    try {
      await api.put(`${cfg.endpoint}/${r.id}`, { status: next });
      setStatusNow(m => ({ ...m, [r.id]: next }));
      toast.success(`${cfg.Noun} ${r.code} ${next === 'active' ? 'activated' : 'deactivated'}`, r.name);
      reload();
    } catch (e: any) {
      toast.error(`Could not ${next === 'active' ? 'activate' : 'deactivate'} ${r.code}`, e?.response?.data?.message ?? 'Please try again.');
    } finally {
      setStatusBusy(null);
    }
  };

  const onSave = async (form: { name: string; authority: string }, id?: number) => {
    try {
      if (id) { await api.put(`${cfg.endpoint}/${id}`, form); toast.success('Updated', `${form.name} saved`); }
      else    { await api.post(cfg.endpoint, form);           toast.success('Added',   `${form.name} added`); }
      setModalOpen(false); setEditing(null); reload();
    } catch (e: any) {
      const status = e?.response?.status;
      const err = e?.response?.data?.errors as Record<string, string[]> | undefined;
      const first = err ? Object.values(err)[0]?.[0] : undefined;
      if (!(status === 422 && err && Object.keys(err).length)) {
        toast.error('Save failed', first ?? e?.response?.data?.message ?? 'Could not save');
      }
      throw e;
    }
  };

  const exportList = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const res = await api.get<Blob>(`${cfg.endpoint}/export`, { params: { ...(search ? { search } : {}), format: 'xlsx' }, responseType: 'blob' });
      const name = saveBlobResponse(res, `${cfg.exportFile}.xlsx`);
      toast.success('Export ready', `${name} has been downloaded.`);
    } catch (e) {
      toast.error('Export failed', await clmBlobProblem(e, `Could not export the ${cfg.nounPlural}. Please try again.`));
    } finally {
      setExporting(false);
    }
  };

  const start = (page - 1) * rpp;
  const columns: MasterColumn<Doc>[] = [
    { key: 'sr', label: 'Sr. No', width: 70, align: 'left', render: (_r, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: cfg.idLabel, width: 140, align: 'left',
      render: r => <MkCode code={r.code} date={fmtIdDate(r.created_at) || undefined} dateTitle={`${cfg.Noun} created on`} /> },
    { key: 'name', label: cfg.nameLabel, width: 480, align: 'left',
      render: r => (
        <MkEntity size="lg" icon={cfg.icon} title={r.name} maxChars={48}>
          <MkLine teal icon={MasterIcon.user()}>Created by {creatorOf(r) || '—'}</MkLine>
        </MkEntity>
      ) },
    { key: 'auth', label: 'Issuing Authority', width: 320, align: 'left', render: r => <AuthCell names={splitList(r.authority_names)} onMore={() => openAuthView(r)} /> },
    { key: 'act', label: 'Action', width: 130,
      render: r => (
        <MkActions>
          <MkAction icon={MasterIcon.edit()} label={`Edit ${r.code}`} onClick={() => openForm(r)} />
          <MkSwitch
            on={statusOf(r) === 'active'}
            busy={statusBusy === r.id}
            disabled={statusBusy != null}
            onClick={() => void toggleStatus(r)}
            label={statusOf(r) === 'active' ? 'Active — click to deactivate' : 'Inactive — click to activate'}
          />
        </MkActions>
      ) },
  ];

  return (
    <MasterPage className="cdm-kit" busy={exporting}>
      <style>{`
        .cdm-kit .mk-tbl tbody tr.is-off .mk-entity__ico { background: linear-gradient(140deg,#cbd5e1,#94a3b8); box-shadow: none; }
        .cdm-kit .cdm-nil { font: 600 11.5px/1 var(--mk-font, 'DM Sans', sans-serif); color: #94a3b8; }
        .cdm-kit .cdm-auths { display: inline-flex; align-items: center; gap: 5px; flex-wrap: nowrap; }
        .cdm-kit .cdm-auth { display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; border-radius: 999px; background: #ecfeff; border: 1px solid #bfe9f1; font: 700 10.5px/1.2 var(--mk-font, 'DM Sans', sans-serif); letter-spacing: .1px; color: #0e7490; white-space: nowrap; }
        .cdm-kit .cdm-auth svg { width: 11px; height: 11px; }
        .cdm-kit .cdm-amore { display: inline-flex; align-items: center; justify-content: center; height: 21px; min-width: 28px; padding: 0 8px; border-radius: 999px; border: 1px solid #bfe9f1; background: #ecfeff; font: 800 10px/1 var(--mk-font, 'DM Sans', sans-serif); letter-spacing: .2px; color: #0e7490; cursor: pointer; transition: background .15s, color .15s, transform .15s; }
        .cdm-kit .cdm-amore:hover { background: linear-gradient(135deg,#22d3ee,#0891b2); color: #fff; border-color: transparent; transform: translateY(-1px); }
        .cdm-kit .cdm-amore:focus-visible { outline: 2px solid #22d3ee; outline-offset: 2px; }
        [data-bs-theme="dark"] .cdm-kit :is(.cdm-auth, .cdm-amore) { background: rgba(34,211,238,.1); border-color: rgba(34,211,238,.3); color: #67e8f9; }
      `}</style>

      <MasterHeader
        icon={cfg.headerIcon}
        title={cfg.title}
        subtitle={cfg.subtitle}
        actions={<>
          <MasterBackButton />
          <MasterHeaderButton ghost onPointerEnter={warmImport} onFocus={warmImport} onClick={() => setImportOpen(true)}>{MasterIcon.upload(14, 2.4)}Import Bulk {cfg.NounPlural}</MasterHeaderButton>
          <Tooltip label={count ? `Download the ${cfg.nounPlural} in this list as Excel` : `No ${cfg.nounPlural} to export`}>
            <MasterHeaderButton onClick={() => void exportList()} disabled={exporting || !count} aria-busy={exporting || undefined}>
              {exporting ? <MkSpin /> : MasterIcon.download(14, 2.4)}
              {exporting ? 'Exporting…' : `Export ${cfg.NounPlural}`}
            </MasterHeaderButton>
          </Tooltip>
          <MasterHeaderButton onClick={openAdd}>{MasterIcon.plus(13, 2.6)}Add {cfg.Noun}</MasterHeaderButton>
        </>}
      />

      <MasterPanel>
        <MasterToolbar tabs={<MasterToolbarTitle icon={cfg.icon} title={cfg.detailsTitle} sub={cfg.detailsSub} />}>
          <MasterSearch
            name={`${cfg.key}-list-search`}
            value={search}
            onSearch={(v) => { setSearch(v.trim()); setPage(1); }}
            placeholder={cfg.searchPlaceholder}
          />
        </MasterToolbar>

        <MasterScrollArea>
          {loading ? (
            <ClmTableSkeleton columns={columns} rows={Math.max(1, Math.min(rpp, rows.length || 8))} />
          ) : rows.length === 0 ? (
            <MasterListEmpty icon={cfg.icon} title={search ? `No ${cfg.nounPlural} match` : `No ${cfg.nounPlural} yet`}>
              {search
                ? <>Try a different search.</>
                : <>Use <MasterListEmptyAction onClick={openAdd}>Add {cfg.Noun}</MasterListEmptyAction> or Import Bulk {cfg.NounPlural} to create the first record.</>}
            </MasterListEmpty>
          ) : (
            <MasterTable
              columns={columns}
              rows={rows}
              rowKey={r => r.id}
              rowClassName={r => (statusOf(r) === 'inactive' ? 'is-off' : undefined)}
              empty=""
            />
          )}
        </MasterScrollArea>
        <TableFooter unit={count === 1 ? cfg.noun : cfg.nounPlural}
          total={count}
          page={page}
          pageSize={rpp}
          onPage={setPage}
          onPageSize={(n) => { setRpp(n); setPage(1); }}
          pageSizeOptions={[10, 25, 50]}
          loading={loading && rows.length === 0}
        />
      </MasterPanel>

      {modalOpen && (
        <DocForm
          cfg={cfg}
          existing={editing}
          authorities={auths}
          nextCode={nextCode}
          onAuthorityAdded={(a) => setAuths(p => [...p, a])}
          onClose={() => { setModalOpen(false); setEditing(null); }}
          onSave={(form) => onSave(form, editing?.id)}
        />
      )}

      {authView && (
        <AuthListPopup
          cfg={cfg}
          doc={authView}
          authorities={auths}
          creatorName={(a) => a.creator?.name || a.created_by_name || (a.created_by != null && authUser && a.created_by === authUser.id ? authUser.name : '')}
          onClose={() => setAuthView(null)}
        />
      )}

      {importOpen && (
        <Suspense fallback={null}>
          <ClmDocMasterImport cfg={cfg} onClose={() => setImportOpen(false)} onImported={() => reload()} />
        </Suspense>
      )}
    </MasterPage>
  );
}

function AuthListPopup({ cfg, doc, authorities, creatorName, onClose }: {
  cfg: ClmDocMasterConfig; doc: Doc; authorities: Authority[]; creatorName: (a: Authority) => string; onClose: () => void;
}) {
  const ids = splitList(doc.authority);
  const names = splitList(doc.authority_names);
  const list: Authority[] = ids.map((id, i) => findAuth(authorities, id, names[i])
    ?? { id: -(i + 1), code: '—', name: names[i] ?? id });
  const title = `Issuing Authorities · ${doc.code}`;
  const columns: MasterColumn<Authority>[] = [
    { key: 'sr', label: 'Sr. No', width: 60, render: (_a, i) => <MkSr n={i + 1} /> },
    { key: 'code', label: 'Authority ID', width: 110, render: a => <MkCode code={a.code} /> },
    { key: 'name', label: 'Authority', width: 300, align: 'left',
      render: a => (
        <Tooltip label={a.description ? `${a.name} — ${a.description}` : a.name} maxWidth={460} disabled={a.name.length <= 70 && (a.description ?? '').length <= 100}>
          <div className="cdm-av__name">
            <b>{a.name}</b>
            {a.description && <small>{a.description}</small>}
          </div>
        </Tooltip>
      ) },
    { key: 'by', label: 'Created By', width: 190, align: 'left',
      render: a => (creatorName(a)
        ? <Tooltip label={creatorName(a)}><span className="cdm-av__by">{MasterIcon.user()}<span>{creatorName(a)}</span></span></Tooltip>
        : <span className="cdm-nil">—</span>) },
    { key: 'st', label: 'Status', width: 100,
      render: a => (a.status === 'inactive' ? <MkPill tone="grey" dot>Inactive</MkPill> : <MkPill tone="green" dot>Active</MkPill>) },
  ];
  return (
    <MasterFormOverlay>
      <MasterFormBox className="cdm-av" aria-label={title}>
        <style>{`
          .cdm-av { --mk-form-w: 960px; }
          .mk-form.cdm-av > .mk-pop-hd.is-form::after { top: -60px; right: -40px; width: 220px; height: 220px; background: none; border: 26px solid rgba(255, 255, 255, .08); }
          .cdm-av .mk-pop-card { overflow: hidden; }
          .cdm-av .mk-tblwrap { overflow-x: hidden; }
          .cdm-av table { width: 100%; min-width: 0 !important; }
          .cdm-av .cdm-av__n { display: inline-flex; align-items: center; justify-content: center; min-width: 20px; height: 20px; margin-left: 8px; padding: 0 6px; border-radius: 999px; background: linear-gradient(135deg,#22d3ee,#0891b2); color: #fff; font: 800 10.5px/1 var(--mk-font, 'DM Sans', sans-serif); letter-spacing: 0; }
          .cdm-av .cdm-av__name { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
          .cdm-av .cdm-av__name :is(b, small) { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; white-space: normal; overflow-wrap: anywhere; }
          .cdm-av .cdm-av__name b { font: 800 12.5px/1.25 var(--mk-font, 'DM Sans', sans-serif); color: #0c2c3a; }
          .cdm-av .cdm-av__name small { font: 500 11px/1.35 var(--mk-font, 'DM Sans', sans-serif); color: #64748b; white-space: normal; }
          .cdm-av .cdm-av__by { display: flex; align-items: center; gap: 5px; min-width: 0; max-width: 100%; font: 700 11.5px/1.2 var(--mk-font, 'DM Sans', sans-serif); color: #334155; }
          .cdm-av .cdm-av__by > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
          .cdm-av .cdm-av__by svg { flex-shrink: 0; width: 12px; height: 12px; color: #0891b2; }
          .cdm-av .cdm-nil { font: 600 11.5px/1 var(--mk-font, 'DM Sans', sans-serif); color: #94a3b8; }
          [data-bs-theme="dark"] .cdm-av .cdm-av__name b { color: #f1f5f9; }
          [data-bs-theme="dark"] .cdm-av .cdm-av__by { color: #cbd5e1; }
        `}</style>
        <MasterPopupHeader form icon={AUTH_ICO} title={title}
          sub={`${doc.name} — ${list.length} issuing ${list.length === 1 ? 'authority' : 'authorities'}`} onClose={onClose} />
        <MasterFormBody>
          <MasterPopupCard icon={AUTH_ICO} title={<>Issuing Authorities<span className="cdm-av__n">{list.length}</span></>}>
            <MasterTable columns={columns} rows={list} rowKey={a => a.id} rowClassName={a => (a.status === 'inactive' ? 'is-off' : undefined)} empty="" />
          </MasterPopupCard>
        </MasterFormBody>
        <MasterPopupFooter start={<MasterPopupNote icon={MasterIcon.info()}>Read-only · edit from Edit {cfg.Noun}</MasterPopupNote>}>
          <MasterPopupButton primary onClick={onClose}>Close</MasterPopupButton>
        </MasterPopupFooter>
      </MasterFormBox>
    </MasterFormOverlay>
  );
}

function DocForm(props: {
  cfg: ClmDocMasterConfig; existing: Doc | null; authorities: Authority[]; nextCode: string;
  onAuthorityAdded: (a: Authority) => void;
  onClose: () => void; onSave: (f: { name: string; authority: string }) => Promise<void>;
}) {
  const { cfg, existing, authorities, nextCode, onAuthorityAdded, onClose, onSave } = props;
  const toast = useToast();
  const { user: authUser } = useAuth();
  const isEdit = !!existing;
  const [name, setName]       = useState(existing?.name ?? '');
  const [picked, setPicked]   = useState<string[]>(() => {
    const names = splitList(existing?.authority_names);
    return splitList(existing?.authority).map((tok, i) => { const hit = findAuth(authorities, tok, names[i]); return hit ? String(hit.id) : tok; });
  });
  const [errors, setErrors]   = useState<Record<string, string>>({});
  const [saving, setSaving]   = useState(false);
  const [authAdd, setAuthAdd] = useState<{ nextCode: string } | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const authOptions: MasterPickOption[] = authorities
    .filter(a => a.status !== 'inactive' || picked.includes(String(a.id)))
    .map(a => ({
      value: String(a.id),
      title: a.name,
      icon: AUTH_ICO,
      code: a.code,
      end: a.status === 'inactive' ? <MkPill tone="grey" dot>Inactive</MkPill> : <MkPill tone="green" dot>Active</MkPill>,
      meta: [
        { text: a.description && a.description.length > 60 ? `${a.description.slice(0, 60).trimEnd()}…` : a.description },
        { icon: MasterIcon.user(), text: a.creator?.name || a.created_by_name || (a.created_by != null && authUser && a.created_by === authUser.id ? authUser.name : '') },
      ],
      status: { label: a.status === 'inactive' ? 'Inactive' : 'Active', ok: a.status !== 'inactive' },
    }))
    .sort((x, y) => Number(picked.includes(y.value)) - Number(picked.includes(x.value)));

  const openAuthAdd = async () => {
    if (authLoading) return;
    setAuthLoading(true);
    let code = '';
    try {
      const { data } = await api.get<{ next_code?: string }>('/clm/authorities', { params: { page: 1, per_page: 1 } });
      code = data.next_code ?? '';
    } catch { code = ''; }
    setAuthLoading(false);
    setAuthAdd({ nextCode: code });
  };
  const saveAuthority = async (f: { name: string; description: string }) => {
    try {
      const r = await api.post<{ status: boolean; data: Authority }>('/clm/authorities', f);
      const created = r.data.data;
      onAuthorityAdded(created);
      setPicked(p => [...p, String(created.id)]);
      setErrors(p => ({ ...p, auth: '' }));
      setAuthAdd(null);
      toast.success('Added', `${created.name} added`);
    } catch (e: any) {
      const err = e?.response?.data?.errors as Record<string, string[]> | undefined;
      if (!(e?.response?.status === 422 && err && Object.keys(err).length)) {
        toast.error('Save failed', e?.response?.data?.message ?? 'Could not add authority');
      }
      throw e;
    }
  };

  const handleSave = async () => {
    if (saving) return;
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = `Enter the ${cfg.nameLabel.toLowerCase()}`;
    if (!picked.length) next.auth = 'Select at least one issuing authority';
    setErrors(next);
    if (Object.keys(next).length) return;
    setSaving(true);
    try { await onSave({ name: name.trim(), authority: picked.join(', ') }); }
    catch (e: any) {
      const apiErrors = e?.response?.data?.errors as Record<string, string[] | string> | undefined;
      if (apiErrors) {
        const keyMap: Record<string, string> = { authority: 'auth' };
        setErrors(p => ({ ...p, ...Object.fromEntries(Object.entries(apiErrors).map(([k, v]) => [keyMap[k] ?? k, Array.isArray(v) ? v[0] : String(v)])) }));
      }
    } finally { setSaving(false); }
  };

  const title = isEdit ? `Edit ${cfg.Noun} · ${existing!.code}` : `Add ${cfg.Noun}`;
  return (
    <MasterFormOverlay>
      <MasterFormBox className="cdm-form" aria-label={title}>
        <ClmKitFormStyles />
        <style>{'.cdm-form { --mk-form-w: 860px; }'}</style>
        <MasterPopupHeader form icon={cfg.icon} title={title} sub={isEdit ? cfg.formEditSub : cfg.formAddSub} onClose={onClose} busy={saving} />
        <MasterFormBody inert={saving || undefined}>
          <MasterPopupCard icon={cfg.icon} title={cfg.cardTitle} sub={cfg.cardSub}>
            <MasterFormGrid cols={2}>
              <MasterField label={cfg.codeLabel}>
                <ClmAutoCode label={cfg.codeLabel} value={isEdit ? existing!.code : nextCode} />
              </MasterField>
              <MasterField label={cfg.nameLabel} required fieldKey="name" error={errors.name}
                extra={<ClmCharCount len={name.length} max={NAME_MAX} />}>
                <MasterInput
                  placeholder={cfg.namePlaceholder}
                  maxLength={NAME_MAX}
                  value={name}
                  autoFocus
                  tone={errors.name ? 'error' : undefined}
                  onChange={e => { setName(e.target.value); setErrors(p => ({ ...p, name: '' })); }}
                />
              </MasterField>
              <MasterField label={cfg.authFieldLabel} required fieldKey="auth" error={errors.auth} className="mk-span-full"
                onAdd={() => void openAuthAdd()} addTitle="Add a new authority" addLoading={authLoading}>
                <MasterPicker
                  options={authOptions}
                  selected={picked}
                  onChange={(v) => { setPicked(v); setErrors(p => ({ ...p, auth: '' })); }}
                  placeholder="Select Authorities"
                  groupTitle="Active authorities · pick one or more"
                  groupIcon={AUTH_ICO}
                  hideCount
                  flat
                  footer
                  searchPlaceholder="Search authority name, full name or code"
                  disabled={saving}
                  chipIcon={AUTH_ICO}
                  showCount
                  snug
                  softCode
                  noun="authority"
                />
              </MasterField>
            </MasterFormGrid>
          </MasterPopupCard>
        </MasterFormBody>
        <MasterPopupFooter busy={saving} start={<MasterPopupNote icon={MasterIcon.info()}>Fields marked AUTO are generated and locked</MasterPopupNote>}>
          <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
          <MasterPopupButton primary busy={saving} onClick={() => void handleSave()}>
            {!saving && MasterIcon.check(14, 2.6)}
            {saving ? (isEdit ? 'Updating…' : 'Saving…') : (isEdit ? `Update ${cfg.Noun}` : `Save ${cfg.Noun}`)}
          </MasterPopupButton>
        </MasterPopupFooter>
      </MasterFormBox>

      {authAdd && (
        <AuthorityForm existing={null} nextCode={authAdd.nextCode} onClose={() => setAuthAdd(null)} onSave={saveAuthority} />
      )}
    </MasterFormOverlay>
  );
}
