import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import { MkSpin } from '../../../../components/master-kit';
import Tooltip from '../../../../components/ui/Tooltip';
import { CdeSvg } from './ClmDocChrome';
import './clm-clause-picker.css';

type ClauseRow = { id: number; code: string; clause_type: string; name: string; content: string | null };
type TypeRow = { id: number; code: string; name: string; in_use?: number };

const PER_PAGE = 5;
const SNIPPET_FITS = 140;

const I = {
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><line x1="9" y1="7" x2="16" y2="7"/><line x1="9" y1="11" x2="14" y2="11"/>',
  search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>',
  info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',
  filter: '<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>',
  list: '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>',
  prev: '<polyline points="15 18 9 12 15 6"/>',
  next: '<polyline points="9 18 15 12 9 6"/>',
};

const escapeHtml = (s: string) => (s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

const clauseLines = (html: string | null): string[] => {
  if (!html) return [];
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const blocks = [...doc.body.querySelectorAll('p, li, h1, h2, h3, h4, td')].filter(el => !el.querySelector('p, li'));
  const lines = (blocks.length ? blocks.map(el => el.textContent ?? '') : [doc.body.textContent ?? ''])
    .map(t => t.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return lines;
};

const clauseHtml = (c: { name: string; content: string | null }) => {
  const raw = c.content && c.content.trim() ? c.content : '<p></p>';
  return `<h3>${escapeHtml(c.name)}</h3>${raw.replace(/<\/?blockquote\b[^>]*>/gi, '')}`;
};

const headingsIn = (html: string) => {
  const out = new Set<string>();
  for (const m of html.matchAll(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi)) {
    const text = m[1].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    out.add(norm(text));
  }
  return out;
};

const pageList = (n: number, cur: number): (number | '…')[] => {
  if (n <= 7) return Array.from({ length: n }, (_, i) => i + 1);
  const keep = new Set([1, n, cur - 1, cur, cur + 1].filter(p => p >= 1 && p <= n));
  const out: (number | '…')[] = [];
  [...keep].sort((a, b) => a - b).forEach((p, i, arr) => {
    if (i && p - arr[i - 1] > 1) out.push('…');
    out.push(p);
  });
  return out;
};

type Props = {
  docCode?: string;
  docKind: string;
  documentHtml: string;
  onInsert: (html: string) => void;
  onClose: () => void;
};

export default function ClmClausePicker({ docCode, docKind, documentHtml, onInsert, onClose }: Props) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [qd, setQd] = useState('');
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<ClauseRow[]>([]);
  const [total, setTotal] = useState(0);
  const [allTotal, setAllTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [types, setTypes] = useState<TypeRow[]>([]);
  const [fpOpen, setFpOpen] = useState(false);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const req = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const fpRef = useRef<HTMLDivElement>(null);
  const fbRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { const t = window.setTimeout(() => searchRef.current?.focus(), 40); return () => window.clearTimeout(t); }, []);

  useEffect(() => {
    const t = window.setTimeout(() => setQd(q.trim()), 300);
    return () => window.clearTimeout(t);
  }, [q]);

  useEffect(() => { setPage(1); }, [qd, type]);

  useEffect(() => {
    api.get('/clm/clause-types', { params: { with_clauses: 1, per_page: 200 } })
      .then(r => setTypes(Array.isArray(r.data?.data) ? r.data.data : []))
      .catch(() => setTypes([]));
  }, []);

  useEffect(() => {
    const token = ++req.current;
    setLoading(true);
    setFailed(false);
    api.get('/clm/clause-library', {
      params: { status: 'active', page, per_page: PER_PAGE, ...(qd ? { search: qd } : {}), ...(type ? { clause_type: type } : {}) },
    })
      .then(r => {
        if (token !== req.current) return;
        const data = (Array.isArray(r.data?.data) ? r.data.data : []) as ClauseRow[];
        const t = Number(r.data?.total ?? data.length);
        setRows(data);
        setTotal(t);
        setOpen(new Set());
        if (!qd && !type) setAllTotal(t);
      })
      .catch(() => { if (token === req.current) { setRows([]); setTotal(0); setFailed(true); } })
      .finally(() => { if (token === req.current) setLoading(false); });
  }, [page, qd, type]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      if (fpOpen) setFpOpen(false); else onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [fpOpen, onClose]);

  useEffect(() => {
    if (!fpOpen) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (fpRef.current?.contains(t) || fbRef.current?.contains(t)) return;
      setFpOpen(false);
    };
    document.addEventListener('mousedown', onDown, true);
    return () => document.removeEventListener('mousedown', onDown, true);
  }, [fpOpen]);

  const inDraft = useMemo(() => headingsIn(documentHtml), [documentHtml]);
  const typeCode = useMemo(() => new Map(types.map(t => [norm(t.name), t.code])), [types]);
  const meta = useMemo(() => new Map(rows.map(c => {
    const lines = clauseLines(c.content);
    const text = lines.join(' ');
    const words = text.split(/\s+/).filter(Boolean).length;
    return [c.id, { lines, text, words }];
  })), [rows]);

  const pages = Math.max(1, Math.ceil(total / PER_PAGE));
  const from = total ? (page - 1) * PER_PAGE + 1 : 0;
  const to = Math.min(page * PER_PAGE, total);

  const insert = (c: ClauseRow) => {
    onInsert(`${clauseHtml(c)}<p></p>`);
    toast.success(`Clause ${c.code} inserted`, c.name);
  };
  const toggleOpen = (id: number) => setOpen(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const pickType = (t: string) => { setType(t); setFpOpen(false); };

  const host = document.querySelector('.cde') ?? document.body;

  return createPortal(
    <div className="cdcl-ov" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="cdcl-modal" role="dialog" aria-modal="true" aria-label="Clause Library">
        <div className="cdcl-hd">
          <span className="cdcl-hd__ic"><CdeSvg d={I.book} s={22} w={2} /></span>
          <div className="cdcl-hd__t">
            <b>Clause Library{docCode ? ` · ${docCode}` : ''}</b>
            <small>Pick ready-made clauses from the Clause Library master and insert them into this {docKind} draft.</small>
          </div>
          <button type="button" className="cdcl-x" onClick={onClose} aria-label="Close"><CdeSvg d={I.x} s={15} w={2.4} /></button>
        </div>

        <div className="cdcl-bd">
          <section className="cdcl-sec">
            <div className="cdcl-sh">
              <span className="cdcl-sh__ic"><CdeSvg d={I.list} s={14} /></span>
              <div className="cdcl-sh__t">
                <b>Available Clauses <i>{allTotal ?? '…'}</i></b>
                <small>Active clauses you can drop into the draft — each one is inserted at your cursor position</small>
              </div>
              <label className="cdcl-search">
                <CdeSvg d={I.search} s={14} />
                <input ref={searchRef} value={q} onChange={e => setQ(e.target.value)} placeholder="Search clause name, ID, type or text..." maxLength={100} autoComplete="off" />
              </label>
              <button type="button" ref={fbRef} className={`cdcl-fbtn${fpOpen ? ' is-open' : ''}`} onClick={() => setFpOpen(v => !v)}>
                <CdeSvg d={I.filter} s={14} />Filters{type && <i>1</i>}
              </button>
            </div>

            {fpOpen && (
              <div className="cdcl-fp" ref={fpRef}>
                <div className="cdcl-fp__hd">
                  <b>Filter clauses</b>
                  <button type="button" className="cdcl-fp__rs" onClick={() => pickType('')}>Reset all</button>
                </div>
                <div className="cdcl-fp__bd">
                  <div className="cdcl-fp__g">
                    <small>Clause type</small>
                    <button type="button" className={`cdcl-fo${type ? '' : ' is-on'}`} onClick={() => pickType('')}>
                      <span className="cdcl-fo__r" /><span className="cdcl-fo__l">All types</span><span className="cdcl-fo__n">{allTotal ?? 0}</span>
                    </button>
                    {types.map(t => (
                      <button key={t.id} type="button" className={`cdcl-fo${type === t.name ? ' is-on' : ''}`} onClick={() => pickType(t.name)} title={t.name}>
                        <span className="cdcl-fo__r" /><span className="cdcl-fo__l">{t.name}</span><span className="cdcl-fo__n">{t.in_use ?? 0}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            <div className="cdcl-tw">
              {rows.length > 0 ? (
                <table className="cdcl-tb">
                  <colgroup>
                    <col style={{ width: 80 }} /><col style={{ width: '30%' }} /><col style={{ width: '19%' }} /><col /><col style={{ width: 130 }} />
                  </colgroup>
                  <thead>
                    <tr><th>Sr. No</th><th className="l">Clause</th><th>Clause Type</th><th className="l">Clause Content</th><th>Action</th></tr>
                  </thead>
                  <tbody className={loading ? 'is-busy' : undefined}>
                    {rows.map((c, i) => {
                      const used = inDraft.has(norm(c.name));
                      const shown = open.has(c.id);
                      const m = meta.get(c.id) ?? { lines: [], text: '', words: 0 };
                      const code = typeCode.get(norm(c.clause_type || ''));
                      return [
                        <tr key={c.id} className={`cdcl-r${used ? ' is-used' : ''}${shown ? ' is-open' : ''}`}>
                          <td><span className="cdcl-sr">{from + i}</span></td>
                          <td className="l">
                            <div className="cdcl-cl">
                              <span className="cdcl-av"><CdeSvg d={I.book} s={16} w={2.1} /></span>
                              <div className="cdcl-cl__b">
                                <b title={c.name}>{c.name || 'Untitled clause'}</b>
                                <div className="cdcl-cl__m">
                                  <span className="cdcl-tag">{c.code}</span>
                                  {used && <span className="cdcl-in"><CdeSvg d={I.check} s={9} w={3.2} />In draft</span>}
                                  <span className="cdcl-cl__s">{m.lines.length} line{m.lines.length === 1 ? '' : 's'} · {m.words} word{m.words === 1 ? '' : 's'}</span>
                                </div>
                              </div>
                            </div>
                          </td>
                          <td>
                            <div className="cdcl-ty">
                              <span className="cdcl-pill" title={c.clause_type}>{c.clause_type || '—'}</span>
                              <b>{code || '—'}</b>
                            </div>
                          </td>
                          <td className="l">
                            <Tooltip label={m.text} position="top" maxWidth={420} disabled={m.text.length <= SNIPPET_FITS}>
                              <div className="cdcl-sn">{m.text || '—'}</div>
                            </Tooltip>
                          </td>
                          <td>
                            <div className="cdcl-act">
                              <button type="button" className="cdcl-ab cdcl-ab--p" title={used ? 'Insert again' : 'Insert into draft'} aria-label="Insert clause" onClick={() => insert(c)}>
                                <CdeSvg d={I.plus} s={17} w={3} />
                              </button>
                              <button type="button" className={`cdcl-ab cdcl-ab--g${shown ? ' is-on' : ''}`} title={shown ? 'Hide clause' : 'View clause'} aria-label="View clause" onClick={() => toggleOpen(c.id)}>
                                <CdeSvg d={shown ? I.eyeOff : I.eye} s={16} />
                              </button>
                            </div>
                          </td>
                        </tr>,
                        shown && (
                          <tr key={`${c.id}-x`} className="cdcl-xr">
                            <td colSpan={5}><div className="cdcl-tx"><small>Full clause text</small>{m.lines.join('\n') || '—'}</div></td>
                          </tr>
                        ),
                      ];
                    })}
                  </tbody>
                </table>
              ) : loading ? (
                <div className="cdcl-empty"><MkSpin /><b>Loading clauses…</b></div>
              ) : (
                <div className="cdcl-empty">
                  <span><CdeSvg d={I.search} s={20} /></span>
                  <b>{failed ? 'Could not load clauses' : allTotal ? 'No clauses match' : 'No active clauses yet'}</b>
                  <small>{failed ? 'Close and open the Clause Library again.' : allTotal ? 'Try a different search or filter.' : 'Add clauses in the Clause Library master first.'}</small>
                </div>
              )}
            </div>

            <div className="cdcl-sf">
              <span>
                Showing <b>{from}–{to}</b> of <b>{total}</b> clauses
              </span>
              <span className="cdcl-sf__r">
                {type && (
                  <span className="cdcl-chip" title={type}>
                    Type: {type}
                    <button type="button" onClick={() => setType('')} aria-label="Remove"><CdeSvg d={I.x} s={10} w={3} /></button>
                  </span>
                )}
                {pages > 1 && (
                  <span className="cdcl-pg">
                    <button type="button" className="cdcl-pg__nv" disabled={page < 2} onClick={() => setPage(p => p - 1)} aria-label="Previous page">
                      <CdeSvg d={I.prev} s={13} w={2.6} />Prev
                    </button>
                    {pageList(pages, page).map((p, i) => p === '…'
                      ? <span key={`g${i}`} className="cdcl-pg__gap">…</span>
                      : <button key={p} type="button" className={`cdcl-pg__b${p === page ? ' is-on' : ''}`} onClick={() => setPage(p)}>{p}</button>)}
                    <button type="button" className="cdcl-pg__nv" disabled={page >= pages} onClick={() => setPage(p => p + 1)} aria-label="Next page">
                      Next<CdeSvg d={I.next} s={13} w={2.6} />
                    </button>
                  </span>
                )}
              </span>
            </div>
          </section>
        </div>

        <div className="cdcl-ft">
          <span className="cdcl-ft__n">
            <CdeSvg d={I.info} s={13} />Clauses insert into {docCode ? <span className="cdcl-tag">{docCode}</span> : 'this draft'}
          </span>
          <div className="cdcl-ft__r">
            <button type="button" className="cdcl-btn cdcl-btn--g" onClick={onClose}>Close</button>
            <button type="button" className="cdcl-btn cdcl-btn--p" onClick={onClose}><CdeSvg d={I.check} s={14} w={2.8} />Done</button>
          </div>
        </div>
      </div>
    </div>,
    host,
  );
}
