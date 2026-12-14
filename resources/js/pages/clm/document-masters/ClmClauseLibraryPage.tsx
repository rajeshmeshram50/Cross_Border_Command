import { forwardRef, memo, useCallback, useEffect, useRef, useState } from 'react';
import WorklistPager from "../../../components/ui/WorklistPager";
import { createPortal } from 'react-dom';
import api from '../../../api';
import { ShimmerClmMaster, ShimmerTableRows } from '../../../components/ui/Shimmer';
import { useToast } from '../../../contexts/ToastContext';
import { CLM_CSS, loadFailed, usePagedList, useAutoFitRows } from '../shared/clmShared';

/* Named once so the list and its row-fitting agree on the key the fitted page
   size is remembered under — a mismatch would quietly cost the extra fetch
   the memory exists to avoid. */
const CLAUSE_TYPES_URL   = '/clm/clause-types';
const CLAUSE_LIBRARY_URL = '/clm/clause-library';
import { ClmPageHeader, ClmBrefBox, ClmSubHead, ICO } from '../shared/ClmPageShell';
import { DeleteConf, TruncCell } from '../shared/clmCommon';
import { MasterSelect } from '../../../components/ui/MasterSelect';
import Tooltip from '../../../components/ui/Tooltip';
import SearchClear from '../../../components/ui/SearchClear';

/* Locks <body> scroll while a modal is mounted, so the page behind the
 * overlay can't scroll-chain. Captures the prior overflow and restores it on
 * unmount — nesting-safe (a nested modal restores to the parent's 'hidden'
 * while the parent is still open, then the parent restores the original). */
function useBodyScrollLock() {
  useEffect(() => {
    const prevBody = document.body.style.overflow;
    const prevHtml = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevBody;
      document.documentElement.style.overflow = prevHtml;
    };
  }, []);
}

/* Next sequential code preview (e.g. CLT-007 / CL-005). Mirrors the backend's
 * allocator exactly — max numeric suffix + 1, then skip any already-taken code
 * — instead of `count + 1`, which showed a DUPLICATE of an existing code once
 * a middle row had been deleted (e.g. previewed CLT-006 but saved CLT-007). */
function nextSeqCode(codes: string[], prefix: string): string {
  const taken = new Set(codes);
  const re = new RegExp(`^${prefix}-(\\d+)$`);
  let maxN = 0;
  for (const c of codes) {
    const m = re.exec(c);
    if (m) { const n = parseInt(m[1], 10); if (n > maxN) maxN = n; }
  }
  let n = maxN, code: string;
  do { n++; code = `${prefix}-${String(n).padStart(3, '0')}`; } while (taken.has(code));
  return code;
}

/* Central CLM → Clause Library Master (two tabs: Types + Library). */

/* Capitalize the first character as the user types so clause/document titles
 * always start with a capital letter (looks professional). Only touches index
 * 0 — the rest of the text is left exactly as typed. */
const capitalizeFirst = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

type ClType = { id: number; code: string; name: string; description: string; in_use?: number };
type ClLib = { id: number; code: string; clause_type: string; name: string; party: string; clause_status: string; content: string | null; in_use?: number };

