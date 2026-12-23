import { useClmPermissions } from '../shared/useClmPermissions';
import { Suspense, useEffect, useRef, useState } from 'react';
import TableFooter from '../../../components/ui/TableFooter';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterPanel, MasterToolbar, MasterToolbarTitle, MasterSearch,
  MasterScrollArea, MasterTable, MasterListEmpty, MasterListEmptyAction, MasterIcon,
  MkSr, MkCode, MkEntity, MkLine, MkClip, MkActions, MkAction, MkSwitch, MkSpin,
  MasterFormOverlay, MasterFormBox, MasterFormBody, MasterPopupHeader, MasterPopupFooter, MasterPopupCard,
  MasterPopupNote, MasterPopupButton, MasterFormGrid, MasterField, MasterInput, MasterTextarea, MasterPicker,
  type MasterPickOption,
  type MasterColumn,
} from '../../../components/master-kit';
import { useSearchParams } from 'react-router-dom';
import MasterBackButton from '../../../components/ui/MasterBackButton';
import api from '../../../api';
import Tooltip from '../../../components/ui/Tooltip';
import { lazyPage } from '../../../utils/lazyPage';
import { saveBlobResponse } from '../../../utils/downloadFile';
import { useToast } from '../../../contexts/ToastContext';
import { useAuth } from '../../../contexts/AuthContext';
import { PER_PAGE, clmApiProblem, clmBlobProblem, clmFetchAll, clmListLoad } from '../shared/clmShared';
import { ICO } from '../shared/ClmPageShell';
import { ClmKitFormStyles, ClmAutoCode, ClmCharCount, ClmTableSkeleton } from '../shared/clmKitForm';
import { clip } from '../shared/clmCommon';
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

const loadImport = () => import('./ImportBulkQcDocuments');
const ImportBulkQcDocuments = lazyPage(loadImport);
const warmImport = () => { void loadImport().catch(() => {}); };

const QC_ICO = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" /><polyline points="8 12 11 15 16 9" /></svg>;
const FLASK_ICO = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 3h6" /><path d="M10 3v6L4.5 19a1.5 1.5 0 0 0 1.3 2h12.4a1.5 1.5 0 0 0 1.3-2L14 9V3" /><line x1="7" y1="15" x2="17" y2="15" /></svg>;
const AUTH_ICO = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="6" /><path d="M15.48 12.89 17 22l-5-3-5 3 1.52-9.11" /></svg>;

