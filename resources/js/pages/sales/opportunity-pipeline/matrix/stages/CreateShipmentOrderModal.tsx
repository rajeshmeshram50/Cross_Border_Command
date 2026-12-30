import { useEffect, useState } from 'react';
import api from '../../../../../api';
import {
  MasterAutoInput, MasterDropzone, MasterField, MasterFieldSkeleton, MasterFile, MasterFormGrid, MasterIcon, MasterInput, MasterPopup, MasterPopupButton,
  MasterPopupCard, MasterPopupNote, MasterRequiredMark, MasterSelectField, MasterTextarea,
} from '../../../../../components/master-kit';
import { useToast } from '../../../../../contexts/ToastContext';
import { formatDmy } from '../../../../../utils/formatDmy';
import { useQpiMasters } from '../../qpiMasters';
import '../../salesOpportunities.css';

type Option = { value: string; label: string };
const withCurrent = (opts: Option[], value: string) => (value && !opts.some(o => o.value === value) ? [...opts, { value, label: value }] : opts);

export type ShipmentInitialContext = {
  oppCode: string;
  oppDate: string;
  piCode?: string | null;
  piDate?: string | null;
  piId?: number | null;
  piCurrency?: string | null;
  docType?: string | null;
  customerCode?: string | null;
  customerName?: string | null;
  customerGstNumber?: string | null;
  customerStateCode?: string | null;
  consigneeCode?: string | null;
  consigneeName?: string | null;
  incoTerm?: string | null;
  portOfLoading?: string | null;
  portOfDischarge?: string | null;
  finalDestination?: string | null;
  originCountry?: string | null;
  shippingCost?: number | string | null;
  placeOfDispatch?: string | null;
  placeOfDelivery?: string | null;
};

const LIABILITY: Option[] = [{ value: 'Seller', label: 'Seller' }, { value: 'Buyer', label: 'Customer' }];
const COLD_CHAIN: Option[] = [{ value: 'yes', label: 'Yes — Required' }, { value: 'no', label: 'No — Not Required' }];
const MODES: Option[] = ['Air', 'Water', 'By Road', 'Train'].map(v => ({ value: v, label: v }));

const FILE_TYPES = ['jpg', 'jpeg', 'png', 'webp', 'pdf'];
const MAX_FILE = 2 * 1024 * 1024;
const MAX_REMARKS = 20000;

const TRUCK = (size: number) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" />
  </svg>
);

type Form = {
  liability: string; cold: string; zip: string; cost: string; mode: string; inco: string; pol: string; pou: string;
  dest: string; origin: string; dispatch: string; delivery: string; remarks: string;
};
type Key = keyof Form | 'file';

const SERVER_KEYS: Record<string, Key> = {
  zip_code: 'zip', pin_code: 'zip', shipping_liability: 'liability', cold_chain: 'cold', freight_cost: 'cost', shipping_cost: 'cost', shipping_mode: 'mode',
  inco_term: 'inco', port_of_loading: 'pol', port_of_unloading: 'pou', final_destination: 'dest', origin_country: 'origin',
  place_of_dispatch: 'dispatch', place_of_delivery: 'delivery', remarks: 'remarks', attachments: 'file',
};

const day = (s?: string | null) => {
  if (!s) return '';
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : formatDmy(d);
};
const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ') || '—';

