import { useMemo, useState } from 'react';
import { MasterSubTabs } from '../../../../components/master-kit';
import { colFormat, colL, colType, type ImportCol } from './importColumns';

/* Shared Import Bulk pieces: line icons and the Step 1 template preview (data + Instructions sheets). */

export const Svg = ({ d, size = 14, w = 2.2 }: { d: string; size?: number; w?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w}
    strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: d }} />
);
export const ICO = {
  up: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
  dl: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  xls: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="19"/><line x1="16" y1="13" x2="8" y2="19"/>',
  info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
  alert: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  // drawn asterisk: a typed "*" sits high in the line, this one is dead-centre
  star: '<line x1="12" y1="3" x2="12" y2="21"/><line x1="4.2" y1="7.5" x2="19.8" y2="16.5"/><line x1="19.8" y1="7.5" x2="4.2" y2="16.5"/>',
  grid: '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="9" x2="9" y2="21"/>',
  doc: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/>',
};

/** Text-like columns sit left; codes, numbers and list values are centred. */
const isLeft = (c: ImportCol) => !c.l && (!c.t || c.t === 'text' || c.t === 'url' || c.t === 'email');
const colWidth = (c: ImportCol) => Math.max(120, Math.min(260, c.w * 7.2));

type PreviewProps = {
  /** Text beside the tabs on the data tab; default says to scroll sideways. */
  dataHint?: string;
  cols: ImportCol[];
  /** Dropdown values per list key (Instructions sheet). */
  lists: Record<string, string[]>;
  /** The one example record, keyed by column key. */
  sample: Record<string, string>;
  /** Section key → band title and icon. */
  sections: Record<string, { name: string; icon: string }>;
  /** Name of the data sheet tab ("Products", "Suppliers"). */
  sheet: string;
  /** How a value reads on screen (units, % …); plain text by default. */
  showVal?: (c: ImportCol, v: string) => string;
  /** Which columns sit left (default: text-like ones). */
  left?: (c: ImportCol) => boolean;
  /** Column width in px (default: the Excel width scaled). */
  width?: (c: ImportCol) => number;
  /** Most list values listed per column in Instructions; the rest are counted. Default: all. */
  listShown?: number;
  /** Instructions: first column is "#" with the Excel column letter (A, B, C) instead of Sr. No. */
  letters?: boolean;
};

const plain = (_c: ImportCol, v: string) => v;

/** Step 1 preview: the data sheet (section bands, header, one example row) and the Instructions sheet. */
export function TemplatePreview({ cols, lists, sample, sections, sheet, showVal = plain, left: leftOf = isLeft, width = colWidth, listShown = Infinity, dataHint, letters }: PreviewProps) {
  const [tab, setTab] = useState<'data' | 'ins'>('data');

  // Consecutive columns of one section share a band.
  const bands = useMemo(() => {
    const out: Array<{ s: string; n: number }> = [];
    cols.forEach((c, i) => { if (i && cols[i - 1].s === c.s) out[out.length - 1].n++; else out.push({ s: c.s, n: 1 }); });
    return out;
  }, [cols]);

  const hint = tab === 'data'
    ? (dataHint ?? `Scroll sideways to see all ${cols.length} columns · 1 example record`)
    : 'What each column means, whether it is required and the values it accepts';

  return (
    <>
      <div className="ibp-tabsrow">
        <MasterSubTabs flush ariaLabel="Template preview" value={tab} onChange={setTab} tabs={[
          { key: 'data', label: sheet, icon: <Svg d={ICO.grid} size={12} />, count: cols.length },
          { key: 'ins', label: 'Instructions', icon: <Svg d={ICO.doc} size={12} />, count: cols.length },
        ]} />
        <span className="ibp-hint"><Svg d={ICO.info} size={12} /><span>{hint}</span></span>
      </div>

      <div className="ibp-pv">
        {tab === 'data' ? (
          <div className="ibp-scroll">
            <table className="ibp-tbl">
              <colgroup>{cols.map(c => <col key={c.k} style={{ width: width(c) }} />)}</colgroup>
              <thead>
                <tr className="ibp-band">
                  {bands.map((b, i) => (
                    <th key={i} colSpan={b.n}><span><Svg d={sections[b.s].icon} size={12} />{sections[b.s].name}<em>{b.n}</em></span></th>
                  ))}
                </tr>
                <tr className="ibp-hdr">
                  {cols.map((c, i) => {
                    const [t, m] = colType(c);
                    return (
                      <th key={c.k} title={c.n}>
                        <div className="ibp-h"><b className="ibp-l">{colL(i)}</b><span>{c.h}{c.req && <i>*</i>}</span><em className={`ibp-ty ibp-ty--${m}`}>{t}</em></div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                <tr className="ibp-row">
                  {cols.map(c => {
                    const v = sample[c.k] ?? '';
                    const left = leftOf(c);
                    let body;
                    if (c.t === 'code' && !c.l && v) body = <span className="ibp-code">{v}</span>;
                    else if (c.t === 'int') body = <span className="ibp-days">{v}<small>days</small></span>;
                    else body = <span className={`ibp-v${c.t === 'num' ? ' ibp-v--n' : ''}`}>{v ? showVal(c, v) : <i>—</i>}</span>;
                    return <td key={c.k} className={left ? undefined : 'c'}>{body}</td>;
                  })}
                </tr>
              </tbody>
            </table>
          </div>
        ) : (
          <div className="ibp-scroll ibp-scroll--v">
            <table className="ibp-itbl">
              <colgroup><col /><col /><col /><col /><col /><col /></colgroup>
              <thead><tr><th className="ibp-rn">{letters ? '#' : 'Sr. No'}</th><th>Column</th><th>Form Section</th><th className="c">Required</th><th>Allowed Values / Format</th><th>Notes</th></tr></thead>
              <tbody>
                {cols.map((c, i) => {
                  const cond = !c.req && /Required when/.test(c.n);
                  const opts = c.l ? lists[c.l] ?? [] : [];
                  return (
                    <tr key={c.k}>
                      <td className="ibp-rn">{letters ? colL(i) : i + 1}</td>
                      <td><b>{c.h}</b>{c.req && <i className="ibp-star">*</i>}</td>
                      <td><span className="ibp-secchip">{sections[c.s].name}</span></td>
                      <td className="c"><span className={`ibp-req ibp-req--${c.req ? 'y' : cond ? 'c' : 'n'}`}>{c.req ? 'Required' : cond ? 'Conditional' : 'Optional'}</span></td>
                      <td>
                        <div className="ibp-vals">
                          {opts.length
                            ? <>
                                {opts.slice(0, listShown).map(v => <span key={v} className="ibp-chip2" title={showVal(c, v)}>{showVal(c, v)}</span>)}
                                {opts.length > listShown && <span className="ibp-fmt">+{opts.length - listShown} more in the template</span>}
                                {c.multi && <span className="ibp-fmt">· comma-separated for more than one</span>}
                              </>
                            : <span className="ibp-fmt">{c.l ? 'Pick from the list' : colFormat(c)}</span>}
                        </div>
                      </td>
                      <td className="ibp-note">{c.n}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
