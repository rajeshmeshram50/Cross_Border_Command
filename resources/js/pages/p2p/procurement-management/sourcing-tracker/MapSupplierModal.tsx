/**
 * Map Supplier Directory: Supplier Master or New Supplier → Domestic or International → its form.
 * The forms hand their mapping here to be saved; a New Supplier's business card is uploaded first.
 * Edit opens straight on the form the supplier was mapped with: PUT for a New Supplier (details and price),
 * PATCH …/price for a Supplier Master one.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  MasterChoice, MasterChoices, MasterIcon, MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote,
} from '../../../../components/master-kit';
import { useToast } from '../../../../contexts/ToastContext';
import api from '../../../../api';
import type { SupplierScope } from '../../p2p-master-management/supplier-management/SupplierScopeGate';
import { apiErrorMessage, apiFieldErrors } from './apiError';
import type { ReportProduct } from './data';
import NewSupplierForm, { type NewSupplierValues } from './NewSupplierForm';
import SupplierMasterForm, { type MasterSupplier } from './SupplierMasterForm';
import { uploadP2pFile } from './upload';
import { useAbort } from './useAbort';
import { useSaveGuard } from './useSaveGuard';

/** A Supplier Master mapping's saved quote; its Edit changes only the price. */
export type MasterQuote = {
  supplierId: string; price: number | null; gst: number; currency: string; fx: number | null; validTill: string | null;
  /** The supplier as saved with the mapping, for one the Supplier Master list does not have (deleted, or another branch's). */
  supplier: MasterSupplier;
};
export type MapEdit = {
  mappingId: string; scope: SupplierScope; values: NewSupplierValues;
  /** A New Supplier's stored business card. */
  card: string;
  master?: MasterQuote;
};
/** What a form asks to save: the request body, the supplier's name (toast) and a business card to upload. */
export type MapRequest = { body: Record<string, unknown>; supplierName: string; card?: File | null };

type Source = 'master' | 'new';
type Props = {
  targetCode: string;
  product: ReportProduct;
  edit?: MapEdit;
  onClose: () => void;
  onMapped: (supplier: string) => void;
};

