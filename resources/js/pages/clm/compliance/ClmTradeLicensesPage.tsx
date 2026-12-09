import { Suspense, useEffect, useRef, useState } from 'react';

const TlModal = lazyPage(() => import('./ClmTlModal'));
import WorklistPager from "../../../components/ui/WorklistPager";
import api from '../../../api';
import ClmDocImportExport from '../shared/ClmDocImportExport';
import { ShimmerClmMaster } from '../../../components/ui/Shimmer';
import { useToast } from '../../../contexts/ToastContext';
import { CLM_CSS, PER_PAGE, clmFittedRpp, clmListLoad, useAutoFitRows } from '../shared/clmShared';
import { ClmPageHeader, ClmBrefBox, ClmSubHead, ICO } from '../shared/ClmPageShell';
import Tooltip from '../../../components/ui/Tooltip';
import DeleteConfirmModal from '../../../components/ui/DeleteConfirmModal';
import { ClmSkeletonRows, TruncCell, useScrollLock } from '../shared/clmCommon';
import SearchClear from '../../../components/ui/SearchClear';
import { lazyPage } from '../../../utils/lazyPage';
import AuthorityBadges from './AuthorityBadges';
import { useLocation } from 'react-router-dom';


export type Tl = { id: number; code: string; name: string; authority: string; authority_names?: string; status: 'active'|'inactive'; in_use?: boolean; used_in?: string[] };
export type Authority = { id: number; code: string; name: string };

