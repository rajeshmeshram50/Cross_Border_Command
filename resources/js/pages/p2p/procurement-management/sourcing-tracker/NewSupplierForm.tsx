/**
 * Map a New Supplier: its details, address, price for this product and business card. Domestic: Indian address, ₹ with
 * GST. International: overseas address, its own currency at an exchange rate, no GST.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  MasterAutoInput, MasterDateField, MasterField, MasterFormGrid, MasterIcon, MasterInput, MasterPopup, MasterPopupButton, MasterPopupCard,
  MasterPopupNote, MasterSelectField,
} from '../../../../components/master-kit';
import type { SupplierScope } from '../../p2p-master-management/supplier-management/SupplierScopeGate';
import { COUNTRY_CURRENCY, money } from './currency';
import { todayIso, type ReportProduct } from './data';
import { RATE_DEC, RATE_INT, inr, limitNum } from './format';
import {
  DEFAULT_GST, currencyOptionsOf, defaultGst, gstRatesOf, gstTypeFor, indianStates, overseasCountries, rateOf, stateCodeOf, useFormMasters,
} from './formMasters';
import type { MapRequest } from './MapSupplierModal';
import { AttachmentCell, LoadFailed, UploadBox } from './StmBits';
import { CARD } from './upload';

type NewForm = {
  coName: string; contact: string; mobile: string; segment: string; email: string; gmaps: string;
  addr: string; country: string; state: string; stateCode: string; city: string;
  /** International only. */
  postal: string;
  price: string; gst: string; gstType: 'intra' | 'inter'; validTill: string;
  /** International only. */
  cur: string; fx: string;
};
/** A mapped New Supplier's saved values, for Edit. */
export type NewSupplierValues = Partial<NewForm>;
type Errors = Partial<Record<keyof NewForm, string>>;

const emptyForm = (intl: boolean): NewForm => ({
  coName: '', contact: '', mobile: '', segment: '', email: '', gmaps: '', addr: '', country: intl ? '' : 'India', state: '', stateCode: '', city: '', postal: '',
  price: '', gst: String(DEFAULT_GST), gstType: 'inter', validTill: '', cur: 'USD', fx: '',
});
const GST_TYPES = [{ value: 'intra', label: 'CGST + SGST (Intra-state)' }, { value: 'inter', label: 'IGST (Inter-state)' }];
/** The API's field names (422) → the form's. `email`: a duplicate email is reported under the column's name. */
const SERVER_FIELD: Record<string, keyof NewForm> = {
  'new_supplier.name': 'coName', 'new_supplier.contact': 'contact', 'new_supplier.mobile': 'mobile', 'new_supplier.segment': 'segment',
  'new_supplier.email': 'email', 'new_supplier.gmaps': 'gmaps', 'new_supplier.address': 'addr', 'new_supplier.country': 'country',
  'new_supplier.state': 'state', 'new_supplier.state_code': 'stateCode', 'new_supplier.city': 'city', 'new_supplier.postal_code': 'postal',
  price: 'price', exchange_rate: 'fx', valid_till: 'validTill', currency: 'cur', email: 'email', gst_percentage: 'gst', gst_type: 'gstType',
  origin: 'country',
};

const check = (f: NewForm, intl: boolean): Errors => {
  const e: Errors = {};
  if (!f.coName.trim()) e.coName = 'Enter the supplier company name';
  if (!f.contact.trim()) e.contact = 'Enter the contact person';
  if (intl ? !/^\+?\d[\d\s-]{6,17}$/.test(f.mobile.trim()) : !/^\d{10}$/.test(f.mobile.trim())) {
    e.mobile = intl ? 'Enter the mobile number with its country code' : 'Enter a 10-digit mobile number';
  }
  if (!f.segment) e.segment = 'Select a segment';
  if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) e.email = 'Enter a valid email ID';
  if (!f.addr.trim()) e.addr = 'Enter the street address';
  if (!f.country.trim()) e.country = 'Select a country';
  if (!intl && !f.state) e.state = 'Select a state';
  if (!f.city.trim()) e.city = 'Enter the city';
  if (!(parseFloat(f.price) > 0)) e.price = 'Enter the unit price';
  if (intl && !(parseFloat(f.fx) > 0)) e.fx = 'Enter the exchange rate';
  return e;
};
const round2 = (n: number) => Math.round(n * 100) / 100;
const rupees = (n: number) => money('INR', n).replace('₹ ', '₹');

