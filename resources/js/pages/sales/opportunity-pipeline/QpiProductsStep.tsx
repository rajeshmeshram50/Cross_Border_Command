import { useEffect, useMemo, useRef, useState } from 'react';
import api from '../../../api';
import { segmentLabel } from '../../../components/ui/SegmentBadge';
import { ProductPicker, type ProductMappingOpt } from '../../p2p/p2p-master-management/supplier-management/supplier-map-kit';
import { type BasicFormState, type ProductRow, type Charges, CHARGE_FIELDS, chargesTotal, calcRow, isIntraState, splitTax } from './qpiFormModel';
import { type MasterOpt, displayProductLabel, type ProductMasterRow } from './qpiMasters';
import { IconWarn } from './qpiIcons';
import { MasterIcon, MkTag, MasterPopupEmpty } from '../../../components/master-kit';
import { labelCode } from './QpiBasicForm';
import { money2In, ccySymbol } from '../../../utils/currency';
import { formatProductCode } from '../../../utils/formatProductCode';
import { currencyCode } from './qpiConfig';

type TaxMode = 'intra' | 'inter' | 'intl';

const COL_W: Record<TaxMode, (number | null)[]> = {
  intra: [48, null, 80, 60, 104, 60, 60, 100, 100, 108, 104, 128, 60],
  inter: [60, null, 92, 68, 120, 80, 116, 120, 144, 72],
  intl:  [60, null, 92, 68, 120, 80, 120, 120, 144, 72],
};
const PCT_HEAD: Record<TaxMode, string[]> = { intra: ['CGST (%)', 'SGST (%)'], inter: ['IGST (%)'], intl: ['Tax (%)'] };
const AMT_HEAD: Record<TaxMode, string[]> = { intra: ['CGST Amount', 'SGST Amount', 'Total GST Amount'], inter: ['IGST Amount'], intl: ['Tax Amount'] };

function lineTax(p: ProductRow, mode: TaxMode) {
  const t = splitTax(p, mode === 'intra');
  if (mode === 'intra') return { pct: [t.cgstP, t.sgstP], amt: [t.cgstA, t.sgstA, t.cgstA + t.sgstA] };
  if (mode === 'inter') return { pct: [t.igstP], amt: [t.igstA] };
  return { pct: [p.taxPct], amt: [calcRow(p).taxAmt] };
}

function ProductCell({ label, hsn, gst, segment }: { label: string; hsn: string | null; gst: number | null; segment?: string | null }) {
  const [code, ...rest] = label.split(' – ');
  const name = rest.length ? rest.join(' – ') : label;
  return (
    <div className="qpi-pc">
      <b title={name}>{name}</b>
      <div className="qpi-pc__meta">
        {rest.length > 0 && <MkTag>{formatProductCode(code)}</MkTag>}
        <span className="qpi-pc__kv">HSN <b>{hsn || '—'}</b></span>
        {gst != null && <><i /><span className="qpi-pc__kv">GST <b>{gst}%</b></span></>}
        {segment && <span className="qpi-seg" title={segment}>{MasterIcon.grid(10, 2.4)}<span>{segment}</span></span>}
      </div>
    </div>
  );
}

function NumCell({ value, placeholder, disabled, onChange }: { value: number; placeholder: string; disabled?: boolean; onChange: (n: number) => void }) {
  return (
    <td className="qpi-ed">
      <input className="qpi-cin" type="number" min="0" inputMode="decimal" placeholder={placeholder} disabled={disabled}
        value={value || ''} onChange={(e) => onChange(Number(e.target.value))} />
    </td>
  );
}

const NA = <span className="qpi-na">—</span>;

function ChargeInput({ label, sign, value, onChange }: { label: string; sign: string; value: number; onChange: (n: number) => void }) {
  return (
    <label className="qpi-chg">
      <span className="qpi-chg__lbl">{label}</span>
      <span className="qpi-chg__box">
        <span className="qpi-chg__cur">{sign.trim()}</span>
        <input type="number" min="0" inputMode="decimal" placeholder="0.00" value={value || ''}
          onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))} />
      </span>
    </label>
  );
}

