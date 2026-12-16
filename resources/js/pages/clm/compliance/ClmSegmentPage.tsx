import { useEffect, useRef, useState } from 'react';
import TableFooter from "../../../components/ui/TableFooter";
import { createPortal } from 'react-dom';
import api from '../../../api';
import { ShimmerClmMaster } from '../../../components/ui/Shimmer';
import { useLocation, useNavigate } from 'react-router-dom';
import { Modal } from 'reactstrap';
import { MasterFormStyles, MasterSavingLock } from '../../master/masterFormKit';
import '../../../../css/master.css';
import '../../p2p/p2p-common.css';
import '../../inventory-management/warehouse/warehouse-master.css';
import { useToast } from '../../../contexts/ToastContext';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { CLM_CSS, usePagedList, useAutoFitRows } from '../shared/clmShared';
import { ClmPageHeader, ClmBrefBox, ICO } from '../shared/ClmPageShell';
import Tooltip from '../../../components/ui/Tooltip';
import DeleteConfirmModal from '../../../components/ui/DeleteConfirmModal';
import { MasterSelect } from '../../../components/ui/MasterSelect';
import { ClmSkeletonRows, TruncCell, useScrollLock } from '../shared/clmCommon';
import { bustCustomerMasterBundle } from '../../sales/core-masters/customer/customerBundleCache';
import { bustProductMasterBundle } from '../../p2p/p2p-master-management/product-management/productBundleCache';
import { bustVendorMasterBundle } from '../../p2p/p2p-master-management/supplier-management/vendorBundleCache';
import SearchClear from '../../../components/ui/SearchClear';

function bustSegmentConsumerBundles(): void {
  bustCustomerMasterBundle();
  bustProductMasterBundle();
  bustVendorMasterBundle();
}

const clipName = (s?: string | null, n = 40) => (s && s.length > n ? s.slice(0, n) + '…' : (s ?? ''));

export type Reg = 'highly' | 'less';
export type BC  = 'allowed' | 'not_allowed';
export type SegStatus = 'active' | 'inactive';

export type Segment = {
  id: number; code: string; name: string;
  regulatory_status: Reg; buyer_consignee: BC; status: SegStatus;
  in_use?: boolean; used_in?: string[];
};
type Counts = { all: number; highly: number; less: number };

export type SegmentForm = {
  name: string;
  regulatory_status: Reg;
  buyer_consignee: BC;
  status: SegStatus;
};

export type SaveResult = { ok: true } | { ok: false; fieldErrors?: Record<string, string> };

export function nextSegmentCode(rows: { code: string }[]): string {
  let maxN = 0;
  const taken = new Set<string>();
  for (const r of rows) {
    const m = /^SG?-(\d+)$/.exec(r.code ?? '');
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxN) maxN = n;
    }
    if (r.code) taken.add(r.code);
  }
  let n = maxN;
  let code: string;
  do {
    n++;
    code = `SG-${String(n).padStart(3, '0')}`;
  } while (taken.has(code));
  return code;
}