const QC_NAME_MAX = 255;
const QC_PURPOSE_MAX = 500;
const QC_TEXT_MAX = 256;

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtIdDate = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${String(d.getDate()).padStart(2, '0')}-${MON[d.getMonth()]}-${d.getFullYear()}`;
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

const QC_TIP_FONT = { font: "500 11.5px/1.45 var(--mk-font, 'DM Sans', sans-serif)", letterSpacing: 'normal' } as const;

function QcText({ text }: { text?: string | null }) {
  const s = String(text ?? '').trim();
  if (!s) return <span className="qc-nil">—</span>;
  return s.length > 70
    ? <Tooltip label={<span style={QC_TIP_FONT}>{s}</span>} maxWidth={420}><span className="qc-txt">{s}</span></Tooltip>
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
  useEffect(() => { const t = window.setTimeout(warmImport, 1200); return () => window.clearTimeout(t); }, []);
  const [exporting, setExporting]   = useState(false);
  const perm = useClmPermissions();
  const canAdd = perm.can('clm.quality_docs', 'add');
  const canEdit = perm.can('clm.quality_docs', 'edit');
  const canImport = perm.can('clm.quality_docs', 'import');
  const canExport = perm.can('clm.quality_docs', 'export');

  const authsReq = useRef<Promise<Authority[]> | null>(null);
  const ensureAuths = () => {
    authsReq.current ??= clmFetchAll<Authority>('/clm/authorities', { next_code: 0 })
      .then((list) => { setAuths(list); return list; })
      .catch((e) => { authsReq.current = null; throw e; });
    return authsReq.current;
  };
  const openForm = (row: Qc | null) => {
    ensureAuths()
      .then(() => { setEditing(row); setModalOpen(true); })
      .catch((e) => toast.error('Could not load the authorities', clmApiProblem(e, 'The QC form needs the Authority Master list. Please try again.')));
  };
  const openAdd = () => openForm(null);

  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get('add') !== '1') return;
    openAdd();
    const next = new URLSearchParams(searchParams); next.delete('add');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const reqRef = useRef(0);
  const reload = (quiet = false) => {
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
    setLoading(!hit && !quiet);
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
  const toggleStatus = async (r: Qc) => {
    if (statusBusy != null) return;
    const next: QcStatus = statusOf(r) === 'active' ? 'inactive' : 'active';
    setStatusBusy(r.id);
    try {
      await api.put(`/clm/qc-documents/${r.id}`, { status: next });
      setStatusNow(m => ({ ...m, [r.id]: next }));
      toast.success(`QC document ${r.code} ${next === 'active' ? 'activated' : 'deactivated'}`, clip(r.name));
      reload(true);
    } catch (e: any) {
      toast.error(`Could not ${next === 'active' ? 'activate' : 'deactivate'} ${r.code}`, e?.response?.data?.message ?? 'Please try again.');
    } finally {
      setStatusBusy(null);
    }
  };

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

  const exportList = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const res = await api.get<Blob>('/clm/qc-documents/export', { params: { ...(search ? { search } : {}), format: 'xlsx' }, responseType: 'blob' });
      const name = saveBlobResponse(res, 'CLM_QC_Documents.xlsx');
      toast.success('Export ready', `${name} has been downloaded.`);
    } catch (e) {
      toast.error('Export failed', await clmBlobProblem(e, 'Could not export the QC documents. Please try again.'));
    } finally {
      setExporting(false);
    }
  };

  const start = (page - 1) * rpp;

  const columns: MasterColumn<Qc>[] = [
    { key: 'sr', label: 'Sr. No', width: 58, align: 'left', render: (_r, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'QC ID', width: 108,
      render: r => <MkCode code={r.code} date={fmtIdDate(r.created_at) || undefined} dateTitle="QC document created on" /> },
    { key: 'name', label: 'QC Certificate Name', width: 270, align: 'left',
      render: r => (
        <MkEntity size="lg" icon={QC_ICO} title={r.name} maxChars={39}>
          <MkLine teal icon={MasterIcon.user()}>Created by {creatorOf(r) ? <MkClip text={creatorOf(r)} max={22} /> : '—'}</MkLine>
        </MkEntity>
      ) },
    { key: 'auth', label: 'Issuing Authority', width: 170, align: 'left', render: r => <QcAuthCell r={r} /> },
    { key: 'purpose', label: 'Purpose', width: 230, align: 'left', render: r => <QcText text={r.purpose} /> },
    { key: 'params', label: 'QA Testing Parameter', width: 230, align: 'left', render: r => <QcText text={r.qa_params} /> },
    { key: 'crit', label: 'Minimum Acceptance Criteria', width: 230, align: 'left', render: r => <QcText text={r.min_criteria} /> },
    { key: 'act', label: 'Action', width: 130,
      render: r => (
        <MkActions>
          {canEdit && <MkAction icon={MasterIcon.edit()} label={`Edit ${r.code}`} onClick={() => openForm(r)} />}
          {canEdit && (
            <MkSwitch
              on={statusOf(r) === 'active'}
              busy={statusBusy === r.id}
              disabled={statusBusy != null}
              onClick={() => void toggleStatus(r)}
              label={statusOf(r) === 'active' ? 'Active — click to deactivate' : 'Inactive — click to activate'}
            />
          )}
        </MkActions>
      ) },
  ];

  return (
    <MasterPage className="clm-page qc-kit" busy={exporting}>
      <style>{`
        .qc-kit .mk-tbl tbody tr.is-off .mk-entity__ico { background: linear-gradient(140deg,#cbd5e1,#94a3b8); box-shadow: none; }
        [data-bs-theme="dark"] .qc-kit .mk-tbl tbody tr.is-off .mk-entity__ico { background: rgba(34, 211, 238, .12); box-shadow: inset 0 0 0 1px rgba(34, 211, 238, .28); }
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
          <MasterBackButton />
          {canImport && <MasterHeaderButton ghost onPointerEnter={warmImport} onFocus={warmImport} onClick={() => setImportOpen(true)}>{MasterIcon.upload(14, 2.4)}Import Bulk QC Documents</MasterHeaderButton>}
          {canExport && (
  <Tooltip label={count ? 'Download the QC documents in this list as Excel' : 'No QC documents to export'}>
              <MasterHeaderButton onClick={() => void exportList()} disabled={exporting || !count} aria-busy={exporting || undefined}>
                {exporting ? <MkSpin /> : MasterIcon.download(14, 2.4)}
                {exporting ? 'Exporting…' : 'Export QC Documents'}
              </MasterHeaderButton>
            </Tooltip>
          )}
          {canAdd && <MasterHeaderButton onClick={openAdd}>{MasterIcon.plus(13, 2.6)}Add QC Document</MasterHeaderButton>}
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
            <ClmTableSkeleton columns={columns} rows={Math.max(1, Math.min(rpp, rows.length || 8))} />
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

      {modalOpen && (
        <QcKitForm
          existing={editing}
          authorities={auths}
          nextCode={nextCode}
          onAuthorityAdded={(a) => setAuths(p => [...p, a])}
          onClose={() => { setModalOpen(false); setEditing(null); }}
          onSave={(form) => onSave(form, editing?.id)}
        />
      )}

      {importOpen && (
        <Suspense fallback={null}>
          <ImportBulkQcDocuments
            onClose={() => setImportOpen(false)}
            onImported={() => reload()}
          />
        </Suspense>
      )}
    </MasterPage>
  );
}

