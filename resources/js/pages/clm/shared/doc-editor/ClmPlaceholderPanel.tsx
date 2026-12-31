import { useDeferredValue, useMemo, useState, type MouseEvent } from 'react';
import { CdeSvg } from './ClmDocChrome';
import {
  PH_FIELDS, withContactDesignation, TABLE_COLUMNS, TABLE_MARKER, buildTableHtml, columnsInTable, replaceTableHtml, tokensIn,
  type PhAccess, type PhField, type PhGroup, type TableKind,
} from '../placeholder-catalog';

const CLEAR_X = '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>';

const I = {
  customer: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  consignee: '<rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>',
  supplier: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>',
  product: '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="3" x2="9" y2="21"/>',
  service: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
  standard: '<rect x="4" y="2" width="16" height="20" rx="2"/><line x1="9" y1="6" x2="9" y2="6.01"/><line x1="15" y1="6" x2="15" y2="6.01"/><line x1="9" y1="10" x2="9" y2="10.01"/><line x1="15" y1="10" x2="15" y2="10.01"/><path d="M10 22v-4h4v4"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
  search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  chevron: '<polyline points="6 9 12 15 18 9"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  tag: '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/>',
};

type GroupKey = PhGroup | 'service';

const SERVICE_ON = false;
type Group = { k: GroupKey; t: string; d: string; f: PhField[]; table?: TableKind; note?: string };

const tableFields = (kind: TableKind): PhField[] => TABLE_COLUMNS[kind].map(c => ({ label: c.label, token: c.key }));

const ALL_GROUPS: Group[] = [
  { k: 'customer', t: 'Customer', d: 'Buying customer details', f: PH_FIELDS.customer },
  { k: 'consignee', t: 'Consignee', d: 'Receiving consignee details', f: PH_FIELDS.consignee },
  { k: 'supplier', t: 'Supplier', d: 'Supplier details for purchase documents', f: PH_FIELDS.supplier },
  { k: 'product', t: 'Product', d: 'Inserted as a table — choose the columns', f: tableFields('product'), table: 'product' },
  { k: 'service', t: 'Service', d: 'Inserted as a table — choose the columns', f: tableFields('service'), table: 'service' },
  {
    k: 'standard', t: 'Standard', d: 'Your company details', f: PH_FIELDS.standard.filter(f => !f.isSignature),
    note: "{{email}} and {{address}} are your company's details — different from {{customer.email}} and {{customer.address}}.",
  },
];

const GROUPS = ALL_GROUPS.filter(g => SERVICE_ON || g.k !== 'service');
const CHIPS: GroupKey[] = ['customer', 'consignee', 'supplier', 'product', ...(SERVICE_ON ? ['service' as const] : []), 'standard'];
const TABLES: TableKind[] = ['product', 'service'];
const DEFAULT_COLS: Record<TableKind, string[]> = {
  product: ['code', 'name', 'quantity', 'hsn_sac'],
  service: ['code', 'name', 'type', 'sac'],
};
const TABLE_NAME: Record<TableKind, string> = { product: 'Product', service: 'Service' };

const WHY: Partial<Record<GroupKey, string>> = {
  customer: 'Available when Applicable Party is Customer or Both',
  consignee: 'Available when Applicable Party is Consignee or Both',
  supplier: 'Available when Applicable Party is a Supplier category',
  product: 'Available for the customer side or a Material / Goods supplier',
  service: 'Available when a service supplier category is selected',
};

const keep = (e: MouseEvent) => e.preventDefault();
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

type Props = {
  access: PhAccess;
  detailsLabel: string;
  content: string;
  onInsertText: (token: string) => void;
  onInsertHtml: (html: string) => void;
  onReplaceHtml: (html: string) => void;
  /** Locks the Product placeholders (Case to Case contracts have no product data). Other callers leave it off. */
  lockProduct?: boolean;
  /** Adds Contact Designation to the party groups (Case to Case contracts only). */
  contactDesignation?: boolean;
};