export default function CreateShipmentOrderModal({ leadId, context, onClose, onCreated }: {
  leadId: number | null;
  context: ShipmentInitialContext;
  onClose: () => void;
  onCreated: () => void;
}) {
  const toast = useToast();
  const masters = useQpiMasters(true);
  const domestic = (context.docType ?? '').trim().toLowerCase() === 'domestic';
  const currency = (context.piCurrency ?? '').split(/[–-]/)[0].trim().split(/\s+/)[0];

  const [f, setF] = useState<Form>(() => ({
    liability: '', cold: '', zip: '', mode: '', remarks: '',
    cost: Number(context.shippingCost) > 0 ? String(context.shippingCost) : '',
    inco: context.incoTerm ?? '', pol: context.portOfLoading ?? '', pou: context.portOfDischarge ?? '',
    dest: context.finalDestination ?? '', origin: context.originCountry ?? '',
    dispatch: context.placeOfDispatch ?? '', delivery: context.placeOfDelivery ?? '',
  }));
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({});
  const [saving, setSaving] = useState(false);
  const [code, setCode] = useState('');

  const clear = (k: Key) => setErrors(p => (p[k] ? { ...p, [k]: undefined } : p));
  const put = (k: keyof Form) => (v: unknown) => { setF(p => ({ ...p, [k]: String(v ?? '') })); clear(k); };

  useEffect(() => {
    let live = true;
    api.get<{ status: boolean; code: string }>('/sales/shipment-orders/next-code', { params: { lead_id: leadId ?? undefined, proforma_invoice_id: context.piId ?? undefined } })
      .then(({ data }) => { if (live) setCode(data.code || '—'); })
      .catch(() => { if (live) setCode('—'); });
    return () => { live = false; };
  }, [leadId, context.piId]);

  const LABELS: Record<Key, string> = {
    liability: 'Shipping Liability', cold: 'Cold Chain', zip: domestic ? 'PIN Code' : 'Zip Code',
    cost: `${domestic ? 'Shipping Cost' : 'Freight Cost'}${currency ? ` (${currency})` : ''}`, mode: 'Mode of Transport', inco: 'INCO Term',
    pol: 'Port of Loading', pou: 'Port of Unloading', dest: 'Final Destination', origin: 'Origin Country',
    dispatch: 'Place of Dispatch', delivery: 'Place of Delivery', remarks: 'Remarks', file: 'Attachment',
  };

  const show = (e: Partial<Record<Key, string>>) => {
    setErrors(e);
    const first = Object.keys(e)[0];
    if (first) requestAnimationFrame(() => document.querySelector(`[data-field="shp_${first}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  };

  const pick = (picked: File | null | undefined) => {
    if (!picked) { setFile(null); return; }
    if (!FILE_TYPES.includes(picked.name.split('.').pop()?.toLowerCase() ?? '')) { toast.error('File not supported', 'Please attach only JPG, PNG, WEBP or PDF files.'); return; }
    if (picked.size > MAX_FILE) { toast.error('File too large', 'The attachment must be 2 MB or smaller.'); return; }
    setFile(picked);
    clear('file');
  };

  const submit = async () => {
    if (!leadId) {
      toast.warning('Open from worksheet', 'Re-enter Stage 6 from the Lead Worksheet first.');
      return;
    }
    const e: Partial<Record<Key, string>> = {};
    const need = (k: keyof Form, verb = 'Enter') => { if (!f[k].trim()) e[k] = `${verb} ${LABELS[k].replace(/ \(.*\)$/, '').toLowerCase()}`; };
    need('liability', 'Select');
    need('cold', 'Select');
    need('zip');
    if (!e.zip && domestic && !/^\d{6}$/.test(f.zip.trim())) e.zip = 'Enter a valid 6-digit PIN code';
    if (!e.zip && !domestic && f.zip.trim().length > 12) e.zip = 'Must be 12 characters or fewer';
    if (!f.cost || !Number.isFinite(Number(f.cost)) || Number(f.cost) < 0) e.cost = 'Positive number required';
    need('mode', 'Select');
    if (domestic) { need('dispatch'); need('delivery'); }
    else { need('inco', 'Select'); need('pol', 'Select'); need('pou', 'Select'); need('dest'); }
    show(e);
    if (Object.keys(e).length) return;

    setSaving(true);
    try {
      const fd = new FormData();
      fd.append('lead_id', String(leadId));
      if (context.piId) fd.append('proforma_invoice_id', String(context.piId));
      fd.append('shipping_liability', f.liability);
      fd.append('cold_chain', f.cold === 'yes' ? '1' : '0');
      fd.append('shipping_mode', f.mode);
      if (domestic) {
        fd.append('pin_code', f.zip.trim());
        fd.append('shipping_cost', f.cost);
        fd.append('place_of_dispatch', f.dispatch.trim());
        fd.append('place_of_delivery', f.delivery.trim());
      } else {
        fd.append('zip_code', f.zip.trim());
        fd.append('freight_cost', f.cost);
        fd.append('inco_term', f.inco.trim());
        const incoId = masters.incoterms.find(o => o.value === f.inco)?.id;
        if (incoId) fd.append('inco_term_id', String(incoId));
        fd.append('port_of_loading', f.pol.trim());
        fd.append('port_of_unloading', f.pou.trim());
        fd.append('final_destination', f.dest.trim());
        if (f.origin.trim()) fd.append('origin_country', f.origin.trim());
      }
      if (f.remarks.trim()) fd.append('remarks', f.remarks.trim());
      if (file) fd.append('attachments[0]', file);

      await api.post('/sales/shipment-orders', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      toast.success('Shipment Order created', 'Logistics team can now pick this up for dispatch.');
      onCreated();
      onClose();
    } catch (err: any) {
      const res = err?.response;
      const msg = res?.data?.message;
      const raw = typeof res?.data === 'string' ? res.data : '';
      if (res?.status === 413 || /post ?data|content length|exceeds the limit|entity too large/i.test(`${msg ?? ''} ${raw}`)) {
        toast.error('Attachment too large', 'The attachment is over the server limit. Use a file under 2 MB.');
        return;
      }
      const inline: Partial<Record<Key, string>> = {};
      const other: string[] = [];
      for (const [k, v] of Object.entries((res?.data?.errors ?? {}) as Record<string, string[] | string>)) {
        const text = Array.isArray(v) ? v[0] : String(v);
        const key = SERVER_KEYS[k.split('.')[0]];
        if (!key) other.push(text);
        else if (!inline[key]) inline[key] = text;
      }
      const keys = Object.keys(inline) as Key[];
      if (!keys.length) {
        toast.error('Save failed', other[0] ?? msg ?? 'Could not save the shipment order.');
        return;
      }
      show(inline);
      toast.warning(keys.length === 1 ? `Check ${LABELS[keys[0]]}` : 'Please fix the highlighted fields',
        keys.length === 1 ? inline[keys[0]] : `Marked in red: ${keys.slice(0, 3).map(k => LABELS[k]).join(', ')}${keys.length > 3 ? ` +${keys.length - 3} more` : ''}.`);
    } finally {
      setSaving(false);
    }
  };

  const text = (k: keyof Form, placeholder: string, rest: { maxLength?: number; inputMode?: 'numeric' } = {}) => (
    <MasterField label={LABELS[k]} required error={errors[k]} fieldKey={`shp_${k}`}>
      <MasterInput value={f[k]} placeholder={placeholder} {...rest} onChange={e => put(k)(rest.inputMode ? e.target.value.replace(/\D/g, '') : e.target.value)} />
    </MasterField>
  );
  const select = (k: keyof Form, options: Option[], required = true) => (
    <MasterField label={LABELS[k]} required={required} error={errors[k]} fieldKey={`shp_${k}`}>
      <MasterSelectField value={f[k]} options={withCurrent(options, f[k])} placeholder="— Select —" onChange={put(k)} invalid={!!errors[k]} />
    </MasterField>
  );
  const auto = (label: string, value: string) => (
    <MasterField label={label}><span title={value} className="so-min0-block"><MasterAutoInput value={value} label={label} /></span></MasterField>
  );

  return (
    <MasterPopup size="form" formHeader width={920} busy={saving} onClose={onClose} icon={TRUCK(22)}
      title={`Create ${domestic ? 'Domestic' : 'International'} Shipment ID${code && code !== '—' ? ` · ${code}` : ''}`}
      sub={`${join(context.piCode, context.customerName)} — shipping & logistics details for the order hand-over.`}
      footerStart={<MasterPopupNote><span>Fields marked <MasterRequiredMark /> are required</span></MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={saving} disabled={masters.loading} onClick={() => void submit()}>{!saving && MasterIcon.check(14, 2.6)}{saving ? 'Creating…' : 'Create Shipment ID'}</MasterPopupButton>
      </>}>
      <MasterPopupCard icon={MasterIcon.file(13)} title="Shipment Reference" sub="Fetched from the opportunity and proforma invoice — locked">
        <MasterFormGrid cols={3}>
          {auto('Shipment ID', code || 'Loading…')}
          {auto('Proforma Invoice', join(context.piCode, day(context.piDate)))}
          {auto('Opportunity', join(context.oppCode, day(context.oppDate)))}
          {auto('Customer', join(context.customerName, context.customerCode))}
          {auto('Consignee', join(context.consigneeName, context.consigneeCode))}
          {auto('Currency', currency || '—')}
          {domestic && auto('GST Number', context.customerGstNumber || '—')}
          {domestic && auto('State Code', context.customerStateCode || '—')}
        </MasterFormGrid>
      </MasterPopupCard>

      <MasterPopupCard icon={TRUCK(13)} title="Shipping & Logistics Details" sub={domestic ? 'Domestic shipment · dispatch & delivery' : 'International shipment · freight, ports & destination'}>
        <MasterFormGrid cols={3}>
          {masters.loading ? Array.from({ length: domestic ? 7 : 10 }, (_, i) => <MasterFieldSkeleton key={i} />) : (
            <>
              {select('liability', LIABILITY)}
              {select('cold', COLD_CHAIN)}
              {domestic ? text('zip', 'Enter 6-digit PIN code', { maxLength: 6, inputMode: 'numeric' }) : text('zip', 'Enter zip code', { maxLength: 12 })}
              <MasterField label={LABELS.cost} required error={errors.cost} fieldKey="shp_cost">
                <MasterInput type="number" min="0" step="any" prefix={currency || '—'} value={f.cost} placeholder="0.00" onChange={e => put('cost')(e.target.value)} />
              </MasterField>
              {select('mode', MODES)}
              {domestic ? (
                <>
                  {text('dispatch', 'Dispatch location')}
                  {text('delivery', 'Delivery location')}
                </>
              ) : (
                <>
                  {select('inco', masters.incoterms)}
                  {select('pol', masters.ports)}
                  {select('pou', masters.ports)}
                  {text('dest', 'City, Country')}
                  {select('origin', masters.countries, false)}
                </>
              )}
              <div className="so-shp-full">
                <MasterField label={LABELS.remarks} error={errors.remarks} fieldKey="shp_remarks" count={{ len: f.remarks.length, max: MAX_REMARKS }}>
                  <MasterTextarea rows={2} maxLength={MAX_REMARKS} value={f.remarks} placeholder="Add remarks (optional)" onChange={e => put('remarks')(e.target.value)} />
                </MasterField>
              </div>
            </>
          )}
        </MasterFormGrid>
      </MasterPopupCard>

      <MasterPopupCard icon={MasterIcon.clip(13)} title="Attachment" sub="Optional supporting shipping document">
        <MasterField label="Shipping Document" error={errors.file} fieldKey="shp_file">
          {file
            ? <MasterFile file={file} onPick={pick} types={FILE_TYPES} maxMb={2} />
            : <MasterDropzone multiple={false} accept={FILE_TYPES} title="Click to upload or drag & drop" sub="PDF, JPG, PNG, WEBP · Max 2 MB · Packing list, invoice or shipping docs" onFiles={l => pick(l[0])} />}
        </MasterField>
      </MasterPopupCard>
    </MasterPopup>
  );
}
