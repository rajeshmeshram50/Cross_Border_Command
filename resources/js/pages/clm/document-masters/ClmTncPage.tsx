import { useEffect, useMemo, useRef, useState } from 'react';
import WorklistPager from "../../../components/ui/WorklistPager";
import { createPortal } from 'react-dom';
import api from '../../../api';
import { ShimmerClmMaster } from '../../../components/ui/Shimmer';
import { useToast } from '../../../contexts/ToastContext';
import { CLM_CSS, loadFailed, PER_PAGE, paginate, clmFillHeight, clmListLoad } from '../shared/clmShared';
import { ClmPageHeader, ClmBrefBox, ClmSubHead as SubHead, ICO } from '../shared/ClmPageShell';
import { ClmSkeletonRows, DeleteConf, TruncCell } from '../shared/clmCommon';
import ClmTncWizardModal from './ClmTncWizardModal';
import Tooltip from '../../../components/ui/Tooltip';
import { MasterSelect } from '../../../components/ui/MasterSelect';
import SearchClear from '../../../components/ui/SearchClear';
import useDismissPopover from '../shared/useDismissPopover';

/* Central CLM → Terms & Conditions Master. Three tabs: the document categories,
   the segment-wise Terms and Conditions matched by a product's segment, and one global Terms and Conditions per
   category that applies to every document of that category. */

/* The backend still requires a non-null short_code (12-char column) even
 * though the figma-aligned UI no longer exposes it. Derive a sensible
 * abbreviation client-side so saves don't 422. */