export default function MapSupplierModal({ targetCode, product, edit, onClose, onMapped }: Props) {
  const toast = useToast();
  const url = `/p2p/sourcing-targets/${encodeURIComponent(targetCode)}/products/${product.id}/suppliers`;
  const [source, setSource] = useState<Source | null>(edit ? (edit.master ? 'master' : 'new') : null);
  const [scope, setScope] = useState<SupplierScope>(edit?.scope ?? 'domestic');
  const [step, setStep] = useState<'source' | 'origin' | 'form'>(edit ? 'form' : 'source');

  /* The Supplier Master list, read once: it gives the counts on the cards and the form's dropdown. */
  const [pool, setPool] = useState<MasterSupplier[] | null>(null);
  const needPool = !edit || !!edit.master;
  const next = useAbort();
  const loadPool = useCallback(async () => {
    const signal = next();
    try {
      const list = (await api.get<{ data: MasterSupplier[] }>('/p2p/suppliers', { signal })).data.data ?? [];
      setPool(list);
      return list;
    } catch {
      if (!signal.aborted) {
        setPool(p => p ?? []);
        toast.error('Suppliers not loaded', 'The Supplier Master list could not be loaded.');
      }
      return [];
    }
  }, [toast, next]);
  useEffect(() => { if (needPool) void loadPool(); }, [needPool, loadPool]);

  const loadMapped = useCallback((signal: AbortSignal) => api.get<{ data: { supplier_id?: number | null; source?: string }[] }>(url, { signal }).then(r => r.data.data), [url]);

  const { saving, run } = useSaveGuard();
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const clearServerErrors = useCallback(() => setServerErrors({}), []);
  const save = (req: MapRequest) => void run(async () => {
    try {
      let { body } = req;
      if (req.card) body = { ...body, new_supplier: { ...(body.new_supplier as object), card: await uploadP2pFile(req.card, 'card') } };
      if (edit?.master) await api.patch(`${url}/${edit.mappingId}/price`, body);
      else if (edit) await api.put(`${url}/${edit.mappingId}`, body);
      // keep_status: a product here is marked Completed by hand, not by mapping a supplier.
      else await api.post(url, { ...body, keep_status: true });
      onMapped(req.supplierName);
    } catch (e) {
      setServerErrors(apiFieldErrors(e));
      toast.error(edit ? 'Supplier not updated' : 'Supplier not mapped', apiErrorMessage(e, 'Please try again.'));
    }
  });

  if (step === 'form') {
    const common = { scope, saving, serverErrors, onClearServerErrors: clearServerErrors, onClose, onSave: save, onBack: () => { clearServerErrors(); setStep('origin'); } };
    return source === 'master'
      ? <SupplierMasterForm {...common} loadMapped={loadMapped} product={product} pool={pool} reloadPool={loadPool} edit={edit?.master} />
      : <NewSupplierForm {...common} product={product} initial={edit?.values} initialCard={edit?.card} />;
  }

  const close = <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>;
  const countTag = (n: number) => (pool ? <><b>{n}</b>available</> : 'Loading…');
  if (step === 'source') {
    const choose = (s: Source) => { setSource(s); setStep('origin'); };
    return (
      <MasterPopup formHeader width={940} className="mk-mt-pop mk-stm" icon={MasterIcon.mapPin(null)} onClose={onClose} title="Map Supplier Directory"
        sub={`Choose how to map a supplier for ${product.name}`} footer={close}
        footerStart={<MasterPopupNote icon={MasterIcon.info()}>{product.suppliers} supplier{product.suppliers === 1 ? '' : 's'} already mapped to this product</MasterPopupNote>}>
        <MasterPopupCard icon={MasterIcon.userPlus(null)} title="Choose Supplier Source" sub="Where should the supplier come from? Pick one to continue">
          <MasterChoices>
            <MasterChoice icon={MasterIcon.database(null)} tag={countTag(pool?.length ?? 0)} title="Supplier Master" selected={false} onSelect={() => choose('master')}
              desc="Pick a pre-verified supplier — details fill in from the Supplier Master."
              points={['Verified suppliers with search', 'Contact & GST details pre-filled', 'Set price & GST for this product']} />
            <MasterChoice icon={MasterIcon.userPlus(null)} tag={<><b>New</b>entry</>} title="New Supplier" selected={false} onSelect={() => choose('new')}
              desc="Register a supplier that is not in the Supplier Master yet."
              points={['Company, contact & address', 'Price & GST with target comparison', 'Attach business card or profile']} />
          </MasterChoices>
        </MasterPopupCard>
      </MasterPopup>
    );
  }

  const isNew = source === 'new';
  const originTag = (s: SupplierScope) => (isNew ? 'New' : countTag((pool ?? []).filter(v => (v.origin === 'international') === (s === 'international')).length));
  const toForm = (s: SupplierScope) => { setScope(s); setStep('form'); };
  return (
    <MasterPopup formHeader width={940} className="mk-mt-pop mk-stm" icon={MasterIcon.userPlus(null)} onClose={onClose} title={isNew ? 'New Supplier' : 'Supplier Master'}
      sub={`${isNew ? 'Register a new supplier' : 'Choose the supplier type'} for ${product.name}`}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Pick the supplier type to map{isNew ? '' : ' from the Supplier Master'}</MasterPopupNote>}
      footer={<><MasterPopupButton onClick={() => setStep('source')}>{MasterIcon.chevronLeft(14, 2.4)}Back</MasterPopupButton>{close}</>}>
      <MasterPopupCard icon={MasterIcon.userPlus(null)} title="Choose Supplier Type" sub="Is the supplier based in India or overseas? Pick one to continue">
        <MasterChoices>
          <MasterChoice icon={MasterIcon.flag(null)} tag={originTag('domestic')} title="Domestic Supplier" selected={false} onSelect={() => toForm('domestic')}
            desc="Supplier based in India — price in ₹ with GST applied." points={['Price in INR (₹)', 'GST % with CGST / SGST / IGST', 'State & GST state code']} />
          <MasterChoice icon={MasterIcon.globe(null)} tag={originTag('international')} title="International Supplier" selected={false} onSelect={() => toForm('international')}
            desc="Overseas supplier — price in its own currency, no GST charged." points={['Price in supplier currency', 'Exchange rate to INR', 'No GST — overseas supplier']} />
        </MasterChoices>
      </MasterPopupCard>
    </MasterPopup>
  );
}
