import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MasterPopup, MasterPopupButton, MasterPopupNote, MkClip } from '../../../components/master-kit';
import './ctcEsign.css';

/* ─────────────────────────────────────────────────────────────────────────
 * Select Signatories — opened from the e-Signature Request's Send for
 * Signature: one contact person per counterparty receives the e-sign link.
 * ───────────────────────────────────────────────────────────────────────── */

export type CtcSignContact = { name: string; title?: string; email?: string; phone?: string; primary?: boolean };
export type CtcSignatoryParty = { key: string; name: string; role: string; code?: string; contacts: CtcSignContact[] };

type Props = {
  code: string;
  title: string;
  /** Agreement type, shown after the title in the subtitle. */
  typeName?: string;
  parties: CtcSignatoryParty[];
  /** Pre-selected contact index per party key. */
  initial?: Record<string, number>;
  busy?: boolean;
  zIndex?: number;
  onClose: () => void;
  onSend: (picked: Record<string, CtcSignContact>) => void;
};

const svg = (d: ReactNode, w = 2.2) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const I = {
  user: svg(<><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>),
  brief: svg(<><rect x="2" y="7" width="20" height="14" rx="2" /><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" /></>),
  mail: svg(<><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m22 7-10 6L2 7" /></>),
  phone: svg(<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />),
  chev: svg(<polyline points="6 9 12 15 18 9" />, 2.4),
  search: svg(<><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></>),
  check: svg(<polyline points="20 6 9 17 4 12" />, 3),
  info: svg(<><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></>),
  send: svg(<><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></>),
};
const ini = (s: string) => String(s || '').trim().split(/\s+/).map(w => w[0] || '').join('').slice(0, 2).toUpperCase() || '—';
const cpCode = (p: CtcSignatoryParty, j: number) => `${p.code || 'CP'}-CP${j + 1}`;

const Meta = ({ c }: { c: CtcSignContact }) => (
  <span className="esp-meta">
    <span>{I.brief}{c.title || 'Authorised Signatory'}</span><i />
    <span>{I.mail}{c.email || '—'}</span>
    {c.phone && <><i /><span>{I.phone}{c.phone}</span></>}
  </span>
);

export default function CtcSignatoryPicker({ code, title, typeName, parties, initial, busy, zIndex = 9100, onClose, onSend }: Props) {
  const [sel, setSel] = useState<Record<string, number>>(() => {
    const out: Record<string, number> = { ...(initial ?? {}) };
    parties.forEach(p => { if (out[p.key] === undefined && p.contacts.length === 1) out[p.key] = 0; });
    return out;
  });
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [err, setErr] = useState(false);
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number; maxH: number } | null>(null);
  const trigRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const menuRef = useRef<HTMLDivElement | null>(null);

  const place = () => {
    const el = open ? trigRefs.current[open] : null;
    if (!el) { setPos(null); return; }
    const r = el.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 16;
    const up = below < 300 && r.top > below;
    setPos(up
      ? { left: r.left, width: r.width, bottom: window.innerHeight - r.top + 6, maxH: Math.max(160, Math.min(340, r.top - 86)) }
      : { left: r.left, width: r.width, top: r.bottom + 6, maxH: Math.max(160, Math.min(340, below - 70)) });
  };
  useLayoutEffect(place, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || trigRefs.current[open]?.contains(t)) return;
      setOpen(null);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setOpen(null); } };
    const re = () => place();
    document.addEventListener('mousedown', off);
    window.addEventListener('keydown', esc, true);
    window.addEventListener('resize', re);
    return () => { document.removeEventListener('mousedown', off); window.removeEventListener('keydown', esc, true); window.removeEventListener('resize', re); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (key: string, j: number) => { setSel(s => ({ ...s, [key]: j })); setOpen(null); };
  const chosen = parties.filter(p => sel[p.key] !== undefined && p.contacts[sel[p.key]]);
  const all = chosen.length === parties.length;
  const noEmail = chosen.filter(p => !p.contacts[sel[p.key]].email);

  const go = () => {
    if (busy) return;
    if (!all || noEmail.length) { setErr(true); return; }
    onSend(Object.fromEntries(parties.map(p => [p.key, p.contacts[sel[p.key]]])));
  };

  const openParty = open ? parties.find(p => p.key === open) : undefined;
  const ql = q.trim().toLowerCase();
  const list = openParty ? openParty.contacts.map((c, j) => ({ c, j })).filter(({ c }) => !ql || [c.name, c.title, c.email, c.phone].join(' ').toLowerCase().includes(ql)) : [];

  return (
    <MasterPopup formHeader width={parties.length > 1 ? 1040 : 640} zIndex={zIndex} busy={busy} className="ctc-pop esp"
      icon={I.user} title={`Select Signatories · ${code}`}
      sub={<>Choose one contact person per counterparty for <MkClip text={title || 'this contract'} max={40} />{typeName ? <> · <MkClip text={typeName} max={30} /></> : null}</>}
      onClose={onClose}
      footerStart={<MasterPopupNote><span className="esp-note">{all ? I.check : I.info}{chosen.length} of {parties.length} counterpart{parties.length === 1 ? 'y' : 'ies'} · signatory selected</span></MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose} disabled={busy}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={busy} onClick={go} className={all ? undefined : 'is-off'}>{!busy && I.send}Send for Signature</MasterPopupButton>
      </>}>
      <div className="esp-card">
        <div className="esp-sec">
          <span className="esp-sec__ic">{I.user}</span>
          <div><b>Counterparty Signatories</b><small>{parties.length} counterpart{parties.length === 1 ? 'y' : 'ies'} · select one contact person each to receive the e-sign link</small></div>
        </div>

        <div className={`esp-fg${parties.length > 1 ? ' is-two' : ''}`}>
          {parties.map(p => {
            const j = sel[p.key];
            const c = j !== undefined ? p.contacts[j] : undefined;
            const bad = err && (!c || !c.email);
            return (
              <div key={p.key} className={`esp-f${bad ? ' is-err' : ''}`}>
                <label>{p.name} · {p.role} <i>*</i></label>
                <button type="button" ref={el => { trigRefs.current[p.key] = el; }} className={`esp-trig${open === p.key ? ' is-open' : ''}`}
                  disabled={!p.contacts.length} onClick={() => { setQ(''); setOpen(o => (o === p.key ? null : p.key)); }}>
                  {c
                    ? <span className="esp-val"><span className="esp-av">{ini(c.name)}</span><span className="esp-val__t"><b>{c.name}</b><small>{c.title || 'Authorised Signatory'}{c.email ? ` · ${c.email}` : ''}</small></span></span>
                    : <span className="esp-ph">{p.contacts.length ? 'Select contact person' : 'No contact person in the master'}</span>}
                  <span className="esp-chev">{I.chev}</span>
                </button>
                {bad && <span className="esp-err">{c && !c.email ? 'This contact has no email — pick another' : 'Select a contact person'}</span>}
              </div>
            );
          })}
        </div>

        <div className="esp-prev">
          {chosen.length ? <>
            <div className="esp-prev__hd">{chosen.length} of {parties.length} signator{parties.length === 1 ? 'y' : 'ies'} selected</div>
            <div className="esp-sel">
              {chosen.map(p => {
                const jj = sel[p.key], c = p.contacts[jj];
                return (
                  <div key={p.key} className="esp-row">
                    <span className="esp-av">{ini(c.name)}</span>
                    <div className="esp-row__b">
                      <div className="esp-row__t"><span className="esp-code">{cpCode(p, jj)}</span><b>{c.name}</b></div>
                      <Meta c={c} />
                    </div>
                    <span className="esp-for" title={p.name}>{p.name}</span>
                  </div>
                );
              })}
            </div>
          </> : (
            <div className="esp-empty">{I.user}<span>Select a contact person for each counterparty to see their details here.</span></div>
          )}
        </div>
      </div>

      {openParty && pos && createPortal(
        <div ref={menuRef} className="esp-menu" style={{ zIndex: zIndex + 100, left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom }}>
          <div className="esp-search">{I.search}<input autoFocus type="text" value={q} onChange={e => setQ(e.target.value)} placeholder="Search by name, designation, email or phone…" /></div>
          <div className="esp-list" style={{ maxHeight: pos.maxH }}>
            {list.length ? <>
              <div className="esp-gh">Contact Persons <em>{list.length}</em></div>
              {list.map(({ c, j }) => (
                <button type="button" key={j} className={`esp-opt${sel[openParty.key] === j ? ' is-on' : ''}`} onClick={() => pick(openParty.key, j)}>
                  <span className="esp-rd"><i /></span>
                  <span className="esp-av">{ini(c.name)}</span>
                  <span className="esp-opt__b">
                    <span className="esp-row__t"><span className="esp-code">{cpCode(openParty, j)}</span><b>{c.name}</b></span>
                    <Meta c={c} />
                  </span>
                </button>
              ))}
            </> : <div className="esp-none">No contact persons match “{q}”</div>}
          </div>
        </div>,
        document.body,
      )}
    </MasterPopup>
  );
}