function QcKitForm(props: {
  existing: Qc | null; authorities: Authority[]; nextCode: string;
  onAuthorityAdded: (a: Authority) => void;
  onClose: () => void; onSave: (f: QcForm) => Promise<void>;
}) {
  const { existing, authorities, nextCode, onAuthorityAdded, onClose, onSave } = props;
  const toast = useToast();
  const isEdit = !!existing;
  const [name, setName]         = useState(existing?.name ?? '');
  const [purpose, setPurpose]   = useState(existing?.purpose ?? '');
  const [issuedBy, setIssuedBy] = useState(existing?.issued_by ?? '');
  const [qaParams, setQaParams] = useState(existing?.qa_params ?? '');
  const [minCrit, setMinCrit]   = useState(existing?.min_criteria ?? '');
  const [errors, setErrors]     = useState<Record<string, string>>({});
  const [saving, setSaving]     = useState(false);
  const [authAdd, setAuthAdd]   = useState<{ nextCode: string } | null>(null);
  const docType: 'cert' | 'comp' = existing?.doc_type ?? 'cert';

  const [authLoading, setAuthLoading] = useState(false);
  const { user: authUser } = useAuth();
  const [linked, setLinked] = useState<Record<string, number>>({});
  useEffect(() => {
    let alive = true;
    clmFetchAll<{ issued_by?: string | null }>('/clm/qc-documents', { next_code: 0 })
      .then((docs) => {
        if (!alive) return;
        const m: Record<string, number> = {};
        for (const d of docs) {
          for (const id of String(d.issued_by ?? '').split(',').map(x => x.trim()).filter(Boolean)) m[id] = (m[id] ?? 0) + 1;
        }
        setLinked(m);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  const picked = issuedBy.split(',').map(x => x.trim()).filter(Boolean);
  const authOptions: MasterPickOption[] = authorities
    .filter(a => a.status !== 'inactive' || picked.includes(String(a.id)))
    .map(a => {
      const n = linked[String(a.id)] ?? 0;
      const by = a.creator?.name || a.created_by_name || (a.created_by != null && authUser && a.created_by === authUser.id ? authUser.name : '');
      return {
        value: String(a.id),
        title: a.name,
        initials: (a.name.match(/[A-Za-z0-9]+/g) ?? []).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?',
        icon: AUTH_ICO,
        code: a.code,
        sub: a.description,
        desc: a.description,
        meta: [
          { icon: MasterIcon.link(), text: n ? `${n} QC document${n > 1 ? 's' : ''} linked` : 'Not linked yet' },
          { icon: MasterIcon.user(), text: by },
        ],
        status: { label: a.status === 'inactive' ? 'Inactive' : 'Active', ok: a.status !== 'inactive' },
      };
    })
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
      setIssuedBy(String(created.id));
      setErrors(p => ({ ...p, issuedBy: '' }));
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
    if (!name.trim()) next.name = 'Enter a QC certificate name';
    if (!issuedBy.trim()) next.issuedBy = 'Select the issuing authority';
    if (!purpose.trim()) next.purpose = 'Enter the purpose';
    setErrors(next);
    if (Object.keys(next).length) return;
    setSaving(true);
    try {
      await onSave({
        name: name.trim(), purpose: purpose.trim(), issued_by: issuedBy.trim(),
        doc_type: docType, qa_params: qaParams.trim() || null, min_criteria: minCrit.trim() || null,
      });
    } catch (e: any) {
      const apiErrors = e?.response?.data?.errors as Record<string, string[] | string> | undefined;
      if (apiErrors) {
        const keyMap: Record<string, string> = { issued_by: 'issuedBy', qa_params: 'qaParams', min_criteria: 'minCrit' };
        setErrors(p => ({ ...p, ...Object.fromEntries(Object.entries(apiErrors).map(([k, v]) => [keyMap[k] ?? k, Array.isArray(v) ? v[0] : String(v)])) }));
      }
    } finally { setSaving(false); }
  };

  const title = isEdit ? `Edit QC Document · ${existing!.code}` : 'Add QC Document';
  return (
    <MasterFormOverlay>
      <MasterFormBox className="qc-form" aria-label={title}>
        <ClmKitFormStyles />
        <style>{`
          .qc-form { --mk-form-w: 860px; }
          .qc-form .mk-f__label { height: 18px; flex-wrap: nowrap; }
          .qc-form .mk-pick__trig { min-height: 42px; border-width: 1.5px; }
          .qc-pick-menu .mk-pick__t > b { max-width: 36ch; }
          .qc-pick-menu .mk-pick__opt { padding: 8px 12px 8px 8px; }
          .qc-pick-menu .mk-pick__gh { padding-left: 17px; }
          :root:not([data-bs-theme="dark"]) .qc-form .mk-f:not(.has-error) .mk-pick__trig:not(.is-open):not(:hover):not(:disabled) { border-color: #dfeaf0; background: #fbfdfe; box-shadow: inset 0 1px 2px rgba(15, 23, 42, .04); }
          .qc-form textarea.qc-ta { height: 84px; min-height: 84px; resize: vertical; line-height: 1.45; }
        `}</style>
        <MasterPopupHeader form
          icon={QC_ICO}
          title={title}
          sub={isEdit ? 'Update the certificate, issuing authority or QA requirements' : 'Register a QC certificate and the QA requirements contracts must meet'}
          onClose={onClose}
          busy={saving}
        />
        <MasterFormBody inert={saving || undefined}>
          <MasterPopupCard icon={QC_ICO} title="QC Certificate Details" sub="Code is generated automatically — name the certificate, its issuing authority and purpose">
            <MasterFormGrid cols={3}>
              <MasterField label="QC Code">
                <ClmAutoCode label="QC code" value={isEdit ? existing!.code : nextCode} />
              </MasterField>
              <MasterField label="QC Certificate Name" required fieldKey="name" error={errors.name}
                extra={<ClmCharCount len={name.length} max={QC_NAME_MAX} />}>
                <MasterInput
                  placeholder="e.g. ISO 9001, HACCP, GOTS"
                  maxLength={QC_NAME_MAX}
                  value={name}
                  autoFocus
                  tone={errors.name ? 'error' : undefined}
                  onChange={e => { setName(e.target.value); setErrors(p => ({ ...p, name: '' })); }}
                />
              </MasterField>
              <MasterField label="Issued By (Authority)" required fieldKey="issuedBy" error={errors.issuedBy}
                onAdd={() => void openAuthAdd()} addTitle="Add a new authority" addLoading={authLoading}>
                <MasterPicker
                  options={authOptions}
                  selected={picked}
                  onChange={(v) => { setIssuedBy(v.join(',')); setErrors(p => ({ ...p, issuedBy: '' })); }}
                  placeholder="Select Authority"
                  groupTitle="Active authorities · Authority Master"
                  searchPlaceholder="Search authority name, full name or code"
                  disabled={saving}
                  noun="authority"
                  menuMinWidth={620}
                  single
                  showIcon
                  softCode
                  flat
                  snug
                  hideCount
                  groupIcon={AUTH_ICO}
                  menuClassName="qc-pick-menu"
                  pageSize={50}
                  chipIcon={AUTH_ICO}
                />
              </MasterField>
              <MasterField label="Purpose" required fieldKey="purpose" error={errors.purpose} className="mk-span-full"
                extra={<ClmCharCount len={purpose.length} max={QC_PURPOSE_MAX} />}>
                <MasterInput
                  placeholder="What this certificate is for..."
                  maxLength={QC_PURPOSE_MAX}
                  value={purpose}
                  tone={errors.purpose ? 'error' : undefined}
                  onChange={e => { setPurpose(e.target.value); setErrors(p => ({ ...p, purpose: '' })); }}
                />
              </MasterField>
            </MasterFormGrid>
          </MasterPopupCard>

          <MasterPopupCard icon={FLASK_ICO} title="QA Testing & Acceptance" sub="What is tested and the minimum result needed to pass">
            <MasterFormGrid cols={1}>
              <MasterField label="QA Testing Parameters" fieldKey="qaParams" error={errors.qaParams}
                extra={<ClmCharCount len={qaParams.length} max={QC_TEXT_MAX} />}>
                <MasterTextarea
                  className="qc-ta"
                  placeholder="e.g. Moisture %, microbial count, contamination levels"
                  maxLength={QC_TEXT_MAX}
                  value={qaParams}
                  onChange={e => { setQaParams(e.target.value); setErrors(p => ({ ...p, qaParams: '' })); }}
                />
              </MasterField>
              <MasterField label="Minimum Acceptance Criteria" fieldKey="minCrit" error={errors.minCrit}
                extra={<ClmCharCount len={minCrit.length} max={QC_TEXT_MAX} />}>
                <MasterTextarea
                  className="qc-ta"
                  placeholder="e.g. Moisture < 13%, zero contamination, pH 6.0–7.5"
                  maxLength={QC_TEXT_MAX}
                  value={minCrit}
                  onChange={e => { setMinCrit(e.target.value); setErrors(p => ({ ...p, minCrit: '' })); }}
                />
              </MasterField>
            </MasterFormGrid>
          </MasterPopupCard>
        </MasterFormBody>
        <MasterPopupFooter busy={saving} start={<MasterPopupNote icon={MasterIcon.info()}>Fields marked AUTO are generated and locked</MasterPopupNote>}>
          <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
          <MasterPopupButton primary busy={saving} onClick={() => void handleSave()}>
            {!saving && MasterIcon.check(14, 2.6)}
            {saving ? (isEdit ? 'Updating…' : 'Saving…') : (isEdit ? 'Update QC Document' : 'Save QC Document')}
          </MasterPopupButton>
        </MasterPopupFooter>
      </MasterFormBox>

      {authAdd && (
        <AuthorityForm
          existing={null}
          nextCode={authAdd.nextCode}
          onClose={() => setAuthAdd(null)}
          onSave={saveAuthority}
        />
      )}
    </MasterFormOverlay>
  );
}
