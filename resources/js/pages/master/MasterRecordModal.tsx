import { useState } from 'react';
import { Modal, ModalBody, ModalFooter, Form, Row, Button, Spinner } from 'reactstrap';
import api from '../../api';
import { useToast } from '../../contexts/ToastContext';
import { getMasterConfig, masterEndpoint, type FieldDef } from './masterConfigs';
import { MasterFormStyles, MasterSavingLock } from './masterFormKit';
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
  variant,
  zIndex = 1200,
  className,
}: {
  slug: string;
  onClose: () => void;
  onSaved: (row: Record<string, unknown>) => void;
  defaults?: Record<string, string>;
  /** 'teal': the Master page's own Add form (same header, card and footer).
      The caller loads its styles (master.css, warehouse-master.css,
      p2p-common.css). Omitted, the form keeps its original look. */
  variant?: 'teal';
  /** Raise it when opened over a form that sits above the default modal layer (the Customer form is 10000). */
  zIndex?: number;
  /** Extra class on the modal wrapper, for a caller's own sizing. */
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

  if (variant === 'teal') {
    return (
      <>
        <MasterFormStyles />
        <Modal
          isOpen
          toggle={() => { /* explicit Cancel only */ }}
          centered
          modalClassName={`master-modal mp-tealf${className ? ` ${className}` : ''}`}
          contentClassName="whm-addmdl mp-tealf-content"
          backdropClassName="mp-tealf-backdrop"
          backdrop="static"
          keyboard={false}
          zIndex={zIndex}
        >
          <div className="spi-mdl-head">
            <div className="spi-mdl-head-left">
              <div className="spi-mdl-head-ico"><i className={cfg.icon} style={{ fontSize: 20 }} /></div>
              <div className="min-w-0">
                <div className="spi-mdl-title">Add {singular}</div>
                <div className="spi-mdl-sub">Fill in the details to register a new {singular.toLowerCase()}</div>
              </div>
            </div>
            <button type="button" className="spi-mdl-x" onClick={onClose} disabled={saving} aria-label="Close">
              <i className="ri-close-line" style={{ fontSize: 18 }} />
            </button>
          </div>
          <Form onSubmit={handleSave} noValidate>
            <ModalBody className="mp-tealf-body">
              <fieldset disabled={saving} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
                <div className="whm-card">
                  <Row className="g-2">{fields}</Row>
                </div>
              </fieldset>
            </ModalBody>
            <div className="spi-mdl-foot">
              <span className="whm-footnote"><i className="ri-information-line" style={{ fontSize: 15, color: '#0891b2' }} /> Fields marked * are required</span>
              <div className="spi-mdl-foot-btns">
                <button type="button" className="spi-mdl-cancel" disabled={saving} onClick={onClose}>Cancel</button>
                <button type="submit" className="spi-mdl-confirm" disabled={saving} aria-busy={saving || undefined}>
                  {saving ? <span className="spi-mdl-spin" aria-hidden /> : <i className="ri-check-line" style={{ fontSize: 16 }} />}
                  {saving ? 'Saving...' : `Save ${singular}`}
                </button>
              </div>
            </div>
          </Form>
          {saving && <MasterSavingLock label={`Saving ${singular.toLowerCase()}…`} />}
        </Modal>
      </>
    );
  }

  return (
    <>
      <MasterFormStyles />
      <Modal
        isOpen
        toggle={() => {}}
        centered
        modalClassName="master-modal"
        backdrop="static"
        keyboard={false}
        zIndex={zIndex}
      >
        <div
          className="position-relative overflow-hidden"
          style={{ background: 'linear-gradient(135deg, #2b3a85 0%, #405189 28%, #5562c4 55%, #6e7eee 78%, #8b6fe8 100%)', padding: '22px 24px' }}
        >
          <span aria-hidden style={{ position: 'absolute', top: -50, right: -30, width: 200, height: 200, borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,255,255,0.28) 0%, rgba(167,139,250,0.18) 35%, transparent 70%)', pointerEvents: 'none' }} />
          <span aria-hidden style={{ position: 'absolute', bottom: -50, left: -30, width: 160, height: 160, borderRadius: '50%', background: 'radial-gradient(circle, rgba(139,111,232,0.32) 0%, transparent 70%)', pointerEvents: 'none' }} />
          <div className="d-flex align-items-center gap-3 position-relative">
            <span className="d-inline-flex align-items-center justify-content-center rounded-3 flex-shrink-0" style={{ width: 44, height: 44, background: 'rgba(255,255,255,0.18)', border: '1px solid rgba(255,255,255,0.25)', backdropFilter: 'blur(6px)' }}>
              <i className={cfg.icon} style={{ color: '#fff', fontSize: 20 }} />
            </span>
            <div className="flex-grow-1 min-w-0">
              <h4 className="mb-0 fw-bold" style={{ color: '#fff', fontWeight: 800, letterSpacing: '0.01em' }}>Add {singular}</h4>
              <small style={{ color: 'rgba(255,255,255,0.82)', fontSize: 12 }}>Fill in the details to register a new {singular.toLowerCase()}</small>
            </div>
          </div>
        </div>

        <Form onSubmit={handleSave} noValidate>
          <ModalBody className="px-4 py-3">
            <Row className="g-2">{fields}</Row>
          </ModalBody>
          <ModalFooter className="px-4 py-3 d-flex align-items-center justify-content-end gap-2" style={{ borderTop: '1px solid var(--vz-border-color)' }}>
            <button type="button" className="master-modal-cancel" onClick={onClose} disabled={saving}>
              <i className="ri-close-line align-middle me-1" />Cancel
            </button>
            <Button type="submit" disabled={saving} className="master-modal-save waves-effect waves-light" style={{ fontSize: 14 }}>
              {saving ? (<><Spinner size="sm" /><span>Saving...</span></>) : (<><i className="ri-save-line" style={{ fontSize: 16 }} />Save {singular}</>)}
            </Button>
          </ModalFooter>
        </Form>
        {saving && <MasterSavingLock label={`Saving ${singular.toLowerCase()}…`} />}
      </Modal>
    </>
  );
}
