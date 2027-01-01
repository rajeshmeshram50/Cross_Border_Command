import { useEffect, useMemo, useRef, useState } from 'react';
import api from '../../../api';
import { useToast } from '../../../contexts/ToastContext';
import { segmentLabel } from '../../../components/ui/SegmentBadge';
import { ShimmerTableRows } from '../../../components/ui/Shimmer';
import { ProductPicker, type ProductMappingOpt } from '../../p2p/p2p-master-management/supplier-management/supplier-map-kit';
import { type BasicFormState, type ProductRow, type RemovedProduct, type Charges, CHARGE_FIELDS, chargesTotal, calcRow, isIntraState, splitTax, QTY_RATE_MAX, AMOUNT_MAX, TAX_PCT_MAX } from './qpiFormModel';
import { type MasterOpt, displayProductLabel, type ProductMasterRow } from './qpiMasters';
import { MasterIcon, MkTag, MkPill, MkClip, MkEntity, MkLine, MkLineSep, MasterPopupEmpty, MasterFormGrid, MasterField, MasterInput, MkAction, MasterPopupButton } from '../../../components/master-kit';
import { labelCode } from './QpiBasicForm';
import { money2In, ccySymbol } from '../../../utils/currency';
import { formatProductCode } from '../../../utils/formatProductCode';
import { currencyCode } from './qpiConfig';

type TaxMode = 'intra' | 'inter' | 'intl';

const COL_W: Record<TaxMode, (number | null)[]> = {
  intra: [48, null, 80, 60, 104, 60, 60, 100, 100, 108, 104, 128, 60],
  inter: [60, null, 104, 80, 136, 100, 140, 140, 160, 72],
  intl:  [60, null, 104, 80, 136, 100, 140, 140, 160, 72],
};
const PCT_HEAD: Record<TaxMode, string[]> = { intra: ['CGST (%)', 'SGST (%)'], inter: ['IGST (%)'], intl: ['Tax (%)'] };
const AMT_HEAD: Record<TaxMode, string[]> = { intra: ['CGST Amount', 'SGST Amount', 'Total GST Amount'], inter: ['IGST Amount'], intl: ['Tax Amount'] };

function lineTax(p: ProductRow, mode: TaxMode) {
  const t = splitTax(p, mode === 'intra');
  if (mode === 'intra') return { pct: [t.cgstP, t.sgstP], amt: [t.cgstA, t.sgstA, t.cgstA + t.sgstA] };
  if (mode === 'inter') return { pct: [t.igstP], amt: [t.igstA] };
  return { pct: [p.taxPct], amt: [calcRow(p).taxAmt] };
}

const RESTORE_ICO = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <polyline points="1 4 1 10 7 10" /><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
  </svg>
);

function ProductCell({ label, hsn, gst, segment }: { label: string; hsn: string | null; gst: number | null; segment?: string | null }) {
  const [code, ...rest] = label.split(' – ');
  const name = rest.length ? rest.join(' – ') : label;
  return (
    <MkEntity title={name} fit>
      <MkLine kv>
        {rest.length > 0 && <MkTag>{formatProductCode(code)}</MkTag>}
        <em>HSN</em>{hsn || '—'}
        {gst != null && <><MkLineSep /><em>GST</em>{gst}%</>}
        {segment && <MkPill tone="green" icon={MasterIcon.grid(10, 2.4)}><span><MkClip text={segment} max={30} /></span></MkPill>}
      </MkLine>
    </MkEntity>
  );
}

function NumCell({ value, placeholder, disabled, max = QTY_RATE_MAX, onChange }: { value: number; placeholder: string; disabled?: boolean; max?: number; onChange: (n: number) => void }) {
  return (
    <td className="qpi-ed">
      <MasterInput className="qpi-cin" type="number" min="0" max={max} inputMode="decimal" placeholder={placeholder} disabled={disabled}
        value={value || ''} onChange={(e) => { const n = Number(e.target.value); if (n <= max) onChange(n); }} />
    </td>
  );
}

function AmtCell({ text, className }: { text: string; className?: string }) {
  return <td className={className} title={text}>{text}</td>;
}

function TotRow({ label, value, grand }: { label: string; value: string; grand?: boolean }) {
  return <div className={grand ? 'qpi-tot__row is-grand' : 'qpi-tot__row'}><span>{label}</span><b title={value}>{value}</b></div>;
}

