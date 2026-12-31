import { useState, type ReactNode } from 'react';
import { MasterIcon, MasterPopup, MasterPopupButton, MasterPopupNote, MasterPicker, MkClip } from '../../../components/master-kit';
import './ctcEsign.css';

/* ─────────────────────────────────────────────────────────────────────────
 * Select Signatories — opened from the e-Signature Request's Send for
 * Signature: one contact person per counterparty receives the e-sign link.
 * ───────────────────────────────────────────────────────────────────────── */

export type CtcSignContact = { name: string; title?: string; email?: string; phone?: string; primary?: boolean };
export type CtcSignatoryParty = { key: string; name: string; role: string; code?: string; contacts: CtcSignContact[] };

/** Other wording for an email popup, e.g. a price quotation sent to a customer contact. */
export type CtcPickerCopy = { sub: string; section: string; sectionSub: string; note: string; empty: string; tag?: string; menuClass?: string; cardClass?: string };

type Props = {
  code: string;
  title: string;
  /** Agreement type, shown after the title in the subtitle. */
  typeName?: string;
  parties: CtcSignatoryParty[];
  /** Pre-selected contact index per party key. */
  initial?: Record<string, number>;
  busy?: boolean;
  email?: boolean;
  copy?: CtcPickerCopy;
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
  check: svg(<polyline points="20 6 9 17 4 12" />, 3),
  info: svg(<><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></>),
  file: svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></>),
  send: svg(<><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></>),
};
const ini = (s: string) => String(s || '').trim().split(/\s+/).map(w => w[0] || '').join('').slice(0, 2).toUpperCase() || '—';
const cpCode = (p: CtcSignatoryParty, j: number) => `${p.code || 'CP'}-CP${j + 1}`;

const Meta = ({ c }: { c: CtcSignContact }) => (
  <span className="esp-meta">
    <span>{I.brief}{c.title || 'Authorised Signatory'}</span><i />
    <span title={c.email || undefined}>{I.mail}{c.email || '—'}</span>
    {c.phone && <><i /><span>{I.phone}{c.phone}</span></>}
  </span>
);

