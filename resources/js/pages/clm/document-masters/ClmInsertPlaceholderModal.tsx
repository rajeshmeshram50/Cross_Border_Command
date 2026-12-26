import { useEffect, useState } from 'react';
import { useToast } from '../../../contexts/ToastContext';
import api from '../../../api';
import { MasterPopup, MasterPopupButton, MasterPopupNote, MasterIcon, MkCodeChip } from '../../../components/master-kit';
import { PH_FIELDS, PRODUCT_COLUMNS, PRODUCT_TABLE_MARKER, buildProductTableHtml, replaceProductTableHtml, columnsInExistingTable, type PhGroup } from '../shared/placeholder-catalog';
import './insert-placeholder-modal.css';

/* ───────────────────────────────────────────────────────────────────────
 * Central CLM → Trade Documents Master → Draft Editor → Insert Placeholder
 *
 * Picker popup shown when the user clicks "{} Placeholder" in the draft
 * editor toolbar. Three party tabs (Customer, Consignee, Supplier); each
 * card inserts a {{token}} at the editor caret via the onInsert callback.
 *
 * The signature placeholder lives in every tab — it's used to drop the
 * party's saved e-signature image at generation time.
 * ─────────────────────────────────────────────────────────────────────── */

type Tab = PhGroup;
const FIELDS = PH_FIELDS;

const TABS: { key: Tab; label: string; icon: string }[] = [
  { key: 'customer',  label: 'Customer',  icon: '👤' },
  { key: 'consignee', label: 'Consignee', icon: '🚚' },
  { key: 'supplier',  label: 'Supplier',  icon: '📦' },
  { key: 'product',   label: 'Product',   icon: '🛒' },
  // Our organisation — sits last, after the parties and Product.
  { key: 'standard',  label: 'Standard',  icon: '🏢' },
];

const DEFAULT_TABLE_COLS = ['code', 'name', 'segment', 'quantity'];

interface Props {
  open: boolean;
  onClose: () => void;
  onInsert: (token: string) => void;
  /* Case-to-case agreements have no Proforma-Invoice product mapping, so the
     Product placeholder tab is hidden there. Defaults to shown elsewhere
     (Trade Documents Master, customer signature flows). */
  hideProductTab?: boolean;
  /* Case-to-case agreements: drive the tabs from the counterparties actually
     added to this agreement instead of the generic Customer/Consignee/Supplier
     set. Each CP becomes its own tab; its placeholder tokens use the token
     group of the role it was referred as (buyer→customer, consignee→consignee,
     supplier→supplier), so a buyer referred as a supplier inserts {{supplier.*}}. */
  counterparties?: { name: string; code: string; role: string; type?: string; id?: string | number; dbId?: number }[];
  /* Restrict which party tabs (customer/consignee/supplier) are shown, based on
     the document's applicable party: a Customer/Consignee document exposes the
     Customer + Consignee tabs; a Supplier document exposes only Supplier. When
     omitted or empty, all party tabs show. Product is controlled by
     hideProductTab and is unaffected by this. */
  allowedParties?: string[];
  /* Current body HTML of the document being edited. Used only to detect whether
     a Product Table is already present, so we can block a second one — two
     tables would each expand to one row per product at generation time, so the
     document would list every product twice. Omit it and the guard is off. */
  documentHtml?: string;
  /* Replace the ENTIRE body with the given HTML. Supplied by editors that can
     re-seed themselves; when present the Product Table builder offers "Update
     Table" (rebuild the existing table with a new column set) instead of just
     refusing a second insert. Omit it and the builder falls back to blocking. */
  onReplaceDocumentHtml?: (html: string) => void;
}

/* Map a counterparty role to the placeholder token group it should use. */
function roleGroup(role: string): Exclude<Tab, 'product' | 'standard'> {
  const r = (role || '').toLowerCase();
  if (r === 'supplier' || r === 'vendor') return 'supplier';
  if (r === 'consignee') return 'consignee';
  return 'customer';   // buyer / customer / anything else
}

