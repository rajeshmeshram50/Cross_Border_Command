/**
 * Assign / Edit Sourcing Target, in two stages: the target (TAT, assignee), then its products. Add Product opens in this
 * popup's place and comes back to it. Attachments picked here are uploaded on save.
 * Edit is the creator's: the assignee can change (the new one is notified) and a product with mapped suppliers stays.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  MasterAutoInput, MasterDateField, MasterField, MasterFieldSkeleton, MasterFormGrid, MasterIcon, MasterPicker, MasterPopup,
  MasterPopupAction, MasterPopupButton, MasterPopupCard, MasterPopupEmpty, MasterPopupNote, MasterPopupTableBox, MasterStages,
  MasterTable, MasterTabs, MkAction, MkActions, MkSr, TableFooter, type MasterColumn, type MasterPickOption,
} from '../../../../components/master-kit';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import { useToast } from '../../../../contexts/ToastContext';
import api from '../../../../api';
import AddProductPopup, { type AddMode } from './AddProductPopup';
import { apiErrorMessage, apiFieldErrors } from './apiError';
import { daysBetween, toDraft, todayIso, type ApiClarity, type ApiProduct, type DraftProduct, type SourceType, type SourcingTarget } from './data';
import { dmy, initials } from './format';
import { AttachmentCell, LoadFailed, PriceCell, ProductCell, SegmentCell } from './StmBits';
import { uploadP2pFile } from './upload';
import { useAbort } from './useAbort';
import type { Lookups } from './useLookups';

const PER_PAGE = 5;
const STEPS = [
  { title: 'Sourcing Target Details', sub: 'Target ID, start date, TAT & owner', icon: MasterIcon.target(18) },
  { title: 'Product Details', sub: 'Products from Master & new products', icon: MasterIcon.box(18) },
];
const SUBS = ['Step 1 of 2 · Sourcing Target ID, start date, TAT & assignee', 'Step 2 of 2 · Add the products to source'];

type EditLoad = {
  start?: string; due?: string; assignee?: string; assigneeId?: string | null; assigneeActive?: boolean;
  masterRows?: ApiProduct[]; manualRows?: ApiProduct[];
};

type Props = {
  /** Edit: the list row. */
  initial?: SourcingTarget;
  lookups: Lookups;
  onClose: () => void;
  onSaved: (r: { code: string; count: number; assignee: string; isEdit: boolean }) => void;
};

