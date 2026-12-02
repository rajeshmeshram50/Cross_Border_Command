import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import Tooltip from '../../../../components/ui/Tooltip';
import '../product-management/product-form.css';
import './service-management.css';
import './service-form.css';
import { SavingLock } from './serviceLoading';

export interface GstRate { id: string; pct: number; label: string }

type Row = { id: number | string; percentage?: number | string | null; status?: string | null };

const toRate = (r: Row): GstRate | null => {
  const n = parseFloat(String(r.percentage ?? ''));
  if (!Number.isFinite(n)) return null;
  const pct = Number(n.toFixed(2));
  return { id: String(r.id), pct, label: `${pct}%` };
};

let rateCache: GstRate[] | null = null;

const errMsg = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message || fallback;

export default function ServiceGstModal({
  value, serviceName, code, onMap, onRemoved, onClose,
}: {
  value?: string;
  /** Shown in the subtitle ("<name> — select the GST percentage …"). */
  serviceName?: string;
  /** Service code, shown after the title when editing (e.g. "Map GST (%) · SVC-067"). */
  code?: string;
  onMap: (rate: GstRate) => void;
  onRemoved: (id: string) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const [rates, setRates] = useState<GstRate[]>(rateCache ?? []);
  const [loading, setLoading] = useState(!rateCache);
  const [pick, setPick] = useState(value ?? '');
  const [masterOpen, setMasterOpen] = useState(false);
  const [newRate, setNewRate] = useState('');
  const [busy, setBusy] = useState<false | 'add' | 'remove'>(false);

  useEffect(() => {
    let live = true;
    api.get<Row[]>('/master/gst_percentage', { params: { fields: 'id,percentage,status' } })
      .then(res => {
        const list = (Array.isArray(res.data) ? res.data : [])
          .filter(r => !r.status || String(r.status).toLowerCase() === 'active')
          .map(toRate)
          .filter((r): r is GstRate => r !== null);
        rateCache = list;
        if (live) setRates(list);
      })
      .catch(() => { if (live) toast.error('Could not load GST rates', 'Please try again.'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [toast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      if (masterOpen) setMasterOpen(false); else onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [masterOpen, onClose]);

  const sorted = useMemo(() => [...rates].sort((a, b) => a.pct - b.pct), [rates]);

  const mapped = value ? rates.find(r => r.id === value) ?? null : null;

  const sync = (next: GstRate[]) => { rateCache = next; setRates(next); };

  const addRate = async () => {
    const raw = newRate.trim();
    const num = Number(raw);
    if (!raw || isNaN(num) || num < 0 || num > 100) {
      toast.error('Invalid rate', 'Enter a GST % between 0 and 100');
      return;
    }
    if (rates.some(r => r.pct === Number(num.toFixed(2)))) {
      toast.error('Duplicate rate', `${num}% already exists`);
      return;
    }
    setBusy('add');
    try {
      const res = await api.post<Row>('/master/gst_percentage', { percentage: num, status: 'Active' });
      const added = toRate(res.data);
      if (added) {
        sync([...rates, added]);
        setPick(added.id);
      }
      setNewRate('');
      toast.success('Rate added', `${num}% added to the GST master`);
    } catch (e: unknown) {
      toast.error('Failed', errMsg(e, 'Could not add the GST rate.'));
    } finally {
      setBusy(false);
    }
  };

  const removeRate = async (id: string) => {
    setBusy('remove');
    try {
      await api.delete(`/master/gst_percentage/${id}`);
      sync(rates.filter(r => r.id !== id));
      if (pick === id) setPick('');
      onRemoved(id);
      toast.success('Rate removed', 'GST rate removed from the master');
    } catch (e: unknown) {
      toast.error('Failed', errMsg(e, 'Could not remove the GST rate.'));
    } finally {
      setBusy(false);
    }
  };

  const mapRate = () => {
    const rate = rates.find(r => r.id === pick);
    if (!rate) return;
    onMap(rate);
    toast.success('GST mapped', `GST ${rate.label} is mapped to this service.`);
    onClose();
  };

  const ico = (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="5" x2="5" y2="19" /><circle cx="6.5" cy="6.5" r="2.5" /><circle cx="17.5" cy="17.5" r="2.5" /></svg>
  );
  const x = (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
  );
  const plus = (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
  );

  return (
    <>
      {createPortal((
        <div className="apm-gst-overlay apm-mgst-ov">
          <div className="apm-mgst" role="dialog" aria-modal="true" aria-label="Map GST (%)">
            <div className="apm-mgst-hd">
              <div className="apm-mgst-hd-ico">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="5" x2="5" y2="19" /><circle cx="6.5" cy="6.5" r="2.5" /><circle cx="17.5" cy="17.5" r="2.5" /></svg>
              </div>
              <div className="apm-mgst-hd-mid">
                <div className="apm-mgst-title">Map GST (%){code ? ` · ${code}` : ''}</div>
                <div className="apm-mgst-sub">{serviceName ? `${serviceName} — select` : 'Select'} the GST percentage to map for this service.</div>
              </div>
              <button type="button" className="apm-mgst-x" onClick={onClose} aria-label="Close">{x}</button>
            </div>
            <div className="apm-mgst-bd">
              <div className="apm-mgst-card">
                <div className="apm-mgst-sec">
                  <span className="apm-mgst-sec-ico">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="5" x2="5" y2="19" /><circle cx="6.5" cy="6.5" r="2.5" /><circle cx="17.5" cy="17.5" r="2.5" /></svg>
                  </span>
                  <b>GST Details</b>
                  {mapped && <span className="apm-mgst-cur">Mapped · {mapped.label}</span>}
                </div>
                <div className="apm-mgst-f">
                  {/* A div, not a <label>: a label passes clicks anywhere on its row to the + button inside it. */}
                  <div className="apm-mgst-lbl">
                    GST % <i>*</i>
                    <Tooltip label="Add / manage GST % master">
                      <button type="button" className="apm-mgst-plus" onClick={() => setMasterOpen(true)} aria-label="Add / manage GST % master">
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
                      </button>
                    </Tooltip>
                  </div>
                  <GstRatePicker value={pick} onChange={setPick} rates={sorted} loading={loading} />
                </div>
              </div>
            </div>
            <div className="apm-mgst-ft">
              <button type="button" className="apm-mgst-btn apm-mgst-btn--g" onClick={onClose}>Cancel</button>
              <button type="button" className="apm-mgst-btn apm-mgst-btn--p" disabled={!pick} onClick={mapRate}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                Map GST
              </button>
            </div>
          </div>
        </div>
      ), document.body)}

      {masterOpen && createPortal((
        <div className="apm-gst-overlay apm-gst-overlay--master svs-teal svf-gst">
          <div className="apm-gst-modal svf-gst-master" role="dialog" aria-modal="true" aria-label="GST (%) Master" aria-busy={!!busy}>
            {busy && <SavingLock label={busy === 'add' ? 'Saving GST rate…' : 'Removing GST rate…'} />}
            <div className="apm-gst-head">
              <div className="apm-gst-head-ico">{ico}</div>
              <div className="apm-gst-head-txt">
                <div className="apm-gst-title">GST (%) Master</div>
                <div className="apm-gst-sub">Manage the GST percentage values available across products and services</div>
              </div>
              <button type="button" className="apm-gst-close" onClick={() => setMasterOpen(false)} disabled={!!busy} aria-label="Back to Map GST">{x}</button>
            </div>
            <div className="apm-gst-body">
              <div className="apm-gst-bar">
                <span className="apm-gst-count">{rates.length} rate{rates.length !== 1 ? 's' : ''} configured</span>
                <div className="apm-gst-add-wrap">
                  <input className="apm-input apm-gst-new" type="number" min="0" max="100" step="0.5" placeholder="e.g. 18"
                    value={newRate} onChange={(e) => setNewRate(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') void addRate(); }} />
                  <button type="button" className="apm-gst-addbtn" disabled={!!busy} onClick={() => { void addRate(); }}>
                    {plus} Add Rate
                  </button>
                </div>
              </div>
              {loading ? (
                <div className="apm-gst-empty">Loading GST rates…</div>
              ) : rates.length === 0 ? (
                <div className="apm-gst-empty">No GST rates yet. Add one above.</div>
              ) : (
                <div className="apm-gst-tablewrap">
                  <table className="apm-gst-table">
                    <thead><tr><th>Sr No</th><th>GST Rate</th><th aria-label="Remove" /></tr></thead>
                    <tbody>
                      {sorted.map((r, i) => (
                        <tr key={r.id}>
                          <td><span className="apm-sup-sr">{String(i + 1).padStart(2, '0')}</span></td>
                          <td className="apm-gst-rate">{r.label}</td>
                          <td>
                            <Tooltip label="Remove rate">
                              <button type="button" className="apm-sup-del" disabled={!!busy} onClick={() => { void removeRate(r.id); }}>×</button>
                            </Tooltip>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <div className="apm-gst-foot">
              <button type="button" className="apm-btn-primary" onClick={() => setMasterOpen(false)} disabled={!!busy}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6" /></svg>
                Back to Map GST
              </button>
            </div>
          </div>
        </div>
      ), document.body)}
    </>
  );
}

/** GST % picker (prototype #pfGstOv, same as the Product form): each row has a % tile, "GST 5%" with the
 *  CGST / SGST split, and the rate / IGST chips; the picked row is ticked. The menu is portalled and fixed
 *  under the field so the popup's rounded clip doesn't cut it off. */
function GstRatePicker(props: { value: string; onChange: (v: string) => void; rates: GstRate[]; loading?: boolean }) {
  const [open, setOpen] = useState(false);
  const [hl, setHl] = useState(-1);
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number } | null>(null);
  const trigRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const rows = useMemo(() => props.rates.map(r => {
    const n = r.pct;
    const pct = `${n}%`;
    const half = `${Math.round((n / 2) * 1000) / 1000}%`;
    return {
      value: r.id,
      name: `GST ${pct}`,
      chip: pct,
      sub: n ? `CGST ${half} + SGST ${half}` : 'Nil rated',
      tag: n ? `IGST ${pct}` : 'No GST charged',
    };
  }), [props.rates]);
  const selIdx = rows.findIndex(r => r.value === props.value);
  const sel = selIdx >= 0 ? rows[selIdx] : null;

  const place = useCallback(() => {
    const r = trigRef.current?.getBoundingClientRect();
    if (!r) return;
    const want = Math.min(278, rows.length * 58 + 28);
    const below = window.innerHeight - r.bottom - 12;
    setPos(below >= want || below >= r.top - 12
      ? { left: r.left, width: r.width, top: r.bottom + 6 }
      : { left: r.left, width: r.width, bottom: window.innerHeight - r.top + 6 });
  }, [rows.length]);

  useEffect(() => {
    if (!open) return;
    place();
    setHl(selIdx);
    const onDown = (e: MouseEvent) => {
      const tg = e.target as Node;
      if (!trigRef.current?.contains(tg) && !panelRef.current?.contains(tg)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, place, selIdx]);

  useEffect(() => {
    if (open && hl >= 0) panelRef.current?.querySelectorAll('.apm-gstp-opt')[hl]?.scrollIntoView({ block: 'nearest' });
  }, [open, hl]);

  const pick = (v: string) => { props.onChange(v); setOpen(false); trigRef.current?.focus(); };
  const onKey = (e: ReactKeyboardEvent) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(true); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setHl(h => Math.min(rows.length - 1, h + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHl(h => Math.max(0, h - 1)); }
    else if ((e.key === 'Enter' || e.key === ' ') && hl >= 0) { e.preventDefault(); pick(rows[hl].value); }
  };

  return (
    <>
      <button ref={trigRef} type="button" className={`apm-gstp-trig${open ? ' is-open' : ''}`} aria-haspopup="listbox" aria-expanded={open}
        disabled={props.loading} onClick={() => setOpen(v => !v)} onKeyDown={onKey}>
        {sel
          ? <><span className="apm-gstp-chip">{sel.chip}</span><span className="apm-gstp-val">{sel.name}</span></>
          : <span className="apm-gstp-ph">{props.loading ? 'Loading GST rates…' : 'Select GST %'}</span>}
        <i className="apm-gstp-chev" aria-hidden="true" />
      </button>
      {open && pos && createPortal(
        <div ref={panelRef} className="apm-gstp-panel" role="listbox" onKeyDown={onKey}
          style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom }}>
          <div className="apm-gstp-list">
            {rows.length === 0 && <div className="apm-gstp-empty">No GST rates yet — add one with the + button.</div>}
            {rows.map((r, i) => (
              <button key={r.value} type="button" role="option" aria-selected={r.value === props.value}
                className={`apm-gstp-opt${r.value === props.value ? ' is-on' : ''}${i === hl ? ' is-hl' : ''}`}
                onMouseEnter={() => setHl(i)} onClick={() => pick(r.value)}>
                <span className="apm-gstp-av" aria-hidden="true">%</span>
                <span className="apm-gstp-txt"><b>{r.name}</b><span>{r.sub}</span></span>
                <span className="apm-gstp-r"><span className="apm-gstp-chip">{r.chip}</span><span className="apm-gstp-tag">{r.tag}</span></span>
                <span className="apm-gstp-ck" aria-hidden="true">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                </span>
              </button>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