export default function ClmInsertPlaceholderModal({ open, onClose, onInsert, hideProductTab = false, counterparties, allowedParties, documentHtml, onReplaceDocumentHtml }: Props) {
  const toast = useToast();
  // Counterparty-driven mode (case-to-case): one tab per CP, role-based tokens.
  const cpMode = Array.isArray(counterparties) && counterparties.length > 0;
  const cpTabs = cpMode ? counterparties!.map((cp, i) => ({ cp, i, group: roleGroup(cp.role) })) : [];
  const [cpIdx, setCpIdx] = useState(0);
  // Tabs available in this context — Product is dropped for case-to-case, and
  // the party tabs are filtered to the document's applicable party.
  const partyFilter = Array.isArray(allowedParties) && allowedParties.length > 0 ? allowedParties : null;
  /* Product and Standard are not parties, so the allowedParties filter doesn't
   * apply to them. Both ride on hideProductTab, which flags the case-to-case
   * context: a CTC has no PI products, and it already exposes the standard
   * organisation fields in its own side panel. */
  const visibleTabs = TABS.filter(t =>
    (t.key === 'product' || t.key === 'standard')
      ? !hideProductTab
      : (!partyFilter || partyFilter.includes(t.key)));
  const [tab, setTab] = useState<Tab>('customer');
  // If the active tab isn't in the visible set (e.g. a Supplier-only document),
  // snap to the first visible tab whenever the modal opens or the filter changes.
  useEffect(() => {
    if (open && !visibleTabs.some(t => t.key === tab)) setTab(visibleTabs[0]?.key ?? 'customer');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, hideProductTab, partyFilter?.join('|')]);
  // Multi-select: tokens the user has ticked across ALL tabs. Persists
  // while the modal is open so a single "Copy selected" can grab a mix of
  // customer + consignee + supplier placeholders in one go.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Which columns the Product Table should include (ticked in the builder).
  const [tableCols, setTableCols] = useState<Set<string>>(new Set(DEFAULT_TABLE_COLS));
  const toggleCol = (k: string) => setTableCols(prev => {
    const next = new Set(prev);
    if (next.has(k)) next.delete(k); else next.add(k);
    return next;
  });
  /* Seed the column ticks from the table already in the document, so "Update
     Table" starts from what's actually there rather than the defaults. Keyed on
     `open` ONLY — documentHtml changes on every keystroke in the parent editor,
     and depending on it would wipe the user's ticks mid-session. */
  useEffect(() => {
    if (!open) return;
    setTableCols(new Set(columnsInExistingTable(documentHtml ?? '') ?? DEFAULT_TABLE_COLS));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // Resolved field→value map per counterparty (cached by type:id), so we can
  // show ONLY the fields that actually have data. `undefined` = not fetched yet.
  const [valuesCache, setValuesCache] = useState<Record<string, Record<string, string>>>({});

  // Clear the ticked set every time the picker re-opens so a fresh session
  // never inherits a stale selection.
  useEffect(() => { if (!open) { setSelected(new Set()); setCpIdx(0); } }, [open]);

  // Fetch the active counterparty's resolved field values so we can hide the
  // fields that have no data. Cached per type:id; runs only in CP mode.
  useEffect(() => {
    if (!open || !cpMode) return;
    const cp = cpTabs[Math.min(cpIdx, cpTabs.length - 1)]?.cp;
    if (!cp || !cp.type || cp.id == null || cp.id === '') return;
    const key = `${cp.type}:${cp.dbId ?? cp.id}`;
    if (valuesCache[key]) return;
    api.get('/clm/ctc-contracts/placeholder-values', { params: { type: cp.type, id: cp.id, db_id: cp.dbId } })
      .then(r => setValuesCache(prev => ({ ...prev, [key]: (r.data?.data ?? {}) as Record<string, string> })))
      .catch(() => setValuesCache(prev => ({ ...prev, [key]: {} })));
  }, [open, cpMode, cpIdx]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Low-level clipboard write — uses navigator.clipboard when available and
   * falls back to a hidden textarea on browsers without it (older Safari,
   * non-secure contexts). Shared by single + multi copy. */
  const writeClipboard = async (text: string) => {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
  };

  /* Copy a single raw {{Token}} to clipboard. */
  const copyToken = async (token: string) => {
    try {
      await writeClipboard(token);
      toast.success('Copied', `${token} copied to clipboard.`);
    } catch {
      toast.error('Could not copy', 'Clipboard access was blocked — copy manually.');
    }
  };

  /* Copy every ticked placeholder at once, space-separated, in the same
   * group order they appear in the picker. */
  const copySelected = async () => {
    if (selected.size === 0) return;
    const ordered = Object.values(FIELDS).flat()
      .map(f => f.token)
      .filter(tok => selected.has(tok));
    try {
      await writeClipboard(ordered.join(' '));
      toast.success('Copied', `${ordered.length} placeholder${ordered.length === 1 ? '' : 's'} copied to clipboard.`);
    } catch {
      toast.error('Could not copy', 'Clipboard access was blocked — copy manually.');
    }
  };

  const toggleSelect = (token: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(token)) next.delete(token); else next.add(token);
      return next;
    });
  };

  if (!open) return null;

  const groupMeta = (g: Tab) => TABS.find(t => t.key === g)!;
  // In CP mode the active token group + header come from the selected
  // counterparty (by the role it was referred as); otherwise from the tab.
  const activeCp  = cpMode ? (cpTabs[Math.min(cpIdx, cpTabs.length - 1)] ?? null) : null;
  const activeKey: Tab = cpMode ? (activeCp?.group ?? 'customer') : tab;
  // In CP mode, show ONLY fields that actually have data for this counterparty.
  // Until the values load (or outside CP mode) show the full set.
  const activeCpKey = activeCp && activeCp.cp.type && activeCp.cp.id != null && activeCp.cp.id !== ''
    ? `${activeCp.cp.type}:${activeCp.cp.id}` : null;
  const activeValues = activeCpKey ? valuesCache[activeCpKey] : undefined;
  const fieldKeyOf = (token: string) => token.replace(/^\{\{\s*\w+\./, '').replace(/\s*\}\}$/, '');
  const fields = (cpMode && activeValues)
    ? FIELDS[activeKey].filter(f => { const v = activeValues[fieldKeyOf(f.token)]; return v != null && String(v).trim() !== ''; })
    : FIELDS[activeKey];
  const tabHeader = groupMeta(activeKey);
  /* Product is a table-only group. A document renders ONE ROW PER PRODUCT, so
   * a bare {{product.code}} dropped into the body has no row to belong to and
   * only ever resolves to the first product — misleading. The Product tab
   * therefore shows just the Product Table builder: no per-field cards, and no
   * bulk-select bar (it would offer to copy tokens that are no longer listed).
   * Counterparty mode is unaffected — it never renders the table builder. */
  const productTableOnly = !cpMode && tab === 'product';
  // One product table per document — see PRODUCT_TABLE_MARKER.
  const productTableInserted = PRODUCT_TABLE_MARKER.test(documentHtml ?? '');
  // …but if the host editor can re-seed itself, offer an in-place rebuild
  // instead of a dead end, so the remaining columns stay reachable.
  const canUpdateTable = productTableInserted && typeof onReplaceDocumentHtml === 'function';
  const allInTabSelected = fields.length > 0 && fields.every(f => selected.has(f.token));
  const toggleSelectAllInTab = () => {
    setSelected(prev => {
      const next = new Set(prev);
      if (allInTabSelected) fields.forEach(f => next.delete(f.token));
      else fields.forEach(f => next.add(f.token));
      return next;
    });
  };

  const copyIcon = <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>;
  const tableLocked = productTableInserted && !canUpdateTable;

  return (
    <MasterPopup size="wide" width={1080} zIndex={260000} className="ipm" onClose={onClose}
      icon={<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="16 18 22 12 16 6" /><polyline points="8 6 2 12 8 18" /></svg>}
      title="Insert Placeholder"
      sub={<>Draft editor · inserts <b>{'{{group.field}}'}</b> tokens</>}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Click a field to insert it, or tick several and copy them at once</MasterPopupNote>}
      footer={productTableOnly ? undefined : <>
        <MasterPopupButton disabled={selected.size === 0} onClick={() => setSelected(new Set())}>Clear</MasterPopupButton>
        <MasterPopupButton primary disabled={selected.size === 0} onClick={() => void copySelected()}>{copyIcon}Copy selected</MasterPopupButton>
      </>}>
      <div className="ipm-body">
        <aside className="ipm-tabs mk-scrollbar">
          {cpMode ? cpTabs.map(({ cp, i, group }) => {
            const meta = groupMeta(group);
            const active = i === Math.min(cpIdx, cpTabs.length - 1);
            const name = cp.name || `Counter Party ${i + 1}`;
            const sub = [meta.label, cp.code].filter(Boolean).join(' · ');
            return (
              <button key={i} type="button" className={`ipm-tab ipm-g--${group}${active ? ' is-active' : ''}`} onClick={() => setCpIdx(i)}>
                <span className="ipm-tab-ico">{meta.icon}</span>
                <span className="ipm-tab-text">
                  <span className="ipm-tab-label" title={name}>{name}</span>
                  <span className="ipm-tab-sub" title={sub}>{sub}</span>
                </span>
              </button>
            );
          }) : visibleTabs.map(t => (
            <button key={t.key} type="button" className={`ipm-tab ipm-g--${t.key}${t.key === tab ? ' is-active' : ''}`} onClick={() => setTab(t.key)}>
              <span className="ipm-tab-ico">{t.icon}</span>
              <span className="ipm-tab-text">
                <span className="ipm-tab-label">{t.label}</span>
                <span className="ipm-tab-sub">{t.key === 'product' ? 'Table only' : `${FIELDS[t.key].length} fields`}</span>
              </span>
            </button>
          ))}
        </aside>

        <section className="ipm-pane mk-scrollbar">
          <header className={`ipm-pane-head ipm-g--${activeKey}`}>
            <span className="ipm-tab-ico">{tabHeader.icon}</span>
            <div>
              <div className="ipm-pane-title" title={activeCp ? activeCp.cp.name : undefined}>{activeCp ? activeCp.cp.name : `${tabHeader.label} Fields`}</div>
              <div className="ipm-pane-sub">
                {activeCp
                  ? `Referred as ${tabHeader.label}${activeCp.cp.code ? ` · ${activeCp.cp.code}` : ''} — inserts {{${activeKey}.*}} placeholders`
                  : productTableOnly
                    ? 'Products insert as a table — pick the columns you need below'
                    : 'Select a field to insert its placeholder into the document'}
              </div>
            </div>
          </header>

          {!productTableOnly && (
            <div className="ipm-selbar">
              <label className="ipm-selall">
                <input type="checkbox" checked={allInTabSelected} onChange={toggleSelectAllInTab} />
                Select all in {activeCp ? activeCp.cp.name : tabHeader.label} ({fields.length})
              </label>
              <span className="ipm-selcount">{selected.size} selected</span>
            </div>
          )}

          <div className="ipm-grid">
            {!cpMode && tab === 'product' && (
              <div className="ipm-card ipm-card-table">
                <span className="ipm-card-label">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="3" x2="9" y2="21"/></svg>
                  Product Table
                </span>
                <span className="ipm-card-tabledesc">
                  {canUpdateTable
                    ? 'This document already has a product table — tick or untick columns and update it in place.'
                    : productTableInserted
                      ? 'This document already has a product table. Delete it from the body first if you want different columns.'
                      : 'Tick the columns to include, then insert — one row per product at generation time.'}
                </span>
                <div className={`ipm-tablecols${tableLocked ? ' is-locked' : ''}`}>
                  {PRODUCT_COLUMNS.map(c => (
                    <label key={c.key} className={`ipm-tablecol${tableCols.has(c.key) ? ' is-on' : ''}`}>
                      <input type="checkbox" checked={tableCols.has(c.key)} disabled={tableLocked} onChange={() => toggleCol(c.key)} />
                      {c.label}
                    </label>
                  ))}
                </div>
                <MasterPopupButton primary className="ipm-table-insert"
                  disabled={tableCols.size === 0 || tableLocked}
                  onClick={() => {
                    const tableHtml = buildProductTableHtml([...tableCols]);
                    if (canUpdateTable) {
                      const next = replaceProductTableHtml(documentHtml ?? '', tableHtml);
                      if (next != null) { onReplaceDocumentHtml!(next); return; }
                    }
                    onInsert(tableHtml);
                  }}>
                  {canUpdateTable
                    ? `Update Table (${tableCols.size} column${tableCols.size === 1 ? '' : 's'})`
                    : productTableInserted
                      ? 'Table already inserted'
                      : `Insert Table (${tableCols.size} column${tableCols.size === 1 ? '' : 's'})`}
                </MasterPopupButton>
              </div>
            )}
            {!productTableOnly && fields.map(f => {
              const isChecked = selected.has(f.token);
              return (
                <div key={f.token} className={`ipm-card${f.isSignature ? ' is-sig' : ''}${isChecked ? ' is-checked' : ''}`} role="button" tabIndex={0}
                     onClick={() => onInsert(f.token)}
                     onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onInsert(f.token); } }}>
                  <span className="ipm-card-label">
                    <input type="checkbox" className="ipm-card-check" checked={isChecked}
                           title="Select for bulk copy" aria-label={`Select ${f.token} for bulk copy`}
                           onClick={e => e.stopPropagation()}
                           onChange={() => toggleSelect(f.token)} />
                    {f.isSignature && (
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 19c-2-1-3-2-5-2-3 0-5 2-7 2s-3-1-3-3 1-3 3-3 4 2 7 2 3-1 5-2"/></svg>
                    )}
                    {f.label}
                  </span>
                  <span className="ipm-card-row">
                    <MkCodeChip>{f.token}</MkCodeChip>
                    <button type="button" className="ipm-card-copy" title={`Copy ${f.token}`} aria-label={`Copy ${f.token}`}
                            onClick={e => { e.stopPropagation(); void copyToken(f.token); }}>
                      {copyIcon}
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </MasterPopup>
  );
}
