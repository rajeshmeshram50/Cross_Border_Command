/**
 * Add / Edit Product, in place of the Assign popup: choose the source, then pick from the Product Master (many at once)
 * or enter a new product. Every product needs a target price; the attachment is optional. Editing a master product keeps the product itself.
 */
import { useMemo, useRef, useState } from 'react';
import {
  MasterChoice, MasterChoices, MasterField, MasterFormGrid, MasterIcon, MasterIconButton, MasterInput, MasterPicker, MasterPopup, MasterPopupButton,
  MasterPopupCard, MasterPopupNote, MasterSelectField, MkCodeChip, MkPill, MkTextButton, type MasterPickOption,
} from '../../../../components/master-kit';
import { useToast } from '../../../../contexts/ToastContext';
import { toInfo, type DraftProduct, type SourceType } from './data';
import { AttachmentField, LoadFailed, ProductCell, SegmentCell, TargetPriceInput, productIcon } from './StmBits';
import type { Lookups } from './useLookups';

export type AddMode = { kind: SourceType | null; edit?: DraftProduct };

const NAME_MAX = 150;
const UOMS = ['Bag', 'Box', 'Can', 'Carton', 'Dozen', 'Kg', 'Litre', 'Metric Ton', 'Nos', 'Pack', 'Pcs', 'Quintal', 'Tin'];
const TITLE = { master: 'Add Products from Master', manual: 'New Product Entry' };
const NOTE = { master: 'Select multiple products in the dropdown', manual: 'For products that are not in the Product Master' };

const priced = (p: DraftProduct) => Number(p.price) > 0;

/* Keys only need to be unique within the page visit. */
let seq = 0;
const newManual = (): DraftProduct => ({ ...toInfo({}), name: '', key: `new-${++seq}`, source: 'manual', price: '' });

type Props = {
  mode: AddMode;
  /** The sourcing target's ID. */
  code: string;
  lookups: Lookups;
  /** Products already on the target. */
  list: DraftProduct[];
  onMode: (m: AddMode) => void;
  onClose: () => void;
  onDone: (rows: DraftProduct[]) => void;
};

