import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  MasterFieldSkeleton, MasterFormGrid, MasterHeader, MasterHeaderButton, MasterListEmpty, MasterPage, MasterPopup, MasterPopupButton, MasterPopupCard, MasterScrollArea, MasterSearch,
  MasterTable, MasterTabs, MasterToolbar, MkAction, MkBadge, MkClip, MkDash, MkEntity, MkId, MkLine, MkPill, MkStack, MkSwitch, MkTag,
  type MasterColumn, type MasterPopupSize, type MkTone,
} from '../../components/master-kit';
import { ClmTableSkeleton } from '../clm/shared/clmKitForm';
import { Shimmer } from '../../components/ui/Shimmer';
import AnimatedNumber from '../../components/ui/AnimatedNumber';
import { cvApi, CvApiError, type CredentialRow, type Meta, type Risk, type Twofa, type TypeDef } from './cvApi';
import { CV_ICONS } from './cvIcons';
import './credvault.css';
import './credvault-app.css';

export function Svg({ icon, d, size = 14, sw = 2.2, stroke = 'currentColor', className }: {
  icon?: string; d?: string; size?: number; sw?: number; stroke?: string; className?: string;
}) {
  const inner = d ?? (icon ? (CV_ICONS[icon] ?? (/^M/.test(icon) ? `<path d="${icon}"/>` : icon)) : '');
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth={sw}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}
      dangerouslySetInnerHTML={{ __html: inner }} />
  );
}

export const IC = {
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  unlock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  key: '<path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/>',
  shieldAlert: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/>',
  view: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  del: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
  chevDown: '<polyline points="6 9 12 15 18 9"/>',
  chevLeft: '<polyline points="15 18 9 12 15 6"/>',
  chevRight: '<polyline points="9 18 15 12 9 6"/>',
  close: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
  pulse: '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/><polyline points="3.5 12 8 12 10 9 13 15 15 12 20.5 12"/>',
  log: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><line x1="10" y1="9" x2="8" y2="9"/>',
  bin: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
  restore: '<polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>',
  dash: '<rect x="3" y="3" width="7" height="9"/><rect x="14" y="3" width="7" height="5"/><rect x="14" y="12" width="7" height="9"/><rect x="3" y="16" width="7" height="5"/>',
  policy: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/>',
  backup: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/>',
  req: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><polyline points="16 11 18 13 22 9"/>',
  globe: '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  tag: '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/>',
  sharedWithYou: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 7a4 4 0 1 0 0 .01M23 21v-2a4 4 0 0 0-3-3.87',
} as const;

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

