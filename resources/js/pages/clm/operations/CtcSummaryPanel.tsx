import { CtcClampQuote, sortSegs } from './ctcListKit';
import { MkClip } from '../../../components/master-kit';
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { checkSpelling, type SpellResult } from '../../../utils/spellCheck';
import { checkSpellingFull, namesToWords } from '../../../utils/dictionarySpell';
import { checkGrammar } from './ctcGrammar';
import './ctc.css';

export type CtcSummaryParty = { name: string; initials?: string; code?: string | number; type: string; referred?: string };
export type CtcSummaryApprover = { name: string; role?: string; desig?: string; dept?: string; status?: string; acted_at?: string | null; remark?: string };
export type CtcSummarySigner = { name: string; signed?: boolean; declined?: boolean; signed_at?: string | null; decline_reason?: string };
/** A round closed by a resubmit: kept so the timelines still show who rejected / declined it. */
export type CtcSummaryRound = { round: number; sentAt?: string; approvers: CtcSummaryApprover[]; signingSentAt?: string; signers: CtcSummarySigner[] };

/** A reminder sent to the counterparty signers of the live signing request. */
export type CtcSummaryReminder = { n: number; at?: string; by?: string; to: string[] };

export type CtcSummaryPanelProps = {
  stage: number;
  totalStages: number;
  stageLabel: string;
  sectionsDone?: number;
  code?: string;
  status: string;
  saved?: boolean;
  savedNote: string;
  title: string;
  typeName?: string;
  typeCode?: string;
  version?: number;
  onVersions?: () => void;
  parties: CtcSummaryParty[];
  effDate?: string;
  endDate?: string;
  createdOn?: string;
  createdBy?: string;
  draft?: string;
  approval?: { sentAt?: string; version?: number; approvers: CtcSummaryApprover[] } | null;
  signing?: { sentAt?: string; version?: number; signers: CtcSummarySigner[]; reminders?: CtcSummaryReminder[] } | null;
  /** Earlier rounds (rejected internally or declined by the counterparty), oldest first. */
  pastRounds?: CtcSummaryRound[];
  notes?: { title: string; text: string }[];
  children?: ReactNode;
};