export function ProductsStep(props: {
  form: BasicFormState;
  products: ProductRow[];
  setProducts: (p: ProductRow[]) => void;
  removeProduct: (id: number) => void;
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
}) {
  const { form, products, setProducts, removeProduct, draft, setDraft, addProduct, charges, setCharges, subTotal, grandTotal,
          productOptions, productsRaw, loadingProducts, homeStateCode, customerSegments, customerSegmentIds } = props;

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
  const zeroTaxLines = useMemo(
    () => (isIntl ? [] : products.filter(p => !(p.taxPct > 0))),
    [isIntl, products],
  );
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

  return (
    <>
      {products.length === 0 && !anyProductsLoading && (
        <div className="qpi-product-warn">
          <span className="qpi-product-warn-icon"><IconWarn /></span>
          At least 1 product is required to proceed
        </div>
      )}

      {zeroTaxLines.length > 0 && (
        <div className="qpi-product-warn">
          <span className="qpi-product-warn-icon"><IconWarn /></span>
          No GST % set on {zeroTaxLines.map(p => p.name.split(' – ')[0] || p.name).join(', ')} — {zeroTaxLines.length === 1 ? 'this line is' : 'these lines are'} quoted tax-free.
          {' '}Tax comes from the product master; set the GST on the product record to change it.
        </div>
      )}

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
              <th className="is-ed">Product Rate<span className="qpi-pt__sub">Without {taxWord}</span></th>
              {PCT_HEAD[mode].map(h => <th key={h} className={isIntl ? 'is-ed' : undefined}>{h}</th>)}
              {AMT_HEAD[mode].map(h => <th key={h}>{h}</th>)}
              <th>Product Rate<span className="qpi-pt__sub is-w">With {taxWord}</span></th>
              <th className="is-final">Total Product Amount<span className="qpi-pt__sub is-w">With {taxWord}</span></th>
            </tr>
          </thead>
          <tbody>
            {showAddProductRow && (
              <tr className="qpi-pt__add">
                <td className="is-st1"><span className="qpi-new">New</span></td>
                <td className="is-st2 is-left">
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
                  ? <NumCell value={draft.taxPct} placeholder="0" disabled={!picked} onChange={(taxPct) => setDraft({ ...draft, taxPct })} />
                  : draftTax.pct.map((v, i) => <td key={`p${i}`}>{picked ? `${v}%` : '—'}</td>)}
                {draftTax.amt.map((v, i) => <td key={`a${i}`}>{picked ? money(v) : NA}</td>)}
                <td>{picked ? money(calcRow(draft).rateWithTax) : NA}</td>
                <td className="is-cost">{picked ? money(calcRow(draft).amount) : NA}</td>
                <td><button type="button" className="qpi-nl-add" title="Add product" aria-label="Add product" onClick={addProduct}>{MasterIcon.plus(16, 2.6)}</button></td>
              </tr>
            )}
            {products.map((p, i) => {
              const c = calcRow(p);
              const t = lineTax(p, mode);
              const m = p.productId != null ? masterById.get(p.productId) : undefined;
              return (
                <tr key={p.id}>
                  <td className="is-st1">{i + 1}</td>
                  <td className="is-st2 is-left"><ProductCell label={p.name} hsn={p.hsn} gst={isIntl ? null : p.taxPct} segment={m?.segment} /></td>
                  <NumCell value={p.qty} placeholder="0" onChange={(qty) => setLine(p.id, { qty })} />
                  <td>{m?.uom || '—'}</td>
                  <NumCell value={p.rate} placeholder="0.00" onChange={(rate) => setLine(p.id, { rate })} />
                  {isIntl
                    ? <NumCell value={p.taxPct} placeholder="0" onChange={(taxPct) => setLine(p.id, { taxPct })} />
                    : t.pct.map((v, k) => <td key={`p${k}`}>{v}%</td>)}
                  {t.amt.map((v, k) => <td key={`a${k}`}>{money(v)}</td>)}
                  <td>{money(c.rateWithTax)}</td>
                  <td className="is-cost">{money(c.amount)}</td>
                  <td>
                    <button type="button" className="qpi-rowdel" disabled={lastLocked}
                      title={lastLocked ? 'At least one product is required' : 'Remove this product'} aria-label="Remove product"
                      onClick={() => removeProduct(p.id)}>{MasterIcon.trash(16, 2)}</button>
                  </td>
                </tr>
              );
            })}
            {anyProductsLoading && products.length === 0 && Array.from({ length: 3 }).map((_, r) => (
              <tr key={`sk-${r}`} className="qpi-products-skel-row">
                {COL_W[mode].map((_, c) => <td key={c}><span className="qpi-skel" /></td>)}
              </tr>
            ))}
          </tbody>
          {products.length > 0 && (
            <tfoot>
              <tr>
                <td colSpan={2} className="is-st1 is-left is-lbl">Totals</td>
                <td>{totals.qty.toLocaleString('en-IN')}</td>
                <td colSpan={2 + PCT_HEAD[mode].length} />
                {AMT_HEAD[mode].map((h, k) => <td key={h}>{money(totals.amt[k] ?? 0)}</td>)}
                <td />
                <td className="is-final">{money(totals.total)}</td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      <div className="qpi-sum">
        <div className="qpi-sum__chg">
          <div className="qpi-sum__hd">Additional Charges</div>
          <div className="qpi-sum__grid">
            {CHARGE_FIELDS.map(f => (
              <ChargeInput key={f.key} label={f.label} sign={ccySign} value={charges[f.key]}
                onChange={(n) => setCharges({ ...charges, [f.key]: n })} />
            ))}
          </div>
          <div className="qpi-sum__note">
            {supplyNote}
            {form.oppId ? ' · rates are pre-filled from the latest price shared in Stage 4.' : ' · rates default to the Product Master price — edit as needed.'}
          </div>
        </div>
        <div className="qpi-tot">
          <div className="qpi-tot__row"><span>Product Amount (Without {taxWord})</span><b>{money(subTotal)}</b></div>
          <div className="qpi-tot__row"><span>Total {taxWord} Amount</span><b>{money(taxTotal)}</b></div>
          <div className="qpi-tot__row"><span>Total Charges</span><b>{money(chargesTotal(charges))}</b></div>
          {isIntl && fxRate > 0 && (
            <div className="qpi-tot__row"><span>Equivalent in INR</span><b>{money2In('INR')(grandTotal * fxRate)}</b></div>
          )}
          <div className="qpi-tot__row is-grand"><span>Grand Total</span><b>{money(grandTotal)}</b></div>
        </div>
      </div>
    </>
  );
}
