import { MasterAutoInput, MasterTable, type MasterColumn } from '../../../components/master-kit';
import { Shimmer } from '../../../components/ui/Shimmer';
import './clm-masters.css';

/** The form CSS now lives in clm-masters.css (loaded with this file). Kept so callers outside the
    CLM masters still compile; renders nothing. */
export function ClmKitFormStyles() {
  return null;
}

export function ClmAutoCode({ value, label }: { value: string; label: string }) {
  return <MasterAutoInput value={value} label={label} />;
}

export function ClmCharCount({ len, max }: { len: number; max: number }) {
  return <span className={`clm-kf-cnt${len >= max ? ' is-full' : ''}`}><b>{len}</b>/<b>{max}</b></span>;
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
      <MasterTable columns={cols} rows={Array.from({ length: Math.max(1, rows) }, (_, i) => i)} rowKey={n => n} empty="" />
    </div>
  );
}