export default function ClmSegmentPage() {
  const toast = useToast();
  const confirm  = useConfirm();
  const navigate = useNavigate();
  // Opened from the Master Control Center (/master/segments): the Master-style Add / Edit form.
  const inMaster = useLocation().pathname.startsWith('/master');

  const [tab, setTab]           = useState<'all'|'highly'|'less'>('all');
  const [bcFilter, setBcFilter] = useState<'all'|'allowed'|'not'>('all');
  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => setReloadKey(k => k + 1);

  const params = {
    ...(tab !== 'all' ? { regulatory_status: tab } : {}),
    ...(bcFilter !== 'all' ? { buyer_consignee: bcFilter } : {}),
  };
  const { rows, total, loading, paramsPending, search, setSearch, page, setPage, rpp, setRpp, meta } =
    usePagedList<Segment, { counts: Counts }>('/clm/segments', reloadKey, params);
  const counts: Counts = meta.counts ?? { all: 0, highly: 0, less: 0 };
  const narrowed = !!search.trim() || bcFilter !== 'all';

  const [booted, setBooted] = useState(false);
  useEffect(() => { if (!loading) setBooted(true); }, [loading]);

  /* Skeleton before the first answer and on a tab / Customer-Consignee filter
     switch (the rows on screen belong to the other tab). NOT on a search
     keystroke or a page move: the last answer stays as it is until the new one
     lands, so the table does not blank and jump on every letter typed.
     paramsPending flips in the same render as the click. The old check updated
     "which tab the rows answer" whenever loading was false, and in the render
     right after the click loading had not turned true yet, so it marked the
     old rows as the new tab's and the shimmer never showed. */
  /* Hold the skeleton a short beat on every tab / filter switch, like the
     Customers list does: the answer usually lands in a few ms, so without
     this the shimmer flashes too fast to see and the rows just swap. */
  const [switching, setSwitching] = useState(false);
  const switchedOnce = useRef(false);
  useEffect(() => {
    if (!switchedOnce.current) { switchedOnce.current = true; return; }
    setSwitching(true);
    const t = window.setTimeout(() => setSwitching(false), 450);
    return () => window.clearTimeout(t);
  }, [tab, bcFilter]);
  const firstLoad  = (loading && !booted) || paramsPending || switching;
  const isEmpty    = !firstLoad && rows.length === 0;
  /* There is deliberately no "refreshing" dim any more. A half-faded table
     reads as a rendering fault rather than a load, and it was what showed when
     the skeleton condition missed. Every in-flight state here shows the
     skeleton. */
  const start      = (page - 1) * rpp;
  const autoFitRef = useRef(true);
  const scrollRef  = useRef<HTMLDivElement | null>(null);
  const fillH      = useAutoFitRows(scrollRef, autoFitRef, setRpp, [total, tab], '/clm/segments');

  const topCodesRef = useRef<{ code: string }[]>([]);
  useEffect(() => {
    if (page === 1 && tab === 'all' && bcFilter === 'all' && !search.trim() && rows.length) topCodesRef.current = rows;
  }, [page, tab, bcFilter, search, rows]);

  useEffect(() => {
    if (!loading && rows.length === 0 && total > 0 && page > 1) setPage(Math.ceil(total / rpp));
  }, [loading, rows.length, total, page, rpp, setPage]);

  const [editing, setEditing]     = useState<Segment | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  useScrollLock(modalOpen);
  const [pendingDelete, setPendingDelete] = useState<Segment | null>(null);
  const [deleting, setDeleting] = useState(false);

  const onSave = async (form: SegmentForm, id?: number): Promise<SaveResult> => {
    try {
      let created: { id: number; name: string; code?: string } | null = null;
      if (id) { await api.put(`/clm/segments/${id}`, form); toast.success('Updated', `${clipName(form.name)} saved`); }
      else {
        const res = await api.post('/clm/segments', form);
        const row = res.data?.data;
        if (row?.id) created = { id: Number(row.id), name: String(row.name ?? form.name), code: row.code ? String(row.code) : undefined };
        toast.success('Added', `${clipName(form.name)} added`);
      }
      bustSegmentConsumerBundles();
      setModalOpen(false); setEditing(null); reload();

      if (created) {
        const go = await confirm({
          tone: 'teal',
          icon: 'file-list-3-line',
          title: 'Add a document rule?',
          message: (
            <>
              <b>{clipName(created.name)}</b> is saved. Set up its document rule now —
              the KYC, Due Diligence, Trade Licenses and Quality &amp; Compliance
              documents this segment requires?
            </>
          ),
          confirmLabel: 'Yes, add rule',
          cancelLabel: 'Not now',
        });
        if (go) {
          navigate('/clm/document-panel', { state: { openRuleForSegment: created } });
        }
      }
      return { ok: true };
    } catch (e: any) {
      const status = e?.response?.status as number | undefined;
      const err = e?.response?.data?.errors as Record<string, string[]> | undefined;
      const first = err ? Object.values(err)[0]?.[0] : undefined;
      const message = first ?? e?.response?.data?.message ?? 'Could not save';
      toast.error('Save failed', message);
      if (status === 409 && /already exists/i.test(message)) {
        return { ok: false, fieldErrors: { name: message } };
      }
      if (err?.name?.[0]) {
        return { ok: false, fieldErrors: { name: err.name[0] } };
      }
      return { ok: false };
    }
  };
  const onDelete = async () => {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    try { await api.delete(`/clm/segments/${pendingDelete.id}`); bustSegmentConsumerBundles(); toast.success('Deleted', `${clipName(pendingDelete.name)} removed`); setPendingDelete(null); reload(); }
    catch (e: any) { toast.error('Delete failed', e?.response?.data?.message ?? 'Could not delete'); }
    finally { setDeleting(false); }
  };

  return (
    <div className="clm-root seg-page">
      <style>{CLM_CSS}</style>
      {loading && !booted && <ShimmerClmMaster cols={6} />}
      <style>{`
        .clm-root .clm-tabs-bar .seg-toolbar {
          margin-left: auto; display: flex; align-items: center; gap: 8px;
          /* nowrap, and min-width:0 so the group shrinks instead.
             These two go together. Wrap was fine while the search was a rigid
             500px - nothing inside could ever overflow. The moment the search
             was allowed to flex, the toolbar's own wrap caught it first and
             dropped it BELOW the filter, two stacked controls in the corner.
             min-width:0 is what lets the group give way at all: a flex item
             will not shrink past its content without it, which is what pushed
             the tab rail onto its own line in the first place. */
          flex-wrap: nowrap; min-width: 0;
        }
        /* 500px — the width every other CLM list search uses. This bar was
           300px, which next to the Authority or KYC search on the same module
           read as a different control. The filter select beside it simply sits
           200px further left; the tab rail ends well clear of it. */
        .clm-root .clm-tabs-bar .seg-search {
          /* 500 is the width it WANTS, not a width it holds. It was
             flex: 0 0 auto at a flat 500px, so the one elastic control on the
             bar could not give a pixel: once the rail, the filter and the
             search exceeded the row, the bar wrapped and left a void beside
             the tabs (QA, Ritika 23/10) instead of the search simply getting
             shorter. It now shrinks to 240 before anything wraps.
             Note the 1280 rule below keys off the VIEWPORT while this bar
             lives in a content column narrower than it - on a small laptop
             the column is under 1280 while the window is not, so that rule
             never fired on the screens that needed it. Shrinking does not
             depend on a breakpoint being right. */
          flex: 1 1 500px; width: auto; min-width: 240px; max-width: 500px;
          transition: border-color .15s ease, box-shadow .15s ease;
        }
        /* The funnel, its placement and the toggle's left padding all come
           from .clm-filter-ms in clmShared.ts, shared with the T&C status
           filter. Only this page's own paint lives here. */
        /* align-self so the shorter control centres on the row instead of
           stretching back to the row's height. */
        .clm-root .seg-filter-ms { flex: 0 0 auto; align-self: center; }
        .clm-root .seg-filter-ms .master-select-toggle {
          /* 42, against the search's 48. It used to be 48 too — the same box,
             measured top 256 bottom 304 on both — but it read as the bigger of
             the two because it carries more weight: tighter corners (8 against
             11) and a solid white fill where the search is a pale gradient
             that sinks into the toolbar. Equal height on unequal weight does
             not look equal. Dropping 6px and opening the corners to 10 puts
             the search first, which is the right order: you search here far
             more often than you filter.
             The 500px search is untouched. */
          height: 42px; padding-right: 12px;
          border: 1.5px solid rgba(6,182,212,.22); border-radius: 10px;
          background: #fff; color: #0c4a6e; font-size: 12.5px; font-weight: 600;
          box-shadow: 0 1px 4px rgba(6,182,212,.07);
          transition: border-color .15s ease, box-shadow .15s ease;
        }
        .clm-root .seg-filter-ms .master-select-value { color: #0c4a6e; }
        .clm-root .seg-filter-ms .master-select-toggle:hover:not(:disabled) { border-color: rgba(8,145,178,.45); box-shadow: 0 1px 4px rgba(6,182,212,.12); }
        .clm-root .seg-filter-ms .master-select-wrap.show .master-select-toggle { border-color: #0891b2 !important; box-shadow: 0 0 0 3px rgba(8,145,178,.12) !important; }
        .clm-root .seg-filter-ms .master-select-chev { font-size: 16px; color: #94a3b8; }
        .clm-root .seg-filter-ms .master-select-wrap.show .master-select-chev { color: #0891b2; }
        div.master-select-menu.dropdown-menu.seg-filter-menu { border: 1.5px solid rgba(6,182,212,.22) !important; border-radius: 8px !important; box-shadow: 0 10px 24px rgba(8,145,178,.14), 0 2px 6px rgba(15,23,42,.05) !important; }
        /* Matches the toggle at 12.5 — the closed control and the list it
           opens are the same text, so they read wrong at different sizes. */
        .seg-filter-menu .master-select-item { font-size: 12.5px !important; color: #0c4a6e !important; }
        .seg-filter-menu .master-select-item:hover, .seg-filter-menu .master-select-item:focus { background: rgba(6,182,212,.08) !important; color: #0e7490 !important; }
        .seg-filter-menu .master-select-item.active { background: rgba(6,182,212,.12) !important; color: #0891b2 !important; }
        [data-bs-theme="dark"] .clm-root .seg-filter-ms .master-select-toggle { background: #1e293b; border-color: rgba(6,182,212,.25); color: #e2e8f0; }
        [data-bs-theme="dark"] .clm-root .seg-filter-ms .master-select-value { color: #e2e8f0; }
        [data-bs-theme="dark"] div.master-select-menu.dropdown-menu.seg-filter-menu { background-color: #1e293b !important; border-color: rgba(6,182,212,.25) !important; }
        [data-bs-theme="dark"] .seg-filter-menu .master-select-item { color: #e2e8f0 !important; }
        [data-bs-theme="dark"] .seg-filter-menu .master-select-item:hover, [data-bs-theme="dark"] .seg-filter-menu .master-select-item:focus { background: rgba(6,182,212,.16) !important; color: #a5f3fc !important; }
        [data-bs-theme="dark"] .seg-filter-menu .master-select-item.active { background: rgba(6,182,212,.22) !important; color: #67e8f9 !important; }
        /* Responsive by the BAR's width, not the viewport's: the bar sits in a
           content column beside the sidebar, so a viewport breakpoint fired at
           the wrong sizes (QA #26). The bar is a size container; its parts
           answer to the room it actually has. */
        .clm-root .clm-tabs-bar.seg-bar { container: segbar / inline-size; }
        /* Tabs + filter + search no longer fit on one row (a small laptop, or
           a zoomed page): everything goes compact - smaller tabs, a 236px
           filter and a search capped at 320px - and the toolbar takes its own
           row from the left instead of hanging at the right edge.
           Selectors carry .seg-page so they outrank the Master skin's
           .clm-mc .clm-root .clm-tabs-bar .clm-search (and its 48px filter),
           which otherwise kept the search wide and pushed it right. */
        @container segbar (max-width: 1180px) {
          .clm-root.seg-page .clm-tabs-bar .clm-tabrail { height: 40px; gap: 2px; padding: 3px; }
          .clm-root.seg-page .clm-tabs-bar .clm-tabrail .clm-tab { height: 32px; gap: 5px; padding: 0 9px; font-size: 11px; }
          .clm-root.seg-page .clm-tabs-bar .clm-tabrail .clm-tab svg { width: 13px; height: 13px; }
          .clm-root.seg-page .clm-tabs-bar .clm-tabrail .clm-tab .clm-tab-count { padding: 1px 6px; font-size: 10px; }
          .clm-root.seg-page .clm-tabs-bar .seg-tab-word { display: none; }
          /* Basis 0 + min-width 0: the toolbar never asks for more than the
             room beside the tabs, so the bar keeps one row; filter and search
             share that room and shrink within it. */
          .clm-root.seg-page .clm-tabs-bar .seg-toolbar { flex: 1 1 0; min-width: 0; margin-left: 0; justify-content: flex-end; }
          .clm-root.seg-page .clm-tabs-bar .seg-filter-ms { flex: 0 1 212px; min-width: 150px; width: auto !important; }
          .clm-root.seg-page .clm-tabs-bar .clm-filter-ms.seg-filter-ms .master-select-toggle { height: 36px; min-height: 36px; font-size: 11px; }
          /* Shrink factor 100 against the filter's 1: the search gives way
             first, down to 120px, so the filter keeps its full label
             ("Customer ≠ Consignee: All") for as long as there is room. */
          .clm-root.seg-page .clm-tabs-bar .clm-search.seg-search { flex: 0 100 260px; width: auto; min-width: 120px; max-width: 260px; height: 36px; margin-left: 0; }
        }
        /* Narrow: the tab rail scrolls sideways rather than wrapping out of its
           48px capsule, and the filter and the search each get a full row. */
        @container segbar (max-width: 720px) {
          .clm-root .clm-tabs-bar .clm-tabrail { flex: 0 0 auto; width: 100%; max-width: 100%; flex-wrap: nowrap; overflow-x: auto; overflow-y: hidden; scrollbar-width: none; }
          .clm-root .clm-tabs-bar .clm-tabrail::-webkit-scrollbar { display: none; }
          .clm-root .clm-tabs-bar .clm-tabrail .clm-tab { flex: 0 0 auto; }
          .clm-root .clm-tabs-bar .seg-toolbar { flex-wrap: wrap; }
          .clm-root.seg-page .clm-tabs-bar .seg-toolbar { flex: 0 0 auto; width: 100%; }
          .clm-root.seg-page .clm-tabs-bar .seg-filter-ms { flex: 0 0 auto; width: 100% !important; }
          .clm-root.seg-page .clm-tabs-bar .clm-search.seg-search { flex: 0 0 auto; width: 100%; max-width: none; }
        }
        /* Columns keep a readable width; a narrow card scrolls the table
           sideways inside .clm-tscroll instead of crushing it. */
        .clm-root .seg-table { min-width: 720px; }
        /* Header (900px and below, where the shared rule wrapped the strip
           and stretched both buttons): heading and both buttons stay on one
           row. The buttons keep their own compact width; the subtitle gives
           way with an ellipsis rather than pushing them to a second row. */
        /* The Master skin gives the strip no vertical padding (padding: 0
           12px), so its 40px buttons ran edge to edge. A little air, and
           smaller buttons on smaller / zoomed screens. */
        .clm-root.seg-page .clm-head-strip { padding-top: 6px; padding-bottom: 6px; }
        @media (max-width: 1280px) {
          .clm-root.seg-page .clm-head-strip .mc-back-btn,
          .clm-root.seg-page .clm-head-strip .clm-add-btn { height: 32px; padding: 0 12px; font-size: 11px; border-radius: 9px; }
          .clm-root.seg-page .clm-head-strip .mc-back-btn svg { width: 13px; height: 13px; }
        }
        @media (max-width: 900px) {
          .clm-root.seg-page .clm-head-strip { flex-direction: row; flex-wrap: nowrap; align-items: center; gap: 8px; }
          .clm-root.seg-page .clm-head-strip-left { flex: 1 1 auto; min-width: 0; }
          .clm-root.seg-page .clm-head-strip-text { min-width: 0; }
          .clm-root.seg-page .clm-head-strip-title,
          .clm-root.seg-page .clm-head-strip-sub { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .clm-root.seg-page .clm-head-strip .mc-back-btn,
          .clm-root.seg-page .clm-head-strip .clm-add-btn {
            flex: 0 0 auto; width: auto; margin-left: 0;
          }
        }
        /* A phone has no room for all three on one line: the buttons drop
           under the heading, still compact and side by side. */
        @media (max-width: 560px) {
          .clm-root.seg-page .clm-head-strip { flex-wrap: wrap; }
          .clm-root.seg-page .clm-head-strip-left { flex: 1 1 100%; }
          .clm-root.seg-page .clm-head-strip .mc-back-btn { margin-left: auto; }
        }
        /* Short viewport (a page zoomed to 175% is ~415px tall): the header
           strip (58px) and the "What We Are Doing Here" box (52px) left room
           for the column headings and not one row. Both go to a slim 40 / 34,
           the gaps and the toolbar's padding tighten, and that returns about
           one row's height to the table. Keyed on HEIGHT, so a normal screen
           keeps the full-size strips. */
        @media (max-height: 600px) {
          .clm-root.seg-page { gap: 5px; }
          .clm-root.seg-page .clm-head-strip { min-height: 40px; padding-top: 4px; padding-bottom: 4px; border-radius: 12px; }
          .clm-root.seg-page .clm-head-strip-ico { width: 28px; height: 28px; border-radius: 9px; box-shadow: 0 0 0 2px rgba(6,182,212,.22), 0 2px 6px rgba(8,145,178,.35); }
          .clm-root.seg-page .clm-head-strip-ico svg { width: 15px; height: 15px; }
          .clm-root.seg-page .clm-head-strip-dot { width: 8px; height: 8px; }
          .clm-root.seg-page .clm-head-strip-title { font-size: 13px; line-height: 1.15; }
          .clm-root.seg-page .clm-head-strip-sub { margin-top: 1px; line-height: 1.2; }
          .clm-root.seg-page .clm-head-strip .mc-back-btn,
          .clm-root.seg-page .clm-head-strip .clm-add-btn { height: 28px; padding: 0 11px; font-size: 11px; border-radius: 8px; }
          .clm-root.seg-page .clm-bref-head { min-height: 34px; padding-top: 4px; padding-bottom: 4px; }
          .clm-root.seg-page .clm-bref-ico { width: 26px; height: 26px; border-radius: 8px; box-shadow: 0 0 0 2px rgba(6,182,212,.20), 0 2px 6px rgba(8,145,178,.30); }
          .clm-root.seg-page .clm-bref-ico svg { width: 13px; height: 13px; }
          .clm-root.seg-page .clm-bref-mid { gap: 2px; }
          .clm-root.seg-page .clm-bref-toggle { width: 22px; height: 22px; border-radius: 7px; }
          .clm-root.seg-page .clm-tabs-bar.seg-bar { padding-top: 6px; padding-bottom: 6px; }
        }
      `}</style>

      <ClmPageHeader
        icon={ICO.hSeg}
        title="Segment Master"
        sub="Manage business segments, regulatory classifications, and trade compliance structures."
        addLabel="Add Segment"
        onAdd={() => { setEditing(null); setModalOpen(true); }}
      />

      <ClmBrefBox
        icon={ICO.bSeg}
        label="Segment Master"
        sub="Manage segment-wise trade, regulatory, and operational structures."
        steps={[
          { n: '01', title: 'Create Segment',                       desc: 'Create business or trade segments to classify operations and contracts.', icon: ICO.grid },
          { n: '02', title: 'Set Regulatory Status',                desc: 'Define the regulatory classification applicable to this segment.',       icon: ICO.shield },
          { n: '03', title: 'Configure Customer & Consignee Rule',  desc: 'Define whether Customer ≠ Consignee is allowed for this segment.',       icon: ICO.users },
          { n: '04', title: 'Enable Operational Usage',             desc: 'Activate segment for use across contracts and operational workflows.',   icon: ICO.check },
        ]}
      />

      <div className="clm-page-card">
        <div className="clm-tabs-wrap">
          <div className="clm-tabs-bar seg-bar">
            <div className="clm-tabrail">
            {/* Icons, not coloured dots — the same 15px / 24-grid glyph at
                strokeWidth 2.1 that Case to Case uses, stroked in currentColor so
                each one takes the tab's own colour (white when selected, accent
                when not). A regulated segment gets a shield carrying an alert;
                a less regulated one the same shield, cleared. */}
            <button className={`clm-tab ${tab === 'all' ? 'active' : ''}`} onClick={() => { setTab('all'); setPage(1); }}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
              All<span className="seg-tab-word"> Segments</span> <span className="clm-tab-count">{counts.all}</span>
            </button>
            <button className={`clm-tab ${tab === 'highly' ? 'active' : ''}`} onClick={() => { setTab('highly'); setPage(1); }}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" /></svg>
              Highly Regulated<span className="seg-tab-word"> Segments</span> <span className="clm-tab-count">{counts.highly}</span>
            </button>
            <button className={`clm-tab ${tab === 'less' ? 'active' : ''}`} onClick={() => { setTab('less'); setPage(1); }}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><polyline points="9 12 11 14 15 10" /></svg>
              Less Regulated<span className="seg-tab-word"> Segments</span> <span className="clm-tab-count">{counts.less}</span>
            </button>
            </div>
              <div className="seg-toolbar">
                {/* 240, not 216: the funnel takes 22px of the label's room and
                    at the old width "Customer ≠ Consignee: All" lost its "All"
                    to an ellipsis — the selected value is the one thing this
                    control has to say. */}
                <div className="seg-filter-ms clm-filter-ms" style={{ width: 240 }}>
                  <svg className="clm-filter-ico" width="14" height="14" viewBox="0 0 24 24" fill="none"
                    stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z" />
                  </svg>
                  <MasterSelect
                    value={bcFilter}
                    placeholder="Customer ≠ Consignee"
                    options={[
                      { value: 'all',     label: 'Customer ≠ Consignee: All' },
                      { value: 'allowed', label: 'Allowed' },
                      { value: 'not',     label: 'Not Allowed' },
                    ]}
                    onChange={(v) => { setBcFilter((v || 'all') as 'all'|'allowed'|'not'); setPage(1); }}
                    searchable={false}
                    menuClassName="seg-filter-menu"
                  />
                </div>
                <div className="clm-search seg-search">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
                  <input autoComplete="off" type="text" placeholder="Search segments…" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} />
                  <SearchClear show={search} onClear={() => { setSearch(''); setPage(1); }} />
                </div>
              </div>
          </div>

          <div className="clm-tab-body has-data">
              <div className={`clm-table-wrap clm-table-fill ${isEmpty ? 'clm-fill-empty' : ''}`} ref={scrollRef} style={{ minHeight: fillH, maxHeight: fillH }}>
                <div className="clm-tscroll"><table className="clm-table seg-table" style={{ tableLayout: 'fixed', width: '100%' }}>
                  <thead><tr>
                    <th style={{ width: '6%', textAlign: 'center' }}>SR. NO</th>
                    <th style={{ width: '12%', textAlign: 'center' }}>SEGMENT ID</th>
                    <th style={{ width: '28%' }}>SEGMENT NAME</th>
                    <th style={{ width: '19%', textAlign: 'center' }}>REGULATORY STATUS</th>
                    <th style={{ width: '20%', textAlign: 'center' }}>CUSTOMER ≠ CONSIGNEE</th>
                    <th style={{ width: '15%', textAlign: 'center' }}>ACTIONS</th>
                  </tr></thead>
                  <tbody>
                    {firstLoad && <ClmSkeletonRows rows={rpp} cols={6} />}
                    {!firstLoad && rows.map((r, i) => (
                      <tr key={r.id}>
                        <td className="clm-td-num">{start + i + 1}</td>
                        <td style={{ textAlign: 'center' }}><span className="clm-code-pill">{r.code}</span></td>
                        <TruncCell value={r.name} shown={clipName(r.name, 35)} style={{ maxWidth: 'none' }} />
                        <td style={{ textAlign: 'center' }}>
                          <span className={`clm-badge ${r.regulatory_status === 'highly' ? 'clm-badge-red' : 'clm-badge-emerald'}`}>
                            <span className="clm-badge-dot" />
                            {r.regulatory_status === 'highly' ? 'Highly Regulated' : 'Less Regulated'}
                          </span>
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <span className={`clm-badge ${r.buyer_consignee === 'allowed' ? 'clm-badge-green' : 'clm-badge-red'}`}>
                            <span className="clm-badge-dot" />
                            {r.buyer_consignee === 'allowed' ? 'Allowed' : 'Not Allowed'}
                          </span>
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <div className="clm-actions">
                            <Tooltip label="Edit segment">
                              <button type="button" aria-label="Edit segment" className="clm-act clm-act-edit" onClick={() => { setEditing(r); setModalOpen(true); }}>
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></svg>
                              </button>
                            </Tooltip>
                            <Tooltip label={r.in_use
                              ? `In use by ${(r.used_in || []).join(', ')} — can't delete`
                              : 'Delete segment'}>
                              <button
                                type="button"
                                aria-label="Delete segment"
                                className="clm-act clm-act-del"
                                aria-disabled={r.in_use || undefined}
                                onClick={() => { if (r.in_use) return; setPendingDelete(r); }}
                                style={r.in_use ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}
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
                    <div className="clm-empty-ico">{ICO.bSeg}</div>
                    <div className="clm-empty-title">
                      {narrowed ? 'No Matching Segments' : <>
                        {tab === 'all'    && 'No Segments Yet'}
                        {tab === 'highly' && 'No Highly Regulated Segments'}
                        {tab === 'less'   && 'No Less Regulated Segments'}
                      </>}
                    </div>
                    <div className="clm-empty-sub">{!narrowed && counts.all === 0 ? 'Click "+ Add Segment" to create your first segment entry.' : 'No segments match the current tab / search.'}</div>
                  </div>
                )}
                {!firstLoad && (
                  <TableFooter total={total} page={page} pageSize={rpp} onPage={setPage} onPageSize={(n) => { autoFitRef.current = false; setRpp(n); setPage(1); }} />
                )}
              </div>
          </div>
        </div>
      </div>

      {modalOpen && (
        <SegmentModal
          masterLook={inMaster}
          existing={editing}
          nextCode={nextSegmentCode(topCodesRef.current)}
          existingSegments={rows.filter(r => r.id !== editing?.id)}
          onClose={() => { setModalOpen(false); setEditing(null); }}
          onSave={(form) => onSave(form, editing?.id)}
        />
      )}

      <DeleteConfirmModal
        open={!!pendingDelete}
        title="Delete Segment"
        itemName={pendingDelete ? `${pendingDelete.name} (${pendingDelete.code})` : undefined}
        subMessage="This segment will be permanently removed. The action cannot be undone."
        loading={deleting}
        onClose={() => setPendingDelete(null)}
        onConfirm={onDelete}
      />
    </div>
  );
}

