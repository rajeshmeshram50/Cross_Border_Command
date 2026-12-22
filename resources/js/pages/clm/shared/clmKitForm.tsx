import { MasterAutoInput, MasterTable, type MasterColumn } from '../../../components/master-kit';
import { Shimmer } from '../../../components/ui/Shimmer';

const CSS = `
  .clm-kf-cnt { margin-left: auto; font: 700 10px/1 'DM Sans', sans-serif; color: #94a3b8; letter-spacing: 0; text-transform: none; }
  .clm-kf-cnt.is-full { color: #ef4444; }
  .clm-kf-tg {
    display: flex; align-items: center; gap: 10px; width: 100%; height: 42px; box-sizing: border-box;
    padding: 0 12px; border: 1.5px dashed #bfe9f1; border-radius: 12px; background: #fbfdfe; cursor: pointer;
    transition: border-color .15s, background .15s; user-select: none;
  }
  .clm-kf-tg:hover { border-color: #a5e6f1; background: #fff; }
  .clm-kf-tg.is-locked { cursor: not-allowed; opacity: .6; }
  .clm-kf-tg.is-locked:hover { border-color: inherit; background: inherit; }
  .clm-kf-tg:focus-visible { outline: 2px solid #22d3ee; outline-offset: 2px; }
  .clm-kf-tg.is-on { border-style: solid; border-color: #bfe9f1; background: linear-gradient(135deg,#ecfeff,#f0fdfa); }
  .clm-kf-tg__st { font: 700 12px/1 'DM Sans', sans-serif; color: #64748b; }
  .clm-kf-tg.is-on .clm-kf-tg__st { color: #0e7490; }
  .clm-kf-sw {
    position: relative; display: block; flex: 0 0 38px; width: 38px; height: 22px; border-radius: 999px;
    background: #e2e8f0; box-shadow: inset 0 1px 2px rgba(0,0,0,.12); transition: background .2s;
  }
  .clm-kf-sw > span {
    position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%;
    display: flex; align-items: center; justify-content: center;
    background: #fff; box-shadow: 0 1px 3px rgba(15,23,42,.3); transition: transform .2s;
  }
  .clm-kf-sw > span::after { content: ""; width: 6px; height: 6px; border-radius: 50%; background: #94a3b8; }
  .clm-kf-tg.is-on .clm-kf-sw { background: linear-gradient(135deg,#22d3ee,#0891b2 60%,#0e7490); box-shadow: inset 0 1px 2px rgba(0,0,0,.15); }
  .clm-kf-tg.is-on .clm-kf-sw > span { transform: translateX(16px); }
  .clm-kf-tg.is-on .clm-kf-sw > span::after { background: #0891b2; }
  .mk-form .mk-pop-card + .mk-pop-card { margin-top: 12px; }
  [data-bs-theme="dark"] .clm-kf-tg { background: rgba(255,255,255,.03); border-color: rgba(34,211,238,.3); }
  [data-bs-theme="dark"] .clm-kf-tg.is-on { background: rgba(6,182,212,.12); }
  [data-bs-theme="dark"] .clm-kf-tg__st { color: #cbd5e1; }
  [data-bs-theme="dark"] .clm-kf-tg.is-on .clm-kf-tg__st { color: #67e8f9; }
  [data-bs-theme="dark"] .clm-kf-sw { background: #334155; }

.master-select-menu.clm-tick-menu .master-select-list { scrollbar-gutter: auto; padding: 6px; }
.master-select-menu.clm-tick-menu .master-select-item:last-child { margin-bottom: 0; }
.master-select-menu.clm-tick-menu .master-select-item { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.master-select-menu.clm-tick-menu .master-select-item.active::after { content: ''; flex-shrink: 0; width: 16px; height: 16px; border-radius: 50%; background: linear-gradient(135deg,#22d3ee,#0891b2) border-box; -webkit-mask: none; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23fff' stroke-width='3.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='20 6 9 17 4 12'/%3E%3C/svg%3E"), linear-gradient(135deg,#22d3ee,#0891b2); background-size: 10px 10px, cover; background-position: center; background-repeat: no-repeat; }
.mk-form:is(.seg-form, .auth-form, .qc-form, .cdm-form) > .mk-pop-hd.is-form::after { top: -60px; right: -40px; width: 220px; height: 220px; background: none; border: 26px solid rgba(255, 255, 255, .08); }
`;