export default function AssignTargetModal({ initial, lookups, onClose, onSaved }: Props) {
  const toast = useToast();
  const isEdit = !!initial;
  const { members, failed, reload } = lookups;

  const [step, setStep] = useState(1);
  const [code, setCode] = useState(initial?.code ?? '');
  const [codeFailed, setCodeFailed] = useState(false);
  const [start, setStart] = useState(initial?.startDate || todayIso());
  const [due, setDue] = useState(initial?.dueDate ?? '');
  const [assignee, setAssignee] = useState(initial?.assigneeId ?? '');
  const [list, setList] = useState<DraftProduct[]>([]);
  const [tab, setTab] = useState<SourceType>(initial?.sources[0] ?? 'master');
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState<AddMode | null>(null);
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<{ due?: string; assignee?: string }>({});
  /** Set when the target's assignee has left: it must be given to someone else before it can be saved. */
  const [gone, setGone] = useState('');

  const next = useAbort();
  const loadCode = useCallback(() => {
    const signal = next();
    setCodeFailed(false);
    api.get<{ data: { code: string } }>('/p2p/sourcing-targets/next-code', { signal })
      .then(r => setCode(r.data.data.code), () => { if (!signal.aborted) setCodeFailed(true); });
  }, [next]);
  useEffect(() => {
    reload();   // picks up products and people added since the page opened
    if (!initial) loadCode();
    else {
      const signal = next();
      api.get<{ data: EditLoad }>(`/p2p/sourcing-targets/${encodeURIComponent(initial.code)}`, { signal }).then(r => {
        const d = r.data.data;
        const rows = [...(d.masterRows ?? []).map(p => toDraft(p, 'master')), ...(d.manualRows ?? []).map(p => toDraft(p, 'manual'))];
        setList(rows);
        setTab(t => (rows.some(p => p.source === t) || !rows.length ? t : rows[0].source));
        if (d.due) setDue(d.due);
        if (d.start) setStart(d.start);
        if (d.assigneeActive === false) {
          setAssignee('');
          setGone(d.assignee || 'The assignee');
          setErr({ assignee: `${d.assignee || 'The assignee'} is no longer active — pick another team member` });
        } else setAssignee(d.assigneeId ?? '');
        setLoading(false);
      }, e => {
        if (signal.aborted) return;
        toast.error('Couldn’t open the sourcing target', apiErrorMessage(e, 'Please try again.'));
        onClose();
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const people = useMemo<MasterPickOption[]>(() => {
    const opts = (members ?? []).map(m => ({
      value: String(m.id), title: m.name, initials: initials(m.name), code: m.code ?? undefined,
      sub: [m.designation, m.department].filter(Boolean).join(' · '),
      meta: [{ icon: MasterIcon.briefcase(null), text: m.department }, { icon: MasterIcon.user(null), text: m.designation }, { icon: MasterIcon.shield(null), text: m.primaryRole }],
    }));
    // The current assignee may be outside this branch's list; keep them pickable.
    if (initial?.assigneeId && !gone && !opts.some(o => o.value === initial.assigneeId)) {
      opts.unshift({ value: initial.assigneeId, title: initial.assignedTo, initials: initials(initial.assignedTo), code: undefined, sub: '', meta: [] });
    }
    return opts;
  }, [members, initial, gone]);

  const who = people.find(p => p.value === assignee);

  const days = due ? daysBetween(start, due) : null;
  const problems = () => {
    const e: typeof err = {};
    if (!due) e.due = 'Pick the target completion date';
    else if (due < start) e.due = 'The TAT cannot be before the start date';
    else if (!isEdit && due < todayIso()) e.due = 'The TAT cannot be in the past';
    if (!assignee) e.assignee = gone ? `${gone} is no longer active — pick another team member` : 'Assign this target to a team member';
    return e;
  };
  /** Marks what is missing in stage 1 and stays on it; true when both fields are fine. */
  const detailsOk = () => {
    const e = problems();
    if (!e.due && !e.assignee) return true;
    setErr(e); setStep(1);
    toast.warning('Fill the highlighted fields', [e.due, e.assignee].filter(Boolean).join(' · '));
    return false;
  };
  /** Stage 2 opens only with a valid TAT and assignee, from the button or its stage card. */
  const goTo = (n: number) => { if (n === 1 || (!loading && detailsOk())) setStep(n); };

  const groups = useMemo(() => ({ master: list.filter(p => p.source === 'master'), manual: list.filter(p => p.source === 'manual') }), [list]);
  const shown = groups[tab];
  const pageSafe = Math.min(page, Math.max(1, Math.ceil(shown.length / PER_PAGE)));
  const from = (pageSafe - 1) * PER_PAGE;

  const applyProducts = (rows: DraftProduct[]) => {
    const source = rows[0].source;
    const edited = list.some(p => p.key === rows[0].key);
    if (edited) setList(l => l.map(p => rows.find(r => r.key === p.key) ?? p));
    else {
      setList(l => [...l, ...rows]);
      setTab(source);
      setPage(Math.ceil((groups[source].length + rows.length) / PER_PAGE));   // where the new rows are
    }
    setAdding(null);
    toast.success(edited ? 'Product updated' : `${rows.length} product${rows.length > 1 ? 's' : ''} added`,
      rows.length === 1 ? rows[0].name : `Added from the Product Master to ${code || 'this target'}`);
  };

  const columns = useMemo<MasterColumn<DraftProduct>[]>(() => [
    { key: 'sr', label: 'Sr. No', width: 86, render: (_p, i) => <MkSr n={from + i + 1} /> },
    { key: 'product', label: 'Product', width: 330, grow: true, align: 'left', render: p => <ProductCell p={p} /> },
    ...(tab === 'master' ? [{ key: 'segment', label: 'Segment', width: 160, render: (p: DraftProduct) => <SegmentCell p={p} /> }] : []),
    { key: 'price', label: 'Target Price', width: 170, render: p => <PriceCell p={p} /> },
    { key: 'file', label: 'Attachment', width: 224, render: p => <AttachmentCell c={p.clarity} name={p.name} /> },
    { key: 'act', label: 'Action', width: 136, render: p => (
      <MkActions>
        <MkAction icon={MasterIcon.edit(15)} label="Edit product" onClick={() => setAdding({ kind: p.source, edit: p })} />
        <MkAction soft icon={MasterIcon.trash(15)} disabled={p.mapped} label={p.mapped ? 'Remove its mapped suppliers in the report first' : 'Remove product'}
          onClick={() => setList(l => l.filter(x => x.key !== p.key))} />
      </MkActions>
    ) },
  ], [tab, from]);

  const submit = async () => {
    if (!detailsOk()) return;
    if (!list.length) { setStep(2); toast.warning('Add a product', 'Add at least one product to this sourcing target.'); return; }
    setSaving(true);
    try {
      const clarity = await Promise.all(list.map(async (p): Promise<ApiClarity> => {
        if (!p.clarity) return null;
        return { type: p.clarity.type, val: p.clarity.file ? await uploadP2pFile(p.clarity.file, 'clarity') : p.clarity.value };
      }));
      const body = {
        source: groups.master.length ? 'master' : 'manual', due_date: due, assignee_id: assignee,
        products: list.map((p, i) => ({
          ...(p.id ? { id: p.id } : {}), from: p.source, uom: p.uom || null, target_price: p.price || null, clarity: clarity[i],
          ...(p.source === 'manual' ? { name: p.name } : { code: p.code || null, product_id: p.productId ?? null }),
        })),
      };
      const res = initial
        ? await api.put<{ data: { id: string } }>(`/p2p/sourcing-targets/${encodeURIComponent(initial.code)}`, body)
        : await api.post<{ data: { id: string } }>('/p2p/sourcing-targets', body);
      onSaved({ code: res.data.data.id, count: list.length, assignee: people.find(o => o.value === assignee)?.title ?? '', isEdit });
    } catch (x) {
      const f = apiFieldErrors(x);
      if (f.due_date || f.assignee_id) { setErr({ due: f.due_date, assignee: f.assignee_id }); setStep(1); }
      toast.error(isEdit ? 'Update failed' : 'Assign failed', apiErrorMessage(x, 'Please try again.'));
      setSaving(false);
    }
  };

  if (adding) {
    return <AddProductPopup mode={adding} code={code} lookups={lookups} list={list} onMode={setAdding} onClose={() => setAdding(null)} onDone={applyProducts} />;
  }

  const saveLabel = isEdit ? 'Update Sourcing Target' : 'Assign Sourcing Target';
  return (
    <MasterPopup formHeader width={1300} className="mk-mt-pop mk-stm" icon={MasterIcon.target(null)} busy={saving} onClose={onClose}
      title={isEdit ? `Edit Sourcing Target · ${initial.code}` : 'Assign Sourcing Target'} sub={SUBS[step - 1]}
      stages={<MasterStages steps={STEPS} current={step} reached={2} onGoto={goTo} />}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>
        {step === 1 ? 'Sourcing Target ID is generated automatically' : 'Add products from the Product Master or as new entries'}
      </MasterPopupNote>}
      footer={step === 1 ? <>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary disabled={loading} onClick={() => goTo(2)}>Save &amp; Next{MasterIcon.chevronRight(14, 2.4)}</MasterPopupButton>
      </> : <>
        <MasterPopupButton onClick={() => setStep(1)}>{MasterIcon.chevronLeft(14, 2.4)}Previous</MasterPopupButton>
        <MasterPopupButton primary busy={saving} disabled={loading} onClick={() => void submit()}>
          {!saving && MasterIcon.check(14, 2.6)}{saving ? 'Saving…' : saveLabel}
        </MasterPopupButton>
      </>}>
      <div className="mk-mt-form">
        {step === 1 && codeFailed && <LoadFailed what="The next Sourcing Target ID (it is still given on save)" onRetry={loadCode} />}
        {step === 1 && failed.members && <LoadFailed what="The team members" onRetry={reload} />}
        {step === 1 ? (
          <MasterPopupCard icon={MasterIcon.target(null)} title="Sourcing Target Details" sub="Sourcing Target ID is generated automatically — set the TAT and choose who will source it">
            <MasterFormGrid cols={4} className="mk-stm-gap12">
              {loading ? [40, 45, 50, 45].map((w, i) => <MasterFieldSkeleton key={i} label={w} />) : <>
                <MasterField label="Sourcing Target ID"><MasterAutoInput value={code} label="Sourcing Target ID" /></MasterField>
                <MasterField label="Start Date" extra={start === todayIso() && <span className="mk-stm-lbl">{MasterIcon.lock(9, 2.4)}Today</span>}>
                  <div className="mk-stm-lock">{MasterIcon.calendar(14)}{dmy(start)}{MasterIcon.lock(13)}</div>
                </MasterField>
                <MasterField label="Sourcing TAT" required error={err.due} extra={days != null && days >= 0 && <span className="mk-stm-lbl is-days">{days} day{days === 1 ? '' : 's'}</span>}>
                  <span className="mk-stm-ctl">{MasterIcon.calendar(14)}<MasterDateField value={due} minDate={start} invalid={!!err.due} placeholder="Select target date"
                    onChange={v => { setDue(v); setErr(p => ({ ...p, due: undefined })); }} /></span>
                </MasterField>
                <MasterField label="Assigned To" required error={err.assignee}>
                  <span className="mk-stm-ctl">{!who && MasterIcon.user(14)}<MasterPicker single keys options={people} selected={assignee ? [assignee] : []} loading={!members} noun="team member"
                    onChange={v => { setAssignee(v[0] ?? ''); setErr(p => ({ ...p, assignee: undefined })); }} pageSize={30} menuMinWidth={640}
                    flat snug softCode hideCount showIcon chipIcon={who?.initials} menuClassName="mk-stm-people"
                    placeholder="Select sourcing executive" groupTitle={`Sourcing Team · ${people.length} member${people.length === 1 ? '' : 's'}`} groupHint="Department · Designation · Role" searchPlaceholder="Search by name, code, department, designation or role" /></span>
                </MasterField>
              </>}
            </MasterFormGrid>
          </MasterPopupCard>
        ) : (
          <MasterPopupCard icon={MasterIcon.box(null)} title="Product Details" count={list.length} sub="Add the products to source · pick from the Product Master or enter new products"
            actions={<MasterPopupAction disabled={loading} onClick={() => setAdding({ kind: null })}>{MasterIcon.plus(13, 2.6)}Add Product</MasterPopupAction>}>
            <MasterTabs<SourceType> ariaLabel="Product source" value={tab} onChange={t => { setTab(t); setPage(1); }} tabs={[
              { key: 'master', label: 'Products from Master', icon: MasterIcon.database(14), count: groups.master.length },
              { key: 'manual', label: 'New Product Entry (Not in Master)', icon: MasterIcon.edit(14), count: groups.manual.length },
            ]} />
            {loading ? <MasterPopupTableBox><ShimmerTable rows={3} cols={columns.length} /></MasterPopupTableBox>
              : !shown.length ? (
                <MasterPopupEmpty icon={tab === 'master' ? MasterIcon.database(null) : MasterIcon.edit(null)} title={tab === 'master' ? 'No products from Master yet' : 'No new products added yet'}>
                  Use <b>Add Product</b> to {tab === 'master' ? <>pick products from the <b>Product Master</b> with target price &amp; attachment.</> : <>add products that are <b>not in the Product Master</b>.</>}
                </MasterPopupEmpty>
              ) : <>
                <MasterPopupTableBox><MasterTable columns={columns} rows={shown.slice(from, from + PER_PAGE)} rowKey={p => p.key} empty="" /></MasterPopupTableBox>
                <TableFooter plain unit={shown.length === 1 ? 'product' : 'products'} total={shown.length} page={pageSafe} pageSize={PER_PAGE} onPage={setPage} />
              </>}
          </MasterPopupCard>
        )}
      </div>
    </MasterPopup>
  );
}
