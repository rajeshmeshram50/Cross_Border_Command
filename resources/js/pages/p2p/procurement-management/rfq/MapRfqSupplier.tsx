/** Map a Supplier Master supplier to an RFQ item: Domestic or International, then the supplier and its price. */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  MasterChoice, MasterChoices, MasterIcon, MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote,
} from '../../../../components/master-kit';
import { useToast } from '../../../../contexts/ToastContext';
import type { SupplierScope } from '../../p2p-master-management/supplier-management/SupplierScopeGate';
import { loadSupplierPool } from '../../p2p-master-management/service-management/serviceApi';
import { apiErrorMessage, apiFieldErrors } from '../sourcing-tracker/apiError';
import type { MapEdit, MapRequest } from '../sourcing-tracker/MapSupplierModal';
import SupplierMasterForm, { type MasterSupplier } from '../sourcing-tracker/SupplierMasterForm';
import { loadSuppliers } from '../sourcing-tracker/useLookups';
import { useSaveGuard } from '../sourcing-tracker/useSaveGuard';
import { wordsOf, type RfqItem, type RfqType } from './data';
import { rfqApi } from './rfqApi';
import { bucketOf } from './useServiceItems';

/** The Supplier Type of goods suppliers, however it is spaced ("Material/ Goods"). */
const isGoods = (supplierType?: string | null) => supplierType?.replace(/\s/g, '').toLowerCase() === 'material/goods';

/** Material: only the suppliers with Material / Goods among their types. Services: the suppliers of that kind of service. */
const readPool = async (type: RfqType): Promise<MasterSupplier[]> => {
  if (type === 'material') return (await loadSuppliers<MasterSupplier>()).filter(s => [s.supplierType, ...(s.supplierTypes ?? [])].some(isGoods));
  return (await loadSupplierPool(bucketOf(type))).map(v => ({
    id: v.id, code: v.vendor_code, name: v.company_name ?? '', origin: v.origin, supplierType: v.supplier_type, contact: v.contact_person,
    country: v.country, state: v.state, stateCode: v.gst_state_code, city: v.city, currency: v.currency,
  }));
};

type Props = {
  rfqId: number; type: RfqType; item: RfqItem;
  /** Change the price of a mapped supplier. */
  edit?: MapEdit;
  onClose: () => void;
  onMapped: (supplier: string) => void;
};

export default function MapRfqSupplier({ rfqId, type, item, edit, onClose, onMapped }: Props) {
  const toast = useToast();
  const words = wordsOf(type);
  const [scope, setScope] = useState<SupplierScope | null>(edit?.scope ?? null);

  const [pool, setPool] = useState<MasterSupplier[] | null>(null);
  const alive = useRef(true);
  const loadPool = useCallback(async () => {
    try {
      const list = await readPool(type);
      if (alive.current) setPool(list);
      return list;
    } catch {
      if (alive.current) {
        setPool(p => p ?? []);
        toast.error('Suppliers not loaded', 'The Supplier Master list could not be loaded.');
      }
      return [];
    }
  }, [type, toast]);
  useEffect(() => {
    alive.current = true;
    void loadPool();
    return () => { alive.current = false; };
  }, [loadPool]);
  const loadMapped = useCallback(() => rfqApi.suppliers(rfqId, item.id), [rfqId, item.id]);
  /** Suppliers this item already has: the cards don't count them. */
  const [taken, setTaken] = useState<ReadonlySet<string> | null>(null);
  useEffect(() => {
    if (edit) return;
    let on = true;
    loadMapped().then(l => { if (on) setTaken(new Set(l.map(s => String(s.supplier_id)))); }, () => { if (on) setTaken(new Set()); });
    return () => { on = false; };
  }, [loadMapped, edit]);

  const { saving, run } = useSaveGuard();
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const clearServerErrors = useCallback(() => setServerErrors({}), []);
  const save = ({ body, supplierName }: MapRequest) => void run(async () => {
    try {
      if (edit) await rfqApi.reprice(rfqId, item.id, edit.mappingId, body);
      else await rfqApi.mapSupplier(rfqId, item.id, body);
      onMapped(supplierName);
    } catch (e) {
      setServerErrors(apiFieldErrors(e));
      toast.error(edit ? 'Supplier not updated' : 'Supplier not mapped', apiErrorMessage(e, 'Please try again.'));
    }
  });

  if (scope) {
    return (
      <SupplierMasterForm scope={scope} product={item} gst={item.gst} noun={words.one} heading="Map Supplier" tight loadMapped={loadMapped} pool={pool} reloadPool={loadPool} saving={saving} serverErrors={serverErrors}
        onClearServerErrors={clearServerErrors} onBack={() => { clearServerErrors(); setScope(null); }} onClose={onClose} onSave={save} edit={edit?.master} />
    );
  }

  const tag = (s: SupplierScope) => (pool && (edit || taken)
    ? <><b>{pool.filter(v => (v.origin === 'international') === (s === 'international') && !taken?.has(String(v.id))).length}</b>available</> : 'Loading…');
  return (
    <MasterPopup formHeader width={940} className="mk-mt-pop mk-stm mk-tight" icon={MasterIcon.userPlus(null)} onClose={onClose} title="Map Supplier" sub={`Choose the supplier type for ${item.name}`}
      footerStart={<MasterPopupNote icon={MasterIcon.about()}>Pick the supplier type to map from the Supplier Master</MasterPopupNote>}
      footer={<MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>}>
      <MasterPopupCard icon={MasterIcon.userPlus(null)} title="Choose Supplier Type" sub="Is the supplier based in India or overseas? Pick one to continue">
        <MasterChoices>
          <MasterChoice icon={MasterIcon.flag(null)} tag={tag('domestic')} title="Domestic Supplier" selected={false} onSelect={() => setScope('domestic')}
            desc="Supplier based in India — price in ₹ with GST applied." points={['Price in INR (₹)', 'GST % with CGST / SGST / IGST', 'State & GST state code']} />
          <MasterChoice icon={MasterIcon.globe(null)} tag={tag('international')} title="International Supplier" selected={false} onSelect={() => setScope('international')}
            desc="Overseas supplier — price in its own currency, no GST charged." points={['Price in supplier currency', 'Exchange rate to INR', 'No GST — overseas supplier']} />
        </MasterChoices>
      </MasterPopupCard>
    </MasterPopup>
  );
}
