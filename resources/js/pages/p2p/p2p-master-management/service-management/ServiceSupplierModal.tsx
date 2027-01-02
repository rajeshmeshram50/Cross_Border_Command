import { Suspense, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useToast } from '../../../../contexts/ToastContext';
import { useConfirm } from '../../../../contexts/ConfirmContext';
import {
  MasterPopup, MasterPopupButton, MasterPopupAction, MasterPopupCard, MasterMapCard, MasterMapFrame, MasterPopupNote, MasterChoices, MasterChoice, MasterPicker,
  MkSr, MkLine, MkClip, MkTwoLine, MkPill, MkId, MkDash, MkActions, MkAction,
  MasterFormGrid, MasterField, MasterInput, MasterAutoInput, MasterSelectField, type MasterColumn,
  MasterFormWait, MasterIcon, MasterPopupTableBox, MasterTable,
} from '../../../../components/master-kit';
import { lazyPage } from '../../../../utils/lazyPage';
import type { SupplierScope } from '../supplier-management/SupplierScopeGate';
import {
  GST_RATES, fmtCurrency, isIntl, makeIntlSupplier, makeSupplier,
  type MappedSupplier, type SupplierOrigin,
} from './serviceData';
import { loadServiceBundle, loadSupplierPool, type BundleVendor, type ServiceBundle, type SupplierBucket } from './serviceApi';
import Tooltip from '../../../../components/ui/Tooltip';
import { SVC_ICONS } from './serviceIcons';
import { supplierTypeForBucket } from '../supplier-management/serviceMapping';

const AddVendorModal = lazyPage(() => import('../supplier-management/AddVendorModal'));

const matchSupplierRow = ({ s }: { s: MappedSupplier }, q: string) =>
  [s.name, s.code, formatSupplierCode(s.code), isIntl(s) ? 'international' : 'domestic', s.state, s.country, s.contact, s.currency]
    .some(v => String(v ?? '').toLowerCase().includes(q));

const isTopLayer = (nested: boolean) =>
  !document.querySelector('.avm-backdrop') && (!nested || document.querySelectorAll('.mk-pop-ov').length <= 1);

type VendorOpt = {
  id: string; code: string; name: string; type: string; state: string; stateCode: string; contact: string;
  origin: SupplierOrigin; country: string; city: string; currency: string;
};

type CurrencyOpt = { code: string; rate: number };

