import { useEffect, useState } from 'react';
import api from '../../../api';
import { formatDmy } from '../../../utils/formatDmy';
import { useToast } from '../../../contexts/ToastContext';
import { useScrollLock } from '../../../hooks/useScrollLock';
import { useSelectionLock } from '../../../hooks/useSelectionLock';
import {
  type BasicFormState, EMPTY_BASIC, seedBasicFromOpp, type ProductRow, calcRow, isIntraState, TERMS_MAX_LEN, type Charges, NO_CHARGES, chargesTotal, TERMS_LIMIT_MSG,
  type QpiInitialOpp, type RemovedProduct, AMOUNT_MAX
} from './qpiFormModel';
import { displayProductLabel, splitSegmentNames, useQpiMasters, useFrozenConsigneeId, type LoadedMasters } from './qpiMasters';
import { QpiSection, QpiTerms, QpiHeadRef, QpiGstRef, BasicFormSkeleton, QpiProductsSkeleton } from './QpiCreateParts';
import { BasicForm, labelCode } from './QpiBasicForm';
import { ProductsStep } from './QpiProductsStep';
import { MasterViewDrawer, MasterViewButton, MasterIcon, MkPill, MasterFieldSkeleton } from '../../../components/master-kit';
import { sv } from '../core-masters/PartyListKit';
import { QPI_ICO, docCode as shownDocCode, type Quotation } from './qpiConfig';
import { SALES_DOC_BASE, type SalesDocKind } from './salesDocActions';
import './qpi.css';

const DOC_MODAL = {
  quotation: {
    noun: 'Quotation',
    lower: 'quotation',
    title: 'Quotation',
    stepTitle: 'Basic Quotation Details',
    lockConsigneeOnEdit: false,
    emptySubmitLocked: false,
  },
  pi: {
    noun: 'PI',
    lower: 'PI',
    title: 'Proforma Invoice (PI)',
    stepTitle: 'Basic PI Details',
    lockConsigneeOnEdit: true,
    emptySubmitLocked: true,
  },
} as const;

type SectionKey = 'basic' | 'products' | 'terms';

const SECTION_ICO = {
  products: <><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" /></>,
  terms: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="9" y1="13" x2="15" y2="13" /><line x1="9" y1="17" x2="13" y2="17" /></>,
};

const REF_ICO = {
  doc: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></>,
  direct: <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />,
  opp: <><circle cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="6" /><circle cx="12" cy="12" r="2" /></>,
  user: <><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>,
  intl: <><circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" /></>,
  domestic: <path d="M3 10l9-7 9 7v10H3z" />,
};
const refIco = (k: keyof typeof REF_ICO) => sv(REF_ICO[k], 13, 2.3);

const BASIC_LABELS: Record<string, string> = {
  customer: 'Customer', consignee: 'Consignee', bankName: 'Bank Name', exchangeRate: 'Exchange Rate',
  incoTerm: 'INCO Term', portOfLoading: 'Port of Loading',
  portOfDischarge: 'Port of Discharge', finalDestination: 'Final Destination',
  originCountry: 'Origin Country', stateCode: 'State Code',
  dispatchFrom: 'Dispatch From', deliverTo: 'Deliver To',
};

const EMPTY_DRAFT: ProductRow = { id: 0, productId: null, hsn: null, name: '', qty: 0, rate: 0, taxPct: 0 };

function basicFormErrors(form: BasicFormState): Set<string> {
  const errs = new Set<string>();
  if (!form.customerId)            errs.add('customer');
  if (!form.consigneeId)           errs.add('consignee');
  if (!form.bankName)              errs.add('bankName');
  if (form.docType === 'International') {
    if (!(Number(form.exchangeRate) > 0)) errs.add('exchangeRate');
    if (!form.incoTerm)            errs.add('incoTerm');
    if (!form.portOfLoading)       errs.add('portOfLoading');
    if (!form.portOfDischarge)     errs.add('portOfDischarge');
    if (!form.finalDestination)    errs.add('finalDestination');
    if (!form.originCountry)       errs.add('originCountry');
  } else {
    if (form.customerId && !form.stateCode) errs.add('stateCode');
    if (!form.dispatchFrom.trim())          errs.add('dispatchFrom');
    if (!form.deliverTo.trim())             errs.add('deliverTo');
  }
  return errs;
}