export function deriveShortCode(name: string): string {
  const cleaned = (name ?? '').trim();
  if (!cleaned) return 'CAT';
  const words = cleaned
    .replace(/[^A-Za-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter(Boolean);
  const initials = words.map(w => w.charAt(0)).join('').toUpperCase();
  const result = initials || cleaned.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return (result || 'CAT').slice(0, 12);
}

type Cat = { id: number; code: string; name: string };
type Lib = { id: number; code: string; segment: string; regulatory?: 'highly' | 'less' | null; category: string; content: string | null;
  /* Set by the API: the Proforma Invoices / Purchase Orders that print this entry (first 5 codes) - it can't be deleted then. */
  in_use?: boolean; used_count?: number; used_in?: string[] };

/* Segment names are cut at 15 characters with an ellipsis, the full name in a
   tooltip - in the column chip and in the +N popover alike. */
const SEG_CUT = 15;
const cutSeg = (s: string) => (s.length > SEG_CUT ? `${s.slice(0, SEG_CUT)}…` : s);
/* One per document category. `id` is null until something is written against it. */
type GlobalTnc = {
  category_id: number; category_code: string; category: string;
  id: number | null; code: string | null; content: string | null;
  status: string; updated_at: string | null;
};
type Seg = { id: number; code: string; name: string; regulatory_status: 'highly' | 'less' };

/* The "Applies To" column and its Buyer/Consignee/Supplier-Material label map
   were removed: a Terms and Conditions has no applicable party. It belongs to a DOCUMENT and a
   segment, not to a counterparty. The legacy `party` column is still on the
   table but is written blank and read by nothing. */

/* Display label for the regulatory status — mirrors the table cell (anything
   not "less" reads as "Highly Regulatory"). Used for the status search + filter. */
const regLabel = (r?: 'highly' | 'less' | null): string => (r === 'less' ? 'Less Regulatory' : 'Highly Regulatory');

export default function ClmTncPage() {
  const toast = useToast();
  const [tab, setTab]     = useState<'cat'|'lib'|'glob'>('cat');
  const [glob, setGlob]   = useState<GlobalTnc[]>([]);
  const [cats, setCats]   = useState<Cat[]>([]);
  const [lib, setLib]     = useState<Lib[]>([]);
  const [segs, setSegs]   = useState<Seg[]>([]);
  const [catsLoading, setCatsLoading] = useState(true); // start true so the shimmer shows from frame 1 (not the empty-state icon)
  const [libLoading, setLibLoading]   = useState(true);
  const [globLoading, setGlobLoading] = useState(true);
  /* Each tab's own list loads the first time that tab is opened: the library
     (over 1 MB for a large tenant) and the Global list are not on the
     Categories tab the page opens on. */
  const wanted = useRef({ lib: false, glob: false });

  const loadCats = () => {
    /* Through the CLM list cache, as the Agreements types are: shown at once
       when warmed by the Master dashboard card or revisited within a minute,
       refreshed behind a stale copy, cleared by any write. */
    const { hit, fresh } = clmListLoad<{ status: boolean; data: Cat[] }>('/clm/tnc-categories', {});
    if (hit) setCats(hit.data ?? []);
    if (!fresh) { setCatsLoading(false); return; }
    setCatsLoading(!hit);
    fresh.then(c => setCats(c.data ?? []))
      .catch((e) => { if (!hit) loadFailed(toast, 'the Terms and Conditions data', e); })
      .finally(() => setCatsLoading(false));
  };
  const loadGlob = () => {
    setGlobLoading(true);
    api.get<{ status: boolean; data: GlobalTnc[] }>('/clm/tnc-global')
      .then(g => setGlob(g.data.data ?? []))
      .catch(() => setGlob([]))
      .finally(() => setGlobLoading(false));
  };
  const loadLib = () => {
    setLibLoading(true);
    Promise.all([
      api.get<{ status: boolean; data: Lib[] }>('/clm/tnc-library'),
      /* lite=1. The segments here only fill the wizard's dropdown, which reads
         name, code and regulatory_status — exactly what lite returns. Without
         it the endpoint also runs usageLabels(), three whole-table JSON scans
         PER SEGMENT to work out where each one is referenced, and this page
         never looks at in_use or used_in. On live that call takes 14-16s for
         1.9 kB of response, and it is what the Terms and Conditions list is waiting on. */
      api.get<{ status: boolean; data: Seg[] }>('/clm/segments', { params: { lite: 1 } }),
    ]).then(([l, s]) => { setLib(l.data.data ?? []); setSegs(s.data.data ?? []); })
      .catch((e) => loadFailed(toast, 'the Terms and Conditions data', e))
      .finally(() => setLibLoading(false));
  };
  const reload = () => {
    loadCats();
    if (wanted.current.lib) loadLib();
    if (wanted.current.glob) loadGlob();
  };
  useEffect(() => { loadCats(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (tab === 'lib' && !wanted.current.lib) { wanted.current.lib = true; loadLib(); }
    if (tab === 'glob' && !wanted.current.glob) { wanted.current.glob = true; loadGlob(); }
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  const loading = catsLoading || (tab === 'lib' && libLoading) || (tab === 'glob' && globLoading);

  /* Each pill says what its tab holds (#28) — the three names read as near
     synonyms and nothing explained how Global differs from Segment Wise
     until you opened them. */
  const pillSwitcher = (
    <div className="clm-pill-group">
      <Tooltip label="The document categories a Terms and Conditions can be written for">
        <button className={`clm-pill ${tab === 'cat' ? 'active' : ''}`} onClick={() => setTab('cat')}>
          <span className="clm-pill-ico"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg></span>
          Document Category
        </button>
      </Tooltip>
      <Tooltip label="Terms that apply to one business segment only — used when that segment's documents need their own wording">
        <button className={`clm-pill ${tab === 'lib' ? 'active' : ''}`} onClick={() => setTab('lib')}>
          <span className="clm-pill-ico"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg></span>
          {/* Short in the rail, spelled out in the title. Three tabs at the
              full name ran the rail nearly the width of the page and pushed
              the search off it; the page header already says what T&C is. */}
          T&amp;C Segment Wise
        </button>
      </Tooltip>
      <Tooltip label="One Terms and Conditions per document category, printed on every document of that category regardless of segment">
        <button className={`clm-pill ${tab === 'glob' ? 'active' : ''}`} onClick={() => setTab('glob')}>
          <span className="clm-pill-ico"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18z"/></svg></span>
          T&amp;C Global
        </button>
      </Tooltip>
    </div>
  );

  return (
    <div className="clm-root">
      <style>{CLM_CSS}</style>
      {loading && <ShimmerClmMaster cols={7} twoTab />}

      <ClmPageHeader
        icon={ICO.hTnc}
        title="Terms and Conditions Master"
        sub="Manage reusable Terms & Conditions templates for trade and operational documents."
        rightSlot={pillSwitcher}
      />

      <ClmBrefBox
        icon={ICO.bTnc}
        label="Terms and Conditions Master"
        sub="Manage document-wise Terms & Conditions and reusable legal content."
        steps={[
          { n: '01', title: 'Create Category',       desc: 'Add PI, PO, Invoice, and document categories.',         icon: ICO.grid },
          { n: '02', title: 'Create Terms and Conditions',            desc: 'Add reusable Terms & Conditions content.',              icon: ICO.book },
          { n: '03', title: 'Set Applies To',        desc: 'Define customer, consignee, and supplier applicability.',   icon: ICO.users },
          { n: '04', title: 'Write Terms and Conditions Content',     desc: 'Create legal rules and reusable clauses.',              icon: ICO.edit },
          { n: '05', title: 'Enable Usage',          desc: 'Use Terms and Conditions across contracts and trade workflows.',         icon: ICO.check },
        ]}
      />

      {tab === 'cat' ? <CategoriesPane rows={cats} loading={loading} reload={reload} />
        : tab === 'glob' ? <GlobalPane rows={glob} cats={cats} loading={loading} reload={reload} />
          : <LibraryPane rows={lib} cats={cats} segs={segs} loading={loading} reload={reload} />}
    </div>
  );
}

function CategoriesPane({ rows, loading }: { rows: Cat[]; loading: boolean; reload: () => void }) {
  const [search, setSearch] = useState('');
  const [page, setPage]     = useState(1);

  const filtered = useMemo(() => {
    if (!search.trim()) return rows;
    const s = search.toLowerCase();
    return rows.filter(r => r.name.toLowerCase().includes(s) || r.code.toLowerCase().includes(s));
  }, [rows, search]);
  const [rpp, setRpp]     = useState(PER_PAGE);
  const autoFitRef        = useRef(true);
  const [fillH, setFillH] = useState<number | undefined>(undefined);
  const scrollRef         = useRef<HTMLDivElement | null>(null);
  const { slice, start, pageCount, safePage } = paginate(filtered, page, rpp);
  const isEmpty = !loading && slice.length === 0;

  // Dynamic pagination: rows-per-page auto-fits the visible table height and
  // the card stretches to cover the page. Anchored via closest('.clm-root').
  useEffect(() => {
    const recompute = () => {
      const el = scrollRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top;
      const THEAD = 40, ROW = 46, FOOTER = 96;
      const avail = window.innerHeight - top - THEAD - FOOTER;
      const fit = Math.max(4, Math.floor(avail / ROW));
      if (autoFitRef.current) setRpp(prev => (prev === fit ? prev : fit));
      const fh = clmFillHeight(el);
      setFillH(prev => (prev === fh ? prev : fh));
    };
    recompute();
    const raf = requestAnimationFrame(recompute);
    /* Re-measured as the page settles, as useAutoFitRows does: the strips above the card finish loading after mount, and an empty list never changes length to trigger a second measure - so the first, too-tall height stuck and the page scrolled (QA #56). */
    const settle = [120, 350, 800, 1600].map(ms => window.setTimeout(recompute, ms));
    // Not observing the page root: the "What We Are Doing Here" box animates its
    // height on expand/collapse, so observing the root fired this recompute every
    // animation frame and visibly disturbed the layout. Recompute only on mount
    // and on genuine window resizes instead.
    window.addEventListener('resize', recompute);
    return () => { window.removeEventListener('resize', recompute); cancelAnimationFrame(raf); settle.forEach(window.clearTimeout); };
  }, [filtered.length]);

  // Document categories are read-only — they're owned by the Quotation &
  // Proforma Invoice documents, so there's no add / edit / delete here.

  return (
    <div className="clm-page-card">
      <div className="clm-tabs-bar" style={{ justifyContent: 'space-between' }}>
        <SubHead title="Document Categories" count={rows.length}
          sub="The kinds of document that Terms &amp; Conditions are written against." />
        <div className="clm-search clm-search-grow">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
          <input autoComplete="off" type="text" placeholder="Search categories…" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} />
          <SearchClear show={search} onClear={() => { setSearch(''); setPage(1); }} />
        </div>
        {/* Document categories are read-only — they're tied to the
            Quotation & Proforma Invoice documents, so they aren't added
            or changed from here. */}
      </div>

      <div className="clm-tab-body has-data">
          {/* Always stretched, which is the house pattern — CLM Segment Master
              is the reference and every other CLM list follows it: the card
              fills the viewport and the pager sits on its bottom edge.
              This was briefly conditional (stretch only when the rows could
              fill the height) to close the blank band a short list leaves
              above the pager. That traded one fault for a worse one: with two
              records the card ended halfway up the screen and the footer rode
              up with it, leaving the page empty underneath. The band is the
              lesser fault — and it is inherent, since the auto-fit sizes the
              page to the viewport and a two-record table cannot fill it. */}
          <div className={`clm-table-wrap clm-table-fill ${isEmpty ? 'clm-fill-empty' : ''}`} ref={scrollRef} style={{ minHeight: fillH, maxHeight: fillH }}>
            <div className="clm-tscroll"><table className="clm-table">
              <thead><tr>
                <th style={{ width: 52, textAlign: 'center' }}>SR. NO</th>
                <th style={{ width: 130, textAlign: 'center' }}>CATEGORY ID</th>
                <th>DOCUMENT CATEGORY NAME</th>
              </tr></thead>
              <tbody>
                {loading && <ClmSkeletonRows cols={3} />}
                {!loading && slice.map((r, i) => (
                  <tr key={r.id}>
                    <td className="clm-td-num">{start + i + 1}</td>
                    <td style={{ textAlign: 'center' }}>
                      <Tooltip label={`Auto-generated category ID · ${r.code}`}>
                        <span className="clm-code-pill">{r.code}</span>
                      </Tooltip>
                    </td>
                    <td className="clm-td-name">{r.name}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            {isEmpty && (
              <div className="clm-empty" style={{ flex: 1 }}>
                <div className="clm-empty-ico">{ICO.bTnc}</div>
                <div className="clm-empty-title">{search.trim() ? 'No matching categories' : 'No categories yet'}</div>
                <div className="clm-empty-sub">{search.trim() ? 'No results match the current search.' : 'Document categories are set up for your Quotation & Proforma Invoice documents.'}</div>
              </div>
            )}
            {!loading && (
              <WorklistPager total={filtered.length} page={safePage} pageSize={rpp} onPage={setPage} onPageSize={(n) => { autoFitRef.current = false; setRpp(n); setPage(1); }} />
            )}
          </div>
      </div>
    </div>
  );
}

/**
 * The editor's HTML as one line of readable text for the list cell.
 *
 * The whitespace collapse used to read /s+/ — no backslash — so it replaced
 * every letter "s" with a space: "message" printed as "me age", "&nbsp;" as
 * "&nb p;". Entities are decoded too, otherwise a paragraph of ordinary prose
 * reads as "T&amp;C" and "&nbsp;" in the preview.
 */
function tncPreviewText(html: string | null | undefined): string {
  const el = document.createElement('div');
  el.innerHTML = String(html ?? '').replace(/<(br|\/p|\/div|\/li|\/h[1-6])>/gi, ' ');
  return (el.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/* The global T&C: one entry per document category, printed on every document of
   that category whatever segments it carries. The list is the category list, so a
   category with nothing written yet is still shown, ready to fill. */
function GlobalPane({ rows, cats, loading, reload }: { rows: GlobalTnc[]; cats: Cat[]; loading: boolean; reload: () => void }) {
  const [search, setSearch] = useState('');
  const [edit, setEdit] = useState<GlobalTnc | null>(null);
  const [open, setOpen] = useState(false);

  const written = useMemo(() => rows.filter((r) => r.id), [rows]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return written;
    return written.filter((r) => `${r.category} ${r.code ?? ''} ${r.content ?? ''}`.toLowerCase().includes(q));
  }, [written, search]);

  /* Paged like its two sibling tabs. This pane had no footer at all, on the
     reasoning that the list is capped at one entry per document category and
     so would never need paging. True today, but it left the third tab of one
     master with no "Showing x of y" where the other two have one — the row
     count is the first thing the footer is for, and it is worth having even
     when every row fits. */
  const [page, setPage]   = useState(1);
  const [rpp, setRpp]     = useState(PER_PAGE);
  const autoFitRef        = useRef(true);
  const [fillH, setFillH] = useState<number | undefined>(undefined);
  const scrollRef         = useRef<HTMLDivElement | null>(null);
  const { slice, start, safePage } = paginate(filtered, page, rpp);
  const isEmpty = !loading && slice.length === 0;

  useEffect(() => {
    const recompute = () => {
      const el = scrollRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top;
      const THEAD = 40, ROW = 46, FOOTER = 96;
      const avail = window.innerHeight - top - THEAD - FOOTER;
      const fit = Math.max(4, Math.floor(avail / ROW));
      if (autoFitRef.current) setRpp(prev => (prev === fit ? prev : fit));
      const fh = clmFillHeight(el);
      setFillH(prev => (prev === fh ? prev : fh));
    };
    recompute();
    const raf = requestAnimationFrame(recompute);
    /* Re-measured as the page settles, as useAutoFitRows does: the strips above the card finish loading after mount, and an empty list never changes length to trigger a second measure - so the first, too-tall height stuck and the page scrolled (QA #56). */
    const settle = [120, 350, 800, 1600].map(ms => window.setTimeout(recompute, ms));
    window.addEventListener('resize', recompute);
    return () => { window.removeEventListener('resize', recompute); cancelAnimationFrame(raf); settle.forEach(window.clearTimeout); };
  }, [filtered.length]);

  // A global entry exists per document category and no further: once all six are
  // written there is nothing to add, only the existing entry to change.
  const pending = useMemo(() => rows.filter((r) => !r.id), [rows]);
  const [adding, setAdding] = useState(false);
  const openFor = (r: GlobalTnc | null) => { setAdding(!r); setEdit(r); setOpen(true); };
  // Adding offers the categories still free; editing holds the row's own.
  const pickable = useMemo(
    () => (adding ? cats.filter((c) => pending.some((p) => p.category === c.name)) : cats.filter((c) => c.name === edit?.category)),
    [cats, pending, adding, edit],
  );

  return (
    <div className="clm-page-card">
      <ClmTncWizardModal
        open={open}
        scope="global"
        existing={edit ? { id: edit.id ?? 0, code: edit.code ?? '', segment: '', regulatory: null, category: edit.category, content: edit.content } : null}
        cats={pickable}
        segments={[]}
        nextCode=""
        onClose={() => { setOpen(false); setEdit(null); setAdding(false); }}
        onSaved={() => { setOpen(false); setEdit(null); setAdding(false); reload(); }}
      />

      <div className="clm-tabs-bar" style={{ justifyContent: 'space-between' }}>
        <div className="clm-total">
          {/* `written`, not `rows`: the table lists the categories that HAVE a
              global Terms and Conditions, while rows is every category. The badge read 6 over a
              list of 4. */}
          <SubHead title="Global Terms and Conditions" count={written.length}
            sub="One set of terms per category, applied to every document of that category." />
        </div>
        <div className="clm-search clm-search-grow">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
          <input autoComplete="off" type="text" placeholder="Search global Terms and Conditions…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <SearchClear show={search} onClear={() => setSearch('')} />
        </div>
        <Tooltip label={pending.length
          ? `Write the global Terms and Conditions of a document category · ${pending.length} still free`
          : 'Every document category already has its global Terms and Conditions — edit the entry instead'}>
          <span>
            <button className="clm-add-btn" disabled={!pending.length} onClick={() => openFor(null)}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.6"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
              Add Global Terms and Conditions
            </button>
          </span>
        </Tooltip>
      </div>

      <div className="clm-tab-body has-data">
        {/* Stretched, as the sibling panes are — see the note on the Document
            Category pane. This tab holds one entry per document category, so
            it is the shortest list in the master and the one where the blank
            above the pager shows most; the alternative, a card ending halfway
            up the screen, looked worse. */}
        <div className={`clm-table-wrap clm-table-fill ${isEmpty ? 'clm-fill-empty' : ''}`} ref={scrollRef} style={{ minHeight: fillH, maxHeight: fillH }}>
          <div className="clm-tscroll"><table className="clm-table">
            <thead><tr>
              <th style={{ width: 52, textAlign: 'center' }}>SR. NO</th>
              {/* 170, not 130: the column was sized for "T&C ID" and the
                  spelled-out name is three times the width. */}
              <th style={{ width: 170, textAlign: 'center' }}>Terms and Conditions ID</th>
              <th style={{ width: 240 }}>DOCUMENT CATEGORY</th>
              <th>GLOBAL TERMS &amp; CONDITIONS</th>
              <th style={{ width: 90, textAlign: 'center' }}>ACTIONS</th>
            </tr></thead>
            <tbody>
              {loading && <ClmSkeletonRows cols={5} />}
              {!loading && slice.map((r, i) => {
                const plain = tncPreviewText(r.content);
                return (
                  <tr key={r.category_id}>
                    <td className="clm-td-num">{start + i + 1}</td>
                    <td style={{ textAlign: 'center' }}>
                      {r.code
                        ? <Tooltip label={`Auto-generated Terms and Conditions ID · ${r.code}`}><span className="clm-code-pill">{r.code}</span></Tooltip>
                        : <span style={{ color: '#94a3b8' }}>—</span>}
                    </td>
                    <td className="clm-td-name">{r.category}</td>
                    {/* Clipped to the column; the whole clause reads on hover,
                        itself capped so a long Terms and Conditions cannot cover the page. */}
                    <td style={{ color: plain ? undefined : '#94a3b8' }}>
                      {plain ? (
                        <Tooltip label={plain.length > 700 ? `${plain.slice(0, 700)}…` : plain}>
                          <span>{plain.length > 110 ? `${plain.slice(0, 110)}…` : plain}</span>
                        </Tooltip>
                      ) : 'Not written yet'}
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <Tooltip label={plain ? `Edit the global Terms and Conditions for ${r.category}` : `Write the global Terms and Conditions for ${r.category}`}>
                        <button type="button" className="clm-act clm-act-edit" onClick={() => openFor(r)} aria-label={`Edit ${r.category}`}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/></svg>
                        </button>
                      </Tooltip>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
          {isEmpty && (
            <div className="clm-empty" style={{ flex: 1 }}>
              <div className="clm-empty-ico">{ICO.bTnc}</div>
              <div className="clm-empty-title">{search.trim() ? 'No matching global Terms and Conditions' : 'No global Terms and Conditions yet'}</div>
              <div className="clm-empty-sub">{search.trim() ? 'No results match the current search.' : 'Add one per document category — it prints on every document of that category.'}</div>
            </div>
          )}
          {!loading && (
            <WorklistPager total={filtered.length} page={safePage} pageSize={rpp} onPage={setPage} onPageSize={(n) => { autoFitRef.current = false; setRpp(n); setPage(1); }} />
          )}
        </div>
      </div>
    </div>
  );
}

function LibraryPane({ rows, cats, segs, loading, reload }: { rows: Lib[]; cats: Cat[]; segs: Seg[]; loading: boolean; reload: () => void }) {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [page, setPage]     = useState(1);
  const [editing, setEditing] = useState<Lib | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Lib | null>(null);
  // All-segments popover — opened from the +N badge in the SEGMENT column
  // (same pattern as the DCP authorities popover).
  /* flipUp/maxH keep the popover inside the viewport: a +N badge on one of the
   * last rows has almost no room below it, and the panel used to open downwards
   * regardless and get cut off by the bottom of the screen (QA #4). */
  const [segPop, setSegPop] = useState<{ id: number; names: string[]; x: number; y: number; flipUp: boolean; maxH: number } | null>(null);
  // Scroll / resize / Escape / tab switch — see useDismissPopover.
  useDismissPopover(!!segPop, () => setSegPop(null));
  // Regulatory-status filter dropdown (All / Highly / Less).
  const [statusFilter, setStatusFilter] = useState<'all' | 'highly' | 'less'>('all');

  const filtered = useMemo(() => {
    let list = rows;
    if (statusFilter === 'less')   list = list.filter(r => r.regulatory === 'less');
    if (statusFilter === 'highly') list = list.filter(r => r.regulatory !== 'less');
    const s = search.trim().toLowerCase();
    if (!s) return list;
    return list.filter(r => r.category.toLowerCase().includes(s) || r.code.toLowerCase().includes(s) || r.segment.toLowerCase().includes(s) || regLabel(r.regulatory).toLowerCase().includes(s));
  }, [rows, search, statusFilter]);
  /* Next T&C code preview for a NEW entry — MAX(existing suffix)+1, matching the
     backend's allocator, so gaps from deletions don't reuse a lower number
     (e.g. after TNC-014 it shows TNC-015, not TNC-010) (CBC-442). */
  const nextTncCode = useMemo(() => {
    let maxN = 0;
    for (const r of rows) {
      const m = /^TNC-(\d+)$/i.exec(r.code ?? '');
      if (m) { const n = parseInt(m[1], 10); if (n > maxN) maxN = n; }
    }
    return `TNC-${String(maxN + 1).padStart(3, '0')}`;
  }, [rows]);
  const [rpp, setRpp]     = useState(PER_PAGE);
  const autoFitRef        = useRef(true);
  const [fillH, setFillH] = useState<number | undefined>(undefined);
  const scrollRef         = useRef<HTMLDivElement | null>(null);
  const { slice, start, pageCount, safePage } = paginate(filtered, page, rpp);
  const isEmpty = !loading && slice.length === 0;

  // Dynamic pagination: rows-per-page auto-fits the visible table height and
  // the card stretches to cover the page. Anchored via closest('.clm-root').
  useEffect(() => {
    const recompute = () => {
      const el = scrollRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top;
      const THEAD = 40, ROW = 46, FOOTER = 96;
      const avail = window.innerHeight - top - THEAD - FOOTER;
      const fit = Math.max(4, Math.floor(avail / ROW));
      if (autoFitRef.current) setRpp(prev => (prev === fit ? prev : fit));
      const fh = clmFillHeight(el);
      setFillH(prev => (prev === fh ? prev : fh));
    };
    recompute();
    const raf = requestAnimationFrame(recompute);
    /* Re-measured as the page settles, as useAutoFitRows does: the strips above the card finish loading after mount, and an empty list never changes length to trigger a second measure - so the first, too-tall height stuck and the page scrolled (QA #56). */
    const settle = [120, 350, 800, 1600].map(ms => window.setTimeout(recompute, ms));
    // Not observing the page root: the "What We Are Doing Here" box animates its
    // height on expand/collapse, so observing the root fired this recompute every
    // animation frame and visibly disturbed the layout. Recompute only on mount
    // and on genuine window resizes instead.
    window.addEventListener('resize', recompute);
    return () => { window.removeEventListener('resize', recompute); cancelAnimationFrame(raf); settle.forEach(window.clearTimeout); };
  }, [filtered.length]);

  const onDelete = async () => {
    if (!pendingDelete) return;
    try { await api.delete(`/clm/tnc-library/${pendingDelete.id}`); toast.success('Deleted', pendingDelete.category); setPendingDelete(null); reload(); }
    catch (e: any) {
      toast.error('Delete failed', e?.response?.data?.message ?? 'Could not delete');
      // 409 = it became used since the list loaded: close and reload so the row shows locked.
      if (e?.response?.status === 409) { setPendingDelete(null); reload(); }
    }
  };

  // Segments with their regulatory tier — drives the wizard's tier-filtered
  // picker (highly → single, less → multi).
  const segOpts = useMemo(
    () => segs.filter(s => s.name).map(s => ({ name: s.name, regulatory_status: s.regulatory_status, code: s.code })),
    [segs],
  );

  return (
    <div className="clm-page-card">
      <div className="clm-tabs-bar" style={{ justifyContent: 'space-between' }}>
        <SubHead title="Terms and Conditions Entries" count={rows.length}
          sub="Segment-wise Terms &amp; Conditions, matched to a product's segment."
          tabs={[
            { key: 'highly', label: 'Highly Regulatory', count: rows.filter(r => r.regulatory !== 'less').length,
              icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg> },
            { key: 'less', label: 'Less Regulatory', count: rows.filter(r => r.regulatory === 'less').length,
              icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg> },
          ]}
          active={statusFilter}
          onTab={(k) => { setStatusFilter(k as 'all' | 'highly' | 'less'); setPage(1); }} />
        <div className="clm-search clm-search-grow">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
          <input autoComplete="off" type="text" placeholder="Search Terms and Conditions library…" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} />
          <SearchClear show={search} onClear={() => { setSearch(''); setPage(1); }} />
        </div>
        {/* 214, not 190: the funnel takes about 22px of the label's room and
            "Highly Regulatory" needs all of it. */}
        {/* Hidden on the Master Control Center, where the tabs above replace it. */}
        <div className="clm-filter-ms clm-status-dd" style={{ width: 214, flex: '0 0 auto' }}>
          <svg className="clm-filter-ico" width="14" height="14" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z" />
          </svg>
          <MasterSelect
            value={statusFilter}
            placeholder="Status"
            options={[
              { value: 'all',    label: 'Status: All' },
              { value: 'highly', label: 'Highly Regulatory' },
              { value: 'less',   label: 'Less Regulatory' },
            ]}
            onChange={(v) => { setStatusFilter((v || 'all') as 'all' | 'highly' | 'less'); setPage(1); }}
          />
        </div>
        <Tooltip label="Draft a new reusable Terms and Conditions block">
          <button className="clm-add-btn" onClick={() => { setEditing(null); setModalOpen(true); }}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.6"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            Add Terms and Conditions
          </button>
        </Tooltip>
      </div>

      <div className="clm-tab-body has-data">
          {/* Stretched, as the sibling panes are — see the note on the
              Document Category pane. */}
          <div className={`clm-table-wrap clm-table-fill ${isEmpty ? 'clm-fill-empty' : ''}`} ref={scrollRef} style={{ minHeight: fillH, maxHeight: fillH }}>
            <div className="clm-tscroll"><table className="clm-table">
              <thead><tr>
                <th style={{ width: 52, textAlign: 'center' }}>SR. NO</th>
                <th style={{ width: 170, textAlign: 'center' }}>Terms and Conditions ID</th>
                {/* Left, header and cells: the chips differ in width, and centred
                    they started at a different x on every row (QA #45). */}
                <th style={{ width: 150, textAlign: 'left' }}>SEGMENT</th>
                <th style={{ width: 150, textAlign: 'center' }}>STATUS</th>
                <th>DOCUMENT CATEGORY</th>
                <th style={{ width: 90, textAlign: 'center' }}>ACTIONS</th>
              </tr></thead>
              <tbody>
                {loading && <ClmSkeletonRows cols={6} />}
                {!loading && slice.map((r, i) => (
                  <tr key={r.id}>
                    <td className="clm-td-num">{start + i + 1}</td>
                    <td style={{ textAlign: 'center' }}>
                      <Tooltip label={`Auto-generated Terms and Conditions ID · ${r.code}`}>
                        <span className="clm-code-pill">{r.code}</span>
                      </Tooltip>
                    </td>
                    <td style={{ textAlign: 'left' }}>
                      {(() => {
                        const list = (r.segment ?? '').split(',').map(s => s.trim()).filter(Boolean);
                        if (list.length === 0) return <span style={{ color: '#94a3b8', fontWeight: 700 }}>—</span>;
                        const extra = list.length - 1;
                        return (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, justifyContent: 'flex-start' }}>
                            <Tooltip label={`Segment scope · ${list[0]}`}>
                              <span className="clm-badge clm-badge-teal" style={{ display: 'inline-block', whiteSpace: 'nowrap', verticalAlign: 'middle' }}>{cutSeg(list[0])}</span>
                            </Tooltip>
                            {extra > 0 && (
                              <Tooltip label="View all segments">
                                <button
                                  type="button"
                                  onClick={e => {
                                    if (segPop?.id === r.id) { setSegPop(null); return; }
                                    const b = e.currentTarget.getBoundingClientRect();
                                    // Open upwards when the space below can't hold the list.
                                    const estH = Math.min(280, 34 + list.length * 30);
                                    const below = window.innerHeight - b.bottom - 12;
                                    const above = b.top - 12;
                                    const flipUp = below < estH && above > below;
                                    setSegPop({ id: r.id, names: list, x: b.left, y: flipUp ? b.top - 4 : b.bottom + 4, flipUp, maxH: Math.max(120, Math.min(280, flipUp ? above : below)) });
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
                      {/* Debit/Credit Note documents carry no regulatory tier → "—". */}
                      {r.regulatory ? (
                        <span className={`clm-badge ${r.regulatory === 'less' ? 'clm-badge-green' : 'clm-badge-red'}`}>
                          <span className="clm-badge-dot" />
                          {r.regulatory === 'less' ? 'Less Regulatory' : 'Highly Regulatory'}
                        </span>
                      ) : (
                        <span style={{ color: '#94a3b8', fontWeight: 700 }}>—</span>
                      )}
                    </td>
                    <TruncCell value={r.category} />
                    <td style={{ textAlign: 'center' }}>
                      <div className="clm-actions">
                        <Tooltip label={`Edit Terms and Conditions — ${r.category}`}>
                          <button className="clm-act clm-act-edit" aria-label="Edit" onClick={() => { setEditing(r); setModalOpen(true); }}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></svg></button>
                        </Tooltip>
                        {/* Locked once Proforma Invoices print it, as Authority / DD lock theirs. The
                            click still answers (a toast) instead of being a dead button. */}
                        <Tooltip label={r.in_use
                          ? `Used by ${r.used_count ?? 0} document${r.used_count === 1 ? '' : 's'} (${(r.used_in ?? []).slice(0, 3).join(', ')}${(r.used_count ?? 0) > 3 ? '…' : ''}) — can't delete`
                          : `Delete Terms and Conditions — ${r.category}`}>
                          <button className="clm-act clm-act-del" aria-label="Delete"
                            style={r.in_use ? { opacity: 0.32, cursor: 'not-allowed' } : undefined}
                            onClick={() => {
                              if (r.in_use) { toast.warning('Terms and Conditions locked', `${r.code} is printed on ${r.used_count ?? 0} document${r.used_count === 1 ? '' : 's'} (Proforma Invoices / Purchase Orders), so it can't be deleted.`); return; }
                              setPendingDelete(r);
                            }}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg></button>
                        </Tooltip>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            {isEmpty && (
              <div className="clm-empty" style={{ flex: 1 }}>
                <div className="clm-empty-ico">{ICO.bTnc}</div>
                <div className="clm-empty-title">{search.trim() || statusFilter !== 'all' ? 'No matching Terms and Conditions blocks' : 'No Terms and Conditions blocks yet'}</div>
                <div className="clm-empty-sub">{search.trim() || statusFilter !== 'all' ? 'No results match the current search.' : 'Click + Add Terms and Conditions to create the first record.'}</div>
              </div>
            )}
            {!loading && (
              <WorklistPager total={filtered.length} page={safePage} pageSize={rpp} onPage={setPage} onPageSize={(n) => { autoFitRef.current = false; setRpp(n); setPage(1); }} />
            )}
          </div>
      </div>

      {pendingDelete && createPortal(<DeleteConf title="Delete Terms and Conditions block?" sub={`${pendingDelete.category} (${pendingDelete.code}) will be removed.`} onCancel={() => setPendingDelete(null)} onConfirm={onDelete} />, document.body)}

      {/* All-segments popover (opened from the +N badge in the SEGMENT column) */}
      {segPop && createPortal(
        <>
          <div onClick={() => setSegPop(null)} style={{ position: 'fixed', inset: 0, zIndex: 600 }} />
          {/* overflowX hidden and every name cut at 15 characters (full name in
              the tooltip): a long segment name used to widen its pill past the
              210px card and put a horizontal scrollbar under the list. */}
          <div className="clm-pop" style={{ position: 'fixed', left: Math.min(segPop.x, window.innerWidth - 230), top: segPop.flipUp ? undefined : segPop.y, bottom: segPop.flipUp ? (window.innerHeight - segPop.y) : undefined, zIndex: 601, width: 210, maxHeight: segPop.maxH, overflowY: 'auto', overflowX: 'hidden', borderRadius: 12, padding: 8 }}>
            <div className="clm-pop-title" style={{ fontSize: 8, fontWeight: 800, letterSpacing: '.1em', textTransform: 'uppercase', padding: '4px 8px 7px' }}>Segments ({segPop.names.length})</div>
            {segPop.names.map((name, i) => (
              <div key={i} className={i % 2 ? 'clm-pop-row-alt' : ''} style={{ display: 'flex', alignItems: 'center', padding: '6px 8px', borderRadius: 8, minWidth: 0 }}>
                <Tooltip label={name} position="top" zIndex={700} disabled={name.length <= SEG_CUT}>
                  <span className="clm-badge clm-badge-teal" style={{ whiteSpace: 'nowrap' }}>{cutSeg(name)}</span>
                </Tooltip>
              </div>
            ))}
          </div>
        </>,
        document.body
      )}

      <ClmTncWizardModal
        open={modalOpen}
        existing={editing}
        cats={cats}
        segments={segOpts}
        library={rows}
        nextCode={editing?.code ?? nextTncCode}
        onClose={() => { setModalOpen(false); setEditing(null); }}
        onSaved={() => { setModalOpen(false); setEditing(null); reload(); }}
      />
    </div>
  );
}

