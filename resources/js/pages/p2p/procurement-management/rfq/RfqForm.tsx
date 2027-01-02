/**
 * Create / Edit RFQ: the due date and assignee, then the items with quantity, target price and attachment.
 * A material RFQ linked to a deal takes its items from the deal's PI: they can be left out while creating, never added.
 * Every other RFQ adds its items through the entry row on top of the table. Attachments are uploaded on save.
 * All target prices are in one currency; that of a linked deal (its PI, or its opportunity's products) cannot be changed.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  MasterAutoInput, MasterDateField, MasterField, MasterFieldNote, MasterFieldSkeleton, MasterFormGrid, MasterIcon, MasterInput, MasterPicker, MasterPopup, MasterPopupButton,
  MasterPopupCard, MasterPopupEmpty, MasterPopupNote, MasterPopupRefs, MasterPopupTableBox, MasterPriceInput, MasterTable, MkAction, MkActions, MkBadge, MkCodeChip, MkCount, MkDash, MkItem, MkLine, MkPill, MkSr, TableFooter, type MasterColumn, type MasterPickOption,
} from '../../../../components/master-kit';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import { useToast } from '../../../../contexts/ToastContext';
import { apiErrorMessage, apiFieldErrors } from '../sourcing-tracker/apiError';
import { toInfo, todayIso, type Member } from '../sourcing-tracker/data';
import { initials, limitNum } from '../sourcing-tracker/format';
import { AttachmentField } from '../sourcing-tracker/StmBits';
import type { Lookups } from '../sourcing-tracker/useLookups';
import { useSaveGuard } from '../sourcing-tracker/useSaveGuard';
import { CURRENCIES, TYPES, categoryOf, count, isLinked, itemIcon, itemProps, subOf, tatOf, wordsOf, type Deal, type Line, type RfqDetail, type RfqPath, type RfqRow } from './data';
import { rfqApi } from './rfqApi';
import { useServiceItems, type PickItem } from './useServiceItems';

const PER_PAGE = 5;
/** Digits of a quantity, before and after the point. */
const QTY = [9, 3] as const;
/** Key of the entry row. */
const ENTRY = 'entry';
const CURRENCY_OPTIONS = Object.entries(CURRENCIES).map(([value, name]) => ({ value, label: `${value} · ${name}`, selectedLabel: value }));

type Props = {
  /** Create: products already chosen on another screen (Sales Matrix, Product Sourcing), instead of the deal's PI products. */
  picks?: { itemId: number; qty: string; currency?: string }[];
  path: RfqPath;
  /** Create: the shipment or opportunity it is linked to. */
  deal: Deal | null;
  /** Edit: the list row. */
  row?: RfqRow;
  lookups: Lookups;
  /** Create: back to the type chooser. */
  onBack?: () => void;
  onClose: () => void;
  onSaved: (r: { code: string; count: number; path: RfqPath; isEdit: boolean }) => void;
};