export function ClmKitFormStyles() {
  return <style>{CSS}</style>;
}

export function ClmAutoCode({ value, label }: { value: string; label: string }) {
  return <MasterAutoInput value={value} label={label} />;
}

export function ClmCharCount({ len, max }: { len: number; max: number }) {
  return <span className={`clm-kf-cnt${len >= max ? ' is-full' : ''}`}>{len}/{max}</span>;
}

export function ClmSwitchBox({ on, onLabel, offLabel, ariaLabel, onChange, disabled }: {
  on: boolean; onLabel: string; offLabel: string; ariaLabel: string; onChange: (next: boolean) => void; disabled?: boolean;
}) {
  const flip = () => { if (!disabled) onChange(!on); };
  return (
    <div
      className={`clm-kf-tg${on ? ' is-on' : ''}${disabled ? ' is-locked' : ''}`}
      role="switch"
      aria-checked={on}
      aria-disabled={disabled || undefined}
      aria-label={ariaLabel}
      tabIndex={disabled ? -1 : 0}
      onClick={flip}
      onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flip(); } }}
    >
      <span className="clm-kf-sw" aria-hidden="true"><span /></span>
      <span className="clm-kf-tg__st">{on ? onLabel : offLabel}</span>
    </div>
  );
}

const SK_PILL = new Set(['reg', 'bc', 'auth', 'seg', 'st', 'status']);
const SK_ENTITY = new Set(['name', 'cat']);
const skRow = { display: 'flex', alignItems: 'center', gap: 10 } as const;
const skCol = { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 } as const;

function skCell(key: string, i: number) {
  if (key === 'sr') return <Shimmer width={26} height={26} radius={8} />;
  if (key === 'code') return <span style={skCol}><Shimmer width={78} height={22} radius={7} /><Shimmer width={62} height={8} radius={4} /></span>;
  if (SK_ENTITY.has(key)) {
    return (
      <span style={skRow}>
        <Shimmer width={36} height={36} radius={11} />
        <span style={skCol}><Shimmer width={[190, 150, 220, 170][i % 4]} height={12} radius={4} /><Shimmer width={130} height={9} radius={4} /></span>
      </span>
    );
  }
  if (SK_PILL.has(key)) return <span style={{ display: 'inline-flex' }}><Shimmer width={[112, 96, 104][i % 3]} height={24} radius={12} /></span>;
  if (key === 'act') return <span style={{ ...skRow, justifyContent: 'center', gap: 8 }}><Shimmer width={40} height={40} radius={10} /><Shimmer width={40} height={22} radius={11} /></span>;
  return <span style={{ ...skCol, width: '100%' }}><Shimmer width={['92%', '80%', '86%'][i % 3]} height={10} radius={4} /><Shimmer width={['60%', '46%', '70%'][i % 3]} height={10} radius={4} /></span>;
}

export function ClmTableSkeleton<R>({ columns, rows = 8 }: { columns: MasterColumn<R>[]; rows?: number }) {
  const cols: MasterColumn<number>[] = columns.map(c => ({ key: c.key, label: c.label, width: c.width, align: c.align, indent: c.indent, render: (_n, i) => skCell(c.key, i) }));
  return (
    <div aria-busy="true" aria-label="Loading">
      <MasterTable columns={cols} rows={Array.from({ length: Math.max(1, rows) }, (_, i) => i)} rowKey={n => n} empty="" />
    </div>
  );
}
