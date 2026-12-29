/**
 * Map a Supplier Master supplier with its price. Domestic: ₹ with GST. International: the supplier's currency at an
 * exchange rate, no GST. Edit keeps the supplier and changes only the quote.
 */
import { Suspense, useEffect, useMemo, useState } from 'react';
import {
  MasterAutoInput, MasterField, MasterFormGrid, MasterIcon, MasterInput, MasterPicker, MasterPopup, MasterPopupButton, MasterPopupCard,
  MasterPopupNote, MasterSelectField, type MasterPickOption,
} from '../../../../components/master-kit';
import { useToast } from '../../../../contexts/ToastContext';
import { lazyPage } from '../../../../utils/lazyPage';
import type { SupplierScope } from '../../p2p-master-management/supplier-management/SupplierScopeGate';
import { COUNTRY_CURRENCY, money } from './currency';
import type { ReportProduct } from './data';
import { RATE_DEC, RATE_INT, initials, limitNum } from './format';
import { DEFAULT_GST, currencyOptionsOf, defaultGst, gstRatesOf, rateOf, useFormMasters } from './formMasters';
import type { MapRequest, MasterQuote } from './MapSupplierModal';

/** A row of GET /p2p/suppliers. */
export type MasterSupplier = {
  id: string | number; code?: string | null; name?: string; origin?: string; supplierType?: string | null; contact?: string | null;
  country?: string | null; state?: string | null; stateCode?: string | null; city?: string | null; currency?: string | null;
};

/* The app's Add Supplier wizard, opened by "+". Large: loaded on demand. */
const AddVendorModal = lazyPage(() => import('../../p2p-master-management/supplier-management/AddVendorModal'));

const toNum = (v: string) => { const n = parseFloat(v); return Number.isFinite(n) && n > 0 ? n : 0; };
const REQUIRED = 'This field is required';

type Props = {
  scope: SupplierScope;
  product: Pick<ReportProduct, 'name'>;
  /** Reads the product's mapped suppliers, which cannot be picked again. */
  loadMapped: () => Promise<{ supplier_id?: number | null; source?: string }[]>;
  /** What is mapped, for the messages: "product" or "service". */
  noun?: string;
  pool: MasterSupplier[] | null;
  reloadPool: () => Promise<MasterSupplier[]>;
  saving: boolean;
  serverErrors: Record<string, string>;
  onClearServerErrors: () => void;
  onBack: () => void;
  onClose: () => void;
  onSave: (req: MapRequest) => void;
  edit?: MasterQuote;
};

