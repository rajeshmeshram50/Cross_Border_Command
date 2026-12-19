import { Suspense, useEffect, useRef, useState } from 'react';
import TableFooter from '../../../components/ui/TableFooter';
import { ShimmerTable } from '../../../components/ui/Shimmer';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterPanel, MasterToolbar, MasterToolbarTitle, MasterSearch,
  MasterScrollArea, MasterTable, MasterListEmpty, MasterListEmptyAction, MasterIcon,
  MkSr, MkCode, MkEntity, MkLine, MkActions, MkAction, MkSwitch, MkSpin,
  MasterFormOverlay, MasterFormBox, MasterFormBody, MasterPopupHeader, MasterPopupFooter, MasterPopupCard,
  MasterPopupNote, MasterPopupButton, MasterFormGrid, MasterField, MasterInput, MasterTextarea, MasterPicker,
  type MasterPickOption,
  type MasterColumn,
} from '../../../components/master-kit';
import { useSearchParams } from 'react-router-dom';
import api from '../../../api';
import Tooltip from '../../../components/ui/Tooltip';
import { lazyPage } from '../../../utils/lazyPage';
import { saveBlobResponse } from '../../../utils/downloadFile';
import { useToast } from '../../../contexts/ToastContext';
import { useAuth } from '../../../contexts/AuthContext';
import { PER_PAGE, clmListLoad } from '../shared/clmShared';
import { ICO } from '../shared/ClmPageShell';
import { ClmKitFormStyles, ClmAutoCode, ClmCharCount } from '../shared/clmKitForm';
import { AuthorityForm } from './ClmAuthorityPage';

export type Qc = {
  id: number; code: string; name: string; purpose: string; issued_by: string; issued_by_names?: string;
  doc_type: 'cert' | 'comp'; qa_params: string | null; min_criteria: string | null;
  status: 'active' | 'inactive';
  in_use?: boolean; used_in?: string[];
  created_at?: string | null;
  created_by?: number | null;
  creator?: { id: number; name: string } | null;
  created_by_name?: string | null;
};
export type Authority = {
  id: number; code: string; name: string; status?: string; description?: string | null;
  created_by?: number | null; creator?: { id: number; name: string } | null; created_by_name?: string | null;
};

type QcStatus = 'active' | 'inactive';
type QcForm = Omit<Qc, 'id' | 'code' | 'status'>;
type ListBody = { status: boolean; data: Qc[]; count?: number; total?: number; next_code?: string };


const QC_ICO = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" /><polyline points="8 12 11 15 16 9" /></svg>;
const FLASK_ICO = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 3h6" /><path d="M10 3v6L4.5 19a1.5 1.5 0 0 0 1.3 2h12.4a1.5 1.5 0 0 0 1.3-2L14 9V3" /><line x1="7" y1="15" x2="17" y2="15" /></svg>;
const AUTH_ICO = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="6" /><path d="M15.48 12.89 17 22l-5-3-5 3 1.52-9.11" /></svg>;

const QC_NAME_MAX = 255;
const QC_PURPOSE_MAX = 255;
const QC_TEXT_MAX = 256;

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
const authList = (r: Qc) => String(r.issued_by_names ?? '').split(',').map(s => s.trim()).filter(Boolean);

function QcAuthCell({ r }: { r: Qc }) {
  const list = authList(r);
  if (!list.length) return <span className="qc-nil">—</span>;
  const first = list[0];
  const firstShort = first.length > 16 ? `${first.slice(0, 16).trimEnd()}…` : first;
  return (
    <span className="qc-auths">
      <Tooltip label={first}><span className="qc-auth">{AUTH_ICO}{firstShort}</span></Tooltip>
      {list.length > 1 && (
        <Tooltip label={list.slice(1).join(', ')}><span className="qc-amore">+{list.length - 1}</span></Tooltip>
      )}
    </span>
  );
}