const REVIEW_MAX_CHARS = 120000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const svg = (d: ReactNode, w = 2.2) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const I = {
  grp: svg(<><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>),
  cal: svg(<><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></>),
  clock: svg(<><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></>),
  user: svg(<><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>),
  tag: svg(<><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></>),
  doc: svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /></>),
  pulse: svg(<polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />),
  pen: svg(<><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" /></>),
  history: svg(<><path d="M3 3v5h5" /><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" /><polyline points="12 7 12 12 15 14" /></>),
  chev: svg(<polyline points="9 18 15 12 9 6" />, 2.6),
  ban: svg(<><circle cx="12" cy="12" r="10" /><line x1="4.93" y1="4.93" x2="19.07" y2="19.07" /></>),
  check: svg(<polyline points="20 6 9 17 4 12" />, 3),
  x: svg(<><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>, 3),
  send: svg(<><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></>),
  bell: svg(<><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></>),
  flag: svg(<><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" /><line x1="4" y1="22" x2="4" y2="15" /></>),
  shield: svg(<><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><polyline points="9 12 11 14 15 10" /></>),
  spell: svg(<><path d="M4 7V4h16v3" /><path d="M9 20h6" /><path d="M12 4v16" /></>),
  bulb: svg(<><path d="M9 18h6" /><path d="M10 22h4" /><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.3h6c0-1 .4-1.800 1-2.300A7 7 0 0 0 12 2z" /></>),
};

const fmtDate = (s?: string | null): string => {
  const raw = String(s ?? '').trim();
  if (!raw || raw === '—') return '';
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}-${MONTHS[Number(m[2]) - 1] ?? m[2]}-${m[1]}`;
  return raw.replace(/\s+/g, '-').replace(/-(\d{1,2}:\d{2}.*)$/, ' · $1');
};
const termOf = (from?: string, to?: string): string => {
  const a = Date.parse(String(from ?? '')), b = Date.parse(String(to ?? ''));
  if (Number.isNaN(a)) return '';
  if (Number.isNaN(b)) return 'Open-ended';
  const days = Math.round((b - a) / 86400000) + 1;
  if (days <= 0) return '';
  const months = Math.round(days / 30.4);
  return `${days} day${days === 1 ? '' : 's'}${months >= 1 ? ` · ~${months} month${months === 1 ? '' : 's'}` : ''}`;
};
const initialsOf = (name: string): string => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '—';
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function Ring({ value }: { value: number }) {
  const r = 30, size = 2 * (r + 8), c = 2 * Math.PI * r;
  return (
    <span className="csp-ring">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <defs><linearGradient id="cspRing" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor="#0e7490" /><stop offset="50%" stopColor="#0891b2" /><stop offset="100%" stopColor="#06b6d4" /></linearGradient></defs>
        <circle cx={size / 2} cy={size / 2} r={r} className="csp-ring__bg" />
        <circle cx={size / 2} cy={size / 2} r={r} className="csp-ring__fg" strokeDasharray={c.toFixed(1)} strokeDashoffset={(c * (1 - value / 100)).toFixed(1)} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      <b>{value}<small>%</small></b>
    </span>
  );
}

function Section({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="ctq-sec">
      <div className="ctq-sec__hd"><span className="ctq-sec__ic">{icon}</span><b>{title}</b></div>
      {children}
    </div>
  );
}

function Track({ icon, title, sub, state, stateLabel, done, total, doneLabel, badLabel, bad, segs, timelineTitle, children }: {
  icon: ReactNode; title: string; sub: string; state?: 'ok' | 'x' | 'p'; stateLabel?: string;
  done: number; total: number; doneLabel: string; badLabel: string; bad: number; segs: ('ok' | 'x' | 'p')[]; timelineTitle: string; children: ReactNode;
}) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="csp-cat">
      <div className="csp-cat__hd">
        <span className="csp-cat__ic">{icon}</span>
        <div className="csp-cat__t"><b>{title}</b><small>{sub}</small></div>
        {state && <span className={`csp-pill is-${state}`}><i />{stateLabel}</span>}
      </div>
      {total > 0 && (
        <>
          <div className="csp-sum">
            <div className="csp-sum__top"><span><b>{done}</b> of {total} {doneLabel.toLowerCase()}</span><em>{pct}%</em></div>
            {/* CS-4278: a rejection / decline turns the whole bar red. */}
            <div className="csp-bar">{(state === 'x' ? segs.map(() => 'x' as const) : sortSegs(segs)).map((s, i) => <i key={i} className={`is-${s}`} />)}</div>
            <div className="csp-tiles">
              <div className="csp-tile"><span className="csp-tile__ic is-ok">{I.check}</span><b>{done}</b><small>{doneLabel}</small></div>
              <div className="csp-tile"><span className="csp-tile__ic">{I.clock}</span><b>{total - done - bad}</b><small>Pending</small></div>
              <div className="csp-tile"><span className="csp-tile__ic is-x">{I.x}</span><b>{bad}</b><small>{badLabel}</small></div>
            </div>
          </div>
          <div className="csp-tl__hd">{timelineTitle}</div>
          <ul className="csp-tl">{children}</ul>
        </>
      )}
    </div>
  );
}

function Node({ tone, icon, children }: { tone: 'ok' | 'x' | 'p'; icon: ReactNode; children: ReactNode }) {
  return <li className={`csp-ev is-${tone}`}><span className="csp-ev__dot">{icon}</span><div className="csp-ev__b">{children}</div></li>;
}

export default function CtcSummaryPanel(p: CtcSummaryPanelProps) {
  const draft = p.stage === 1 ? (p.draft ?? '') : '';
  /* The contract's own names (parties, title, type, creator) are never spelling mistakes. */
  const names = useMemo(() => namesToWords([p.title, p.typeName, p.createdBy, ...p.parties.flatMap(c => [c.name, c.referred])]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p.title, p.typeName, p.createdBy, p.parties.map(c => `${c.name}|${c.referred ?? ''}`).join('~')]);
  /* Dictionary spelling (nspell, in a worker) once typing pauses; the instant check shows until it answers. */
  const [full, setFull] = useState<{ draft: string; r: SpellResult } | null>(null);
  useEffect(() => {
    if (!draft.trim() || draft.length > REVIEW_MAX_CHARS) return;
    let alive = true;
    const t = setTimeout(() => {
      checkSpellingFull(draft, names).then(r => { if (alive) setFull({ draft, r }); }).catch(() => { /* keep the instant check */ });
    }, 500);
    return () => { alive = false; clearTimeout(t); };
  }, [draft, names]);
  const review = useMemo(() => {
    if (!draft.trim() || draft.length > REVIEW_MAX_CHARS) return null;
    const r = full?.draft === draft ? full.r : checkSpelling(draft);
    if (!r.words) return null; // markup with no words (an empty editor) is not a draft to score
    const g = checkGrammar(draft, r.words);
    // Same weighting as the prototype: spelling and grammar count half each.
    return {
      score: Math.round(0.5 * r.score + 0.5 * g.score), spell: r.score, grammar: g.score, words: r.words,
      issues: [
        ...r.issues.map(it => ({ kind: 'sp' as const, text: <>“{it.word}”{it.suggestion ? <> — try <b>{it.suggestion}</b></> : null}</> })),
        ...g.issues.map(it => ({ kind: 'gr' as const, text: <>{it.message}</> })),
      ],
      spellCount: r.issues.length, grammarCount: g.issues.length,
      sentences: g.sentences,
      placeholders: (draft.match(/\{\{[^{}]+\}\}/g) ?? []).length,
      // A clause from the library goes in as its <h3> name heading (as the clause picker counts them).
      clauses: [...draft.matchAll(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi)].filter(m => m[1].replace(/<[^>]+>|&nbsp;/g, '').trim()).length,
    };
  }, [draft, full]);

  const completed = Math.max(0, Math.min(p.stage - 1, p.totalStages));
  const sections = p.stage === 1 ? Math.max(0, Math.min(p.sectionsDone ?? 0, 3)) : 0;
  /* The last stage counts as done once every party has signed. */
  const allSigned = p.stage >= p.totalStages && (p.status === 'Signed' || (!!p.signing?.signers?.length && p.signing.signers.every(x => x.signed)));
  const pct = allSigned ? 100 : Math.round(((completed + (p.stage === 1 ? sections / 3 : 0)) / p.totalStages) * 100);
  const term = termOf(p.effDate, p.endDate);
  const tile = (icon: ReactNode, label: string, value?: string) => (
    <div className="ctq-hc"><span className="ctq-hc__ic">{icon}</span><span className="ctq-hc__t"><small>{label}</small><b title={value || undefined}>{value || '—'}</b></span></div>
  );
  const meter = (icon: ReactNode, label: string, value: number, sub: string) => (
    <div className="csp-cqm">
      <div className="csp-cqm__hd"><span className="csp-cqm__ic">{icon}</span><span className="csp-cqm__l">{label}</span><b>{value}<small>%</small></b></div>
      <svg className="csp-cqm__tr" aria-hidden="true"><rect width={`${value}%`} height="100%" rx="3" /></svg>
      <span className="csp-cqm__s">{sub}</span>
    </div>
  );
  const kv = (icon: ReactNode, label: string, value?: string, extra?: string) => (
    <div className="ctq-kv">
      <span className="ctq-kv__ic">{icon}</span>
      <span className="ctq-kv__l">{label}</span>
      <span className={`ctq-kv__v${value ? '' : ' is-nil'}`} title={value || undefined}>{value || '—'}{value && extra ? <small>{extra}</small> : null}</span>
    </div>
  );

  const approvers = p.approval?.approvers ?? [];
  const aOf = (a: CtcSummaryApprover): 'ok' | 'x' | 'p' => { const s = String(a.status ?? '').toLowerCase(); return s === 'approved' ? 'ok' : s === 'rejected' ? 'x' : 'p'; };
  const aOk = approvers.filter(a => aOf(a) === 'ok').length, aX = approvers.filter(a => aOf(a) === 'x').length;
  const aState: 'ok' | 'x' | 'p' = aX ? 'x' : approvers.length && aOk === approvers.length ? 'ok' : 'p';

  const signers = p.signing?.signers ?? [];
  const sOf = (s: CtcSummarySigner): 'ok' | 'x' | 'p' => (s.signed ? 'ok' : s.declined ? 'x' : 'p');
  const sOk = signers.filter(s => s.signed).length, sX = signers.filter(s => s.declined).length;
  const sState: 'ok' | 'x' | 'p' = sX ? 'x' : signers.length && sOk === signers.length ? 'ok' : 'p';
  // One approver / signer row of a timeline; roundX: the round ended in a rejection / decline, so pending rows show Closed.
  const apprNode = (a: CtcSummaryApprover, key: string, roundX: boolean) => {
    const tone = aOf(a);
    const closed = tone === 'p' && roundX;
    return (
      <Node key={key} tone={tone} icon={tone === 'ok' ? I.check : tone === 'x' ? I.x : I.clock}>
        <div className="csp-ev__t">
          <span className="csp-av">{initialsOf(a.name)}</span>
          <span className="csp-ev__nm"><b title={a.name}>{a.name}</b><small>{[a.desig || a.role, a.dept].filter(Boolean).join(' · ') || 'Internal Approver'}</small></span>
          <span className={`csp-pill is-${closed ? 'c' : tone}`}><i />{tone === 'ok' ? 'Approved' : tone === 'x' ? 'Rejected' : closed ? 'Closed' : 'Pending'}</span>
        </div>
        <div className="csp-ev__m">
          {tone === 'p'
            ? <>{I.clock}{closed ? 'Decision not required · round closed by rejection' : `Awaiting decision${p.approval?.sentAt ? ` · since ${fmtDate(p.approval.sentAt)}` : ''}`}</>
            : <>{tone === 'ok' ? I.check : I.x}{tone === 'ok' ? 'Approved' : 'Rejected'}{a.acted_at ? ` on ${fmtDate(a.acted_at)}` : ''}</>}
        </div>
        {a.remark && <CtcClampQuote className="csp-rm" text={a.remark} />}
      </Node>
    );
  };
  const signNode = (s: CtcSummarySigner, key: string, roundX: boolean) => {
    const tone = sOf(s);
    const closed = tone === 'p' && roundX;
    return (
      <Node key={key} tone={tone} icon={tone === 'ok' ? I.check : tone === 'x' ? I.x : I.clock}>
        <div className="csp-ev__t">
          <span className="csp-av">{initialsOf(s.name)}</span>
          <span className="csp-ev__nm"><b title={s.name}>{s.name}</b><small>Signatory</small></span>
          <span className={`csp-pill is-${closed ? 'c' : tone}`}><i />{tone === 'ok' ? 'Signed' : tone === 'x' ? 'Declined' : closed ? 'Closed' : 'Pending'}</span>
        </div>
        <div className="csp-ev__m">
          {tone === 'p'
            ? <>{I.clock}{closed ? 'Signature not required · signing stopped by a decline' : 'Awaiting signature'}</>
            : <>{tone === 'ok' ? I.check : I.x}{tone === 'ok' ? 'Signed' : 'Declined'}{s.signed_at ? ` on ${fmtDate(s.signed_at)}` : ''}</>}
        </div>
        {tone === 'x' && s.decline_reason && <CtcClampQuote className="csp-rm" text={s.decline_reason} />}
      </Node>
    );
  };
  const rounds = p.pastRounds ?? [];
  // Earlier rounds first, each under its own "Round n" send node, so a resubmit never hides who rejected / declined.
  const pastAppr = rounds.filter(r => r.approvers.length).map(r => (
    <Fragment key={`pa-${r.round}`}>
      <Node tone="ok" icon={I.send}>
        <div className="csp-ev__t"><b>Round {r.round} · Sent for internal approval</b><time>{fmtDate(r.sentAt)}</time></div>
        <small>{plural(r.approvers.length, 'approver', 'approvers')}</small>
      </Node>
      {r.approvers.map((a, i) => apprNode(a, `pa-${r.round}-${i}`, r.approvers.some(x => aOf(x) === 'x')))}
    </Fragment>
  ));
  const pastSign = rounds.filter(r => r.signers.length).map(r => (
    <Fragment key={`ps-${r.round}`}>
      <Node tone="ok" icon={I.send}>
        <div className="csp-ev__t"><b>Round {r.round} · Sent for signature</b><time>{fmtDate(r.signingSentAt)}</time></div>
        <small>{plural(r.signers.length, 'signatory', 'signatories')}</small>
      </Node>
      {r.signers.map((x, i) => signNode(x, `ps-${r.round}-${i}`, r.signers.some(y => !!y.declined)))}
    </Fragment>
  ));

  return (
    <div className="csp">
      <div className="ctq-hero">
        <div className="ctq-hero__r1">
          <span className="ctq-hero__code">{p.code || 'New'}</span>
          <span className={`ctq-st${p.saved ? ' is-saved' : ''}`}><i />{p.status}</span>
          {p.onVersions && (
            <button type="button" className="ctq-vh" title="Contract Version History" onClick={p.onVersions}>
              {I.history}<span>Version History</span><em>{p.version ? `V${p.version}` : '—'}</em>{I.chev}
            </button>
          )}
        </div>
        <b><MkClip text={p.title.trim() || 'Untitled contract'} max={40} /></b>
        {(() => { const ty = p.typeName ? [p.typeName, p.typeCode].filter(Boolean).join(' · ') : 'Agreement type not selected'; return <small className="ctq-hero__ty"><MkClip text={ty} max={40} /></small>; })()}
        <div className="ctq-hero__pg">
          <div className="ctq-hero__pgt">
            <span>{completed >= p.totalStages ? 'All stages completed' : `Stage ${p.stage} of ${p.totalStages} · ${p.stageLabel}${p.stage === 1 ? ` · ${sections}/3 sections` : ''}`}</span>
            <b>{pct}%</b>
          </div>
          <svg className="ctq-hero__bar" role="img" aria-label={`${pct}% complete`}><rect width={`${pct}%`} height="100%" rx="2.5" /></svg>
        </div>
        <div className="ctq-hero__g">
          {tile(I.grp, 'Counterparties', p.parties.length ? `${p.parties.length} added` : '')}
          {tile(I.cal, 'Effective', fmtDate(p.effDate))}
          {tile(I.clock, 'Term', term.split(' · ')[0])}
          {tile(I.user, 'Created', [fmtDate(p.createdOn), p.createdBy].filter(Boolean).join(' · '))}
        </div>
        <div className="ctq-hero__ft">{p.saved ? I.check : I.clock}{p.savedNote}</div>
      </div>

      {(p.notes ?? []).map((n, i) => (
        <div className="csp-note" key={i}><span>{I.ban}</span><div><b>{n.title}</b><small>{n.text}</small></div></div>
      ))}

      {p.approval && (
        <Track icon={I.shield} title="Internal Approval"
          sub={p.approval ? `Sent ${fmtDate(p.approval.sentAt) || '—'}${p.approval.version ? ` · Contract V${p.approval.version}` : ''}` : 'Not sent for approval yet'}
          state={p.approval ? aState : undefined} stateLabel={{ ok: 'Fully Approved', x: 'Rejected', p: 'In Review' }[aState]}
          done={aOk} total={approvers.length} bad={aX} doneLabel="Approved" badLabel="Rejected" segs={approvers.map(aOf)} timelineTitle="Approval Timeline">
          <Node tone="ok" icon={I.send}>
            <div className="csp-ev__t"><b>{pastAppr.length ? `Round ${rounds.filter(r => r.approvers.length).length + 1} · ` : ''}Sent for internal approval</b><time>{fmtDate(p.approval?.sentAt)}</time></div>
            <small>{p.createdBy ? `By ${p.createdBy} · ` : ''}{plural(approvers.length, 'approver', 'approvers')}{p.approval?.version ? ` · Contract V${p.approval.version}` : ''}</small>
          </Node>
          {pastAppr}
          {[...approvers.filter(a => aOf(a) !== 'p'), ...approvers.filter(a => aOf(a) === 'p')].map((a, i) => apprNode(a, `${a.name}-${i}`, aState === 'x'))}
          {aState === 'ok'
            ? <Node tone="ok" icon={I.flag}><div className="csp-ev__t"><b>Fully approved internally</b></div><small>All {approvers.length} approvers signed off · ready for counterparty negotiation</small></Node>
            : aState === 'x'
              ? <Node tone="x" icon={I.flag}><div className="csp-ev__t"><b>Returned for revision</b></div><small>Rejected by {approvers.filter(a => aOf(a) === 'x').map(a => a.name).join(', ')} · contract is not approved</small></Node>
              : <Node tone="p" icon={I.flag}><div className="csp-ev__t"><b>Full internal approval</b></div><small>Waiting for {plural(approvers.length - aOk, 'more approver', 'more approvers')}</small></Node>}
        </Track>
      )}

      {p.signing && (
        <Track icon={I.pen} title="Counterparty Signing"
          sub={`Sent ${fmtDate(p.signing.sentAt) || '—'}${p.signing.version ? ` · Contract V${p.signing.version}` : ''}`}
          state={sState} stateLabel={{ ok: 'Fully Signed', x: 'Declined', p: 'Awaiting Signatures' }[sState]}
          done={sOk} total={signers.length} bad={sX} doneLabel="Signed" badLabel="Declined" segs={signers.map(sOf)} timelineTitle="Signing Timeline">
          <Node tone="ok" icon={I.send}>
            <div className="csp-ev__t"><b>{pastSign.length ? `Round ${rounds.filter(r => r.signers.length).length + 1} · ` : ''}Sent for signature</b><time>{fmtDate(p.signing.sentAt)}</time></div>
            <small>{plural(signers.length, 'signatory', 'signatories')}{p.signing.version ? ` · Contract V${p.signing.version}` : ''}</small>
          </Node>
          {pastSign}
          {(p.signing.reminders ?? []).map(r => (
            <Node key={`rm-${r.n}`} tone="ok" icon={I.bell}>
              <div className="csp-ev__t"><b>Reminder #{r.n} sent to counterparty</b><time>{fmtDate(r.at)}</time></div>
              <small>{[r.by ? `By ${r.by}` : '', r.to.length ? `To ${r.to.join(', ')}` : 'To the pending signers'].filter(Boolean).join(' · ')}</small>
            </Node>
          ))}
          {[...signers.filter(s => sOf(s) !== 'p'), ...signers.filter(s => sOf(s) === 'p')].map((s, i) => signNode(s, `${s.name}-${i}`, sState === 'x'))}
          {sState === 'ok'
            ? <Node tone="ok" icon={I.flag}><div className="csp-ev__t"><b>Fully signed</b></div><small>All {signers.length} parties signed · certificate of completion issued</small></Node>
            : sState === 'x'
              ? <Node tone="x" icon={I.flag}><div className="csp-ev__t"><b>Returned for revision</b></div><small>Declined by {signers.filter(s => s.declined).map(s => s.name).join(', ')} · edit, re-approve internally and resend</small></Node>
              : <Node tone="p" icon={I.flag}><div className="csp-ev__t"><b>Fully signed</b></div><small>Waiting for {plural(signers.length - sOk, 'more signatory', 'more signatories')}</small></Node>}
        </Track>
      )}

      {p.stage === 1 && (<>
          <Section icon={I.pulse} title="Draft Quality">
            {review ? (
              <div className="csp-cq">
                <div className="csp-cq__hero">
                  <Ring value={review.score} />
                  <div className="csp-cq__t">
                    <span className="csp-cq__pill"><i />{review.score >= 90 ? 'Excellent' : review.score >= 75 ? 'Good' : review.score >= 60 ? 'Fair' : 'Needs work'}</span>
                    <b>Draft Quality Score</b>
                    <small>Automated grammar &amp; spelling check</small>
                  </div>
                </div>
                <div className="csp-cq__strip">
                  <span><b>{review.words}</b>words</span><i />
                  <span><b>{review.sentences}</b>{review.sentences === 1 ? 'sentence' : 'sentences'}</span><i />
                  <span><b>{review.placeholders}</b>{review.placeholders === 1 ? 'placeholder' : 'placeholders'}</span><i />
                  <span><b>{review.clauses}</b>{review.clauses === 1 ? 'clause' : 'clauses'}</span>
                </div>
                <div className="csp-cq__mets">
                  {meter(I.pen, 'Grammar', review.grammar, review.grammarCount ? plural(review.grammarCount, 'issue', 'issues') : 'No grammar issues')}
                  {meter(I.spell, 'Spelling', review.spell, review.spellCount ? plural(review.spellCount, 'mistake', 'mistakes') : 'No spelling mistakes')}
                </div>
                {review.issues.length ? (
                  <div className="csp-iss">
                    <div className="csp-iss__hd"><span>{I.bulb}Suggestions</span><em>{Math.min(4, review.issues.length)} of {review.issues.length}</em></div>
                    {review.issues.slice(0, 4).map((it, i) => (
                      <div className="csp-is" key={i}>
                        <span className={`csp-is__k${it.kind === 'gr' ? ' is-gr' : ''}`}>{it.kind === 'gr' ? 'Grammar' : 'Spelling'}</span>
                        <span className="csp-is__m">{it.text}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="csp-okbox"><span>{I.check}</span><div><b>Reads cleanly</b><small>No grammar or spelling issues found in the draft.</small></div></div>
                )}
              </div>
            ) : (
              <div className="ctq-q">
                <span className="ctq-q__ic">{I.pen}</span>
                <b>No draft content yet</b>
                <small>The quality score appears once the contract content is drafted in the full page editor and saved with Save Draft.</small>
              </div>
            )}
          </Section>
          <Section icon={I.doc} title="Contract Summary">
            <div className="ctq-kvs">
              {kv(I.tag, 'Agreement Type', p.typeName, p.typeCode)}
              {kv(I.cal, 'Effective From', fmtDate(p.effDate))}
              {kv(I.cal, 'End Date', fmtDate(p.endDate) || (p.effDate ? 'Open-ended' : ''))}
              {kv(I.clock, 'Contract Term', term)}
              {kv(I.cal, 'Created On', fmtDate(p.createdOn))}
              {kv(I.user, 'Drafted By', p.createdBy)}
            </div>
          </Section>
          <Section icon={I.grp} title={`Counterparties · ${p.parties.length}`}>
            {p.parties.length ? (
              <div className="csp-cps">
                {p.parties.map((c, i) => (
                  <div className="csp-cp" key={`${c.code}-${i}`}>
                    <span className="csp-cp__av">{c.initials || initialsOf(c.name)}</span>
                    <span className="csp-cp__b"><b title={c.name}>{c.name}</b><small>{c.code != null && <span className="csp-tag">{c.code}</span>}{c.type}</small></span>
                    <span className="csp-ref" title={c.referred}>{c.referred || '—'}</span>
                  </div>
                ))}
              </div>
            ) : <div className="ctq-none">No counterparties added</div>}
          </Section>
      </>)}

      {p.children}
    </div>
  );
}