export default function CtcSignatoryPicker({ code, title, typeName, parties, initial, busy, email, copy, zIndex = 9100, onClose, onSend }: Props) {
  const [sel, setSel] = useState<Record<string, number>>(() => {
    const out: Record<string, number> = { ...(initial ?? {}) };
    parties.forEach(p => { if (out[p.key] === undefined && p.contacts.length === 1) out[p.key] = 0; });
    return out;
  });
  const [err, setErr] = useState(false);
  const pick = (key: string, j: number) => setSel(s => ({ ...s, [key]: j }));
  const codeOf = (p: CtcSignatoryParty, j: number) => (copy && !p.code ? undefined : cpCode(p, j));
  const chosen = parties.filter(p => sel[p.key] !== undefined && p.contacts[sel[p.key]]);
  const all = chosen.length === parties.length;
  const noEmail = chosen.filter(p => !p.contacts[sel[p.key]].email);

  const go = () => {
    if (busy) return;
    if (!all || noEmail.length) { setErr(true); return; }
    onSend(Object.fromEntries(parties.map(p => [p.key, p.contacts[sel[p.key]]])));
  };

  return (
    <MasterPopup formHeader width={parties.length > 1 ? 1040 : 640} zIndex={zIndex} busy={busy} className="ctc-pop esp"
      icon={email ? I.mail : I.user} title={`${email ? 'Select Contact Person' : 'Select Signatories'} · ${code}`}
      sub={copy ? copy.sub : <>{email ? 'Choose who receives the email for' : 'Choose one contact person per counterparty for'} <MkClip text={title || 'this contract'} max={40} />{typeName ? <> · <MkClip text={typeName} max={30} /></> : null}</>}
      onClose={onClose}
      footerStart={<MasterPopupNote icon={copy && MasterIcon.info(13)}><span className="esp-note">{copy ? copy.note : <>{all ? I.check : I.info}{chosen.length} of {parties.length} counterpart{parties.length === 1 ? 'y' : 'ies'} · {email ? 'recipient' : 'signatory'} selected</>}</span></MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose} disabled={busy}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={busy} onClick={go} className={all ? undefined : 'is-off'}>{!busy && (email && !copy ? I.mail : I.send)}{email ? 'Send Email' : 'Send for Signature'}</MasterPopupButton>
      </>}>
      <div className={copy?.cardClass ? `esp-card ${copy.cardClass}` : 'esp-card'}>
        <div className="esp-sec">
          <span className="esp-sec__ic">{I.user}</span>
          <div><b>{copy ? copy.section : email ? 'Email Recipient' : 'Counterparty Signatories'}</b><small>{copy ? copy.sectionSub : <>{parties.length} counterpart{parties.length === 1 ? 'y' : 'ies'} · select one contact person each to receive the {email ? 'email' : 'e-sign link'}</>}</small></div>
        </div>

        <div className={`esp-fg${parties.length > 1 ? ' is-two' : ''}`}>
          {parties.map(p => {
            const j = sel[p.key];
            const c = j !== undefined ? p.contacts[j] : undefined;
            const bad = err && (!c || !c.email);
            return (
              <div key={p.key} className={`esp-f${bad ? ' is-err' : ''}`}>
                <label>{p.name} · {p.role} <i>*</i></label>
                <MasterPicker single snug flat softCode showIcon chipIcon={copy && c ? ini(c.name) : I.user} noun="contact person" menuClassName={copy?.menuClass ? `esp-pick-menu ${copy.menuClass}` : 'esp-pick-menu'}
                  options={p.contacts.map((ct, k) => ({
                    value: String(k), title: ct.name, initials: ini(ct.name), code: codeOf(p, k),
                    sub: [ct.title || 'Authorised Signatory', ct.email].filter(Boolean).join(' · '),
                    meta: [{ icon: I.brief, text: ct.title || 'Authorised Signatory' }, { icon: I.mail, text: ct.email || '—' }, ...(ct.phone ? [{ icon: I.phone, text: ct.phone }] : [])],
                    keywords: [ct.email, ct.phone, ct.title].filter(Boolean).join(' '),
                  }))}
                  selected={j !== undefined ? [String(j)] : []}
                  onChange={v => { if (v[0] !== undefined) pick(p.key, Number(v[0])); }}
                  disabled={!p.contacts.length}
                  placeholder={p.contacts.length ? 'Select contact person' : 'No contact person in the master'}
                  groupTitle="Contact Persons" groupIcon={I.user} searchPlaceholder="Search by name, designation, email or phone…" />
                {bad && <span className="esp-err">{c && !c.email ? 'This contact has no email — pick another' : 'Select a contact person'}</span>}
              </div>
            );
          })}
        </div>

        <div className="esp-prev">
          {chosen.length ? <>
            {!copy && <div className="esp-prev__hd">{chosen.length} of {parties.length} {email ? 'recipient' : `signator${parties.length === 1 ? 'y' : 'ies'}`} selected</div>}
            <div className="esp-sel">
              {chosen.map(p => {
                const jj = sel[p.key], c = p.contacts[jj];
                return (
                  <div key={p.key} className="esp-row">
                    <span className="esp-av">{ini(c.name)}</span>
                    <div className="esp-row__b">
                      <div className="esp-row__t">{!copy && <span className="esp-code">{cpCode(p, jj)}</span>}<b>{c.name}</b></div>
                      {copy ? <>
                        <small className="esp-row__s">{[c.title, p.name].filter(Boolean).join(' · ')}</small>
                        <span className="esp-meta">
                          {c.email ? <span>{I.mail}{c.email}</span> : <span className="is-warn">{I.info}No email on record for this contact</span>}
                          {c.phone && <span>{I.phone}{c.phone}</span>}
                        </span>
                      </> : <Meta c={c} />}
                    </div>
                    <span className="esp-for" title={copy?.tag ?? p.name}>{copy?.tag && I.file}{copy?.tag ?? p.name}</span>
                  </div>
                );
              })}
            </div>
          </> : (
            <div className="esp-empty">{I.user}<span>{copy ? copy.empty : 'Select a contact person for each counterparty to see their details here.'}</span></div>
          )}
        </div>
      </div>

    </MasterPopup>
  );
}
