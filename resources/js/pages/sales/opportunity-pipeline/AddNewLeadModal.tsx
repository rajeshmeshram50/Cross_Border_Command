import { useEffect, useMemo, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import api from '../../../api';
import { fetchCustomerMasterBundle } from '../core-masters/customer/customerBundleCache';
import { useToast } from '../../../contexts/ToastContext';
import {
  MasterField, MasterFormGrid, MasterIcon, MasterInput, MasterPicker, MasterPopup, MasterPopupButton, MasterPopupCard,
  MasterPopupAction, MasterPopupNote, MasterRequiredMark, type MasterPickOption,
} from '../../../components/master-kit';
import { LINE } from './leadMeta';
import './salesOpportunities.css';

export type LeadFormValues = {
  customerName: string;
  mobileNumber: string;
  customerEmail: string;
  companyName: string;
  customerAddress: string;
  customerCity: string;
  pincode: string;
  country: string;
  state: string;
};
type Key = keyof LeadFormValues;
type Errors = Partial<Record<Key, string>>;

const EMPTY_LEAD: LeadFormValues = {
  customerName: '', mobileNumber: '', customerEmail: '', companyName: '', customerAddress: '',
  customerCity: '', pincode: '', country: '', state: '',
};

type CustomerOption = { id: string; dbId: number; company: string; legalName: string; category: string; state: string; country: string; contact: string; usedFor: number };
type Raw = Record<string, any>;
type UsedFor = { code: string; name: string };

const icon = (shape: ReactNode, size = 14) => <svg {...LINE} width={size} height={size}>{shape}</svg>;
const ICON = {
  existing: icon(<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><polyline points="16 11 18 13 22 9" /></>, 14),
  user: MasterIcon.user(14),
  bag: icon(<><rect x="2" y="7" width="20" height="14" rx="2" /><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" /></>),
  phone: icon(<><rect x="5" y="2" width="14" height="20" rx="2" /><line x1="12" y1="18" x2="12.01" y2="18" /></>),
  mail: icon(<><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m22 7-10 6L2 7" /></>),
  pin: MasterIcon.mapPin(14),
  globe: MasterIcon.globe(14),
  map: icon(<><polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6" /><line x1="8" y1="2" x2="8" y2="18" /><line x1="16" y1="6" x2="16" y2="22" /></>),
  city: icon(<><path d="M3 21h18" /><path d="M5 21V7l7-4v18" /><path d="M19 21V11l-7-4" /><path d="M9 9v.01M9 12v.01M9 15v.01M9 18v.01" /></>),
  hash: icon(<><line x1="4" y1="9" x2="20" y2="9" /><line x1="4" y1="15" x2="20" y2="15" /><line x1="10" y1="3" x2="8" y2="21" /><line x1="16" y1="3" x2="14" y2="21" /></>),
  category: icon(<><rect x="3" y="4" width="18" height="16" rx="2" /><line x1="3" y1="9" x2="21" y2="9" /></>, 11),
  copy: <svg {...LINE} width={10} height={10} strokeWidth={2.4}><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>,
};

const usedTag = (sources: UsedFor[] = []): MasterPickOption['tag'] => ({
  tone: 'amber',
  className: 'mk-pick__used',
  icon: ICON.copy,
  label: sources.length ? `Used for Consignee – ${sources[0].code}${sources.length > 1 ? ` +${sources.length - 1}` : ''}` : 'Used for Consignee',
  title: sources.length ? `Used as the source profile for: ${sources.map(s => `${s.code} ${s.name}`.trim()).join(', ')}` : 'Used as the source profile for a consignee',
});

const ISO_BY_NAME = new Map<string, string>();
const regionNames = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
LETTERS.forEach(a => LETTERS.forEach(b => {
  const name = regionNames.of(a + b);
  if (name && new Intl.Locale(`und-${a}${b}`).region === a + b) ISO_BY_NAME.set(name.toLowerCase(), a + b);
}));
const MASTER_NAMES: Record<string, string> = {
  AX: 'Aland Islands', AG: 'Antigua and Barbuda', BQ: 'Bonaire, Sint Eustatius and Saba', BA: 'Bosnia and Herzegovina',
  BN: 'Brunei Darussalam', CV: 'Cabo Verde', CG: 'Congo', CD: 'Congo, Democratic Republic of the',
  CI: "Cote d'Ivoire", CW: 'Curacao', HM: 'Heard Island and McDonald Islands', VA: 'Holy See',
  HK: 'Hong Kong', KP: 'Korea, North', KR: 'Korea, South', MO: 'Macao',
  MM: 'Myanmar', PS: 'Palestine, State of', PN: 'Pitcairn', RE: 'Reunion',
  RU: 'Russian Federation', BL: 'Saint Barthelemy', SH: 'Saint Helena', KN: 'Saint Kitts and Nevis',
  LC: 'Saint Lucia', MF: 'Saint Martin (French part)', PM: 'Saint Pierre and Miquelon', VC: 'Saint Vincent and the Grenadines',
  ST: 'Sao Tome and Principe', SX: 'Sint Maarten (Dutch part)', GS: 'South Georgia and the South Sandwich Islands', SJ: 'Svalbard and Jan Mayen',
  SY: 'Syrian Arab Republic', TT: 'Trinidad and Tobago', TR: 'Turkey', TC: 'Turks and Caicos Islands',
  UM: 'United States Minor Outlying Islands', VN: 'Viet Nam', VG: 'Virgin Islands (British)', VI: 'Virgin Islands (U.S.)',
  WF: 'Wallis and Futuna',
};
Object.entries(MASTER_NAMES).forEach(([code, name]) => ISO_BY_NAME.set(name.toLowerCase(), code));

const isIndia = (country: string) => ['india', 'in'].includes(country.trim().toLowerCase());
const pinIsIndian = (country: string) => !country.trim() || isIndia(country);
const digitsOnly = (raw: string) => raw.replace(/\D/g, '').slice(0, 15);
const savedMobile = (raw: string, country: string) => {
  const d = digitsOnly(raw);
  return isIndia(country) && d.length > 10 ? d.replace(/^(0091|91|0)(?=\d{10}$)/, '') : d;
};
const cleanPin = (v: string, country: string) =>
  pinIsIndian(country) ? v.replace(/\D/g, '').slice(0, 6) : v.toUpperCase().replace(/[^A-Z0-9 -]/g, '').slice(0, 10);

const pinError = (pin: string, country: string) => {
  if (pinIsIndian(country)) return /^[1-9]\d{5}$/.test(pin.trim()) ? undefined : 'Enter a valid 6-digit PIN code';
  return /^[A-Za-z0-9 -]{3,10}$/.test(pin.trim()) ? undefined : 'Enter a valid ZIP code';
};

const LIMITS: Partial<Record<Key, [string, number]>> = {
  customerName: ['Customer name', 255], companyName: ['Company name', 255], customerEmail: ['Customer email', 255],
  customerAddress: ['Customer address', 1000], customerCity: ['City', 128], state: ['State', 128],
};
const tooLong = (v: Partial<LeadFormValues>): Errors => Object.fromEntries((Object.keys(v) as Key[]).flatMap(k => {
  const limit = LIMITS[k];
  return limit && [...(v[k] ?? '').trim()].length > limit[1] ? [[k, `${limit[0]} must not be more than ${limit[1]} characters`]] : [];
}));

const check = (v: LeadFormValues): Errors => {
  const e: Errors = tooLong(v);
  if (!v.customerName.trim()) e.customerName = 'Enter customer name';
  if (!v.mobileNumber.trim()) e.mobileNumber = 'Enter a valid mobile number';
  else if (isIndia(v.country)) { if (!/^\d{10}$/.test(v.mobileNumber)) e.mobileNumber = 'Enter a valid 10-digit mobile number'; }
  else if (!/^\d{6,15}$/.test(v.mobileNumber)) e.mobileNumber = 'Mobile Number must be 6 to 15 digits';
  if (!v.customerEmail.trim()) e.customerEmail = 'Enter a valid email address';
  else if (!e.customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.customerEmail.trim())) e.customerEmail = 'Enter a valid email address';
  if (!v.customerCity.trim()) e.customerCity = 'Enter city';
  if (!v.country.trim()) e.country = 'Select country';
  if (!v.state.trim()) e.state = 'Select state';
  const pin = pinError(v.pincode, v.country);
  if (pin) e.pincode = pin;
  return e;
};

export default function AddNewLeadModal({ onClose, onSave }: {
  onClose: () => void;
  onSave: (lead: LeadFormValues, pickedCustomerDbId: number | null) => Promise<void>;
}) {
  const toast = useToast();
  const [useExisting, setUseExisting] = useState(false);
  const [values, setValues] = useState<LeadFormValues>(EMPTY_LEAD);
  const [pickedId, setPickedId] = useState('');
  const [locked, setLocked] = useState<Set<Key>>(new Set());
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const [fetching, setFetching] = useState(false);

  const [customers, setCustomers] = useState<CustomerOption[] | null>(null);
  const [consignees, setConsignees] = useState<Map<number, UsedFor[]>>(new Map());
  const [countries, setCountries] = useState<{ id: number; name: string }[]>([]);
  const [states, setStates] = useState<{ name: string; country_id: number }[]>([]);
  const [placesLoading, setPlacesLoading] = useState(true);

  useEffect(() => {
    let live = true;
    fetchCustomerMasterBundle<{ countries?: Raw[]; states?: Raw[] }>()
      .then(b => {
        if (!live) return;
        setCountries((b?.countries ?? [])
          .filter(c => String(c.status ?? '').trim().toLowerCase() !== 'inactive' && String(c.name ?? '').trim())
          .map(c => ({ id: Number(c.id), name: String(c.name).trim() })));
        setStates((b?.states ?? [])
          .filter(s => String(s.name ?? '').trim())
          .map(s => ({ name: String(s.name).trim(), country_id: Number(s.country_id ?? 0) })));
      })
      .catch(() => { if (live) toast.error('Load failed', 'Could not load the country list'); })
      .finally(() => { if (live) setPlacesLoading(false); });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (!useExisting || customers) return;
    let live = true;
    api.get<{ data?: Raw[] } | Raw[]>('/customers', { params: { tab: 'all' } })
      .then(({ data }) => {
        if (!live) return;
        setCustomers((Array.isArray(data) ? data : data.data ?? [])
          .map(c => ({
            id: String(c.id ?? ''),
            dbId: Number(c.db_id ?? 0),
            company: String(c.company ?? c.company_name ?? ''),
            legalName: String(c.legal_name ?? c.legalName ?? ''),
            category: String(c.classification ?? ''),
            state: String(c.state ?? ''),
            country: String(c.country ?? c.country_iso ?? ''),
            contact: String(c.contact ?? ''),
            usedFor: Number(c.sameAsCustomerConsigneeCount ?? 0),
          }))
          .filter(c => c.dbId > 0 && c.company));
      })
      .catch(() => { if (live) { toast.error('Load failed', 'Could not load customers'); setCustomers([]); } });
    return () => { live = false; };
  }, [useExisting, customers]);

  useEffect(() => {
    const ids = (customers ?? []).filter(c => c.usedFor > 0).map(c => c.dbId).slice(0, 200);
    if (!ids.length) return;
    let live = true;
    api.get<{ data?: Raw[] }>('/consignees', { params: { same_as_customer: 'yes', customer_ids: ids.join(','), per_page: 200 } })
      .then(({ data }) => {
        if (!live) return;
        const found = new Map<number, UsedFor[]>();
        for (const c of data.data ?? []) {
          const id = Number(c.customer_id);
          found.set(id, [...(found.get(id) ?? []), { code: String(c.id ?? ''), name: String(c.company ?? '') }]);
        }
        setConsignees(found);
      })
      .catch(() => {});
    return () => { live = false; };
  }, [customers]);

  const customerBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (useExisting) customerBox.current?.querySelector('button')?.click();
  }, [useExisting]);

  const customerOptions = useMemo<MasterPickOption[]>(() => (customers ?? [])
    .map(c => ({
      value: c.id, title: c.company, code: c.id,
      group: isIndia(c.country) ? 'Domestic Customers' : 'International Customers',
      meta: [{ icon: ICON.category, text: c.category }, { icon: MasterIcon.mapPin(11), text: [c.state, c.country].filter(Boolean).join(', ') }, { icon: MasterIcon.user(11), text: c.contact }],
      tag: c.usedFor > 0 ? usedTag(consignees.get(c.dbId)) : undefined,
      keywords: c.legalName,
    }))
    .sort((a, b) => b.group.localeCompare(a.group) || a.title.localeCompare(b.title)), [customers, consignees]);

  const countryNames = countries.map(c => c.name);
  if (values.country && !countryNames.includes(values.country)) countryNames.unshift(values.country);
  const countryOptions = countryNames.map(c => ({ value: c, title: c, code: ISO_BY_NAME.get(c.toLowerCase()) }));
  const countryId = countries.find(c => c.name === values.country)?.id;
  const stateNames = states.filter(s => s.country_id === countryId).map(s => s.name);
  const typeState = !!values.country && !placesLoading && stateNames.length === 0;
  if (values.state && !stateNames.includes(values.state)) stateNames.unshift(values.state);

  const change = (patch: Partial<LeadFormValues>) => {
    setValues(v => ({ ...v, ...patch }));
    setErrors(e => {
      const next = { ...e };
      (Object.keys(patch) as Key[]).forEach(k => { delete next[k]; });
      return { ...next, ...tooLong(patch) };
    });
  };
  const changeCountry = (country: string) => change({
    country, state: '', pincode: cleanPin(values.pincode, country),
    mobileNumber: isIndia(country) ? values.mobileNumber.slice(0, 10) : values.mobileNumber,
  });

  const toggleExisting = () => {
    setUseExisting(on => !on);
    setValues(EMPTY_LEAD);
    setPickedId('');
    setLocked(new Set());
    setErrors({});
  };

  const pickCustomer = async (id: string) => {
    setPickedId(id);
    setValues(EMPTY_LEAD);
    setLocked(new Set());
    setErrors({});
    const picked = customers?.find(c => c.id === id);
    if (!picked) return;
    setFetching(true);
    try {
      const res = await api.get<Raw>(`/customers/${picked.dbId}`);
      const raw: Raw = res.data.data ?? res.data;
      const pa: Raw = raw.primary_address ?? {};
      const country = String(pa.country ?? raw.country ?? '');
      const next: LeadFormValues = {
        customerName: String(raw.company || picked.company),
        mobileNumber: savedMobile(String(pa.cp_contact ?? raw.phone ?? ''), country),
        customerEmail: String(pa.cp_email ?? raw.email ?? '').toLowerCase(),
        companyName: String(raw.legalName || picked.legalName || raw.company || picked.company),
        customerAddress: String(pa.address_line ?? raw.addr ?? ''),
        customerCity: String(pa.city ?? raw.city ?? ''),
        pincode: String(pa.pin ?? raw.pin ?? ''),
        country,
        state: String(pa.state ?? raw.state ?? ''),
      };
      const bad = check(next);
      setValues(next);
      setLocked(new Set((Object.keys(next) as Key[]).filter(k => next[k].trim() && !bad[k])));
    } catch {
      toast.error('Load failed', `Could not load the details of ${picked.company}`);
      setPickedId('');
    } finally {
      setFetching(false);
    }
  };

  const save = async () => {
    if (saving) return;
    const found = check(values);
    if (useExisting && !pickedId) found.customerName = 'Select an existing customer';
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    try {
      await onSave(values, useExisting ? customers?.find(c => c.id === pickedId)?.dbId ?? null : null);
    } finally {
      setSaving(false);
    }
  };

  const waiting = useExisting && (!pickedId || fetching);
  const off = (k: Key) => waiting || locked.has(k);
  const boxed = (icon: ReactNode, box: ReactNode, error?: string, disabled?: boolean) => (
    <div className={disabled ? 'so-anl-box so-anl-box-off' : 'so-anl-box'}><span className={error ? 'so-anl-icon so-anl-icon-error' : 'so-anl-icon'}>{icon}</span>{box}</div>
  );
  const input = (k: Key, icon: ReactNode, placeholder: string, clean: (v: string) => string = v => v, extra: InputHTMLAttributes<HTMLInputElement> = {}) => boxed(icon, (
    <MasterInput {...extra} prefix={undefined} className="so-anl-input" value={values[k]} placeholder={fetching ? 'Loading…' : placeholder} disabled={waiting} readOnly={locked.has(k)} readOnlyLook={locked.has(k)} aria-invalid={!!errors[k] || undefined}
      onChange={e => change({ [k]: clean(e.target.value) })} />
  ), errors[k]);
  const india = pinIsIndian(values.country);

  return (
    <MasterPopup
      size="form" formHeader width={1240} busy={saving} onClose={onClose}
      icon={MasterIcon.target(22)} title="Add New Lead" sub="Capture a manual lead with customer contact and location details"
      footerStart={<MasterPopupNote icon={MasterIcon.info(13)}><span>Fields marked <MasterRequiredMark /> are required</span></MasterPopupNote>}
      footer={(
        <>
          <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
          <MasterPopupButton primary busy={saving} disabled={fetching} onClick={() => void save()}>
            {!saving && MasterIcon.check(14, 2.2)}{saving ? 'Saving…' : 'Save Lead'}
          </MasterPopupButton>
        </>
      )}
    >
      <MasterPopupCard icon={MasterIcon.user(13)} title="Customer Information" sub="Who the lead is from and how to reach them"
        actions={(
          <div className="so-anl-action">
            <MasterPopupAction aria-pressed={useExisting} className={useExisting ? 'so-anl-action-on' : 'so-anl-action-off'} onClick={toggleExisting}>
              {ICON.existing}{useExisting ? 'Fill Customer Details Manually' : 'Use Existing Customer'}
            </MasterPopupAction>
          </div>
        )}>
        <MasterFormGrid cols={4}>
          <MasterField label="Customer Name" required error={errors.customerName}>
            {useExisting ? (
              <div ref={customerBox}>
                {boxed(ICON.user, (
                  <MasterPicker
                    single cards codeFirst options={customerOptions} selected={pickedId ? [pickedId] : []} onChange={v => void pickCustomer(v[0] ?? '')}
                    loading={!customers} disabled={fetching} placeholder="Select existing customer"
                    groupTitle="Customers" noun="customer" searchPlaceholder="Search by name, code, category, country or contact…" menuStart menuMinWidth={720} pageSize={50} menuClassName="so-anl-cust"
                  />
                ), errors.customerName, fetching)}
              </div>
            ) : input('customerName', ICON.user, 'e.g. GreenHarvest Global', undefined, { autoFocus: true })}
          </MasterField>
          <MasterField label="Company Name" error={errors.companyName}>{input('companyName', ICON.bag, 'Enter company name')}</MasterField>
          <MasterField label="Mobile Number" required error={errors.mobileNumber}>
            {input('mobileNumber', ICON.phone, isIndia(values.country) ? '10-digit mobile number' : '6–15 digit number',
              v => digitsOnly(v).slice(0, isIndia(values.country) ? 10 : 15), { inputMode: 'numeric' })}
          </MasterField>
          <MasterField label="Customer Email" required error={errors.customerEmail}>
            {input('customerEmail', ICON.mail, 'Enter email address', v => v.toLowerCase())}
          </MasterField>
        </MasterFormGrid>
      </MasterPopupCard>

      <MasterPopupCard icon={MasterIcon.mapPin(13)} title="Location Details" sub="Full address of the customer with country, state, city and postal code">
        <div className="so-anl-rows">
          <MasterField label="Customer Address" error={errors.customerAddress}>{input('customerAddress', ICON.pin, 'Enter complete address — building, street, area and landmark')}</MasterField>
          <MasterFormGrid cols={4}>
            <MasterField label="Country" required error={errors.country}>
              {boxed(ICON.globe, (
                <MasterPicker
                  single flat softCode codeLead snug rowIcon={false} rows={5} pageSize={50} options={countryOptions} selected={values.country ? [values.country] : []} onChange={v => changeCountry(v[0] ?? '')}
                  loading={placesLoading} disabled={off('country') || placesLoading} placeholder={placesLoading ? 'Loading…' : 'Select country'}
                  groupTitle="Countries" noun="country" searchPlaceholder="Search country name or code"
                />
              ), errors.country, off('country') || placesLoading)}
            </MasterField>
            <MasterField label="State" required error={errors.state}>
              {typeState ? input('state', ICON.map, 'Enter state') : boxed(ICON.map, (
                <MasterPicker
                  single flat snug rowIcon={false} rows={5} pageSize={50} options={stateNames.map(s => ({ value: s, title: s }))} selected={values.state ? [values.state] : []} onChange={v => change({ state: v[0] ?? '' })}
                  disabled={off('state') || !values.country} placeholder={values.country ? 'Select state' : 'Select country first'}
                  groupTitle="States" noun="state" searchPlaceholder="Search state"
                />
              ), errors.state, off('state') || !values.country)}
            </MasterField>
            <MasterField label="City" required error={errors.customerCity}>{input('customerCity', ICON.city, 'Enter city')}</MasterField>
            <MasterField label={india ? 'PIN Code' : 'ZIP Code'} required error={errors.pincode}>
              {input('pincode', ICON.hash, india ? 'Enter 6-digit PIN code' : 'Enter ZIP code', v => cleanPin(v, values.country), india ? { inputMode: 'numeric' } : {})}
            </MasterField>
          </MasterFormGrid>
        </div>
      </MasterPopupCard>
    </MasterPopup>
  );
}
