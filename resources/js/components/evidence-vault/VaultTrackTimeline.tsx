import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import api from '../../api';
import { useToast } from '../../contexts/ToastContext';
import { MkPill } from '../master-kit/MasterCells';
import { MasterPopupButton, MasterPopupCard, MasterPopupNote } from '../master-kit/MasterPopup';
import { MasterIcon } from '../master-kit/MasterIcon';
import { formatDmy } from '../../utils/formatDmy';
import Tooltip from '../ui/Tooltip';
import { VAULT_ICON } from './vaultIcons';
import { VAULT_POP_TONE, VaultPopFrame, VaultPopTile, type VaultPopTone } from './VaultPopFrame';
import type { VaultShipmentDoc } from './vaultTypes';

type Signer = { name?: string | null; email?: string | null; viewed_at?: string | null; signed_at?: string | null; delivery_failed?: boolean; delivery_failed_at?: string | null };
type Attempt = { id: number; status?: string | null; created_at?: string | null; declined_at?: string | null; decline_reason?: string | null; recalled_at?: string | null; recall_reason?: string | null; delivery_failed?: boolean };
type SigRow = {
  status?: string | null;
  created_at?: string | null;
  completed_at?: string | null;
  declined_at?: string | null;
  decline_reason?: string | null;
  recalled_at?: string | null;
  recall_reason?: string | null;
  reminder_count?: number | null;
  last_reminder_sent_at?: string | null;
  delivery_failed?: boolean;
  undelivered_recipients?: string[];
  signers?: Signer[];
  attempts?: Attempt[];
};
type StepState = 'done' | 'cur' | 'pend';
type Step = { icon: ReactNode; title: string; desc: ReactNode; at: number | null; who?: string | null; state: StepState; tone?: 'amber' | 'green' | 'red'; follow?: boolean; full?: string };

type Props = {
  doc: VaultShipmentDoc;
  sigId: number | null;
  optional: boolean;
  agreement: boolean;
  context?: string | null;
  onClose: () => void;
  onView?: () => void;
  onResend?: () => void;
  onSettled?: () => void;
};

const STATUS_STATE: Record<VaultShipmentDoc['status'], VaultPopTone> = { Signed: 'ok', Pending: 'warn', Declined: 'dec', Recalled: 'dec', Expired: 'bad', Draft: 'bad' };

const ms = (v?: string | null) => { const t = v ? Date.parse(v) : NaN; return Number.isNaN(t) ? null : t; };
const two = (n: number) => String(n).padStart(2, '0');
const declineStep = (reason: string | null | undefined, fallback: string): Pick<Step, 'desc' | 'full'> => {
  const text = (reason ?? '').trim();
  if (!text) return { desc: fallback };
  const cut = text.indexOf(':');
  const [label, note] = cut > 0 && cut <= 40 ? [text.slice(0, cut).trim(), text.slice(cut + 1).trim()] : ['Reason', text];
  return { desc: <><b>{label}</b> — “{note}”</>, full: text };
};
function ClampDesc({ full, children }: { full: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => { const el = ref.current; if (el) setCut(el.scrollHeight > el.clientHeight + 1); }, [full]);
  return <Tooltip label={full} disabled={!cut}><div ref={ref} className="evv-trk-d is-clamp">{children}</div></Tooltip>;
}
const sk = (kind: string) => <span className={`evv-sk evv-trk-sk is-${kind}`} aria-hidden="true" />;