function seedForm(initialOpp: QpiInitialOpp | undefined, source: Quotation | null): BasicFormState {
  if (initialOpp) return seedBasicFromOpp(initialOpp);
  if (!source) return { ...EMPTY_BASIC };
  return {
    ...EMPTY_BASIC,
    opportunity:     source.oppId ? `${source.oppId} – ${source.customer}` : '',
    opportunityDate: source.oppDate ?? '',
    customer:        source.customer ? `${source.customer}` : '',
    consignee:       source.consignee ? `${source.consignee}` : '',
  };
}

function formFromRecord(r: any, masters: LoadedMasters): BasicFormState {
  const custRow = r.customer_id != null
    ? masters.customersRaw.find(c => c.dbId === r.customer_id) : null;
  const consRow = r.consignee_id != null
    ? masters.consigneesRaw.find(c => c.dbId === r.consignee_id) : null;
  const oppRow  = r.opp_id != null
    ? masters.opportunitiesRaw.find(o => o.leadId === r.opp_id) : null;
  const bankRow = r.bank_account_id != null
    ? masters.banksRaw.find(b => b.dbId === r.bank_account_id) : null;
  return {
    docType:          r.doc_type ?? 'International',
    opportunity:      oppRow ? `${oppRow.opp_code} – ${oppRow.sender_company}` : (r.opp_code ?? ''),
    opportunityDate:  r.opportunity_date ? formatDmy(r.opportunity_date) : '',
    customer:         custRow ? `${custRow.code} – ${custRow.company}` : (r.customer_name ?? ''),
    consignee:        consRow ? `${consRow.code} – ${consRow.company}` : (r.consignee_name ?? ''),
    bankName:         bankRow?.label ?? (r.bank_label ?? ''),
    currency:         r.currency ?? '',
    exchangeRate:     r.exchange_rate != null ? String(r.exchange_rate) : '',
    incoTerm:         r.inco_term ?? '',
    portOfLoading:    r.port_of_loading ?? '',
    portOfDischarge:  r.port_of_discharge ?? '',
    finalDestination: r.final_destination ?? '',
    originCountry:    r.origin_country ?? '',
    stateCode:        custRow?.stateCode || (r.state_code ?? ''),
    dispatchFrom:     r.dispatch_from ?? '',
    deliverTo:        r.deliver_to ?? '',
    customerGstNo:    custRow?.gstNumber || (r.customer_gst_no ?? ''),
    oppId:            r.opp_id ?? null,
    customerId:       r.customer_id ?? null,
    consigneeId:      r.consignee_id ?? null,
    bankAccountId:    r.bank_account_id ?? null,
  };
}

function productsFromRecord(r: any): ProductRow[] {
  return (Array.isArray(r.items) ? r.items : [])
    .filter((it: any) => it.product_id != null || (it.product_name ?? '').toString().trim() !== '')
    .map((it: any, i: number) => ({
      id:        Date.now() + i,
      productId: it.product_id ?? null,
      hsn:       it.hsn_code ?? null,
      name:      it.product_name ?? '',
      qty:       Number(it.quantity ?? 0),
      rate:      Number(it.rate ?? 0),
      taxPct:    Number(it.tax_pct ?? 0),
    }));
}