function QcText({ text }: { text?: string | null }) {
  const s = String(text ?? '').trim();
  if (!s) return <span className="qc-nil">—</span>;
  return s.length > 70
    ? <Tooltip label={s} maxWidth={420}><span className="qc-txt">{s}</span></Tooltip>
    : <span className="qc-txt">{s}</span>;
}

export default function ClmQcPage() {
  const toast = useToast();
  const { user: authUser } = useAuth();
  const creatorOf = (r: Qc) => r.creator?.name || r.created_by_name
    || (r.created_by != null && authUser && r.created_by === authUser.id ? authUser.name : '');

  const [rows, setRows]         = useState<Qc[]>([]);
  const [count, setCount]       = useState(0);
  const [nextCode, setNextCode] = useState('QC-001');
  const [auths, setAuths]       = useState<Authority[]>([]);
  const [loading, setLoading]   = useState(true);
  const [search, setSearch]     = useState('');
  const [page, setPage]         = useState(1);
  const [rpp, setRpp]           = useState(PER_PAGE);

  const [editing, setEditing]       = useState<Qc | null>(null);
  const [modalOpen, setModalOpen]   = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exporting, setExporting]   = useState(false);

  const authsReq = useRef<Promise<Authority[]> | null>(null);
  const ensureAuths = () => {
    authsReq.current ??= api.get<{ status: boolean; data: Authority[] }>('/clm/authorities', { params: { next_code: 0 } })
      .then(({ data }) => { const list = data.data ?? []; setAuths(list); return list; })
      .catch(() => { authsReq.current = null; return [] as Authority[]; });
    return authsReq.current;
  };
  const openForm = (row: Qc | null) => { void ensureAuths().then(() => { setEditing(row); setModalOpen(true); }); };
  const openAdd = () => openForm(null);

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
    const { hit, fresh } = clmListLoad<ListBody>('/clm/qc-documents', {
      page, per_page: rpp,
      ...(search ? { search } : {}),
      ...(page > 1 || search ? { next_code: 0 } : {}),
    });
    if (hit) apply(hit);
    if (!fresh) { setLoading(false); return; }
    setLoading(!hit);
    fresh.then(apply)
      .catch(() => { if (token === reqRef.current && !hit) toast.error('Load failed', 'Could not load QC documents'); })
      .finally(() => { if (token === reqRef.current) setLoading(false); });
  };
  useEffect(() => {
    const t = setTimeout(() => { reload(); }, 60);
    return () => clearTimeout(t);
  }, [page, rpp, search]);

  const [statusBusy, setStatusBusy] = useState<number | null>(null);
  const [statusNow, setStatusNow] = useState<Record<number, QcStatus>>({});
  useEffect(() => { setStatusNow({}); }, [rows]);
  const statusOf = (r: Qc): QcStatus => statusNow[r.id] ?? (r.status === 'inactive' ? 'inactive' : 'active');

  const onSave = async (form: QcForm, id?: number) => {
    try {
      if (id) { await api.put(`/clm/qc-documents/${id}`, form); toast.success('Updated', `${form.name} saved`); }
      else    { await api.post('/clm/qc-documents', form);     toast.success('Added',   `${form.name} added`); }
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


  const start = (page - 1) * rpp;

  const columns: MasterColumn<Qc>[] = [
    { key: 'sr', label: 'Sr. No', width: 70, align: 'left', render: (_r, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'QC ID', width: 128, align: 'left',
      render: r => <MkCode code={r.code} date={fmtIdDate(r.created_at) || undefined} dateTitle="QC document created on" /> },
    { key: 'name', label: 'QC Certificate Name', width: 250, align: 'left',
      render: r => (
        <MkEntity size="lg" icon={QC_ICO} title={r.name} maxChars={36}>
          <MkLine teal icon={MasterIcon.user()}>Created by {creatorOf(r) || '—'}</MkLine>
        </MkEntity>
      ) },
    { key: 'auth', label: 'Issuing Authority', width: 170, render: r => <QcAuthCell r={r} /> },
    { key: 'purpose', label: 'Purpose', width: 220, align: 'left', render: r => <QcText text={r.purpose} /> },
    { key: 'params', label: 'QA Testing Parameter', width: 220, align: 'left', render: r => <QcText text={r.qa_params} /> },
    { key: 'crit', label: 'Minimum Acceptance Criteria', width: 220, align: 'left', render: r => <QcText text={r.min_criteria} /> },
  ];

  return (
    <MasterPage className="qc-kit" busy={exporting}>
      <style>{`
        .qc-kit .mk-tbl td.is-left .mk-code { align-items: flex-start; }
        .qc-kit .mk-tbl tbody tr.is-off .mk-entity__ico { background: linear-gradient(140deg,#cbd5e1,#94a3b8); box-shadow: none; }
        .qc-kit .qc-txt { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; white-space: normal; overflow-wrap: anywhere; font: 500 11.5px/1.45 var(--mk-font, 'DM Sans', sans-serif); color: #334155; }
        .qc-kit .qc-nil { font: 600 11.5px/1 var(--mk-font, 'DM Sans', sans-serif); color: #94a3b8; }
        .qc-kit .qc-auths { display: inline-flex; align-items: center; gap: 5px; flex-wrap: nowrap; }
        .qc-kit .qc-auth { display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; border-radius: 999px; background: #ecfeff; border: 1px solid #bfe9f1; font: 700 10.5px/1.2 var(--mk-font, 'DM Sans', sans-serif); letter-spacing: .1px; color: #0e7490; white-space: nowrap; }
        .qc-kit .qc-auth svg { width: 11px; height: 11px; }
        .qc-kit .qc-amore { display: inline-flex; align-items: center; justify-content: center; height: 21px; min-width: 28px; padding: 0 8px; border-radius: 999px; border: 1px solid #bfe9f1; background: #ecfeff; font: 800 10px/1 var(--mk-font, 'DM Sans', sans-serif); letter-spacing: .2px; color: #0e7490; cursor: default; }
        [data-bs-theme="dark"] .qc-kit .qc-txt { color: #cbd5e1; }
        [data-bs-theme="dark"] .qc-kit :is(.qc-auth, .qc-amore) { background: rgba(34,211,238,.1); border-color: rgba(34,211,238,.3); color: #67e8f9; }
      `}</style>

      <MasterHeader
        icon={ICO.hQc}
        title="Quality & Compliance Docs"
        subtitle="Manage QC certificates and compliance documents required for every contract."
        actions={<>
        </>}
      />

      <MasterPanel>
        <MasterToolbar tabs={<MasterToolbarTitle icon={QC_ICO} title="QC Document Details" sub="QC certificates, issuing authorities and the QA requirements contracts must meet" />}>
          <MasterSearch
            name="qc-list-search"
            value={search}
            onSearch={(v) => { setSearch(v.trim()); setPage(1); }}
            placeholder="Search by QC ID, certificate name, authority, purpose or QA parameters..."
          />
        </MasterToolbar>

        <MasterScrollArea>
          {loading ? (
            <ShimmerTable rows={Math.max(1, Math.min(rpp, rows.length || 8))} cols={columns.length} />
          ) : rows.length === 0 ? (
            <MasterListEmpty icon={QC_ICO} title={search ? 'No QC documents match' : 'No QC documents yet'}>
              {search
                ? <>Try a different search.</>
                : <>Use <MasterListEmptyAction onClick={openAdd}>Add QC Document</MasterListEmptyAction> or Import Bulk QC Documents to create the first record.</>}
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
        <TableFooter unit={count === 1 ? 'QC document' : 'QC documents'}
          total={count}
          page={page}
          pageSize={rpp}
          onPage={setPage}
          onPageSize={(n) => { setRpp(n); setPage(1); }}
          pageSizeOptions={[10, 25, 50]}
          loading={loading && rows.length === 0}
        />
      </MasterPanel>


    </MasterPage>
  );
}