export default function ClmPlaceholderPanel({ access, detailsLabel, content, onInsertText, onInsertHtml, onReplaceHtml, lockProduct, contactDesignation }: Props) {
  const groups = useMemo(() => (contactDesignation
    ? GROUPS.map(g => (g.k === 'customer' || g.k === 'consignee' || g.k === 'supplier') ? { ...g, f: withContactDesignation(g.f) } : g)
    : GROUPS), [contactDesignation]);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Partial<Record<GroupKey, boolean>>>({});
  const [cols, setCols] = useState<Record<TableKind, Set<string>>>(() => ({
    product: new Set(columnsInTable('product', content) ?? DEFAULT_COLS.product),
    service: new Set(columnsInTable('service', content) ?? DEFAULT_COLS.service),
  }));

  const html = useDeferredValue(content);
  const used = useMemo(() => tokensIn(html), [html]);
  const tableIn = useMemo(() => ({ product: TABLE_MARKER.product.test(html), service: TABLE_MARKER.service.test(html) }), [html]);

  const can = (k: GroupKey) => (k === 'product' && lockProduct) ? false : (k === 'standard' || (k === 'product' && !SERVICE_ON) || access[k]);
  const anyParty = access.customer || access.consignee || access.supplier;
  const kind = access.supplier ? 'Purchase' : anyParty ? 'Sales' : 'No party selected';
  const needle = q.trim().toLowerCase();

  const rows = [...groups]
    .sort((a, b) => Number(can(b.k)) - Number(can(a.k)))
    .map(g => ({ g, items: needle ? g.f.filter(f => `${f.label} ${f.token} ${g.t}`.toLowerCase().includes(needle)) : g.f }))
    .filter(r => !needle || r.items.length);

  let usedCount = 0;
  let available = 0;
  groups.forEach(g => {
    if (g.table || !can(g.k)) return;
    available += g.f.length;
    usedCount += g.f.filter(f => used.has(f.token)).length;
  });

  const isOpen = (k: GroupKey) => !!needle || (open[k] ?? (can(k) && k !== 'standard' && !TABLES.includes(k as TableKind)));
  const toggle = (k: GroupKey) => setOpen(o => ({ ...o, [k]: !isOpen(k) }));
  const flip = (kind: TableKind, key: string) => setCols(prev => {
    const next = new Set(prev[kind]);
    if (next.has(key)) next.delete(key); else next.add(key);
    return { ...prev, [kind]: next };
  });

  const insertTable = (kind: TableKind) => {
    const keys = TABLE_COLUMNS[kind].map(c => c.key).filter(k => cols[kind].has(k));
    const table = buildTableHtml(kind, keys);
    const swapped = tableIn[kind] ? replaceTableHtml(kind, content, table) : null;
    if (swapped !== null) onReplaceHtml(swapped); else onInsertHtml(table);
  };

  return (
    <div className="cde-ph">
      <div className={`cde-ph-acc${anyParty ? '' : ' is-none'}`}>
        <div className="cde-ph-acc__top">
          <span className="cde-ph-acc__ic"><CdeSvg d={I.users} s={15} /></span>
          <div className="cde-ph-acc__tx">
            <small>Applicable Party</small>
            <b title={access.party || undefined}>{access.party || 'Not selected'}</b>
          </div>
          <span className="cde-ph-acc__kind">{kind}</span>
        </div>
        <div className="cde-ph-acc__chips">
          {CHIPS.map(k => (
            <span key={k} className={`cde-ph-chip${can(k) ? ' is-on' : ''}`}>
              <CdeSvg d={can(k) ? I[k] : I.lock} s={10} w={2.4} />{cap(k)}
            </span>
          ))}
        </div>
      </div>

      {!anyParty && (
        <div className="cde-ph-warn">
          <CdeSvg d={I.info} s={12} />Select an Applicable Party in {detailsLabel} to unlock party placeholders.
        </div>
      )}

      <label className="cde-ph-s">
        <CdeSvg d={I.search} s={14} />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search placeholders" maxLength={60} />
        {q && <button type="button" className="cde-ph-s__x" aria-label="Clear search" title="Clear search" onClick={e => { e.preventDefault(); setQ(''); }}><CdeSvg d={CLEAR_X} s={12} w={2.6} /></button>}
      </label>

      <div className="cde-ph-list">
        {rows.length === 0 && (
          <div className="cde-ph-empty">
            <CdeSvg d={I.search} s={18} />
            <b>No placeholder matches “{q.trim()}”</b>
            <small>Try a field name such as GST, address or email.</small>
          </div>
        )}
        {rows.map(({ g, items }) => {
          const on = can(g.k);
          const shown = isOpen(g.k);
          const n = g.table ? 0 : g.f.filter(f => used.has(f.token)).length;
          const why = on ? g.d : (g.k === 'product' && lockProduct ? 'Not available in Case to Case contracts' : WHY[g.k] ?? g.d);
          return (
            <div key={g.k} className={`cde-ph-g cde-ph-g--${g.k}${shown ? ' is-open' : ''}${on ? '' : ' is-lock'}`}>
              <button type="button" className="cde-ph-g__hd" onClick={() => toggle(g.k)} aria-expanded={shown}>
                <span className="cde-ph-g__ic"><CdeSvg d={on ? I[g.k] : I.lock} s={14} /></span>
                <span className="cde-ph-g__tx"><b>{g.t}</b><small title={why}>{why}</small></span>
                {on
                  ? <em className="cde-ph-g__n">{g.table ? (tableIn[g.table] ? 'Inserted' : `${g.f.length} cols`) : `${n ? `${n} / ` : ''}${g.f.length}`}</em>
                  : <em className="cde-ph-g__lk">Locked</em>}
                <span className="cde-ph-g__ch"><CdeSvg d={I.chevron} s={13} /></span>
              </button>

              {shown && g.table && (() => {
                const kind = g.table;
                return (
                <>
                  <div className="cde-ph-pt">
                    {items.map(c => {
                      const ticked = cols[kind].has(c.token);
                      return (
                        <label key={c.token} className={`cde-ph-pt__c${ticked ? ' is-on' : ''}`} title={on ? c.label : why}>
                          <input type="checkbox" checked={ticked} disabled={!on} onChange={() => flip(kind, c.token)} />
                          <i><CdeSvg d={I.check} s={10} w={3.2} /></i>
                          <span>{c.label}</span>
                        </label>
                      );
                    })}
                  </div>
                  <button type="button" className="cde-ph-ptb" onMouseDown={keep} onClick={() => insertTable(kind)} disabled={!on || cols[kind].size === 0}>
                    <CdeSvg d={I[kind]} s={14} />{tableIn[kind] ? 'Update' : 'Insert'} {TABLE_NAME[kind]} Table
                  </button>
                </>
                );
              })()}

              {shown && !g.table && (
                <>
                  <div className="cde-ph-l">
                    {items.map(f => {
                      const isUsed = used.has(f.token);
                      return (
                        <button
                          key={f.token}
                          type="button"
                          className={`cde-ph-i${isUsed ? ' is-used' : ''}`}
                          disabled={!on}
                          title={on ? `Insert ${f.token} at the cursor` : why}
                          onMouseDown={keep}
                          onClick={() => onInsertText(f.token)}
                        >
                          <span className="cde-ph-i__n">{String(g.f.indexOf(f) + 1).padStart(2, '0')}</span>
                          <span className="cde-ph-i__tx"><b>{f.label}</b><code>{f.token}</code></span>
                          <span className="cde-ph-i__a">
                            <CdeSvg d={isUsed ? I.check : I.plus} s={12} w={isUsed ? 3 : 2.8} />
                            <em>{isUsed ? 'Used' : 'Insert'}</em>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {g.note && !needle && <p className="cde-ph-note"><CdeSvg d={I.info} s={11} />{g.note}</p>}
                </>
              )}
            </div>
          );
        })}
      </div>

      <div className="cde-ph-ft">
        <span className="cde-ph-ft__ic"><CdeSvg d={I.tag} s={12} /></span>
        <div className="cde-ph-ft__tx">
          <b>{usedCount} used</b>
          <small>of {available} available placeholders</small>
        </div>
        <span className="cde-ph-ft__bar"><i style={{ width: `${available ? Math.round((usedCount / available) * 100) : 0}%` }} /></span>
      </div>
    </div>
  );
}
