import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api from '../../../../../api';
import {
  MasterAutoInput, MasterDropzone, MasterField, MasterFieldSkeleton, MasterFileRow, MasterFormGrid, MasterIcon, MasterIconButton, MasterInput, MasterPopup, MasterPopupButton,
  MasterPopupCard, MasterPopupNote, MasterRequiredMark, MasterSelectField,
} from '../../../../../components/master-kit';
import AttachPicker from '../../../../../components/attach-picker/AttachPicker';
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

const LIABILITY: Option[] = [{ value: 'Seller', label: 'Seller' }, { value: 'Buyer', label: 'Buyer (Customer)' }, { value: 'Shared Liability', label: 'Shared Liability' }];
const COLD_CHAIN: Option[] = [{ value: 'yes', label: 'Yes — Temperature controlled' }, { value: 'no', label: 'No — Ambient' }];
const MODES: Option[] = [{ value: 'Air', label: 'By Air' }, { value: 'Water', label: 'By Sea' }, { value: 'By Road', label: 'By Road' }, { value: 'Train', label: 'By Train' }];
const labelIn = (options: Option[], value?: string | null) => options.find(o => o.value === value)?.label ?? value;
export const liabilityLabel = (v?: string | null) => labelIn(LIABILITY, v);
export const coldChainLabel = (on: boolean) => labelIn(COLD_CHAIN, on ? 'yes' : 'no');
export const modeLabel = (v?: string | null) => labelIn(MODES, v);