export default function SupplierMasterForm({ scope, product, loadMapped, noun = 'product', pool, reloadPool, saving, serverErrors, onClearServerErrors, onBack, onClose, onSave, edit }: Props) {
  const intl = scope === 'international';
  const toast = useToast();
  const { masters } = useFormMasters();
  const [adding, setAdding] = useState(false);
  const [taken, setTaken] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (edit) return;
    let live = true;
    loadMapped()
      .then(rows => { if (live) setTaken(new Set(rows.filter(s => s.source !== 'New Supplier').map(s => String(s.supplier_id)))); }, () => {});
    return () => { live = false; };
  }, [loadMapped, edit]);

  const [id, setId] = useState(edit?.supplierId ?? '');
  const [price, setPrice] = useState(edit?.price != null ? String(edit.price) : '');
  const [gst, setGst] = useState(String(edit?.price != null ? edit.gst : DEFAULT_GST));
  const [cur, setCur] = useState(edit && edit.currency !== 'INR' ? edit.currency : 'USD');
  const [fx, setFx] = useState(edit?.fx != null ? String(edit.fx) : '');
  const [tried, setTried] = useState(false);
  // The masters arrive after the form opens: the GST rate and the default exchange rate follow them.
  useEffect(() => {
    if (!masters) return;
    setGst(g => defaultGst(masters, g));
    setFx(v => v || rateOf(masters, cur));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [masters]);
  // A server message stays until the form changes.
  useEffect(() => { onClearServerErrors(); }, [id, price, gst, cur, fx, onClearServerErrors]);

  const options = useMemo<MasterPickOption[]>(() => (pool ?? []).filter(s => (s.origin === 'international') === intl).map(s => ({
    value: String(s.id), title: s.name || '—', code: s.code ?? undefined, initials: initials(s.name ?? ''),
    meta: [{ text: s.supplierType }, { text: [s.city, s.state, intl && s.country].filter(Boolean).join(', ') }],
    off: taken.has(String(s.id)) ? `Already mapped to this ${noun}` : undefined,
  })), [pool, intl, taken, noun]);
  const sup = pool?.find(s => String(s.id) === id);

  const pickCurrency = (c: string) => { setCur(c); setFx(rateOf(masters, c)); };
  const pick = (v: string, from = pool) => {
    setId(v);
    const s = from?.find(x => String(x.id) === v);
    if (!intl || !s) return;
    // The supplier's own currency, or its country's usual one.
    const own = (s.currency ?? '').toUpperCase();
    const auto = own && own !== 'INR' ? own : COUNTRY_CURRENCY[s.country ?? ''];
    if (auto) pickCurrency(auto);
  };
  const added = async (name: string, vendorId?: number | null) => {
    setAdding(false);
    const list = await reloadPool();
    const found = list.find(s => vendorId != null && String(s.id) === String(vendorId));
    if (found && (found.origin === 'international') === intl) {
      pick(String(found.id), list);
      toast.success(`${name} added to Supplier Master`, 'It is now selected in this form.');
    } else {
      // The wizard's country made it the other origin.
      toast.info(`${name} saved`, `It is not ${intl ? 'an International' : 'a Domestic'} supplier, so it is not in this list.`);
    }
  };

  const amount = toNum(price);
  const gstAmount = amount * Number(gst) / 100;
  const err = {
    sup: tried && !id ? REQUIRED : serverErrors.supplier_id,
    price: tried && !amount ? REQUIRED : serverErrors.price,
    fx: intl && tried && !toNum(fx) ? REQUIRED : serverErrors.exchange_rate,
  };
  const save = () => {
    setTried(true);
    if (!sup || !amount || (intl && !toNum(fx))) return;
    // Domestic: the server picks CGST + SGST or IGST from the supplier's state and ours.
    const quote = intl ? { origin: scope, price: amount, currency: cur, exchange_rate: toNum(fx) } : { origin: scope, price: amount, gst_percentage: Number(gst) };
    onSave({
      supplierName: sup.name ?? '',
      // Edit sends the saved Price Valid Till too: the API clears it when left out.
      body: edit ? { ...quote, ...(edit.validTill ? { valid_till: edit.validTill } : {}) } : { supplier_id: sup.id, ...quote },
    });
  };

  const auto = (label: string, value?: string | null, placeholder = '—') => <MasterField label={label}><MasterAutoInput value={value ?? ''} label={label} placeholder={placeholder} /></MasterField>;
  const priceField = (label: string, placeholder: string) => (
    <MasterField label={label} required error={err.price}>
      <MasterInput inputMode="decimal" autoComplete="off" placeholder={placeholder} value={price} onChange={e => setPrice(limitNum(e.target.value))} />
    </MasterField>
  );

  return (
    <>
      <MasterPopup formHeader width={1120} className="mk-mt-pop stm" icon={MasterIcon.userPlus(null)} busy={saving} onClose={onClose}
        title={`${edit ? 'Edit Supplier Price' : 'Supplier Master'} · ${intl ? 'International' : 'Domestic'}`}
        sub={`${edit ? 'Update the price of this supplier' : intl ? 'Link an overseas supplier with its price in foreign currency' : 'Link an Indian supplier with price & GST'} for ${product.name}`}
        footerStart={<MasterPopupNote icon={MasterIcon.info()}>Fields marked AUTO are fetched and locked</MasterPopupNote>}
        footer={<>
          {!edit && <MasterPopupButton onClick={onBack}>{MasterIcon.chevronLeft(14, 2.4)}Back</MasterPopupButton>}
          <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
          <MasterPopupButton primary busy={saving} onClick={save}>{!saving && MasterIcon.check(14, 2.6)}{saving ? 'Saving…' : edit ? 'Update Price' : 'Save'}</MasterPopupButton>
        </>}>
        <div className="mk-mt-form">
          <MasterPopupCard icon={intl ? MasterIcon.globe(null) : MasterIcon.flag(null)} title="Supplier Details" sub="Pick a supplier — code, type, location and contact fill in automatically">
            <MasterFormGrid cols={3}>
              {edit ? auto('Supplier Name', sup?.name) : (
                <MasterField label="Supplier Name" required error={err.sup} onAdd={() => setAdding(true)} addTitle="Add a supplier to the Supplier Master">
                  <MasterPicker single keys options={options} selected={id ? [id] : []} onChange={v => pick(v[0] ?? '')} loading={!pool} noun="supplier" pageSize={30} menuMinWidth={420}
                    placeholder="Select Supplier Name" groupTitle={`${intl ? 'International' : 'Domestic'} Suppliers`} searchPlaceholder="Search supplier name or code…" />
                </MasterField>
              )}
              {auto('Supplier Code', sup?.code, 'Auto-fills from supplier')}
              {auto('Supplier Type', sup?.supplierType)}
              {intl ? auto('Country', sup?.country) : auto('State', sup?.state)}
              {intl ? auto('City / Region', sup && [sup.city, sup.state].filter(Boolean).join(', ')) : auto('GST State Code', sup?.stateCode)}
              {auto('Contact Person', sup?.contact)}
            </MasterFormGrid>
          </MasterPopupCard>

          <MasterPopupCard icon={intl ? MasterIcon.globe(null) : MasterIcon.rupee(null)} title={intl ? 'Price & Currency' : 'Price & GST'}
            sub={intl ? 'Enter the price in the supplier currency — INR equivalent is calculated' : 'Enter the unit price — GST amount and total are calculated'}
            actions={intl && <span className="stm-chip">No GST — overseas supplier</span>}>
            <MasterFormGrid cols={4} className={intl ? 'stm-cols5' : undefined}>
              {intl ? <>
                <MasterField label="Currency" required error={serverErrors.currency}>
                  <MasterSelectField value={cur} options={currencyOptionsOf(masters)} searchable loading={!masters} placeholder="Select currency" onChange={pickCurrency} />
                </MasterField>
                {priceField(`Price (${cur})`, 'Price in supplier currency')}
                <MasterField label={`Exchange Rate (₹ per ${cur})`} required error={err.fx}>
                  <MasterInput inputMode="decimal" autoComplete="off" value={fx} onChange={e => setFx(limitNum(e.target.value, RATE_INT, RATE_DEC))} />
                </MasterField>
                {auto('INR Equivalent (₹)', amount && toNum(fx) ? money('INR', amount * toNum(fx)) : '', 'Auto-computed')}
                {auto(`Total Amount (${cur})`, amount ? money(cur, amount) : '', 'Auto-computed')}
              </> : <>
                {priceField('Price (₹)', 'Enter unit price')}
                <MasterField label="GST %" required error={serverErrors.gst_percentage}>
                  <MasterSelectField value={gst} options={gstRatesOf(masters).map(r => ({ value: String(r), label: `${r}%` }))} onChange={setGst} />
                </MasterField>
                {auto('GST Amount (₹)', amount ? money('INR', gstAmount) : '', 'Auto-computed')}
                {auto('Total Amount (₹)', amount ? money('INR', amount + gstAmount) : '', 'Auto-computed')}
              </>}
            </MasterFormGrid>
          </MasterPopupCard>
        </div>
      </MasterPopup>
      {adding && (
        <Suspense fallback={null}>
          <AddVendorModal scope={scope} canMapProducts={false} onClose={() => setAdding(false)} onSubmit={p => { void added(p.companyName, p.vendorId); }} />
        </Suspense>
      )}
    </>
  );
}
