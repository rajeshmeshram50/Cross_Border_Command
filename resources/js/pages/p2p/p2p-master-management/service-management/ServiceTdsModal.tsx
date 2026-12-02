import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useToast } from '../../../../contexts/ToastContext';
import { MasterSelect } from '../../../../components/ui/MasterSelect';
import '../product-management/product-form.css';
import './service-management.css';
import './service-form.css';

export const TDS_SECTIONS: { sec: string; name: string; rates: number[]; note: string }[] = [
  { sec: '194C', name: 'Payment to Contractors', rates: [1, 2], note: '1% Individual / HUF · 2% Others' },
  { sec: '194J', name: 'Fees for Professional / Technical Services', rates: [2, 10], note: '2% Technical services · 10% Professional fees' },
  { sec: '194I', name: 'Rent', rates: [2, 10], note: '2% Plant & machinery · 10% Land, building & furniture' },
  { sec: '194H', name: 'Commission or Brokerage', rates: [2], note: '2%' },
  { sec: '194Q', name: 'Purchase of Goods', rates: [0.1], note: '0.1% above ₹50 lakh' },
  { sec: '195', name: 'Payment to Non-Residents', rates: [10, 20], note: 'As per DTAA / Income Tax Act' },
];
const ALL_RATES = [0.1, 1, 2, 5, 10, 20];

export default function ServiceTdsModal({
  serviceName, code, section, pct, onMap, onClear, onClose,
}: {
  serviceName?: string;
  code?: string;
  section?: string;
  pct?: number;
  onMap: (section: string | undefined, pct: number) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const [sec, setSec] = useState(section ?? '');
  const [rate, setRate] = useState(pct != null ? String(pct) : '');
  const [rateErr, setRateErr] = useState(false);
  const mapped = pct != null;
  const def = TDS_SECTIONS.find(t => t.sec === sec);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const secOptions = useMemo(() => TDS_SECTIONS.map(t => ({ value: t.sec, label: t.name, code: `Sec ${t.sec}` })), []);
  const rateOptions = useMemo(() => {
    const list = def ? [...def.rates] : [...ALL_RATES];
    const cur = rate === '' ? NaN : Number(rate);
    if (Number.isFinite(cur) && !list.includes(cur)) list.push(cur);
    return list.sort((a, b) => a - b).map(r => ({ value: String(r), label: `${r}%` }));
  }, [def, rate]);

  const pickSection = (v: string) => {
    setSec(v);
    const d = TDS_SECTIONS.find(t => t.sec === v);
    setRate(d ? (d.rates.length === 1 ? String(d.rates[0]) : (d.rates.includes(Number(rate)) ? rate : '')) : rate);
    setRateErr(false);
  };

  const map = () => {
    if (rate === '') { setRateErr(true); return; }
    const n = Number(rate);
    onMap(sec || undefined, n);
    toast.success('TDS mapped', `TDS ${n}%${sec ? ` (Sec ${sec})` : ''} mapped to this service.`);
    onClose();
  };
  const clear = () => {
    onClear();
    toast.success('TDS removed', 'TDS removed from this service.');
    onClose();
  };

  const ico = (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="15" y1="12" x2="9" y2="18" /></svg>
  );
  const x = (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
  );

  return createPortal((
    <div className="apm-gst-overlay svs-teal svf-gst svf-tds" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="apm-gst-modal" role="dialog" aria-modal="true" aria-label="Map TDS (%)">
        <div className="apm-gst-head">
          <div className="apm-gst-head-ico">{ico}</div>
          <div className="apm-gst-head-txt">
            <div className="apm-gst-title">Map TDS (%){code ? ` · ${code}` : ''}</div>
            <div className="apm-gst-sub">{serviceName ? `${serviceName} — map` : 'Map'} the TDS to deduct on payments for this service. Optional.</div>
          </div>
          <button type="button" className="apm-gst-close" onClick={onClose} aria-label="Close">{x}</button>
        </div>
        <div className="apm-gst-body">
          {mapped && (
            <div className="svf-tds-cur">Mapped · {section ? `Sec ${section} · ` : ''}{pct}%</div>
          )}
          <div className="svf-tds-grid">
            <div>
              <span className="apm-gst-label">TDS Section</span>
              <MasterSelect value={sec} onChange={pickSection} options={secOptions} allowDeselect
                placeholder="Select TDS Section" searchPlaceholder="Search section or name" />
            </div>
            <div className={rateErr ? 'svf-tds-err' : undefined}>
              <span className="apm-gst-label">TDS % <i className="svf-req">*</i></span>
              <MasterSelect value={rate} onChange={v => { setRate(v); setRateErr(false); }} options={rateOptions}
                placeholder="Select TDS %" invalid={rateErr} searchable={false} />
              {rateErr && <div className="svf-tds-errmsg">Select a TDS %</div>}
            </div>
          </div>
          <div className="apm-gst-hint svf-tds-note">
            {def ? <><b>Sec {def.sec}</b> · {def.note}</> : 'TDS is optional. Pick a section to see its standard rates, or choose a TDS % directly.'}
          </div>
        </div>
        <div className="apm-gst-foot">
          {mapped && (
            <button type="button" className="apm-btn-ghost svf-tds-clear" onClick={clear}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /></svg>
              Remove TDS
            </button>
          )}
          <button type="button" className="apm-btn-ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="apm-btn-primary" onClick={map}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
            Map TDS
          </button>
        </div>
      </div>
    </div>
  ), document.body);
}
