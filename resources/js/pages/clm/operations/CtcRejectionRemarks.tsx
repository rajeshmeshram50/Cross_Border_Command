import { type ReactNode } from 'react';
import CtcDrawer, { CtcDrawerTile } from './CtcDrawer';
import { inits } from './clmOpsData';
import { CtcClampQuote, IC } from './ctcListKit';
import { type CtcVersion } from './clmCtcModals';
import './ctc.css';

export type CtcRjApprover = { name?: string; status?: string; role?: string; desig?: string; dept?: string; department?: string; designation?: string; acted_at?: string; remark?: string };

export type CtcRejectionRemarksProps = {
  code: string;
  title: string;
  type?: string;
  version?: number;
  savedAt?: string;
  versions: CtcVersion[];
  approvers: CtcRjApprover[];
  rejectionReason?: string;
  /** 'decline' lists counterparty decline reasons per signing round instead of approver rejections. */
  mode?: 'reject' | 'decline';
  zIndex?: number;
  onClose: () => void;
};

type Remark = { round: number; no: number; sent: string; by: string; who: string; at: string; reason: string };

const svg = (d: ReactNode, w = 2.2) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const LAYERS = svg(<><polygon points="12 2 2 7 12 12 22 7 12 2" /><polyline points="2 17 12 22 22 17" /><polyline points="2 12 12 17 22 12" /></>);
const USER = svg(<><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>);
const SENT = svg(<><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></>, 2.3);
const QUOTE = svg(<><path d="M3 21c3 0 7-1 7-8V5c0-1.25-.76-2.02-2-2H4c-1.25 0-2 .75-2 1.97V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .01-1 1.03V20c0 1 0 1 1 1z" /><path d="M15 21c3 0 7-1 7-8V5c0-1.25-.76-2.02-2-2h-4c-1.25 0-2 .75-2 1.97V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z" /></>, 2);

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** "22 Dec 2026 12:34" / ISO → { day: 22/12/2026, time: 12:34 } */
const when = (s?: string) => {
  const raw = String(s ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) {
      const z = (n: number) => String(n).padStart(2, '0');
      return { day: `${z(d.getDate())}/${z(d.getMonth() + 1)}/${d.getFullYear()}`, time: `${z(d.getHours())}:${z(d.getMinutes())}` };
    }
  }
  const time = (raw.match(/\b(\d{1,2}:\d{2})/) || [])[1] ?? '';
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  const dmy = /^(\d{1,2})[\s/-]+([A-Za-z]{3,}|\d{1,2})[\s/-]+(\d{4})/.exec(raw);
  const mon = (m: string) => /^\d+$/.test(m) ? m.padStart(2, '0') : String(MONTHS.indexOf(m.slice(0, 3).toLowerCase()) + 1).padStart(2, '0');
  const day = iso ? `${iso[3]}/${iso[2]}/${iso[1]}` : dmy ? `${dmy[1].padStart(2, '0')}/${mon(dmy[2])}/${dmy[3]}` : raw;
  return { day: day || '—', time };
};
const stamp = (s?: string) => { const w = when(s); return w.time ? `${w.day} · ${w.time}` : w.day; };
const lc = (v?: string) => String(v ?? '').trim().toLowerCase();

