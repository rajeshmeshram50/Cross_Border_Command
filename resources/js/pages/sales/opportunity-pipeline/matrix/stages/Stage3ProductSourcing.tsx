import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import api from '../../../../../api';
import { VaultCheck } from '../../../../../components/evidence-vault/VaultDealDocs';
import {
  MasterHeaderButton, MasterIcon, MasterPicker, MasterPopupCard, MasterPopupEmpty, MasterPopupTableBox, MasterTable, MasterTabs,
  MkAction, MkCodeChip, MkCount, MkDash, MkLine, MkPill, MkSr, MkStack, TableFooter,
  type MasterColumn,
} from '../../../../../components/master-kit';
import { LeadTableSkeleton, svg } from '../../leadMeta';
import Tooltip from '../../../../../components/ui/Tooltip';
import { useToast } from '../../../../../contexts/ToastContext';
import type { Deal, RfqPath, RfqRow } from '../../../../p2p/procurement-management/rfq/data';
import { rfqApi } from '../../../../p2p/procurement-management/rfq/rfqApi';
import { dmy } from '../../../../p2p/procurement-management/sourcing-tracker/format';
import { useLookups } from '../../../../p2p/procurement-management/sourcing-tracker/useLookups';
import { currencyCode, isActiveStatus, leadProductColumns, useProductMaster, type LeadProductBase } from '../ProductDirectoryModal';
import type { StageProps } from './stageTypes';
import VendorMappingsModal, { useVendorMappings } from './VendorMappingsModal';
import '../../salesOpportunities.css';

const RfqForm = lazy(() => import('../../../../p2p/procurement-management/rfq/RfqForm'));
const RfqReport = lazy(() => import('../../../../p2p/procurement-management/rfq/RfqReport'));

type SourcingRow = LeadProductBase & {
  id: number;
  product_id: number;
  sourcing_status: 'required' | 'not_required' | null;
  procurement_done: boolean;
  procurement_id: number | null;
  rfq: { id: number; code: string } | null;
  vendor_count: number;
};
type RfqRef = { key: string; id: number | null; code: string | null };
type RfqPick = { itemId: number; qty: string; currency?: string };
type NewRfq = { path: RfqPath; deal: Deal; picks: RfqPick[] };

type Tab = 'all' | 'required' | 'not_required';
type Decision = 'required' | 'not_required';

const PER_PAGE = 10;
const FOCUS_GAP_MS = 1500;
const EMPTY_SET: ReadonlySet<number> = new Set();

const searchIcon = (size: number | null = null, sw = 2.2) => svg(<><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></>, size, sw);
const FILE_PLUS_ICON = svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="12" y1="18" x2="12" y2="12" /><line x1="9" y1="15" x2="15" y2="15" /></>, 13, 2.4);
const REPEAT_ICON = svg(<><polyline points="17 1 21 5 17 9" /><path d="M3 11V9a4 4 0 0 1 4-4h14" /><polyline points="7 23 3 19 7 15" /><path d="M21 13v2a4 4 0 0 1-4 4H3" /></>, 13, 2.4);

const ALL_ICON = svg(<><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></>);

const DECISION_LABEL: Record<Decision, string> = { required: 'Sourcing Required', not_required: 'Sourcing Not Required' };

const rfqOf = (r: SourcingRow): RfqRef | null => (r.rfq ? { key: `rfq-${r.rfq.id}`, id: r.rfq.id, code: r.rfq.code }
  : r.procurement_id != null ? { key: `proc-${r.procurement_id}`, id: null, code: null } : null);
const madeText = (rfq: RfqRef) => (rfq.code ? `RFQ already created (${rfq.code})` : 'Sourcing already started');
const toPick = (r: SourcingRow): RfqPick => ({ itemId: r.product_id, qty: Number(r.quantity) > 0 ? String(Number(r.quantity)) : '', currency: currencyCode(r.currency) || undefined });
const products = (n: number) => `${n} product${n === 1 ? '' : 's'}`;
const errorText = (e: any, fallback: string) => e?.response?.data?.message ?? fallback;

