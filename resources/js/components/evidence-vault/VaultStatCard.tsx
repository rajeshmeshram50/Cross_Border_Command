import { useId, type ReactNode } from 'react';
import './evidence-vault.css';

export type VaultStatTone = 'sky' | 'green' | 'rose' | 'teal' | 'violet' | 'amber';

export function VaultStats({ children }: { children: ReactNode }) {
  return <div className="evv-stats">{children}</div>;
}

export function VaultStatCard({ tone, icon, label, value, total, pct: pctOf, caption, split, status, gradient, onClick }: {
  tone: VaultStatTone;
  icon: ReactNode;
  label: string;
  value: number;
  total: number;
  pct?: number;
  caption?: string;
  split?: { done: number | string; open: number | string; doneLabel?: string; openLabel?: string; plain?: boolean };
  status?: { text: string; bad?: boolean };
  gradient?: boolean;
  onClick?: () => void;
}) {
  const arcId = `evv-arc-${useId().replace(/[^\w-]/g, '')}`;
  const pct = pctOf ?? (total > 0 ? Math.round((value / total) * 100) : 0);
  const cap = caption ?? `${value.toLocaleString()} of ${total.toLocaleString()} total`;
  const body = (
    <>
      <span className="evv-stat__glow" aria-hidden="true" />
      <span className="evv-stat__shine" aria-hidden="true" />
      <span className="evv-stat__ic">{icon}</span>
      <span className="evv-stat__lbl">{label}</span>
      <span className="evv-stat__val">{value.toLocaleString()}</span>
      <span className="evv-stat__cap" title={cap}>{cap}</span>
      <span className="evv-stat__dial">
        <svg viewBox="0 0 40 40" aria-hidden="true">
          {gradient && <defs><linearGradient id={arcId} x1="0" y1="0" x2="0" y2="1"><stop offset="0" style={{ stopColor: 'var(--c1)' }} /><stop offset="1" style={{ stopColor: 'var(--c2)' }} /></linearGradient></defs>}
          <circle className="evv-stat__ring" cx="20" cy="20" r="16" pathLength={100} />
          {pct > 0 && <circle className="evv-stat__arc" cx="20" cy="20" r="16" pathLength={100} transform="rotate(-90 20 20)" strokeDashoffset={100 - pct} style={gradient ? { stroke: `url(#${arcId})` } : undefined} />}
        </svg>
        <span className="evv-stat__pct">{pct}%</span>
      </span>
      {split ? (
        <span className={split.plain ? 'evv-stat__split is-plain' : 'evv-stat__split'}>
          <span><b>{split.done.toLocaleString()}</b><small>{split.doneLabel ?? 'uploaded'}</small></span>
          <span className={split.plain ? undefined : 'is-pd'}><b>{split.open.toLocaleString()}</b><small>{split.openLabel ?? 'pending'}</small></span>
        </span>
      ) : status ? (
        <span className={status.bad ? 'evv-stat__status is-bad' : 'evv-stat__status'}><i />Status <b>{status.text}</b></span>
      ) : null}
    </>
  );
  const cls = `evv-stat is-${tone}`;
  return onClick
    ? <button type="button" className={`${cls} is-link`} onClick={onClick}>{body}</button>
    : <div className={cls}>{body}</div>;
}