/** The ₹ unit price against the product's target price: text, note and colour. */
const vsTarget = (value: number, target: number, ask: string): [string, string, string] => {
  if (!value || !target) return ['—', target ? ask : 'No target price set', 'is-none'];
  const pct = (value - target) / target * 100;
  if (Math.abs(pct) < 0.005) return ['At target', `Same as ${rupees(target)}`, 'is-at'];
  return pct < 0 ? [`${Math.abs(pct).toFixed(2)}% below`, `Saves ${rupees(target - value)} / unit`, 'is-below'] : [`${pct.toFixed(2)}% above`, `${rupees(value - target)} / unit over target`, 'is-above'];
};

type Props = {
  scope: SupplierScope;
  product: ReportProduct;
  saving: boolean;
  serverErrors: Record<string, string>;
  onClearServerErrors: () => void;
  onBack: () => void;
  onClose: () => void;
  onSave: (req: MapRequest) => void;
  initial?: NewSupplierValues;
  /** Edit: the stored business card's path. */
  initialCard?: string;
};

export default function NewSupplierForm({ scope, product, saving, serverErrors, onClearServerErrors, onBack, onClose, onSave, initial, initialCard }: Props) {
  const isEdit = !!initial;
  const intl = scope === 'international';
  const { masters, failed, retry } = useFormMasters();
  const loadingMasters = !masters && !failed;
  const savedGst = initial?.gst != null ? Number(initial.gst) : undefined;
  const [f, setF] = useState<NewForm>(() => ({ ...emptyForm(intl), ...initial }));
  const patch = (p: Partial<NewForm>) => setF(v => ({ ...v, ...p }));
  // The GST type follows the state until it is picked by hand; Edit keeps the saved one.
  const [gstTypePicked, setGstTypePicked] = useState(isEdit);
  const [tried, setTried] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [cardPath, setCardPath] = useState(initialCard ?? '');

  // The masters arrive after the form opens: the GST rate and the default exchange rate follow them.
  useEffect(() => {
    if (masters) setF(p => ({ ...p, gst: defaultGst(masters, p.gst, savedGst), fx: p.fx || rateOf(masters, p.cur) }));
  }, [masters, savedGst]);
  // A server message stays until the form changes.
  useEffect(() => { onClearServerErrors(); }, [f, file, cardPath, onClearServerErrors]);

  const options = useMemo(() => {
    const named = (l: { name: string }[]) => l.map(x => ({ value: x.name, label: x.name }));
    return {
      segments: named(masters?.segments ?? []), states: named(masters ? indianStates(masters) : []), countries: named(masters ? overseasCountries(masters) : []),
      currencies: currencyOptionsOf(masters), gst: gstRatesOf(masters, savedGst).map(r => ({ value: String(r), label: `${r}%${r === DEFAULT_GST ? ' (default)' : ''}` })),
    };
  }, [masters, savedGst]);

  const errs = useMemo<Errors>(() => {
    const server: Errors = {};
    for (const [k, v] of Object.entries(serverErrors)) if (SERVER_FIELD[k]) server[SERVER_FIELD[k]] = v;
    return { ...server, ...(tried ? check(f, intl) : {}) };
  }, [serverErrors, tried, f, intl]);

  const pickState = (state: string) => setF(p => ({
    ...p, state, stateCode: (masters && stateCodeOf(masters, state)) || p.stateCode, gstType: gstTypePicked ? p.gstType : gstTypeFor(masters, state),
  }));
  // The country suggests its usual currency at the master's rate; both can be changed.
  const pickCountry = (country: string) => setF(p => {
    const known = COUNTRY_CURRENCY[country];
    const cur = known && options.currencies.some(o => o.value === known) ? known : p.cur;
    return { ...p, country, cur, fx: cur === p.cur ? p.fx : rateOf(masters, cur) };
  });

  const price = round2(parseFloat(f.price) || 0);
  const fx = parseFloat(f.fx) || 0;
  const rate = Number(f.gst);
  const gstAmount = round2(price * rate / 100);
  const target = parseFloat(product.price) || 0;
  const [vs, vsNote, vsTone] = vsTarget(intl ? round2(price * fx) : price, target, intl ? 'Enter price & rate' : 'Enter the unit price');

  const save = () => {
    setTried(true);
    if (Object.keys(check(f, intl)).length) return;
    const t = (v: string) => v.trim() || undefined;
    onSave({
      supplierName: f.coName.trim(), card: file,
      body: {
        new_supplier: {
          name: f.coName.trim(), segment: t(f.segment), contact: t(f.contact), mobile: t(f.mobile), email: t(f.email), gmaps: t(f.gmaps),
          address: t(f.addr), country: intl ? f.country : 'India', state: t(f.state), state_code: intl ? undefined : t(f.stateCode), city: t(f.city),
          postal_code: intl ? t(f.postal) : undefined,
          // Edit: the stored card stays, or is cleared when removed (a new one is uploaded first).
          ...(isEdit && !file ? { card: cardPath } : {}),
        },
        origin: scope, price, ...(intl ? { currency: f.cur, exchange_rate: fx } : { gst_percentage: rate, gst_type: f.gstType }),
        ...(f.validTill ? { valid_till: f.validTill } : {}),
      },
    });
  };

  const field = (k: keyof NewForm, label: string, input: ReactNode, o: { optional?: boolean; hint?: string; className?: string } = {}) => (
    <MasterField label={label} required={!o.optional} hint={o.hint} error={errs[k]} className={o.className}>{input}</MasterField>
  );
  const text = (k: keyof NewForm, placeholder: string, maxLength = 255) => (
    <MasterInput value={f[k]} placeholder={placeholder} maxLength={maxLength} autoComplete="off" onChange={e => patch({ [k]: e.target.value })} />
  );
  const amount = (k: 'price' | 'fx', placeholder: string) => (
    <MasterInput inputMode="decimal" autoComplete="off" value={f[k]} placeholder={placeholder}
      onChange={e => patch({ [k]: k === 'fx' ? limitNum(e.target.value, RATE_INT, RATE_DEC) : limitNum(e.target.value) })} />
  );
  const validTill = field('validTill', 'Price Valid Till',
    <span className="mk-stm-ctl is-tile">{MasterIcon.calendar(14)}<MasterDateField value={f.validTill} minDate={todayIso()} invalid={!!errs.validTill} placeholder="dd-mm-yyyy" onChange={v => patch({ validTill: v })} /></span>,
    { optional: true, hint: f.validTill && f.validTill < todayIso() ? '(expired)' : undefined });
  const card = file ? { type: 'pdf' as const, value: '', file } : cardPath ? { type: 'pdf' as const, value: cardPath } : undefined;
  const tiles: [label: string, value: string, note: string, total?: boolean][] = intl ? [
    ['Total Amount', money(f.cur, price), `per unit · ${f.cur}`], ['GST', 'No GST', 'Overseas supplier'], ['INR Equivalent', rupees(round2(price * fx)), `@ ₹${fx} / ${f.cur}`, true],
  ] : [
    ['Taxable Value', rupees(price), 'per unit'],
    ['GST Amount', rupees(gstAmount), f.gstType === 'intra' ? `CGST ${rate / 2}% + SGST ${rate / 2}%` : `IGST ${rate}% ${rupees(gstAmount)}`],
    ['Price incl. GST', rupees(round2(price + gstAmount)), 'per unit', true],
  ];

  return (
    <MasterPopup formHeader width={1120} className="mk-mt-pop mk-stm" icon={MasterIcon.userPlus(null)} busy={saving} onClose={onClose}
      title={`${isEdit ? 'Edit Supplier' : 'New Supplier'} · ${intl ? 'International' : 'Domestic'}`}
      sub={`${isEdit ? 'Update the supplier and its price' : intl ? 'Register and map a new overseas supplier with price & currency' : 'Register and map a new Indian supplier with price & GST'} for ${product.name}`}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Fields marked * are required</MasterPopupNote>}
      footer={<>
        {!isEdit && <MasterPopupButton onClick={onBack}>{MasterIcon.chevronLeft(14, 2.4)}Back</MasterPopupButton>}
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={saving} onClick={save}>{!saving && MasterIcon.check(14, 2.6)}{saving ? 'Saving…' : isEdit ? 'Update Supplier' : 'Save Supplier'}</MasterPopupButton>
      </>}>
      <div className="mk-mt-form">
        {failed && <LoadFailed what={`The segments, ${intl ? 'countries and currencies' : 'states and GST rates'}`} onRetry={retry} />}
        <MasterPopupCard icon={MasterIcon.userPlus(null)} title="Supplier Information" sub="Company, contact & segment details of the new supplier">
          <MasterFormGrid cols={3}>
            {field('coName', 'Supplier Company Name', text('coName', 'e.g. TechParts India Pvt Ltd'), { className: 'mk-span-2' })}
            {field('segment', 'Segment', <MasterSelectField value={f.segment} options={options.segments} searchable loading={loadingMasters} invalid={!!errs.segment} placeholder="Select segment..." onChange={v => patch({ segment: v })} />)}
            {field('contact', 'Contact Person', text('contact', 'Full name'))}
            {field('mobile', 'Mobile Number', <MasterInput inputMode="tel" autoComplete="off" maxLength={intl ? 20 : 10} value={f.mobile} placeholder={intl ? 'With country code, e.g. +971 50…' : '10-digit mobile'}
              onChange={e => patch({ mobile: e.target.value.replace(intl ? /[^\d+\s-]/g : /\D/g, '') })} />)}
            {field('email', 'Email ID', text('email', 'supplier@company.com'))}
            {field('gmaps', 'Google Location Link', text('gmaps', 'https://maps.google.com/…', 512), { optional: true, className: 'mk-span-full' })}
          </MasterFormGrid>
        </MasterPopupCard>

        <MasterPopupCard icon={MasterIcon.mapPin(null)} title="Address" sub="Registered address of the supplier">
          <MasterFormGrid cols={4}>
            {field('addr', 'Street Address', text('addr', 'e.g. 101, Business Park, MG Road'), { className: 'mk-span-full' })}
            {intl ? <>
              {field('country', 'Country', <MasterSelectField value={f.country} options={options.countries} searchable loading={loadingMasters} invalid={!!errs.country} placeholder="Select country" onChange={pickCountry} />)}
              {field('state', 'State / Province', text('state', 'e.g. Dubai, Bavaria', 128), { optional: true })}
            </> : <>
              <MasterField label="Country" error={errs.country}><MasterAutoInput value="India" label="Country" /></MasterField>
              {field('state', 'State', <MasterSelectField value={f.state} options={options.states} searchable loading={loadingMasters} invalid={!!errs.state} placeholder="Select state..." onChange={pickState} />)}
              {field('stateCode', 'State Code', <MasterInput maxLength={3} value={f.stateCode} placeholder="e.g. 27" onChange={e => patch({ stateCode: e.target.value.toUpperCase() })} />, { optional: true })}
            </>}
            {field('city', 'City', text('city', 'City name', 128))}
            {intl && field('postal', 'Postal Code', text('postal', 'Postal / ZIP code', 20), { optional: true })}
          </MasterFormGrid>
        </MasterPopupCard>

        <MasterPopupCard icon={intl ? MasterIcon.globe(null) : MasterIcon.rupee(null)} title={intl ? 'Price & Currency' : 'Pricing & GST'}
          sub={intl ? 'Enter the price in the supplier currency — INR equivalent is calculated' : 'Enter the unit price — GST amount and total are calculated'}
          actions={<>
            {intl ? <span className="mk-stm-chip">No GST — overseas supplier</span> : product.hsn && <span className="mk-stm-chip">HSN {product.hsn}</span>}
            {target > 0 && <span className="mk-stm-chip is-target">Target Price <b>{inr(product.price)}</b></span>}
          </>}>
          <MasterFormGrid cols={4}>
            {intl ? <>
              {field('cur', 'Currency', <MasterSelectField value={f.cur} options={options.currencies} searchable loading={loadingMasters} placeholder="Select currency" onChange={cur => patch({ cur, fx: rateOf(masters, cur) })} />)}
              {field('price', `Unit Price (${f.cur})`, amount('price', 'Price in supplier currency'))}
              {field('fx', `Exchange Rate (₹ per ${f.cur})`, amount('fx', '0.00'))}
            </> : <>
              {field('price', 'Unit Price (₹, excl. GST)', amount('price', target ? target.toFixed(2) : '0.00'))}
              {field('gst', 'GST Rate', <MasterSelectField value={f.gst} options={options.gst} onChange={gst => patch({ gst })} />)}
              {field('gstType', 'GST Type', <MasterSelectField value={f.gstType} options={GST_TYPES}
                onChange={v => { setGstTypePicked(true); patch({ gstType: v as NewForm['gstType'] }); }} />)}
            </>}
            {validTill}
          </MasterFormGrid>
          <div className="mk-stm-calc">
            {tiles.map(([label, value, note, total]) => <div key={label} className={total ? 'is-total' : undefined}><span>{label}</span><b title={value}>{value}</b><small>{note}</small></div>)}
            <div><span>vs Target Price</span><b className={vsTone}>{vs}</b><small>{vsNote}</small></div>
          </div>
        </MasterPopupCard>

        <MasterPopupCard icon={MasterIcon.file(null)} title="Documents" sub="Business card or company profile of the supplier">
          {card
            ? <div className="mk-stm-up is-card"><AttachmentCell c={card} name="Business Card" note="Uploaded" onRemove={() => { setFile(null); setCardPath(''); }}
                replace={{ types: CARD.types, maxMb: CARD.maxMb, subject: 'Business Card', onPick: setFile }} /></div>
            : <UploadBox look="card" subject="Business Card" title="Click to upload Business Card" sub={`PDF, JPG, PNG or WEBP · up to ${CARD.maxMb} MB`} types={CARD.types} maxMb={CARD.maxMb} onPick={setFile} />}
        </MasterPopupCard>
      </div>
    </MasterPopup>
  );
}
