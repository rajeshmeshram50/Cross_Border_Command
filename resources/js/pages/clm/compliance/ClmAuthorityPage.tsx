import { useClmPermissions } from '../shared/useClmPermissions';
import { Suspense, useEffect, useRef, useState } from 'react';
import TableFooter from '../../../components/ui/TableFooter';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterPanel, MasterToolbar, MasterToolbarTitle, MasterSearch,
  MasterScrollArea, MasterTable, MasterListEmpty, MasterListEmptyAction, MasterIcon,
  MkSr, MkCode, MkEntity, MkLine, MkActions, MkAction, MkSwitch, MkSpin,
  MasterFormOverlay, MasterFormBox, MasterFormBody, MasterPopupHeader, MasterPopupFooter, MasterPopupCard,
  MasterPopupNote, MasterPopupButton, MasterFormGrid, MasterField, MasterInput, MasterTextarea,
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
import { PER_PAGE, clmBlobProblem, clmListLoad } from '../shared/clmShared';
import { ClmKitFormStyles, ClmAutoCode, ClmCharCount, ClmTableSkeleton } from '../shared/clmKitForm';

const AUTH_NAME_MAX = 255;
const AUTH_DESC_MAX = 500;

type AuthStatus = 'active' | 'inactive';
type Authority = {
  id: number; code: string; name: string; description: string; status: AuthStatus; in_use?: boolean;
  created_at?: string | null;
  created_by?: number | null;
  creator?: { id: number; name: string } | null;
  created_by_name?: string | null;
};
type ListBody = { status: boolean; data: Authority[]; count: number; total?: number; next_code?: string };

const loadImport = () => import('./ImportBulkAuthorities');
const ImportBulkAuthorities = lazyPage(loadImport);
const warmImport = () => { void loadImport().catch(() => {}); };