export default function AddProductPopup({ mode, code, lookups: { products: catalogue, failed, reload }, list, onMode, onClose, onDone }: Props) {
  const toast = useToast();
  const { kind, edit } = mode;
  const [items, setItems] = useState<DraftProduct[]>(edit?.source === 'master' ? [edit] : []);
  const [entry, setEntry] = useState<DraftProduct>(() => (edit?.source === 'manual' ? edit : newManual()));
  /** Add was clicked with a price missing: those boxes turn red. */
  const [tried, setTried] = useState(false);
  const form = useRef<HTMLDivElement>(null);
  const patch = (key: string, p: Partial<DraftProduct>) => setItems(l => l.map(x => (x.key === key ? { ...x, ...p } : x)));

  // By id, as a code can be empty in the Product Master; by code for older rows saved without the id.
  const available = useMemo(() => {
    const ids = new Set(list.map(p => p.productId)), codes = new Set(list.map(p => p.code).filter(Boolean));
    return (catalogue ?? []).filter(p => !ids.has(p.id) && !codes.has(p.code));
  }, [catalogue, list]);
  const options = useMemo<MasterPickOption[]>(() => available.map(p => ({
    value: String(p.id), title: p.name, desc: p.generic, icon: productIcon(p), keywords: p.code,
    end: p.status && <MkPill tone={p.status === 'active' ? 'green' : p.status === 'inactive' ? 'crimson' : 'grey'} dot>{p.status[0].toUpperCase() + p.status.slice(1)}</MkPill>,
    meta: [{ icon: p.code && <MkCodeChip>{p.code}</MkCodeChip>, text: 'HSN', value: { text: p.hsn || '—' } }, { text: 'GST', value: { text: p.gst != null ? `${p.gst}%` : '—' } }, { text: p.segment }],
  })), [available]);
  const byId = useMemo(() => new Map(available.map(p => [String(p.id), p])), [available]);
  const pick = (ids: string[]) => setItems(prev => {
    const kept = new Map(prev.map(p => [String(p.productId), p]));
    return ids.flatMap(id => {
      const p = byId.get(id);
      // A row picked before keeps the price and file already entered.
      return kept.get(id) ?? (p ? { ...p, id: undefined, productId: p.id, key: `m-${p.id}`, source: 'master' as const, price: '' } : []);
    });
  });

  const priceInput = (p: DraftProduct, placeholder: string, set: (v: string) => void) => (
    <TargetPriceInput value={p.price} uom={p.uom} invalid={tried && !priced(p)} placeholder={placeholder} label={`Target price of ${p.name || 'the product'}`} onChange={set} />
  );

  const ready = kind === 'master' ? items.length > 0 : !!entry.name.trim();
  const clean = (p: DraftProduct): DraftProduct => ({ ...p, name: p.name.trim(), price: p.price.replace(/^\./, '0.').replace(/\.$/, '') });
  const save = () => {
    const rows = kind === 'master' ? items : [entry];
    const missing = rows.filter(p => !priced(p));
    if (missing.length) {
      setTried(true);
      form.current?.querySelectorAll<HTMLInputElement>('.mk-stm-tp input')[rows.indexOf(missing[0])]?.focus();
      toast.warning('Enter the target price', missing.length === 1 ? `“${missing[0].name.trim()}” needs a target price above 0.` : `${missing.length} products need a target price above 0.`);
      return;
    }
    if (kind === 'master') { onDone(items.map(clean)); return; }
    const name = entry.name.trim().toLowerCase();
    if (list.some(p => p.source === 'manual' && p.key !== entry.key && p.name.trim().toLowerCase() === name)) {
      toast.warning('Already added', `“${entry.name.trim()}” is already on this sourcing target.`);
      return;
    }
    onDone([clean(entry)]);
  };

  const uoms = useMemo(() => {
    const all = new Set([...UOMS, ...(catalogue ?? []).map(p => p.uom), entry.uom].filter(Boolean));
    return [...all].sort((a, b) => a.localeCompare(b)).map(u => ({ value: u, label: u }));
  }, [catalogue, entry.uom]);
  const count = (s: SourceType) => list.filter(p => p.source === s).length;

  return (
    <MasterPopup formHeader width={!kind ? 1000 : kind === 'master' ? 1320 : 900} className="mk-mt-pop mk-stm" onClose={onClose}
      icon={kind === 'master' ? MasterIcon.database(null) : kind === 'manual' ? MasterIcon.edit(null) : MasterIcon.box(null)}
      title={edit ? 'Edit Product' : kind ? TITLE[kind] : 'Add Product'}
      sub={`${edit ? 'Update the product for sourcing target' : kind ? 'Products to source for' : 'Choose the product source for'} ${code || 'this target'}`}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>{edit ? 'Update the target price and attachment' : kind ? NOTE[kind] : `Products are added to ${code || 'this target'}`}</MasterPopupNote>}
      footer={<>
        {edit || !kind
          ? <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
          : <MasterPopupButton onClick={() => onMode({ kind: null })}>{MasterIcon.chevronLeft(14, 2.4)}Back</MasterPopupButton>}
        {kind && (
          <MasterPopupButton primary disabled={!ready} onClick={save}>
            {edit ? MasterIcon.check(14, 2.6) : MasterIcon.plus(14, 2.6)}
            {edit ? 'Update Product' : kind === 'master' && items.length > 1 ? `Add ${items.length} Products` : 'Add Product'}
          </MasterPopupButton>
        )}
      </>}>
      <div ref={form} className="mk-mt-form">
        {kind === 'master' && !edit && failed.products && <LoadFailed what="The Product Master" onRetry={reload} />}
        {!kind && (
          <MasterPopupCard icon={MasterIcon.box(null)} title="Choose Product Source" sub="Where should the product come from? Pick one to continue">
            <MasterChoices>
              <MasterChoice icon={MasterIcon.database(null)} tag={<><b>{count('master')}</b>added</>} title="Products from Product Master" selected={false} onSelect={() => onMode({ kind: 'master' })}
                desc="Pick one or more existing products — details come straight from the master."
                points={['Multi-select with search', 'HSN, GST & segment auto-filled', 'Target price & attachment per product']} />
              <MasterChoice icon={MasterIcon.edit(null)} tag={<><b>{count('manual')}</b>added</>} title="New Product Entry" selected={false} onSelect={() => onMode({ kind: 'manual' })}
                desc="For a product that is not in the Product Master yet."
                points={['Product name & target price', 'Attach a spec, drawing or reference', 'Listed under the New Product tab']} />
            </MasterChoices>
          </MasterPopupCard>
        )}

        {kind === 'master' && (
          <MasterPopupCard icon={MasterIcon.database(null)} title={edit ? 'Product' : 'Select Products'}
            sub={edit ? 'The product is fixed — update its target price and attachment'
              : `${available.length} product${available.length === 1 ? '' : 's'} available in the Product Master · already added products are hidden`}>
            <div className="mk-mt-form">
              {!edit && (
                <MasterField label="Products">
                  <MasterPicker keys chipOwnIcon menuClassName="mk-stm-prods" options={options} selected={items.map(p => String(p.productId))} onChange={pick} loading={!catalogue} noun="product" pageSize={30}
                    placeholder="Select products from the Product Master" groupTitle="Product Master" searchPlaceholder="Search by product name, code, HSN or segment…" />
                </MasterField>
              )}
              {items.length ? (
                <div>
                  {!edit && (
                    <div className="mk-pick__sel-hd"><b>{items.length} product{items.length === 1 ? '' : 's'} selected</b>
                      <MkTextButton tone="red" onClick={() => setItems([])}>Clear all</MkTextButton></div>
                  )}
                  <div className="mk-stm-sel">
                    {items.map(p => (
                      <div key={p.key} className={`mk-stm-sel__row${edit ? ' is-fixed' : ''}`}>
                        <ProductCell p={p} />
                        <SegmentCell p={p} />
                        {priceInput(p, 'Target price *', price => patch(p.key, { price }))}
                        <AttachmentField c={p.clarity} name={p.name} onChange={clarity => patch(p.key, { clarity })} />
                        {!edit && (
                          <MasterIconButton red icon={MasterIcon.x(12)} label={`Remove ${p.name}`} onClick={() => setItems(l => l.filter(x => x.key !== p.key))} />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ) : <div className="mk-pick__empty">{MasterIcon.database(null)}<span>Select one or more products to set their target price and attachment here.</span></div>}
            </div>
          </MasterPopupCard>
        )}

        {kind === 'manual' && (
          <MasterPopupCard icon={MasterIcon.edit(null)} title="Product Details" sub="Enter a product that is not in the Product Master">
            <MasterFormGrid cols={2}>
              <MasterField label="Product Name" required className="mk-span-full">
                <MasterInput autoFocus maxLength={NAME_MAX} placeholder="e.g. Organic Moringa Leaf Powder 25kg" value={entry.name} onChange={e => setEntry(p => ({ ...p, name: e.target.value }))} />
              </MasterField>
              <MasterField label="Target Price" required error={tried && !priced(entry) ? 'Enter a target price above 0' : undefined}>{priceInput(entry, '0.00', price => setEntry(p => ({ ...p, price })))}</MasterField>
              <MasterField label="UOM">
                <MasterSelectField value={entry.uom} options={uoms} searchable placeholder="Select unit of measurement" onChange={uom => setEntry(p => ({ ...p, uom }))} />
              </MasterField>
              <MasterField label="Attachment" className="mk-span-full">
                <AttachmentField wide c={entry.clarity} name={entry.name} onChange={clarity => setEntry(p => ({ ...p, clarity }))} />
              </MasterField>
            </MasterFormGrid>
          </MasterPopupCard>
        )}
      </div>
    </MasterPopup>
  );
}
