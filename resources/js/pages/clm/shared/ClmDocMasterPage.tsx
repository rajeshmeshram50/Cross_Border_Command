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
import { PER_PAGE, clmBlobProblem, clmFetchAll, clmListLoad } from './clmShared';
import { ClmKitFormStyles, ClmAutoCode, ClmCharCount, ClmTableSkeleton } from './clmKitForm';
import { clip } from './clmCommon';
import { AuthorityForm } from '../compliance/ClmAuthorityPage';
import ClmAuthListPopup, { AUTH_ICO, findAuth, splitList, type ClmAuthority } from './ClmAuthListPopup';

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
  /** Permission module slug, e.g. clm.kyc: the page gates its buttons on it. */
  module: string;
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
type Authority = ClmAuthority;
type DocStatus = 'active' | 'inactive';
type ListBody = { status: boolean; data: Doc[]; count?: number; total?: number; next_code?: string };

import { useClmPermissions } from './useClmPermissions';
const loadImport = () => import('./ClmDocMasterImport');
const ClmDocMasterImport = lazyPage(loadImport);
const warmImport = () => { void loadImport().catch(() => {}); };

const NAME_MAX = 255;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtIdDate = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${String(d.getDate()).padStart(2, '0')}-${MON[d.getMonth()]}-${d.getFullYear()}`;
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
  const perm = useClmPermissions();
  const canAdd = perm.can(cfg.module, 'add');
  const canEdit = perm.can(cfg.module, 'edit');
  const canImport = perm.can(cfg.module, 'import');
  const canExport = perm.can(cfg.module, 'export');
  useEffect(() => { const t = window.setTimeout(warmImport, 1200); return () => window.clearTimeout(t); }, []);

  const authsReq = useRef<Promise<Authority[]> | null>(null);
  const ensureAuths = () => {
    authsReq.current ??= clmFetchAll<Authority>('/clm/authorities', { next_code: 0 })
      .then((list) => { setAuths(list); return list; })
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
  const reload = (quiet = false) => {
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
    setLoading(!hit && !quiet);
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
      toast.success(`${cfg.Noun} ${r.code} ${next === 'active' ? 'activated' : 'deactivated'}`, clip(r.name));
      reload(true);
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
    <MasterPage className="clm-page cdm-kit" busy={exporting}>
      <style>{`
        .cdm-kit .mk-tbl tbody tr.is-off .mk-entity__ico { background: linear-gradient(140deg,#cbd5e1,#94a3b8); box-shadow: none; }
        [data-bs-theme="dark"] .cdm-kit .mk-tbl tbody tr.is-off .mk-entity__ico { background: rgba(34, 211, 238, .12); box-shadow: inset 0 0 0 1px rgba(34, 211, 238, .28); }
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
          {canImport && <MasterHeaderButton ghost onPointerEnter={warmImport} onFocus={warmImport} onClick={() => setImportOpen(true)}>{MasterIcon.upload(14, 2.4)}Import Bulk {cfg.NounPlural}</MasterHeaderButton>}
          {canExport && (
            <Tooltip label={count ? `Download the ${cfg.nounPlural} in this list as Excel` : `No ${cfg.nounPlural} to export`}>
              <MasterHeaderButton onClick={() => void exportList()} disabled={exporting || !count} aria-busy={exporting || undefined}>
                {exporting ? <MkSpin /> : MasterIcon.download(14, 2.4)}
                {exporting ? 'Exporting…' : `Export ${cfg.NounPlural}`}
              </MasterHeaderButton>
            </Tooltip>
          )}
          {canAdd && <MasterHeaderButton onClick={openAdd}>{MasterIcon.plus(13, 2.6)}Add {cfg.Noun}</MasterHeaderButton>}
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
        <ClmAuthListPopup
          code={authView.code}
          docName={authView.name}
          noun={cfg.Noun}
          tokens={splitList(authView.authority)}
          names={splitList(authView.authority_names)}
          authorities={auths}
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

  const [linked, setLinked] = useState<Record<string, number>>({});
  useEffect(() => {
    let alive = true;
    clmFetchAll<{ authority?: string | null }>(cfg.endpoint, { next_code: 0 })
      .then((docs) => {
        if (!alive) return;
        const m: Record<string, number> = {};
        for (const d of docs) for (const tok of splitList(d.authority)) m[tok] = (m[tok] ?? 0) + 1;
        setLinked(m);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [cfg.endpoint]);
  const linkedText = (a: Authority) => {
    const n = linked[String(a.id)] ?? 0;
    return n ? `${n} ${n > 1 ? cfg.nounPlural : cfg.noun} linked` : 'Not linked yet';
  };

  const authOptions: MasterPickOption[] = authorities
    .filter(a => a.status !== 'inactive' || picked.includes(String(a.id)))
    .map(a => ({
      value: String(a.id),
      title: a.name,
      icon: AUTH_ICO,
      code: a.code,
      end: a.status === 'inactive' ? <MkPill tone="grey" dot>Inactive</MkPill> : <MkPill tone="green" dot>Active</MkPill>,
      desc: a.description,
      meta: [
        { icon: MasterIcon.link(), text: linkedText(a) },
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
                  pageSize={50}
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