export function SegmentModal(props: {
  existing: Segment | null; nextCode: string; existingSegments?: { name: string; regulatory_status?: string }[];
  onClose: () => void; onSave: (f: SegmentForm) => SaveResult | Promise<SaveResult> | void | Promise<void>;
  /** The Master page's form look (teal header, field card, footer). Used from the Master Control
   *  Center and the "+" in the Service form; the CLM page keeps its own look. */
  masterLook?: boolean;
}) {
  const { existing, nextCode, existingSegments = [], onClose, onSave, masterLook } = props;
  const isEdit = !!existing;

  const [name, setName]     = useState(existing?.name ?? '');
  const [reg, setReg]       = useState<Reg | ''>(existing?.regulatory_status ?? '');
  const [bc, setBc]         = useState<BC  | ''>(existing?.buyer_consignee   ?? '');
  const status: SegStatus = existing?.status ?? 'active';
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const inUse = isEdit && !!existing?.in_use;

  const handleSave = async () => {
    if (saving) return;
    const trimmed = name.trim();
    const next: Record<string, string> = {};
    if (!trimmed) next.name = 'Name is required';
    else if (trimmed.length > 255) next.name = 'Segment Name must be 255 characters or fewer';
    else if (/[<>]/.test(trimmed)) next.name = 'Segment Name cannot contain HTML characters (< or >)';
    else if (/(\bOR\b\s+\d+\s*=\s*\d+|--|;\s*(?:DROP|DELETE|INSERT|UPDATE|TRUNCATE|ALTER)\b|\bUNION\s+SELECT\b|javascript:|\bon\w+\s*=)/i.test(trimmed)) {
      next.name = 'Segment Name contains disallowed patterns (possible SQL/JS injection)';
    }
    else if (!/[A-Za-z0-9]/.test(trimmed)) next.name = 'Segment Name must contain meaningful text (letters or numbers, not only symbols)';
    else if (!/^[A-Za-z0-9\s\-.,()&/'%]+$/.test(trimmed)) {
      next.name = "Segment Name may only contain letters, numbers, spaces, and . , - ( ) & / ' %";
    }
    else {
      const lower = trimmed.toLowerCase();
      if (reg && existingSegments.some(s => s.name.trim().toLowerCase() === lower && s.regulatory_status === reg)) {
        next.name = `"${clipName(trimmed)}" already exists as ${reg === 'highly' ? 'Highly' : 'Less'} Regulated. Pick a different name or regulatory status.`;
      }
    }
    if (!reg) next.reg = 'Regulatory status is required';
    else if (inUse && reg !== existing?.regulatory_status) next.reg = "This segment is in use — its regulatory status can't be changed.";
    if (!bc)  next.bc  = 'Customer / Consignee rule is required';
    setErrors(next);
    if (Object.keys(next).length) return;
    setSaving(true);
    try {
      const result = await Promise.resolve(onSave({
        name: trimmed,
        regulatory_status: reg as Reg,
        buyer_consignee: bc as BC,
        status,
      }));
      if (result && result.ok === false && result.fieldErrors) {
        setErrors(prev => ({ ...prev, ...result.fieldErrors }));
      }
    } finally { setSaving(false); }
  };

  if (masterLook) {
    const lockHint = (what: string) => `${what} is locked because this segment is in use${existing?.used_in?.length ? ` by ${existing.used_in.join(', ')}` : ''}`;
    return (
      <>
        <MasterFormStyles />
        <Modal
          isOpen
          toggle={() => { /* explicit Cancel only */ }}
          centered
          modalClassName="master-modal mp-tealf seg-mf"
          contentClassName="whm-addmdl mp-tealf-content"
          backdropClassName="mp-tealf-backdrop"
          backdrop="static"
          keyboard={false}
          zIndex={1200}
        >
          <div className="spi-mdl-head">
            <div className="spi-mdl-head-left">
              <div className="spi-mdl-head-ico"><i className={isEdit ? 'ri-edit-2-line' : 'ri-apps-2-line'} style={{ fontSize: 20 }} /></div>
              <div className="min-w-0">
                <div className="spi-mdl-title">{isEdit ? 'Edit Segment' : 'Add Segment'}</div>
                <div className="spi-mdl-sub">{isEdit ? 'Update the details of this segment' : 'Fill in the details to register a new segment'}</div>
              </div>
            </div>
            <button type="button" className="spi-mdl-x" onClick={onClose} disabled={saving} aria-label="Close">
              <i className="ri-close-line" style={{ fontSize: 18 }} />
            </button>
          </div>
          <form onSubmit={(e) => { e.preventDefault(); void handleSave(); }} noValidate>
            <div className="modal-body mp-tealf-body">
              <fieldset disabled={saving} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
                <div className="whm-card">
                  <div className="row g-2">
                    <div className="col-md-12 master-field-row">
                      <label className="d-flex align-items-center gap-2">
                        <span>Segment Code</span>
                        {!isEdit && <span className="badge rounded-pill text-uppercase fw-semibold seg-mf-auto"><i className="ri-magic-line" style={{ fontSize: 10, marginRight: 3 }} />Auto</span>}
                      </label>
                      <div className="master-field">
                        <i className="ri-qr-code-line master-field-icon" />
                        <input className="form-control master-field-auto" value={isEdit ? existing!.code : nextCode} readOnly tabIndex={-1} />
                      </div>
                    </div>
                    <div className="col-md-12 master-field-row">
                      <label className="d-flex align-items-center gap-2">
                        <span>Segment Name<span className="req-star">*</span></span>
                        {!inUse && <span className={`seg-mf-count${name.length >= 255 ? ' is-full' : ''}`}>{name.length}/255</span>}
                      </label>
                      <div className="master-field">
                        <i className="ri-apps-2-line master-field-icon" />
                        <input className={`form-control${errors.name ? ' is-invalid' : ''}`} placeholder="e.g. Tobacco, Rice, Food Grade Ethanol" maxLength={255}
                          value={name} onChange={e => { setName(e.target.value); setErrors(p => ({ ...p, name: '' })); }}
                          readOnly={inUse} tabIndex={inUse ? -1 : undefined} autoFocus={!inUse} />
                      </div>
                      {inUse && <div className="seg-mf-hint">{lockHint('Segment name')} — renaming would break those records.</div>}
                      {errors.name && <div className="invalid-feedback" style={{ display: 'block', fontSize: 11.5, marginTop: 4 }}>{errors.name}</div>}
                    </div>
                    <div className="col-md-12 master-field-row">
                      <label className="d-flex align-items-center gap-2"><span>Regulatory Status<span className="req-star">*</span></span></label>
                      <div className="master-field sel">
                        <i className="ri-shield-check-line master-field-icon" />
                        <MasterSelect
                          value={reg}
                          invalid={!!errors.reg}
                          disabled={inUse}
                          placeholder="Select..."
                          options={[{ value: 'highly', label: 'Highly Regulated' }, { value: 'less', label: 'Less Regulated' }]}
                          onChange={(v) => { setReg(v as Reg); setErrors(p => ({ ...p, reg: '' })); }}
                        />
                      </div>
                      {inUse && <div className="seg-mf-hint">{lockHint('Regulatory status')} — re-classifying would break those records.</div>}
                      {errors.reg && <div className="invalid-feedback" style={{ display: 'block', fontSize: 11.5, marginTop: 4 }}>{errors.reg}</div>}
                    </div>
                    <div className="col-md-12 master-field-row">
                      <label className="d-flex align-items-center gap-2"><span>Customer ≠ Consignee<span className="req-star">*</span></span></label>
                      <div className="master-field sel">
                        <i className="ri-user-shared-line master-field-icon" />
                        <MasterSelect
                          value={bc}
                          invalid={!!errors.bc}
                          placeholder="Select..."
                          options={[{ value: 'allowed', label: 'Allowed' }, { value: 'not_allowed', label: 'Not Allowed' }]}
                          onChange={(v) => { setBc(v as BC); setErrors(p => ({ ...p, bc: '' })); }}
                        />
                      </div>
                      {errors.bc && <div className="invalid-feedback" style={{ display: 'block', fontSize: 11.5, marginTop: 4 }}>{errors.bc}</div>}
                    </div>
                  </div>
                </div>
              </fieldset>
            </div>
            <div className="spi-mdl-foot">
              <span className="whm-footnote"><i className="ri-information-line" style={{ fontSize: 15, color: '#0891b2' }} /> Fields marked * are required</span>
              <div className="spi-mdl-foot-btns">
                <button type="button" className="spi-mdl-cancel" disabled={saving} onClick={onClose}>Cancel</button>
                <button type="submit" className="spi-mdl-confirm" disabled={saving} aria-busy={saving || undefined}>
                  {saving ? <span className="spi-mdl-spin" aria-hidden /> : <i className="ri-check-line" style={{ fontSize: 16 }} />}
                  {saving ? (isEdit ? 'Updating...' : 'Saving...') : (isEdit ? 'Update Segment' : 'Save Segment')}
                </button>
              </div>
            </div>
          </form>
          {saving && <MasterSavingLock label={isEdit ? 'Updating segment…' : 'Saving segment…'} />}
        </Modal>
      </>
    );
  }

  return createPortal((
    <div className="clm-modal-bd">
      <div className="clm-modal">
        {saving && <div className="clm-saving-veil" aria-hidden />}
        <div className="clm-modal-head">
          <div className="clm-modal-head-left">
            <div className="clm-modal-head-ico">{isEdit ? (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            ) : (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
            )}</div>
            <div>
              <div className="clm-modal-head-title">{isEdit ? 'Edit Segment' : 'Add New Segment'}</div>
              <div className="clm-modal-head-sub">{isEdit ? 'Update the segment details below.' : 'Define a business or trade segment with regulatory classification and customer-consignee rules.'}</div>
            </div>
          </div>
          <button className="clm-modal-close" onClick={onClose} disabled={saving}>×</button>
        </div>

        <div className="clm-modal-body">
          <div className="clm-autocode">
            <div className="clm-autocode-ico"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg></div>
            <div className="clm-autocode-text">
              <div className="clm-autocode-label">{isEdit ? 'Segment Code' : 'Auto Generated Code'}</div>
              <div className="clm-autocode-val">{isEdit ? existing!.code : nextCode}</div>
            </div>
          </div>

          <div className="clm-modal-divider" />

          <div className="clm-field">
            <label className="clm-field-label">Segment Name <span className="clm-req">*</span>
              {/* Not shown when the name is locked: the hint under the field
                  explains why it cannot be typed in, so a count of characters
                  you are not allowed to change is noise. */}
              {!inUse && <span className={`clm-count ${name.length >= 255 ? 'is-full' : ''}`}>{name.length}/255</span>}
            </label>
            <input className={`clm-input ${errors.name ? 'clm-input-err' : ''}`} placeholder="e.g. Tobacco, Rice, Food Grade Ethanol" maxLength={255} value={name} onChange={e => { setName(e.target.value); setErrors(p => ({ ...p, name: '' })); }} readOnly={inUse} tabIndex={inUse ? -1 : undefined} style={inUse ? { background: 'var(--vz-secondary-bg)', color: 'var(--vz-secondary-color)', cursor: 'not-allowed' } : undefined} autoFocus={!inUse} />
            {inUse && <div style={{ fontSize: 11.5, color: 'var(--vz-secondary-color)', marginTop: 4 }}>Segment name is locked because this segment is in use{(existing?.used_in?.length) ? ` by ${existing.used_in.join(', ')}` : ''} — renaming would break those records.</div>}
            {errors.name && (
              /already exists/i.test(errors.name) ? (
                <div role="alert" className="clm-dup-alert" style={{
                  marginTop: 6,
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 8,
                  padding: '8px 10px',
                  borderRadius: 8,
                  fontSize: 12,
                  lineHeight: 1.4,
                  minWidth: 0,
                }}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, marginTop: 1 }}>
                    <circle cx="12" cy="12" r="10"/>
                    <line x1="12" y1="8" x2="12" y2="12"/>
                    <line x1="12" y1="16" x2="12.01" y2="16"/>
                  </svg>
                  <span style={{ minWidth: 0, overflowWrap: 'anywhere', wordBreak: 'break-word' }}><strong>Duplicate segment.</strong> {errors.name}</span>
                </div>
              ) : (
                <div className="clm-err">{errors.name}</div>
              )
            )}
          </div>

          <div className="clm-field">
            <label className="clm-field-label">Regulatory Status <span className="clm-req">*</span></label>
            <MasterSelect
              value={reg}
              invalid={!!errors.reg}
              disabled={inUse}
              placeholder="— Select —"
              options={[
                { value: 'highly', label: 'Highly Regulated' },
                { value: 'less',   label: 'Less Regulated' },
              ]}
              onChange={(v) => { setReg(v as Reg); setErrors(p => ({ ...p, reg: '' })); }}
            />
            {inUse && <div className="clm-field-hint">Regulatory status is locked because this segment is in use{(existing?.used_in?.length) ? ` by ${existing.used_in.join(', ')}` : ''} — re-classifying would break those records.</div>}
            {errors.reg && <div className="clm-err">{errors.reg}</div>}
          </div>

          <div className="clm-field">
            <label className="clm-field-label">Customer ≠ Consignee <span className="clm-req">*</span></label>
            <MasterSelect
              value={bc}
              invalid={!!errors.bc}
              placeholder="— Select —"
              options={[
                { value: 'allowed',     label: 'Allowed' },
                { value: 'not_allowed', label: 'Not Allowed' },
              ]}
              onChange={(v) => { setBc(v as BC); setErrors(p => ({ ...p, bc: '' })); }}
            />
            {errors.bc && <div className="clm-err">{errors.bc}</div>}
          </div>

        </div>

        <div className="clm-modal-foot">
          <button className="clm-btn-cancel" onClick={onClose} disabled={saving}>Cancel</button>
          <button className="clm-btn-save" onClick={() => void handleSave()} disabled={saving}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.5"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
            {saving ? 'Saving…' : (isEdit ? 'Update Segment' : 'Save Segment')}
          </button>
        </div>
      </div>
    </div>
  ), document.body);
}
