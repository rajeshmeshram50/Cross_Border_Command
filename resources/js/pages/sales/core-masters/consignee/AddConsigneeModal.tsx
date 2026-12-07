import AddCustomerModal from '../customer/AddCustomerModal';

/* ══ Add / Edit Consignee (Kryptone_V2 prototype) ══
   The prototype's consignee form is the customer form in consignee mode: same layout and stages, relabelled,
   plus the consignee steps — Domestic / International → Select Customers → form, and the header actions
   "Same as Customer" and "Linked Customers". So this renders the shared form with party="consignee". */

export type ConsigneeRow = {
  id: string;
  db_id?: number;
  customerId: string;
  customer_db_id?: number;
  customers?: {
    id: number; code: string | null; name: string | null;
    segment?: string | null; type?: string | null; risk?: string | null; status?: string | null;
    country?: string | null; city?: string | null; contact?: string | null; email?: string | null; phone?: string | null;
  }[];
  company: string;
  segment: string;
  risk: string;
  contact: string;
  email: string;
  phone: string;
  country: string;
  country_iso?: string | null;
  countryDetail: string;
  whatsapp?: 'Yes' | 'No' | null;
  same_as_customer?: boolean;
};

type Stage = 1 | 2;

interface Props {
  open: boolean;
  consignee: ConsigneeRow | null;
  onClose: () => void;
  onSaved?: () => void;
  /** Opened from a customer's Map Consignee — that customer is the primary and sets the origin. */
  preselectedCustomerId?: string;
  preselectedCustomerDbId?: number;
  existingMirrorCount?: number;
  initialStage?: Stage;
  /** The origin is already known (Map Consignee: the customer's origin) — the form skips its chooser. */
  initialOrigin?: 'domestic' | 'international';
}

export default function AddConsigneeModal({ open, consignee, onClose, onSaved, preselectedCustomerId, preselectedCustomerDbId, existingMirrorCount, initialStage, initialOrigin }: Props) {
  return (
    <AddCustomerModal
      party="consignee"
      open={open}
      onClose={onClose}
      onSaved={() => onSaved?.()}
      consignee={consignee?.db_id ? {
        id: consignee.id, db_id: consignee.db_id, company: consignee.company,
        customerId: consignee.customerId, customer_db_id: consignee.customer_db_id,
        same_as_customer: consignee.same_as_customer, country: consignee.country,
      } : null}
      preselectedCustomerId={preselectedCustomerId}
      preselectedCustomerDbId={preselectedCustomerDbId}
      existingMirrorCount={existingMirrorCount}
      initialStage={initialStage}
      initialOrigin={initialOrigin}
    />
  );
}