function TrackSkeleton({ count }: { count: number }) {
  return (
    <div className="evv-trk-tk" aria-busy="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="evv-trk-it">
          <div className="evv-trk-rail">{sk('node')}{i < count - 1 && <span className="evv-trk-line" />}</div>
          <div className="evv-trk-card">
            <div className="evv-trk-hd"><span className="evv-trk-ttl">{sk('step')}{sk('t')}</span>{sk('chip')}</div>
            {sk('d')}
            <div className="evv-trk-meta">{sk('m')}{sk('m')}</div>
          </div>
        </div>
      ))}
    </div>
  );
}
const dOnly = (t: number | null) => (t === null ? '' : formatDmy(t));
const tOnly = (t: number | null) => { if (t === null) return ''; const d = new Date(t); const h = d.getHours(); return `${two(h % 12 || 12)}:${two(d.getMinutes())} ${h >= 12 ? 'PM' : 'AM'}`; };
const gap = (a: number | null, b: number | null) => {
  if (a === null || b === null) return '';
  const m = Math.max(0, Math.round((b - a) / 60000));
  if (m < 1) return 'Same time';
  if (m < 60) return `+${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `+${h}h${m % 60 ? ` ${m % 60}m` : ''}`;
  return `+${Math.floor(h / 24)}d${h % 24 ? ` ${h % 24}h` : ''}`;
};
const errText = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? (e instanceof Error ? e.message : '');

export default function VaultTrackTimeline(p: Props) {
  const toast = useToast();
  const [data, setData] = useState<SigRow | null>(null);
  const [loading, setLoading] = useState(!!p.sigId);
  const settled = useRef(p.onSettled);
  settled.current = p.onSettled;

  useEffect(() => {
    if (!p.sigId) return;
    let alive = true;
    api.get(`/clm/signature-requests/${p.sigId}`)
      .then(r => {
        if (!alive) return;
        const row = (r.data?.data ?? null) as SigRow | null;
        setData(row);
        const st = String(row?.status ?? '').toLowerCase();
        if (p.doc.status === 'Pending' && ['completed', 'declined', 'rejected', 'recalled'].includes(st)) settled.current?.();
      })
      .catch(e => { if (alive) toast.error('Could not load the signing activity', errText(e) || 'Showing what the vault already knows.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [p.sigId]); // eslint-disable-line react-hooks/exhaustive-deps

  const d = p.doc;
  const st = String(data?.status ?? '').toLowerCase();
  const sent = !!p.sigId;
  const signed = d.status === 'Signed' || st === 'completed';
  const declined = st ? st === 'declined' || st === 'rejected' : d.status === 'Declined';
  const recalled = st ? st === 'recalled' : d.status === 'Recalled';
  const party = p.agreement ? 'counterparty' : 'customer';

  const names = (data?.signers ?? []).map(s => s.name || s.email).filter((x): x is string => !!x);
  const signer = !names.length ? `the ${party} signatory` : names.length <= 2 ? names.join(', ') : `${names[0]} +${names.length - 1} more`;
  const curAt = ms(data?.created_at);
  const prior = (data?.attempts ?? [])
    .filter(a => a.id !== p.sigId && ms(a.created_at) !== null && curAt !== null && (ms(a.created_at) as number) < curAt)
    .sort((a, b) => (ms(a.created_at) as number) - (ms(b.created_at) as number));
  const firstSent = prior.length ? ms(prior[0].created_at) : curAt;
  const viewedAt = (data?.signers ?? []).map(s => ms(s.viewed_at)).filter((t): t is number => t !== null).sort((a, b) => a - b)[0] ?? null;
  const signedAt = ms(data?.completed_at) ?? ((data?.signers ?? []).map(s => ms(s.signed_at)).filter((t): t is number => t !== null).sort((a, b) => b - a)[0] ?? null);
  const declinedAt = ms(data?.declined_at);
  const rem = Number(data?.reminder_count ?? 0);
  const lastRem = ms(data?.last_reminder_sent_at);
  const failedAt = (data?.signers ?? []).map(s => ms(s.delivery_failed_at)).filter((t): t is number => t !== null)[0] ?? curAt;

  const head: Step[] = [
    { icon: VAULT_ICON.file, title: 'Document Generated', desc: sent ? `PDF generated from the ${p.context || 'transaction'} record when it was sent for signature.` : 'The PDF is generated from the transaction record when the document is sent.', at: firstSent, who: 'System', state: sent ? 'done' : 'pend' },
    { icon: VAULT_ICON.send, title: 'Sent for Signature', desc: sent ? `Secure e-sign link shared with ${signer}.` : `Share the e-sign link with the ${party} signatory.`, at: firstSent, state: sent ? 'done' : 'pend' },
  ];
  prior.forEach((a, i) => {
    const ast = String(a.status ?? '').toLowerCase();
    const next = i + 1 < prior.length ? ms(prior[i + 1].created_at) : curAt;
    if (a.delivery_failed) head.push({ icon: VAULT_ICON.warning, title: 'Delivery Failed', desc: 'The e-sign email could not be delivered to the signer.', at: ms(a.created_at), state: 'done', tone: 'red' });
    else if (ast === 'recalled') head.push({ icon: VAULT_ICON.ban, title: 'Recalled', desc: a.recall_reason || 'The request was recalled before it was signed.', at: ms(a.recalled_at), state: 'done', tone: 'red' });
    else if (ast === 'declined' || ast === 'rejected' || a.declined_at) head.push({ icon: VAULT_ICON.ban, title: 'Declined by Signer', ...declineStep(a.decline_reason, 'A signer declined the document.'), at: ms(a.declined_at), who: signer, state: 'done', tone: 'red' });
    else head.push({ icon: VAULT_ICON.ban, title: 'Closed without Signature', desc: 'This round ended without a signature and was replaced by a new request.', at: ms(a.created_at), state: 'done', tone: 'red' });
    head.push({ icon: VAULT_ICON.resend, title: 'Resent for Signature', desc: `Revised copy shared again with ${signer} through a fresh e-sign link.`, at: next, state: 'done' });
  });

  const events: Step[] = [];
  if (viewedAt !== null) events.push({ icon: MasterIcon.eye(), title: 'Viewed by Signer', desc: 'Document opened and reviewed via the e-sign link.', at: viewedAt, who: signer, state: 'done' });
  const reminder = (k: number): Step => ({ icon: VAULT_ICON.bell, title: `Reminder ${k} of ${rem} Sent`, desc: k === 1 ? `First follow-up — no response since the e-sign link was shared. Sent to ${signer}.` : `Follow-up ${k} — still awaiting signature after reminder ${k - 1}. Sent to ${signer}.`, at: k === rem ? lastRem : null, state: 'done', tone: 'amber', follow: true });
  if (rem > 0) events.push(reminder(rem));
  if (data?.delivery_failed) events.push({ icon: VAULT_ICON.warning, title: 'Delivery Failed', desc: `The e-sign email could not be delivered to ${(data.undelivered_recipients ?? []).join(', ') || signer}. Correct the address, then resend.`, at: failedAt, state: 'done', tone: 'red' });
  if (declined && sent) events.push({ icon: VAULT_ICON.ban, title: 'Declined by Signer', ...declineStep(data?.decline_reason, 'The signer declined the document.'), at: declinedAt, who: signer, state: 'done', tone: 'red' });
  if (recalled && sent) events.push({ icon: VAULT_ICON.ban, title: 'Recalled', desc: data?.recall_reason || 'The request was recalled before it was signed.', at: ms(data?.recalled_at), state: 'done', tone: 'red' });
  if (signed) {
    events.push({ icon: VAULT_ICON.signed, title: 'Document Signed', desc: 'Signature captured and verified. Audit trail sealed.', at: signedAt, who: signer, state: 'done', tone: 'green' });
    events.push({ icon: VAULT_ICON.tick, title: 'Stored in Evidence Vault', desc: `Signed copy archived against ${p.context || 'the transaction'}.`, at: signedAt, who: 'System', state: 'done', tone: 'green' });
  }
  events.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
  if (rem > 1) {
    const at = events.findIndex(e => e.follow);
    events.splice(at, 0, ...Array.from({ length: rem - 1 }, (_, i) => reminder(i + 1)));
  }
  if (signed && viewedAt === null) {
    const at = events.findIndex(e => e.title === 'Document Signed');
    events.splice(at < 0 ? events.length : at, 0, { icon: MasterIcon.eye(), title: 'Viewed by Signer', desc: 'Document opened and reviewed via the e-sign link.', at: null, who: signer, state: 'done' });
  }

  const tail: Step[] = [];
  if (sent && (declined || recalled)) tail.push({ icon: VAULT_ICON.resend, title: 'Resend for Signature', desc: `Correct the document as requested and resend it to ${signer}.`, at: null, state: 'pend' });
  if (viewedAt === null && !signed) tail.push({ icon: MasterIcon.eye(), title: 'Viewed by Signer', desc: sent && !declined && !recalled ? `Waiting for ${signer} to open the e-sign link.` : sent ? 'Starts once the document is resent.' : 'Starts once the document is sent.', at: null, who: names.length ? signer : null, state: 'pend' });
  if (!signed) {
    tail.push({ icon: VAULT_ICON.signed, title: 'Document Signed', desc: `Signature from ${signer} is pending.`, at: null, who: names.length ? signer : null, state: 'pend', tone: 'green' });
    tail.push({ icon: VAULT_ICON.tick, title: 'Stored in Evidence Vault', desc: 'The signed copy will be archived automatically.', at: null, who: 'System', state: 'pend', tone: 'green' });
  }

  const steps = [...head, ...events, ...tail];
  const curIdx = steps.findIndex(s => s.state === 'pend');
  if (curIdx >= 0) steps[curIdx] = { ...steps[curIdx], state: 'cur' };
  const curLabel = declined || recalled ? 'Action Required' : sent ? 'In Progress' : 'Next Step';
  const doneCount = steps.filter(s => s.state === 'done').length;
  const milestones = (sent ? 2 : 0) + (signed ? 2 : 0);
  const pct = Math.round((milestones / 4) * 100);

  const badge: [VaultPopTone, string] = signed ? ['ok', 'Completed'] : declined ? ['dec', 'Declined'] : recalled ? ['dec', 'Recalled'] : sent ? ['warn', 'In Progress'] : ['bad', 'Not Started'];
  const lastSent = prior.length ? curAt : firstSent;
  const code = d.pi_code || null;
  const tile = (icon: ReactNode, label: string, value: ReactNode, sub: ReactNode) => <VaultPopTile icon={icon} label={label} value={value} sub={sub} />;
  const live = (v: ReactNode, kind: 'v' | 's') => loading ? sk(kind) : v;

  let n = 0;
  return (
    <VaultPopFrame
      className="evv-trk"
      icon={VAULT_ICON.clock}
      title="Document Tracking Timeline"
      sub={[d.name, code && !d.name.includes(code) ? code : null, p.context].filter(Boolean).join(' · ')}
      badge={{ tone: badge[0], label: badge[1] }}
      onClose={p.onClose}
      footerStart={<MasterPopupNote icon={VAULT_ICON.signed}>Audit trail · {code || d.name}</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={p.onClose}>Close</MasterPopupButton>
        {p.onView && (
          <MasterPopupButton primary={!p.onResend} onClick={p.onView}>{MasterIcon.eye()}{signed ? 'View Signed Document' : 'View Draft'}</MasterPopupButton>
        )}
        {p.onResend && <MasterPopupButton primary onClick={p.onResend}>{VAULT_ICON.resend}Resend for Signature</MasterPopupButton>}
      </>}
    >
      <MasterPopupCard icon={VAULT_ICON.file} title="Document Summary" sub={`${p.agreement ? 'Agreement' : 'Trade Document'} · ${p.optional ? 'Not Necessary' : 'Necessary'} · signing workflow status`}>
        <div className="evv-trk-sum">
          {tile(VAULT_ICON.file, 'Status', <MkPill tone={VAULT_POP_TONE[STATUS_STATE[d.status] ?? 'bad']} dot>{d.status}</MkPill>, p.optional ? 'Not Necessary' : 'Necessary')}
          {tile(prior.length ? VAULT_ICON.resend : VAULT_ICON.send, prior.length ? 'Resent on' : 'Sent on', live(sent && lastSent !== null ? dOnly(lastSent) : '—', 'v'), live(sent && lastSent !== null ? tOnly(lastSent) : 'Not sent yet', 's'))}
          {tile(VAULT_ICON.bell, 'Reminders', live(String(rem), 'v'), live(rem && lastRem !== null ? `Last ${dOnly(lastRem)}` : 'None sent', 's'))}
          {declined && declinedAt !== null
            ? tile(VAULT_ICON.ban, 'Declined on', dOnly(declinedAt), tOnly(declinedAt))
            : tile(VAULT_ICON.signed, 'Signed on', live(signed && signedAt !== null ? dOnly(signedAt) : '—', 'v'), live(signed && signedAt !== null ? tOnly(signedAt) : 'Awaiting', 's'))}
        </div>
        <div className="evv-trk-pg">
          <div className="evv-trk-pg__h"><span>Overall progress</span><b>{milestones} / 4 milestones · {pct}%</b></div>
          <div className="evv-trk-bar"><i style={{ width: `${pct}%` } as CSSProperties} /></div>
        </div>
      </MasterPopupCard>

      <MasterPopupCard icon={VAULT_ICON.clock} title="Tracking Timeline" sub="Sequential signing workflow — each step in the order it happens"
        actions={loading ? sk('count') : <MkPill tone="teal">{doneCount} / {steps.length} steps completed</MkPill>}>
        {loading ? (
          <TrackSkeleton count={steps.length} />
        ) : (
          <div className="evv-trk-tk">
            {steps.map((s, i) => {
              const num = s.follow ? '' : two(++n);
              const next = steps[i + 1];
              const both = s.state === 'done' && next?.state === 'done';
              const g = both ? gap(s.at, next.at) : '';
              return (
                <div key={`${s.title}-${i}`} className={`evv-trk-it is-${s.state}${s.tone ? ` is-${s.tone}` : ''}${s.follow ? ' is-follow' : ''}`}>
                  <div className="evv-trk-rail">
                    <span className="evv-trk-node">{s.state === 'pend' ? <b>{num || '•'}</b> : s.icon}</span>
                    {next && <span className={`evv-trk-line is-${both ? 'done' : s.state === 'done' ? 'half' : 'pend'}`}>{g && <em>{g}</em>}</span>}
                  </div>
                  <div className="evv-trk-card">
                    <div className="evv-trk-hd">
                      <div className="evv-trk-ttl"><span className={`evv-trk-step${s.follow ? ' is-follow' : ''}`}>{s.follow ? 'Follow-up' : `Step ${num}`}</span><span className="evv-trk-t" title={s.title}>{s.title}</span></div>
                      {s.state === 'done' ? <MkPill tone={s.tone === 'red' ? 'crimson' : 'green'} icon={VAULT_ICON.tick}>Completed</MkPill>
                        : s.state === 'cur' ? <MkPill tone="amber" dot>{curLabel}</MkPill>
                        : <MkPill tone="grey">Pending</MkPill>}
                    </div>
                    {s.full
                      ? <ClampDesc full={s.full}>{s.desc}</ClampDesc>
                      : <div className="evv-trk-d">{s.desc}</div>}
                    <div className="evv-trk-meta">
                      {s.state === 'done' && s.at !== null
                        ? <><span>{VAULT_ICON.calendar}{dOnly(s.at)}</span><span>{VAULT_ICON.clock}{tOnly(s.at)}</span></>
                        : <span className={s.state === 'cur' ? 'is-wait' : undefined}>{VAULT_ICON.clock}{s.state === 'cur' ? 'Awaiting action' : s.state === 'done' ? 'Time not recorded' : 'Not started'}</span>}
                      {s.who && <span title={s.who}>{VAULT_ICON.user}{s.who}</span>}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </MasterPopupCard>
    </VaultPopFrame>
  );
}
