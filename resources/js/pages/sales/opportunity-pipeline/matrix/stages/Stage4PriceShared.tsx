import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatDmy } from '../../../../../utils/formatDmy';
import api from '../../../../../api';
import {
  MasterHeaderButton, MasterIcon, MasterInput, MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupEmpty, MasterPopupNote,
  MasterPopupTableBox, MasterTable, MasterTabs, MkAction, MkActions, MkCodeChip, MkDash, MkFile, MkId, MkLine, MkPill, MkSr, MkStack, MkSubLine, TableFooter,
  type MasterColumn,
} from '../../../../../components/master-kit';
import { LeadTableSkeleton, svg } from '../../leadMeta';
import { useAuth } from '../../../../../contexts/AuthContext';
import { useToast } from '../../../../../contexts/ToastContext';
import { formatProductCode } from '../../../../../utils/formatProductCode';
import { AMOUNT_LIMIT_TEXT, amountTooBig, currencyCode, leadProductColumns, limitText, moneyText, sanitizeDecimal, uomOf, useProductMaster, withinLimit, type LeadProductBase } from '../ProductDirectoryModal';
import type { CtcSignContact } from '../../../../clm/operations/CtcSignatoryPicker';
import PriceEmailModal, { type PriceEmailDraft } from './PriceEmailModal';
import type { StageProps } from './stageTypes';
import '../../salesOpportunities.css';

type Tab = 'current' | 'history';
type LeadProductRow = LeadProductBase & { id: number; product_id: number; currency: string };
type SharedRow = LeadProductBase & { id: number; lead_product_id: number; quoted_price: number | string | null; shared_at: string };

const PRODUCTS_PER_PAGE = 10;
const HISTORY_PER_PAGE = 5;

const historyIcon = (size: number | null = null, sw = 2.2) => svg(<><path d="M3 3v5h5" /><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" /><polyline points="12 7 12 12 15 14" /></>, size, sw);
const SEND_ICON = svg(<><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></>, null, 2.4);

type ContactRow = { name?: string | null; email?: string | null; designation?: string | null; phone?: string | null };
const uniqueContacts = (rows: ContactRow[]): CtcSignContact[] => {
  const seen = new Set<string>();
  return rows.flatMap(r => {
    const name = r.name?.trim() || r.email?.trim();
    const email = r.email?.trim() || undefined;
    const key = (email ?? name ?? '').toLowerCase();
    if (!name || seen.has(key)) return [];
    seen.add(key);
    return [{ name, email, title: r.designation?.trim() || undefined, phone: r.phone?.trim() || undefined }];
  });
};

const isIncompleteStatus = (s: string | null) => ['draft', 'inactive', 'pending'].includes((s ?? '').toLowerCase().trim());

function DateCell({ at, left }: { at: string; left?: boolean }) {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return <MkDash />;
  return <span className={`mk-stack${left ? ' align-items-start' : ''}`}><MkId>{formatDmy(d)}</MkId><MkLine>{d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })}</MkLine></span>;
}

