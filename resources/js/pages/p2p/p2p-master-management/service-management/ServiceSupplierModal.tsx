import { Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useToast } from '../../../../contexts/ToastContext';
import { useConfirm } from '../../../../contexts/ConfirmContext';
import {
  MasterPopup, MasterPopupButton, MasterPopupNote, MasterPopupCard, MasterPopupSearch, MasterPopupAction, MasterPopupTableBox, MasterPopupEmpty, MasterTable,
  MasterPager, MasterOriginCards, MasterOriginCard,
  MkSr, MkLine, MkClip, MkTwoLine, MkPill, MkDash, MkActions, MkAction,
  type MasterColumn,
} from '../../../../components/master-kit';
import { lazyPage } from '../../../../utils/lazyPage';
import type { SupplierScope } from '../supplier-management/SupplierScopeGate';
import {
  GST_RATES, fmtCurrency, isIntl, makeIntlSupplier, makeSupplier,
  type MappedSupplier, type SupplierOrigin,
} from './serviceData';
import { loadServiceBundle, loadSupplierPool, type ApiServiceType, type BundleVendor, type ServiceBundle, type SupplierBucket } from './serviceApi';
import { SVC_ICONS } from './serviceIcons';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import Tooltip from '../../../../components/ui/Tooltip';
import { supplierTypeForBucket } from '../supplier-management/serviceMapping';
import { Field, SelectInput } from '../product-management/productFields';
import '../product-management/product-form.css';
import './service-suppliers.css';

const AddVendorModal = lazyPage(() => import('../supplier-management/AddVendorModal'));

/** Rows per page in the mapped suppliers table (Customer link popups use a fixed size too). */
const SUP_PAGE = 10;

/** True when no other layer (a nested kit popup, the Supplier form) is open above this popup:
 *  Escape then belongs to the top one only. */
const isTopLayer = (nested: boolean) =>
  !document.querySelector('.avm-backdrop, .apm-mv-backdrop') && (!nested || document.querySelectorAll('.mk-pop-ov').length <= 1);

type VendorOpt = {
  id: string; code: string; name: string; type: string; state: string; contact: string;
  origin: SupplierOrigin; country: string; city: string; gstStateCode: string; currency: string;
  serviceType: ApiServiceType | null; classification: string | null;
};

type CurrencyOpt = { code: string; rate: number };

const toVendors = (list: BundleVendor[]): VendorOpt[] => list.map(v => ({
  id: String(v.id),
  code: String(v.vendor_code ?? ''),
  name: String(v.company_name ?? ''),
  type: String(v.supplier_type ?? ''),
  state: String(v.state ?? ''),
  contact: String(v.contact_person ?? ''),
  serviceType: (v.supplier_service_type ?? null) as ApiServiceType | null,
  classification: v.supplier_classification ?? null,
  origin: v.origin === 'international' ? 'international' : 'domestic',
  country: String(v.country ?? ''),
  city: String(v.city ?? ''),
  gstStateCode: String(v.gst_state_code ?? ''),
  currency: String(v.currency ?? ''),
}));

const toCurrencies = (b: ServiceBundle): CurrencyOpt[] => (b.currencies ?? [])
  .map(c => ({ code: String(c.code).toUpperCase(), rate: Number(c.exchange_rate) || 0 }))
  .filter(c => c.code && c.code !== 'INR');

export const formatSupplierCode = (raw: string): string => {
  const m = String(raw ?? '').match(/(\d+)\s*$/);
  return m ? `S-${m[1].padStart(3, '0')}` : String(raw ?? '');
};

const MAX_PRICE = 9999999999.99;
const MAX_RATE = 99999.9999;