const FILE_TYPES = ['jpg', 'jpeg', 'png', 'webp', 'pdf'];
const MAX_FILE = 2 * 1024 * 1024;
const MAX_REMARKS = 250;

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
const fileSize = (bytes: number) => (bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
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
  const fileUrl = useMemo(() => (file ? URL.createObjectURL(file) : ''), [file]);
  useEffect(() => () => { if (fileUrl) URL.revokeObjectURL(fileUrl); }, [fileUrl]);
  const [attachOpen, setAttachOpen] = useState(false);
  const closeAttach = useCallback(() => setAttachOpen(false), []);
  const dropRef = useRef<HTMLButtonElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({});
  const [saving, setSaving] = useState(false);
  const [code, setCode] = useState('');
  const [unloadPorts, setUnloadPorts] = useState<Option[]>([]);

  const clear = (k: Key) => setErrors(p => (p[k] ? { ...p, [k]: undefined } : p));
  const put = (k: keyof Form) => (v: unknown) => { setF(p => ({ ...p, [k]: String(v ?? '') })); clear(k); };

  useEffect(() => {
    let live = true;
    api.get<{ status: boolean; code: string }>('/sales/shipment-orders/next-code', { params: { lead_id: leadId ?? undefined, proforma_invoice_id: context.piId ?? undefined } })
      .then(({ data }) => { if (live) setCode(data.code || '—'); })
      .catch(() => { if (live) setCode('—'); });
    return () => { live = false; };
  }, [leadId, context.piId]);

  useEffect(() => {
    if (domestic) return;
    let live = true;
    api.get<{ code?: string | null; name?: string | null; status?: string | null }[] | { data?: { code?: string | null; name?: string | null; status?: string | null }[] }>('/master/port_of_discharge')
      .then(({ data }) => {
        const rows = Array.isArray(data) ? data : data?.data ?? [];
        // Only active ports are offered; a port already on the PI stays selectable (withCurrent).
        const labels = [...new Set(rows.filter(p => String(p.status ?? 'Active').toLowerCase() === 'active').map(p => [p.code, p.name].filter(Boolean).join(' – ')).filter(Boolean))];
        if (live) setUnloadPorts(labels.map(label => ({ value: label, label })));
      })
      .catch((err: any) => { if (live && err?.response?.status !== 403) toast.error('Ports not loaded', 'Could not load the ports of unloading. Reopen the form to try again.'); });
    return () => { live = false; };
  }, [domestic]); // eslint-disable-line react-hooks/exhaustive-deps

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
    if (domestic && !/^\d{6}$/.test(f.zip.trim())) e.zip = 'Enter a valid 6-digit PIN code';
    if (!e.zip && !domestic && f.zip.trim().length > 12) e.zip = 'Must be 12 characters or fewer';
    if (!f.cost || !Number.isFinite(Number(f.cost)) || Number(f.cost) <= 0) e.cost = 'Positive number required';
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
  const auto = (label: string, value?: string | null, note?: string | null) => (
    <MasterField label={label}><MasterAutoInput value={value || '—'} note={(value && note) || undefined} label={label} /></MasterField>
  );
  const download = () => {
    const a = document.createElement('a');
    a.href = fileUrl;
    a.download = file?.name ?? '';
    a.click();
  };

  return (
    <MasterPopup size="form" formHeader className="so-shp" width={920} busy={saving} onClose={onClose} icon={TRUCK(22)}
      title={`Create ${domestic ? 'Domestic' : 'International'} Shipment ID${code && code !== '—' ? ` · ${code}` : ''}`}
      sub={`${join(context.piCode, context.customerName)} — shipping & logistics details for the order hand-over.`}
      footerStart={<MasterPopupNote icon={MasterIcon.info(13)}><span>Fields marked <MasterRequiredMark /> are required</span></MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={saving} disabled={masters.loading} onClick={() => void submit()}>{!saving && MasterIcon.check(14, 2.6)}{saving ? 'Creating…' : 'Create Shipment ID'}</MasterPopupButton>
      </>}>
      <MasterPopupCard icon={MasterIcon.file(13)} title="Shipment Reference" sub="Fetched from the opportunity and proforma invoice — locked">
        <MasterFormGrid cols={3}>
          {auto('Shipment ID', code || 'Loading…')}
          {auto('Proforma Invoice', context.piCode, day(context.piDate))}
          {auto('Opportunity', context.oppCode)}
          {auto('Customer', context.customerName, context.customerCode)}
          {auto('Consignee', context.consigneeName, context.consigneeCode)}
          {auto('Currency', currency)}
        </MasterFormGrid>
      </MasterPopupCard>

      <MasterPopupCard icon={TRUCK(13)} title="Shipping & Logistics Details" sub={domestic ? 'Domestic shipment · dispatch & delivery' : 'International shipment · freight, ports & destination'}>
        <MasterFormGrid cols={3}>
          {masters.loading ? Array.from({ length: domestic ? 8 : 11 }, (_, i) => <MasterFieldSkeleton key={i} />) : (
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
                  {select('pou', unloadPorts)}
                  {text('dest', 'City, Country')}
                  {select('origin', masters.countries, false)}
                </>
              )}
              <div className="so-shp-rem">
                <MasterField label={LABELS.remarks} error={errors.remarks} fieldKey="shp_remarks">
                  <MasterInput maxLength={MAX_REMARKS} value={f.remarks} placeholder="Add remarks (optional)" onChange={e => put('remarks')(e.target.value)} />
                </MasterField>
              </div>
            </>
          )}
        </MasterFormGrid>
      </MasterPopupCard>

      <MasterPopupCard icon={MasterIcon.clip(13)} title="Attachment" sub="Optional supporting shipping document">
        <MasterField label="" error={errors.file} fieldKey="shp_file" className="so-shp-file">
          {file
            ? <div ref={rowRef} tabIndex={-1}><MasterFileRow name={file.name} meta={`${fileSize(file.size)} · ready to attach`} actions={<>
              <MasterIconButton size="md" icon={MasterIcon.eye(14)} label="View" href={fileUrl} />
              <MasterIconButton size="md" icon={MasterIcon.download(14)} label="Download" onClick={download} />
              <MasterIconButton size="md" icon={MasterIcon.replace(14)} label="Re-upload" onClick={() => setAttachOpen(o => !o)} />
              <MasterIconButton size="md" red icon={MasterIcon.trash(14)} label="Delete" onClick={() => pick(null)} />
            </>} /></div>
            : <MasterDropzone browse menu={{ ref: dropRef, open: attachOpen, onToggle: () => setAttachOpen(o => !o) }} multiple={false} accept={FILE_TYPES} title="Click to upload or drag & drop" sub="PDF, JPG, PNG, WEBP · Max 2 MB · Packing list, invoice or shipping docs" onFiles={l => pick(l[0])} />}
          <AttachPicker anchorRef={file ? rowRef : dropRef} open={attachOpen} onClose={closeAttach} accept={FILE_TYPES.map(t => `.${t}`).join(',')} onFile={pick} zIndex={1200}
            camera={{ title: 'Shipment attachment', subject: context.oppCode, namePrefix: 'shipment' }} />
        </MasterField>
      </MasterPopupCard>
    </MasterPopup>
  );
}
