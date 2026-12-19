import { Suspense, useEffect, useRef, useState } from 'react';
import TableFooter from '../../../components/ui/TableFooter';
import { ShimmerTable } from '../../../components/ui/Shimmer';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterPanel, MasterToolbar, MasterToolbarTitle, MasterSearch,
  MasterScrollArea, MasterTable, MasterListEmpty, MasterListEmptyAction, MasterIcon,
  MkSr, MkCode, MkEntity, MkLine, MkActions, MkAction, MkSwitch, MkSpin,
  MasterFormOverlay, MasterFormBox, MasterFormBody, MasterPopupHeader, MasterPopupFooter, MasterPopupCard,
  MasterPopupNote, MasterPopupButton, MasterFormGrid, MasterField, MasterInput, MasterTextarea,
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
import { CLM_NAME_MAX, CLM_DESC_MAX } from '../shared/clmCommon';
import { ClmKitFormStyles, ClmAutoCode, ClmCharCount } from '../shared/clmKitForm';

type AuthStatus = 'active' | 'inactive';
type Authority = {
  id: number; code: string; name: string; description: string; status: AuthStatus; in_use?: boolean;
  created_at?: string | null;
  created_by?: number | null;
  creator?: { id: number; name: string } | null;
  created_by_name?: string | null;
};
type ListBody = { status: boolean; data: Authority[]; count: number; total?: number; next_code?: string };


const AUTH_ICO = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="6" /><path d="M15.48 12.89 17 22l-5-3-5 3 1.52-9.11" /></svg>;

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
  const [exporting, setExporting] = useState(false);

  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get('add') !== '1') return;
    setEditing(null); setModalOpen(true);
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
    const { hit, fresh } = clmListLoad<ListBody>('/clm/authorities', {
      page, per_page: rpp,
      ...(search ? { search } : {}),
      ...(page > 1 || search ? { next_code: 0 } : {}),
    });
    if (hit) apply(hit);
    if (!fresh) { setLoading(false); return; }
    setLoading(!hit);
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
  ];

  return (
    <MasterPage className="auth-kit" busy={exporting}>
      <style>{`
        .auth-kit .mk-tbl td.is-left .mk-code { align-items: flex-start; }
        .auth-kit .mk-tbl tbody tr.is-off .mk-entity__ico { background: linear-gradient(140deg,#cbd5e1,#94a3b8); box-shadow: none; }
        .auth-kit .auth-desc { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; white-space: normal; overflow-wrap: anywhere; font-size: 12px; line-height: 1.45; color: #475569; }
        [data-bs-theme="dark"] .auth-kit .auth-desc { color: #cbd5e1; }
      `}</style>

      <MasterHeader
        icon={ICO.hAuth}
        title="Authority Master"
        subtitle="Maintain certifying & issuing authorities referenced in contracts and documents."
        actions={<>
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
            <ShimmerTable rows={Math.max(1, Math.min(rpp, rows.length || 8))} cols={columns.length} />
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


    </MasterPage>
  );
}