export default function Stage3ProductSourcing({ header, onNext, reloadLead, embedded, locked = false, readOnly = false, refreshTick, onProductsChanged, footAction, closedLead }: StageProps & { closedLead?: { shipment: string } }) {
  const toast = useToast();
  const leadId = header.leadId ?? null;
  const customerCountry = String((header.customerRow?.primary_address as { country?: string | null } | null | undefined)?.country ?? '');

  const [tab, setTab] = useState<Tab>('all');
  const [page, setPage] = useState<Record<Tab, number>>({ all: 1, required: 1, not_required: 1 });
  const [rows, setRows] = useState<SourcingRow[]>([]);
  const [loading, setLoading] = useState(!!leadId);
  const [savingIds, setSavingIds] = useState<ReadonlySet<number>>(EMPTY_SET);
  const [completing, setCompleting] = useState<string | null>(null);
  const [advancing, setAdvancing] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<number>>(EMPTY_SET);
  const [newRfq, setNewRfq] = useState<NewRfq | null>(null);
  const [report, setReport] = useState<RfqRow | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [rfqDates, setRfqDates] = useState<ReadonlyMap<number, string>>(new Map());
  const suppliers = useVendorMappings();
  const { info } = useProductMaster(rows.length > 0, rows.map(r => r.product_id));

  const frozen = locked ? 'PI is signed — sourcing cannot be changed.' : readOnly ? 'This lead is view-only — sourcing cannot be changed.' : '';
  const blocked = () => {
    if (frozen) toast.warning('Read-only opportunity', frozen);
    return !!frozen || !leadId;
  };

  const fetchRows = useCallback(async () => {
    if (!leadId) return;
    try {
      const [{ data }, rfqs] = await Promise.all([
        api.get<{ data?: SourcingRow[] }>(`/sales/leads/${leadId}/products`),
        rfqApi.opportunityRfqs(leadId).catch(() => null),
      ]);
      setRows(prev => (data.data ?? []).map(r => ({ ...r, rfq: (rfqs ? rfqs.get(r.product_id) : prev.find(p => p.id === r.id)?.rfq) ?? null })).reverse());
      if (!rfqs) toast.error('RFQ details not loaded', 'The products are shown, but their RFQ IDs could not be read.');
    } catch {
      toast.error('Load failed', 'Could not load the lead’s products');
    } finally {
      setLoading(false);
    }
  }, [leadId, toast]);

  useEffect(() => { void fetchRows(); }, [fetchRows]);

  const undated = [...new Set(rows.flatMap(r => (r.rfq && !rfqDates.has(r.rfq.id) ? [r.rfq.id] : [])))].join();
  useEffect(() => {
    if (!undated) return;
    let live = true;
    api.get<{ data: { rows: { id: number; createdDate: string }[] } }>('/p2p/rfqs', { params: { q: header.oppId, per_page: 100 } })
      .then(r => { if (live) setRfqDates(new Map(r.data.data.rows.map(x => [x.id, x.createdDate]))); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [undated, header.oppId]);

  const ownChange = useRef(false);
  const firstTick = useRef(true);
  useEffect(() => {
    if (firstTick.current) { firstTick.current = false; return; }
    if (ownChange.current) { ownChange.current = false; return; }
    void fetchRows();
  }, [refreshTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const lastFocus = useRef(0);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastFocus.current < FOCUS_GAP_MS) return;
      lastFocus.current = Date.now();
      void fetchRows();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [fetchRows]);

  const changed = () => {
    if (!onProductsChanged) return;
    ownChange.current = refreshTick !== undefined;
    onProductsChanged();
  };

  const required = useMemo(() => {
    const list = rows.filter(r => r.sourcing_status === 'required');
    const order = new Map<string, number>();
    list.forEach(r => { const key = rfqOf(r)?.key; if (key && !order.has(key)) order.set(key, order.size); });
    const rank = (r: SourcingRow) => order.get(rfqOf(r)?.key ?? '') ?? order.size;
    return [...list].sort((a, b) => rank(a) - rank(b));
  }, [rows]);
  const notRequired = useMemo(() => rows.filter(r => r.sourcing_status === 'not_required'), [rows]);
  const grouped = !!closedLead || tab === 'required';
  const everyRow = closedLead ? [...required, ...notRequired, ...rows.filter(r => !r.sourcing_status)] : rows;
  const list = tab === 'all' ? everyRow : tab === 'required' ? required : notRequired;
  const waiting = required.filter(r => !rfqOf(r));
  const lookups = useLookups(false);
  const closeRfq = useCallback(() => setNewRfq(null), []);
  const tickable = frozen || tab === 'all' ? [] : tab === 'required' ? waiting : notRequired;
  const ticked = tickable.filter(r => picked.has(r.id));

  const tick = (items: SourcingRow[], on: boolean) => setPicked(prev => {
    const next = new Set(prev);
    items.forEach(r => (on ? next.add(r.id) : next.delete(r.id)));
    return next;
  });

  const createRfq = () => {
    if (blocked() || !leadId) return;
    const domestic = customerCountry.trim().toLowerCase() === 'india';
    setNewRfq({
      path: { category: domestic ? 'domestic' : 'international', sub: 'opportunity', type: 'material' },
      deal: { id: leadId, code: header.oppId, opportunityCode: header.oppId, customer: header.customer === '—' ? '' : header.customer, country: customerCountry, currency: domestic ? 'INR' : 'USD', date: '', piNumber: '' },
      picks: ticked.map(toPick),
    });
  };

  const openReport = async (rfq: RfqRef) => {
    if (rfq.id == null || opening) return;
    setOpening(rfq.key);
    try {
      const row = await rfqApi.get(rfq.id);
      setReport(frozen ? { ...row, canEdit: false } : row);
    } catch (e) {
      toast.error('Load failed', errorText(e, 'Could not open the RFQ'));
    } finally {
      setOpening(null);
    }
  };

  const autoFailed = useRef(new Set<number>());

  const setDecision = async (items: SourcingRow[], decision: Decision, auto = false) => {
    if (blocked() || savingIds.size) return;
    setSavingIds(new Set(items.map(r => r.id)));
    const saved = new Map<number, Partial<SourcingRow>>();
    let failure = '';
    for (const r of items) {
      try {
        const { data } = await api.patch<{ data: SourcingRow }>(`/sales/leads/${leadId}/products/${r.id}/sourcing-status`, { sourcing_status: decision });
        saved.set(r.id, { sourcing_status: data.data.sourcing_status, procurement_done: data.data.procurement_done });
      } catch (e) {
        failure = errorText(e, 'Could not update the sourcing status');
        break;
      }
    }
    if (saved.size) {
      setRows(prev => prev.map(r => ({ ...r, ...saved.get(r.id) })));
      tick(items, false);
      toast.success(`Marked as ${DECISION_LABEL[decision]}`, auto ? `${products(saved.size)} inactive in the Product Master` : products(saved.size));
      changed();
    }
    if (failure && auto) items.forEach(r => { if (!saved.has(r.id)) autoFailed.current.add(r.id); });
    else if (failure) toast.error('Update failed', failure);
    setSavingIds(EMPTY_SET);
  };

  useEffect(() => {
    if (frozen || closedLead || savingIds.size) return;
    const due = rows.filter(r => !r.sourcing_status && !isActiveStatus(r.product_status) && !autoFailed.current.has(r.id));
    if (due.length) void setDecision(due, 'required', true);
  }, [rows, frozen, savingIds]); // eslint-disable-line react-hooks/exhaustive-deps

  const rfqStop = (rfq: RfqRef): string | undefined => {
    const items = required.filter(r => rfqOf(r)?.key === rfq.key);
    const inactive = items.filter(r => !isActiveStatus(r.product_status)).length;
    if (inactive) return `${products(inactive)} inactive — activate in the Product Master first`;
    const noSupplier = items.filter(r => !r.vendor_count).length;
    if (noSupplier) return `${products(noSupplier)} without a supplier — map one in the Product Master first`;
    return undefined;
  };

  const completeRfq = async (rfq: RfqRef) => {
    if (blocked() || completing !== null || rfqStop(rfq)) return;
    setCompleting(rfq.key);
    const done = new Set<number>();
    let failure = '';
    for (const r of required.filter(x => rfqOf(x)?.key === rfq.key && !x.procurement_done)) {
      try {
        await api.patch(`/sales/leads/${leadId}/products/${r.id}/mark-sourced`);
        done.add(r.id);
      } catch (e: any) {
        if (e?.response?.status === 409) { done.add(r.id); continue; }
        failure = errorText(e, 'Could not mark the RFQ as complete');
        break;
      }
    }
    if (done.size) {
      setRows(prev => prev.map(r => (done.has(r.id) ? { ...r, procurement_done: true } : r)));
      changed();
    }
    if (failure) {
      toast.error('Mark failed', failure);
      void fetchRows();
    } else {
      toast.success(`${rfq.code ?? 'Sourcing'} marked as complete`, products(done.size));
    }
    setCompleting(null);
  };

  const pending = (): { title: string; sub: string; tab?: Tab } | null => {
    if (!leadId) return { title: 'Open this stage from the Lead Worksheet', sub: 'The opportunity context is missing — re-open this lead to save progress.' };
    if (!rows.length) return { title: 'Map at least one product', sub: 'Use the Product Directory to add products to this opportunity.' };
    const unset = rows.filter(r => !r.sourcing_status).length;
    if (unset) return { title: `${products(unset)} need a sourcing status`, sub: 'Choose Sourcing Required or Sourcing Not Required for every product.', tab: 'all' };
    const inactive = rows.filter(r => !isActiveStatus(r.product_status)).length;
    if (inactive) return { title: `${products(inactive)} not active`, sub: 'Activate them in the Product Master before advancing this stage.' };
    const open = required.filter(r => !r.procurement_done).length;
    if (open) {
      return {
        title: `${products(open)} still to be sourced`, tab: 'required',
        sub: waiting.length ? 'Tick the products, create an RFQ and then press Mark as Complete.' : required.some(r => !r.procurement_done && !r.vendor_count)
          ? 'Map a supplier to every product in the Product Master, then press Mark as Complete.' : 'Press Mark as Complete once each RFQ is finished.',
      };
    }
    return null;
  };

  const onSaveAndNext = async () => {
    if (readOnly) {
      if ((header.leadStageId ?? 1) > 3) onNext();
      else toast.warning('View only', 'This opportunity cannot be changed or moved to the next stage.');
      return;
    }
    const stop = pending();
    if (stop) {
      toast.warning(stop.title, stop.sub);
      if (stop.tab) setTab(stop.tab);
      return;
    }
    setAdvancing(true);
    try {
      await api.put(`/sales/leads/${leadId}`, { lead_stage_id: 4 });
      toast.success('Stage advanced', 'Moving to Price Shared (Stage 4)…');
      reloadLead?.();
      onNext();
    } catch (e) {
      toast.error('Could not advance', errorText(e, 'Network or server error — please try again.'));
    } finally {
      setAdvancing(false);
    }
  };

  const decisionCell = (r: SourcingRow) => {
    const inactive = !isActiveStatus(r.product_status);
    const choices: Decision[] = inactive ? ['required'] : ['required', 'not_required'];
    const rfq = rfqOf(r);
    const lock = frozen || (rfq && r.sourcing_status === 'required' ? `${madeText(rfq)} — status can’t be changed` : undefined);
    return (
      <MkStack>
        <Tooltip label={lock} disabled={!lock}>
          <div className={lock ? 'so-w-210 is-locked' : 'so-w-210'}>
            <MasterPicker single flat hideCount searchable={false} rowIcon={false} noun="status" groupTitle="Sourcing Status" placeholder={r.sourcing_status ? DECISION_LABEL[r.sourcing_status] : 'Select status'}
              loading={savingIds.has(r.id)} disabled={!!lock || savingIds.size > 0}
              options={choices.map(value => ({ value, title: DECISION_LABEL[value] }))}
              selected={r.sourcing_status ? [r.sourcing_status] : []}
              onChange={v => { if (v[0] && v[0] !== r.sourcing_status) void setDecision([r], v[0] as Decision); }} />
          </div>
        </Tooltip>
        {inactive && <span className="smd-src-off">Inactive product · sourcing required</span>}
      </MkStack>
    );
  };

  const columns = (start: number): MasterColumn<SourcingRow>[] => {
    const base = leadProductColumns<SourcingRow>(info);
    const c = { ...base, product: { ...base.product, width: 280 }, quantity: { ...base.quantity, width: 76 } };
    const facts = [c.segment, c.status, c.quantity, c.uom, c.target, c.currency];
    const sr: MasterColumn<SourcingRow> = { key: 'sr', label: 'Sr. No', width: 60, render: (_, i) => <MkSr n={start + i + 1} /> };
    if (tab === 'all' && !closedLead) return [sr, c.product, ...facts, { key: 'decision', label: 'Sourcing Status', width: 230, render: decisionCell }];

    const allTicked = tickable.length > 0 && ticked.length === tickable.length;
    const check: MasterColumn<SourcingRow> = {
      key: 'tick', width: 40,
      label: <VaultCheck checked={allTicked} indeterminate={ticked.length > 0} disabled={!tickable.length} label="Select all products" onChange={() => tick(tickable, !allTicked)} />,
      render: r => {
        const made = tab === 'required' ? rfqOf(r) : null;
        return <VaultCheck checked={!made && picked.has(r.id)} disabled={!!made || !!frozen} label={made ? madeText(made) : `Select ${r.product_name ?? 'product'}`} onChange={on => tick([r], on)} />;
      },
    };
    const supplierCount: MasterColumn<SourcingRow> = {
      key: 'suppliers', label: 'Supplier Count', width: 112, render: r => (
        <MkCount value={r.vendor_count} busy={suppliers.loadingId === r.product_id} onClick={r.vendor_count ? () => void suppliers.openFor(r) : undefined}
          label={r.vendor_count ? `View ${r.vendor_count} mapped supplier${r.vendor_count === 1 ? '' : 's'} with prices` : 'No mapped suppliers'} />
      ),
    };
    if (tab === 'not_required' && !closedLead) return [check, sr, c.product, ...facts, supplierCount];

    const rfq: MasterColumn<SourcingRow> = {
      key: 'rfq', label: 'RFQ ID', width: 108, merge: true, render: r => {
        const made = groupOf(r);
        if (closedLead && !made && r.sourcing_status === 'required') return <MkPill tone="amber" dot>RFQ Not Created</MkPill>;
        if (made?.id == null) return <MkDash />;
        const date = rfqDates.get(made.id);
        return (
          <MkStack>
            <Tooltip label="View RFQ report">
              <button type="button" className="so-plain-btn" disabled={opening !== null} aria-busy={opening === made.key} onClick={() => void openReport(made)}><MkCodeChip>{made.code}</MkCodeChip></button>
            </Tooltip>
            {date && <MkLine icon={MasterIcon.calendar(10)} title="Created on">{dmy(date)}</MkLine>}
          </MkStack>
        );
      },
    };
    const state: MasterColumn<SourcingRow> = {
      key: 'state', label: 'Sourcing Status', width: 172, merge: true, render: r => {
        const made = groupOf(r);
        if (!made) return closedLead && r.sourcing_status === 'required' ? <MkPill tone="amber" dot>Awaiting RFQ</MkPill> : <MkDash />;
        const open = required.some(x => rfqOf(x)?.key === made.key && !x.procurement_done);
        const stop = open ? rfqStop(made) : undefined;
        return (
          <MkStack>
            {open ? <MkPill tone="cyan" dot>In Progress</MkPill> : <MkPill tone="green" dot>Completed</MkPill>}
            {open && !closedLead && (
              <Tooltip label={stop} disabled={!stop}><span className="smd-done">
                <MkAction showLabel icon={MasterIcon.checkCircle(null)} label={completing === made.key ? 'Saving…' : 'Mark as Complete'}
                  locked={!!frozen} busy={completing === made.key} disabled={completing !== null || !!stop} onClick={() => void completeRfq(made)} />
              </span></Tooltip>
            )}
          </MkStack>
        );
      },
    };
    if (closedLead) {
      const requirement: MasterColumn<SourcingRow> = {
        key: 'requirement', label: 'Sourcing Requirement', width: 160, render: r => (r.sourcing_status === 'required' ? <MkPill tone="cyan" dot>Sourcing Required</MkPill>
          : r.sourcing_status === 'not_required' ? <MkStack><MkPill tone="grey" dot>Not Required</MkPill>{r.vendor_count > 0 && <MkLine>Existing mapped suppliers</MkLine>}</MkStack>
            : <MkPill tone="amber" dot>Not Marked</MkPill>),
      };
      return [{ ...sr, width: 56 }, { ...c.product, width: 272 }, { ...c.segment, width: 128 }, { ...c.status, label: 'Product Status', width: 118 }, c.quantity, { ...c.uom, width: 56 }, { ...c.target, width: 108 }, { ...c.currency, width: 84 },
        requirement, { ...rfq, width: 138 }, { ...state, width: 124 }, supplierCount];
    }
    return [check, sr, c.product, ...facts, rfq, state, supplierCount];
  };

  const pageNo = Math.min(page[tab], Math.max(1, Math.ceil(list.length / PER_PAGE)));
  const start = (pageNo - 1) * PER_PAGE;
  const shown = list.slice(start, start + PER_PAGE);
  const groupOf = (r: SourcingRow) => (closedLead && r.sourcing_status !== 'required' ? null : rfqOf(r));
  const rfqSpan = (r: SourcingRow) => {
    const made = groupOf(r);
    if (!made) return 1;
    const group = shown.filter(x => groupOf(x)?.key === made.key);
    return group[0].id === r.id ? group.length : 0;
  };
  const rfqRow = (r: SourcingRow) => {
    const made = groupOf(r);
    if (closedLead && !made) return 'is-no-rfq';
    const next = shown[shown.indexOf(r) + 1];
    return made && next && groupOf(next)?.key === made.key ? 'is-in-rfq' : undefined;
  };

  const empty = !rows.length
    ? closedLead ? <MasterPopupEmpty className="so-blank" icon={searchIcon(20)} title="No products on this lead">This lead was closed without any product.</MasterPopupEmpty>
    : <MasterPopupEmpty className="so-blank" icon={searchIcon(20)} title="No products in the Product Directory">Add products using <strong>Product Directory</strong> above — they appear here automatically.</MasterPopupEmpty>
    : (
      <MasterPopupEmpty className="so-blank" icon={searchIcon(20)} title={tab === 'required' ? 'No products marked for sourcing' : 'No products marked as not required'}>
        {closedLead ? <>Products marked as <strong>{tab === 'required' ? 'Sourcing Required' : 'Sourcing Not Required'}</strong> appear here.</>
          : <>Set <strong>{tab === 'required' ? 'Sourcing Required' : 'Sourcing Not Required'}</strong> in the Sourcing Status column of <strong>All Product Details</strong> — those products appear here.</>}
      </MasterPopupEmpty>
    );

  const rfqCount = new Set(rows.flatMap(r => (r.rfq ? [r.rfq.id] : []))).size;
  const closedSub = [header.customer, closedLead?.shipment, loading ? '' : `${rfqCount} RFQ${rfqCount === 1 ? '' : 's'} raised`, 'sourcing requirement, RFQ and mapped suppliers for each product'].filter(Boolean).join(' · ');

  const card = (
    <MasterPopupCard icon={searchIcon(14)} title="Product Sourcing Report" count={rows.length || undefined}
      sub={closedLead ? closedSub : ticked.length > 0 ? `${products(ticked.length)} selected` : 'Auto-fetched from the Product Directory · set the sourcing status for each product'}
      actions={ticked.length > 0 && (tab === 'required'
        ? <MasterHeaderButton className="cfh-bb" disabled={savingIds.size > 0} onClick={createRfq}><span>{FILE_PLUS_ICON}</span><span>Create RFQ</span><span className="smd-cnt">{ticked.length}</span></MasterHeaderButton>
        : <MasterHeaderButton className="cfh-bb" busy={savingIds.size > 0} onClick={() => void setDecision(ticked, 'required')}><span>{savingIds.size > 0 ? <i className="mk-spin" aria-hidden="true" /> : REPEAT_ICON}</span><span>Convert to Sourcing Required</span><span className="smd-cnt">{ticked.length}</span></MasterHeaderButton>)}>
      <div className="so-tabs-row">
        <MasterTabs<Tab> ariaLabel="Product sourcing views" value={tab} onChange={setTab} tabs={[
          { key: 'all', label: closedLead ? 'All Products' : 'All Product Details', icon: ALL_ICON, count: loading ? null : rows.length },
          { key: 'required', label: 'Sourcing Required', icon: searchIcon(), count: loading ? null : required.length },
          { key: 'not_required', label: 'Sourcing Not Required', icon: MasterIcon.ban(null), count: loading ? null : notRequired.length },
        ]} />
      </div>
      {loading ? (
        <MasterPopupTableBox><LeadTableSkeleton key={tab} columns={columns(0)} rows={3} /></MasterPopupTableBox>
      ) : list.length === 0 ? empty : (
        <>
          <MasterPopupTableBox>
            <MasterTable key={tab} className="smd-src-tbl" columns={columns(start)} rows={shown} rowKey={r => r.id} mergeRows={grouped ? rfqSpan : undefined} rowClassName={grouped ? rfqRow : undefined} empty="No products" />
          </MasterPopupTableBox>
          <TableFooter plain total={list.length} page={pageNo} pageSize={PER_PAGE} onPage={p => setPage(prev => ({ ...prev, [tab]: p }))} unit={list.length === 1 ? 'product' : 'products'} />
        </>
      )}
    </MasterPopupCard>
  );

  return (
    <>
      {embedded ? card : <div className="so-stage-scroll">{card}</div>}

      <Suspense fallback={null}>
        {newRfq && (
          <RfqForm {...newRfq} lookups={lookups} onClose={closeRfq}
            onSaved={r => {
              toast.success(`${r.code} created`, `${products(r.count)} added`);
              setNewRfq(null);
              setPicked(EMPTY_SET);
              void fetchRows();
              changed();
            }} />
        )}
        {report && <RfqReport row={report} onClose={dirty => { setReport(null); if (dirty) void fetchRows(); }} />}
      </Suspense>
      {suppliers.target && <VendorMappingsModal target={suppliers.target} maps={suppliers.maps} onClose={suppliers.close} />}

      {footAction && createPortal(
        <MasterHeaderButton busy={advancing} onClick={() => void onSaveAndNext()}>
          {advancing && <span className="mk-spin" aria-hidden="true" />}{advancing ? 'Advancing…' : <>Save &amp; Next{MasterIcon.chevronRight(13, 2.6)}</>}
        </MasterHeaderButton>,
        footAction,
      )}
    </>
  );
}
