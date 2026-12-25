import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import api from '../../../api';
import { Shimmer } from '../../../components/ui/Shimmer';
import {
  MasterFormOverlay, MasterFormBox, MasterFormBody, MasterPopupHeader, MasterPopupFooter, MasterPopupCard,
  MasterPopupNote, MasterPopupButton, MasterFilterMultiField, MasterFilterAppliedStrip, MasterIcon,
  type MasterFilterValue,
} from '../../../components/master-kit';

export type ClmFilterValue = Record<string, string>;
export type ClmFilterGroup = {
  key: string; title: string; icon: ReactNode; counted?: boolean;
  fields: { key: string; label: string; placeholder: string; single?: boolean; search?: boolean; menuMinWidth?: number }[];
};
type Opt = { value: string | number; label: string; count?: number; seg?: { code?: string; reg?: 'hi' | 'lo'; cc?: string } };
type Quick = { key: string; value: string; label: string; description: string; count?: number };
export type ClmFilterOptions = { total?: number; filters?: Record<string, Opt[]>; quick_filters?: Quick[] };
type OptionsBody = ClmFilterOptions;

export const ico = (children: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const FUNNEL = ico(<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />);
const BOLT = ico(<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />);

type ClmFilterPopupBase = {
  title: string;
  sub: string;
  noun: string;
  nounPlural: string;
  optionsEndpoint?: string;
  options?: ClmFilterOptions;
  groups: ClmFilterGroup[];
  quickIcons?: Record<string, ReactNode>;
  quickCount?: number;
  fieldColumns?: 2 | 3;
  width?: number;
  chipGroups?: Record<string, string>;
  optionLabels?: Record<string, string>;
  quickCounts?: boolean;
  onClose: () => void;
};
type ClmFilterPopupProps = ClmFilterPopupBase & (
  | { multi?: false; applied: ClmFilterValue; countFor: (draft: ClmFilterValue) => Promise<number>; onApply: (draft: ClmFilterValue) => void }
  | { multi: true; applied: MasterFilterValue; countFor: (draft: MasterFilterValue) => Promise<number> | number; onApply: (draft: MasterFilterValue) => void }
);

export default function ClmFilterPopup(props: ClmFilterPopupProps) {
  const { title, sub, noun, nounPlural, optionsEndpoint, groups, quickIcons, quickCount = 4, fieldColumns = 2, width, chipGroups, optionLabels, quickCounts, onClose } = props;
  const [draft, setDraft] = useState<MasterFilterValue>(() => props.multi
    ? Object.fromEntries(Object.entries(props.applied).filter(([, v]) => v?.length).map(([k, v]) => [k, [...v]]))
    : Object.fromEntries(Object.entries(props.applied).filter(([, v]) => v).map(([k, v]) => [k, [v]])));
  const [openKey, setOpenKey] = useState<string | null>(null);
  const singles = useMemo(() => new Set(groups.flatMap(g => g.fields.filter(x => x.single).map(x => x.key))), [groups]);
  const multiKeys = useMemo(() => new Set(props.multi ? groups.flatMap(g => g.fields.filter(x => !x.single).map(x => x.key)) : []), [groups, props.multi]);
  const [fetched, setFetched] = useState<OptionsBody | null>(null);
  const opts = props.options ?? fetched;
  const [match, setMatch] = useState<number | null>(null);

  useEffect(() => {
    if (props.options || !optionsEndpoint) return;
    let alive = true;
    api.get<OptionsBody>(optionsEndpoint)
      .then(({ data }) => { if (alive) setFetched(data ?? {}); })
      .catch(() => { if (alive) setFetched({}); });
    return () => { alive = false; };
  }, [optionsEndpoint, props.options]);

  const touched = useMemo(() => Object.entries(draft).filter(([, v]) => v?.length), [draft]);
  const picked = useMemo(() => touched.filter(([, v]) => v.length === 1).map(([k, v]) => [k, v[0]] as [string, string]), [touched]);
  const draftKey = JSON.stringify(props.multi ? touched : picked);
  const reqRef = useRef(0);
  const countDraft = () => (props.multi ? props.countFor(Object.fromEntries(touched)) : props.countFor(Object.fromEntries(picked)));
  const applyDraft = () => (props.multi ? props.onApply(Object.fromEntries(touched)) : props.onApply(Object.fromEntries(picked)));
  useEffect(() => {
    const token = ++reqRef.current;
    setMatch(null);
    const t = setTimeout(() => {
      Promise.resolve(countDraft())
        .then(n => { if (token === reqRef.current) setMatch(n); })
        .catch(() => { if (token === reqRef.current) setMatch(null); });
    }, 150);
    return () => clearTimeout(t);
  }, [draftKey]);

  const setKey = (key: string, values: string[]) => setDraft(d => ({ ...d, [key]: singles.has(key) ? values.slice(-1) : values }));
  const DOT: Record<string, string> = { active: '#10b981', inactive: '#94a3b8', highly: '#ef4444', less: '#10b981', allowed: '#0891b2', not_allowed: '#94a3b8' };
  const labelOf = (key: string, value: string) =>
    optionLabels?.[`${key}:${value}`] ?? opts?.filters?.[key]?.find(o => String(o.value) === value)?.label ?? value;
  const chipFields = [
    ...Object.entries(chipGroups ?? {}).map(([key, label]) => ({ key, label })),
    ...groups.flatMap(g => g.fields),
  ];
  const chips = chipFields.flatMap(f => (draft[f.key] ?? []).map(v => ({
    id: `${f.key}:${v}`, group: f.label, label: labelOf(f.key, v),
    onRemove: () => setDraft(d => ({ ...d, [f.key]: (d[f.key] ?? []).filter(x => x !== v) })),
  })));
  const total = opts?.total ?? null;
  const n = props.multi ? touched.reduce((t, [, v]) => t + v.length, 0) : touched.length;

  return (
    <MasterFormOverlay>
      <MasterFormBox className="clm-flt" aria-label={title} onClick={() => setOpenKey(null)}
        style={width ? { '--mk-form-w': `${width}px` } as CSSProperties : undefined}>
        <style>{CSS}</style>
        <MasterPopupHeader form icon={FUNNEL} title={title} sub={sub} onClose={onClose}
          actions={<button type="button" className="mk-fx-clear-all" onClick={() => setDraft({})} disabled={!chips.length}>Clear All</button>} />
        <MasterFilterAppliedStrip
          chips={chips}
          drawerOpen
          emptyText="Pick options below — the match count updates instantly."
          popupSub={title}
          popupClassName="clm-afp"
          onClearAll={() => setDraft({})}
        />
        <MasterFormBody>
          {!opts && quickCount > 0 && (
            <MasterPopupCard icon={BOLT} title="Quick Filters">
              <div className="clm-flt__box clm-flt__quick" aria-hidden="true">
                {Array.from({ length: quickCount }, (_, i) => (
                  <div key={i} className="clm-flt__qt is-skel">
                    <Shimmer width={34} height={34} radius={10} />
                    <span className="clm-flt__qt-t"><Shimmer width="55%" height={12} radius={4} /><Shimmer width="80%" height={10} radius={4} /></span>
                  </div>
                ))}
              </div>
            </MasterPopupCard>
          )}
          {(opts?.quick_filters?.length ?? 0) > 0 && (
            <MasterPopupCard icon={BOLT} title="Quick Filters">
              <div className="clm-flt__box clm-flt__quick">
                {opts!.quick_filters!.map(q => {
                  const vals = draft[q.key] ?? [];
                  const many = multiKeys.has(q.key);
                  const on = many ? vals.includes(q.value) : vals.length === 1 && vals[0] === q.value;
                  return (
                    <button key={`${q.key}:${q.value}`} type="button" className={`clm-flt__qt${on ? ' is-on' : ''}`} aria-pressed={on}
                      onClick={() => setKey(q.key, many ? (on ? vals.filter(v => v !== q.value) : [...vals, q.value]) : on ? [] : [q.value])}>
                      <span className="clm-flt__qt-ico">{quickIcons?.[`${q.key}:${q.value}`] ?? BOLT}</span>
                      <span className="clm-flt__qt-t"><b>{q.label}</b><small>{q.description}</small></span>
                      {quickCounts && q.count != null && <span className="clm-flt__qt-n">{q.count}</span>}
                      <span className="clm-flt__qt-ck">{MasterIcon.check(10, 2.1)}</span>
                    </button>
                  );
                })}
              </div>
            </MasterPopupCard>
          )}

          {groups.map((g, gi) => (
            <MasterPopupCard key={g.key} icon={g.icon} title={g.title} count={g.counted ? g.fields.reduce((t, f) => t + (draft[f.key]?.length ?? 0), 0) || undefined : undefined}>
              <div className={`clm-flt__box clm-flt__fields${fieldColumns === 3 ? ' is-3' : ''}${gi === groups.length - 1 && groups.length > 1 ? ' is-up' : ''}`}>
                {g.fields.map(f => !opts ? (
                  <div key={f.key} className="clm-flt__fskel" aria-hidden="true">
                    <Shimmer width="40%" height={9} radius={4} />
                    <Shimmer width="100%" height={40} radius={10} />
                  </div>
                ) : (
                  <MasterFilterMultiField
                    key={f.key}
                    field={{
                      key: f.key, label: f.label, icon: null, placeholder: f.placeholder, loading: !opts, alwaysSearch: f.search, menuMinWidth: f.menuMinWidth,
                      options: (opts?.filters?.[f.key] ?? []).map(o => ({ value: String(o.value), label: optionLabels?.[`${f.key}:${o.value}`] ?? o.label, count: o.count, dot: o.seg ? undefined : DOT[String(o.value)], seg: o.seg })),
                    }}
                    selected={draft[f.key] ?? []}
                    open={openKey === f.key}
                    onToggle={() => setOpenKey(k => (k === f.key ? null : f.key))}
                    onClose={() => setOpenKey(null)}
                    onSet={(v) => setKey(f.key, v)}
                    draft={draft}
                    setKey={setKey}
                  />
                ))}
              </div>
            </MasterPopupCard>
          ))}
        </MasterFormBody>
        <MasterPopupFooter start={(
          <MasterPopupNote icon={MasterIcon.info()}>
            {n ? `${n} filter${n > 1 ? 's' : ''} selected` : 'No filters selected'} · <b className="clm-flt__m">{match ?? '…'}</b>
            {total != null ? ` of ${total}` : ''} {total === 1 ? noun : nounPlural} match
          </MasterPopupNote>
        )}>
          <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
          <MasterPopupButton primary onClick={() => { applyDraft(); onClose(); }}>
            {MasterIcon.check(14, 2.6)}Show Results
          </MasterPopupButton>
        </MasterPopupFooter>
      </MasterFormBox>
    </MasterFormOverlay>
  );
}

const CSS = `
.clm-flt { --mk-form-w: 880px; }
.clm-flt .mk-fx-tagv { display: block; line-height: 20px; }
.clm-afp .mk-afp-bd { padding: 8px; }
.clm-afp .mk-afp-sec { gap: 8px; }
.clm-afp .mk-afp-cnt { margin-left: 0; }
.clm-afp .mk-afp-ft { gap: 8px; padding: 8px; }
.clm-afp .mk-afp-del:hover { color: #dc2626; border-color: transparent; background: #fee2e2; box-shadow: 0 3px 9px rgba(220, 38, 38, .22); }
[data-bs-theme="dark"] .clm-afp .mk-afp-del:hover { color: #fca5a5; border-color: transparent; background: rgba(220, 38, 38, .16); box-shadow: none; }
.mk-form.clm-flt > .mk-pop-hd.is-form::after { top: -60px; right: -40px; width: 220px; height: 220px; background: none; border: 26px solid rgba(255, 255, 255, .08); }
.clm-flt__hint { display: flex; align-items: center; gap: 7px; padding: 9px 18px; border-bottom: 1px solid #e6f3f7; background: #fff; font: 600 11.5px/1.3 var(--mk-font, 'DM Sans', sans-serif); color: #475569; }
.clm-flt__hint svg { width: 13px; height: 13px; color: #0891b2; flex-shrink: 0; }
.clm-flt__box { padding: 8px; border: 1px solid #dcebf0; border-radius: 12px; background: linear-gradient(180deg,#f8fcfd,#f3f9fb); }
[data-bs-theme="dark"] .clm-flt__box { background: rgba(255,255,255,.02); border-color: rgba(255,255,255,.08); }
.clm-flt .mk-pop-card { overflow: visible; }
.clm-flt .mk-pop-card::before { inset: -1px; width: auto; border-radius: 16px; background: linear-gradient(180deg, #22d3ee, #0891b2 55%, #0e7490) left top / 4px 100% no-repeat; pointer-events: none; }
.clm-flt__fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.clm-flt__fields.is-up .mk-fx-menu { top: auto; bottom: 48px; }
.clm-flt__fields.is-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
@media (max-width: 640px) { .clm-flt__fields, .clm-flt__fields.is-3 { grid-template-columns: 1fr; } }
.clm-flt__quick { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.clm-flt__qt { position: relative; min-height: 56px; display: flex; align-items: center; gap: 11px; min-width: 0; padding: 10px 12px; border: 1px solid #dcebf0; border-radius: 12px; background: linear-gradient(180deg,#fff,#f8fcfd); text-align: left; cursor: pointer; font-family: 'DM Sans', sans-serif; transition: border-color .15s, box-shadow .15s, background .15s; }
.clm-flt__qt.is-skel { cursor: default; pointer-events: none; }
.clm-flt__qt.is-skel .clm-flt__qt-t { gap: 5px; }
.clm-flt__fskel { display: flex; flex-direction: column; gap: 7px; min-width: 0; padding-top: 2px; }
.clm-flt__qt:hover:not(.is-on) { border-color: #a5e3ee; box-shadow: 0 6px 16px -10px rgba(8,145,178,.5); }
.clm-flt__qt-ico { flex-shrink: 0; width: 34px; height: 34px; display: flex; align-items: center; justify-content: center; border: 1px solid #cdeef4; border-radius: 10px; background: #ecfeff; color: #0891b2; }
.clm-flt__qt-ico svg { width: 15px; height: 15px; }
.clm-flt__qt-t { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.clm-flt__qt-t b { font-size: 12px; font-weight: 800; line-height: 1.2; color: #0c2c3a; }
.clm-flt__qt-t small { overflow: hidden; font-size: 10px; font-weight: 600; line-height: 1.2; color: #7b97a2; white-space: nowrap; text-overflow: ellipsis; }
.clm-flt__qt.is-on { border-color: transparent; background: linear-gradient(135deg,#0e7490,#0891b2 55%,#22d3ee) border-box; box-shadow: 0 10px 22px -12px rgba(8,145,178,.9); }
.clm-flt__qt.is-on .clm-flt__qt-ico { border-color: #fff; background: #fff; }
.clm-flt__qt.is-on .clm-flt__qt-t b { color: #fff; }
.clm-flt__qt.is-on .clm-flt__qt-t small { color: rgba(255,255,255,.85); }
.clm-flt__qt-ck { position: absolute; top: -6px; right: -6px; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; border: 2px solid #fff; border-radius: 50%; background: #0891b2; color: #fff; opacity: 0; }
.clm-flt__qt.is-on .clm-flt__qt-ck { opacity: 1; }
.clm-flt__m { color: #0e7490; font-weight: 800; }
.clm-flt__qt-n { flex-shrink: 0; min-width: 26px; height: 22px; padding: 0 7px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid #cdeef4; border-radius: 999px; background: #ecfeff; font-size: 10.5px; font-weight: 800; color: #0e7490; }
.clm-flt__qt.is-on .clm-flt__qt-n { border-color: #fff; background: #fff; }
@media (max-width: 640px) { .clm-flt__quick { grid-template-columns: 1fr; } }
.clm-flt .mk-fx-opt.mk-fx-sg2 { height: auto; min-height: 48px; gap: 10px; padding: 7px 12px; }
.mk-fx-sg2__t { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.mk-fx-sg2__r1 { display: flex; align-items: center; gap: 6px; min-width: 0; }
.mk-fx-sg2__r1 b { min-width: 0; overflow: hidden; font: 700 12.5px/1.25 'DM Sans', sans-serif; color: #0f172a; white-space: nowrap; text-overflow: ellipsis; }
.mk-fx-sg2__r1 em { flex-shrink: 0; display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border: 1px solid #bfe9f1; border-radius: 6px; background: #ecfeff; font: normal 800 9.5px/1 'DM Sans', sans-serif; color: #0e7490; }
.mk-fx-sg2__t small { display: flex; align-items: center; gap: 5px; font: 500 10.5px/1.2 'DM Sans', sans-serif; color: #64748b; white-space: nowrap; }
.mk-fx-sg2__t small i { flex-shrink: 0; width: 6px; height: 6px; border-radius: 50%; background: #10b981; }
.mk-fx-sg2__t small i.is-hi { background: #ef4444; }
.mk-fx-sg2__sep { flex-shrink: 0; width: 3px; height: 3px; margin: 0 2px; border-radius: 50%; background: #a5c4cf; }
[data-bs-theme="dark"] .clm-flt__hint { background: transparent; border-bottom-color: rgba(255,255,255,.07); color: #cbd5e1; }
[data-bs-theme="dark"] .clm-flt__qt:not(.is-on) { background: var(--mk-d-field, #0f1e26); border-color: var(--mk-d-field-line, rgba(255,255,255,.1)); }
[data-bs-theme="dark"] .clm-flt__qt:not(.is-on):not(.is-skel):hover { background: var(--mk-d-field-hover, #13252e); border-color: rgba(34,211,238,.4); }
[data-bs-theme="dark"] .clm-flt__qt-t b { color: #e2e8f0; }
[data-bs-theme="dark"] .clm-flt__qt:not(.is-on) .clm-flt__qt-t small { color: #8fb1bf; }
[data-bs-theme="dark"] :is(.clm-flt__qt-ico, .clm-flt__qt-n) { background: rgba(34,211,238,.14); border-color: rgba(34,211,238,.35); color: #67e8f9; }
[data-bs-theme="dark"] .clm-flt__qt.is-on { background: linear-gradient(135deg, #0b4f63, var(--mk-teal-700, #0e7490) 55%, var(--mk-teal-600, #0891b2)) border-box; box-shadow: 0 10px 22px -12px rgba(0,0,0,.6); }
[data-bs-theme="dark"] .clm-flt__qt.is-on :is(.clm-flt__qt-ico, .clm-flt__qt-n) { background: rgba(255,255,255,.2); border-color: rgba(255,255,255,.4); color: #fff; }
[data-bs-theme="dark"] .mk-fx-sg2__r1 b { color: #e2e8f0; }
[data-bs-theme="dark"] .mk-fx-sg2__r1 em { border-color: rgba(34,211,238,.3); background: rgba(8,145,178,.16); color: #67e8f9; }
[data-bs-theme="dark"] .mk-fx-sg2__t small { color: #94a3b8; }
[data-bs-theme="dark"] .mk-fx-sg2__sep { background: #475569; }
[data-bs-theme="dark"] .clm-flt__qt-ck { border-color: var(--mk-d-card, #09141a); }
`;