export default function ClmClauseLibraryPage() {
  const toast = useToast();
  const [tab, setTab]       = useState<'type'|'lib'>('type');
  /* The full type list, kept ONLY to populate the Clause Library form's type
     picker. The two LISTS are no longer fetched here — each pane asks the
     server for its own page (see TypesPane / LibraryPane), because pulling 500
     rows per tab to show ten was ~450 KB and 275 ms on every visit. A picker
     genuinely needs every option, so this one stays unpaged. */
  const [types, setTypes]   = useState<ClType[]>([]);
  const [paneBooted, setPaneBooted] = useState(false);
  const onPaneBooted = useCallback(() => setPaneBooted(true), []);
  /* The full type list only feeds the Library tab's picker, so it loads the
     first time that tab is opened. */
  const [typesWanted, setTypesWanted] = useState(false);
  useEffect(() => { if (tab === 'lib') setTypesWanted(true); }, [tab]);
  /* Bumped after any save/delete. The panes watch it and refetch their current
     page — the parent no longer holds their rows, so it cannot hand them down. */
  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => setReloadKey(k => k + 1);

  useEffect(() => {
    if (!typesWanted) return;
    api.get<{ status: boolean; data: ClType[] }>('/clm/clause-types')
      .then(t => setTypes(t.data.data ?? []))
      .catch((e) => loadFailed(toast, 'clause types', e));
  }, [reloadKey, typesWanted]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Each pane owns its own fetch, so switching tabs is just a tab change —
     the incoming pane shows its own skeleton while its first page lands. */
  const switchTab = (next: 'type' | 'lib') => { if (next !== tab) setTab(next); };

  const pillSwitcher = (
    <div className="clm-pill-group">
      <button className={`clm-pill ${tab === 'type' ? 'active' : ''}`} onClick={() => switchTab('type')}>
        <span className="clm-pill-ico"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg></span>
        Clause Types
      </button>
      <button className={`clm-pill ${tab === 'lib' ? 'active' : ''}`} onClick={() => switchTab('lib')}>
        <span className="clm-pill-ico"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg></span>
        Clause Library
      </button>
    </div>
  );

  return (
    <div className="clm-root">
      <style>{CLM_CSS}</style>
      {!paneBooted && <ShimmerClmMaster cols={4} twoTab />}

      <ClmPageHeader
        icon={ICO.hCl}
        title="Clause Library Master"
        sub="Manage reusable legal clauses for CLM agreement generation workflows."
        rightSlot={pillSwitcher}
      />

      <ClmBrefBox
        icon={ICO.bCl}
        label="Clause Library"
        sub="Manage reusable legal clauses and clause types for CLM agreement workflows."
        steps={[
          { n: '01', title: 'Create Clause Type',     desc: 'Define clause categories like Core Legal, Financial, Risk.', icon: ICO.grid },
          { n: '02', title: 'Draft Clause',           desc: 'Author reusable clause text with placeholders.',             icon: ICO.edit },
          { n: '03', title: 'Set Applicable Party',   desc: 'Define customer, consignee, and supplier applicability.',        icon: ICO.users },
          { n: '04', title: 'Insert Placeholders',    desc: 'Embed dynamic placeholders in clause content.',              icon: ICO.zap },
          { n: '05', title: 'Use in Agreements',      desc: 'Insert clauses in CLM agreement drafts automatically.',      icon: ICO.check },
        ]}
      />

      {tab === 'type'
        ? <TypesPane reloadKey={reloadKey} reload={reload} onBooted={onPaneBooted} />
        : <LibraryPane types={types} reloadKey={reloadKey} reload={reload} onBooted={onPaneBooted} />}
    </div>
  );
}


function TypesPane({ reloadKey, reload, onBooted }: { reloadKey: number; reload: () => void; onBooted: () => void }) {
  const toast = useToast();
  const { rows, total, loading, booted, search, setSearch, page, setPage, rpp, setRpp } =
    usePagedList<ClType>(CLAUSE_TYPES_URL, reloadKey);
  useEffect(() => { if (booted) onBooted(); }, [booted, onBooted]);
  const [editing, setEditing] = useState<ClType | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<ClType | null>(null);

  /* `rows` IS the page — sorted, searched and sliced by the endpoint. The
     client-side sort/filter/paginate that used to live here would now be
     re-filtering ten already-filtered rows. */
  const slice     = rows;
  /* usePagedList reports one `loading`. Split it by whether there is anything
     on screen: a first load has no rows, so it gets the skeleton; a refetch
     still shows the previous page, so it is dimmed rather than blanked —
     blanking it would make a page change look like the list emptied. */
  /* Skeleton rows on every load (search, page, after a save or delete), not a half-faded table. */ const firstLoad  = loading;
  const isEmpty   = booted && !loading && rows.length === 0;
  const start     = (page - 1) * rpp;
  const safePage  = page;
  const autoFitRef = useRef(true);
  const scrollRef  = useRef<HTMLDivElement | null>(null);
  const fillH      = useAutoFitRows(scrollRef, autoFitRef, setRpp, [total], CLAUSE_TYPES_URL);

  /* Highest code seen on page 1, kept for the Add modal's code preview.
     The list is ordered newest-first, so page 1 carries the highest code —
     but on page 5 the rows in hand are old ones and the preview would suggest
     a code that already exists. Captured once and held.
     It is only a preview either way: onSave sends {name, description} and the
     server allocates the real code under a row lock. */
  const topCodeRef = useRef<string[]>([]);
  useEffect(() => {
    if (page === 1 && rows.length) topCodeRef.current = rows.map(r => r.code);
  }, [page, rows]);

  const onSave = async (form: { name: string; description: string }, id?: number) => {
    try {
      if (id) await api.put(`/clm/clause-types/${id}`, form);
      else    await api.post('/clm/clause-types', form);
      toast.success(id ? 'Updated' : 'Added', form.name);
      setModalOpen(false); setEditing(null); reload();
    } catch (e: any) {
      // The Clause Type modal surfaces field-level messages (duplicate name,
      // 422) inline below the input. Only fall back to a toast when there's no
      // such message to show there, so validation errors aren't shown twice
      // (CBC-446).
      const inlineMsg = e?.response?.data?.errors?.name?.[0] ?? e?.response?.data?.message;
      if (!inlineMsg) toast.error('Save failed', 'Could not save');
      throw e;   // let the modal surface field-level (422) errors below the field
    }
  };
  const onDelete = async () => {
    if (!pendingDelete) return;
    try { await api.delete(`/clm/clause-types/${pendingDelete.id}`); toast.success('Deleted', pendingDelete.name); setPendingDelete(null); reload(); }
    catch (e: any) { toast.error('Delete failed', e?.response?.data?.message ?? 'Could not delete'); }
  };

  return (
    <div className="clm-page-card">
      <div className="clm-tabs-bar" style={{ justifyContent: 'space-between' }}>
        <ClmSubHead title="Clause Types" count={total}
          sub="The groups reusable legal clauses are filed under." />
        <div className="clm-search clm-search-grow">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
          <input autoComplete="off" type="text" placeholder="Search clause types…" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} />
          <SearchClear show={search} onClear={() => { setSearch(''); setPage(1); }} />
        </div>
        <button className="clm-add-btn" onClick={() => { setEditing(null); setModalOpen(true); }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.6"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          Add Clause Type
        </button>
      </div>

      <div className="clm-tab-body has-data">
          <div className={`clm-table-wrap clm-table-fill ${isEmpty ? 'clm-fill-empty' : ''}`} ref={scrollRef} style={{ minHeight: fillH, maxHeight: fillH }}>
            {/* Dim the rows, not the pager — the pager is how you leave a page
                you are already waiting on, so it stays solid and clickable. */}
            <div className="clm-tscroll"><table className="clm-table">
              <thead><tr>
                {/* Shares, not pixels — the Segment Master pattern. With three
                    pixel-width columns and one free one, the name column
                    absorbed every spare pixel on the page: on a wide screen it
                    ran past 1500px, which left the row as two clumps with a
                    void between them and ACTIONS pinned in the far corner.
                    Shares spread the slack across all five instead. */}
                <th style={{ width: '6%', textAlign: 'center' }}>SR. NO</th>
                <th style={{ width: '13%', textAlign: 'center' }}>TYPE ID</th>
                <th style={{ width: '46%' }}>CLAUSE TYPE NAME</th>
                {/* in_use is computed server-side and already decides whether
                    the row can be edited or deleted. It was reachable only by
                    hovering a disabled button, so the one real fact this table
                    had left was invisible — and the row had nothing to fill its
                    middle with. (description is not an option: the form drops
                    it, so it is empty on every row.) */}
                <th style={{ width: '15%', textAlign: 'center' }}>CLAUSES</th>
                <th style={{ width: '20%', textAlign: 'center' }}>ACTIONS</th>
              </tr></thead>
              <tbody>
                {firstLoad && <ShimmerTableRows rows={rpp} cols={5} cellClassName="clm-skel-cell" keyPrefix="clm-type-shim" />}
                {!firstLoad && rows.map((r, i) => (
                  <tr key={r.id}>
                    <td className="clm-td-num">{start + i + 1}</td>
                    <td style={{ textAlign: 'center' }}><span className="clm-code-pill">{r.code}</span></td>
                    {/* Fills the column, then ellipsis with the full name in a
                        tooltip - as the DD document name does (QA #49). A flat
                        30-character cut left most of a 46% column empty. */}
                    <TruncCell value={r.name} />
                    <td style={{ textAlign: 'center' }}>
                      <Tooltip label={(r.in_use ?? 0) > 0 ? `Used by ${r.in_use} clause${r.in_use === 1 ? '' : 's'} in the Clause Library` : 'Not used by any clause yet'}>
                        <span className={`clm-use-count${(r.in_use ?? 0) > 0 ? ' is-used' : ''}`}>{r.in_use ?? 0}</span>
                      </Tooltip>
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <div className="clm-actions">
                        {(() => {
                          // A clause type used in the Clause Library can't be edited —
                          // the library references it by name, so renaming would orphan
                          // those clauses. Disable the edit button and explain why.
                          const used = (r.in_use ?? 0) > 0;
                          return (
                            <Tooltip label={used ? `Used by ${r.in_use} clause${r.in_use === 1 ? '' : 's'} in the Clause Library — can't edit. Remove or reassign ${r.in_use === 1 ? 'that clause' : 'those clauses'} first.` : 'Edit'}>
                              <button
                                className="clm-act clm-act-edit"
                                disabled={used}
                                style={used ? { opacity: .4, cursor: 'not-allowed' } : undefined}
                                onClick={() => { if (used) return; setEditing(r); setModalOpen(true); }}
                              ><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></svg></button>
                            </Tooltip>
                          );
                        })()}
                        {(() => {
                          // Same rule as edit: a clause type referenced by the Clause
                          // Library can't be deleted — it would orphan those clauses.
                          const used = (r.in_use ?? 0) > 0;
                          return (
                            <Tooltip label={used ? `Used by ${r.in_use} clause${r.in_use === 1 ? '' : 's'} in the Clause Library — can't delete. Remove or reassign ${r.in_use === 1 ? 'that clause' : 'those clauses'} first.` : 'Delete'}>
                              <button
                                className="clm-act clm-act-del"
                                aria-label="Delete"
                                disabled={used}
                                style={used ? { opacity: .4, cursor: 'not-allowed' } : undefined}
                                onClick={() => { if (used) return; setPendingDelete(r); }}
                              ><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg></button>
                            </Tooltip>
                          );
                        })()}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            {isEmpty && (
              <div className="clm-empty" style={{ flex: 1 }}>
                <div className="clm-empty-ico">{ICO.bCl}</div>
                {/* Search now runs on the server, so an empty page is far more
                    often "nothing matched" than "nothing exists" — saying the
                    wrong one on a 200-row master reads as data loss. */}
                <div className="clm-empty-title">{search ? 'No matching clause types' : 'No clause types yet'}</div>
                <div className="clm-empty-sub">
                  {search ? 'No results match the current search.' : 'Click + Add Clause Type to create the first record.'}
                </div>
              </div>
            )}
            {/* Shown when empty too (QA #47): the footer is part of the card, and without it an empty list was a bare box with nothing at the bottom. */}
            {booted && (
              <WorklistPager total={total} page={safePage} pageSize={rpp} onPage={setPage} onPageSize={(n) => { autoFitRef.current = false; setRpp(n); setPage(1); }} />
            )}
          </div>
      </div>

      {modalOpen && <ClauseTypeModal title={editing ? 'Edit Clause Type' : 'Add Clause Type'} code={editing?.code ?? nextSeqCode(topCodeRef.current, 'CLT')} isEdit={!!editing} initialName={editing?.name ?? ''} onClose={() => { setModalOpen(false); setEditing(null); }} onSave={(name) => onSave({ name, description: '' }, editing?.id)} />}
      {pendingDelete && createPortal(<DeleteConf title="Delete clause type?" sub={`${pendingDelete.name} (${pendingDelete.code}) will be removed.`} onCancel={() => setPendingDelete(null)} onConfirm={onDelete} />, document.body)}
    </div>
  );
}

function LibraryPane({ types, reloadKey, reload, onBooted }: { types: ClType[]; reloadKey: number; reload: () => void; onBooted: () => void }) {
  const toast = useToast();
  const { rows, total, loading, booted, search, setSearch, page, setPage, rpp, setRpp } =
    usePagedList<ClLib>(CLAUSE_LIBRARY_URL, reloadKey);
  useEffect(() => { if (booted) onBooted(); }, [booted, onBooted]);
  const [editing, setEditing] = useState<ClLib | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<ClLib | null>(null);

  /* `rows` IS the page — the endpoint sorts, searches and slices. */
  const slice      = rows;
  // See the note in TypesPane — one `loading` split by what is already on screen.
  /* Skeleton rows on every load (search, page, after a save or delete), not a half-faded table. */ const firstLoad  = loading;
  const isEmpty    = booted && !loading && rows.length === 0;
  const start      = (page - 1) * rpp;
  const safePage   = page;
  const autoFitRef = useRef(true);
  const scrollRef  = useRef<HTMLDivElement | null>(null);
  const fillH      = useAutoFitRows(scrollRef, autoFitRef, setRpp, [total], CLAUSE_LIBRARY_URL);

  /* Code preview for the Add modal — page 1 carries the highest codes because
     the list is newest-first. See the note in TypesPane. */
  const topCodeRef = useRef<string[]>([]);
  useEffect(() => {
    if (page === 1 && rows.length) topCodeRef.current = rows.map(r => r.code);
  }, [page, rows]);

  // Auto-fit lives in useAutoFitRows() above — both tabs share it so they
  // cannot drift apart on the row height or the floor.

  const onSave = async (form: Omit<ClLib, 'id'|'code'>, id?: number) => {
    try {
      if (id) await api.put(`/clm/clause-library/${id}`, form);
      else    await api.post('/clm/clause-library', form);
      toast.success(id ? 'Updated' : 'Added', form.name);
      setModalOpen(false); setEditing(null); reload();
    } catch (e: any) {
      toast.error('Save failed', e?.response?.data?.message ?? 'Could not save');
      throw e;   // let the modal surface field-level (422) errors inline
    }
  };
  const onDelete = async () => {
    if (!pendingDelete) return;
    try { await api.delete(`/clm/clause-library/${pendingDelete.id}`); toast.success('Deleted', pendingDelete.name); setPendingDelete(null); reload(); }
    catch (e: any) {
      toast.error('Delete failed', e?.response?.data?.message ?? 'Could not delete');
      // 409 = it became used since the list loaded: close the popup and refresh so the lock shows.
      if (e?.response?.status === 409) { setPendingDelete(null); reload(); }
    }
  };

  const typeBadge = (t: string) => {
    const m: Record<string, string> = {
      'Core Legal': 'clm-badge-teal', 'Commercial': 'clm-badge-emerald', 'Financial': 'clm-badge-amber',
      'Risk': 'clm-badge-red', 'Regulatory': 'clm-badge-violet', 'Operational': 'clm-badge-emerald',
      'IP & Confidentiality': 'clm-badge-pink', 'Dispute & Arbitration': 'clm-badge-orange',
    };
    return m[t] ?? 'clm-badge-slate';
  };

  return (
    <div className="clm-page-card">
      <div className="clm-tabs-bar" style={{ justifyContent: 'space-between' }}>
        <ClmSubHead title="Clause Library" count={total}
          sub="Reusable legal clauses that agreement generation draws from." />
        <div className="clm-search clm-search-grow">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
          <input autoComplete="off" type="text" placeholder="Search clause library…" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} />
          <SearchClear show={search} onClear={() => { setSearch(''); setPage(1); }} />
        </div>
        <button className="clm-add-btn" onClick={() => { setEditing(null); setModalOpen(true); }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.6"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          Add Clause
        </button>
      </div>

      <div className="clm-tab-body has-data">
          <div className={`clm-table-wrap clm-table-fill ${isEmpty ? 'clm-fill-empty' : ''}`} ref={scrollRef} style={{ minHeight: fillH, maxHeight: fillH }}>
            {/* Dim the rows, not the pager — the pager is how you leave a page
                you are already waiting on, so it stays solid and clickable. */}
            <div className="clm-tscroll"><table className="clm-table">
              <thead><tr>
                <th style={{ width: 52, textAlign: 'center' }}>SR. NO</th>
                <th style={{ width: 110, textAlign: 'center' }}>CLAUSE ID</th>
                <th style={{ width: 170, textAlign: 'center' }}>CLAUSE TYPE</th>
                <th>CLAUSE NAME</th>
                <th style={{ width: 90, textAlign: 'center' }}>ACTIONS</th>
              </tr></thead>
              <tbody>
                {firstLoad && <ShimmerTableRows rows={rpp} cols={5} cellClassName="clm-skel-cell" keyPrefix="clm-lib-shim" />}
                {!firstLoad && rows.map((r, i) => (
                  <tr key={r.id}>
                    <td className="clm-td-num">{start + i + 1}</td>
                    <td style={{ textAlign: 'center' }}><span className="clm-code-pill">{r.code}</span></td>
                    {/* The badge stops at the column's edge with an ellipsis. A
                        30-character cut made it wider than its 170px column, so it
                        ran under the Clause Name beside it. */}
                    <td style={{ textAlign: 'center' }}>
                      <Tooltip label={r.clause_type} disabled={r.clause_type.length <= 22}>
                        <span className={`clm-badge ${typeBadge(r.clause_type)}`} style={{ display: 'inline-block', maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', verticalAlign: 'middle' }}>{r.clause_type}</span>
                      </Tooltip>
                    </td>
                    {/* Fills the column, then ellipsis (QA #50) - see Clause Types. */}
                    <TruncCell value={r.name} />
                    <td style={{ textAlign: 'center' }}>
                      <div className="clm-actions">
                        <Tooltip label="Edit"><button className="clm-act clm-act-edit" aria-label="Edit" onClick={() => { setEditing(r); setModalOpen(true); }}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></svg></button></Tooltip>
                        {(() => {
                          // A clause inserted into a CTC agreement, Agreement Library, T&C or Trade Document
                          // can't be deleted (best-effort match, see libraryIndex). Guard mirrors clause types.
                          const used = (r.in_use ?? 0) > 0;
                          return (
                            <Tooltip label={used ? "Used in a CTC agreement, Agreement Library, Terms and Conditions or Trade Document — can't delete." : 'Delete'}>
                              <button className="clm-act clm-act-del" aria-label="Delete" disabled={used} style={used ? { opacity: .4, cursor: 'not-allowed' } : undefined} onClick={() => { if (used) return; setPendingDelete(r); }}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg></button>
                            </Tooltip>
                          );
                        })()}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            {isEmpty && (
              <div className="clm-empty" style={{ flex: 1 }}>
                <div className="clm-empty-ico">{ICO.bCl}</div>
                <div className="clm-empty-title">{search ? 'No matching clauses' : 'No clauses yet'}</div>
                <div className="clm-empty-sub">
                  {search ? 'No results match the current search.' : 'Click + Add Clause to create the first record.'}
                </div>
              </div>
            )}
            {/* Shown when empty too (QA #47): the footer is part of the card, and without it an empty list was a bare box with nothing at the bottom. */}
            {booted && (
              <WorklistPager total={total} page={safePage} pageSize={rpp} onPage={setPage} onPageSize={(n) => { autoFitRef.current = false; setRpp(n); setPage(1); }} />
            )}
          </div>
      </div>

      {modalOpen && <ClauseLibModal existing={editing} types={types} nextCode={nextSeqCode(topCodeRef.current, 'CL')} onTypeCreated={reload} onClose={() => { setModalOpen(false); setEditing(null); }} onSave={(f) => onSave(f, editing?.id)} />}
      {pendingDelete && createPortal(<DeleteConf title="Delete clause?" sub={`${pendingDelete.name} (${pendingDelete.code}) will be removed.`} onCancel={() => setPendingDelete(null)} onConfirm={onDelete} />, document.body)}
    </div>
  );
}

/* Memoized contenteditable rich editor for the clause modal — same
 * pattern as the T&C editor (React.memo isolates the DOM from parent
 * re-renders so manual innerHTML mutations are never wiped). */
const ClauseRichEditor = memo(forwardRef<HTMLDivElement, { initialHTML: string; onInput?: () => void }>(
  function ClauseRichEditor({ initialHTML, onInput }, ref) {
    const inited = useRef(false);
    return (
      <div
        ref={(node) => {
          if (typeof ref === 'function') ref(node);
          else if (ref) (ref as { current: HTMLDivElement | null }).current = node;
          if (node && !inited.current) {
            node.innerHTML = initialHTML;
            inited.current = true;
          }
        }}
        className="clm-editor-body"
        contentEditable
        suppressContentEditableWarning
        onInput={onInput}
        data-placeholder="Write the clause text here…"
      />
    );
  }
));

function ClauseLibModal(props: {
  existing:        ClLib | null;
  types:           ClType[];
  nextCode:        string;
  onTypeCreated:   () => void | Promise<void>;
  onClose:         () => void;
  onSave:          (f: Omit<ClLib, 'id'|'code'>) => void;
}) {
  const { existing, types, nextCode, onTypeCreated, onClose, onSave } = props;
  const toast = useToast();
  const isEdit = !!existing;
  useBodyScrollLock();

  /* Form fields. Per the design brief, party + status are dropped from
   * the visible form — we still send them in the payload (defaults) so
   * the backend contract stays compatible. */
  const [type, setType] = useState(existing?.clause_type ?? '');
  const [name, setName] = useState(existing?.name ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  /* Inner type-add modal toggle. */
  const [showTypeAdd, setShowTypeAdd] = useState(false);

  /* Rich text editor — DOM owns the content, read on save. */
  const editorRef     = useRef<HTMLDivElement | null>(null);
  const initialContent = existing?.content ?? '';

  /* Last caret position inside the editor.
   *
   * `document.execCommand` acts on the CURRENT selection. Clicking a toolbar
   * control moves focus out of the contentEditable and collapses that
   * selection, so by the time the handler ran there was nothing to format —
   * which is why the entire strip did nothing. Calling focus() first was not
   * enough: it restores focus but not the range the user had highlighted.
   *
   * Two halves, the same pair ClmRichTextToolbar uses:
   *  - the bar suppresses mousedown, so a BUTTON never takes focus and the
   *    selection is still live when execCommand runs;
   *  - the two native <select>s must take focus to open their dropdown, so
   *    they are exempt from that and their range is restored from here
   *    instead. */
  const savedRange = useRef<Range | null>(null);
  useEffect(() => {
    const remember = () => {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const r = sel.getRangeAt(0);
      if (editorRef.current?.contains(r.commonAncestorContainer)) savedRange.current = r.cloneRange();
    };
    document.addEventListener('selectionchange', remember);
    return () => document.removeEventListener('selectionchange', remember);
  }, []);

  /* Put the caret back where the user left it, then run `cmds`.
   *
   * Shared by fmt() and clearFormatting(): both need the original range live
   * before execCommand fires, and clearFormatting needs to issue SEVERAL
   * commands against that one range — restoring per command would re-apply
   * the stale saved range on top of what the previous command just changed. */
  const withSelection = (cmds: () => void) => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    // Only reinstate when focus actually left the editor (the <select> path) —
    // overwriting a live selection would drop a range the user just made.
    if (savedRange.current && sel && !el.contains(sel.anchorNode)) {
      sel.removeAllRanges();
      sel.addRange(savedRange.current);
    }
    cmds();
    // Typing is not the only way content appears — formatting counts too, so
    // clear a standing "content required" error the same way onInput does.
    setErrors(p => (p.content ? { ...p, content: '' } : p));
  };

  const fmt = (cmd: string, val?: string) =>
    withSelection(() => { document.execCommand(cmd, false, val); });

  /* Clear formatting.
   *
   * `removeFormat` alone is not enough — it strips INLINE marks only (bold,
   * italic, colour, font size). Headings, quotes, lists and links are block
   * or anchor level and survive it untouched, so a plain removeFormat button
   * appears to do nothing on exactly the content people reach for it with.
   *
   * So: drop any list the selection sits in (toggling the command off is the
   * only way execCommand unwraps an <ul>/<ol>), strip inline marks, remove
   * anchors, then force the block back to a plain <p> to undo headings and
   * blockquotes. Order matters — formatBlock last, or the list toggle would
   * re-wrap the paragraph it just produced. */
  const clearFormatting = () => withSelection(() => {
    if (document.queryCommandState('insertUnorderedList')) document.execCommand('insertUnorderedList');
    if (document.queryCommandState('insertOrderedList'))   document.execCommand('insertOrderedList');
    document.execCommand('removeFormat');
    document.execCommand('unlink');
    document.execCommand('formatBlock', false, '<p>');
  });

  const handleSave = async () => {
    const next: Record<string, string> = {};
    if (!type.trim()) next.type = 'Clause type is required';
    if (!name.trim()) next.name = 'Clause name is required';
    else if (name.trim().length > 255) next.name = 'Name must not be greater than 255 characters';
    // Reject a blank editor — strip tags / non-breaking spaces so an empty
    // <p>, <br>, or whitespace-only body doesn't count as content.
    const contentText = (editorRef.current?.textContent ?? '').replace(/ /g, ' ').trim();
    if (!contentText) next.content = 'Clause content is required';
    setErrors(next);
    if (Object.keys(next).length) return;
    setSaving(true);
    try {
      const content = editorRef.current?.innerHTML?.trim() || null;
      await Promise.resolve(onSave({
        clause_type: type.trim(),
        name: name.trim(),
        party: existing?.party ?? '',
        clause_status: existing?.clause_status ?? 'Active',
        content: content === '<br>' ? null : content,
      }));
    } catch (e: any) {
      const apiErrors = e?.response?.data?.errors;
      if (apiErrors) setErrors(p => ({ ...p, ...Object.fromEntries(Object.entries(apiErrors).map(([k, v]: [string, any]) => [k, Array.isArray(v) ? v[0] : String(v)])) }));
    } finally { setSaving(false); }
  };

  return createPortal((
    <>
    <div className="clm-modal-bd">
      <div className="clm-modal clm-modal-xwide">
        {/* Blocks the whole card while the save is in flight — the clause type,
            name and rich-text body stayed editable mid-request, so edits made
            after submitting were never sent and the stored clause no longer
            matched the form. Same guard the other CLM masters already use
            (ClmKycPage, ClmSegmentPage, ClmAuthorityPage …); the buttons keep
            their own `disabled` as the real lock. */}
        {saving && <div className="clm-saving-veil" aria-hidden />}
        {/* ── HEADER ── */}
        <div className="clm-modal-head">
          <div className="clm-modal-head-left">
            <div className="clm-modal-head-ico"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg></div>
            <div>
              <div className="clm-modal-head-eyebrow">Clause Library</div>
              <div className="clm-modal-head-title">{isEdit ? 'Edit Clause' : 'Add New Clause'}</div>
              <div className="clm-modal-head-sub">Define a reusable clause for CLM workflows.</div>
            </div>
          </div>
          <div className="clm-modal-head-right">
            <div className="clm-modal-id-badge">
              <div className="clm-modal-id-label">Clause ID</div>
              <div className="clm-modal-id-val">{isEdit ? existing!.code : nextCode}</div>
            </div>
            {/* Locked too — dismissing mid-save leaves the user unsure whether
                the clause was stored, and a retry then creates a duplicate. */}
            <button className="clm-modal-close" onClick={onClose} disabled={saving} aria-label="Close">✕</button>
          </div>
        </div>

        {/* ── BODY ── */}
        <div className="clm-modal-body">
          {/* Top row — Type + Name */}
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 14 }}>
            <div className="clm-field">
              <label className="clm-field-label">Clause Type <span className="clm-req">*</span></label>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <MasterSelect
                    value={type}
                    invalid={!!errors.type}
                    placeholder="— Select Clause Type —"
                    options={[
                      ...types.map(t => ({ value: t.name, label: `${t.code} - ${t.name}`, selectedLabel: t.name, fullLabel: `${t.code} - ${t.name}` })),
                      ...(type && !types.find(t => t.name === type) ? [{ value: type, label: type }] : []),
                    ]}
                    onChange={(v) => { setType(v); setErrors(p => ({ ...p, type: '' })); }}
                  />
                </div>
                <button type="button" className="clm-inline-add" title="Add new clause type" onClick={() => setShowTypeAdd(true)}>+</button>
              </div>
              {errors.type && <div className="clm-err">{errors.type}</div>}
            </div>
            <div className="clm-field">
              <label className="clm-field-label">Clause Name <span className="clm-req">*</span></label>
              <input
                className={`clm-input ${errors.name ? 'clm-input-err' : ''}`}
                placeholder="e.g. Force Majeure, Payment Terms — 30 Days"
                maxLength={255}
                value={name}
                onChange={e => { setName(capitalizeFirst(e.target.value)); setErrors(p => ({ ...p, name: '' })); }}
              />
              {errors.name && <div className="clm-err">{errors.name}</div>}
            </div>
          </div>

          {/* Rich text editor — no Upload Word / Placeholder buttons
              per the design brief (clauses are simpler than T&Cs). */}
          <div className="clm-editor-card">
            <div className="clm-editor-head">
              <div className="clm-editor-head-left">
                <div className="clm-editor-head-ico"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg></div>
                <span className="clm-editor-head-label">Clause Content</span>
              </div>
            </div>
            {/* Simplified toolbar — only the buttons shown in the design:
                font size, paragraph style, B/I/U/S, align L/C, lists,
                undo/redo, clear formatting. */}
            {/* Suppressed on the bar, not per button, so dividers and padding
                are covered too. <select> is exempt — a native dropdown cannot
                open without focus; fmt() restores its range instead. */}
            <div className="clm-editor-toolbar" onMouseDown={e => { if (!(e.target as HTMLElement).closest('select')) e.preventDefault(); }}>
              <select className="clm-editor-tb-sel" defaultValue="3" onChange={e => { fmt('fontSize', e.target.value); e.target.value = '3'; }} title="Font size">
                <option value="1">8</option><option value="2">10</option><option value="3">12</option><option value="4">14</option><option value="5">18</option><option value="6">24</option><option value="7">32</option>
              </select>
              <select className="clm-editor-tb-sel" defaultValue="p" onChange={e => { fmt('formatBlock', e.target.value); e.target.value = 'p'; }} title="Paragraph style">
                <option value="p">Paragraph</option><option value="h1">Heading 1</option><option value="h2">Heading 2</option><option value="h3">Heading 3</option><option value="h4">Heading 4</option><option value="blockquote">Quote</option>
              </select>
              <span className="clm-editor-tb-divider" />
              <button type="button" className="clm-editor-tb-btn b" title="Bold" onClick={() => fmt('bold')}>B</button>
              <button type="button" className="clm-editor-tb-btn i" title="Italic" onClick={() => fmt('italic')}>I</button>
              <button type="button" className="clm-editor-tb-btn u" title="Underline" onClick={() => fmt('underline')}>U</button>
              <button type="button" className="clm-editor-tb-btn s" title="Strikethrough" onClick={() => fmt('strikeThrough')}>S</button>
              <span className="clm-editor-tb-divider" />
              <button type="button" className="clm-editor-tb-btn" title="Align left" onClick={() => fmt('justifyLeft')}><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="15" y2="12"/><line x1="3" y1="18" x2="18" y2="18"/></svg></button>
              <button type="button" className="clm-editor-tb-btn" title="Align center" onClick={() => fmt('justifyCenter')}><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="6" y1="12" x2="18" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/></svg></button>
              <span className="clm-editor-tb-divider" />
              <button type="button" className="clm-editor-tb-btn" title="Bullet list" onClick={() => fmt('insertUnorderedList')} style={{ fontSize: 15 }}>•≡</button>
              <button type="button" className="clm-editor-tb-btn" title="Numbered list" onClick={() => fmt('insertOrderedList')} style={{ fontWeight: 700 }}>1≡</button>
              <span className="clm-editor-tb-divider" />
              <button type="button" className="clm-editor-tb-btn" title="Undo" onClick={() => fmt('undo')}><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg></button>
              <button type="button" className="clm-editor-tb-btn" title="Redo" onClick={() => fmt('redo')}><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 14 20 9 15 4"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/></svg></button>
              <span className="clm-editor-tb-divider" />
              {/* Clear formatting. Filled icon (the standard "format clear" T
                  with a strike) rather than the stroked outlines above — it is
                  the glyph users recognise for this action, and a stroked
                  version of it is unreadable at 12px. */}
              <button type="button" className="clm-editor-tb-btn" title="Clear formatting" onClick={clearFormatting}><svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.27 5 2 6.27l6.97 6.97L6.5 19h3l1.57-3.66L16.73 21 18 19.73 3.55 5.27 3.27 5ZM6 5v.18L8.82 8h2.4l-.72 1.68 2.1 2.1L14.21 8H20V5H6Z"/></svg></button>
            </div>
            <ClauseRichEditor ref={editorRef} initialHTML={initialContent} onInput={() => setErrors(p => (p.content ? { ...p, content: '' } : p))} />
            <div className="clm-editor-foot">
              <div className="clm-editor-foot-hint">
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#0891b2" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ opacity: .5 }}><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                Placeholders auto-fill on clause insertion
              </div>
              <span className="clm-editor-foot-ph">{'{{PLACEHOLDER}}'}</span>
            </div>
          </div>
          {errors.content && <div className="clm-err" style={{ marginTop: 6 }}>{errors.content}</div>}
        </div>

        {/* ── FOOTER ── */}
        <div className="clm-modal-foot">
          <button className="clm-btn-cancel" onClick={onClose} disabled={saving}>Cancel</button>
          <button className="clm-btn-save" onClick={() => void handleSave()} disabled={saving}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.5"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
            {saving ? 'Saving…' : (isEdit ? 'Update Clause' : 'Save Clause')}
          </button>
        </div>
      </div>
    </div>

    {showTypeAdd && (
      <ClauseTypeModal
        title="Add Clause Type"
        code={`CLT-${String(types.length + 1).padStart(3, '0')}`}
        isEdit={false}
        initialName=""
        onClose={() => setShowTypeAdd(false)}
        onSave={async (newName) => {
          try {
            await api.post('/clm/clause-types', { name: newName, description: '' });
            toast.success('Added', newName);
            await Promise.resolve(onTypeCreated());
            setType(newName);
            setErrors(p => ({ ...p, type: '' }));
            setShowTypeAdd(false);
          } catch (e: any) {
            // Only toast when there's no field-level message; the Clause Type
            // modal shows those inline below the input (CBC-446 — no duplicate).
            const inlineMsg = e?.response?.data?.errors?.name?.[0] ?? e?.response?.data?.message;
            if (!inlineMsg) toast.error('Save failed', 'Could not save clause type');
            throw e;   // let the Clause Type modal surface the error below its field
          }
        }}
      />
    )}
    </>
  ), document.body);
}

/* Clause Type modal — single name field, replaces the previous
 * SimpleDescModal usage (description is dropped from the form and
 * always saved as empty string to keep the backend contract). */
function ClauseTypeModal(props: {
  title: string;
  code: string;
  isEdit: boolean;
  initialName: string;
  onClose: () => void;
  onSave: (name: string) => void;
}) {
  const { title, code, isEdit, onClose, onSave } = props;
  useBodyScrollLock();
  const [name, setName] = useState(props.initialName);
  const [err,  setErr]  = useState('');
  const [saving, setSaving] = useState(false);

  const handle = async () => {
    const v = name.trim();
    if (!v) { setErr('Clause type name is required'); return; }
    if (v.length > 255) { setErr('Name must not be greater than 255 characters'); return; }
    setSaving(true);
    try { await Promise.resolve(onSave(v)); }
    catch (e: any) {
      const apiErr = e?.response?.data?.errors?.name?.[0] ?? e?.response?.data?.message;
      if (apiErr) setErr(apiErr);
    }
    finally { setSaving(false); }
  };

  return createPortal((
    <div className="clm-modal-bd">
      <div className="clm-modal">
        {/* Same in-flight blocker as the Clause modal above. */}
        {saving && <div className="clm-saving-veil" aria-hidden />}
        <div className="clm-modal-head">
          <div className="clm-modal-head-left">
            <div className="clm-modal-head-ico"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg></div>
            <div>
              <div className="clm-modal-head-title">{title}</div>
              <div className="clm-modal-head-sub">Define a clause type for the Clause Library.</div>
            </div>
          </div>
          <button className="clm-modal-close" onClick={onClose} disabled={saving} aria-label="Close">✕</button>
        </div>
        <div className="clm-modal-body">
          <div className="clm-autocode">
            <div className="clm-autocode-ico"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg></div>
            <div className="clm-autocode-text">
              <div className="clm-autocode-label">Auto Generated</div>
              <div className="clm-autocode-val">{code}</div>
            </div>
          </div>
          <div className="clm-field">
            <label className="clm-field-label">Clause Type Name <span className="clm-req">*</span></label>
            <input
              className={`clm-input ${err ? 'clm-input-err' : ''}`}
              /* Adding, yes — the field is empty and typing is the only thing
                 to do. Editing, no: the field already holds a name, and a
                 caret dropped into it makes an existing record look like it is
                 mid-edit before the reader has even read it (QA #19). */
              autoFocus={!isEdit}
              maxLength={100}
              value={name}
              onChange={e => { setName(capitalizeFirst(e.target.value)); setErr(''); }}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void handle(); } }}
              placeholder="e.g. Core Legal, Financial, Risk"
            />
            {err && <div className="clm-err">{err}</div>}
          </div>
        </div>
        <div className="clm-modal-foot">
          <button className="clm-btn-cancel" onClick={onClose} disabled={saving}>Cancel</button>
          <button className="clm-btn-save" onClick={() => void handle()} disabled={saving}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.5"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
            {saving ? 'Saving…' : (isEdit ? 'Update Type' : 'Save Type')}
          </button>
        </div>
      </div>
    </div>
  ), document.body);
}
