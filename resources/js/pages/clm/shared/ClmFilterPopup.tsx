import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import api from '../../../api';
import { Shimmer } from '../../../components/ui/Shimmer';
import {
  MasterFormOverlay, MasterFormBox, MasterFormBody, MasterPopupHeader, MasterPopupFooter, MasterPopupCard,
  MasterPopupNote, MasterPopupButton, MasterFilterMultiField, MasterFilterAppliedStrip, MasterIcon,
  type MasterFilterValue,
} from '../../../components/master-kit';

export type ClmFilterValue = Record<string, string>;
export type ClmFilterGroup = {
  key: string; title: string; icon: ReactNode;
  fields: { key: string; label: string; placeholder: string; single?: boolean; search?: boolean }[];
};
type Opt = { value: string | number; label: string; count: number };
type Quick = { key: string; value: string; label: string; description: string; count: number };
type OptionsBody = { total?: number; filters?: Record<string, Opt[]>; quick_filters?: Quick[] };

const ico = (children: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const FUNNEL = ico(<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />);
const BOLT = ico(<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />);

export default function ClmFilterPopup(props: {
  title: string;
  sub: string;
  noun: string;
  nounPlural: string;
  optionsEndpoint: string;
  groups: ClmFilterGroup[];
  quickIcons?: Record<string, ReactNode>;
  quickCount?: number;
  optionLabels?: Record<string, string>;
  applied: ClmFilterValue;
  countFor: (draft: ClmFilterValue) => Promise<number>;
  onApply: (draft: ClmFilterValue) => void;
  onClose: () => void;
}) {
  const { title, sub, noun, nounPlural, optionsEndpoint, groups, quickIcons, quickCount = 4, optionLabels, applied, countFor, onApply, onClose } = props;
  const [draft, setDraft] = useState<MasterFilterValue>(() => Object.fromEntries(Object.entries(applied).filter(([, v]) => v).map(([k, v]) => [k, [v]])));
  const [openKey, setOpenKey] = useState<string | null>(null);
  const singles = useMemo(() => new Set(groups.flatMap(g => g.fields.filter(x => x.single).map(x => x.key))), [groups]);
  const [opts, setOpts] = useState<OptionsBody | null>(null);
  const [match, setMatch] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    api.get<OptionsBody>(optionsEndpoint)
      .then(({ data }) => { if (alive) setOpts(data ?? {}); })
      .catch(() => { if (alive) setOpts({}); });
    return () => { alive = false; };
  }, [optionsEndpoint]);

  const touched = useMemo(() => Object.entries(draft).filter(([, v]) => v?.length), [draft]);
  const picked = useMemo(() => touched.filter(([, v]) => v.length === 1).map(([k, v]) => [k, v[0]] as [string, string]), [touched]);
  const draftKey = JSON.stringify(picked);
  const reqRef = useRef(0);
  useEffect(() => {
    const token = ++reqRef.current;
    setMatch(null);
    const t = setTimeout(() => {
      countFor(Object.fromEntries(picked))
        .then(n => { if (token === reqRef.current) setMatch(n); })
        .catch(() => { if (token === reqRef.current) setMatch(null); });
    }, 150);
    return () => clearTimeout(t);
  }, [draftKey]);

  const setKey = (key: string, values: string[]) => setDraft(d => ({ ...d, [key]: singles.has(key) ? values.slice(-1) : values }));
  const DOT: Record<string, string> = { active: '#10b981', inactive: '#94a3b8', highly: '#ef4444', less: '#10b981', allowed: '#0891b2', not_allowed: '#94a3b8' };
  const labelOf = (key: string, value: string) =>
    optionLabels?.[`${key}:${value}`] ?? opts?.filters?.[key]?.find(o => String(o.value) === value)?.label ?? value;
  const chips = groups.flatMap(g => g.fields).flatMap(f => (draft[f.key] ?? []).map(v => ({
    id: `${f.key}:${v}`, group: f.label, label: labelOf(f.key, v),
    onRemove: () => setDraft(d => ({ ...d, [f.key]: (d[f.key] ?? []).filter(x => x !== v) })),
  })));
  const total = opts?.total ?? null;
  const n = touched.length;

  return (
    <MasterFormOverlay>
      <MasterFormBox className="clm-flt" aria-label={title} onClick={() => setOpenKey(null)}>
        <style>{CSS}</style>
        <MasterPopupHeader form icon={FUNNEL} title={title} sub={sub} onClose={onClose}
          actions={<button type="button" className="mk-fx-clear-all" onClick={() => setDraft({})} disabled={!chips.length}>Clear All</button>} />
        <MasterFilterAppliedStrip
          chips={chips}
          drawerOpen
          emptyText="Pick options below — the match count updates instantly."
          popupSub={title}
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
                  const on = draft[q.key]?.length === 1 && draft[q.key][0] === q.value;
                  return (
                    <button key={`${q.key}:${q.value}`} type="button" className={`clm-flt__qt${on ? ' is-on' : ''}`} aria-pressed={on}
                      onClick={() => setKey(q.key, on ? [] : [q.value])}>
                      <span className="clm-flt__qt-ico">{quickIcons?.[`${q.key}:${q.value}`] ?? BOLT}</span>
                      <span className="clm-flt__qt-t"><b>{q.label}</b><small>{q.description}</small></span>
                      <span className="clm-flt__qt-ck">{MasterIcon.check(10, 2.1)}</span>
                    </button>
                  );
                })}
              </div>
            </MasterPopupCard>
          )}

          {groups.map((g, gi) => (
            <MasterPopupCard key={g.key} icon={g.icon} title={g.title}>
              <div className={`clm-flt__box clm-flt__fields${gi === groups.length - 1 && groups.length > 1 ? ' is-up' : ''}`}>
                {g.fields.map(f => (
                  <MasterFilterMultiField
                    key={f.key}
                    field={{
                      key: f.key, label: f.label, icon: null, placeholder: f.placeholder, loading: !opts, alwaysSearch: f.search,
                      options: (opts?.filters?.[f.key] ?? []).map(o => ({ value: String(o.value), label: optionLabels?.[`${f.key}:${o.value}`] ?? o.label, count: o.count, dot: DOT[String(o.value)] })),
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
          <MasterPopupButton primary onClick={() => { onApply(Object.fromEntries(picked)); onClose(); }}>
            {MasterIcon.check(14, 2.6)}Show Results
          </MasterPopupButton>
        </MasterPopupFooter>
      </MasterFormBox>
    </MasterFormOverlay>
  );
}

const CSS = `
.clm-flt { --mk-form-w: 880px; }
.mk-form.clm-flt > .mk-pop-hd.is-form::after { top: -60px; right: -40px; width: 220px; height: 220px; background: none; border: 26px solid rgba(255, 255, 255, .08); }
.clm-flt__hint { display: flex; align-items: center; gap: 7px; padding: 9px 18px; border-bottom: 1px solid #e6f3f7; background: #fff; font: 600 11.5px/1.3 var(--mk-font, 'DM Sans', sans-serif); color: #475569; }
.clm-flt__hint svg { width: 13px; height: 13px; color: #0891b2; flex-shrink: 0; }
.clm-flt__box { padding: 8px; border: 1px solid #dcebf0; border-radius: 12px; background: linear-gradient(180deg,#f8fcfd,#f3f9fb); }
[data-bs-theme="dark"] .clm-flt__box { background: rgba(255,255,255,.02); border-color: rgba(255,255,255,.08); }
.clm-flt .mk-pop-card { overflow: visible; }
.clm-flt__fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.clm-flt__fields.is-up .mk-fx-menu { top: auto; bottom: 48px; }
@media (max-width: 640px) { .clm-flt__fields { grid-template-columns: 1fr; } }
.clm-flt__quick { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.clm-flt__qt { position: relative; min-height: 56px; display: flex; align-items: center; gap: 11px; min-width: 0; padding: 10px 12px; border: 1px solid #dcebf0; border-radius: 12px; background: linear-gradient(180deg,#fff,#f8fcfd); text-align: left; cursor: pointer; font-family: var(--mk-font, 'DM Sans', sans-serif); transition: border-color .15s, box-shadow .15s, background .15s; }
.clm-flt__qt.is-skel { cursor: default; pointer-events: none; }
.clm-flt__qt.is-skel .clm-flt__qt-t { gap: 5px; }
.clm-flt__qt:hover:not(.is-on) { border-color: #a5e3ee; box-shadow: 0 6px 16px -10px rgba(8,145,178,.5); }
.clm-flt__qt-ico { flex-shrink: 0; width: 34px; height: 34px; display: flex; align-items: center; justify-content: center; border: 1px solid #cdeef4; border-radius: 10px; background: #ecfeff; color: #0891b2; }
.clm-flt__qt-ico svg { width: 15px; height: 15px; }
.clm-flt__qt-t { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.clm-flt__qt-t b { font-size: 12px; font-weight: 800; line-height: 1.2; color: #0c2c3a; }
.clm-flt__qt-t small { overflow: hidden; font-size: 10px; font-weight: 600; line-height: 1.2; color: #7b97a2; white-space: nowrap; text-overflow: ellipsis; }
.clm-flt__qt-n { flex-shrink: 0; min-width: 26px; height: 22px; padding: 0 7px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid #cdeef4; border-radius: 999px; background: #ecfeff; font-size: 10.5px; font-weight: 800; color: #0e7490; }
.clm-flt__qt.is-on { border-color: transparent; background: linear-gradient(135deg,#0e7490,#0891b2 55%,#22d3ee); box-shadow: 0 10px 22px -12px rgba(8,145,178,.9); }
.clm-flt__qt.is-on .clm-flt__qt-ico { border-color: #fff; background: #fff; }
.clm-flt__qt.is-on .clm-flt__qt-t b { color: #fff; }
.clm-flt__qt.is-on .clm-flt__qt-t small { color: rgba(255,255,255,.85); }
.clm-flt__qt.is-on .clm-flt__qt-n { border-color: #fff; background: #fff; }
.clm-flt__qt-ck { position: absolute; top: -6px; right: -6px; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; border: 2px solid #fff; border-radius: 50%; background: #0891b2; color: #fff; opacity: 0; }
.clm-flt__qt.is-on .clm-flt__qt-ck { opacity: 1; }
.clm-flt__m { color: #0e7490; font-weight: 800; }
@media (max-width: 640px) { .clm-flt__quick { grid-template-columns: 1fr; } }
[data-bs-theme="dark"] .clm-flt__hint { background: transparent; border-bottom-color: rgba(255,255,255,.07); color: #cbd5e1; }
[data-bs-theme="dark"] .clm-flt__qt:not(.is-on) { background: var(--mk-d-field, #0f1e26); border-color: var(--mk-d-field-line, rgba(255,255,255,.1)); }
[data-bs-theme="dark"] .clm-flt__qt:not(.is-on):not(.is-skel):hover { background: var(--mk-d-field-hover, #13252e); border-color: rgba(34,211,238,.4); }
[data-bs-theme="dark"] .clm-flt__qt-t b { color: #e2e8f0; }
[data-bs-theme="dark"] .clm-flt__qt:not(.is-on) .clm-flt__qt-t small { color: #8fb1bf; }
[data-bs-theme="dark"] :is(.clm-flt__qt-ico, .clm-flt__qt-n) { background: rgba(34,211,238,.14); border-color: rgba(34,211,238,.35); color: #67e8f9; }
[data-bs-theme="dark"] .clm-flt__qt.is-on { background: linear-gradient(135deg, #0b4f63, var(--mk-teal-700, #0e7490) 55%, var(--mk-teal-600, #0891b2)) border-box; box-shadow: 0 10px 22px -12px rgba(0,0,0,.6); }
[data-bs-theme="dark"] .clm-flt__qt.is-on :is(.clm-flt__qt-ico, .clm-flt__qt-n) { background: rgba(255,255,255,.2); border-color: rgba(255,255,255,.4); color: #fff; }
[data-bs-theme="dark"] .clm-flt__qt-ck { border-color: var(--mk-d-card, #09141a); }
`;