const AUTH_ICO = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="6" /><path d="M15.48 12.89 17 22l-5-3-5 3 1.52-9.11" /></svg>;
const AUTH_HEAD_ICO = <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="6" /><path d="M15.48 12.89 17 22l-5-3-5 3 1.52-9.11" /></svg>;

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtIdDate = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${String(d.getDate()).padStart(2, '0')}-${MON[d.getMonth()]}-${d.getFullYear()}`;
};

export default function ClmAuthorityPage() {
  const toast = useToast();
  const { user: authUser } = useAuth();
  const creatorOf = (r: Authority) => r.creator?.name || r.created_by_name
    || (r.created_by != null && authUser && r.created_by === authUser.id ? authUser.name : '');

  const [rows, setRows]       = useState<Authority[]>([]);
  const [count, setCount]     = useState(0);
  const [nextCode, setNextCode] = useState('AUTH-001');
  const [loading, setLoading] = useState(true);
  const [search, setSearch]   = useState('');
  const [page, setPage]       = useState(1);
  const [rpp, setRpp]         = useState(PER_PAGE);

  const [editing, setEditing]     = useState<Authority | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  useEffect(() => { const t = window.setTimeout(warmImport, 1200); return () => window.clearTimeout(t); }, []);
  const [exporting, setExporting] = useState(false);
  const perm = useClmPermissions();
  const canAdd = perm.can('clm.authority', 'add');
  const canEdit = perm.can('clm.authority', 'edit');
  const canImport = perm.can('clm.authority', 'import');
  const canExport = perm.can('clm.authority', 'export');

  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get('add') !== '1') return;
    setEditing(null); setModalOpen(true);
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
    const { hit, fresh } = clmListLoad<ListBody>('/clm/authorities', {
      page, per_page: rpp,
      ...(search ? { search } : {}),
      ...(page > 1 || search ? { next_code: 0 } : {}),
    });
    if (hit) apply(hit);
    if (!fresh) { setLoading(false); return; }
    setLoading(!hit && !quiet);
    fresh.then(apply)
      .catch(() => { if (token === reqRef.current && !hit) toast.error('Load failed', 'Could not load authorities'); })
      .finally(() => { if (token === reqRef.current) setLoading(false); });
  };
  useEffect(() => {
    const t = setTimeout(() => { reload(); }, 60);
    return () => clearTimeout(t);
  }, [page, rpp, search]);

  const [statusBusy, setStatusBusy] = useState<number | null>(null);
  const [statusNow, setStatusNow] = useState<Record<number, AuthStatus>>({});
  useEffect(() => { setStatusNow({}); }, [rows]);
  const statusOf = (r: Authority): AuthStatus => statusNow[r.id] ?? (r.status === 'inactive' ? 'inactive' : 'active');
  const toggleStatus = async (r: Authority) => {
    if (statusBusy != null) return;
    const next: AuthStatus = statusOf(r) === 'active' ? 'inactive' : 'active';
    setStatusBusy(r.id);
    try {
      await api.put(`/clm/authorities/${r.id}`, { status: next });
      setStatusNow(m => ({ ...m, [r.id]: next }));
      toast.success(`Authority ${r.code} ${next === 'active' ? 'activated' : 'deactivated'}`, r.name);
      reload(true);
    } catch (e: any) {
      toast.error(`Could not ${next === 'active' ? 'activate' : 'deactivate'} ${r.code}`, e?.response?.data?.message ?? 'Please try again.');
    } finally {
      setStatusBusy(null);
    }
  };

  const onSave = async (form: { name: string; description: string }, id?: number) => {
    try {
      if (id) { await api.put(`/clm/authorities/${id}`, form); toast.success('Updated', `${form.name} saved`); }
      else    { await api.post('/clm/authorities', form);     toast.success('Added',   `${form.name} added`); }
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
      const res = await api.get<Blob>('/clm/authorities/export', { params: { ...(search ? { search } : {}), format: 'xlsx' }, responseType: 'blob' });
      const name = saveBlobResponse(res, 'CLM_Authorities.xlsx');
      toast.success('Export ready', `${name} has been downloaded.`);
    } catch (e) {
      toast.error('Export failed', await clmBlobProblem(e, 'Could not export the authorities. Please try again.'));
    } finally {
      setExporting(false);
    }
  };

  const openAdd = () => { setEditing(null); setModalOpen(true); };
  const start = (page - 1) * rpp;

  const columns: MasterColumn<Authority>[] = [
    { key: 'sr', label: 'Sr. No', width: 70, align: 'left', render: (_r, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Authority ID', width: 130, align: 'left',
      render: r => <MkCode code={r.code} date={fmtIdDate(r.created_at) || undefined} dateTitle="Authority created on" /> },
    { key: 'name', label: 'Authority', width: 320, align: 'left',
      render: r => (
        <MkEntity size="lg" icon={AUTH_ICO} title={r.name} maxChars={56}>
          <MkLine teal icon={MasterIcon.user()}>Created by {creatorOf(r) || '—'}</MkLine>
        </MkEntity>
      ) },
    { key: 'desc', label: 'Description', width: 420, align: 'left',
      render: r => (r.description
        ? (r.description.length > 110
          ? <Tooltip label={r.description} maxWidth={460}><span className="auth-desc">{r.description}</span></Tooltip>
          : <span className="auth-desc">{r.description}</span>)
        : '—') },
    { key: 'act', label: 'Action', width: 130,
      render: r => (
        <MkActions>
          {canEdit && <MkAction icon={MasterIcon.edit()} label={`Edit ${r.code}`} onClick={() => { setEditing(r); setModalOpen(true); }} />}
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
    <MasterPage className="clm-page auth-kit" busy={exporting}>
      <style>{`
        .auth-kit .mk-tbl tbody tr.is-off .mk-entity__ico { background: linear-gradient(140deg,#cbd5e1,#94a3b8); box-shadow: none; }
        [data-bs-theme="dark"] .auth-kit .mk-tbl tbody tr.is-off .mk-entity__ico { background: rgba(34, 211, 238, .12); box-shadow: inset 0 0 0 1px rgba(34, 211, 238, .28); }
        .auth-kit .auth-desc { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; white-space: normal; overflow-wrap: anywhere; font-size: 12px; line-height: 1.45; color: #475569; }
        [data-bs-theme="dark"] .auth-kit .auth-desc { color: #cbd5e1; }
      `}</style>

      <MasterHeader
        icon={AUTH_HEAD_ICO}
        title="Authority Master"
        subtitle="Maintain certifying & issuing authorities referenced in contracts and documents."
        actions={<>
          <MasterBackButton />
          {canImport && <MasterHeaderButton ghost onPointerEnter={warmImport} onFocus={warmImport} onClick={() => setImportOpen(true)}>{MasterIcon.upload(14, 2.4)}Import Bulk Authorities</MasterHeaderButton>}
          {canExport && (
  <Tooltip label={count ? 'Download the authorities in this list as Excel' : 'No authorities to export'}>
              <MasterHeaderButton onClick={() => void exportList()} disabled={exporting || !count} aria-busy={exporting || undefined}>
                {exporting ? <MkSpin /> : MasterIcon.download(14, 2.4)}
                {exporting ? 'Exporting…' : 'Export Authorities'}
              </MasterHeaderButton>
            </Tooltip>
          )}
          {canAdd && <MasterHeaderButton onClick={openAdd}>{MasterIcon.plus(13, 2.6)}Add Authority</MasterHeaderButton>}
        </>}
      />

      <MasterPanel>
        <MasterToolbar tabs={<MasterToolbarTitle icon={AUTH_ICO} title="Authority Details" sub="Certifying & issuing authorities referenced across CLM contracts and documents" />}>
          <MasterSearch
            name="authority-list-search"
            value={search}
            onSearch={(v) => { setSearch(v.trim()); setPage(1); }}
            placeholder="Search by authority ID, authority name, description or created by..."
          />
        </MasterToolbar>

        <MasterScrollArea>
          {loading ? (
            <ClmTableSkeleton columns={columns} rows={Math.max(1, Math.min(rpp, rows.length || 8))} />
          ) : rows.length === 0 ? (
            <MasterListEmpty icon={AUTH_ICO} title={search ? 'No matching authorities' : 'No authorities yet'}>
              {search
                ? <>Try a different authority ID, name or description.</>
                : <>Authorities added with <MasterListEmptyAction onClick={openAdd}>Add Authority</MasterListEmptyAction> will be listed here.</>}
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
        <TableFooter unit={count === 1 ? 'authority' : 'authorities'}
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
        <AuthorityForm
          existing={editing}
          nextCode={nextCode}
          onClose={() => { setModalOpen(false); setEditing(null); }}
          onSave={(form) => onSave(form, editing?.id)}
        />
      )}

      {importOpen && (
        <Suspense fallback={null}>
          <ImportBulkAuthorities
            onClose={() => setImportOpen(false)}
            onImported={() => reload()}
          />
        </Suspense>
      )}
    </MasterPage>
  );
}

export function AuthorityForm(props: { existing: Authority | null; nextCode: string; onClose: () => void; onSave: (f: { name: string; description: string }) => Promise<void> }) {
  const { existing, nextCode, onClose, onSave } = props;
  const isEdit = !!existing;
  const [name, setName] = useState(existing?.name ?? '');
  const [desc, setDesc] = useState(existing?.description ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (saving) return;
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = 'Enter an authority name';
    if (!desc.trim()) next.desc = 'Enter a description';
    setErrors(next);
    if (Object.keys(next).length) return;
    setSaving(true);
    try { await onSave({ name: name.trim(), description: desc.trim() }); }
    catch (e: any) {
      const apiErrors = e?.response?.data?.errors as Record<string, string[] | string> | undefined;
      if (apiErrors) {
        const keyMap: Record<string, string> = { description: 'desc' };
        setErrors(p => ({ ...p, ...Object.fromEntries(Object.entries(apiErrors).map(([k, v]) => [keyMap[k] ?? k, Array.isArray(v) ? v[0] : String(v)])) }));
      }
    }
    finally { setSaving(false); }
  };

  const title = isEdit ? `Edit Authority · ${existing!.code}` : 'Add Authority';
  return (
    <MasterFormOverlay>
      <MasterFormBox className="auth-form" aria-label={title}>
        <ClmKitFormStyles />
        <style>{'.auth-form { --mk-form-w: 760px; }'}</style>
        <MasterPopupHeader form
          icon={AUTH_ICO}
          title={title}
          sub={isEdit ? 'Update the authority name or description' : 'Register a certifying or issuing authority referenced in CLM documents'}
          onClose={onClose}
          busy={saving}
        />
        <MasterFormBody inert={saving || undefined}>
          <MasterPopupCard icon={AUTH_ICO} title="Authority Details" sub="Code is generated automatically — name and describe the authority">
            <MasterFormGrid cols={2}>
              <MasterField label="Authority Code">
                <ClmAutoCode label="Authority code" value={isEdit ? existing!.code : nextCode} />
              </MasterField>
              <MasterField label="Authority Name" required fieldKey="name" error={errors.name}
                extra={<ClmCharCount len={name.length} max={AUTH_NAME_MAX} />}>
                <MasterInput
                  placeholder="e.g. FSSAI, DGFT, BIS"
                  maxLength={AUTH_NAME_MAX}
                  value={name}
                  autoFocus
                  tone={errors.name ? 'error' : undefined}
                  onChange={e => { setName(e.target.value); setErrors(p => ({ ...p, name: '' })); }}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void handleSave(); } }}
                />
              </MasterField>
              <MasterField label="Description" required fieldKey="desc" error={errors.desc} className="mk-span-full"
                extra={<ClmCharCount len={desc.length} max={AUTH_DESC_MAX} />}>
                <MasterTextarea
                  placeholder="e.g. Food Safety & Standards Authority of India"
                  maxLength={AUTH_DESC_MAX}
                  value={desc}
                  onChange={e => { setDesc(e.target.value); setErrors(p => ({ ...p, desc: '' })); }}
                />
              </MasterField>
            </MasterFormGrid>
          </MasterPopupCard>
        </MasterFormBody>
        <MasterPopupFooter busy={saving} start={<MasterPopupNote icon={MasterIcon.info()}>Fields marked AUTO are generated and locked</MasterPopupNote>}>
          <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
          <MasterPopupButton primary busy={saving} onClick={() => void handleSave()}>
            {!saving && MasterIcon.check(14, 2.6)}
            {saving ? (isEdit ? 'Updating…' : 'Saving…') : (isEdit ? 'Update Authority' : 'Save Authority')}
          </MasterPopupButton>
        </MasterPopupFooter>
      </MasterFormBox>
    </MasterFormOverlay>
  );
}