function docPayload(form: BasicFormState, products: ProductRow[], charges: Charges, terms: string) {
  const isDomestic = form.docType === 'Domestic';
  return {
    doc_type:          form.docType,
    opp_id:            form.oppId,
    customer_id:       form.customerId,
    consignee_id:      form.consigneeId,
    bank_account_id:   form.bankAccountId,
    currency:          isDomestic ? 'INR' : (form.currency || null),
    exchange_rate:     form.exchangeRate ? Number(form.exchangeRate) : null,
    inco_term:         form.incoTerm        || null,
    port_of_loading:   form.portOfLoading   || null,
    port_of_discharge: form.portOfDischarge || null,
    final_destination: form.finalDestination|| null,
    origin_country:    form.originCountry   || null,
    state_code:        form.stateCode       || null,
    dispatch_from:     isDomestic ? (form.dispatchFrom  || null) : null,
    deliver_to:        isDomestic ? (form.deliverTo     || null) : null,
    customer_gst_no:   isDomestic ? (form.customerGstNo || null) : null,
    shipping:          Number(charges.shipping) || 0,
    packaging:         Number(charges.packaging) || 0,
    other_charges:     Number(charges.other) || 0,
    terms:             terms || null,
    items: products.map(p => ({
      product_id:   p.productId,
      product_name: p.name,
      hsn_code:     p.hsn,
      quantity:     Number(p.qty),
      rate:         Number(p.rate),
      tax_pct:      Number(p.taxPct) || 0,
    })),
  };
}

type CreateDocProps = {
  editId: number | null;
  initialOpp?: QpiInitialOpp;
  seed?: BasicFormState;
  leadConsigneeId?: number | null;
  onClose: () => void;
  onSubmit: () => void;
};

