import { useEffect, useRef, useState } from 'react';
import WorklistPager from "../../../components/ui/WorklistPager";
import { createPortal } from 'react-dom';
import * as XLSX from 'xlsx';
import api from '../../../api';
import { ShimmerClmMaster } from '../../../components/ui/Shimmer';
import { useToast } from '../../../contexts/ToastContext';
import { CLM_CSS, PER_PAGE, clmFittedRpp, clmListLoad, useAutoFitRows } from '../shared/clmShared';
import { ClmPageHeader, ClmBrefBox, ClmSubHead, ICO } from '../shared/ClmPageShell';
import Tooltip from '../../../components/ui/Tooltip';
import DeleteConfirmModal from '../../../components/ui/DeleteConfirmModal';
import SearchClear from '../../../components/ui/SearchClear';
import { useLocation } from 'react-router-dom';
import { ClmBulkModal, CLM_IE_CSS } from '../shared/ClmDocImportExport';
import {
  CLM_NAME_MAX,
  CLM_DESC_MAX,
  sanitizeClmName,
  sanitizeClmDescription,
  isMeaningfulClmValue,
  findClmDuplicate,
  useScrollLock,
  ClmSkeletonRows,
  TruncCell,
} from '../shared/clmCommon';

/* Central CLM → Authority Master. 3-card faithful port of the prototype. */

type Authority = { id: number; code: string; name: string; description: string; status: 'active'|'inactive'; in_use?: boolean };