export default function ClmTradeLicensesPage() {
  const toast = useToast();
  const [rows, setRows]         = useState<Tl[]>([]);
  const [count, setCount]       = useState(0);
  const [nextCode, setNextCode] = useState('');
  const [auths, setAuths]       = useState<Authority[]>([]);
  const [loading, setLoading]   = useState(true);
  const [booted, setBooted]     = useState(false);
  useEffect(() => { if (!loading) setBooted(true); }, [loading]);
  const [search, setSearch]     = useState('');
  /* Opened from the Master Control Center (/master/...): one Bulk Data Import/Export
     button with a guided popup. The CLM menu keeps the three toolbar buttons. */
  const inMasterCenter = useLocation().pathname.startsWith('/master/');
  const [page, setPage]         = useState(1);
  const [rpp, setRpp]           = useState(() => clmFittedRpp('/clm/trade-licenses'));
  const autoFitRef              = useRef(true);

  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  const reqRef = useRef(0);
  const scrollRef               = useRef<HTMLDivElement | null>(null);
  const [editing, setEditing]   = useState<Tl | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  useScrollLock(modalOpen);
  const [pendingDelete, setPendingDelete] = useState<Tl | null>(null);
  const [deleting, setDeleting] = useState(false);

  const reload = () => {
    const token = ++reqRef.current;
    const apply = (data: { status: boolean; data: Tl[]; count: number; total?: number; next_code?: string }) => {
      if (token !== reqRef.current) return;
      setRows(data.data ?? []);
      setCount(Number(data.total ?? data.count ?? 0));
      if (data.next_code) setNextCode(data.next_code);
    };
    const { hit, fresh } = clmListLoad<{ status: boolean; data: Tl[]; count: number; total?: number; next_code?: string }>('/clm/trade-licenses', { page, per_page: rpp, ...(debouncedSearch ? { search: debouncedSearch } : {}), ...(page > 1 || debouncedSearch ? { next_code: 0 } : {}) });
    if (hit) apply(hit);
    if (!fresh) { setLoading(false); return; }
    setLoading(!hit);
    fresh.then(apply)
      .catch(() => { if (token === reqRef.current && !hit) toast.error('Load failed', 'Could not load trade licences'); })
      .finally(() => { if (token === reqRef.current) setLoading(false); });
  };
  useEffect(() => {
    const t = setTimeout(() => { reload(); }, 60);
    return () => clearTimeout(t);
  }, [page, rpp, debouncedSearch]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setPage(1); }, [debouncedSearch, rpp]);

  const authsReq = useRef<Promise<Authority[]> | null>(null);
  const ensureAuths = () => {
    authsReq.current ??= api.get<{ status: boolean; data: Authority[] }>('/clm/authorities', { params: { view: 'options' } })
      .then(({ data }) => { const list = data.data ?? []; setAuths(list); return list; })
      .catch(() => { authsReq.current = null; return [] as Authority[]; });
    return authsReq.current;
  };
  const openModal = (row: typeof editing) => { void ensureAuths().then(() => { setEditing(row); setModalOpen(true); }); };

  const start = (page - 1) * rpp;
  /* booted, not !loading: during a search reload the last answer stays on screen (dimmed) instead of the table blanking and jumping. */ const isEmpty = booted && !loading && rows.length === 0;

  const fillH = useAutoFitRows(scrollRef, autoFitRef, setRpp, [count], '/clm/trade-licenses');

  const onSave = async (form: { name: string; authority: string }, id?: number) => {
    try {
      if (id) { await api.put(`/clm/trade-licenses/${id}`, form); toast.success('Updated', `${form.name} saved`); }
      else    { await api.post('/clm/trade-licenses', form);     toast.success('Added',   `${form.name} added`); }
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
  const onDelete = async () => {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    try { await api.delete(`/clm/trade-licenses/${pendingDelete.id}`); toast.success('Deleted', `${pendingDelete.name} removed`); setPendingDelete(null); reload(); }
    catch (e: any) { toast.error('Delete failed', e?.response?.data?.message ?? 'Could not delete'); }
    finally { setDeleting(false); }
  };

  return (
    <div className="clm-root">
      <style>{CLM_CSS}</style>
      {loading && !booted && <ShimmerClmMaster cols={5} />}

      <ClmPageHeader
        icon={ICO.hTl}
        title="Trade Licences Master"
        sub="Manage statutory, regulatory, and operational trade licences."
        addLabel="Add Trade Licence"
        onAdd={() => openModal(null)}
      />

      <ClmBrefBox
        icon={ICO.bDoc}
        label="Trade Licences Master"
        sub="Manage trade licence structures and regulatory approval requirements."
        steps={[
          { n: '01', title: 'Create Licence Record',  desc: 'Add statutory and regulatory licences.',              icon: ICO.doc },
          { n: '02', title: 'Map Authority',          desc: 'Define licence issuing authority details.',           icon: ICO.shield },
          { n: '03', title: 'Set Validity & Renewal', desc: 'Define licence validity and renewal period.',         icon: ICO.calendar },
          { n: '04', title: 'Enable Usage',           desc: 'Use licences across compliance and trade workflows.', icon: ICO.check },
        ]}
      />

      <div className="clm-page-card">
        {/* Heading, then the search, then the actions. Sample Sheet / Import /
            Export used to share the heading's wrapper, so they ran up against
            the subtitle and split the row into three. */}
        <div className="clm-tabs-bar">
          <ClmSubHead title="Trade Licences" count={count}
            sub="Statutory and operational licences, and the authority that issues each." />
          <div className="clm-search clm-search-fixed">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
            <input autoComplete="off" type="text" placeholder="Search trade licences…" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} />
            <SearchClear show={search} onClear={() => { setSearch(''); setPage(1); }} />
          </div>
          <ClmDocImportExport
            endpoint="/clm/trade-licenses"
            fileStem="Trade_Licences"
            nameLabel="Licence Name"
            validityLabel="Validity"
            authorities={auths}
            loadAuthorities={ensureAuths}
            samples={[{ name: 'IEC Certificate', validity: 'Lifetime' }, { name: 'FSSAI Licence', validity: '1 Year' }]}
            search={debouncedSearch}
            onImported={reload}
            variant={inMasterCenter ? 'bulk' : undefined}
          />
        </div>

        <div className="clm-tab-body has-data">
            <div className={`clm-table-wrap clm-table-fill ${isEmpty ? 'clm-fill-empty' : ''}`} ref={scrollRef} style={{ minHeight: fillH, maxHeight: fillH }}>
              <div className="clm-tscroll"><table className="clm-table">
                <thead><tr>
                  <th style={{ width: 52, textAlign: 'center' }}>SR. NO</th>
                  <th style={{ width: 130, textAlign: 'center' }}>TRADE LICENCE CODE</th>
                  <th>LICENCE NAME</th>
                  <th>ISSUING AUTHORITY</th>
                  <th style={{ width: 90, textAlign: 'center' }}>ACTIONS</th>
                </tr></thead>
                <tbody>
                  {loading && <ClmSkeletonRows rows={rpp} cols={5} />}
                  {booted && !loading && rows.map((r, i) => (
                    <tr key={r.id}>
                      <td className="clm-td-num">{start + i + 1}</td>
                      <td style={{ textAlign: 'center' }}><span className="clm-code-pill">{r.code}</span></td>
                      {/* Cut at 40 characters, as the QC list does. The column
                          is free-width and absorbs the table's slack, so left
                          to the CSS ellipsis alone how much of a long name you
                          read depended on the window. The cell keeps its CSS
                          truncation as the narrow-window fallback, and the
                          Tooltip still carries the full name. */}
                      {/* Fills the column, then ellipsis - as DD (QA #53). */}
                      <TruncCell value={r.name} />
                      <td className="clm-td-desc"><AuthorityBadges value={r.authority_names} /></td>
                      <td style={{ textAlign: 'center' }}>
                        <div className="clm-actions">
                          <Tooltip label="Edit"><button type="button" aria-label="Edit" className="clm-act clm-act-edit" onClick={() => openModal(r)}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></svg></button></Tooltip>
                          <Tooltip label={r.in_use ? `In use by ${(r.used_in || []).join(', ')} — can't delete` : 'Delete'}><button type="button" aria-label="Delete" className="clm-act clm-act-del" aria-disabled={r.in_use || undefined} onClick={() => { if (r.in_use) return; setPendingDelete(r); }} style={r.in_use ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg></button></Tooltip>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
              {isEmpty && (
                <div className="clm-empty" style={{ flex: 1 }}>
                  <div className="clm-empty-ico">{ICO.bDoc}</div>
                  <div className="clm-empty-title">{debouncedSearch ? 'No matching trade licences' : 'No trade licences yet'}</div>
                  <div className="clm-empty-sub">{debouncedSearch ? 'No results match the current search.' : 'Click + Add Trade Licence to create the first record.'}</div>
                </div>
              )}
              {booted && (
                <WorklistPager total={count} page={page} pageSize={rpp} onPage={setPage} onPageSize={(n) => { autoFitRef.current = false; setRpp(n); setPage(1); }} />
              )}
            </div>
        </div>
      </div>

      {modalOpen && (
        <Suspense fallback={null}>
          <TlModal existing={editing} authorities={auths} nextCode={nextCode} onClose={() => { setModalOpen(false); setEditing(null); }} onSave={(f) => onSave(f, editing?.id)} />
        </Suspense>
      )}
      <DeleteConfirmModal
        open={!!pendingDelete}
        title="Delete Trade Licence"
        itemName={pendingDelete ? `${pendingDelete.name} (${pendingDelete.code})` : undefined}
        subMessage="This trade licence will be permanently removed. The action cannot be undone."
        loading={deleting}
        onClose={() => setPendingDelete(null)}
        onConfirm={onDelete}
      />
    </div>
  );
}
