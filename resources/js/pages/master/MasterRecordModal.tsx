import { useState } from 'react';
import api from '../../api';
import { useToast } from '../../contexts/ToastContext';
import { getMasterConfig, masterEndpoint, type FieldDef } from './masterConfigs';
import { MasterFormStyles } from './masterFormKit';
import { MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote, MasterFormGrid, MasterIcon } from '../../components/master-kit';
import { renderField } from './MasterPage';

const SKIP_CAPITALIZE = new Set([
  'code', 'iso_code', 'state_code', 'short_code', 'hsn_code',
  'gstin', 'pan', 'tan', 'cin', 'iec', 'ifsc_code', 'swift_code', 'ad_code',
  'email', 'website', 'url', 'domain', 'phone', 'mobile', 'whatsapp',
  'pincode', 'postal_code', 'zip',
]);
const capitalizeFirst = (s: string): string => {
  if (!s) return s;
  const idx = s.search(/[a-zA-Z]/);
  return idx === -1 ? s : s.slice(0, idx) + s[idx].toUpperCase() + s.slice(idx + 1);
};

export function MasterRecordModal({
  slug,
  onClose,
  onSaved,
  defaults,
  zIndex = 1200,
  className,
}: {
  slug: string;
  onClose: () => void;
  onSaved: (row: Record<string, unknown>) => void;
  defaults?: Record<string, string>;
  /** Kept for callers; every variant is the master kit popup now. */
  variant?: 'teal';
  /** Raise it when opened over a form that sits above the default modal layer (the Customer form is 10000). */
  zIndex?: number;
  /** Extra class on the popup box, for a caller's own sizing. */
  className?: string;
}) {
  const cfg = getMasterConfig(slug);
  const toast = useToast();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [radioValues, setRadioValues] = useState<Record<string, string>>(() => ({ ...(defaults ?? {}) }));
  const [saving, setSaving] = useState(false);

  if (!cfg) return null;
  const firstOpt = (name: string): string => {
    const src = cfg.fields.find(ff => ff.n === name);
    const o = src?.opts?.[0];
    return o == null ? '' : String(typeof o === 'string' ? o : o.value);
  };
  const isShown = (f: FieldDef): boolean => {
    if (!f.showWhen) return true;
    const cur = String(radioValues[f.showWhen.field] ?? defaults?.[f.showWhen.field] ?? firstOpt(f.showWhen.field));
    const need = Array.isArray(f.showWhen.equals) ? f.showWhen.equals.map(String) : [String(f.showWhen.equals)];
    return need.includes(cur);
  };
  const shownFields = cfg.fields.filter(isShown);
  const singular = cfg.titleSingular || cfg.title;
  const clearFieldError = (name: string) =>
    setFieldErrors(prev => { if (!prev[name]) return prev; const n = { ...prev }; delete n[name]; return n; });

  const handleSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);

    const errs: Record<string, string> = {};
    for (const f of shownFields) {
      if (f.sec || !f.n || f.t === 'sublist' || f.t === 'file' || f.auto) continue;
      if (f.r && String(fd.get(f.n) ?? '').trim() === '') errs[f.n] = `${f.l} is required`;
    }
    if (Object.keys(errs).length) {
      setFieldErrors(errs);
      toast.error('Validation Error', `${Object.keys(errs).length} field(s) need attention`);
      return;
    }
    setFieldErrors({});

    const payload: Record<string, unknown> = {};
    for (const f of cfg.fields as FieldDef[]) {
      if (f.sec || !f.n || f.t === 'sublist' || f.t === 'file' || f.auto) continue;
      if (!isShown(f)) { payload[f.n] = null; continue; }
      const raw = fd.get(f.n);
      if (f.t === 'number') {
        payload[f.n] = raw == null || raw === '' ? null : Number(raw);
      } else {
        let s = String(raw ?? '').trim();
        if (s !== '' && (f.t === 'text' || f.t === 'textarea') && !SKIP_CAPITALIZE.has(f.n)) s = capitalizeFirst(s);
        payload[f.n] = s === '' ? null : s;
      }
    }

    setSaving(true);
    try {
      const res = await api.post<{ data?: Record<string, unknown> }>(masterEndpoint(cfg), payload);
      toast.success('Saved', `${singular} added`);
      onSaved(res.data?.data ?? (res.data as Record<string, unknown>));
    } catch (err: unknown) {
      const e2 = err as { response?: { data?: { message?: string; errors?: Record<string, string[]> } } };
      const apiErrs = e2?.response?.data?.errors;
      if (apiErrs) {
        const flat: Record<string, string> = {};
        Object.entries(apiErrs).forEach(([k, v]) => { if (v?.[0]) flat[k] = v[0]; });
        setFieldErrors(flat);
      }
      toast.error('Save failed', e2?.response?.data?.message || `Could not add ${singular}`);
    } finally {
      setSaving(false);
    }
  };

  const fields = shownFields.map((f, i) =>
    renderField(f, i, defaults ?? null, false, {}, () => 'name', fieldErrors, clearFieldError, 12, [], {}, () => {}, {}, radioValues, (name, value) => setRadioValues(prev => ({ ...prev, [name]: value }))),
  );

  const formId = `mrm-form-${cfg.slug}`;
  return (
    <>
      <MasterFormStyles />
      <MasterPopup
        size="narrow"
        width={620}
        className={className}
        zIndex={zIndex}
        icon={<i className={cfg.icon} />}
        title={`Add ${singular}`}
        sub={`Fill in the details to register a new ${singular.toLowerCase()}`}
        busy={saving}
        onClose={onClose}
        footerStart={<MasterPopupNote icon={MasterIcon.info()}>Fields marked * are required</MasterPopupNote>}
        footer={<>
          <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
          <MasterPopupButton primary type="submit" form={formId} busy={saving}>
            {!saving && MasterIcon.check(13, 2.6)}{saving ? 'Saving…' : `Save ${singular}`}
          </MasterPopupButton>
        </>}
      >
        <form id={formId} className="mk-pop-form" onSubmit={handleSave} noValidate>
          <MasterPopupCard icon={<i className={cfg.icon} />} title={`${singular} Details`}>
            <MasterFormGrid cols={1}>{fields}</MasterFormGrid>
          </MasterPopupCard>
        </form>
      </MasterPopup>
    </>
  );
}