export default function ClmAuthorityPage() {
  const toast = useToast();

  const [rows, setRows]       = useState<Authority[]>([]);
  const [count, setCount]     = useState(0);
  // Allocated server-side — the browser only holds one page and cannot derive it.
  const [nextCode, setNextCode] = useState("AUTH-001");
  const [loading, setLoading] = useState(true); // start true so the shimmer shows from frame 1 (not the empty-state icon)
  // Full-page shimmer on the first load only; a search or page change after
  // that just shimmers the table rows.
  const [booted, setBooted] = useState(false);
  useEffect(() => { if (!loading) setBooted(true); }, [loading]);
  const [search, setSearch]   = useState('');
  /* Opened from the Master Control Center (/master/...): one Bulk Data Import/Export
     button with a guided popup. The CLM menu keeps the three toolbar buttons. */
  const inMasterCenter = useLocation().pathname.startsWith('/master/');
  const [bulkOpen, setBulkOpen] = useState(false);
  const [page, setPage]       = useState(1);
  // Dynamic pagination: rows-per-page auto-fits the visible table height and
  // the Rows-per-page dropdown lets the user override it (matches the other
  // CLM masters — KYC/DD/QC/Segment/TradeLicense).
  const [rpp, setRpp]         = useState(() => clmFittedRpp('/clm/authorities'));
  const autoFitRef            = useRef(true);
  const scrollRef             = useRef<HTMLDivElement | null>(null);
  const rootRef               = useRef<HTMLDivElement | null>(null);

  const [editing, setEditing]     = useState<Authority | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  useScrollLock(modalOpen); // lock html+body while the custom Add/Edit modal is open
  const [pendingDelete, setPendingDelete] = useState<Authority | null>(null);
  const [deleting, setDeleting] = useState(false);

  /* Typing is not a request — one fetch per pause, not per keystroke. */
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  /* Newest-request token. A page move, a size change and a debounced search can
     each fire while the previous request is still out; only the newest result
     may be painted. */
  const reqRef = useRef(0);

  /* SERVER-side list. This endpoint used to return EVERY authority and the page
     filtered and paged them in the browser — 10,000 rows is 3.8 MB of JSON and
     ~1.7 s of server time to render ten rows. Worse, every save and delete
     called reload(), so deleting one row re-downloaded the whole master: that
     is the reported "main page takes 6s after deleting an authority".
     Page, size and search now go to the API, which returns one page + a total. */
  const reload = () => {
    const token = ++reqRef.current;
    const apply = (data: { status: boolean; data: Authority[]; count: number; total?: number; next_code?: string }) => {
      if (token !== reqRef.current) return;
      setRows(data.data ?? []);
      setCount(Number(data.total ?? data.count ?? 0));
      if (data.next_code) setNextCode(data.next_code);
    };
    const { hit, fresh } = clmListLoad<{ status: boolean; data: Authority[]; count: number; total?: number; next_code?: string }>('/clm/authorities', { page, per_page: rpp, ...(debouncedSearch ? { search: debouncedSearch } : {}), ...(page > 1 || debouncedSearch ? { next_code: 0 } : {}) });
    if (hit) apply(hit);
    if (!fresh) { setLoading(false); return; }
    setLoading(!hit);
    fresh.then(apply)
      .catch(() => { if (token === reqRef.current && !hit) toast.error('Load failed', 'Could not load authorities'); })
      .finally(() => { if (token === reqRef.current) setLoading(false); });
  };
  /* Coalesced, not fired per change.
     On mount this effect runs with the default rows-per-page, and a moment
     later useAutoFitRows measures the viewport and changes it — so every page
     load used to cost TWO requests, one of which was thrown away. That was
     free while paging happened in the browser; now that the row count is a
     query parameter it is a second round trip, and on a slow server it
     doubles the time to first table.
     A short timer lets the count settle before anything is asked for, and it
     also absorbs fast clicks through the pager. */
  useEffect(() => {
    const t = setTimeout(() => { reload(); }, 60);
    return () => clearTimeout(t);
  }, [page, rpp, debouncedSearch]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Back to page 1 when the result SET changes rather than the position in it —
     staying on page 40 of a search with two pages renders an empty table. */
  useEffect(() => { setPage(1); }, [debouncedSearch, rpp]);

  /* `rows` IS the page — the endpoint sorted, searched and sliced it. The
     client-side filter/paginate that used to live here would now be
     re-filtering ten already-filtered rows. */
  const slice    = rows;
  const start    = (page - 1) * rpp;
  const safePage = page;
  const pageCount = Math.max(1, Math.ceil(count / rpp));
  /* booted, not !loading: during a search reload the last answer stays on screen (dimmed) instead of the table blanking and jumping. */ const isEmpty = booted && !loading && slice.length === 0;

  /* Dynamic rows-per-page — the shared hook the Clause Library and Trade
     Document masters use, so all three behave identically.
     The inline copy this replaces had a floor of 4: on a short viewport it
     served four-row pages, which reads as a broken list rather than a fitted
     one, and made the same tenant look different on every machine. The shared
     hook floors at PER_PAGE (10) and only GROWS from there — a tall screen
     uses the room it has, a short one still gets a full standard page.
     It is also debounced against settled resizes, which matters more now that
     a size change is a refetch rather than a re-slice of rows already held. */
  const fillH = useAutoFitRows(scrollRef, autoFitRef, setRpp, [count], '/clm/authorities');

  const onSave = async (form: { name: string; description: string }, id?: number) => {
    try {
      if (id) { await api.put(`/clm/authorities/${id}`, form); toast.success('Updated', `${form.name} saved`); }
      else    { await api.post('/clm/authorities', form);     toast.success('Added',   `${form.name} added`); }
      setModalOpen(false); setEditing(null); reload();
    } catch (e: any) {
      const status = e?.response?.status;
      const err = e?.response?.data?.errors as Record<string, string[]> | undefined;
      const first = err ? Object.values(err)[0]?.[0] : undefined;
      // 422 field-validation errors are shown inline below the field by the
      // modal — don't ALSO toast (was showing the same message twice).
      if (!(status === 422 && err && Object.keys(err).length)) {
        toast.error('Save failed', first ?? e?.response?.data?.message ?? 'Could not save');
      }
      throw e;   // let the modal surface field-level (422) errors below the field
    }
  };
  /* ── Excel: sample sheet / export / import ── */
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  useScrollLock(!!importResult);

  const downloadSample = () => {
    const ws = XLSX.utils.json_to_sheet([
      { 'Authority Name': 'FSSAI', 'Description': 'Food Safety & Standards Authority of India' },
      { 'Authority Name': 'DGFT',  'Description': 'Directorate General of Foreign Trade' },
    ]);
    ws['!cols'] = [{ wch: 30 }, { wch: 60 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Authorities');
    XLSX.writeFile(wb, 'Authority_Import_Sample.xlsx');
  };

  const onExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      // No per_page → the endpoint returns the full (search-filtered) list.
      const { data } = await api.get<{ data: Authority[] }>('/clm/authorities', {
        params: debouncedSearch ? { search: debouncedSearch } : {},
      });
      const list = data.data ?? [];
      if (!list.length) { toast.warning('Nothing to export', 'There are no authorities to export.'); return; }
      const ws = XLSX.utils.json_to_sheet(list.map((r, i) => ({
        'Sr. No': i + 1, 'Authority ID': r.code, 'Authority Name': r.name, 'Description': r.description,
      })));
      ws['!cols'] = [{ wch: 8 }, { wch: 14 }, { wch: 30 }, { wch: 60 }];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Authorities');
      XLSX.writeFile(wb, `Authorities_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch { toast.error('Export failed', 'Could not export authorities'); }
    finally { setExporting(false); }
  };

  const onImportFile = async (file: File) => {
    setImporting(true);
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      if (!sheet) { toast.error('Invalid file', 'This is not a readable Excel or CSV file.'); return; }
      // raw:false → displayed text, so dates/numbers arrive as typed.
      const json: Record<string, any>[] = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false, dateNF: 'dd-mm-yyyy' });
      // Forgiving header match: "Authority Name" / "Name", "Description".
      const nameKeys = ['authority name', 'name'];
      const descKeys = ['description', 'desc'];
      const pick = (o: Record<string, any>, keys: string[]) => {
        const k = Object.keys(o).find(h => keys.includes(h.trim().toLowerCase()));
        return k ? String(o[k] ?? '').trim() : '';
      };
      const headers = json.length ? Object.keys(json[0]).map(h => h.trim().toLowerCase()) : [];
      if (json.length && (!headers.some(h => nameKeys.includes(h)) || !headers.some(h => descKeys.includes(h)))) {
        toast.error('Columns not recognised', 'The first row must be the headers: Authority Name, Description. Download the sample sheet.');
        return;
      }
      const rows = json
        // __rowNum__ is the real Excel row — i + 2 drifted after blank rows.
        .map((o, i) => ({ row: ((o as any).__rowNum__ ?? i + 1) + 1, name: pick(o, nameKeys), description: pick(o, descKeys) }))
        .filter(r => r.name || r.description);
      if (!rows.length) { toast.warning('No data rows', 'No data rows found. Use the sample sheet: headers in row 1, data from row 2.'); return; }
      const { data } = await api.post<ImportResult>('/clm/authorities/import', { rows });
      setImportResult({ imported: data.imported ?? [], failed: data.failed ?? [] });
      setBulkOpen(false);
      if ((data.imported ?? []).length) reload();
    } catch (e: any) {
      toast.error('Import failed', e?.response?.data?.message ?? 'Could not read or import the file');
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const onDelete = async () => {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    try { await api.delete(`/clm/authorities/${pendingDelete.id}`); toast.success('Deleted', `${pendingDelete.name} removed`); setPendingDelete(null); reload(); }
    catch (e: any) { toast.error('Delete failed', e?.response?.data?.message ?? 'Could not delete'); }
    finally { setDeleting(false); }
  };

  return (
    <div className="clm-root" ref={rootRef}>
      <style>{CLM_CSS}</style>
      {loading && !booted && <ShimmerClmMaster cols={5} />}
      <style>{`
        /* Figma-match: fixed-width search on the left (not flex-grow); the
           Total badge stays right via the toolbar's space-between. */
        .clm-root .clm-tabs-bar .auth-search {
          flex: 0 0 auto; width: 500px; max-width: 100%;
          transition: border-color .15s ease, box-shadow .15s ease;
        }
        /* 40px, the height of the Sample Sheet / Import / Export buttons beside
           it. This toolbar has no tab rail, so the shared 48px CLM search (sized
           to a rail) stood 8px taller than the buttons. The .clm-mc line beats
           the shared 48px rules there, and pins the buttons to 40 as well. */
        .clm-root .clm-tabs-bar .clm-search.auth-search,
        .clm-mc .clm-root .clm-tabs-bar .clm-search.auth-search { height: 40px; }
        .clm-mc .clm-root .clm-tabs-bar .auth-xl-btn { height: 40px; }
        /* Width stays fixed on focus — only the border/shadow change — so the
           search bar never shifts position when it gains or loses focus. */
        @media (max-width: 1280px) { .clm-root .clm-tabs-bar .auth-search { width: 360px; } }
        @media (max-width: 760px)  { .clm-root .clm-tabs-bar .auth-search { width: 100%; } }
        /* 40px — a tab's height, matching .clm-ie-btn
           (ClmDocImportExport.tsx), of which this is a local copy. */
        .clm-root .auth-xl-btn {
          display: inline-flex; align-items: center; gap: 6px; height: 40px; padding: 0 12px;
          border: 1px solid rgba(8,145,178,.35); border-radius: 8px; background: #fff;
          color: #0e7490; font-size: 12.5px; font-weight: 600; cursor: pointer;
        }
        .clm-root .auth-xl-btn:hover:not(:disabled) { background: #ecfeff; }
        .clm-root .auth-xl-btn:disabled { opacity: .6; cursor: progress; }
        [data-bs-theme="dark"] .clm-root .auth-xl-btn { background: #0f172a; color: #67e8f9; }
        [data-bs-theme="dark"] .clm-root .auth-xl-btn:hover:not(:disabled) { background: rgba(34,211,238,.14); border-color: rgba(34,211,238,.55); color: #a5f3fc; }
      `}</style>

      <ClmPageHeader
        icon={ICO.hAuth}
        title="Authority Master"
        sub="Manage issuing, certifying, and regulatory authorities used across contracts and compliance workflows."
        addLabel="Add Authority"
        onAdd={() => { setEditing(null); setModalOpen(true); }}
      />

      <ClmBrefBox
        icon={ICO.bShield}
        label="Authority Master"
        sub="Manage regulatory and certifying authority records for trade and compliance operations."
        steps={[
          { n: '01', title: 'Create Authority', desc: 'Add regulatory or certifying authorities.',     icon: ICO.shield },
          { n: '02', title: 'Define Scope',     desc: 'Define authority role and compliance coverage.', icon: ICO.info },
          { n: '03', title: 'Map Usage',        desc: 'Use authorities across segments and documents.', icon: ICO.zap },
          { n: '04', title: 'Enable Usage',     desc: 'Use authorities in contracts and workflows.',    icon: ICO.check },
        ]}
      />

      {/* ── Card 3: Toolbar + Table ── */}
      <div className="clm-page-card">
        {/* Heading on the left, then the search, then the actions — in that
            order. Sample Sheet / Import / Export used to sit in the heading's
            own group, so they ran up against the subtitle and split the row
            into three. Past the search they read as what they are: things you
            do to the list, at the end of the bar. */}
        <div className="clm-tabs-bar">
          <ClmSubHead title="Issuing Authorities" count={count}
            sub="Certifying and regulatory bodies used across contracts and compliance." />
          <div className="clm-search auth-search">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
            <input autoComplete="off" type="text" placeholder="Search by authority name, ID or description…" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} />
            <SearchClear show={search} onClear={() => { setSearch(''); setPage(1); }} />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" style={{ display: 'none' }}
            onChange={e => { const f = e.target.files?.[0]; if (f) void onImportFile(f); }} />
          {inMasterCenter ? (
            <>
              <style>{CLM_IE_CSS}</style>
              <button type="button" className="clm-ie-btn cie-bulk-btn" onClick={() => setBulkOpen(true)}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                Bulk Data Import/Export
              </button>
              {bulkOpen && (
                <ClmBulkModal
                  nameLabel="Authority Name"
                  validityLabel=""
                  cols={[['Authority Name', true], ['Description', true]]}
                  sampleNote="Fill in one authority per row and keep the first row (the column names) as it is."
                  importing={importing}
                  exporting={exporting}
                  onSample={downloadSample}
                  onBrowse={() => fileRef.current?.click()}
                  onDropFile={f => void onImportFile(f)}
                  onExport={() => void onExport()}
                  onClose={() => { if (!importing) setBulkOpen(false); }}
                />
              )}
            </>
          ) : (
          <>
          <button type="button" className="auth-xl-btn" onClick={downloadSample}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
            Sample Sheet
          </button>
          <button type="button" className="auth-xl-btn" onClick={() => fileRef.current?.click()} disabled={importing}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
            {importing ? 'Importing…' : 'Import'}
          </button>
          <button type="button" className="auth-xl-btn" onClick={() => void onExport()} disabled={exporting}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            {exporting ? 'Exporting…' : 'Export'}
          </button>
          </>
          )}
          </div>
        </div>

        {/* minHeight, a floor, which is what every other CLM list uses.
            This card was PINNED instead (height + maxHeight) with the rows in
            their own .clm-rows-scroll box, to keep the head and pager still
            while the rows moved. The cost was a second scrollbar inside the
            card whenever the rows did not quite fit, and only three pages in
            the module behaved that way — this one, KYC and DD — so the module
            read as two different kinds of table. If the pinned behaviour is
            wanted back, it belongs on every CLM list at once, not on three. */}
        <div className="clm-tab-body has-data">
            <div
              className={`clm-table-wrap clm-table-fill ${isEmpty ? 'clm-fill-empty' : ''}`}
              ref={scrollRef}
              style={{ minHeight: fillH, maxHeight: fillH }}
            >
              <div className="clm-tscroll"><table className="clm-table">
                <thead><tr>
                  <th style={{ width: 52, textAlign: 'center' }}>SR. NO</th>
                  <th style={{ width: 110, textAlign: 'center' }}>AUTHORITY ID</th>
                  <th style={{ width: 220 }}>AUTHORITY NAME</th>
                  <th>DESCRIPTION</th>
                  <th style={{ width: 90, textAlign: 'center' }}>ACTIONS</th>
                </tr></thead>
                <tbody>
                  {/* Skeleton rows on EVERY load (first open, search, page, rows-per-page, after a save or a
                      delete), not only the first. On the live server the old half-faded table was what
                      showed while a page loaded, which read as no shimmer at all. */}
                  {loading && <ClmSkeletonRows cols={5} rows={booted ? rpp : undefined} />}
                  {booted && !loading && slice.map((r, i) => (
                    <tr key={r.id}>
                      <td className="clm-td-num">{start + i + 1}</td>
                      <td style={{ textAlign: 'center' }}><span className="clm-code-pill">{r.code}</span></td>
                      <TruncCell value={r.name} />
                      <td className="clm-td-desc">{r.description}</td>
                      <td style={{ textAlign: 'center' }}>
                        <div className="clm-actions">
                          <Tooltip label="Edit authority">
                            <button type="button" aria-label="Edit authority" className="clm-act clm-act-edit" onClick={() => { setEditing(r); setModalOpen(true); }}>
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></svg>
                            </button>
                          </Tooltip>
                          <Tooltip label={r.in_use ? 'In use elsewhere — remove those references to delete' : 'Delete authority'}>
                            <button
                              type="button"
                              aria-label="Delete authority"
                              className="clm-act clm-act-del"
                              style={r.in_use ? { opacity: 0.32, cursor: 'not-allowed' } : undefined}
                              onClick={() => {
                                if (r.in_use) { toast.warning('Authority locked', 'This authority is used in other records and cannot be deleted. Remove those references first.'); return; }
                                setPendingDelete(r);
                              }}
                            >
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>
                            </button>
                          </Tooltip>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
              {isEmpty && (
                <div className="clm-empty" style={{ flex: 1 }}>
                  <div className="clm-empty-ico">{ICO.bShield}</div>
                  <div className="clm-empty-title">{debouncedSearch ? 'No matching authorities' : 'No authorities yet'}</div>
                  <div className="clm-empty-sub">{debouncedSearch ? 'No results match the current search.' : 'Click + Add Authority to create the first record.'}</div>
                </div>
              )}
              {/* Outside the scroll box — the pager is how you leave a page, so
                  it must not scroll away with the rows it pages through. */}
              {booted && (
                <WorklistPager total={count} page={safePage} pageSize={rpp} onPage={setPage} onPageSize={(n) => { autoFitRef.current = false; setRpp(n); setPage(1); }} />
              )}
            </div>
        </div>
      </div>

      {modalOpen && (
        <AuthorityModal
          existing={editing}
          nextCode={nextCode}
          onClose={() => { setModalOpen(false); setEditing(null); }}
          onSave={(form) => onSave(form, editing?.id)}
        />
      )}

      {importResult && <ImportResultModal result={importResult} onClose={() => setImportResult(null)} />}

      <DeleteConfirmModal
        open={!!pendingDelete}
        title="Delete Authority"
        itemName={pendingDelete ? `${pendingDelete.name} (${pendingDelete.code})` : undefined}
        subMessage="This authority will be permanently removed. The action cannot be undone."
        loading={deleting}
        onClose={() => setPendingDelete(null)}
        onConfirm={onDelete}
      />
    </div>
  );
}

type ImportResult = {
  imported: { row: number; code: string; name: string; description: string }[];
  failed:   { row: number; name: string; description: string; reason: string }[];
};

/* Import outcome — two tabs: Completed rows and Failed rows (with reason). */
function ImportResultModal({ result, onClose }: { result: ImportResult; onClose: () => void }) {
  const [tab, setTab] = useState<'done' | 'failed'>(result.imported.length || !result.failed.length ? 'done' : 'failed');

  const downloadFailed = () => {
    const ws = XLSX.utils.json_to_sheet(result.failed.map(f => ({
      'Row': f.row, 'Authority Name': f.name, 'Description': f.description, 'Reason': f.reason,
    })));
    ws['!cols'] = [{ wch: 6 }, { wch: 30 }, { wch: 50 }, { wch: 45 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Failed');
    XLSX.writeFile(wb, 'Authority_Import_Failed.xlsx');
  };

  const tabStyle = (active: boolean, color: string): React.CSSProperties => ({
    flex: 1, padding: '10px 12px', border: 'none', cursor: 'pointer', fontWeight: 600, fontSize: 13,
    background: 'transparent', color: active ? color : 'var(--vz-secondary-color)',
    borderBottom: `2px solid ${active ? color : 'transparent'}`,
  });
  const cell: React.CSSProperties = { padding: '8px 10px', borderBottom: '1px solid rgba(148,163,184,.25)', fontSize: 13, textAlign: 'left', verticalAlign: 'top' };
  const empty = (msg: string) => <div style={{ padding: 20, textAlign: 'center', color: 'var(--vz-secondary-color)' }}>{msg}</div>;

  return createPortal((
    <div className="clm-modal-bd">
      <div className="clm-modal" style={{ maxWidth: 760, width: '95vw' }}>
        <div className="clm-modal-head">
          <div className="clm-modal-head-left">
            <div>
              <div className="clm-modal-head-title">Import Result</div>
              <div className="clm-modal-head-sub">{result.imported.length} imported successfully, {result.failed.length} failed.</div>
            </div>
          </div>
          <button className="clm-modal-close" onClick={onClose}>×</button>
        </div>
        <div style={{ display: 'flex', borderBottom: '1px solid rgba(148,163,184,.3)' }}>
          <button type="button" style={tabStyle(tab === 'done', '#059669')} onClick={() => setTab('done')}>Completed ({result.imported.length})</button>
          <button type="button" style={tabStyle(tab === 'failed', '#dc2626')} onClick={() => setTab('failed')}>Failed ({result.failed.length})</button>
        </div>
        <div className="clm-modal-body" style={{ maxHeight: '55vh', overflow: 'auto' }}>
          {tab === 'done' ? (
            result.imported.length === 0 ? empty('No rows were imported.') : (
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr><th style={cell}>Row</th><th style={cell}>Authority ID</th><th style={cell}>Authority Name</th><th style={cell}>Description</th></tr></thead>
                <tbody>{result.imported.map(r => (
                  <tr key={`d${r.row}`}><td style={cell}>{r.row}</td><td style={cell}><span className="clm-code-pill">{r.code}</span></td><td style={cell}>{r.name}</td><td style={cell}>{r.description}</td></tr>
                ))}</tbody>
              </table>
            )
          ) : (
            result.failed.length === 0 ? empty('No failed rows.') : (
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr><th style={cell}>Row</th><th style={cell}>Authority Name</th><th style={cell}>Description</th><th style={cell}>Reason</th></tr></thead>
                <tbody>{result.failed.map(r => (
                  <tr key={`f${r.row}`}><td style={cell}>{r.row}</td><td style={cell}>{r.name || '—'}</td><td style={cell}>{r.description || '—'}</td><td style={{ ...cell, color: '#dc2626' }}>{r.reason}</td></tr>
                ))}</tbody>
              </table>
            )
          )}
        </div>
        <div className="clm-modal-foot">
          {result.failed.length > 0 && <button className="clm-btn-cancel" onClick={downloadFailed}>Download Failed Rows</button>}
          <button className="clm-btn-save" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  ), document.body);
}

function AuthorityModal(props: { existing: Authority | null; nextCode: string; onClose: () => void; onSave: (f: { name: string; description: string }) => void; }) {
  const { existing, nextCode, onClose, onSave } = props;
  const isEdit = !!existing;
  const [name, setName] = useState(existing?.name ?? '');
  const [desc, setDesc] = useState(existing?.description ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    // Guard at the TOP, not just `disabled` on the button — the button attribute
    // doesn't stop an Enter-key handler or a programmatic call.
    if (saving) return;
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = 'Authority name is required';
    if (!desc.trim()) next.desc = 'Description is required';
    setErrors(next);
    if (Object.keys(next).length) return;
    setSaving(true);
    try { await Promise.resolve(onSave({ name: name.trim(), description: desc.trim() })); }
    catch (e: any) {
      const apiErrors = e?.response?.data?.errors as Record<string, string[] | string> | undefined;
      if (apiErrors) {
        const keyMap: Record<string, string> = { description: 'desc' };   // backend field → inline field
        setErrors(p => ({ ...p, ...Object.fromEntries(Object.entries(apiErrors).map(([k, v]) => [keyMap[k] ?? k, Array.isArray(v) ? v[0] : String(v)])) }));
      }
    }
    finally { setSaving(false); }
  };

  return createPortal((
    <div className="clm-modal-bd">
      <div className="clm-modal">
        {saving && <div className="clm-saving-veil" aria-hidden />}
        <div className="clm-modal-head">
          <div className="clm-modal-head-left">
            <div className="clm-modal-head-ico"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg></div>
            <div>
              <div className="clm-modal-head-title">{isEdit ? 'Edit Authority' : 'Add New Authority'}</div>
              <div className="clm-modal-head-sub">{isEdit ? 'Update the authority details below.' : 'Register a regulatory or certifying authority for trade and compliance use.'}</div>
            </div>
          </div>
          <button className="clm-modal-close" onClick={onClose} disabled={saving}>×</button>
        </div>
        <div className="clm-modal-body">
          <div className="clm-autocode">
            <div className="clm-autocode-ico"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg></div>
            <div className="clm-autocode-text">
              <div className="clm-autocode-label">{isEdit ? 'Authority Code' : 'Auto Generated Code'}</div>
              <div className="clm-autocode-val">{isEdit ? existing!.code : nextCode}</div>
            </div>
          </div>
          <div className="clm-field">
            <label className="clm-field-label">Authority Name <span className="clm-req">*</span>
              <span className={`clm-count ${name.length >= CLM_NAME_MAX ? 'is-full' : ''}`}>{name.length}/{CLM_NAME_MAX}</span>
            </label>
            <input className={`clm-input ${errors.name ? 'clm-input-err' : ''}`} placeholder="e.g. FSSAI, DGFT, BIS" value={name} maxLength={CLM_NAME_MAX} onChange={e => { setName(e.target.value); setErrors(p => ({ ...p, name: '' })); }} autoFocus />
            {errors.name && <div className="clm-err">{errors.name}</div>}
          </div>
          <div className="clm-field">
            <label className="clm-field-label">Description <span className="clm-req">*</span>
              <span className={`clm-count ${desc.length >= CLM_DESC_MAX ? 'is-full' : ''}`}>{desc.length}/{CLM_DESC_MAX}</span>
            </label>
            <input className={`clm-input ${errors.desc ? 'clm-input-err' : ''}`} placeholder="e.g. Food Safety & Standards Authority of India" value={desc} maxLength={CLM_DESC_MAX} onChange={e => { setDesc(e.target.value); setErrors(p => ({ ...p, desc: '' })); }} />
            {errors.desc && <div className="clm-err">{errors.desc}</div>}
          </div>
        </div>
        <div className="clm-modal-foot">
          <button className="clm-btn-cancel" onClick={onClose} disabled={saving}>Cancel</button>
          <button className="clm-btn-save" onClick={() => void handleSave()} disabled={saving}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.5"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
            {saving ? 'Saving…' : (isEdit ? 'Update Authority' : 'Save Authority')}
          </button>
        </div>
      </div>
    </div>
  ), document.body);
}
