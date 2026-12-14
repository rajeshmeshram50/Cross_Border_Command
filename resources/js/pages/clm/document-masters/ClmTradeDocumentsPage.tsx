import { useCallback, useEffect, useRef, useState } from 'react';
import WorklistPager from "../../../components/ui/WorklistPager";
import { createPortal } from 'react-dom';
import api from '../../../api';
import { ShimmerClmMaster } from '../../../components/ui/Shimmer';
import { useToast } from '../../../contexts/ToastContext';
import { CLM_CSS, usePagedList, useAutoFitRows } from '../shared/clmShared';

/* Named once so each list and its row-fitting agree on the key the fitted
   page size is remembered under — a mismatch would quietly cost the extra
   fetch the memory exists to avoid. */
const TD_NAMES_URL   = '/clm/trade-doc-names';
const TD_LIBRARY_URL = '/clm/trade-doc-library';
import { ClmPageHeader, ClmBrefBox, ClmSubHead, ICO } from '../shared/ClmPageShell';
import { ClmSkeletonRows, DeleteConf, SimpleNameModal, TruncCell, PopName } from '../shared/clmCommon';
import Tooltip from '../../../components/ui/Tooltip';
import ClmTradeDocumentDraftModal from './ClmTradeDocumentDraftModal';
import { saveApiBlob } from '../../../utils/downloadFile';
import SearchClear from '../../../components/ui/SearchClear';
import useDismissPopover from '../shared/useDismissPopover';
import { PARTY_LABELS } from './tradeDocParty';

/* Central CLM → Trade Documents Master (two tabs: List + Library). */

type TdName = { id: number; code: string; name: string; in_use?: number };
type TdLib  = { id: number; code: string; name: string; title: string; doc_type: string; purpose: string; party: string; regulatory?: 'highly'|'less'; segment?: string | null; file_path: string | null; content: string | null; is_signed?: boolean };
type Seg    = { id: number; name: string; regulatory_status: 'highly' | 'less' };

/* The Applicable-Party field stores internal values ("Buyer", "Supplier-Trackable")
   but the form picks by label ("Customer", "Trackable Services"). PARTY_LABELS
   (tradeDocParty.ts) maps stored values back so the column shows what was selected. */
const LIST_VIEW = { view: 'list' } as const;

const partyLabels = (party: string): string[] =>
  (party ?? '').split(',').map(s => s.trim()).filter(Boolean).map(v => PARTY_LABELS[v] ?? v);

/* Lowest point a row popover may reach: the bottom of the table card (its pager
   footer), or the window if that is higher. Going over the footer is fine; going
   below the card is not. */
const popBottom = (el: Element): number => {
  const card = el.closest('.clm-tab-body');
  const cardBottom = card ? card.getBoundingClientRect().bottom : window.innerHeight;
  return Math.min(window.innerHeight - 4, cardBottom);
};

export default function ClmTradeDocumentsPage() {
  const toast = useToast();
  const [tab, setTab]           = useState<'list'|'lib'>('list');
  const [names, setNames]       = useState<TdName[]>([]);
  const [segments, setSegments] = useState<Seg[]>([]);
  const [paneBooted, setPaneBooted] = useState(false);
  const onPaneBooted = useCallback(() => setPaneBooted(true), []);
  const [libRefsWanted, setLibRefsWanted] = useState(false);
  useEffect(() => { if (tab === 'lib') setLibRefsWanted(true); }, [tab]);

  /* The two LISTS are no longer fetched here — each pane asks the server for
     its own page. `/clm/trade-doc-library` unpaged was 788 KB for 100 rows,
     because every row carried its drafted `content` plus header/footer config
     (~8 KB each) that the list never renders.
     What stays here is what the FORMS need: the full name list and the segment
     list, both pickers that genuinely want every option. */
  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => setReloadKey(k => k + 1);

  useEffect(() => {
    if (!libRefsWanted) return;
    Promise.all([
      api.get<{ status: boolean; data: TdName[] }>('/clm/trade-doc-names'),
      // Segments drive the Step-1 Segment Regulatory Status selector in the
      // draft modal (same source the Agreement wizard uses).
      /* lite=1 — see the note on ClmTncPage. Seg here is name +
         regulatory_status only; in_use on this page is a trade-doc name's. */
      api.get<{ status: boolean; data: Seg[] }>('/clm/segments', { params: { lite: 1 } }).catch(() => ({ data: { data: [] } })),
    ]).then(([n, s]) => { setNames(n.data.data ?? []); setSegments((s.data as { data?: Seg[] }).data ?? []); })
      .catch(() => toast.error('Load failed', 'Could not load trade documents'));
  }, [reloadKey, libRefsWanted]); // eslint-disable-line react-hooks/exhaustive-deps

  const pillSwitcher = (
    <div className="clm-pill-group">
      <button className={`clm-pill ${tab === 'list' ? 'active' : ''}`} onClick={() => setTab('list')}>
        <span className="clm-pill-ico"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg></span>
        Trade Document Type
      </button>
      <button className={`clm-pill ${tab === 'lib' ? 'active' : ''}`} onClick={() => setTab('lib')}>
        <span className="clm-pill-ico"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg></span>
        Trade Document Library
      </button>
    </div>
  );

  return (
    <div className="clm-root">
      <style>{CLM_CSS}</style>
      {!paneBooted && <ShimmerClmMaster cols={4} twoTab />}

      <ClmPageHeader
        icon={ICO.hTd}
        title="Trade Documents Master"
        sub="Manage trade declarations, undertakings, and reusable document templates."
        rightSlot={pillSwitcher}
      />

      <ClmBrefBox
        icon={ICO.bTrade}
        label="Trade Documents Master"
        sub="Manage reusable trade document templates and declaration structures."
        steps={[
          { n: '01', title: 'Create Document Name', desc: 'Add declaration and undertaking document names.', icon: ICO.doc },
          { n: '02', title: 'Create Draft Template', desc: 'Create reusable draft document content.',         icon: ICO.edit },
          { n: '03', title: 'Set Applies To',        desc: 'Define customer, consignee, and supplier applicability.', icon: ICO.users },
          { n: '04', title: 'Insert Placeholders',   desc: 'Configure dynamic document placeholders.',        icon: ICO.zap },
          { n: '05', title: 'Enable Usage',          desc: 'Use trade docs across CLM workflows.',             icon: ICO.check },
        ]}
      />

      {tab === 'list'
        ? <NamesPane reloadKey={reloadKey} reload={reload} onBooted={onPaneBooted} />
        : <LibraryPane names={names} segments={segments} reloadKey={reloadKey} reload={reload} onBooted={onPaneBooted} />}
    </div>
  );
}