const toVendors = (list: BundleVendor[]): VendorOpt[] => list.map(v => ({
  id: String(v.id),
  code: String(v.vendor_code ?? ''),
  name: String(v.company_name ?? ''),
  type: String(v.supplier_type ?? ''),
  state: String(v.state ?? ''),
  stateCode: String(v.gst_state_code ?? ''),
  contact: String(v.contact_person ?? ''),
  origin: v.origin === 'international' ? 'international' : 'domestic',
  country: String(v.country ?? ''),
  city: String(v.city ?? ''),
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
const bucketKey = (b?: SupplierBucket | null) => (b ? `${b.service_type}:${b.classification ?? ''}:${b.segment_id ?? ''}` : '');

async function loadVendors(bucket?: SupplierBucket | null, force = false): Promise<VendorOpt[]> {
  const key = bucketKey(bucket);
  const [b, pool] = await Promise.all([loadServiceBundle(force), loadSupplierPool(bucket)]);
  const list = toVendors(pool);
  vendorCaches.set(key, list);
  currencyCache = toCurrencies(b);
  return list;
}

const FLAG = SVC_ICONS.flagSm;
const GLOBE = MasterIcon.globe();
const ORIGIN_CHOICES = [
  { origin: 'domestic' as const, icon: SVC_ICONS.flag, title: 'Domestic Supplier',
    desc: 'Supplier based in India — price in ₹ with GST applied.',
    points: ['Price in INR (₹)', 'GST % on the service price', 'State of the supplier'] },
  { origin: 'international' as const, icon: MasterIcon.globe(null), title: 'International Supplier',
    desc: 'Overseas supplier — price in its own currency, no GST charged.',
    points: ['Price in supplier currency', 'Exchange rate to INR', 'No GST — overseas supplier'] },
];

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

function AutoField({ label, value, placeholder = '—' }: { label: string; value?: string; placeholder?: string }) {
  return <MasterField label={label}><MasterAutoInput value={value ?? ''} placeholder={placeholder} label={label} /></MasterField>;
}

export function SupplierMapPanel({
  serviceName, suppliers, onChange, onUnmap, defaultGst, loading = false, bucket = null, searchable = true,
}: {
  serviceName: string;
  suppliers: MappedSupplier[];
  onChange: (next: MappedSupplier[]) => void;
  onUnmap?: (s: MappedSupplier) => Promise<void>;
  loading?: boolean;
  defaultGst?: number;
  bucket?: SupplierBucket | null;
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
    setVendors(vendorCaches.get(bKey) ?? []);
    setVendorsLoading(!vendorCaches.has(bKey));
    loadVendors(bucket)
      .then(v => { if (live) { setVendors(v); setCurrencies(currencyCache); } })
      .catch(() => { if (live) toast.error('Could not load suppliers', 'Please refresh and try again.'); })
      .finally(() => { if (live) setVendorsLoading(false); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast, bKey]);

  const rows = useMemo(() => suppliers.map((s, i) => ({ s, i })), [suppliers]);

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
    state: intl ? '' : editRow.state, stateCode: editRow.stateCode ?? '', contact: editRow.contact, origin,
    country: editRow.country ?? (intl ? '' : 'India'), city: intl ? editRow.state : '',
    currency: editRow.currency ?? 'INR',
  } : null;
  const domSel = !intl ? domPool.find(v => v.code === selCode) ?? (editRow ? fromRow : null) : null;
  const intlSel = intl ? intlPool.find(v => v.code === selCode) ?? (editRow ? fromRow : null) : null;
  const selVendor = domSel ?? intlSel;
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
          else toast.info('Supplier not in this list', 'Only suppliers of this service type and segment can be mapped here.');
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
          state: domSel.state || '—', stateCode: domSel.stateCode, contact: domSel.contact || '—',
        }, priceNum, gstNum),
        origin: 'domestic', country: 'India',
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
    const direct = onUnmap && s.mapId != null;
    const ok = await confirm({
      title: 'Unmap supplier?',
      message: <>“<strong>{s.name}</strong>” will be removed from this service.</>,
      icon: SVC_ICONS.binLg,
      confirmLabel: <>{SVC_ICONS.bin} Unmap</>,
      ...(direct ? { onConfirm: () => onUnmap(s), busyLabel: 'Unmapping…' } : {}),
    });
    if (!ok || direct) return;
    onChange(suppliers.filter((_, k) => k !== i));
  };

  const svc = serviceName || 'this service';

  const cols: MasterColumn<{ s: MappedSupplier; i: number }>[] = [
    { key: 'sr', label: 'Sr. No', width: 62, render: ({ i }) => <MkSr n={i + 1} /> },
    {
      key: 'sup', label: 'Supplier', width: 170, align: 'left',
      render: ({ s }) => <MkTwoLine title={s.name ? <MkClip text={s.name} max={15} /> : '—'}><MkLine teal>{formatSupplierCode(s.code)}</MkLine></MkTwoLine>,
    },
    {
      key: 'org', label: 'Supplier Origin', width: 112,
      render: ({ s }) => (isIntl(s)
        ? <MkPill tone="aqua" icon={GLOBE}>International</MkPill>
        : <MkPill tone="green" icon={FLAG}>Domestic</MkPill>),
    },
    {
      key: 'loc', label: 'State / Country', width: 124, align: 'left',
      render: ({ s }) => (isIntl(s)
        ? <MkTwoLine title={s.country ? <MkClip text={s.country} max={12} /> : '—'} sub={s.state ? <MkClip text={s.state} max={12} /> : undefined} />
        : <MkTwoLine title={s.state && s.state !== '—' ? <MkClip text={s.state} max={12} /> : '—'} />),
    },
    { key: 'ct', label: 'Contact Person', width: 120, align: 'left', render: ({ s }) => <MkTwoLine title={s.contact ? <MkClip text={s.contact} max={12} /> : '—'} /> },
    {
      key: 'price', label: 'Price', width: 100, align: 'left',
      render: ({ s }) => (isIntl(s)
        ? <MkTwoLine title={<Amount text={fmtCurrency(s.currency ?? 'USD', s.price)} />} sub={`@ ₹${(s.fx ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 4 })} / ${s.currency}`} />
        : <MkTwoLine title={<Amount text={money(s.price)} />} />),
    },
    {
      key: 'gst', label: 'GST (%)', width: 70, align: 'left',
      render: ({ s }) => (isIntl(s) ? <MkPill tone="grey">No GST</MkPill> : <MkPill tone="amber">{String(Number(s.gst.toFixed(2)))}%</MkPill>),
    },
    { key: 'gv', label: 'GST Value', width: 88, align: 'left', render: ({ s }) => (isIntl(s) ? <MkDash /> : <MkTwoLine title={<MkClip text={money(s.gstAmt)} max={12} />} />) },
    {
      key: 'tot', label: 'Total Cost', width: 104, align: 'left',
      render: ({ s }) => (isIntl(s)
        ? <MkTwoLine title={<MkId><Amount text={fmtCurrency(s.currency ?? 'USD', s.total)} /></MkId>} sub={`≈ ${money(s.inr ?? 0)}`} />
        : <MkTwoLine title={<MkId><Amount text={money(s.total)} /></MkId>} />),
    },
    {
      key: 'act', label: 'Action', width: 100,
      render: ({ s, i }) => (
        <MkActions>
          <MkAction icon={MasterIcon.edit()} label={`Edit price · ${s.name}`} onClick={() => openEdit(i)} />
          <MkAction soft icon={SVC_ICONS.bin} label={`Unmap ${s.name}`} onClick={() => { void remove(i); }} />
        </MkActions>
      ),
    },
  ];

  return (
    <>
      <MasterMapCard icon={MasterIcon.userPlus()} cardTitle="Mapped Service Suppliers"
        cardSub="Suppliers who can deliver this service, with price & GST"
        action={<MasterPopupAction onClick={openChooser} disabled={loading}>{MasterIcon.plus(13, 2.6)}Map Supplier</MasterPopupAction>}
        rows={rows} rowKey={({ s, i }) => `${s.code}-${i}`} columns={cols}
        searchable={searchable} searchPlaceholder="Search supplier, code, state or contact..." match={matchSupplierRow}
        unit="suppliers" loading={loading}
        emptyTitle="No suppliers mapped yet"
        emptyText={<>Use <em>Map Supplier</em> to link a Domestic supplier (price with GST) or an International supplier (price in its currency) to this service.</>} />

      {step === 'choose' && (
        <MasterPopup formHeader width={940} className="mk-mt-pop mk-stm mk-std mk-tight" icon={MasterIcon.userPlus(null)} title="Map Supplier"
          sub={<>Choose the supplier type for <b><MkClip text={svc} max={40} /></b></>} onClose={() => { if (isTopLayer(false)) close(); }}
          footerStart={<MasterPopupNote icon={MasterIcon.info()}>Pick the supplier type to map from the Supplier Master</MasterPopupNote>}
          footer={<MasterPopupButton onClick={close}>Cancel</MasterPopupButton>}>
          <MasterPopupCard icon={MasterIcon.userPlus(null)} title="Choose Supplier Type" sub="Is the supplier based in India or overseas? Pick one to continue">
            <MasterChoices>
              {ORIGIN_CHOICES.map(({ origin: o, ...choice }) => (
                <MasterChoice key={o} {...choice} selected={false} onSelect={() => pickOrigin(o)}
                  tag={vendorsLoading ? 'Loading…' : <><b>{(o === 'domestic' ? domPool : intlPool).length}</b>available</>} />
              ))}
            </MasterChoices>
          </MasterPopupCard>
        </MasterPopup>
      )}

      {step === 'form' && (
        <MasterPopup formHeader width={1120} className="mk-mt-pop mk-stm mk-tight" icon={MasterIcon.userPlus(null)}
          title={`${editRow ? 'Edit Mapped Supplier' : 'Map Supplier'} · ${intl ? 'International' : 'Domestic'}`}
          sub={<>{intl ? 'Link an overseas supplier with its price in foreign currency for ' : 'Link an Indian supplier with price & GST for '}<b><MkClip text={svc} max={40} /></b></>}
          onClose={() => { if (isTopLayer(false)) close(); }}
          footerStart={<MasterPopupNote icon={MasterIcon.info()}>Fields marked AUTO are fetched and locked</MasterPopupNote>}
          footer={<>
            {!editRow && <MasterPopupButton onClick={() => setStep('choose')}>{MasterIcon.chevronLeft(14, 2.4)}Back</MasterPopupButton>}
            <MasterPopupButton onClick={close}>Cancel</MasterPopupButton>
            <MasterPopupButton primary onClick={saveDraft}>{MasterIcon.check(14, 2.6)}{editRow ? 'Save Changes' : 'Save'}</MasterPopupButton>
          </>}>
          <div className="mk-mt-form">
            <MasterPopupCard icon={intl ? MasterIcon.globe(null) : SVC_ICONS.flag} title="Supplier Details"
              sub="Pick a supplier — code, type, location and contact fill in automatically"
              actions={selCode ? (
                <MasterPopupAction soft disabled={editableId == null} title="Edit the selected supplier" onClick={() => { if (editableId != null) setEditVendorId(editableId); }}>{MasterIcon.edit()}Edit Supplier</MasterPopupAction>
              ) : undefined}>
              <MasterFormGrid cols={3}>
                <MasterField label="Supplier Name" className="mk-stm-sup" required error={errors.supplier}
                  onAdd={editRow ? undefined : () => setAddScope(origin)} addTitle={`Add a new ${intl ? 'international' : 'domestic'} supplier`}>
                  <MasterPicker single keys flat softCode showEnd rowIcon={false} disabled={!!editRow}
                    options={pickVendors.map(v => ({
                      value: v.code,
                      title: [v.name || '—', intl && v.country].filter(Boolean).join(' · '),
                      code: formatSupplierCode(v.code),
                      end: v.type ? <MkPill tone="teal">{v.type}</MkPill> : undefined,
                      keywords: [v.type, v.city, v.state, v.country].filter(Boolean).join(' '),
                    }))}
                    selected={selCode ? [selCode] : []}
                    onChange={v => { setSelCode(v[0] ?? ''); setErrors(e => ({ ...e, supplier: undefined })); }}
                    loading={vendorsLoading} noun="supplier" rows={5.2} menuMinWidth={460} menuStart menuClassName="mk-stm-sups"
                    placeholder={bucket && !vendorsLoading && !pickVendors.length ? 'No suppliers in this segment — add one' : 'Select Supplier Name'} groupTitle={`${intl ? 'International' : 'Domestic'} Suppliers`}
                    searchPlaceholder={`Search supplier code, name${intl ? ' or country' : ''}`} />
                </MasterField>
                <AutoField label="Supplier Code" value={selCode ? formatSupplierCode(selCode) : ''} placeholder="Auto-fills from supplier" />
                <AutoField label="Supplier Type" value={selVendor?.type} />
                {intl ? (
                  <>
                    <AutoField label="Country" value={intlSel?.country} />
                    <AutoField label="City / Region" value={intlSel?.city} />
                  </>
                ) : (
                  <>
                    <AutoField label="State" value={domSel?.state} />
                    <AutoField label="GST State Code" value={domSel?.stateCode} />
                  </>
                )}
                <AutoField label="Contact Person" value={selVendor?.contact} />
              </MasterFormGrid>
            </MasterPopupCard>

            <MasterPopupCard icon={intl ? MasterIcon.globe(null) : MasterIcon.rupee(null)} title={intl ? 'Price & Currency' : 'Price & GST'}
              sub={intl ? 'Enter the price in the supplier currency — INR equivalent is calculated' : 'Enter the unit price — GST amount and total are calculated'}
              actions={intl && <span className="mk-stm-chip">No GST — overseas supplier</span>}>
              <MasterFormGrid cols={4}>
                {intl ? (
                  <>
                    <MasterField label="Currency" required>
                      <MasterSelectField value={currency} onChange={changeCurrency} placeholder="Select currency" fitWidth
                        options={currencies.map(c => ({ value: c.code, label: c.code }))} />
                    </MasterField>
                    <MasterField label={`Price (${currency})`} required error={errors.price}>
                      <MasterInput type="number" min={0} step={0.01} placeholder="Price in supplier currency" tone={errors.price ? 'error' : undefined}
                        value={price} onChange={e => { setPrice(e.target.value); setErrors(er => ({ ...er, price: undefined })); }} />
                    </MasterField>
                    <MasterField label={`Exchange Rate (₹ per ${currency})`} required error={errors.fx}>
                      <MasterInput type="number" min={0} step={0.0001} placeholder="e.g. 83.50" tone={errors.fx ? 'error' : undefined}
                        value={fx} onChange={e => { setFx(e.target.value); setErrors(er => ({ ...er, fx: undefined })); }} />
                    </MasterField>
                    <AutoField label="INR Equivalent (₹)" placeholder="Auto-computed"
                      value={price.trim() === '' || !(fxNum > 0) ? '' : (priceNum * fxNum).toFixed(2)} />
                  </>
                ) : (
                  <>
                    <MasterField label="Price (₹)" required error={errors.price}>
                      <MasterInput type="number" min={0} step={0.01} placeholder="Enter service price" tone={errors.price ? 'error' : undefined}
                        value={price} onChange={e => { setPrice(e.target.value); setErrors(er => ({ ...er, price: undefined })); }} />
                    </MasterField>
                    {defaultGst != null ? (
                      <AutoField label="GST %" value={String(defaultGst)} />
                    ) : (
                      <MasterField label="GST %" required>
                        <MasterSelectField value={gst} onChange={setGst} placeholder="Select GST %" options={gstOpts} fitWidth />
                      </MasterField>
                    )}
                    <AutoField label="GST Amount (₹)" placeholder="Auto-computed" value={price.trim() === '' ? '' : gstAmt.toFixed(2)} />
                    <AutoField label="Total Amount (₹)" placeholder="Auto-computed" value={price.trim() === '' ? '' : domTotal.toFixed(2)} />
                  </>
                )}
              </MasterFormGrid>
            </MasterPopupCard>
          </div>
        </MasterPopup>
      )}

      {addScope !== null && createPortal((
        <Suspense fallback={<MasterFormWait />}>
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
        <Suspense fallback={<MasterFormWait />}>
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

export function SegmentChangeGate({ from, to, suppliers, onUnmap, onClose }: {
  from: string;
  to: string;
  suppliers: MappedSupplier[];
  onUnmap: (s: MappedSupplier) => Promise<void>;
  onClose: () => void;
}) {
  const confirm = useConfirm();
  const many = suppliers.length !== 1;
  const unmap = (s: MappedSupplier) => confirm({
    title: 'Unmap supplier to change segment?',
    message: <>“<strong>{s.name}</strong>” will be unmapped from this service now. The segment change still needs Save &amp; Next.</>,
    icon: SVC_ICONS.binLg,
    confirmLabel: <>{SVC_ICONS.bin} Unmap</>,
    onConfirm: () => onUnmap(s),
    busyLabel: 'Unmapping…',
  });
  const cols: MasterColumn<MappedSupplier>[] = [
    { key: 'sr', label: 'Sr. No', width: 62, render: s => <MkSr n={suppliers.indexOf(s) + 1} /> },
    { key: 'sup', label: 'Supplier', width: 190, align: 'left', render: s => <MkTwoLine title={s.name ? <MkClip text={s.name} max={22} /> : '—'}><MkLine teal>{formatSupplierCode(s.code)}</MkLine></MkTwoLine> },
    { key: 'org', label: 'Supplier Origin', width: 120, render: s => (isIntl(s) ? <MkPill tone="aqua" icon={GLOBE}>International</MkPill> : <MkPill tone="green" icon={FLAG}>Domestic</MkPill>) },
    { key: 'price', label: 'Price', width: 110, align: 'left', render: s => <MkTwoLine title={<Amount text={isIntl(s) ? fmtCurrency(s.currency ?? 'USD', s.price) : money(s.price)} />} /> },
    { key: 'act', label: 'Action', width: 80, render: s => <MkActions><MkAction soft icon={SVC_ICONS.bin} label={`Unmap ${s.name}`} onClick={() => { void unmap(s); }} /></MkActions> },
  ];
  return (
    <MasterPopup width={720} className="mk-std mk-tight" icon={MasterIcon.warning(null, 2.2)} title="Suppliers are mapped to this segment"
      sub="Unmap them first, then the segment can be changed" onClose={onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>The segment changes after the last supplier is unmapped</MasterPopupNote>}
      footer={<MasterPopupButton onClick={onClose}><span>Keep “<MkClip text={from} max={20} />”</span></MasterPopupButton>}>
      <MasterPopupCard icon={MasterIcon.userPlus(null)} title={`${suppliers.length} supplier${many ? 's' : ''} mapped`}
        sub={<>Mapped under <b><MkClip text={from} max={24} /></b>. Unmap {many ? 'them' : 'it'} to move this service to <b><MkClip text={to} max={24} /></b></>}>
        <MasterPopupTableBox dense>
          <MasterTable columns={cols} rows={suppliers} rowKey={s => String(s.mapId ?? s.code)} empty="" />
        </MasterPopupTableBox>
      </MasterPopupCard>
    </MasterPopup>
  );
}

export default function ServiceSupplierModal({
  code, serviceName, suppliers, onClose, onChange, onUnmap, defaultGst, loading = false, busy = false, bucket = null,
}: {
  code: string;
  serviceName: string;
  defaultGst?: number;
  loading?: boolean;
  busy?: boolean;
  suppliers: MappedSupplier[];
  onClose: () => void;
  onChange: (next: MappedSupplier[]) => Promise<void> | void;
  onUnmap: (s: MappedSupplier) => Promise<boolean>;
  bucket?: SupplierBucket | null;
}) {
  const [draft, setDraft] = useState<MappedSupplier[] | null>(null);
  const shown = draft ?? suppliers;
  const save = async () => { await onChange(shown); onClose(); };
  const unmap = async (s: MappedSupplier) => {
    if (await onUnmap(s)) setDraft(d => d && d.filter(x => x.mapId !== s.mapId));
  };

  return (
    <MasterMapFrame className="mk-std" icon={MasterIcon.userPlus()} title={`Map Service Suppliers · ${code}`} busy={busy}
      sub={`${serviceName} — link suppliers with price & GST.`}
      onClose={() => { if (isTopLayer(true)) onClose(); }}
      noteIcon={MasterIcon.info()} note={<>Changes apply to <b>{code}</b></>}
      onSave={() => { void save(); }} saveDisabled={!draft} loading={loading}>
      <SupplierMapPanel serviceName={serviceName} suppliers={shown} onChange={setDraft} onUnmap={unmap} defaultGst={defaultGst} loading={loading} bucket={bucket} />
    </MasterMapFrame>
  );
}