function QpiCreateModal({ kind, editId, source = null, initialOpp, seed, leadConsigneeId, onClose, onSubmit }: CreateDocProps & {
  kind: SalesDocKind;
  source?: Quotation | null;
}) {
  const cfg = DOC_MODAL[kind];
  const base = SALES_DOC_BASE[kind];
  const isEdit = editId != null;
  const toast = useToast();
  useScrollLock(true, '.mk-vw-ov');
  useSelectionLock();
  const masters = useQpiMasters(true);
  const [shut, setShut] = useState<Partial<Record<SectionKey, boolean>>>({});
  const [form, setForm] = useState<BasicFormState>(() => seed ?? seedForm(initialOpp, source));
  const [basicErrors, setBasicErrors] = useState<Set<string>>(new Set());
  const [productsMissing, setProductsMissing] = useState(false);
  const [docChecking, setDocChecking] = useState(false);
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [removedProducts, setRemovedProducts] = useState<RemovedProduct[]>([]);
  const [terms, setTerms] = useState('');
  const [charges, setCharges] = useState<Charges>(NO_CHARGES);
  const [draft, setDraft] = useState<ProductRow>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [piType, setPiType] = useState<'with_shipment' | 'without_shipment'>('with_shipment');
  const [existingCode, setExistingCode] = useState<string | null>(null);
  const [existingDate, setExistingDate] = useState<string | null>(null);
  const [hydrating, setHydrating] = useState(false);
  const [previewCode, setPreviewCode] = useState<string | null>(null);
  const frozenConsigneeId = useFrozenConsigneeId(leadConsigneeId, initialOpp, form.oppId, masters);
  const busy = saving || docChecking;

  useEffect(() => {
    if (isEdit) return;
    let cancelled = false;
    api.get(`${base}/preview-code`)
      .then(({ data }) => { if (!cancelled) setPreviewCode(data?.data?.code ?? null); })
      .catch(() => {  });
    return () => { cancelled = true; };
  }, [isEdit, base]);

  useEffect(() => {
    if (!isEdit) return;
    if (masters.loading) return;
    let cancelled = false;
    setHydrating(true);
    api.get(`${base}/${editId}`)
      .then(({ data }) => {
        if (cancelled) return;
        const r = data?.data;
        if (!r) return;
        setExistingCode(r.code ?? null);
        setExistingDate(r.created_at ? formatDmy(r.created_at) : null);
        setPiType(r.pi_type === 'without_shipment' ? 'without_shipment' : 'with_shipment');
        setForm(formFromRecord(r, masters));
        setProducts(productsFromRecord(r));
        setTerms(r.terms ?? '');
        setCharges({ shipping: Number(r.shipping ?? 0), packaging: Number(r.packaging ?? 0), other: Number(r.other_charges ?? 0) });
      })
      .catch(() => toast.error('Load failed', `Could not load this ${cfg.lower} for editing.`))
      .finally(() => { if (!cancelled) setHydrating(false); });
    return () => { cancelled = true; };
  }, [editId, isEdit, masters.loading]); // eslint-disable-line react-hooks/exhaustive-deps

  const showBasicErrors = (errs: Set<string>) => {
    setShut(prev => ({ ...prev, basic: false }));
    document.querySelector('[data-field="qpi-basic"]')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    const fillable = Array.from(errs).filter(k => k !== 'stateCode');
    if (fillable.length === 0) {
      toast.error(
        'Customer has no GST state code',
        "State Code is taken from the customer's address. Open this customer's record, set the State, then reopen this form.",
      );
      return;
    }
    toast.error('Missing required fields', `Please fill: ${fillable.map(k => BASIC_LABELS[k]).join(', ')}`);
  };

  const partyDocsReady = async () => {
    if (kind !== 'pi' || isEdit) return true;
    setDocChecking(true);
    try {
      const { data } = await api.get<{ data?: { ok?: boolean; message?: string | null } }>(
        `${base}/party-docs-check`,
        { params: { customer_id: form.customerId, consignee_id: form.consigneeId } },
      );
      if (data?.data?.ok === false) {
        toast.error(
          'Documents pending',
          data.data.message
            ?? 'Upload the mandatory KYC / Due Diligence / Trade Licence documents for this customer and consignee before creating a PI.',
        );
        return false;
      }
    } catch {
    } finally {
      setDocChecking(false);
    }
    return true;
  };

  const submit = async () => {
    if (busy) return;
    const errs = basicFormErrors(form);
    setBasicErrors(errs);
    setProductsMissing(products.length === 0);
    if (errs.size > 0) { showBasicErrors(errs); return; }
    if (products.length === 0) { toast.error('No products', 'Add at least one line item.'); return; }
    if (products.some(p => !(p.qty > 0 && p.rate > 0))) { toast.error('Quantity and rate required', 'Every product needs a quantity and rate above 0.'); return; }
    if (terms.length > TERMS_MAX_LEN) { toast.error('Character limit reached', TERMS_LIMIT_MSG); return; }
    if (grandTotal > AMOUNT_MAX || products.some(p => calcRow(p).amount > AMOUNT_MAX)) {
      toast.error('Amount too large', `A line amount or the grand total is above ${AMOUNT_MAX.toLocaleString('en-IN', { minimumFractionDigits: 2 })}. Lower the quantity, rate or charges.`);
      return;
    }
    if (!(await partyDocsReady())) return;
    setSaving(true);
    try {
      const withHsn = products.map(p => p.hsn || p.productId == null ? p : { ...p, hsn: masters.productsRaw.find(m => m.dbId === p.productId)?.hsn ?? null });
      const payload = docPayload(form, withHsn, charges, terms);
      const body = kind === 'pi' ? { pi_type: piType, source_quotation_id: source?.id ?? null, ...payload } : payload;
      if (isEdit) {
        await api.put(`${base}/${editId}`, body);
        toast.success(`${cfg.noun} Updated`, `${existingCode ?? cfg.noun} saved.`);
      } else {
        await api.post(base, body);
        toast.success(`${cfg.noun} Created`, source ? `Converted ${source.qtNo} → new draft PI` : 'Saved as draft for review');
      }
      onSubmit();
    } catch (e: any) {
      const data = e?.response?.data;
      const msg = data?.message
        ?? (data?.errors ? Object.values(data.errors).flat().join(' ') : `Could not save the ${cfg.lower}.`);
      toast.error('Save failed', String(msg));
    } finally {
      setSaving(false);
    }
  };

  const addProduct = () => {
    if (!draft.name) {
      toast.error('Product required', 'Please select a product from the dropdown first.');
      return;
    }
    if (!(draft.qty > 0)) {
      toast.error('Quantity required', 'Enter a quantity greater than 0.');
      return;
    }
    if (!(draft.rate > 0)) {
      toast.error('Rate required', 'Enter a product rate greater than 0.');
      return;
    }
    const dup = draft.productId
      ? products.some(p => p.productId === draft.productId)
      : products.some(p => p.name === draft.name);
    if (dup) {
      toast.error('Already added', `${draft.name} is already in the list. Remove it first to change quantity or rate.`);
      return;
    }
    setProducts(p => [...p, { ...draft, id: Date.now() }]);
    setRemovedProducts(r => r.filter(x => x.row.name !== draft.name));
    setDraft(EMPTY_DRAFT);
  };
  const removeProduct = (id: number) => {
    const at = products.findIndex(x => x.id === id);
    const removed = products[at];
    if (!removed) return;
    setProducts(p => p.filter(x => x.id !== id));
    setRemovedProducts(r => [...r, { row: removed, at }]);
    toast.warning('Product removed', `${displayProductLabel(removed.name)} removed — you can restore it below the table.`);
  };
  const restoreProduct = (k: number | 'all') => {
    const back = removedProducts.filter((_, n) => k === 'all' || n === k);
    if (!back.length) return;
    setRemovedProducts(r => r.filter((_, n) => k !== 'all' && n !== k));
    setProducts(p => {
      const next = [...p];
      [...back].sort((a, b) => a.at - b.at).forEach(({ row, at }) => {
        if (!next.some(x => x.name === row.name)) next.splice(Math.min(at, next.length), 0, row);
      });
      return next;
    });
    toast.success(back.length === 1 ? 'Product restored' : 'Products restored',
      back.length === 1 ? `${displayProductLabel(back[0].row.name)} is back in the list.` : `${back.length} products are back in the list.`);
  };
  useEffect(() => { setRemovedProducts([]); }, [form.oppId]);
  const clearError = (k: string) => setBasicErrors(prev => {
    if (!prev.has(k)) return prev;
    const next = new Set(prev); next.delete(k); return next;
  });

  const subTotal = products.reduce((s, p) => s + calcRow(p).sub, 0);
  const taxTotal = products.reduce((s, p) => s + calcRow(p).taxAmt, 0);
  const grandTotal = subTotal + taxTotal + chargesTotal(charges);
  const customerRow = masters.customersRaw.find(c => c.dbId === form.customerId);

  const docCode = shownDocCode(existingCode ?? previewCode) || 'Auto-assigned';
  const currency = form.docType === 'Domestic' ? 'INR' : (form.currency || '—');
  const docIcon = (size: number) => sv(QPI_ICO[kind], size, 2.2);
  const close = () => { if (!busy) onClose(); };
  const isIntl = form.docType === 'International';
  const oppCode = labelCode(form.opportunity);
  const loading = hydrating || masters.loading;
  const subline = loading ? 'Loading…' : isEdit
    ? `Update the ${cfg.lower} details below — saving overwrites the existing record.`
    : oppCode ? `${cfg.noun} details, product pricing & terms` : `Direct ${cfg.lower} · products, pricing & terms`;
  const section = (k: SectionKey) => ({ open: !shut[k], onToggle: () => setShut(prev => ({ ...prev, [k]: !prev[k] })) });

  return (
    <MasterViewDrawer
      icon={docIcon(24)}
      code={docCode}
      title={`${isEdit ? 'Edit' : 'Create'} ${cfg.title}`}
      subline={<span className="qpi-hd-sub" title={subline}>{subline}</span>}
      panels={
        <div className="qpi-hd-refs">
          <QpiHeadRef loading={loading} icon={refIco('doc')} label={`${cfg.noun} No`} value={docCode}
            sub={isEdit ? (existingDate ? `Editing · created ${existingDate}` : 'Editing') : `Draft · ${formatDmy(new Date())}`} />
          {oppCode
            ? <QpiHeadRef loading={loading} icon={refIco('opp')} label="Opportunity" value={oppCode} sub={form.opportunityDate} />
            : <QpiHeadRef loading={loading} icon={refIco('direct')} label={`${cfg.noun} Type`} value="Direct" sub="No opportunity" />}
          <QpiHeadRef loading={loading} icon={refIco('user')} label="Customer" value={customerRow?.company || (oppCode ? '—' : 'Not selected')} sub={customerRow?.code} />
          <QpiHeadRef loading={loading} icon={refIco(isIntl ? 'intl' : 'domestic')} label="Document Type" value={form.docType || '—'} sub={currency} />
        </div>
      }
      footerIcon={docIcon(14)}
      footerTitle={docCode}
      footerMeta={`${products.length} product${products.length === 1 ? '' : 's'} · ${currency}`}
      actions={
        <MasterViewButton primary onClick={() => void submit()} disabled={(cfg.emptySubmitLocked && products.length === 0) || busy || loading}>
          {busy ? <span className="qpi-send-spin" /> : MasterIcon.send(13)}
          {docChecking ? 'Checking documents…' : saving ? (isEdit ? 'Updating…' : 'Saving…') : `${isEdit ? 'Update' : 'Submit'} ${cfg.noun}`}
        </MasterViewButton>
      }
      onClose={close}
    >
      <div className={`qpi-drawer pty-grad${busy ? ' is-busy' : ''}`}>
        <QpiSection id="qpi-basic" icon={docIcon(17)} kicker={cfg.noun} title={cfg.stepTitle}
          sub={isIntl ? `Export ${cfg.lower} · currency, INCO term and shipping route` : `Domestic ${cfg.lower} · GST and delivery details`}
          end={!loading && form.docType ? <MkPill tone="teal">{form.docType}</MkPill> : undefined} {...section('basic')}>
          {loading ? <BasicFormSkeleton /> : (
            <BasicForm
              form={form} setForm={setForm}
              masters={masters}
              direct={seed != null && seed.oppId == null}
              lockParty={!!initialOpp || isEdit || seed?.oppId != null}
              lockConsignee={(cfg.lockConsigneeOnEdit && isEdit) || !!frozenConsigneeId}
              lockDocType={isEdit}
              errors={basicErrors}
              clearError={clearError}
            />
          )}
        </QpiSection>

        <QpiSection id="qpi-products" icon={sv(SECTION_ICO.products, 17, 2.2)} kicker="Products" title="Product Details"
          sub={`${cfg.noun} product pricing with live ${isIntl ? 'tax' : 'GST'} & amount computation`}
          end={isIntl || loading ? undefined : <QpiGstRef code={customerRow?.stateCode || undefined} intra={isIntraState(form.stateCode, masters.homeStateCode)} />}
          {...section('products')}>
          {loading ? <QpiProductsSkeleton /> : (
          <ProductsStep
            form={form}
            products={products}
            setProducts={setProducts}
            removeProduct={removeProduct}
            removed={removedProducts}
            restoreProduct={restoreProduct}
            docLabel={cfg.lower}
            draft={draft}
            setDraft={setDraft}
            addProduct={addProduct}
            charges={charges} setCharges={setCharges}
            subTotal={subTotal} grandTotal={grandTotal}
            productOptions={masters.products}
            productsRaw={masters.productsRaw}
            loadingProducts={masters.loading}
            homeStateCode={masters.homeStateCode}
            customerSegments={splitSegmentNames(customerRow?.segment)}
            customerSegmentIds={customerRow?.segmentIds}
            showMissing={productsMissing}
          />
          )}
        </QpiSection>

        <QpiSection id="qpi-terms" icon={sv(SECTION_ICO.terms, 17, 2.2)} kicker="Terms" title={`${cfg.noun} Terms & Conditions`}
          sub={`Define the terms & conditions for this ${cfg.lower}.`} {...section('terms')}>
          {loading ? <MasterFieldSkeleton height={196} /> : <QpiTerms noun={cfg.lower} terms={terms} setTerms={setTerms} />}
        </QpiSection>
      </div>
    </MasterViewDrawer>
  );
}

export const CreateQuotationModal = (props: CreateDocProps) => <QpiCreateModal kind="quotation" {...props} />;

export const CreatePIModal = (props: CreateDocProps & { source: Quotation | null }) => <QpiCreateModal kind="pi" {...props} />;