const money = (n: number) => `₹ ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const vendorCaches = new Map<string, VendorOpt[]>();
let currencyCache: CurrencyOpt[] = [];
const bucketKey = (b?: SupplierBucket | null) => (b ? `${b.service_type}:${b.classification ?? ''}` : '');

async function loadVendors(bucket?: SupplierBucket | null, force = false): Promise<VendorOpt[]> {
  const key = bucketKey(bucket);
  const hit = vendorCaches.get(key);
  if (hit && !force) return hit;
  const [b, pool] = await Promise.all([loadServiceBundle(force), loadSupplierPool(bucket)]);
  const list = toVendors(pool);
  vendorCaches.set(key, list);
  currencyCache = toCurrencies(b);
  return list;
}

const FLAG = (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 21V4" /><path d="M3 4h13l-2 4 2 4H3" /></svg>
);
const GLOBE = (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></svg>
);
/* Delete: the Supplier module's Map Products remove icon (bin with two lines inside). */
const DEL = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /></svg>
);
/* Origin card icons and content: the Supplier module's "Add Supplier" origin picker. */
const osv = (children: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const O = {
  home: osv(<><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" /></>),
  globe: osv(<><circle cx="12" cy="12" r="9.5" /><line x1="2.5" y1="12" x2="21.5" y2="12" /><path d="M12 2.5c2.6 2.6 4 6 4 9.5s-1.4 6.9-4 9.5c-2.6-2.6-4-6-4-9.5s1.4-6.9 4-9.5z" /></>),
  truck: osv(<><rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></>),
  ship: osv(<><path d="M2 20c2 1 4 1 6 0s4-1 6 0 4 1 6 0" /><path d="M4 17l-1-5h18l-1 5" /><path d="M6 12V7h12v5" /><path d="M12 3v4" /></>),
  cur: osv(<><line x1="12" y1="1" x2="12" y2="23" /><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" /></>),
  pct: osv(<><line x1="19" y1="5" x2="5" y2="19" /><circle cx="6.5" cy="6.5" r="2.5" /><circle cx="17.5" cy="17.5" r="2.5" /></>),
  doc: osv(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></>),
  arrow: osv(<><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></>),
};
const ORIGIN_CARDS = [
  { o: 'domestic' as const, icon: O.home, tag: { label: 'Local Purchase', icon: O.truck }, title: 'Domestic Supplier',
    desc: 'Supplier based in India — we purchase in ₹ with GST.',
    flow: ['Indian supplier', 'Purchase in India'] as [string, string],
    rows: [{ icon: O.cur, k: 'Currency', v: 'INR (₹)' }, { icon: O.pct, k: 'GST', v: 'Charged on supplier invoice' }, { icon: O.doc, k: 'Tax ID', v: 'GST Number · PAN' }],
    pills: ['Price in ₹', 'GST %', 'State & GST Code'] },
  { o: 'international' as const, icon: O.globe, tag: { label: 'Import', icon: O.ship }, title: 'International Supplier',
    desc: 'Supplier based outside India — we import in foreign currency.',
    flow: ['Overseas supplier', 'Import to India'] as [string, string],
    rows: [{ icon: O.cur, k: 'Currency', v: 'Foreign · USD, EUR, AED…' }, { icon: O.pct, k: 'GST', v: 'Not charged by supplier' }, { icon: O.doc, k: 'Tax ID', v: 'TIN · supplier country' }],
    pills: ['Price in Currency', 'Exchange Rate', 'INR Equivalent'] },
];

/** An amount cut after its first 8 digits (₹ / currency signs, spaces and commas are not counted),
 *  e.g. "₹ 9,99,99,99,999.99" shows "₹ 9,99,99,99…"; the full amount is in the tooltip. */
const AMOUNT_DIGITS = 8;
function Amount({ text }: { text: string }) {
  let digits = 0, cut = -1;
  for (let k = 0; k < text.length; k++) {
    if (!/\d/.test(text[k])) continue;
    if (digits === AMOUNT_DIGITS) { cut = k; break; }
    digits++;
  }
  if (cut < 0) return <>{text}</>;
  return <Tooltip label={text}><span className="mk-clip">{text.slice(0, cut).replace(/[,.\s]+$/, '')}…</span></Tooltip>;
}

export function SupplierMapPanel({
  serviceName, suppliers, onChange, defaultGst, loading = false, bucket = null, searchable = true,
}: {
  serviceName: string;
  suppliers: MappedSupplier[];
  onChange: (next: MappedSupplier[]) => void;
  loading?: boolean;
  defaultGst?: number;
  bucket?: SupplierBucket | null;
  /** Show the search box in the card header (the Map Service Suppliers popup); the Add / Edit Service
   *  form's Stage 2 hides it. */
  searchable?: boolean;
}) {
  const toast = useToast();
  const gstDefault = String(defaultGst ?? 18);
  const gstOpts = useMemo(
    () => [...new Set([...GST_RATES, ...(defaultGst != null ? [defaultGst] : [])])]
      .sort((a, b) => a - b)
      .map(r => ({ value: String(r), label: String(r) })),
    [defaultGst],
  );
  const confirm = useConfirm();

  const bKey = bucketKey(bucket);
  const [vendors, setVendors] = useState<VendorOpt[]>(vendorCaches.get(bKey) ?? []);
  const [vendorsLoading, setVendorsLoading] = useState(!vendorCaches.has(bKey));
  useEffect(() => {
    let live = true;
    setVendorsLoading(!vendorCaches.has(bKey));
    loadVendors(bucket)
      .then(v => { if (live) { setVendors(v); setCurrencies(currencyCache); } })
      .catch(() => { if (live) toast.error('Could not load suppliers', 'Please refresh and try again.'); })
      .finally(() => { if (live) setVendorsLoading(false); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast, bKey]);

  /* Search (kit MasterPopupSearch, as in the Customer / Consignee link popups): name, code, origin,
     state / country, contact or currency. Rows keep their index in `suppliers` for Edit / Unmap. */
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const shown = useMemo(() => suppliers
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => !needle || [
      s.name, s.code, formatSupplierCode(s.code), isIntl(s) ? 'international' : 'domestic', s.state, s.country, s.contact, s.currency,
    ].some(v => String(v ?? '').toLowerCase().includes(needle))), [suppliers, needle]);

  const [supPage, setSupPage] = useState(1);
  const supPages = Math.max(1, Math.ceil(shown.length / SUP_PAGE));
  const supPageSafe = Math.min(supPage, supPages);
  const supStart = (supPageSafe - 1) * SUP_PAGE;
  const pageSuppliers = shown.slice(supStart, supStart + SUP_PAGE);

  const [step, setStep] = useState<'closed' | 'choose' | 'form'>('closed');
  const [origin, setOrigin] = useState<SupplierOrigin>('domestic');
  const intl = origin === 'international';
  const [selCode, setSelCode] = useState('');
  const [price, setPrice] = useState('');
  const [gst, setGst] = useState(gstDefault);
  const [currency, setCurrency] = useState('USD');
  const [currencies, setCurrencies] = useState<CurrencyOpt[]>(currencyCache);
  const rateOf = (c: string) => currencies.find(x => x.code === c)?.rate ?? 0;
  const [fx, setFx] = useState('');
  const [errors, setErrors] = useState<{ supplier?: string; price?: string; fx?: string }>({});
  const [editIdx, setEditIdx] = useState<number | null>(null);
  const editRow = editIdx != null ? suppliers[editIdx] ?? null : null;

  const [addScope, setAddScope] = useState<SupplierScope | null>(null);
  const [editVendorId, setEditVendorId] = useState<number | null>(null);
  useEffect(() => {
    document.body.classList.toggle('apm-supplier-wizard-open', addScope !== null || editVendorId !== null);
    return () => document.body.classList.remove('apm-supplier-wizard-open');
  }, [addScope, editVendorId]);

  const mappedDom = useMemo(
    () => new Set(suppliers.filter((s, k) => !isIntl(s) && k !== editIdx).map(s => formatSupplierCode(s.code))),
    [suppliers, editIdx],
  );
  const mappedIntl = useMemo(
    () => new Set(suppliers.filter((s, k) => isIntl(s) && k !== editIdx).map(s => formatSupplierCode(s.code))),
    [suppliers, editIdx],
  );
  const domPool = useMemo(
    () => vendors.filter(v => v.origin === 'domestic' && v.code && !mappedDom.has(formatSupplierCode(v.code))),
    [vendors, mappedDom],
  );
  const intlPool = useMemo(
    () => vendors.filter(v => v.origin === 'international' && v.code && !mappedIntl.has(formatSupplierCode(v.code))),
    [vendors, mappedIntl],
  );

  const fromRow: VendorOpt | null = editRow ? {
    id: editRow.vendorId ?? '', code: editRow.code, name: editRow.name, type: editRow.type,
    state: intl ? '' : editRow.state, contact: editRow.contact, origin,
    country: editRow.country ?? (intl ? '' : 'India'), city: intl ? editRow.state : '',
    gstStateCode: editRow.gstStateCode ?? '', currency: editRow.currency ?? 'INR',
    serviceType: null, classification: null,
  } : null;
  const domSel = !intl ? domPool.find(v => v.code === selCode) ?? (editRow ? fromRow : null) : null;
  const intlSel = intl ? intlPool.find(v => v.code === selCode) ?? (editRow ? fromRow : null) : null;
  const selVendor = domSel ?? intlSel;
  /** Suppliers the select offers: only the one being edited, or the not-yet-mapped pool of this origin. */
  const pickVendors: VendorOpt[] = editRow
    ? [selVendor ?? fromRow].filter((v): v is VendorOpt => v != null)
    : intl ? intlPool : domPool;
  const editableId = selVendor && /^\d+$/.test(selVendor.id) ? Number(selVendor.id) : null;

  const refreshVendors = (selectName?: string) => {
    vendorCaches.clear();
    setVendorsLoading(true);
    loadVendors(bucket, true)
      .then(v => {
        setVendors(v);
        if (selectName) {
          const hit = v.find(o => o.name.trim().toLowerCase() === selectName);
          if (hit?.code) setSelCode(hit.code);
        }
      })
      .catch(() => {})
      .finally(() => setVendorsLoading(false));
  };

  const priceNum = parseFloat(price) || 0;
  const gstNum = Number(gst) || 0;
  const fxNum = parseFloat(fx) || 0;
  const gstAmt = +(priceNum * gstNum / 100).toFixed(2);
  const domTotal = +(priceNum + gstAmt).toFixed(2);

  const resetForm = () => {
    setSelCode(''); setPrice(''); setGst(gstDefault); setCurrency(currencies[0]?.code ?? 'USD'); setFx(currencies[0] ? String(currencies[0].rate) : ''); setErrors({});
  };
  const openChooser = () => { resetForm(); setEditIdx(null); setStep('choose'); };
  const pickOrigin = (o: SupplierOrigin) => { resetForm(); setEditIdx(null); setOrigin(o); setStep('form'); };
  const close = () => { setStep('closed'); setEditIdx(null); };
  const openEdit = (i: number) => {
    const s = suppliers[i];
    if (!s) return;
    const foreign = isIntl(s);
    setErrors({});
    setEditIdx(i);
    setOrigin(foreign ? 'international' : 'domestic');
    setSelCode(s.code);
    setPrice(String(s.price));
    setGst(String(s.gst ?? gstDefault));
    if (foreign) { setCurrency(s.currency ?? 'USD'); setFx(s.fx != null ? String(s.fx) : ''); }
    setStep('form');
  };

  // The supplier form is the Product popup (not a kit popup), so it closes on Escape here,
  // unless the Supplier form opened from its "+" / edit is on top.
  useEffect(() => {
    if (step !== 'form') return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.avm-backdrop')) close(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  const changeCurrency = (c: string) => {
    setCurrency(c);
    setFx(rateOf(c) ? String(rateOf(c)) : '');
    setErrors(e => ({ ...e, fx: undefined }));
  };

  const saveDraft = () => {
    const errs: typeof errors = {};
    if (!selCode) errs.supplier = 'This field is required';
    if (!(priceNum > 0)) errs.price = price.trim() === '' ? 'This field is required' : 'Price must be greater than 0';
    else if (priceNum > MAX_PRICE) errs.price = 'Price is too large (max 9,99,99,99,999.99)';
    if (intl && !(fxNum > 0)) errs.fx = fx.trim() === '' ? 'This field is required' : 'Exchange rate must be greater than 0';
    else if (intl && fxNum > MAX_RATE) errs.fx = 'Exchange rate is too large (max 99,999.9999)';
    setErrors(errs);
    if (Object.keys(errs).length) return;

    let row: MappedSupplier;
    if (intl && intlSel) {
      row = makeIntlSupplier({ ...intlSel, vendorId: intlSel.id }, priceNum, currency, fxNum);
    } else if (domSel) {
      row = {
        ...makeSupplier({
          vendorId: domSel.id, code: domSel.code, name: domSel.name, type: domSel.type || '—',
          state: domSel.state || '—', contact: domSel.contact || '—',
        }, priceNum, gstNum),
        origin: 'domestic', country: 'India', gstStateCode: domSel.gstStateCode || undefined,
      };
    } else {
      return;
    }

    const amount = intl ? fmtCurrency(row.currency!, row.price) : money(row.total);
    if (editIdx != null) {
      const prev = suppliers[editIdx];
      onChange(suppliers.map((s, k) => (k === editIdx ? { ...row, mapId: prev?.mapId } : s)));
      toast.success('Supplier updated', `${row.name} · ${amount}`);
    } else {
      onChange([...suppliers, row]);
      toast.success('Supplier mapped', `${row.name} mapped as ${intl ? 'International' : 'Domestic'} supplier · ${amount}`);
    }
    close();
  };

  const remove = async (i: number) => {
    const s = suppliers[i];
    const ok = await confirm({
      title: 'Unmap supplier?',
      message: <>“<strong>{s.name}</strong>” will be removed from this service.</>,
      confirmLabel: 'Unmap',
    });
    if (!ok) return;
    onChange(suppliers.filter((_, k) => k !== i));
  };

  const auto = (v?: string) => (v == null ? '' : (v || '—'));
  const svc = serviceName || 'this service';
  const [chosen, setChosen] = useState<SupplierOrigin | null>(null);

  /* Figma svmsListHtml: plain cells (name + teal code, bold text, amber GST pill, teal total). */
  const cols: MasterColumn<{ s: MappedSupplier; i: number }>[] = [
    { key: 'sr', label: 'Sr. No', width: 60, render: ({ i }) => <MkSr n={i + 1} /> },
    {
      key: 'sup', label: 'Supplier', width: 210, align: 'left',
      render: ({ s }) => <MkTwoLine title={s.name ? <MkClip text={s.name} max={20} /> : '—'}><MkLine teal>{formatSupplierCode(s.code)}</MkLine></MkTwoLine>,
    },
    {
      key: 'org', label: 'Supplier Origin', width: 120,
      render: ({ s }) => (isIntl(s)
        ? <MkPill tone="aqua" icon={GLOBE}>International</MkPill>
        : <MkPill tone="green" icon={FLAG}>Domestic</MkPill>),
    },
    {
      key: 'loc', label: 'State / Country', width: 125, align: 'left',
      render: ({ s }) => (isIntl(s)
        ? <MkTwoLine title={s.country || '—'} sub={s.state || undefined} />
        : <MkTwoLine title={s.state && s.state !== '—' ? s.state : '—'} />),
    },
    { key: 'ct', label: 'Contact Person', width: 125, align: 'left', render: ({ s }) => <MkTwoLine title={s.contact || '—'} /> },
    {
      key: 'price', label: 'Price', width: 95, align: 'left',
      render: ({ s }) => (isIntl(s)
        ? <MkTwoLine title={<Amount text={fmtCurrency(s.currency ?? 'USD', s.price)} />} sub={`@ ₹${(s.fx ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 4 })} / ${s.currency}`} />
        : <MkTwoLine title={<Amount text={money(s.price)} />} />),
    },
    {
      key: 'gst', label: 'GST (%)', width: 75, align: 'left',
      render: ({ s }) => (isIntl(s) ? <MkPill tone="grey">No GST</MkPill> : <MkPill tone="amber">{String(Number(s.gst.toFixed(2)))}%</MkPill>),
    },
    { key: 'gv', label: 'GST Value', width: 95, align: 'left', render: ({ s }) => (isIntl(s) ? <MkDash /> : <MkTwoLine title={<Amount text={money(s.gstAmt)} />} />) },
    {
      key: 'tot', label: 'Total Cost', width: 110, align: 'left',
      render: ({ s }) => (isIntl(s)
        ? <MkTwoLine title={<span className="svm-tot"><Amount text={fmtCurrency(s.currency ?? 'USD', s.total)} /></span>} sub={`≈ ${money(s.inr ?? 0)}`} />
        : <MkTwoLine title={<span className="svm-tot"><Amount text={money(s.total)} /></span>} />),
    },
    {
      key: 'act', label: 'Action', width: 110,
      render: ({ s, i }) => (
        <MkActions>
          <MkAction icon={SVC_ICONS.edit} label={`Edit price · ${s.name}`} onClick={() => openEdit(i)} />
          <MkAction soft icon={DEL} label={`Unmap ${s.name}`} onClick={() => { void remove(i); }} />
        </MkActions>
      ),
    },
  ];

  return (
    <>
      <MasterPopupCard icon={SVC_ICONS.mapUser} title="Mapped Service Suppliers" count={!loading && suppliers.length ? suppliers.length : undefined}
        sub="Suppliers who can deliver this service, with price & GST"
        actions={<>
          {searchable && <MasterPopupSearch value={q} onChange={v => { setQ(v); setSupPage(1); }} placeholder="Search supplier, code, state or contact..." />}
          <MasterPopupAction onClick={() => { setChosen(null); openChooser(); }} disabled={loading}>{SVC_ICONS.plus}Map Supplier</MasterPopupAction>
        </>}>
        {loading ? (
          <MasterPopupTableBox><ShimmerTable rows={3} cols={10} /></MasterPopupTableBox>
        ) : suppliers.length === 0 ? (
          <MasterPopupEmpty icon={SVC_ICONS.mapUser} title="No suppliers mapped yet">
            Use <em>Map Supplier</em> to link a Domestic supplier (price with GST) or an International supplier (price in its currency) to this service.
          </MasterPopupEmpty>
        ) : shown.length === 0 ? (
          <MasterPopupEmpty>No mapped supplier matches “{q.trim()}”.</MasterPopupEmpty>
        ) : (
          <>
            <MasterPopupTableBox>
              <MasterTable columns={cols} rows={pageSuppliers} rowKey={({ s, i }) => `${s.code}-${i}`} empty="" />
            </MasterPopupTableBox>
            <MasterPager plain hideNavWhenSinglePage unit={shown.length === 1 ? 'supplier' : 'suppliers'} total={shown.length} page={supPageSafe} pageSize={SUP_PAGE} onPage={setSupPage} />
          </>
        )}
      </MasterPopupCard>

      {/* Step 1: Domestic or International: the Supplier "Add Supplier" origin cards (kit MasterOriginCards). */}
      {step === 'choose' && (
        <MasterPopup size="form" width={820} className="mk-pop--plainhd" icon={SVC_ICONS.mapUser} title="Map Supplier"
          sub={<>Choose the supplier type for <b>{svc}</b></>} onClose={() => { if (isTopLayer(false)) close(); }}
          footer={<>
            <MasterPopupButton onClick={close}>Cancel</MasterPopupButton>
            <MasterPopupButton primary disabled={!chosen} onClick={() => { if (chosen) pickOrigin(chosen); }}>Continue{O.arrow}</MasterPopupButton>
          </>}>
          <MasterOriginCards toneTags>
            {ORIGIN_CARDS.map(({ o, ...c }) => {
              const n = o === 'domestic' ? domPool.length : intlPool.length;
              return (
                <MasterOriginCard key={o} kind={o} {...c}
                  desc={<>{c.desc} <b>{vendorsLoading ? 'Loading…' : `${n} available`}</b></>}
                  selected={chosen === o} onSelect={() => setChosen(o)} onPick={() => pickOrigin(o)} />
              );
            })}
          </MasterOriginCards>
        </MasterPopup>
      )}

      {/* Step 2: the supplier and its price: the Product module's Map Supplier popup (apm-mv-popup,
          product-form.css) with its shared Field / SelectInput, so both modules look and behave the same. */}
      {step === 'form' && createPortal((
        <div className="apm-mv-backdrop">
          <div className="apm-mv-popup" role="dialog" aria-modal="true" aria-label={editRow ? 'Edit Supplier' : 'Map Supplier'}>
            <div className="apm-mv-popup-head">
              <div className="apm-mv-popup-title">
                <span className="apm-mv-popup-ico">{SVC_ICONS.mapUser}</span>
                <div className="apm-mv-popup-htxt">
                  <div className="apm-mv-popup-title-main">
                    {editRow ? 'Edit Mapped Supplier' : 'Map Supplier'}
                    <span className={`apm-mv-origin ${intl ? 'is-intl' : 'is-dom'}`}>{intl ? GLOBE : FLAG}{intl ? 'International' : 'Domestic'}</span>
                  </div>
                  <div className="apm-mv-popup-title-sub">
                    {intl ? 'Link an overseas supplier with its price in foreign currency for ' : 'Link an Indian supplier with price & GST for '}<b>{svc}</b>
                  </div>
                </div>
              </div>
              <button type="button" className="apm-close apm-mv-close" onClick={close} aria-label="Close">{SVC_ICONS.x}</button>
            </div>

            <div className="apm-mv-popup-body">
              <div className="apm-mv-sec">{intl ? GLOBE : FLAG}Supplier Details</div>
              <div className="apm-mv-grid apm-mv-grid-sup">
                <Field label="Supplier Name" required error={errors.supplier}
                  addNew={!editRow} addTitle={`Add a new ${intl ? 'international' : 'domestic'} supplier`} onAdd={() => setAddScope(origin)}
                  onEdit={selCode ? () => { if (editableId != null) setEditVendorId(editableId); } : undefined}
                  editTitle="Edit the selected supplier" editDisabled={editableId == null}>
                  <SelectInput value={selCode} disabled={!!editRow}
                    onChange={v => { setSelCode(v); setErrors(e => ({ ...e, supplier: undefined })); }}
                    placeholder={vendorsLoading ? 'Loading suppliers…' : 'Select Supplier Name'}
                    emptyText={bucket ? 'No suppliers of this service type — add one, or set its Supplier Type.' : 'No suppliers available'}
                    options={pickVendors.map(v => ({
                      value: v.code, code: formatSupplierCode(v.code), label: intl && v.country ? `${v.name} · ${v.country}` : v.name,
                      badges: v.type ? [{ text: v.type, tone: 'gray' as const }] : [],
                    }))} />
                </Field>
                <Field label="Supplier Code" auto>
                  <input className="apm-input apm-readonly" value={selCode ? formatSupplierCode(selCode) : ''} readOnly placeholder="Auto-fills from supplier" />
                </Field>
                <Field label="Supplier Type" auto>
                  <input className="apm-input apm-readonly" value={auto(selVendor?.type)} readOnly placeholder="—" />
                </Field>
                {intl ? (
                  <>
                    <Field label="Country" auto>
                      <input className="apm-input apm-readonly" value={auto(intlSel?.country)} readOnly placeholder="—" />
                    </Field>
                    <Field label="City / Region" auto>
                      <input className="apm-input apm-readonly" value={auto(intlSel?.city)} readOnly placeholder="—" />
                    </Field>
                  </>
                ) : (
                  <Field label="State" auto>
                    <input className="apm-input apm-readonly" value={auto(domSel?.state)} readOnly placeholder="—" />
                  </Field>
                )}
                <Field label="Contact Person" auto>
                  <input className="apm-input apm-readonly" value={auto(selVendor?.contact)} readOnly placeholder="—" />
                </Field>
              </div>

              <div className="apm-mv-sec">
                {intl ? GLOBE : <b className="apm-mv-sec-rs" aria-hidden>₹</b>}
                {intl ? 'Price & Currency' : 'Price & GST'}
                {intl && <span className="apm-mv-sec-note">No GST — overseas supplier</span>}
              </div>
              <div className="apm-mv-grid">
                {intl ? (
                  <>
                    <Field label="Currency" required>
                      <SelectInput value={currency} onChange={changeCurrency} placeholder="Select currency"
                        options={currencies.map(c => ({ value: c.code, label: c.code }))} />
                    </Field>
                    <Field label={`Price (${currency})`} required error={errors.price}>
                      <input className="apm-input" type="number" min={0} step={0.01} placeholder="Price in supplier currency"
                        value={price} onChange={e => { setPrice(e.target.value); setErrors(er => ({ ...er, price: undefined })); }} />
                    </Field>
                    <Field label={`Exchange Rate (₹ per ${currency})`} required error={errors.fx}>
                      <input className="apm-input" type="number" min={0} step={0.0001} placeholder="e.g. 83.50"
                        value={fx} onChange={e => { setFx(e.target.value); setErrors(er => ({ ...er, fx: undefined })); }} />
                    </Field>
                    <Field label="INR Equivalent (₹)" auto>
                      <input className="apm-input apm-readonly" readOnly placeholder="Auto-computed"
                        value={price.trim() === '' || !(fxNum > 0) ? '' : (priceNum * fxNum).toFixed(2)} />
                    </Field>
                  </>
                ) : (
                  <>
                    <Field label="Price (₹)" required error={errors.price}>
                      <input className="apm-input" type="number" min={0} step={0.01} placeholder="Enter service price"
                        value={price} onChange={e => { setPrice(e.target.value); setErrors(er => ({ ...er, price: undefined })); }} />
                    </Field>
                    {defaultGst != null ? (
                      <Field label="GST %" auto autoLabel="Mapped">
                        <input className="apm-input apm-readonly" value={`${defaultGst}%`} readOnly title="GST % comes from the GST mapped on this service" />
                      </Field>
                    ) : (
                      <Field label="GST %" required>
                        <SelectInput value={gst} onChange={setGst} placeholder="Select GST %" options={gstOpts} />
                      </Field>
                    )}
                    <Field label="GST Amount (₹)" auto>
                      <input className="apm-input apm-readonly" value={price.trim() === '' ? '' : gstAmt.toFixed(2)} readOnly placeholder="Auto-computed" />
                    </Field>
                    <Field label="Total Amount (₹)" auto>
                      <input className="apm-input apm-readonly" value={price.trim() === '' ? '' : domTotal.toFixed(2)} readOnly placeholder="Auto-computed" />
                    </Field>
                  </>
                )}
              </div>
            </div>

            <div className="apm-mv-popup-foot">
              {!editRow && (
                <button type="button" className="apm-btn-back" onClick={() => { setChosen(origin); setStep('choose'); }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 6 9 12 15 18" /></svg>
                  Back
                </button>
              )}
              <div className="apm-mv-foot-right">
                <button type="button" className="apm-btn-ghost" onClick={close}>Cancel</button>
                <button type="button" className="apm-btn-primary" onClick={saveDraft}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" className="apm-btn-tick"><polyline points="20 6 9 17 4 12" /></svg>
                  {editRow ? 'Save Changes' : 'Save'}
                </button>
              </div>
            </div>
          </div>
        </div>
      ), document.body)}

      {addScope !== null && createPortal((
        <Suspense fallback={null}>
          <AddVendorModal
            scope={addScope}
            canMapProducts={false}
            initialSupplierType={bucket ? supplierTypeForBucket(bucket.service_type, bucket.classification) : null}
            onClose={() => { setAddScope(null); refreshVendors(); }}
            onSubmit={(payload) => {
              setAddScope(null);
              refreshVendors(String(payload.companyName ?? '').trim().toLowerCase());
            }}
          />
        </Suspense>
      ), document.body)}

      {editVendorId !== null && createPortal((
        <Suspense fallback={null}>
          <AddVendorModal
            vendorId={editVendorId}
            scope={origin}
            canMapProducts={false}
            onClose={() => { setEditVendorId(null); refreshVendors(); }}
            onSubmit={() => {
              setEditVendorId(null);
              refreshVendors();
              toast.success('Supplier updated', 'The supplier details below are refreshed.');
            }}
          />
        </Suspense>
      ), document.body)}
    </>
  );
}

/* Map Service Suppliers (Figma svmMap): the kit popup with the Mapped Service Suppliers card.
   Map / Edit / Unmap change a draft; Save Mapping sends it (the page works out what was added,
   changed or removed), Cancel drops it. */
export default function ServiceSupplierModal({
  code, serviceName, suppliers, onClose, onChange, defaultGst, loading = false, busy = false, bucket = null,
}: {
  code: string;
  serviceName: string;
  defaultGst?: number;
  loading?: boolean;
  busy?: boolean;
  suppliers: MappedSupplier[];
  onClose: () => void;
  onChange: (next: MappedSupplier[]) => Promise<void> | void;
  bucket?: SupplierBucket | null;
}) {
  const [draft, setDraft] = useState<MappedSupplier[]>(suppliers);
  useEffect(() => { setDraft(suppliers); }, [suppliers]);
  const dirty = draft !== suppliers;
  const save = async () => { await onChange(draft); onClose(); };

  return (
    <MasterPopup icon={SVC_ICONS.mapUser} title={`Map Service Suppliers · ${code}`} busy={busy}
      sub={`${serviceName} — link suppliers with price & GST.`}
      onClose={() => { if (isTopLayer(true)) onClose(); }}
      footerStart={<MasterPopupNote icon={SVC_ICONS.info}>Changes apply to <b>{code}</b></MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary disabled={!dirty || loading || busy} onClick={() => { void save(); }}>{SVC_ICONS.check}Save Mapping</MasterPopupButton>
      </>}>
      <SupplierMapPanel serviceName={serviceName} suppliers={draft} onChange={setDraft} defaultGst={defaultGst} loading={loading} bucket={bucket} />
    </MasterPopup>
  );
}