export default function RfqForm({ path: { category, sub, type }, deal, row, lookups, picks, onBack, onClose, onSaved }: Props) {
  const toast = useToast();
  const isEdit = !!row;
  const words = wordsOf(type);
  const { products, members, failed, reload } = lookups;

  const [code, setCode] = useState(row?.code ?? '');
  const [saved, setSaved] = useState<RfqDetail | null>(null);
  const [due, setDue] = useState(row?.dueDate ?? '');
  const [assignee, setAssignee] = useState(row?.assigneeId ?? '');
  const [lines, setLines] = useState<Line[]>([]);
  /** The items are the deal's PI products. */
  const [fixed, setFixed] = useState(false);
  const [loading, setLoading] = useState(isEdit || (!!deal && type === 'material'));
  const [page, setPage] = useState(1);
  const { saving, run } = useSaveGuard();
  const [err, setErr] = useState<{ due?: string; assignee?: string }>({});
  /** After a failed submit, rows without a quantity are marked. */
  const [tried, setTried] = useState(false);
  /** Products other RFQs of this opportunity have, with the RFQ's code: they cannot be picked. */
  const [taken, setTaken] = useState<ReadonlyMap<number, string>>(new Map());
  /** The linked deal's products that need sourcing, the only ones to pick from; null when there is no deal or it has no products. */
  const [dealProducts, setDealProducts] = useState<ReadonlySet<number> | null>(null);
  const [readingDeal, setReadingDeal] = useState(false);

  /* ── The currency of every target price ── */
  const [currency, setCurrency] = useState(() => picks?.find(p => p.currency)?.currency || deal?.currency || (type === 'material' ? 'USD' : 'INR'));
  /** The linked deal's currency, once known: the only one allowed. */
  const [dealCurrency, setDealCurrency] = useState(deal?.piNumber && type === 'material' ? deal.currency : '');
  const currencyOptions = useMemo(() => (dealCurrency ? CURRENCY_OPTIONS.filter(o => o.value === currency || o.value === dealCurrency) : CURRENCY_OPTIONS), [dealCurrency, currency]);
  // An RFQ saved in another currency can still be moved to the deal's.
  const currencyFixed = !!picks || dealCurrency === currency;

  /* ── The entry row ── */
  const blank = (): Line => ({ ...toInfo({}), name: '', itemId: 0, key: ENTRY, qty: '', price: '', suppliers: 0 });
  const [draft, setDraft] = useState<Line>(blank);
  /** Key of the line being edited in the entry row. */
  const [editing, setEditing] = useState<string | null>(null);
  const resetDraft = () => { setEditing(null); setDraft(blank()); };

  useEffect(() => {
    reload();   // picks up products and people added since the page opened
    let live = true;
    const fail = (title: string) => (e: unknown) => {
      if (!live) return;
      toast.error(title, apiErrorMessage(e, 'Please try again.'));
      (onBack ?? onClose)();
    };
    // Not critical: without it every product is listed, and the server refuses one that is taken.
    const readDeal = (dealId?: number, leadId?: number) => {
      if (!sub || !dealId || type !== 'material') return;
      setReadingDeal(true);
      Promise.all([rfqApi.sourcingProducts(sub, dealId), leadId ? rfqApi.opportunityProducts(leadId) : []]).then(([needed, all]) => {
        if (!live) return;
        setTaken(new Map(all.flatMap(p => (p.rfq && p.rfq.id !== row?.id ? [[p.productId, p.rfq.code] as const] : []))));
        // Those an RFQ has stay listed: switched off, or to pick again when it is this RFQ.
        if (needed.length || all.length) setDealProducts(new Set([...needed, ...all.flatMap(p => (p.rfq ? [p.productId] : []))]));
        const own = all.find(p => p.currency)?.currency?.trim().slice(0, 3).toUpperCase();
        if (!own) return;
        setDealCurrency(c => c || own);
        if (!row && !deal?.piNumber) setCurrency(own);
      }, () => {}).finally(() => { if (live) setReadingDeal(false); });
    };
    if (row) {
      rfqApi.get(row.id).then(d => {
        if (!live) return;
        setSaved(d);
        setFixed(d.linkedItems);
        if (!d.linkedItems) readDeal((sub === 'opportunity' ? row.opportunity : row.shipment)?.id, row.opportunity?.id);
        else setDealCurrency(d.currency);
        // Saved before an RFQ had one currency: a price in another one means nothing in this one, so it is typed again.
        const cur = d.items[0]?.currency || d.currency;
        const other = d.items.filter(i => i.currency !== cur && i.targetPrice);
        if (other.length) toast.warning(`One currency per RFQ: ${cur}`, `Enter the target price again for ${other.map(i => i.name).join(', ')}.`);
        setCurrency(cur);
        setDue(d.dueDate);
        setAssignee(d.assigneeId ?? '');
        setLines(d.items.map(({ quantity, targetPrice, supplierCount, ...i }) => ({ ...i, key: `s-${i.id}`, qty: String(quantity), price: targetPrice && i.currency === cur ? String(targetPrice) : '', suppliers: supplierCount })));
        setLoading(false);
      }, fail('Couldn’t open the RFQ'));
    } else {
      rfqApi.nextCode().then(c => { if (live) setCode(c); }, () => {});
      if (!picks && deal && sub && type === 'material') {
        rfqApi.dealItems(sub, deal.id).then(items => {
          if (!live) return;
          setLines(items.map(({ quantity, ...i }) => ({ ...i, key: `i-${i.itemId}`, qty: String(quantity || ''), price: '', suppliers: 0 })));
          setFixed(items.length > 0);
          if (!items.length) readDeal(deal.id, sub === 'opportunity' ? deal.id : undefined);
          setLoading(false);
        }, fail('Couldn’t read the PI products'));
      }
    }
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pickRead = useRef(false);
  useEffect(() => {
    if (!picks || pickRead.current || !products) return;
    if (failed.products && !products.length) {
      toast.error('Couldn’t read the products', 'Please try again.');
      onClose();
      return;
    }
    pickRead.current = true;
    const found = picks.flatMap(({ itemId, qty }): Line[] => {
      const p = products.find(x => x.id === itemId);
      return p ? [{ ...p, id: undefined, key: `i-${itemId}`, itemId, qty, price: '' }] : [];
    });
    if (found.length < picks.length) toast.warning(`${count(picks.length - found.length, 'product')} left out`, 'Not in the Product Master of this branch.');
    setLines(found);
    setLoading(false);
  }, [picks, products, failed.products, toast, onClose]);

  /* ── Lookups ── */
  const services = useServiceItems(type);
  const catalogue = useMemo<PickItem[] | null>(() => (type === 'material' ? products && products.map(p => ({ ...p, itemId: p.id })) : services), [type, products, services]);
  const byId = useMemo(() => new Map((catalogue ?? []).map(p => [p.itemId, p])), [catalogue]);
  const options = useMemo<MasterPickOption[]>(() => {
    const used = new Set(lines.filter(l => l.key !== editing).map(l => l.itemId));
    // Only active products, and of a linked deal its own; the line being edited keeps its product.
    const kept = lines.find(l => l.key === editing)?.itemId;
    const fits = (p: PickItem) => !!picks || p.itemId === kept || ((!p.status || p.status === 'active') && (!dealProducts || dealProducts.has(p.itemId)));
    const free = (catalogue ?? []).filter(p => !used.has(p.itemId) && fits(p));
    // Services are listed under their kind; products are one plain list.
    if (type !== 'material') free.sort((a, b) => (a.kind || a.segment).localeCompare(b.kind || b.segment));
    return free.map(p => ({
      value: String(p.itemId), title: p.name, desc: p.generic, icon: itemIcon(p, type), off: taken.has(p.itemId) ? `Already in ${taken.get(p.itemId)}` : undefined, keywords: `${p.code} ${p.segment} ${p.kind ?? ''}`,
      group: type === 'material' ? undefined : p.kind || p.segment || undefined,
      status: p.status ? { label: p.status[0].toUpperCase() + p.status.slice(1), ok: p.status === 'active' } : undefined,
      meta: [{ icon: p.code && <MkCodeChip>{p.code}</MkCodeChip>, text: words.tax, value: { text: p.hsn || '—' } }, { text: p.gst != null ? 'GST' : '', value: { text: `${p.gst}%` } }, { text: type === 'material' ? p.segment : '' }],
    }));
  }, [catalogue, lines, editing, taken, type, words, picks, dealProducts]);

  const people = useMemo<MasterPickOption[]>(() => {
    const roleOf = (m: Member) => (picks && m.primaryRole) || m.role;
    const opts = (members ?? []).map(m => ({ value: String(m.id), title: m.name, initials: initials(m.name), code: m.code ?? undefined, sub: [roleOf(m), m.department].filter(Boolean).join(' · '), meta: [{ icon: MasterIcon.user(11), text: roleOf(m) }, { text: m.department }] }));
    // The current assignee may be outside this branch's list; keep them pickable.
    if (row?.assigneeId && !opts.some(o => o.value === row.assigneeId)) opts.unshift({ value: row.assigneeId, title: row.assignedTo, initials: initials(row.assignedTo), code: undefined, sub: '', meta: [] });
    return opts;
  }, [members, row, picks]);

  /* ── Items ── */
  const patch = (key: string, p: Partial<Line>) => (key === ENTRY ? setDraft(d => ({ ...d, ...p })) : setLines(l => l.map(x => (x.key === key ? { ...x, ...p } : x))));
  const pickItem = (id: string) => {
    const p = byId.get(Number(id));
    setDraft(d => (p ? { ...d, ...p, key: ENTRY, id: d.id } : { ...blank(), qty: d.qty, price: d.price, clarity: d.clarity }));
  };
  const commit = () => {
    if (!draft.itemId) { toast.warning(`Select the ${words.one} first`); return; }
    if (!(Number(draft.qty) > 0)) { toast.warning('Enter the quantity', draft.name); return; }
    toast.success(`${editing ? 'Updated' : 'Added'} ${draft.name}`);
    if (editing) setLines(l => l.map(x => (x.key === editing ? { ...draft, key: editing } : x)));
    else {
      setLines(l => [...l, { ...draft, key: `i-${draft.itemId}` }]);
      setPage(Math.ceil((lines.length + 1) / PER_PAGE));   // where the new row is
    }
    resetDraft();
  };
  const remove = (l: Line) => {
    setLines(list => list.filter(x => x.key !== l.key));
    if (editing === l.key) resetDraft();
    if (l.id && l.suppliers) toast.info(`${l.name} removed`, `Its ${count(l.suppliers, 'mapped supplier')} will be removed from this RFQ when you update it.`);
  };

  /** What goes into the RFQ. */
  const own = lines.filter(l => !l.takenBy);
  const pageSafe = Math.min(page, Math.max(1, Math.ceil(lines.length / PER_PAGE)));
  const from = (pageSafe - 1) * PER_PAGE;
  const shown = lines.slice(from, from + PER_PAGE);
  // A fixed list has no entry row, nor have products chosen on another screen.
  const noEntry = fixed || !!picks;
  const rows = noEntry ? shown : [draft, ...shown];

  const itemOf = (l: Line) => <MkItem {...itemProps(l, type, true)} />;
  const columns: MasterColumn<Line>[] = [
    { key: 'sr', label: 'Sr. No', width: 52, render: (l, i) => (l.key === ENTRY ? <MkBadge tone={editing ? 'amber' : 'teal'}>{editing ? 'EDIT' : 'NEW'}</MkBadge> : <MkSr n={from + i + (noEntry ? 1 : 0)} />) },
    { key: 'item', label: `${words.One} Name`, width: 330, grow: true, align: 'left', render: l => (l.key === ENTRY ? (
      <MasterPicker single keys options={options} selected={draft.itemId ? [String(draft.itemId)] : []} onChange={v => pickItem(v[0] ?? '')} loading={!catalogue || readingDeal} noun={words.one}
        // A saved item with suppliers mapped to it cannot become another one.
        disabled={!!draft.id && draft.suppliers > 0} softCode flat rowStatus searchCount hideCount menuClassName="mk-stm-prods" view={draft.itemId ? itemOf(draft) : undefined} pageSize={30} rows={4} menuMinWidth={620} menuStart placeholder={`Select ${words.One} Name`} groupTitle={picks ? 'Sourcing Required products' : dealProducts ? `Products of this ${sub}` : `${words.One} Master`}
        searchPlaceholder={`Search ${words.one} name, code, ${words.tax} or ${type === 'material' ? 'segment' : 'category'}`} />
    ) : itemOf(l)) },
    { key: 'qty', label: 'Quantity', width: 80, render: l => (l.takenBy ? <MkLine strong>{l.qty}</MkLine> : (
      <MasterInput inputMode="decimal" autoComplete="off" placeholder="Qty" aria-label={`Quantity of ${l.name || `the ${words.one}`}`} value={l.qty}
        tone={tried && l.key !== ENTRY && !(Number(l.qty) > 0) ? 'error' : undefined} onChange={e => patch(l.key, { qty: limitNum(e.target.value, ...QTY) })} />
    )) },
    { key: 'uom', label: 'UOM', width: 90, render: l => (l.uom ? <MkLine strong title={`${l.uom} (from the ${words.One} Master)`}>{l.uom}</MkLine> : <MkDash />) },
    { key: 'price', label: 'Target Price', width: 190, render: l => (l.takenBy ? <MkDash /> : (
      <MasterPriceInput currency={currency} currencies={currencyOptions} onCurrency={currencyFixed ? undefined : setCurrency} placeholder="Price" aria-label={`Target price of ${l.name || `the ${words.one}`}`} value={l.price} onChange={e => patch(l.key, { price: limitNum(e.target.value) })} />
    )) },
    { key: 'suppliers', label: 'Supplier Count', width: 78, render: l => <MkCount value={l.id ? l.suppliers : byId.get(l.itemId)?.suppliers ?? l.suppliers} label={isEdit && l.id ? 'Suppliers mapped in this RFQ' : `Suppliers mapped in the ${words.One} Master`} /> },
    { key: 'file', label: 'Attachment', width: 226, render: l => (l.takenBy ? <MkDash /> : <AttachmentField button="Attach File" c={l.clarity} name={l.name || `the ${words.one}`} onChange={clarity => patch(l.key, { clarity })} />) },
    ...(fixed && isEdit ? [] : [{ key: 'act', label: 'Action', width: picks ? 76 : 108, render: (l: Line) => {
      if (l.key === ENTRY) {
        return (
          <MkActions>
            <MkAction icon={editing ? MasterIcon.check(16) : MasterIcon.plus(17, 2.6)} label={editing ? `Update ${words.one}` : `Add ${words.one} to the list`} onClick={commit} />
            {editing && <MkAction soft icon={MasterIcon.x(14)} label="Cancel edit" onClick={resetDraft} />}
          </MkActions>
        );
      }
      if (l.takenBy) return <MkPill tone="amber" dot title={`A product goes in one RFQ per opportunity: this one is already in ${l.takenBy}`}>In {l.takenBy}</MkPill>;
      const last = own.length === 1;
      return (
        <MkActions>
          {!fixed && !picks && <MkAction icon={MasterIcon.edit(15)} label={`Edit ${words.one}`} disabled={editing === l.key} onClick={() => { setEditing(l.key); setDraft({ ...l, key: ENTRY }); }} />}
          <MkAction soft icon={MasterIcon.trash(15)} disabled={last} label={last ? `At least one ${words.one} is required` : `Remove ${words.one}`} onClick={() => remove(l)} />
        </MkActions>
      );
    } }]),
  ];

  /* ── Save ── */
  const submit = () => {
    const e: typeof err = {};
    if (!due) e.due = 'Pick the RFQ TAT date';
    else if (!isEdit && due < todayIso()) e.due = 'The TAT cannot be in the past';
    if (!assignee) e.assignee = 'Assign this RFQ to a team member';
    setErr(e); setTried(true);
    if (e.due || e.assignee) { toast.warning('Fill the highlighted fields', [e.due, e.assignee].filter(Boolean).join(' · ')); return; }
    if (!fixed && draft.itemId) {
      toast.warning(editing ? `Finish editing ${draft.name}` : `${draft.name} is not added yet`, editing ? 'Update or cancel it in the first row.' : 'Press + to add it, or clear it.');
      return;
    }
    if (!own.length && lines.length) { toast.warning('Nothing left to ask for', `Every product of ${deal?.code || 'the deal'} is already in an RFQ.`); return; }
    if (!lines.length) { toast.warning(`Add a ${words.one}`, `Add at least one ${words.one} to this RFQ.`); return; }
    const noQty = lines.findIndex(l => !l.takenBy && !(Number(l.qty) > 0));
    if (noQty >= 0) { setPage(Math.floor(noQty / PER_PAGE) + 1); toast.warning('Enter the quantity', lines[noQty].name); return; }
    void run(async () => { try {
      const path = { category, sub, type };
      const dealId = row ? (sub === 'opportunity' ? row.opportunity : row.shipment)?.id : deal?.id;
      const gone = saved?.items.filter(i => !own.some(l => l.id === i.id)).map(i => i.id) ?? [];
      if (row && gone.length) await rfqApi.clearSuppliers(row.id, gone);
      const r = await rfqApi.save({ path, dealId: dealId ?? null, dueDate: due, assigneeId: assignee, currency, lines: own }, row?.id);
      onSaved({ code: r.code, count: own.length, path, isEdit });
    } catch (x) {
      const f = apiFieldErrors(x);
      if (f.due_date || f.assignee_id) setErr({ due: f.due_date, assignee: f.assignee_id });
      toast.error(isEdit ? 'RFQ not updated' : 'RFQ not submitted', apiErrorMessage(x, 'Please try again.'));
    } });
  };

  /* ── Header: what the RFQ is for ── */
  const cat = categoryOf(category);
  const ship = row ? row.shipment?.code : sub === 'shipment' ? deal?.code : undefined;
  const opp = row ? row.opportunity?.code : deal?.opportunityCode || (sub === 'opportunity' ? deal?.code : undefined);
  const deals = [{ icon: MasterIcon.truck(null), label: 'Shipment ID', value: ship }, { icon: picks ? MasterIcon.tag(null) : MasterIcon.target(null), label: 'Opportunity ID', value: opp }];
  const customer = (row ? saved?.customer : deal?.customer) || (loading ? '…' : '-');
  const refs = [
    ...(isLinked(category) ? [...(sub === 'opportunity' ? deals.reverse() : deals), { icon: MasterIcon.user(null), label: 'Customer', value: customer }]
      : [
        { icon: MasterIcon.tag(null), label: 'Category', value: cat.title },
        category === 'other' ? { icon: MasterIcon.link(null), label: 'Linked To', value: 'General — no sale or stock' } : { icon: MasterIcon.box(null), label: 'Inventory Type', value: subOf({ category, sub })?.tab },
      ]),
    { icon: MasterIcon.grid(null), label: picks ? 'Type' : 'RFQ Type', value: TYPES[type].name },
  ];

  /** The assignee is set once; a new one is picked only when the server no longer accepts the saved one. */
  const assigneeLocked = !!row?.assigneeId && assignee === row.assigneeId && !err.assignee;
  const tat = row && tatOf(row);
  const title = `${TYPES[type].name} RFQ`;
  return (
    <MasterPopup formHeader width={1220} className="mk-mt-pop mk-stm mk-tight" icon={type === 'material' ? MasterIcon.truck(null) : MasterIcon.briefcase(null)} busy={saving} onClose={onClose} headerActions={<MasterPopupRefs items={refs} />}
      title={isEdit ? `Edit ${title} — ${row.code}` : `Create ${title}`}
      sub={isEdit ? 'Review and update the saved details of this RFQ case.' : `Define ${words.one}s, quantities and target pricing for this RFQ case.`}
      footerStart={<MasterPopupNote icon={MasterIcon.about()}>{isEdit ? `Editing ${row.code} — saved changes update this RFQ` : 'Submitting will generate a unique RFQ ID'}</MasterPopupNote>}
      footer={<>
        {onBack && <MasterPopupButton onClick={onBack}>{MasterIcon.chevronLeft(14, 2.4)}Back</MasterPopupButton>}
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={saving} disabled={loading} onClick={submit}>
          {!saving && (isEdit ? MasterIcon.save(14) : MasterIcon.send(14))}{saving ? 'Saving…' : isEdit ? 'Update RFQ' : 'Submit RFQ'}
        </MasterPopupButton>
      </>}>
      <div className="mk-mt-form">
        <MasterPopupCard icon={MasterIcon.user(null)} title="Basic Information">
          <MasterFormGrid cols={4}>
            {isEdit && loading ? [40, 45, 50, 45].map((w, i) => <MasterFieldSkeleton key={i} label={w} />) : <>
              <MasterField label="RFQ ID"><MasterAutoInput value={code} label="RFQ ID" /></MasterField>
              <MasterField label="RFQ TAT" required error={err.due}>
                <MasterDateField iconStart value={due} minDate={isEdit ? undefined : todayIso()} invalid={!!err.due} placeholder="Select TAT date…"
                  onChange={v => { setDue(v); setErr(p => ({ ...p, due: undefined })); }} />
              </MasterField>
              <MasterField label="Assign To" required error={err.assignee}>
                <MasterPicker single keys codeFirst options={people} selected={assignee ? [assignee] : []} loading={!members} disabled={assigneeLocked} noun="team member"
                  onChange={v => { setAssignee(v[0] ?? ''); setErr(p => ({ ...p, assignee: undefined })); }} softCode pageSize={30} rows={5} menuMinWidth={460} menuStart placeholder="Select user" groupTitle="Team Members" searchPlaceholder="Select user"
                  flat searchCount hideCount menuClassName="mk-stm-emp" />
              </MasterField>
              <MasterField label="RFQ Status">
                <MasterAutoInput label="RFQ Status" dot={tat === 'done' ? 'green' : tat === 'overdue' ? 'red' : 'teal'} value={tat === 'done' ? 'Completed' : tat === 'overdue' ? 'Overdue' : 'In Progress'} />
              </MasterField>
            </>}
          </MasterFormGrid>
        </MasterPopupCard>

        <MasterPopupCard icon={words.icon(null)} title={`${words.One} Details`} count={loading ? undefined : count(own.length, words.one)}>
          {loading ? <MasterPopupTableBox><ShimmerTable rows={3} cols={7} /></MasterPopupTableBox> : <>
            <MasterPopupTableBox>
              <MasterTable columns={columns} rows={rows} rowKey={l => l.key} empty="" rowClassName={l => (l.key === ENTRY ? `is-entry${editing ? ' is-edit' : ''}` : l.key === editing || l.takenBy ? 'is-off' : undefined)} />
              {!lines.length && <MasterPopupEmpty line icon={words.icon(null)}>{draft.itemId
                ? <><b>{draft.name}</b> is selected — {Number(draft.qty) > 0 ? '' : 'enter the quantity and '}click <b>+</b> to add it to this RFQ.</>
                : dealProducts && !dealProducts.size ? <>No product of this {sub} is marked <b>Sourcing Required</b>, so there is nothing to ask for yet.</>
                  : <>No {words.one}s added yet{!picks && <> — select a {words.one} above and click <b>+</b> to add it to this RFQ.</>}</>}</MasterPopupEmpty>}
            </MasterPopupTableBox>
            {lines.length > (picks ? PER_PAGE : 0) && <TableFooter plain unit={count(lines.length, words.one).replace(/^\d+ /, '')} total={lines.length} page={pageSafe} pageSize={PER_PAGE} onPage={setPage} />}
            {fixed && <MasterFieldNote>{own.length === lines.length ? `All mapped products of ${(sub === 'opportunity' ? opp : ship) || 'the deal'} are in this RFQ`
              : `${count(lines.length - own.length, words.one)} already in another RFQ of this deal, so left out of this one`}</MasterFieldNote>}
          </>}
        </MasterPopupCard>
      </div>
    </MasterPopup>
  );
}
