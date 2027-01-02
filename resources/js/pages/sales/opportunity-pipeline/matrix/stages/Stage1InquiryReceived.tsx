import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import api from '../../../../../api';
import { useToast } from '../../../../../contexts/ToastContext';
import { downloadFile } from '../../../../../utils/downloadFile';
import { resolveFileUrl } from '../../../../../utils/resolveFileUrl';
import {
  MasterAutoInput, MasterDateField, MasterDropzone, MasterField, MasterFileRow, MasterFormGrid, MasterHeaderButton, MasterIcon, MasterIconButton, MasterInput, MasterPicker, type MasterPickOption,
} from '../../../../../components/master-kit';
import AttachPicker from '../../../../../components/attach-picker/AttachPicker';
import type { StageTaskManager } from '../SalesMatrixDetail';
import { type Currency, type CurrencyStore, type StageProps } from './stageTypes';
import { countryIso, countryName } from '../../leadMeta';
import '../../salesOpportunities.css';

type Form = { plan: string; date: string; value: string; name: string; mobile: string; email: string };
type Errors = Partial<Record<keyof Form, string>>;

const NAME_RE = /^[A-Za-z][A-Za-z .'\-]*$/;
const EMAIL_RE = /^[A-Za-z0-9_%+-]+(?:\.[A-Za-z0-9_%+-]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;
const FILE_TYPES = ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'doc', 'docx', 'xls', 'xlsx'];
const MAX_MB = 10;
const CUSTOM = 'custom_date';
const sizeText = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

const formOf = (t?: StageTaskManager | null): Form => ({
  plan: t?.buying_plan_option ?? (t?.buying_plan ? CUSTOM : ''),
  date: t?.buying_plan?.slice(0, 10) ?? '',
  value: t?.order_value != null ? String(t.order_value) : '',
  name: t?.name ?? '', mobile: t?.mobile_no ?? '', email: t?.email ?? '',
});

const check = (f: Form): Errors => {
  const e: Errors = {}, name = f.name.trim(), email = f.email.trim();
  if (!f.plan || (f.plan === CUSTOM && !f.date)) e.plan = 'Select buying plan';
  if (!f.value) e.value = 'Enter order value';
  else if (!(Number(f.value) >= 0)) e.value = 'Enter a valid order value';
  if (!name) e.name = 'Enter name';
  else if (name.length > 150) e.name = 'Name must be 150 characters or fewer';
  else if (!NAME_RE.test(name)) e.name = 'Only letters, spaces, dots, hyphens and apostrophes';
  if (f.mobile && !/^\d{6,15}$/.test(f.mobile)) e.mobile = 'Mobile must be 6–15 digits';
  if (email && (email.length > 191 || email.includes('..') || !EMAIL_RE.test(email))) e.email = 'Enter a valid email address';
  return e;
};

const svg = (shape: ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{shape}</svg>;
const BAG = svg(<><path d="M20 7h-4V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2H4a1 1 0 0 0-1 1v11a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8a1 1 0 0 0-1-1z" /><path d="M10 7V5h4v2" /></>);
const PERSON = svg(<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><polyline points="16 11 18 13 22 9" /></>);

const CAL = <svg className="is-cal" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></svg>;

const PLANS = [
  { value: 'within_7_days', label: 'Immediate (within 7 days)' },
  { value: 'within_1_month', label: 'Within 1 month' },
  { value: '1_3_months', label: '1 – 3 months' },
  { value: '3_6_months', label: '3 – 6 months' },
  { value: 'more_than_6_months', label: 'More than 6 months' },
  { value: CUSTOM, label: 'Custom Date' },
  { value: 'not_decided', label: 'Not decided yet' },
];
const todayIso = () => new Date().toLocaleDateString('en-CA');
const planLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${String(d).padStart(2, '0')}-${new Date(y, m - 1, d).toLocaleString('en-US', { month: 'short' })}-${y}`;
};

function BuyingPlanField({ plan, date, onChange, invalid, disabled }: { plan: string; date: string; onChange: (plan: string, date: string) => void; invalid: boolean; disabled: boolean }) {
  const calRef = useRef<HTMLDivElement>(null);
  const options: MasterPickOption[] = PLANS.map(p => ({
    value: p.value,
    title: p.label,
    code: p.value === CUSTOM && plan === CUSTOM && date ? planLabel(date) : undefined,
    end: p.value === CUSTOM ? <>{CAL}{MasterIcon.chevronDown(11, 2.6)}</> : undefined,
  }));
  const choose = ([value = plan]: string[]) => {
    if (!value) return;
    if (value === CUSTOM) { calRef.current?.querySelector<HTMLElement>('.master-datepicker-toggle')?.click(); return; }
    onChange(value, '');
  };
  return (
    <div className={`smd-bp${plan === CUSTOM ? ' is-custom' : ''}`}>
      <MasterPicker single flat searchCount hideCount searchable={false} rowIcon={false} menuStart menuMinWidth={300} menuClassName="smd-bp-menu"
        options={options} selected={plan ? [plan] : []} onChange={choose} placeholder="Select buying plan" groupTitle="Buying Plan" disabled={disabled} />
      <div className="smd-bp__cal" ref={calRef} aria-hidden="true">
        <MasterDateField value={date} onChange={v => onChange(v ? CUSTOM : '', v)} invalid={invalid} disabled={disabled} minDate={todayIso()} />
      </div>
    </div>
  );
}

type CurrencyRow = { code?: string | null; name?: string | null; status?: string | number | null };

const fetchCurrencies = () => api.get<{ data?: CurrencyRow[] } | CurrencyRow[]>('/master/currencies').then(({ data }) => {
  const byCode = new Map<string, Currency>();
  for (const r of Array.isArray(data) ? data : data.data ?? []) {
    const code = String(r.code ?? '').trim().toUpperCase();
    if (code && ['', 'active', '1', 'true'].includes(String(r.status ?? '').toLowerCase()) && !byCode.has(code)) byCode.set(code, { code, name: r.name?.trim() || code });
  }
  return [...byCode.values()];
});

function OrderValueField({ value, onChange, currency, onCurrency, list, onList, locked, disabled, store }: {
  value: string; onChange: (v: string) => void; currency: string; onCurrency: (code: string) => void; list: Currency[] | null; onList: (list: Currency[]) => void; locked: boolean; disabled: boolean; store?: CurrencyStore;
}) {
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  const skip = locked || disabled;
  const load = useCallback(() => {
    if (skip) return;
    const request = store?.current ?? fetchCurrencies();
    if (store) store.current = request;
    setLoading(true);
    request.then(onList)
      .catch(() => {
        if (store) store.current = null;
        toast.error('Load failed', 'Could not load the currency master');
      })
      .finally(() => setLoading(false));
  }, [skip, store, toast, onList]);
  useEffect(load, [load]);
  const rows = list ?? [];
  const options: MasterPickOption[] = (currency && !rows.some(c => c.code === currency) ? [{ code: currency, name: currency }, ...rows] : rows)
    .map(c => ({ value: c.code, title: c.name, code: c.code }));
  return (
    <div className="smd-ov">
      <div className="smd-ov__cur" onClickCapture={() => { if (!list && !loading) load(); }} title={locked ? `Products on this opportunity are in ${currency}` : undefined}>
        <MasterPicker single flat snug softCode codeLead hideCount rowIcon={false} menuStart menuMinWidth={250} rows={6} menuClassName="smd-ov-menu"
          noun="currency" groupTitle="Currency" searchPlaceholder="Search currency" placeholder="Currency" loading={loading}
          options={options} selected={currency ? [currency] : []} onChange={([code]) => { if (code) onCurrency(code); }} disabled={disabled || locked} />
      </div>
      <MasterInput type="number" min="0" step="0.01" placeholder="Enter order value" value={value} disabled={disabled} onChange={e => onChange(e.target.value)} />
    </div>
  );
}

function Card({ icon, title, sub, children }: { icon: ReactNode; title: string; sub: string; children: ReactNode }) {
  return (
    <div className="cfm-card smd-card">
      <div className="cfm-card__hd">
        <span className="cfm-card__ic">{icon}</span>
        <div className="cfm-card__t"><b>{title}</b><small>{sub}</small></div>
      </div>
      {children}
    </div>
  );
}

export default function Stage1InquiryReceived({ header, onNext, reloadLead, locked = false, readOnly = false, footAction, currencyStore }: StageProps) {
  const toast = useToast();
  const saved = header.taskManager ?? null;
  const [form, setForm] = useState<Form>(() => formOf(saved));
  const [file, setFile] = useState<File | null>(null);
  const [removed, setRemoved] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const [currency, setCurrency] = useState('');
  const [currencies, setCurrencies] = useState<Currency[] | null>(null);
  const [over, setOver] = useState(false);
  const busyRef = useRef(false);
  const [menu, setMenu] = useState(false);
  const attachRef = useRef<HTMLDivElement>(null);
  const closeMenu = useCallback(() => setMenu(false), []);

  useEffect(() => { setForm(formOf(saved)); setFile(null); setRemoved(false); setCurrency(''); setErrors({}); }, [saved]);

  const fixedCurrency = (header.lockedCurrency ?? '').trim().toUpperCase();
  const savedCurrency = saved?.order_value_currency ?? '';
  const fixed = locked || readOnly;
  const newValue = saved?.order_value == null;
  const homeCurrency = countryIso(countryName((header.country ?? '').trim())) === 'IN' ? 'INR' : 'USD';
  const inMaster = (code: string) => !!code && !!currencies?.some(c => c.code === code);
  const shownCurrency = fixedCurrency || (fixed || !currencies
    ? currency || savedCurrency
    : [currency, savedCurrency, newValue ? homeCurrency : ''].find(inMaster) ?? '');
  const orderCurrency = shownCurrency || savedCurrency;
  const off = fixed || saving;
  const set = (key: keyof Form, value: string) => {
    setForm(f => ({ ...f, [key]: value }));
    setErrors(e => ({ ...e, [key]: undefined }));
  };
  const flag = (key: keyof Form) => { if (form[key].trim()) setErrors(e => ({ ...e, [key]: check(form)[key] })); };

  const pickFile = (files: ArrayLike<File>) => {
    const f = files[0];
    if (!FILE_TYPES.includes(f.name.split('.').pop()?.toLowerCase() ?? '')) { toast.error('Unsupported file', 'Only PDF, image, Word or Excel files are allowed'); return; }
    if (f.size > MAX_MB * 1024 * 1024) { toast.error('File too large', `${f.name} exceeds the ${MAX_MB} MB limit`); return; }
    setFile(f);
  };
  const withFile = (use: (url: string) => void) => {
    const url = file ? URL.createObjectURL(file) : saved?.attachment_url || (saved?.attachment ? resolveFileUrl(saved.attachment) : '');
    if (!url) return;
    use(url);
    if (file) setTimeout(() => URL.revokeObjectURL(url), 60000);
  };
  const dropFile = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (!off && e.dataTransfer.files.length) pickFile(e.dataTransfer.files);
  };

  const onSaveAndNext = async () => {
    if (busyRef.current) return;
    const passed = (header.leadStageId ?? 1) >= 2;
    if (fixed) {
      if (passed) onNext();
      else toast.warning('View only', 'This opportunity cannot be changed or moved to the next stage.');
      return;
    }
    if (!header.leadId) { toast.warning('No lead in context', 'Open this stage from the Lead Worksheet to enable saving'); return; }
    const found = check(form);
    if (!found.value && newValue && !orderCurrency && currencies?.length) found.value = 'Select a currency';
    setErrors(found);
    if (Object.values(found).some(Boolean)) { toast.warning('Missing details', 'Please fix the highlighted fields'); return; }

    busyRef.current = true;
    setSaving(true);
    try {
      if (file || removed || orderCurrency !== savedCurrency || JSON.stringify(form) !== JSON.stringify(formOf(saved))) {
        const fd = new FormData();
        fd.append('name', form.name.trim());
        fd.append('mobile_no', form.mobile);
        fd.append('email', form.email.trim());
        fd.append('order_value', form.value);
        fd.append('order_value_currency', orderCurrency);
        fd.append('buying_plan_option', form.plan);
        fd.append('buying_plan', form.plan === CUSTOM ? form.date : '');
        if (file) fd.append('attachment', file);
        else if (removed) fd.append('remove_attachment', '1');
        await api.post(`/sales/leads/${header.leadId}/task-manager`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      }
      if (!passed) await api.put(`/sales/leads/${header.leadId}`, { lead_stage_id: 2 });
      toast.success('Inquiry saved', 'Moving to Lead Acknowledgement (Stage 2)…');
      reloadLead?.();
      onNext();
    } catch (err) {
      const res = (err as { response?: { data?: { message?: string; errors?: Record<string, string[]> } } })?.response?.data;
      const e = res?.errors;
      if (e) setErrors({ plan: e.buying_plan?.[0] ?? e.buying_plan_option?.[0], value: e.order_value?.[0] ?? e.order_value_currency?.[0], name: e.name?.[0], mobile: e.mobile_no?.[0], email: e.email?.[0] });
      toast.error('Could not save', e?.attachment?.[0] ?? res?.message ?? 'Network or server error — please try again.');
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  };

  const fileName = file?.name ?? (removed ? '' : saved?.attachment_original ?? (saved?.attachment ? 'Inquiry document' : ''));
  const amount = (
    <OrderValueField value={form.value} onChange={v => set('value', v)} currency={shownCurrency} onCurrency={code => { setCurrency(code); setErrors(e => ({ ...e, value: undefined })); }} list={currencies} onList={setCurrencies} locked={!!fixedCurrency} disabled={off} store={currencyStore} />
  );

  return (
    <>
      <div className="ctc-mid-scroll ctc-noshrink ctf-scroll">
        <Card icon={BAG} title="Sales Opportunity Details" sub="Opportunity reference, buying plan and order value">
          <MasterFormGrid cols={3}>
            <MasterField label="Opportunity ID"><MasterAutoInput value={header.oppId} label="Opportunity ID" /></MasterField>
            <MasterField label="Opportunity Date"><MasterAutoInput value={header.oppDate} label="Opportunity Date" /></MasterField>
            <MasterField label="Customer Name"><MasterAutoInput value={header.customer} label="Customer Name" /></MasterField>
            <MasterField label="Sales Person Name"><MasterAutoInput value={header.salespersonName || 'Not assigned'} label="Sales Person Name" /></MasterField>
            <MasterField label="Buying Plan" required error={errors.plan}>
              <BuyingPlanField plan={form.plan} date={form.date} onChange={(plan, date) => { setForm(f => ({ ...f, plan, date })); setErrors(e => ({ ...e, plan: undefined })); }} invalid={!!errors.plan} disabled={off} />
            </MasterField>
            <MasterField label="Order Value" required error={errors.value}>{amount}</MasterField>
          </MasterFormGrid>
          <div className="smd-attach">
            <MasterField label="Attachment">
              {!fileName ? (
                <div ref={attachRef} aria-haspopup="menu" onClickCapture={e => { e.preventDefault(); if (!off) setMenu(m => !m); }}>
                  <MasterDropzone title={<><em>Click to upload</em> or drag &amp; drop inquiry document</>} sub={`PDF, image, Word or Excel · up to ${MAX_MB} MB · 1 file`}
                    accept={FILE_TYPES} multiple={false} disabled={off} onFiles={pickFile} />
                </div>
              ) : (
                <div className={over ? 'is-over' : undefined} onDragOver={e => { e.preventDefault(); if (!off) setOver(true); }} onDragLeave={() => setOver(false)} onDrop={dropFile}>
                  <MasterFileRow name={fileName} meta={file ? `${sizeText(file.size)} · Saves with Save & Next` : ['Uploaded', saved?.attachment_size ? sizeText(saved.attachment_size) : ''].filter(Boolean).join(' · ')} actions={<>
                    {!fixed && <div ref={attachRef}><MasterIconButton size="md" label="Reupload file" icon={MasterIcon.revert(15, 2.3)} disabled={saving} onClick={() => setMenu(m => !m)} /></div>}
                    <MasterIconButton size="md" label="View file" icon={MasterIcon.eyeWide(15, 2.3)} onClick={() => withFile(url => window.open(url, '_blank', 'noopener'))} />
                    <MasterIconButton size="md" label="Download file" icon={MasterIcon.download(15, 2.3)} onClick={() => withFile(url => void downloadFile(url, fileName))} />
                    {!fixed && <MasterIconButton size="md" danger label="Remove file" icon={MasterIcon.trashBin(15, 2.2)} disabled={saving} onClick={() => { if (file) setFile(null); else setRemoved(true); }} />}
                  </>} />
                </div>
              )}
              <AttachPicker anchorRef={attachRef} open={menu && !off} onClose={closeMenu} accept={FILE_TYPES.map(t => `.${t}`).join(',')}
                onFile={f => pickFile([f])} camera={{ title: 'Take inquiry photo', subject: header.oppId, namePrefix: 'inquiry' }} />
            </MasterField>
          </div>
        </Card>

        <Card icon={PERSON} title="Purchase Decision Maker" sub="Customer contact who approves this purchase">
          <MasterFormGrid cols={3}>
            <MasterField label="Name" required error={errors.name}>
              <MasterInput placeholder="Enter full name" value={form.name} disabled={off} onChange={e => set('name', e.target.value)} onBlur={() => flag('name')} />
            </MasterField>
            <MasterField label="Mobile Number" error={errors.mobile}>
              <MasterInput type="tel" inputMode="numeric" placeholder="Enter mobile number" value={form.mobile} disabled={off} onChange={e => set('mobile', e.target.value.replace(/\D/g, '').slice(0, 15))} onBlur={() => flag('mobile')} />
            </MasterField>
            <MasterField label="Email" error={errors.email}>
              <MasterInput type="email" placeholder="name@company.com" value={form.email} disabled={off} onChange={e => set('email', e.target.value)} onBlur={() => flag('email')} />
            </MasterField>
          </MasterFormGrid>
        </Card>
      </div>
      {footAction && createPortal(
        <MasterHeaderButton busy={saving} onClick={() => void onSaveAndNext()}>
          {saving && <span className="mk-spin" aria-hidden="true" />}{saving ? 'Saving…' : <>Save &amp; Next{MasterIcon.chevronRight(13, 2.6)}</>}
        </MasterHeaderButton>,
        footAction,
      )}
    </>
  );
}
