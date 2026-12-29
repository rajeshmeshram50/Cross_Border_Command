import { useId, type ReactNode } from 'react';
import { MasterIcon } from '../../../components/master-kit';
import { Shimmer } from '../../../components/ui/Shimmer';
import './clm-profile-summary.css';

export type CpsTone = 'blue' | 'green' | 'teal' | 'violet' | 'amber' | 'red';

type CpsPart = { value: ReactNode; label: string; red?: boolean };

export type CpsCard = {
  tone: CpsTone;
  icon: ReactNode;
  label: string;
  value: number;
  caption: string;
  pct: number;
  split?: [CpsPart, CpsPart];
  status?: string;
};

const BARS = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="20" x2="18" y2="10" /><line x1="12" y1="20" x2="12" y2="4" /><line x1="6" y1="20" x2="6" y2="14" /></svg>
);
const CHEVRON = MasterIcon.chevronDown(10, 2.8);

const fmt = (v: ReactNode) => (typeof v === 'number' ? v.toLocaleString() : v);

function CpsKpi({ tone, icon, label, value, caption, pct, split, status, loading }: CpsCard & { loading?: boolean }) {
  const p = Math.max(0, Math.min(100, Math.round(pct)));
  return (
    <div className={`cps-kp is-${tone}`}>
      <span className="cps-kp__shine" aria-hidden="true" />
      <div className="cps-kp__hd">
        <span className="cps-kp__ico">{icon}</span>
        <span className="cps-kp__lbl" title={label}>{label}</span>
      </div>
      <div className="cps-kp__mid">
        <div className="cps-kp__num">
          <div className="cps-kp__v">{loading ? <Shimmer width={72} height={30} radius={6} /> : value.toLocaleString()}</div>
          <div className="cps-kp__s" title={loading ? undefined : caption}>{loading ? <Shimmer width={110} height={11} radius={4} /> : caption}</div>
        </div>
        {loading ? <Shimmer width={54} height={54} radius="50%" /> : <span className="cps-kp__ring">
          <svg viewBox="0 0 40 40" aria-hidden="true">
            <circle className="cps-kp__track" cx="20" cy="20" r="16" pathLength={100} />
            {p > 0 && <circle className="cps-kp__arc" cx="20" cy="20" r="16" pathLength={100} transform="rotate(-90 20 20)" strokeDasharray={`${p} 100`} />}
          </svg>
          <b>{p}%</b>
        </span>}
      </div>
      {split ? (
        <div className="cps-kp__split">
          {split.map((s) => (
            <div key={s.label}>
              <b className={s.red ? 'is-red' : undefined}>{loading ? <Shimmer width={40} height={13} radius={4} /> : fmt(s.value)}</b>
              <span title={s.label}>{s.label}</span>
            </div>
          ))}
        </div>
      ) : status ? (
        <div className="cps-kp__st">{loading ? <Shimmer width={150} height={12} radius={4} /> : <><i />Status <b title={status}>{status}</b></>}</div>
      ) : null}
    </div>
  );
}

export default function ClmProfileSummary({ label, title, sub, cards, collapsed, onToggle, loading }: {
  label: string;
  title: string;
  sub: string;
  cards: CpsCard[];
  collapsed: boolean;
  onToggle: () => void;
  loading?: boolean;
}) {
  const bodyId = useId();
  return (
    <div className={`mk-wdh cps${collapsed ? ' is-collapsed' : ''}`}>
      <button type="button" className="mk-wdh__header" aria-expanded={!collapsed} aria-controls={bodyId} onClick={onToggle}>
        <span className="mk-wdh__ico">{BARS}</span>
        <span className="mk-wdh__mid">
          <span className="mk-wdh__row">
            <span className="mk-wdh__label">{label}</span>
            <span className="mk-wdh__sep" />
            <span className="mk-wdh__title">{title}</span>
          </span>
          <span className="mk-wdh__sub" title={sub}>{sub}</span>
        </span>
        <span className="mk-wdh__toggle">{CHEVRON}</span>
      </button>
      <div id={bodyId} className="mk-wdh__body" aria-hidden={collapsed}>
        {cards.map((c) => <CpsKpi key={c.label} {...c} loading={loading} />)}
      </div>
    </div>
  );
}