export function fmtDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '—' : `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}
export function fmtDay(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '—' : `${pad(d.getDate())} ${MON[d.getMonth()]} ${d.getFullYear()}`;
}
export function fmtTime(iso?: string | null, seconds = false): string {
  if (!iso) return '';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '' : `${pad(d.getHours())}:${pad(d.getMinutes())}${seconds ? ':' + pad(d.getSeconds()) : ''}`;
}
export function timeAgo(iso?: string | null): string {
  if (!iso) return '—';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
export function mmss(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
}
export function initials(name?: string | null): string {
  const p = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  return ((p[0]?.[0] ?? '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase() || '?';
}
export function bytes(n?: number | null): string {
  if (!n && n !== 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}
export const cap = (s?: string | null) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
export function errMsg(e: unknown, fallback = 'Something went wrong. Please try again.'): string {
  return e instanceof CvApiError || e instanceof Error ? e.message || fallback : fallback;
}

export function useCvMeta(): {
  meta: Meta | null;
  typeOf: (key?: string | null) => TypeDef | undefined;
  error: string | null;
  reload: () => Promise<void>;
} {
  // Starts from the cached /meta when it is already here, so the form opens on
  // its content instead of flashing a loader for a frame.
  const [meta, setMeta] = useState<Meta | null>(() => cvApi.peekMeta());
  const [error, setError] = useState<string | null>(null);
  const on = useRef(true);
  const reload = useCallback(() => cvApi.meta()
    .then(m => { if (on.current) { setMeta(m); setError(null); } })
    .catch(e => { if (on.current) setError(errMsg(e)); }), []);
  useEffect(() => { on.current = true; reload(); return () => { on.current = false; }; }, [reload]);
  const byKey = useMemo(() => new Map((meta?.types ?? []).map(t => [t.key, t])), [meta]);
  return { meta, typeOf: (key) => (key ? byKey.get(key) : undefined), error, reload };
}

export function useNow(active = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { if (!active) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [active]);
  return now;
}

export function CvPage({ className, children }: { className?: string; children: ReactNode }) {
  return <MasterPage className={`cvx ${className ?? ''}`}>{children}</MasterPage>;
}

export function CvStrip({ icon, title, sub, actions, brief }: {
  icon: string; title: string; sub: string; actions?: ReactNode;
  /** The "What We Are Doing Here" box under the strip. */
  brief?: { sub: string; steps: { icon: string; title: string; desc: string }[] };
}) {
  return (
    <MasterHeader icon={<Svg d={icon} />} title={title} subtitle={sub} actions={actions}
      brief={brief && { label: title, subtitle: brief.sub, steps: brief.steps.map(s => ({ ...s, icon: <Svg d={s.icon} /> })) }} />
  );
}

export function StripBtn({ icon, children, onClick, ghost, disabled, title }: {
  icon: string; children: ReactNode; onClick?: () => void; ghost?: boolean; disabled?: boolean; title?: string;
}) {
  return <MasterHeaderButton ghost={ghost} onClick={onClick} disabled={disabled} title={title}><Svg d={icon} />{children}</MasterHeaderButton>;
}

/**
 * Sizes ref's element to reach the page footer: apply(px) gets the room left
 * below its top (at least `min`), again on resize and whenever a block above it
 * (box's previous siblings, e.g. a folding brief) changes height.
 */
export function useFillToFoot(ref: RefObject<HTMLElement | null>, apply: (el: HTMLElement, px: number) => void, min = 240, box?: () => Element | null) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const scroller = el.closest('.main-content') as HTMLElement | null;
      const top = scroller
        ? el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
        : el.getBoundingClientRect().top + (document.scrollingElement?.scrollTop ?? 0);
      const space = scroller ? scroller.clientHeight : window.innerHeight;
      // The footer is a sibling of .main-content (its own 40px slot below the scroller), so the
      // scroller's height already leaves it out — only a footer inside the scroller takes room here.
      // What is left below is .page-content's 8px bottom padding.
      const footEl = document.querySelector('footer.footer') as HTMLElement | null;
      const foot = footEl && (!scroller || scroller.contains(footEl)) ? footEl.offsetHeight : 0;
      apply(el, Math.max(min, Math.floor(space - top - (foot > 0 ? foot + 8 : scroller ? 8 : 15))));
    };
    fit();
    window.addEventListener('resize', fit);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : undefined;
    const from = box ? box() : el;
    for (let s = from?.previousElementSibling; s; s = s.previousElementSibling) ro?.observe(s);
    return () => { window.removeEventListener('resize', fit); ro?.disconnect(); };
  // apply and box are fixed per call site.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [min]);
}

export interface CvTab { key: string; label: string; icon: string; count?: number | null }
/** The toolbar above a list: tabs, the search box and anything after it. */
export function CvTabsRow({ tabs, active, onTab, search, onSearch, searchName, placeholder = 'Search...', extra, after }: {
  tabs: CvTab[]; active: string; onTab: (k: string) => void;
  /** Handed over once typing pauses, trimmed (MasterSearch). */
  search?: string; onSearch?: (v: string) => void; searchName?: string; placeholder?: string; extra?: ReactNode;
  /** Rendered after the search box (e.g. the row's main action button). */
  after?: ReactNode;
}) {
  return (
    <MasterToolbar tabs={<MasterTabs tabs={tabs.map(t => ({ ...t, icon: <Svg icon={t.icon} /> }))} value={active} onChange={onTab} />}>
      {extra}
      {onSearch && <MasterSearch name={searchName ?? 'credvault-search'} value={search ?? ''} onSearch={onSearch} placeholder={placeholder} />}
      {after}
    </MasterToolbar>
  );
}

/** The rows area of a list: skeleton while loading, `empty` when there is nothing, else the table. */
export function CvTable<R>({ columns, rows, rowKey, rowClassName, loading, skeletonRows = 8, empty }: {
  columns: MasterColumn<R>[]; rows: R[]; rowKey: (row: R, index: number) => string | number; rowClassName?: (row: R) => string | undefined;
  loading: boolean; skeletonRows?: number; empty: ReactNode;
}) {
  return (
    <MasterScrollArea>
      {loading ? <ClmTableSkeleton columns={columns} rows={skeletonRows} />
        : !rows.length ? empty
          : <MasterTable columns={columns} rows={rows} rowKey={rowKey} rowClassName={rowClassName} empty="" />}
    </MasterScrollArea>
  );
}

export function CvEmpty({ icon = IC.lock, title, sub, action }: { icon?: string; title: string; sub: string; action?: ReactNode }) {
  return <MasterListEmpty icon={<Svg d={icon} />} title={title}>{sub}{action && <> {action}</>}</MasterListEmpty>;
}

/** The add / edit form while the credential loads: the real section cards, each with label + input placeholders. */
export function ShimCredForm({ sections = [4, 6, 3, 4] }: { sections?: number[] }) {
  return (
    <>
      {sections.map((n, s) => (
        <MasterPopupCard key={s} icon={<Svg d={IC.lock} />} title={<Shimmer width={150 + (s % 2) * 40} height={11} />} sub={<Shimmer width={240 + (s % 3) * 50} height={8} />}>
          <MasterFormGrid cols={4}>
            {Array.from({ length: n }, (_, f) => <MasterFieldSkeleton key={f} />)}
          </MasterFormGrid>
        </MasterPopupCard>
      ))}
    </>
  );
}

/** Kit popup whose body still takes CredVault's own (.cvx / #crd-host) field styles. */
export function CvPopup({ icon, bodyClass, children, ...rest }: {
  icon: string; title: string; titleTag?: ReactNode; sub?: ReactNode; size?: MasterPopupSize; width?: number; zIndex?: number; busy?: boolean; onClose: () => void;
  stages?: ReactNode; footerStart?: ReactNode; footer?: ReactNode; bodyClass?: string; children: ReactNode;
}) {
  return (
    <MasterPopup {...rest} icon={<Svg icon={icon} />}>
      <div className="cvx"><div id="crd-host"><div className={`cv-pop ${bodyClass ?? ''}`}>{children}</div></div></div>
    </MasterPopup>
  );
}

export function ConfirmModal({ title, sub, icon, cred, points, ackLabel, confirmLabel, confirmIcon, busy, busyLabel, onConfirm, onClose, children }: {
  title: string; sub?: ReactNode; icon: string;
  cred?: { icon?: string; name: string; code: string; meta?: string; risk?: Risk };
  points?: { icon: string; title: ReactNode; text: ReactNode }[];
  ackLabel?: ReactNode; confirmLabel: string; confirmIcon?: string; busy?: boolean; busyLabel?: string;
  onConfirm: () => void; onClose: () => void; children?: ReactNode;
}) {
  const [ack, setAck] = useState(!ackLabel);
  return (
    <CvPopup size="narrow" icon={icon} title={title} sub={sub} busy={busy} onClose={onClose}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={busy} disabled={!ack} onClick={onConfirm}>
          {confirmIcon && <Svg d={confirmIcon} />}{busy ? busyLabel ?? 'Working…' : confirmLabel}
        </MasterPopupButton>
      </>}>
      {cred && (
        <div className="mb-cred">
          <MkEntity icon={<Svg icon={cred.icon ?? 'lock'} />} title={cred.name} maxChars={32}><MkLine><MkTag>{cred.code}</MkTag>{cred.meta}</MkLine></MkEntity>
          {cred.risk && <RiskFlag risk={cred.risk} />}
        </div>
      )}
      {points && points.length > 0 && (
        <div className="mb-pts">
          {points.map((p, i) => (
            <div className="mb-pt" key={i}><span><Svg d={p.icon} size={13} /></span><div><b>{p.title}</b><small>{p.text}</small></div></div>
          ))}
        </div>
      )}
      {children}
      {ackLabel && (
        <label className="mb-ack">
          <input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} />
          <span className="dl-ack__box"><Svg icon="check" size={11} sw={3.2} /></span>
          <span>{ackLabel}</span>
        </label>
      )}
    </CvPopup>
  );
}

let lastCopyId = 0;

function clearClipboard(id: number) {
  if (lastCopyId !== id) return;
  navigator.clipboard.writeText('').then(() => {}, () => {
    const retry = () => {
      if (document.visibilityState !== 'visible') return;
      window.removeEventListener('focus', retry);
      document.removeEventListener('visibilitychange', retry);
      if (lastCopyId !== id) return;
      navigator.clipboard.writeText('').then(() => {}, () => { });
    };
    window.addEventListener('focus', retry);
    document.addEventListener('visibilitychange', retry);
  });
}

export async function copyText(text: string, clearAfter = 0): Promise<void> {
  await navigator.clipboard.writeText(text);
  const id = ++lastCopyId;
  if (clearAfter > 0) setTimeout(() => clearClipboard(id), clearAfter * 1000);
}

const STR_LV = ['', 'weak', 'fair', 'good', 'strong'];

const RISK_TONE: Record<string, MkTone> = { low: 'green', medium: 'amber', high: 'red', critical: 'crimson' };
/** The kit switch with its text beside it; the whole row switches it. */
export function CvSwitch({ on, text, sub, title, disabled, onChange }: {
  on: boolean; text: string; sub?: ReactNode;
  /** Tooltip, e.g. why it is locked. */
  title?: string; disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className={`cv-sw${on ? ' is-on' : ''}${disabled ? ' is-off' : ''}`} onClick={disabled ? undefined : () => onChange(!on)}>
      <MkSwitch on={on} label={title ?? text} disabled={disabled} onClick={() => onChange(!on)} />
      <span className="cv-sw__t"><b>{text}</b>{sub && <small>{sub}</small>}</span>
    </div>
  );
}

/** KPI tile: accent rail on the left, icon tile on the right, count-up value. */
export function CvKpi({ tone, icon, label, value, tag, sub, title, active, onClick }: {
  tone: 'teal' | 'sky' | 'amber' | 'rose' | 'green'; icon: string; label: string;
  /** null while loading. */
  value: number | null;
  tag?: ReactNode; sub: string; title?: string; active?: boolean; onClick?: () => void;
}) {
  const body = (
    <>
      <span className="cv-kpi__t">
        <small>{label}</small>
        <span className="cv-kpi__v"><b>{value === null ? '—' : <AnimatedNumber value={value} />}</b>{tag && <em>{tag}</em>}</span>
        <span className="cv-kpi__s">{sub}</span>
      </span>
      <span className="cv-kpi__ico"><Svg d={icon} size={17} /></span>
    </>
  );
  const cls = `cv-kpi cv-kpi--${tone}${active ? ' is-active' : ''}`;
  return onClick
    ? <button type="button" className={cls} title={title} aria-pressed={active} onClick={onClick}>{body}</button>
    : <div className={cls} title={title}>{body}</div>;
}

export function RiskFlag({ risk }: { risk: string }) {
  return <span className="cv-risk"><MkPill dot tone={RISK_TONE[risk] ?? 'grey'}>{cap(risk)}</MkPill></span>;
}

export function StrengthCell({ row }: { row: Pick<CredentialRow, 'has_password' | 'strength' | 'strength_level'> }) {
  if (!row.has_password) return <MkPill tone="grey">N/A</MkPill>;
  const pct = row.strength_level * 25;
  const lv = STR_LV[row.strength_level] || 'weak';
  return (
    <div className={`mv-sg mv-sg--${lv}`} title={`Password strength: ${row.strength ?? ''} · ${pct}/100`}>
      <div className="mv-sg__top">
        <span className="mv-sg__lbl"><i />{row.strength}</span>
        <span className="mv-sg__sc">{pct}<small>/100</small></span>
      </div>
      <div className="mv-sg__track"><span className="mv-sg__fill" style={{ width: `${pct}%` }} /><span className="mv-sg__knob" style={{ left: `${pct}%` }} /></div>
    </div>
  );
}

export const typeHasTwofa = (T?: TypeDef) => !!T && (T.twofa || T.fields.some(f => f.key === 'twofa' && f.kind === 'toggle'));

export function TwofaCell({ twofa, type }: { twofa: Twofa; type?: TypeDef }) {
  const supported = type ? typeHasTwofa(type) || twofa === 'yes' : twofa !== 'na';
  if (!supported) return <MkPill tone="grey">N/A</MkPill>;
  return twofa === 'yes' ? <MkPill tone="cyan" icon={<Svg icon="shield" />}>Enabled</MkPill> : <MkPill tone="grey">Disabled</MkPill>;
}

export function NameCell({ row, typeIcon, sub }: {
  row: { name: string; url?: string | null; access?: CredentialRow['access'] }; typeIcon?: string;
  /** Replaces the web address line. */
  sub?: ReactNode;
}) {
  const url = row.url ?? '';
  const urlIcon = row.access?.via === 'share' ? IC.sharedWithYou : (/^https?:|\.[a-z]{2,}/i.test(url) ? 'globe' : 'tag');
  return (
    <MkEntity icon={<Svg icon={typeIcon ?? 'lock'} />} title={row.name}>
      {sub ? <MkLine>{sub}</MkLine> : url && <MkLine icon={<Svg icon={urlIcon} />}><MkClip text={url} max={26} /></MkLine>}
    </MkEntity>
  );
}

export function CategoryCell({ label, group }: { label: string; group: string }) {
  return <MkStack><MkTag>{label}</MkTag><MkLine>{group}</MkLine></MkStack>;
}

/** A person: initials, name and what stands under it. */
export function PersonCell({ name, initials: ini, children }: { name?: string | null; initials?: string | null; children?: ReactNode }) {
  return <MkEntity icon={ini || initials(name)} title={name || '—'}>{children}</MkEntity>;
}
export const ScopeBadge = ({ scope }: { scope?: string | null }) => (scope ? <MkBadge tone="teal">{scope === 'team' ? 'Team' : 'Personal'}</MkBadge> : null);

export function OwnerCell({ row }: { row: Pick<CredentialRow, 'owner' | 'scope'> & { access?: CredentialRow['access'] } }) {
  return (
    <PersonCell name={row.owner.is_me ? 'You' : row.owner.name} initials={row.owner.initials ?? initials(row.owner.name)}>
      {row.access?.via === 'share' ? <MkBadge tone="green">Shared with you</MkBadge> : <ScopeBadge scope={row.scope} />}
    </PersonCell>
  );
}

/** A date over a small line: the time, unless `sub` says otherwise. */
export function DateCell({ iso, sub }: { iso?: string | null; sub?: ReactNode }) {
  return iso ? <MkStack><MkId>{fmtDay(iso)}</MkId><MkLine>{sub ?? fmtTime(iso)}</MkLine></MkStack> : <MkDash />;
}

export function ActBtn({ icon, title, onClick, tone, disabled }: {
  icon: string; title: string; onClick: () => void; tone?: 'edit'; disabled?: boolean;
}) {
  return <MkAction soft={tone !== 'edit'} icon={<Svg d={icon} />} label={title} disabled={disabled} onClick={onClick} />;
}