const NA = <span className="qpi-na">—</span>;

export function ProductsStep(props: {
  form: BasicFormState;
  products: ProductRow[];
  setProducts: (p: ProductRow[]) => void;
  removeProduct: (id: number) => void;
  removed: RemovedProduct[];
  restoreProduct: (k: number | 'all') => void;
  docLabel: string;
  draft: ProductRow; setDraft: (d: ProductRow) => void;
  addProduct: () => void;
  charges: Charges; setCharges: (c: Charges) => void;
  subTotal: number; grandTotal: number;
  productOptions: MasterOpt[];
  productsRaw:    ProductMasterRow[];
  loadingProducts: boolean;
  homeStateCode: string;
  customerSegments: string[];
  customerSegmentIds?: number[];
  showMissing: boolean;
}) {
  const { form, products, setProducts, removeProduct, removed, restoreProduct, docLabel, draft, setDraft, addProduct, charges, setCharges, subTotal, grandTotal,
          productOptions, productsRaw, loadingProducts, homeStateCode, customerSegments, customerSegmentIds, showMissing } = props;
  const toast = useToast();

  const [allowedProductIds, setAllowedProductIds] = useState<Set<number> | null>(null);
  const [leadPriceMap, setLeadPriceMap] = useState<Map<number, { rate: number; qty: number }>>(new Map());
  const [latestQuotedMap, setLatestQuotedMap] = useState<Map<number, number>>(new Map());
  const [loadingLeadProducts, setLoadingLeadProducts] = useState(false);
  const [resolvedOppId, setResolvedOppId] = useState<unknown>(undefined);

  useEffect(() => {
    if (!form.oppId) {
      setAllowedProductIds(null);
      setLeadPriceMap(new Map());
      setLatestQuotedMap(new Map());
      setResolvedOppId(form.oppId);
      return;
    }
    let cancelled = false;
    setLoadingLeadProducts(true);
    Promise.all([
      api.get<{ status: boolean; data: Array<any> }>(`/sales/leads/${form.oppId}/products`),
      api.get<{ status: boolean; data: Array<any> }>(`/sales/leads/${form.oppId}/shared-prices`)
        .catch(() => ({ data: { data: [] } })),
    ])
      .then(([prodRes, sharedRes]) => {
        if (cancelled) return;
        const rows = Array.isArray(prodRes.data?.data) ? prodRes.data.data : [];
        const ids = new Set<number>();
        const priceMap = new Map<number, { rate: number; qty: number }>();
        rows.forEach((r) => {
          const pid = Number(r.product_id ?? 0);
          if (!pid) return;
          ids.add(pid);
          priceMap.set(pid, {
            rate: Number(r.target_price ?? 0),
            qty:  Number(r.quantity     ?? 0),
          });
        });
        const sharedRows = Array.isArray(sharedRes.data?.data) ? sharedRes.data.data : [];
        const quotedMap = new Map<number, number>();
        const quotedIds = new Set<number>();
        sharedRows.forEach((s) => {
          const pid = Number(s.product_id ?? 0);
          const price = Number(s.quoted_price ?? 0);
          if (pid && price > 0 && !quotedMap.has(pid)) quotedMap.set(pid, price);
          if (pid) quotedIds.add(pid);
        });
        setAllowedProductIds(quotedIds.size > 0 ? quotedIds : ids);
        setLeadPriceMap(priceMap);
        setLatestQuotedMap(quotedMap);
      })
      .catch(() => {
        if (!cancelled) { setAllowedProductIds(null); setLeadPriceMap(new Map()); setLatestQuotedMap(new Map()); }
      })
      .finally(() => { if (!cancelled) { setLoadingLeadProducts(false); setResolvedOppId(form.oppId); } });
    return () => { cancelled = true; };
  }, [form.oppId]);

  const leadProductsPending = !!form.oppId && resolvedOppId !== form.oppId;

  const customerSegmentKey = customerSegments.join('|').toLowerCase() + '#' + (customerSegmentIds ?? []).join(',');

  const visibleProductOptions = useMemo(() => {
    if (leadProductsPending) return [];

    let opts = productOptions;

    if (allowedProductIds) {
      const allowedLabels = new Set(
        productsRaw.filter(p => allowedProductIds.has(p.dbId))
                   .map(p => `${p.code} – ${p.name}`)
      );
      opts = opts.filter(o => allowedLabels.has(o.value));
    }

    const segmentSet = new Set(customerSegments.map(s => s.toLowerCase()));
    opts = opts.map(o => {
      const code = (o.value || '').split(' – ')[0]?.trim() ?? '';
      const prodRow = productsRaw.find(pr => pr.code === code);
      const seg = prodRow?.segment;
      if (!seg) return o;
      const short = seg.length > 24 ? `${seg.slice(0, 24)}…` : seg;
      const badge = { text: short, tone: 'violet' as const, title: segmentLabel(seg, prodRow?.segmentReg), reg: prodRow?.segmentReg ?? null };
      const offSegment = customerSegmentIds?.length
        ? prodRow?.segmentId != null && !customerSegmentIds.includes(Number(prodRow.segmentId))
        : segmentSet.size > 0 && !segmentSet.has(seg.toLowerCase());
      const fullLabel = `${o.label} · ${segmentLabel(seg, prodRow?.segmentReg)}`;
      return offSegment
        ? { ...o, badge, fullLabel, disabled: true, disabledReason: 'Customer and product segment must match.' }
        : { ...o, badge, fullLabel };
    });

    const addedIds = new Set(
      products.map(p => p.productId).filter((id): id is number => id != null)
    );
    if (addedIds.size > 0) {
      opts = opts.filter(o => {
        const code = (o.value || '').split(' – ')[0]?.trim() ?? '';
        const master = productsRaw.find(pr => pr.code === code);
        return !master || !addedIds.has(master.dbId);
      });
    }

    return opts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leadProductsPending, allowedProductIds, productOptions, productsRaw, products, customerSegmentKey]);

  const anyProductsLoading = loadingProducts || loadingLeadProducts || leadProductsPending;
  const showAddProductRow  = !anyProductsLoading && visibleProductOptions.length > 0;
  const pickOptions = useMemo((): ProductMappingOpt[] => {
    const opts = draft.name && !visibleProductOptions.some(o => o.value === draft.name)
      ? [...visibleProductOptions, { value: draft.name, label: displayProductLabel(draft.name) }]
      : visibleProductOptions;
    return opts.map(o => {
      const p = productsRaw.find(pr => pr.code === (o.value || '').split(' – ')[0]?.trim());
      return {
        value: o.value, label: o.label, code: p?.code ?? '', name: p?.name ?? o.label,
        hsn: p?.hsn ?? '', segment: p?.segment ?? '', segmentId: p?.segmentId ?? null, segmentReg: p?.segmentReg ?? null,
        basePrice: p ? String(p.rate) : '', gstPercentage: p && p.taxPct > 0 ? String(p.taxPct) : '',
        genericName: p?.genericName, imageUrl: p?.imageUrl, active: p?.active,
        canMap: !o.disabled, cannotMapReason: o.disabledReason, offLabel: 'Segment mismatch',
      };
    });
  }, [visibleProductOptions, productsRaw, draft.name]);

  const isIntl = form.docType === 'International';
  const intra = isIntraState(form.stateCode, homeStateCode);
  const mode: TaxMode = isIntl ? 'intl' : intra ? 'intra' : 'inter';
  const prefilledFor = useRef<unknown>(null);
  useEffect(() => {
    if (!form.oppId || anyProductsLoading || prefilledFor.current === form.oppId) return;
    prefilledFor.current = form.oppId;
    if (products.length > 0) return;
    const rows = visibleProductOptions
      .filter(o => !o.disabled)
      .map(o => productsRaw.find(pr => pr.code === (o.value || '').split(' – ')[0]?.trim()))
      .filter((p): p is ProductMasterRow => !!p)
      .map((p, i): ProductRow => {
        const leadPrice = leadPriceMap.get(p.dbId);
        return {
          id: Date.now() + i, productId: p.dbId, hsn: p.hsn, name: `${p.code} – ${p.name}`,
          qty: leadPrice?.qty ?? 0,
          rate: latestQuotedMap.get(p.dbId) ?? leadPrice?.rate ?? p.rate,
          taxPct: isIntl ? 0 : p.taxPct,
        };
      });
    if (rows.length) setProducts(rows);
  }, [form.oppId, anyProductsLoading]); // eslint-disable-line react-hooks/exhaustive-deps
  const taxWord = isIntl ? 'Tax' : 'GST';
  const money = money2In(isIntl ? currencyCode(form.currency) : 'INR');
  const ccySign = ccySymbol(isIntl ? currencyCode(form.currency) : 'INR');
  const masterById = useMemo(() => new Map(productsRaw.map(p => [p.dbId, p])), [productsRaw]);
  const setLine = (id: number, patch: Partial<ProductRow>) => setProducts(products.map(x => (x.id === id ? { ...x, ...patch } : x)));
  const totals = products.reduce((acc, p) => {
    lineTax(p, mode).amt.forEach((v, i) => { acc.amt[i] = (acc.amt[i] ?? 0) + v; });
    acc.qty += p.qty; acc.total += calcRow(p).amount;
    return acc;
  }, { qty: 0, total: 0, amt: [] as number[] });
  const draftMaster = draft.productId != null ? masterById.get(draft.productId) : undefined;
  const picked = !!draft.name;
  const draftTax = lineTax(draft, mode);
  const lastLocked = !!form.oppId && products.length === 1;
  const taxTotal = totals.amt[totals.amt.length - 1] ?? 0;
  const fxRate = Number(form.exchangeRate) || 0;
  const partyStateCode = form.stateCode.split(' – ')[0]?.trim() || '—';
  const supplyNote = isIntl
    ? <>Amounts in <b>{currencyCode(form.currency) || '—'}</b>{fxRate > 0 && <> · exchange rate <b>₹{fxRate.toFixed(2)}</b> per {currencyCode(form.currency)}</>}</>
    : intra
      ? <>Amounts in <b>INR</b> · intra-state supply (state code {partyStateCode}) · CGST &amp; SGST split equally from the product GST rate</>
      : <>Amounts in <b>INR</b> · <b>IGST</b> applies — inter-state supply (customer state code {partyStateCode}, not {homeStateCode})</>;
  const onProductPick = (label: string) => {
    const code = (label || '').split(' – ')[0]?.trim() ?? '';
    const p = productsRaw.find(pr => pr.code === code);
    if (!p) {
      setDraft({ ...draft, name: label, productId: null, hsn: null });
      return;
    }
    const leadPrice = leadPriceMap.get(p.dbId);
    const latestQuoted = latestQuotedMap.get(p.dbId);
    const samePick = draft.productId === p.dbId;
    setDraft({
      ...draft,
      name:      `${p.code} – ${p.name}`,
      productId: p.dbId,
      hsn:       p.hsn,
      qty:    samePick && draft.qty  > 0 ? draft.qty  : (leadPrice?.qty ?? 0),
      rate:   samePick && draft.rate > 0 ? draft.rate : (latestQuoted ?? leadPrice?.rate ?? p.rate),
      taxPct: isIntl ? 0 : p.taxPct,
    });
  };

  if (form.oppId && !anyProductsLoading && products.length === 0 && visibleProductOptions.length === 0) {
    const opp = labelCode(form.opportunity);
    const gone = allowedProductIds?.size ?? 0;
    return gone > 0 ? (
      <MasterPopupEmpty icon={MasterIcon.box(20)} title={`${gone} linked product${gone === 1 ? '' : 's'} in ${opp} no longer in the Product Master`}>
        {gone === 1 ? 'It was' : 'They were'} deleted or made inactive. Restore {gone === 1 ? 'it' : 'them'} in the Product Master, or link an active product from the <em>Product Directory</em>.
      </MasterPopupEmpty>
    ) : (
      <MasterPopupEmpty icon={MasterIcon.box(20)} title={`No products in ${opp}`}>
        Link products to this opportunity from the <em>Product Directory</em> — they appear here with their latest shared price.
      </MasterPopupEmpty>
    );
  }

  const noProducts = showMissing && products.length === 0 && !anyProductsLoading && !draft.name;

  return (
    <>
      <div className="qpi-legend">
        <span className="qpi-legend__sw" />
        Tinted cells are editable — quantity, product rate{isIntl && ' and tax %'}. Everything else is carried from the {form.oppId ? 'opportunity' : 'Product Master'} or calculated.
      </div>

      <div className="qpi-products-wrap">
        <table className={`qpi-pt qpi-pt--${mode}`}>
          <colgroup>
            {COL_W[mode].map((w, i) => <col key={i} style={w ? { width: w } : undefined} />)}
          </colgroup>
          <thead>
            <tr className="qpi-pt__grp">
              <th rowSpan={2} className="is-st1">Sr. No</th>
              <th rowSpan={2} className="is-st2 is-left">Product</th>
              <th colSpan={2}>Quantities</th>
              <th colSpan={1 + PCT_HEAD[mode].length}>Rate &amp; {taxWord}</th>
              <th colSpan={2 + AMT_HEAD[mode].length}>Amounts</th>
              <th rowSpan={2}>Action</th>
            </tr>
            <tr>
              <th className="is-ed">Quantity</th>
              <th>UOM</th>
              <th className="is-ed">Product Rate<MkPill>Without {taxWord}</MkPill></th>
              {PCT_HEAD[mode].map(h => <th key={h} className={isIntl ? 'is-ed' : undefined}>{h}</th>)}
              {AMT_HEAD[mode].map(h => <th key={h}>{h}</th>)}
              <th>Product Rate<MkPill>With {taxWord}</MkPill></th>
              <th className="is-final">Total Product Amount<MkPill>With {taxWord}</MkPill></th>
            </tr>
          </thead>
          <tbody>
            {showAddProductRow && (
              <tr className="qpi-pt__add">
                <td className="is-st1"><MkPill tone="cyan">New</MkPill></td>
                <td className={`is-st2 is-left${noProducts ? ' is-invalid' : ''}`} title={noProducts ? 'At least 1 product is required to proceed' : undefined}>
                  <ProductPicker
                    value={draft.name}
                    options={pickOptions}
                    onChange={onProductPick}
                    placeholder="Select product"
                    emptyText="No products to add"
                  />
                </td>
                <NumCell value={draft.qty} placeholder="0" disabled={!picked} onChange={(qty) => setDraft({ ...draft, qty })} />
                <td>{picked ? draftMaster?.uom || '—' : '—'}</td>
                <NumCell value={draft.rate} placeholder="0.00" disabled={!picked} onChange={(rate) => setDraft({ ...draft, rate })} />
                {isIntl
                  ? <NumCell value={draft.taxPct} placeholder="0" disabled={!picked} max={TAX_PCT_MAX} onChange={(taxPct) => setDraft({ ...draft, taxPct })} />
                  : draftTax.pct.map((v, i) => <td key={`p${i}`}>{picked ? `${v}%` : '—'}</td>)}
                {draftTax.amt.map((v, i) => (picked ? <AmtCell key={`a${i}`} text={money(v)} /> : <td key={`a${i}`}>{NA}</td>))}
                {picked ? <AmtCell text={money(calcRow(draft).rateWithTax)} /> : <td>{NA}</td>}
                {picked ? <AmtCell className="is-cost" text={money(calcRow(draft).amount)} /> : <td className="is-cost">{NA}</td>}
                <td><MkAction icon={MasterIcon.plus(15, 2.6)} label="Add product" onClick={addProduct} /></td>
              </tr>
            )}
            {products.map((p, i) => {
              const c = calcRow(p);
              const t = lineTax(p, mode);
              const m = p.productId != null ? masterById.get(p.productId) : undefined;
              return (
                <tr key={p.id}>
                  <td className="is-st1">{i + 1}</td>
                  <td className="is-st2 is-left"><ProductCell label={p.name} hsn={p.hsn || m?.hsn || null} gst={isIntl ? null : p.taxPct} segment={m?.segment} /></td>
                  <NumCell value={p.qty} placeholder="0" onChange={(qty) => setLine(p.id, { qty })} />
                  <td>{m?.uom || '—'}</td>
                  <NumCell value={p.rate} placeholder="0.00" onChange={(rate) => setLine(p.id, { rate })} />
                  {isIntl
                    ? <NumCell value={p.taxPct} placeholder="0" max={TAX_PCT_MAX} onChange={(taxPct) => setLine(p.id, { taxPct })} />
                    : t.pct.map((v, k) => <td key={`p${k}`}>{v}%</td>)}
                  {t.amt.map((v, k) => <AmtCell key={`a${k}`} text={money(v)} />)}
                  <AmtCell text={money(c.rateWithTax)} />
                  <AmtCell className="is-cost" text={money(c.amount)} />
                  <td>
                    <MkAction soft icon={MasterIcon.trashBin(15, 2.2)} label={lastLocked ? 'At least one product is required' : 'Remove this product'}
                      onClick={() => { if (lastLocked) toast.error('Cannot remove', 'At least one product is required.'); else removeProduct(p.id); }} />
                  </td>
                </tr>
              );
            })}
            {anyProductsLoading && products.length === 0 && <ShimmerTableRows rows={3} cols={COL_W[mode].length} cellClassName="" keyPrefix="qpi-sk" />}
          </tbody>
          {products.length > 0 && (
            <tfoot>
              <tr>
                <td colSpan={2} className="is-st1 is-left is-lbl">Totals</td>
                <AmtCell text={totals.qty.toLocaleString('en-IN')} />
                <td colSpan={2 + PCT_HEAD[mode].length} />
                {AMT_HEAD[mode].map((h, k) => <AmtCell key={h} text={money(totals.amt[k] ?? 0)} />)}
                <td />
                <AmtCell className="is-final" text={money(totals.total)} />
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {removed.length > 0 && (
        <div className="qpi-rm">
          <div className="qpi-rm__hd">
            <span className="qpi-rm__ic">{MasterIcon.trashBin(14, 2.2)}</span>
            <div className="qpi-rm__t">
              <b>Removed Products</b>
              <small>{removed.length} product{removed.length === 1 ? '' : 's'} removed {form.oppId ? `from ${labelCode(form.opportunity)}` : `from this ${docLabel}`} · restore to add back to this {docLabel}</small>
            </div>
            {removed.length > 1 && <MasterPopupButton onClick={() => restoreProduct('all')}>{RESTORE_ICO}Restore All</MasterPopupButton>}
          </div>
          <div className="qpi-rm__list">
            {removed.map(({ row }, n) => {
              const [code, ...rest] = row.name.split(' – ');
              const name = rest.length ? rest.join(' – ') : row.name;
              const uom = row.productId != null ? masterById.get(row.productId)?.uom : undefined;
              return (
                <div key={row.id} className="qpi-rm__it">
                  <div className="qpi-rm__b">
                    <b title={name}>{name}</b>
                    <MkLine kv>
                      {rest.length > 0 && <MkTag>{formatProductCode(code)}</MkTag>}
                      <em>Qty</em>{row.qty.toLocaleString('en-IN')}{uom ? ` ${uom}` : ''}
                      <MkLineSep /><em>Rate</em>{money(row.rate)}
                    </MkLine>
                  </div>
                  <MasterPopupButton primary onClick={() => restoreProduct(n)}>{RESTORE_ICO}Restore</MasterPopupButton>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <div className="qpi-sum">
        <div className="qpi-sum__chg">
          <div className="qpi-sum__hd">Additional Charges</div>
          <MasterFormGrid cols={3}>
            {CHARGE_FIELDS.map(f => (
              <MasterField key={f.key} label={f.label}>
                <MasterInput prefix={ccySign.trim()} type="number" min="0" inputMode="decimal" placeholder="0.00" value={charges[f.key] || ''}
                  onChange={(e) => { const n = Math.max(0, Number(e.target.value) || 0); if (n <= AMOUNT_MAX) setCharges({ ...charges, [f.key]: n }); }} />
              </MasterField>
            ))}
          </MasterFormGrid>
          <div className="qpi-sum__note">
            {supplyNote}
            {form.oppId ? ' · rates are pre-filled from the latest price shared in Stage 4.' : ' · rates default to the Product Master price — edit as needed.'}
          </div>
        </div>
        <div className="qpi-tot">
          <TotRow label={`Product Amount (Without ${taxWord})`} value={money(subTotal)} />
          <TotRow label={`Total ${taxWord} Amount`} value={money(taxTotal)} />
          <TotRow label="Total Charges" value={money(chargesTotal(charges))} />
          {isIntl && fxRate > 0 && <TotRow label="Equivalent in INR" value={money2In('INR')(grandTotal * fxRate)} />}
          <TotRow grand label="Grand Total" value={money(grandTotal)} />
        </div>
      </div>
    </>
  );
}