export default function Stage4PriceShared({ header, onNext, reloadLead, embedded, locked = false, readOnly = false, refreshTick, priceRefreshTick, onPricesChanged, footAction }: StageProps) {
  const toast = useToast();
  const { user } = useAuth();
  const leadId = header.leadId ?? null;

  const [tab, setTab] = useState<Tab>('current');
  const [page, setPage] = useState<Record<Tab, number>>({ current: 1, history: 1 });
  const [loading, setLoading] = useState(!!leadId);
  const [advancing, setAdvancing] = useState(false);
  const [submittingId, setSubmittingId] = useState<number | null>(null);
  const [pdfBusy, setPdfBusy] = useState<{ id: number; action: 'view' | 'download' } | null>(null);
  const [products, setProducts] = useState<LeadProductRow[]>([]);
  const [sharedRows, setSharedRows] = useState<SharedRow[]>([]);
  const [quotedDraft, setQuotedDraft] = useState<Record<number, string>>({});
  const [mailDraft, setMailDraft] = useState<PriceEmailDraft | null>(null);
  const [mailOpening, setMailOpening] = useState(false);
  const [historyOf, setHistoryOf] = useState<LeadProductRow | null>(null);

  const { info } = useProductMaster(products.length > 0, [...products, ...sharedRows].flatMap(r => r.product_id ?? []));

  const versions = useMemo(() => {
    const no = new Map<number, number>();
    const latest = new Map<number, SharedRow>();
    const count = new Map<number, number>();
    [...sharedRows]
      .sort((a, b) => new Date(a.shared_at).getTime() - new Date(b.shared_at).getTime() || a.id - b.id)
      .forEach(s => {
        const n = (count.get(s.lead_product_id) ?? 0) + 1;
        count.set(s.lead_product_id, n);
        no.set(s.id, n);
        latest.set(s.lead_product_id, s);
      });
    return { no, latest, count };
  }, [sharedRows]);

  const fetchAll = useCallback(async () => {
    if (!leadId) return;
    const [productsRes, sharedRes] = await Promise.allSettled([
      api.get<{ data: LeadProductRow[] }>(`/sales/leads/${leadId}/products`),
      api.get<{ data: SharedRow[] }>(`/sales/leads/${leadId}/shared-prices`),
    ]);
    if (productsRes.status === 'fulfilled') setProducts([...(productsRes.value.data.data ?? [])].reverse());
    else toast.error('Load failed', 'Could not load the lead’s products');
    if (sharedRes.status === 'fulfilled') setSharedRows(sharedRes.value.data.data ?? []);
    else toast.error('Load failed', 'Could not load shared price history');
    setLoading(false);
  }, [leadId, toast]);

  useEffect(() => { void fetchAll(); }, [fetchAll]);

  const reloadShared = async () => {
    try {
      const { data } = await api.get<{ data: SharedRow[] }>(`/sales/leads/${leadId}/shared-prices`);
      setSharedRows(data.data ?? []);
    } catch {
      toast.error('Load failed', 'Could not refresh shared price history');
    }
  };

  const ownChange = useRef(false);
  const firstTick = useRef(true);
  useEffect(() => {
    if (firstTick.current) { firstTick.current = false; return; }
    if (ownChange.current) { ownChange.current = false; return; }
    void fetchAll();
  }, [priceRefreshTick, refreshTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const frozen = locked ? 'PI is signed — prices cannot be shared.' : readOnly ? 'This lead is view-only — prices cannot be shared.' : '';

  const limitWarned = useRef(false);
  const changeQuoted = (id: number, raw: string) => {
    const next = sanitizeDecimal(raw);
    if (withinLimit(next, quotedDraft[id] ?? '')) {
      limitWarned.current = false;
      setQuotedDraft(prev => ({ ...prev, [id]: next }));
    } else if (!limitWarned.current) {
      limitWarned.current = true;
      toast.warning('Limit reached', limitText('Quoted price'));
    }
  };

  const submitPrice = async (row: LeadProductRow) => {
    if (!leadId || submittingId !== null) return;
    if (frozen) { toast.warning('Read-only opportunity', frozen); return; }
    if (isIncompleteStatus(row.product_status)) {
      toast.warning('Activate this product first', 'Drafts and inactive products cannot have a shared price.');
      return;
    }
    const price = Number(quotedDraft[row.id] ?? '');
    if (!(price > 0)) {
      toast.warning('Type a quoted price', 'Enter a price greater than 0 before submitting.');
      return;
    }
    if (amountTooBig(row.quantity, price)) {
      toast.warning('Amount too large', AMOUNT_LIMIT_TEXT);
      return;
    }
    setSubmittingId(row.id);
    try {
      await api.post(`/sales/leads/${leadId}/products/${row.id}/shared-prices`, { quoted_price: price });
      toast.success('Quoted price recorded', `${row.product_name ?? 'Product'} · ${moneyText(price, row.currency)}`);
      setQuotedDraft(prev => ({ ...prev, [row.id]: '' }));
      await reloadShared();
      if (onPricesChanged) {
        ownChange.current = priceRefreshTick !== undefined;
        onPricesChanged();
      }
    } catch (e: any) {
      toast.error('Submit failed', e?.response?.data?.message ?? 'Could not record the quoted price');
    } finally {
      setSubmittingId(null);
    }
  };

  const fetchPdfBlob = async (entryId: number): Promise<Blob> => {
    const res = await api.get(`/sales/shared-prices/${entryId}/pdf`, { responseType: 'blob' });
    return new Blob([res.data as BlobPart], { type: 'application/pdf' });
  };

  const onViewPdf = async (entryId: number) => {
    if (pdfBusy !== null) return;
    setPdfBusy({ id: entryId, action: 'view' });
    toast.info('Opening PDF…', 'Generating the quotation PDF');
    try {
      const blob = await fetchPdfBlob(entryId);
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch {
      toast.error('Open failed', 'Could not open the quotation PDF');
    } finally {
      setPdfBusy(null);
    }
  };

  const onDownloadPdf = async (entryId: number) => {
    if (pdfBusy !== null) return;
    setPdfBusy({ id: entryId, action: 'download' });
    toast.info('Preparing download…', 'Generating the quotation PDF');
    try {
      const blob = await fetchPdfBlob(entryId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `quotation_${String(entryId).padStart(5, '0')}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('Download failed', 'Could not download the quotation PDF');
    } finally {
      setPdfBusy(null);
    }
  };

  const onSaveAndNext = async () => {
    if (readOnly) {
      if ((header.leadStageId ?? 1) > 4) onNext();
      else toast.warning('View only', 'This opportunity cannot be changed or moved to the next stage.');
      return;
    }
    if (!leadId) {
      toast.warning('Open from worksheet', 'Re-enter this stage from the Lead Worksheet to save your progress.');
      return;
    }
    if (!header.customerId) {
      toast.warning('Map a customer first', 'Add a customer from the toolbar above before advancing to Stage 5.');
      return;
    }
    const alreadyAdvanced = (header.leadStageId ?? 0) > 4;
    if (!alreadyAdvanced) {
      const activeProducts = products.filter(p => (p.product_status ?? '').toLowerCase() === 'active');
      const unpriced = activeProducts.filter(p => !versions.latest.has(p.id));
      if (unpriced.length > 0) {
        toast.warning(
          'Price all products first',
          `Share a quoted price for every active product before advancing — ${unpriced.length} of ${activeProducts.length} still pending.`,
        );
        setTab('current');
        return;
      }
      if (sharedRows.length === 0) {
        toast.warning('Share a price first', 'Submit at least one quoted price before advancing to Stage 5.');
        setTab('current');
        return;
      }
    }
    setAdvancing(true);
    try {
      if (!alreadyAdvanced) {
        await api.put(`/sales/leads/${leadId}`, { lead_stage_id: 5 });
      }
      toast.success('Stage advanced', 'Moving to Quotation vs PI (Stage 5)…');
      reloadLead?.();
      onNext();
    } catch (e: any) {
      toast.error('Could not advance', e?.response?.data?.message ?? 'Network or server error — please try again.');
    } finally {
      setAdvancing(false);
    }
  };

  const quotedCell = (r: SharedRow) => <span className="so-s4-quoted">{leadProductColumns<SharedRow>(info).priceCell(r.quoted_price, r)}</span>;
  const versionChip = (r: SharedRow) => <span className="so-s4-ver"><MkCodeChip>V{versions.no.get(r.id)}</MkCodeChip></span>;
  const openMail = async (r: SharedRow) => {
    if (mailOpening) return;
    const buyer = header.taskManager;
    const customer = header.customerRow as { customer_code?: string | null; company_name?: string | null; primary_email?: string | null; primary_address?: { cp_name?: string | null; cp_email?: string | null; cp_designation?: string | null; cp_contact?: string | null } | null } | null | undefined;
    const contact = customer?.primary_address;
    const code = `Q-${String(r.id).padStart(5, '0')}`;
    const version = `V${versions.no.get(r.id)}`;
    const product = r.product_name ?? 'Product';
    const uom = uomOf(r.product_id != null ? info.get(r.product_id) : undefined);
    const quantity = Number(r.quantity) || 0;
    const total = quantity * (Number(r.quoted_price) || 0);
    const partyCode = customer?.customer_code || undefined;
    let saved: ContactRow[] = [];
    if (partyCode) {
      setMailOpening(true);
      saved = await api.get<{ data?: ContactRow[] }>('/clm/ctc-contracts/contact-persons', { params: { type: 'customer', id: partyCode } })
        .then(res => res.data.data ?? []).catch(() => []);
      setMailOpening(false);
    }
    const contacts = uniqueContacts([
      ...saved,
      { name: contact?.cp_name, email: contact?.cp_email, designation: contact?.cp_designation || 'Primary Contact', phone: contact?.cp_contact },
      { name: buyer?.name, email: buyer?.email, designation: 'Purchase Decision Maker', phone: buyer?.mobile_no },
      { name: header.inquiry?.name, email: header.inquiry?.email, designation: 'Inquiry Contact', phone: header.inquiry?.phone },
    ]);
    setMailDraft({
      id: r.id, code, version, product, contacts, partyCode, party: customer?.company_name || header.customer,
      productCode: formatProductCode(r.product_code) || '',
      toName: buyer?.name || contact?.cp_name || 'Customer',
      to: buyer?.email || contact?.cp_email || customer?.primary_email || '',
      subject: `Quotation ${code} – ${product}`,
      message: name => [
        `Dear ${name},`, '',
        `Please find attached our quotation ${version} for ${product} (${formatProductCode(r.product_code)}).`, '',
        ...(quantity ? [`Quantity: ${quantity.toLocaleString('en-IN')}${uom ? ` ${uom}` : ''}`] : []),
        `Quoted Price: ${moneyText(r.quoted_price, r.currency)}${uom ? ` per ${uom}` : ''}`,
        ...(total ? [`Total Value: ${moneyText(total, r.currency)}`] : []), '',
        'Please let us know if you need any clarification.', '',
        'Regards,', user?.name || 'Sales Team',
      ].join('\n'),
    });
  };

  const pdfCell = (r: SharedRow) => (
    <span className="so-s4-pdf">
      <MkFile name={`V${versions.no.get(r.id)} PDF`} busy={pdfBusy?.id === r.id ? pdfBusy.action : null} disabled={pdfBusy !== null || mailOpening}
        onView={() => void onViewPdf(r.id)} onDownload={() => void onDownloadPdf(r.id)} onMail={readOnly ? undefined : () => void openMail(r)} />
    </span>
  );

  const fit = <R,>(cols: MasterColumn<R>[], widths: Record<string, number>) => (embedded ? cols.map(c => ({ ...c, width: widths[c.key] ?? c.width })) : cols);

  const currentColumns = (start: number): MasterColumn<LeadProductRow>[] => {
    const c = leadProductColumns<LeadProductRow>(info);
    return fit([
      { key: 'sr', label: 'Sr. No', width: 66, render: (_, i) => <MkSr n={start + i + 1} /> },
      c.product, c.segment, c.status, c.quantity, c.uom, c.currency, c.target,
      {
        key: 'quoted', label: 'Quoted Price', width: 164, render: r => {
          const last = versions.latest.get(r.id);
          return (
            <MkStack>
              <MasterInput prefix={currencyCode(r.currency) || '—'} inputMode="decimal" placeholder="Enter price" aria-label={`Quoted price for ${r.product_name ?? 'product'}`}
                value={quotedDraft[r.id] ?? ''} disabled={!!frozen || isIncompleteStatus(r.product_status) || submittingId !== null}
                onChange={e => changeQuoted(r.id, e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') void submitPrice(r); }} />
              <MkSubLine grey={!last}>{last ? `Last V${versions.no.get(last.id)} · ${moneyText(last.quoted_price, r.currency)}` : 'Not quoted yet'}</MkSubLine>
            </MkStack>
          );
        },
      },
      {
        key: 'action', label: 'Action', width: 196, render: r => {
          const count = versions.count.get(r.id) ?? 0;
          const blocked = !!frozen || isIncompleteStatus(r.product_status);
          return (
            <MkActions>
              <span className="so-s4-submit"><MkAction showLabel icon={SEND_ICON} label={submittingId === r.id ? 'Submitting…' : 'Submit Price'} locked={blocked} busy={submittingId === r.id}
                disabled={!blocked && (submittingId !== null || !(Number(quotedDraft[r.id] ?? '') > 0))} onClick={() => void submitPrice(r)} /></span>
              <span className="so-s4-hist"><MkAction soft icon={<>{historyIcon()}{count > 0 && <b className="so-s4-count">{count}</b>}</>}
                label={count ? `View quoted price history (${count})` : 'No price shared yet'} disabled={!count} onClick={() => setHistoryOf(r)} /></span>
            </MkActions>
          );
        },
      },
    ], { product: 210 });
  };

  const historyColumns = (start: number): MasterColumn<SharedRow>[] => {
    const c = leadProductColumns<SharedRow>(info);
    return fit([
      { key: 'sr', label: 'Sr. No', width: 66, render: (_, i) => <MkSr n={start + i + 1} /> },
      { key: 'at', label: 'Date & Time', width: 92, render: r => <DateCell at={r.shared_at} /> },
      { key: 'version', label: 'Price Version', width: 92, render: versionChip },
      c.product, c.segment, c.status, c.quantity, c.uom, c.currency, c.target,
      { key: 'quoted', label: 'Quoted Price', width: 104, render: quotedCell },
      { key: 'pdf', label: 'Product Quotation PDF', width: 224, render: pdfCell },
    ], { sr: 52, at: 84, version: 68, product: 180, segment: 124, status: 82, quantity: 72, uom: 54, currency: 70, target: 92, quoted: 92, pdf: 218 });
  };

  const versionRows = historyOf ? sharedRows.filter(s => s.lead_product_id === historyOf.id).sort((a, b) => (versions.no.get(b.id) ?? 0) - (versions.no.get(a.id) ?? 0)) : [];
  const versionColumns = (): MasterColumn<SharedRow>[] => {
    const c = leadProductColumns<SharedRow>(info);
    return [
      { key: 'sr', label: 'Sr. No', width: 70, render: (_, i) => <MkSr n={versionRows.length - i} /> },
      {
        key: 'version', label: 'Price Version', width: 110, render: (r, i) => (
          <MkStack>{versionChip(r)}{i === 0 && <MkPill tone="green" dot>Latest</MkPill>}</MkStack>
        ),
      },
      { key: 'at', label: 'Date & Time', width: 110, align: 'left', render: r => <DateCell at={r.shared_at} left /> },
      { ...c.quantity, width: 110, render: r => <MkActions>{c.quantity.render(r, 0)}{c.uom.render(r, 0)}</MkActions> },
      { ...c.target, width: 130, render: r => <MkId>{moneyText(r.target_price, r.currency) || '—'}</MkId> },
      { key: 'quoted', label: 'Quoted Price', width: 130, render: r => <span className="so-s4-quoted"><MkId>{moneyText(r.quoted_price, r.currency) || '—'}</MkId></span> },
      { key: 'pdf', label: 'Product Quotation PDF', width: 220, render: pdfCell },
    ];
  };

  const isCurrent = tab === 'current';
  const total = isCurrent ? products.length : sharedRows.length;
  const size = isCurrent ? PRODUCTS_PER_PAGE : HISTORY_PER_PAGE;
  const pageNo = Math.min(page[tab], Math.max(1, Math.ceil(total / size)));
  const start = (pageNo - 1) * size;
  const unit = isCurrent ? (total === 1 ? 'product' : 'products') : (total === 1 ? 'entry' : 'entries');

  const report = (
    <MasterPopupCard icon={MasterIcon.dollar(14)} title="Price Shared Report" count={loading ? undefined : sharedRows.length || undefined}
      sub="Quote a price per product · every submission is versioned with a quotation PDF">
      <div className="so-tabs-row">
        <MasterTabs<Tab> ariaLabel="Price shared views" value={tab} onChange={setTab} tabs={[
          { key: 'current', label: 'Price to be share here', icon: MasterIcon.dollar(null), count: loading ? null : products.length },
          { key: 'history', label: 'Shared prices history', icon: historyIcon(), count: loading ? null : sharedRows.length },
        ]} />
      </div>
      {loading ? (
        <MasterPopupTableBox>{isCurrent ? <LeadTableSkeleton columns={currentColumns(0)} rows={3} /> : <LeadTableSkeleton key="history" columns={historyColumns(0)} rows={3} />}</MasterPopupTableBox>
      ) : total === 0 ? (
        isCurrent
          ? <MasterPopupEmpty className="so-blank" icon={MasterIcon.dollar(20)} title="No products in this opportunity">Link products from the <strong>Product Directory</strong> — they appear here to quote a price.</MasterPopupEmpty>
          : <MasterPopupEmpty className="so-blank" icon={historyIcon(20)} title="No prices shared yet">Quote a price in <strong>Price to be share here</strong> and press <strong>Submit Price</strong> — every submission is versioned (V1, V2 …) and listed here with its quotation PDF.</MasterPopupEmpty>
      ) : (
        <>
          <MasterPopupTableBox>
            {isCurrent
              ? <MasterTable columns={currentColumns(start)} rows={products.slice(start, start + size)} rowKey={r => r.id} empty="No products" />
              : <MasterTable columns={historyColumns(start)} rows={sharedRows.slice(start, start + size)} rowKey={r => r.id} empty="No prices" />}
          </MasterPopupTableBox>
          <TableFooter plain total={total} page={pageNo} pageSize={size} onPage={p => setPage(prev => ({ ...prev, [tab]: p }))} unit={unit} />
        </>
      )}
    </MasterPopupCard>
  );

  return (
    <>
      {embedded ? report : <div className="so-stage-scroll">{report}</div>}

      {historyOf && (
        <MasterPopup formHeader width={1180} icon={historyIcon(22, 2)} title={`Quoted Price History · ${formatProductCode(historyOf.product_code) || '—'}`}
          sub={[historyOf.product_name, header.oppId, `${versionRows.length} version${versionRows.length === 1 ? '' : 's'} shared`].filter(Boolean).join(' · ')}
          onClose={() => setHistoryOf(null)}
          footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>{frozen || 'Quote a new price from the list to add the next version'}</MasterPopupNote>}
          footer={<MasterPopupButton primary onClick={() => setHistoryOf(null)}>{MasterIcon.check(14, 2.6)}Done</MasterPopupButton>}>
          <MasterPopupCard icon={historyIcon(14)} title="Price Versions" count={versionRows.length} sub="Latest version on top · each version has its quotation PDF">
            <MasterPopupTableBox>
              <MasterTable columns={versionColumns()} rows={versionRows} rowKey={r => r.id} rowClassName={r => (r === versionRows[0] ? 'so-s4-latest' : undefined)} empty="No price history for this product yet." maxRows={6} />
            </MasterPopupTableBox>
          </MasterPopupCard>
        </MasterPopup>
      )}

      {mailDraft && (
        <PriceEmailModal draft={mailDraft} pdfBusy={pdfBusy?.id === mailDraft.id ? pdfBusy.action : null}
          onView={() => void onViewPdf(mailDraft.id)} onDownload={() => void onDownloadPdf(mailDraft.id)} onClose={() => setMailDraft(null)} />
      )}

      {footAction && createPortal(
        <MasterHeaderButton busy={advancing} disabled={submittingId !== null} onClick={() => void onSaveAndNext()}>
          {advancing && <span className="mk-spin" aria-hidden="true" />}{advancing ? 'Advancing…' : <>Save &amp; Next{MasterIcon.chevronRight(13, 2.6)}</>}
        </MasterHeaderButton>,
        footAction,
      )}
    </>
  );
}