export default function CtcRejectionRemarks(p: CtcRejectionRemarksProps) {
  const { code, title, approvers } = p;
  const dc = p.mode === 'decline';
  const T = dc
    ? { label: 'Declined contract reasons', eyebrow: 'Declined Contract Reasons Trail', icon: IC.fileX, tile: 'Decline Reasons', rounds: 'Signing Rounds', bad: 'declined', latest: 'Latest Decline', on: 'Declined on', node: 'S', round: 'Signing Round', st: 'Declined · signing round', what: 'signing round', who: 'Signer', revise: 'Use Edit & Resend for Approval to revise' }
    : { label: 'Rejection remarks', eyebrow: 'Rejection Remarks Trail', icon: IC.ban, tile: 'Rejection Remarks', rounds: 'Approval Rounds', bad: 'rejected', latest: 'Latest Rejection', on: 'Rejected on', node: 'R', round: 'Round', st: 'Rejected · round', what: 'approval round', who: 'Approver', revise: 'Use Edit & Resend for Internal Approval to revise' };

  /* Rounds: an approval round opens on each "Under Review" version and a "Rejected" version closes it;
     a signing round opens on each "Sent for Signing" version and a "Declined" version closes it. */
  const vs = [...p.versions].sort((a, b) => (a.v ?? 0) - (b.v ?? 0));
  const rounds: { no: number; sent: string; rejected: boolean }[] = [];
  const remarks: Remark[] = [];
  let drafts = 0;
  vs.forEach(v => {
    const st = lc(v.status);
    if (st === 'under review') drafts++;
    const opens = dc ? /sent for signing/.test(st) : (st === 'under review' || /sent for (internal )?approval/.test(st));
    if (opens) rounds.push({ no: Math.max(1, drafts), sent: v.date, rejected: false });
    if (dc ? !/^(declined|expired)$/.test(st) : st !== 'rejected') return;
    if (!rounds.length) rounds.push({ no: Math.max(1, drafts), sent: '', rejected: false });
    const r = rounds[rounds.length - 1];
    r.rejected = true;
    const label = String(v.label ?? '');
    const cut = label.indexOf(' — ');
    const head = cut >= 0 ? label.slice(0, cut) : label;
    const who = head.replace(/^(rejected|declined) by\s*/i, '').trim() || v.by || T.who;
    remarks.push({ round: rounds.length, no: r.no, sent: r.sent, by: v.by, who, at: v.date, reason: cut >= 0 ? label.slice(cut + 3).trim() : '' });
  });
  /* Nothing in the version trail yet — fall back to the people's own state. */
  if (!remarks.length) {
    approvers.filter(a => lc(a.status) === (dc ? 'declined' : 'rejected')).forEach(a => {
      if (!rounds.length) rounds.push({ no: p.version ?? 1, sent: '', rejected: true });
      const r = rounds[rounds.length - 1];
      remarks.push({ round: rounds.length, no: r.no, sent: r.sent, by: '', who: a.name || T.who, at: a.acted_at || '', reason: a.remark || p.rejectionReason || '' });
    });
  }
  remarks.reverse();
  const latest = remarks[0];
  const lastRound = rounds[rounds.length - 1];
  const awaiting = !!lastRound?.rejected;
  const people = (name: string) => approvers.find(a => lc(a.name) === lc(name));
  const rejectedRounds = rounds.filter(r => r.rejected).length;
  const allOk = approvers.length > 0 && approvers.every(a => lc(a.status) === (dc ? 'signed' : 'approved'));
  const st = awaiting ? { cls: 'is-x', txt: `${T.st} ${rounds.length}` } : allOk ? { cls: 'is-ok', txt: dc ? 'Fully signed' : 'Fully approved' } : rounds.length ? { cls: '', txt: `${dc ? 'Out for signing' : 'In review'} · round ${rounds.length}` } : null;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

  return (
    <CtcDrawer label={T.label} className="rjd" zIndex={p.zIndex} icon={T.icon} code={code} title={title} titleFirst
      eyebrow={T.eyebrow} meta={[p.type, p.version ? `V${p.version}` : ''].filter(Boolean).join(' · ') || undefined}
      state={st ? { cls: st.cls, text: st.txt } : null} cardsClassName="rjd-cards"
      cards={<>
        <CtcDrawerTile icon={T.icon} label={T.tile} value={`${remarks.length} total`} sub={remarks.length ? 'newest shown first' : 'none yet'} />
        <CtcDrawerTile icon={LAYERS} label={T.rounds} value={plural(rounds.length, 'round')} sub={`${rejectedRounds} ${T.bad} · ${rounds.length - rejectedRounds} clear`} />
        <CtcDrawerTile icon={USER} label={T.latest} value={(latest && people(latest.who)?.name) || latest?.who || '—'} sub={latest ? stamp(latest.at) : undefined} />
        <CtcDrawerTile icon={IC.doc} label="Current Version" value={p.version ? `Contract V${p.version}` : '—'} sub={p.savedAt ? `saved ${when(p.savedAt).day}` : undefined} hot />
      </>}
      footIcon={T.icon}
      footSub={awaiting ? T.revise : `${plural(remarks.length, dc ? 'reason' : 'remark')} across ${plural(rounds.length, T.what)}`}
      onClose={p.onClose}>
      <div className="ccd-body rjd-body">
        {remarks.length ? (
          <>
            <div className="rjd-list">
              {remarks.map((r, i) => {
                const a = people(r.who);
                const sub = [a?.desig || a?.designation || (dc ? '' : a?.role), a?.dept || a?.department].filter(Boolean).join(' · ');
                const at = when(r.at);
                const open = i === 0 && awaiting;
                return (
                  <div key={`${r.round}-${i}`} className={`rjd-it${i === 0 ? ' is-latest' : ''}`}>
                    <div className="rjd-rail"><span className="rjd-node"><b>{T.node}{r.round}</b></span></div>
                    <div className="rjd-c">
                      <div className="rjd-top">
                        <span className="rjd-rd">{T.round} {r.round} · Contract V{r.no}</span>
                        {r.sent && <span className="rjd-sent">{SENT}{dc ? 'Sent for signature' : 'Sent'} {stamp(r.sent)}</span>}
                        {i === 0 && <span className="rjd-pill"><i />Latest</span>}
                        <span className={`rjd-st${open ? ' is-x' : ''}`}><i />{open ? 'Awaiting revision' : 'Revised & resent'}</span>
                      </div>
                      <div className="rjd-hd">
                        <span className="rjd-av">{inits(a?.name || r.who)}<i>{IC.ban}</i></span>
                        <div className="rjd-who"><b>{a?.name || r.who}</b>{sub && <small>{sub}</small>}</div>
                        <div className="rjd-when">
                          <span className="rjd-when__ic">{IC.clock}</span>
                          <div><small>{T.on}</small><b>{at.day}{at.time && <em> · {at.time} hrs</em>}</b></div>
                        </div>
                      </div>
                      <div className="rjd-q"><span>{QUOTE}</span><CtcClampQuote className="rjd-q__t" quotes={false} text={r.reason || 'No remark was given.'} /></div>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="rjd-end"><span>Start of trail · {plural(rounds.length, T.what)}</span></div>
          </>
        ) : (
          <div className="ccd-empty">
            <div className="ccd-empty__ring"><span>{T.icon}</span></div>
            <span className="ccd-empty__pill"><i />{T.label}</span>
            <b>No {dc ? 'declined reasons' : 'rejection remarks'} yet</b>
            <small>{dc ? 'When a counterparty declines to sign, the reason appears here with its signing round.' : 'When an internal approver rejects this contract, the reason appears here with its approval round.'}</small>
          </div>
        )}
      </div>
    </CtcDrawer>
  );
}
