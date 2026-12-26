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
  .clm-kf-tg__st { font: 700 12.5px/1 var(--font-sans); color: #64748b; }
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
  [data-bs-theme="dark"] .clm-kf-tg { background: rgba(255,255,255,.03); border-color: rgba(34,211,238,.3); }
  [data-bs-theme="dark"] .clm-kf-tg.is-on { background: rgba(6,182,212,.12); }
  [data-bs-theme="dark"] .clm-kf-tg__st { color: #cbd5e1; }
  [data-bs-theme="dark"] .clm-kf-tg.is-on .clm-kf-tg__st { color: #67e8f9; }
  [data-bs-theme="dark"] .clm-kf-sw { background: #334155; }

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

/* Table skeleton: each column's placeholder follows what the real cell draws,
   keyed by the column key the 7 masters share. */
const SK_CSS = `
  .clm-sk-stack { display: inline-flex; flex-direction: column; align-items: center; gap: 5px; vertical-align: middle; }
  .clm-sk-row { display: inline-flex; align-items: center; gap: 6px; vertical-align: middle; }
  .clm-sk-ent { display: flex; align-items: center; gap: 12px; min-width: 0; }
  .clm-sk-body { display: flex; flex-direction: column; gap: 7px; min-width: 0; }
  .clm-sk-txt { display: flex; flex-direction: column; gap: 7px; width: 100%; }
  .clm-sk-act { display: inline-flex; align-items: center; justify-content: center; gap: 10px; vertical-align: middle; }
`;
const SK_PILL = new Set(['reg', 'bc', 'st', 'status']);
const SK_AUTH = new Set(['auth']);
const SK_ENTITY = new Set(['name', 'cat', 'seg']);
const SK_TEXT = new Set(['txt', 'desc', 'purpose', 'params', 'crit']);
const pick = <T,>(list: T[], i: number) => list[i % list.length];

function skEntity(key: string, i: number) {
  const chip = key === 'cat' || key === 'seg';
  return (
    <span className="clm-sk-ent">
      <Shimmer width={36} height={36} radius={11} />
      <span className="clm-sk-body">
        <span className="clm-sk-row">
          <Shimmer width={chip ? pick([140, 110, 160, 125], i) : pick([190, 150, 220, 170], i)} height={12} radius={4} />
          {chip && <Shimmer width={52} height={20} radius={6} />}
        </span>
        {key === 'seg'
          ? <span className="clm-sk-row"><Shimmer width={96} height={9} radius={4} /><Shimmer width={84} height={9} radius={4} /></span>
          : <Shimmer width={key === 'cat' ? 70 : 130} height={9} radius={4} />}
      </span>
    </span>
  );
}

function skCell(key: string, i: number) {
  if (key === 'sr') return <Shimmer width={26} height={26} radius={8} className="clm-sk-row" />;
  if (key === 'code') return <span className="clm-sk-stack"><Shimmer width={74} height={20} radius={7} /><Shimmer width={60} height={10} radius={4} /></span>;
  if (SK_ENTITY.has(key)) return skEntity(key, i);
  if (SK_PILL.has(key)) return <span className="clm-sk-row"><Shimmer width={pick([112, 96, 104], i)} height={24} radius={12} /></span>;
  if (SK_AUTH.has(key)) return <span className="clm-sk-row"><Shimmer width={pick([120, 100, 132], i)} height={24} radius={12} />{i % 2 === 0 && <Shimmer width={28} height={24} radius={12} />}</span>;
  if (key === 'act') return <span className="clm-sk-act"><Shimmer width={40} height={40} radius={10} /><Shimmer width={40} height={22} radius={11} /></span>;
  if (SK_TEXT.has(key)) return <span className="clm-sk-txt"><Shimmer width={pick(['92%', '80%', '86%'], i)} height={10} radius={4} /><Shimmer width={pick(['60%', '46%', '70%'], i)} height={10} radius={4} /></span>;
  return <Shimmer width={pick(['70%', '55%', '64%'], i)} height={10} radius={4} />;
}

export function ClmTableSkeleton<R>({ columns, rows = 8 }: { columns: MasterColumn<R>[]; rows?: number }) {
  const cols: MasterColumn<number>[] = columns.map(c => ({ key: c.key, label: c.label, width: c.width, align: c.align, indent: c.indent, render: (_n, i) => skCell(c.key, i) }));
  return (
    <div aria-busy="true" aria-label="Loading">
      <style>{SK_CSS}</style>
      <MasterTable columns={cols} rows={Array.from({ length: Math.max(1, rows) }, (_, i) => i)} rowKey={n => n} empty="" />
    </div>
  );
}