/* ─── Names sub-tab ─── */

function NamesPane({ reloadKey, reload, onBooted }: { reloadKey: number; reload: () => void; onBooted: () => void }) {
  const toast = useToast();
  const { rows, total, loading, booted, search, setSearch, page, setPage, rpp, setRpp } =
    usePagedList<TdName>(TD_NAMES_URL, reloadKey);
  useEffect(() => { if (booted) onBooted(); }, [booted, onBooted]);
  const [editing, setEditing] = useState<TdName | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<TdName | null>(null);

  /* `rows` IS the page — sorted, searched and sliced by the endpoint. */
  const slice      = rows;
  const start      = (page - 1) * rpp;
  const safePage   = page;
  // Auto-fit rows to the viewport by default; once the user picks a value from
  // the "Rows per page" dropdown we respect their choice.
  const autoFitRef = useRef(true);
  const scrollRef  = useRef<HTMLDivElement | null>(null);
  const fillH      = useAutoFitRows(scrollRef, autoFitRef, setRpp, [total], TD_NAMES_URL);
  /* booted, not !loading: a search reload keeps the last answer on screen (dimmed) instead of the table blanking and jumping. */ const isEmpty    = booted && !loading && slice.length === 0;

  const onSave = async (name: string, id?: number) => {
    try {
      if (id) await api.put(`/clm/trade-doc-names/${id}`, { name });
      else    await api.post('/clm/trade-doc-names', { name });
      toast.success(id ? 'Updated' : 'Added', name);
      setModalOpen(false); setEditing(null); reload();
    } catch (e: any) { toast.error('Save failed', e?.response?.data?.message ?? 'Could not save'); }
  };
  const onDelete = async () => {
    if (!pendingDelete) return;
    try { await api.delete(`/clm/trade-doc-names/${pendingDelete.id}`); toast.success('Deleted', pendingDelete.name); setPendingDelete(null); reload(); }
    catch (e: any) { toast.error('Delete failed', e?.response?.data?.message ?? 'Could not delete'); }
  };

  return (
    <div className="clm-page-card">
      {/* The count opens the toolbar, as it does on Authority, KYC, DD, QC and
          Trade Licences. Without it this bar held only a search and an Add
          button, both pushed right, and the whole left half of the card read as
          a blank band. */}
      <div className="clm-tabs-bar" style={{ justifyContent: 'space-between' }}>
        <ClmSubHead title="Trade Document Types" count={total}
          sub="The kinds of declaration and undertaking templates are written against." />
        <div className="clm-search clm-search-grow">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
          <input autoComplete="off" type="text" placeholder="Search trade document types…" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} />
          <SearchClear show={search} onClear={() => { setSearch(''); setPage(1); }} />
        </div>
        <button className="clm-add-btn" onClick={() => { setEditing(null); setModalOpen(true); }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.6"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          Add Trade Document Type
        </button>
      </div>

      <div className="clm-tab-body has-data">
          <div className={`clm-table-wrap clm-table-fill ${isEmpty ? 'clm-fill-empty' : ''}`} ref={scrollRef} style={{ minHeight: fillH, maxHeight: fillH }}>
            <div className="clm-tscroll"><table className="clm-table">
              <thead><tr>
                <th style={{ width: 52, textAlign: 'center' }}>SR. NO</th>
                <th style={{ width: 130, textAlign: 'center' }}>DOC NAME ID</th>
                <th>TRADE DOCUMENT NAME</th>
                <th style={{ width: 90, textAlign: 'center' }}>ACTIONS</th>
              </tr></thead>
              <tbody>
                {loading && <ClmSkeletonRows cols={4} />}
                {booted && !loading && slice.map((r, i) => (
                  <tr key={r.id}>
                    <td className="clm-td-num">{start + i + 1}</td>
                    <td style={{ textAlign: 'center' }}><span className="clm-code-pill">{r.code}</span></td>
                    <TruncCell value={r.name} />
                    <td style={{ textAlign: 'center' }}>
                      <div className="clm-actions">
                        {(() => {
                          // A trade document type used by Library drafts can't be edited
                          // OR deleted — the library references it by name, so renaming
                          // would orphan those drafts and deleting would break them.
                          // Only fresh (unused) types are editable/deletable (QA #43).
                          const used = (r.in_use ?? 0) > 0;
                          const usedMsg = (verb: string) => `Used by ${r.in_use} draft${r.in_use === 1 ? '' : 's'} in the Trade Document Library — can't ${verb}. Remove or reassign ${r.in_use === 1 ? 'it' : 'them'} first.`;
                          return (
                            <>
                              <Tooltip label={used ? usedMsg('edit') : 'Edit'}>
                                <button
                                  className="clm-act clm-act-edit"
                                  disabled={used}
                                  style={used ? { opacity: .4, cursor: 'not-allowed' } : undefined}
                                  onClick={() => { if (used) return; setEditing(r); setModalOpen(true); }}
                                ><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></svg></button>
                              </Tooltip>
                              <Tooltip label={used ? usedMsg('delete') : 'Delete'}>
                                <button
                                  className="clm-act clm-act-del"
                                  aria-label="Delete"
                                  disabled={used}
                                  style={used ? { opacity: .4, cursor: 'not-allowed' } : undefined}
                                  onClick={() => { if (used) return; setPendingDelete(r); }}
                                ><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg></button>
                              </Tooltip>
                            </>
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
                <div className="clm-empty-ico">{ICO.bTrade}</div>
                <div className="clm-empty-title">{search ? 'No matching trade document types' : 'No trade document types yet'}</div>
                <div className="clm-empty-sub">{search ? 'No results match the current search.' : 'Click + Add Trade Document Type to create the first record.'}</div>
              </div>
            )}
            {booted && (
              <WorklistPager total={total} page={safePage} pageSize={rpp} onPage={setPage} onPageSize={(n) => { autoFitRef.current = false; setRpp(n); setPage(1); }} />
            )}
          </div>
      </div>

      {modalOpen && <SimpleNameModal title={editing ? 'Edit Trade Document Type' : 'Add Trade Document Type'} placeholder="e.g. Bill of Lading, Commercial Invoice" code={editing?.code ?? `TDN-${String(rows.length + 1).padStart(3, '0')}`} isEdit={!!editing} initial={editing?.name ?? ''} onClose={() => { setModalOpen(false); setEditing(null); }} onSave={(name) => onSave(name, editing?.id)} />}
      {pendingDelete && createPortal(<DeleteConf title="Delete trade document type?" sub={`${pendingDelete.name} (${pendingDelete.code}) will be removed.`} onCancel={() => setPendingDelete(null)} onConfirm={onDelete} />, document.body)}
    </div>
  );
}

/* ─── Library sub-tab ─── */

function LibraryPane({ names, segments, reloadKey, reload, onBooted }: { names: TdName[]; segments: Seg[]; reloadKey: number; reload: () => void; onBooted: () => void }) {
  const toast = useToast();
  const { rows, total, loading, booted, search, setSearch, page, setPage, rpp, setRpp } =
    usePagedList<TdLib>(TD_LIBRARY_URL, reloadKey, LIST_VIEW);
  useEffect(() => { if (booted) onBooted(); }, [booted, onBooted]);
  const [editing, setEditing] = useState<TdLib | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<TdLib | null>(null);
  // List rows leave out the document body and letterhead, so Edit loads the full row first —
  // opening the editor from the list row would show a blank document.
  const [openingId, setOpeningId] = useState<number | null>(null);
  const openEdit = async (r: TdLib) => {
    if (openingId) return;
    setOpeningId(r.id);
    try {
      const { data } = await api.get<{ data: TdLib }>(`/clm/trade-doc-library/${r.id}`);
      setEditing(data.data);
      setModalOpen(true);
    } catch {
      toast.error('Could not open the document', 'Its content could not be loaded — please try again.');
    } finally {
      setOpeningId(null);
    }
  };
  // All-segments popover — opened from the +N badge in the SEGMENT column.
  /* flipUp/maxH keep the popover inside the viewport: a +N badge on one of the
   * last rows has almost no room below it, and the panel used to open downwards
   * regardless and get cut off by the bottom of the screen (QA #4). */
  const [segOpen, setSegOpen] = useState<{ id: number; names: string[]; x: number; y: number; flipUp: boolean; maxH: number } | null>(null);
  // All-parties popover — opened from the +N badge in the APPLICABLE PARTY column.
  // Same viewport clamp as the segment popover above (QA #4).
  const [partyOpen, setPartyOpen] = useState<{ id: number; names: string[]; x: number; y: number; flipUp: boolean; maxH: number } | null>(null);
  // Scroll / resize / Escape / tab switch — see useDismissPopover.
  useDismissPopover(!!(segOpen || partyOpen), () => { setSegOpen(null); setPartyOpen(null); });

  /* Download a library row as PDF (full page-shell: branded header + content
   * + footer) or DOCX. The list exposes only the PDF preview. Errors arrive
   * as a Blob, so read them back for the message. */
  // Row id currently generating a download, so its button can show a spinner
  // and disable to prevent duplicate clicks while the PDF/DOCX renders.
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  // Open "Download as Doc / PDF" menu (anchored to the row's download button).
  const [dlMenuFor, setDlMenuFor] = useState<{ row: TdLib; top: number; right: number } | null>(null);
  // 0→100 progress + label for the "Generating…" popup. The server gives no real
  // progress, so it eases toward ~90 while rendering and snaps to 100 on done.
  const [dlProgress, setDlProgress] = useState(0);
  const [dlKind, setDlKind] = useState<'pdf' | 'docx'>('pdf');
  const download = async (row: TdLib, fmt: 'pdf' | 'docx') => {
    if (downloadingId) return;
    setDownloadingId(row.id);
    setDlKind(fmt);
    setDlProgress(6);
    let p = 6;
    const timer = window.setInterval(() => { p = Math.min(90, p + Math.random() * 7 + 2); setDlProgress(Math.round(p)); }, 300);
    try {
      const url = fmt === 'pdf'
        ? `/clm/trade-doc-library/${row.id}/download-pdf`
        : `/clm/trade-doc-library/${row.id}/download`;
      const resp = await api.get(url, { responseType: 'blob' });
      window.clearInterval(timer);
      setDlProgress(100);
      /* Check the bytes before writing them to disk.
         With responseType 'blob' axios returns whatever arrived — a JSON error
         body or an HTML page included — and if that came back with HTTP 200
         nothing throws. The old code then wrapped those bytes in a Blob with a
         Word MIME type and saved them as .docx, so Word opened a web page under
         a document name and reported the file as corrupt. The failure was
         upstream (a route that never matched, a session redirect, a proxy error
         page), but every symptom pointed at the generator.
         saveApiBlob compares the leading bytes against the format's signature
         (%PDF, or PK.. for a docx zip) and throws a readable error instead of
         producing a broken file. */
      await saveApiBlob(
        resp.data as Blob,
        `${row.code || 'trade-document'}.${fmt}`,
        fmt === 'pdf' ? 'pdf' : 'docx',
      );
      await new Promise(res => setTimeout(res, 400)); // let 100% show briefly
    } catch (e: any) {
      window.clearInterval(timer);
      /* saveApiBlob throws a plain Error with no `response`, so its explanation
         ("The server did not return a Word document…") would otherwise fall
         through to the generic default and be lost — the one message that says
         what actually went wrong. */
      let msg = (typeof e?.message === 'string' && !e?.response) ? e.message : 'Please try again.';
      try {
        const blob = e?.response?.data;
        if (blob instanceof Blob) { const json = JSON.parse(await blob.text()); if (json?.message) msg = json.message; }
        else if (typeof e?.response?.data?.message === 'string') msg = e.response.data.message;
      } catch { /* keep default */ }
      toast.error('Download failed', msg);
    } finally {
      setDownloadingId(null);
      setDlProgress(0);
    }
  };

  /* `rows` IS the page — sorted, searched and sliced by the endpoint. */
  const slice      = rows;
  const start      = (page - 1) * rpp;
  const safePage   = page;
  // Auto-fit rows to the viewport by default; once the user picks a value from
  // the "Rows per page" dropdown we respect their choice.
  const autoFitRef = useRef(true);
  const scrollRef  = useRef<HTMLDivElement | null>(null);
  // 49: these rows hold the 40px Download Draft button - see useAutoFitRows.
  const fillH      = useAutoFitRows(scrollRef, autoFitRef, setRpp, [total], TD_LIBRARY_URL, 49, 5);
  /* booted, not !loading: a search reload keeps the last answer on screen (dimmed) instead of the table blanking and jumping. */ const isEmpty    = booted && !loading && slice.length === 0;

  const onDelete = async () => {
    if (!pendingDelete) return;
    try { await api.delete(`/clm/trade-doc-library/${pendingDelete.id}`); toast.success('Deleted', pendingDelete.title); setPendingDelete(null); reload(); }
    catch (e: any) { toast.error('Delete failed', e?.response?.data?.message ?? 'Could not delete'); }
  };

  return (
    <div className="clm-page-card">
      <style>{`
        .tdl-dl-btn { display: inline-flex; align-items: center; gap: 6px; padding: 7px 14px; border-radius: 8px; white-space: nowrap;
          border: 1px solid rgba(8,145,178,.30); background: rgba(8,145,178,.07); color: #0e7490;
          font-family: inherit; font-size: 12px; font-weight: 700; cursor: pointer; transition: background .12s, border-color .12s; }
        .tdl-dl-btn:hover { background: rgba(8,145,178,.14); border-color: #0891b2; }
        .tdl-dl-backdrop { position: fixed; inset: 0; z-index: 9000; }
        .tdl-dl-menu { z-index: 9001; min-width: 180px; padding: 6px;
          background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; box-shadow: 0 12px 28px rgba(15,23,42,.18); }
        .tdl-dl-item { display: flex; align-items: center; gap: 9px; width: 100%; padding: 8px 10px; border: 0; border-radius: 7px;
          background: none; font-family: inherit; font-size: 12.5px; font-weight: 600; color: #1e293b; cursor: pointer; text-align: left; transition: background .12s; }
        .tdl-dl-item:hover { background: #f1f5f9; }
        [data-bs-theme="dark"] .tdl-dl-btn { background: rgba(8,145,178,.14); border-color: rgba(6,182,212,.35); color: #67e8f9; }
        [data-bs-theme="dark"] .tdl-dl-btn:hover { background: rgba(8,145,178,.22); }
        [data-bs-theme="dark"] .tdl-dl-menu { background: #1e293b; border-color: rgba(148,163,184,.22); }
        [data-bs-theme="dark"] .tdl-dl-item { color: #e2e8f0; }
        [data-bs-theme="dark"] .tdl-dl-item:hover { background: rgba(148,163,184,.14); }
      `}</style>
      <div className="clm-tabs-bar" style={{ justifyContent: 'space-between' }}>
        <ClmSubHead title="Trade Document Library" count={total}
          sub="Reusable declarations, undertakings and trade paper templates." />
        <div className="clm-search clm-search-grow">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
          <input autoComplete="off" type="text" placeholder="Search trade document drafts…" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} />
          <SearchClear show={search} onClear={() => { setSearch(''); setPage(1); }} />
        </div>
        <button className="clm-add-btn" onClick={() => { setEditing(null); setModalOpen(true); }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.6"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          Draft New Trade Document
        </button>
      </div>

      <div className="clm-tab-body has-data">
          <div className={`clm-table-wrap clm-table-fill ${isEmpty ? 'clm-fill-empty' : ''}`} ref={scrollRef} style={{ minHeight: fillH, maxHeight: fillH }}>
            <div className="clm-tscroll"><table className="clm-table">
              <thead><tr>
                <th style={{ width: 52, textAlign: 'center' }}>SR. NO</th>
                <th style={{ width: 110, textAlign: 'center' }}>TRADE DOC ID</th>
                <th>TRADE DOCUMENT TITLE</th>
                <th style={{ width: 150 }}>TRADE DOCUMENT TYPE</th>
                <th style={{ width: 110, textAlign: 'center' }}>REGULATORY</th>
                <th style={{ width: 130, textAlign: 'left' }}>SEGMENT</th>
                {/* Both sized. Left to auto, Purpose was squeezed under the
                    260px its text was truncating at, so the overflow landed on
                    Applicable Party beside it. */}
                <th style={{ width: 220 }}>PURPOSE</th>
                <th style={{ width: 190 }}>APPLICABLE PARTY</th>
                <th style={{ width: 110, textAlign: 'center' }}>DOWNLOAD</th>
                <th style={{ width: 90, textAlign: 'center' }}>ACTIONS</th>
              </tr></thead>
              <tbody>
                {loading && <ClmSkeletonRows cols={10} />}
                {booted && !loading && slice.map((r, i) => (
                  <tr key={r.id}>
                    <td className="clm-td-num">{start + i + 1}</td>
                    <td style={{ textAlign: 'center' }}><span className="clm-code-pill">{r.code}</span></td>
                    <TruncCell value={r.title} />
                    {r.name
                      ? <TruncCell value={r.name} cellClass="clm-td-desc" />
                      : <td><span style={{ color: '#94a3b8', fontStyle: 'italic', fontSize: 11 }}>—</span></td>}
                    <td style={{ textAlign: 'center' }}>
                      {(() => {
                        const isHigh = r.regulatory === 'highly';
                        return (
                          <Tooltip label={isHigh ? 'Highly Regulated — needs segment-specific compliance' : 'Less Regulated — applies to all standard segments'}>
                            <span className={`clm-badge ${isHigh ? 'clm-badge-red' : 'clm-badge-emerald'}`}>
                              <span className="clm-badge-dot" />{isHigh ? 'High' : 'Less'}
                            </span>
                          </Tooltip>
                        );
                      })()}
                    </td>
                    <td style={{ textAlign: 'left' }}>
                      {(() => {
                        const segList = r.segment ? r.segment.split(',').map(s => s.trim()).filter(Boolean) : [];
                        if (segList.length === 0) return <span style={{ color: '#94a3b8', fontStyle: 'italic', fontSize: 11 }}>All segments</span>;
                        const extra = segList.length - 1;
                        return (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <Tooltip label={`Segment scope · ${segList[0]}`}><span className="clm-badge clm-badge-teal" style={{ verticalAlign: 'middle' }}>{segList[0].length > 15 ? `${segList[0].slice(0, 15)}…` : segList[0]}</span></Tooltip>
                            {extra > 0 && (
                              <Tooltip label="View all segments">
                                <button
                                  type="button"
                                  onClick={e => {
                                    if (segOpen?.id === r.id) { setSegOpen(null); return; }
                                    const b = e.currentTarget.getBoundingClientRect();
                                    // Open upwards when the space below can't hold the list.
                                    // "Below" ends at the table card's bottom (its pager footer),
                                    // not the window, so the list never hangs past the card.
                                    const estH = Math.min(280, 34 + segList.length * 30);
                                    const below = popBottom(e.currentTarget) - b.bottom - 8;
                                    const above = b.top - 12;
                                    const flipUp = below < estH && above > below;
                                    setSegOpen({ id: r.id, names: segList, x: b.left, y: flipUp ? b.top - 4 : b.bottom + 4, flipUp, maxH: Math.max(120, Math.min(280, flipUp ? above : below)) });
                                  }}
                                  style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: 20, height: 20, padding: '0 6px', borderRadius: 20, background: 'linear-gradient(135deg, #06b6d4, #0891b2, #0e7490)', color: '#fff', fontSize: 10, fontWeight: 800, border: 'none', cursor: 'pointer', fontFamily: 'inherit', flexShrink: 0, boxShadow: '0 2px 8px rgba(8,145,178,.4)' }}>
                                  +{extra}
                                </button>
                              </Tooltip>
                            )}
                          </span>
                        );
                      })()}
                    </td>
                    <TruncCell value={r.purpose} cellClass="" textClass="clm-td-trunc" />
                    <td>
                      {(() => {
                        const list = partyLabels(r.party);
                        if (list.length === 0) return <span style={{ color: '#94a3b8', fontStyle: 'italic', fontSize: 11 }}>—</span>;
                        const extra = list.length - 1;
                        return (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <Tooltip label={`Applies to · ${list[0]}`}><span className="clm-badge clm-badge-teal">{list[0]}</span></Tooltip>
                            {extra > 0 && (
                              <Tooltip label="View all applicable parties">
                                <button
                                  type="button"
                                  onClick={e => {
                                    if (partyOpen?.id === r.id) { setPartyOpen(null); return; }
                                    const b = e.currentTarget.getBoundingClientRect();
                                    const estH = Math.min(280, 34 + list.length * 30);
                                    const below = popBottom(e.currentTarget) - b.bottom - 8;
                                    const above = b.top - 12;
                                    const flipUp = below < estH && above > below;
                                    setPartyOpen({ id: r.id, names: list, x: b.left, y: flipUp ? b.top - 4 : b.bottom + 4, flipUp, maxH: Math.max(120, Math.min(280, flipUp ? above : below)) });
                                  }}
                                  style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: 20, height: 20, padding: '0 6px', borderRadius: 20, background: 'linear-gradient(135deg, #06b6d4, #0891b2, #0e7490)', color: '#fff', fontSize: 10, fontWeight: 800, border: 'none', cursor: 'pointer', fontFamily: 'inherit', flexShrink: 0, boxShadow: '0 2px 8px rgba(8,145,178,.4)' }}>
                                  +{extra}
                                </button>
                              </Tooltip>
                            )}
                          </span>
                        );
                      })()}
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      {/* Draft PDF preview — the complete combined document
                          (branded header + content + footer), to see how the
                          finished trade document looks. */}
                      <Tooltip label="Download the complete draft as Doc or PDF">
                        <button type="button" className="tdl-dl-btn" disabled={downloadingId === r.id}
                          onClick={(e) => { const rect = e.currentTarget.getBoundingClientRect(); setDlMenuFor({ row: r, top: rect.bottom + 4, right: window.innerWidth - rect.right }); }}>
                          {downloadingId === r.id ? (
                            <>
                              <svg className="clm-spin" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56" /></svg>
                              Preparing…
                            </>
                          ) : (
                            <>
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
                              Download Draft
                              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ marginLeft: 1 }}><polyline points="6 9 12 15 18 9" /></svg>
                            </>
                          )}
                        </button>
                      </Tooltip>
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <div className="clm-actions">
                        {(() => {
                          /* A signed draft is frozen. Edit / Delete must LOOK
                             unavailable, not just fail on click — they used to
                             render fully enabled and only explain the block in a
                             popup AFTER the click, which reads as a broken button
                             (QA #65). This mirrors the Trade Document Type table
                             above, which already dims its in-use actions.
                             The reason moves onto the tooltip: Tooltip renders for
                             DISABLED children too (it wraps them in a
                             pointer-events span), so hovering a greyed-out button
                             still explains why it can't be used. */
                          const signed = !!r.is_signed;
                          const lockMsg = (verb: string) =>
                            `${r.title} (${r.code}) has already been signed by the customer / consignee / supplier, so it can no longer be ${verb}.`;
                          const dim = signed ? { opacity: .4, cursor: 'not-allowed' as const } : undefined;
                          return (
                            <>
                              {/* Opening a draft fetches its content before the
                                  editor can show it, and a long document makes
                                  that a visible wait — with the pencil sitting
                                  there unchanged the click read as ignored, so
                                  it was pressed again (CS-19). The button says
                                  what it is doing, the way Download Draft
                                  beside it already does. */}
                              <Tooltip label={signed ? lockMsg('edited') : openingId === r.id ? 'Opening the draft…' : 'Edit'}>
                                <button className="clm-act clm-act-edit" aria-label="Edit"
                                  disabled={signed || openingId !== null}
                                  style={signed ? dim : openingId !== null && openingId !== r.id ? { opacity: .45 } : undefined}
                                  onClick={() => { if (!signed) void openEdit(r); }}
                                >{openingId === r.id
                                  ? <svg className="clm-spin" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56" /></svg>
                                  : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></svg>}
                                </button>
                              </Tooltip>
                              <Tooltip label={signed ? lockMsg('deleted') : 'Delete'}>
                                <button className="clm-act clm-act-del" aria-label="Delete" disabled={signed} style={dim}
                                  onClick={() => { if (signed) return; setPendingDelete(r); }}
                                ><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg></button>
                              </Tooltip>
                            </>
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
                <div className="clm-empty-ico">{ICO.bTrade}</div>
                <div className="clm-empty-title">{search ? 'No matching library entries' : 'No library entries yet'}</div>
                <div className="clm-empty-sub">{search ? 'No results match the current search.' : 'Click + Draft New Trade Document to create the first record.'}</div>
              </div>
            )}
            {booted && (
              <WorklistPager total={total} page={safePage} pageSize={rpp} onPage={setPage} onPageSize={(n) => { autoFitRef.current = false; setRpp(n); setPage(1); }} />
            )}
          </div>
      </div>

      {pendingDelete && createPortal(<DeleteConf title="Delete library entry?" sub={`${pendingDelete.title} (${pendingDelete.code}) will be removed.`} onCancel={() => setPendingDelete(null)} onConfirm={onDelete} />, document.body)}

      {/* All-segments popover (opened from the +N badge in the SEGMENT column) */}
      {segOpen && createPortal(
        <>
          <div onClick={() => setSegOpen(null)} style={{ position: 'fixed', inset: 0, zIndex: 600 }} />
          <div className="clm-pop" style={{ position: 'fixed', left: Math.min(segOpen.x, window.innerWidth - 230), top: segOpen.flipUp ? undefined : segOpen.y, bottom: segOpen.flipUp ? (window.innerHeight - segOpen.y) : undefined, zIndex: 601, width: 210, maxHeight: segOpen.maxH, overflowY: 'auto', overflowX: 'hidden', borderRadius: 12, padding: 8 }}>
            <div className="clm-pop-title" style={{ fontSize: 8, fontWeight: 800, letterSpacing: '.1em', textTransform: 'uppercase', padding: '4px 8px 7px' }}>Segments ({segOpen.names.length})</div>
            {segOpen.names.map((name, i) => (
              <div key={i} className={i % 2 ? 'clm-pop-row-alt' : ''} style={{ display: 'flex', alignItems: 'center', padding: '6px 8px', borderRadius: 8 }}>
                <span className="clm-badge clm-badge-teal"><PopName text={name} /></span>
              </div>
            ))}
          </div>
        </>,
        document.body
      )}

      {/* All-parties popover (opened from the +N badge in the APPLICABLE PARTY column) */}
      {partyOpen && createPortal(
        <>
          <div onClick={() => setPartyOpen(null)} style={{ position: 'fixed', inset: 0, zIndex: 600 }} />
          <div className="clm-pop" style={{ position: 'fixed', left: Math.min(partyOpen.x, window.innerWidth - 230), top: partyOpen.flipUp ? undefined : partyOpen.y, bottom: partyOpen.flipUp ? (window.innerHeight - partyOpen.y) : undefined, zIndex: 601, width: 210, maxHeight: partyOpen.maxH, overflowY: 'auto', overflowX: 'hidden', borderRadius: 12, padding: 8 }}>
            <div className="clm-pop-title" style={{ fontSize: 8, fontWeight: 800, letterSpacing: '.1em', textTransform: 'uppercase', padding: '4px 8px 7px' }}>Applicable Party ({partyOpen.names.length})</div>
            {partyOpen.names.map((name, i) => (
              <div key={i} className={i % 2 ? 'clm-pop-row-alt' : ''} style={{ display: 'flex', alignItems: 'center', padding: '6px 8px', borderRadius: 8 }}>
                <span className="clm-badge clm-badge-teal"><PopName text={name} /></span>
              </div>
            ))}
          </div>
        </>,
        document.body
      )}

      {/* The signed-draft LockedConf popup was removed with the click that
          raised it: the Edit / Delete buttons are now genuinely disabled, so it
          could never open again. Its wording lives on their tooltips. */}

      <ClmTradeDocumentDraftModal
        open={modalOpen}
        existing={editing}
        names={names}
        nextCode={editing?.code ?? `TDL-${String(rows.length + 1).padStart(3, '0')}`}
        knownSegments={segments.map(s => ({ name: s.name, regulatory_status: s.regulatory_status }))}
        onClose={() => { setModalOpen(false); setEditing(null); }}
        onSaved={() => { setModalOpen(false); setEditing(null); reload(); }}
        /* A type added from inside the wizard belongs in this page's list too —
           without this it only appeared after a manual refresh. */
        onNamesChanged={reload}
      />

      {/* "Download as Doc / PDF" menu, anchored under the row's download button. */}
      {dlMenuFor && createPortal(
        <>
          <div className="tdl-dl-backdrop" onClick={() => setDlMenuFor(null)} />
          <div className="tdl-dl-menu" style={{ position: 'fixed', top: dlMenuFor.top, right: dlMenuFor.right }}>
            {([['docx', 'Download as Doc'], ['pdf', 'Download as PDF']] as const).map(([fmt, label]) => (
              <button key={fmt} type="button" className="tdl-dl-item"
                onClick={() => { const row = dlMenuFor.row; setDlMenuFor(null); void download(row, fmt); }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                {label}
              </button>
            ))}
          </div>
        </>,
        document.body
      )}

      {/* Popup loader while a PDF/DOCX is generated — a big/table-rich trade doc
          can take several seconds server-side. Shows a 0→100% ring. */}
      {downloadingId !== null && createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 3000000, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(8,30,42,.45)', backdropFilter: 'blur(3px)' }}>
          <div style={{ width: 300, background: '#fff', borderRadius: 18, padding: '26px 24px 22px', textAlign: 'center', boxShadow: '0 24px 60px rgba(8,40,60,.32)' }}>
            <TdProgressRing value={dlProgress} />
            <div style={{ fontSize: 16, fontWeight: 800, color: '#0c2c3a', marginTop: 14 }}>{dlKind === 'pdf' ? 'Generating PDF…' : 'Generating Word file…'}</div>
            <div style={{ fontSize: 12.5, fontWeight: 500, color: '#5e7888', marginTop: 6, lineHeight: 1.5 }}>Please wait — a large document can take a few seconds.</div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}

/* Circular 0→100% progress ring for the generate/download popup. */
function TdProgressRing({ value }: { value: number }) {
  const v = Math.max(0, Math.min(100, value));
  const R = 34, C = 2 * Math.PI * R;
  return (
    <div style={{ position: 'relative', width: 92, height: 92, margin: '0 auto' }}>
      <svg width="92" height="92" viewBox="0 0 92 92">
        <circle cx="46" cy="46" r={R} fill="none" stroke="#e6edf2" strokeWidth="8" />
        <circle cx="46" cy="46" r={R} fill="none" stroke="#0891b2" strokeWidth="8" strokeLinecap="round"
          strokeDasharray={C} strokeDashoffset={C * (1 - v / 100)} transform="rotate(-90 46 46)"
          style={{ transition: 'stroke-dashoffset .3s ease' }} />
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, fontWeight: 800, color: '#0e7490' }}>
        {Math.round(v)}<span style={{ fontSize: 12, fontWeight: 700, marginLeft: 1 }}>%</span>
      </div>
    </div>
  );
}
