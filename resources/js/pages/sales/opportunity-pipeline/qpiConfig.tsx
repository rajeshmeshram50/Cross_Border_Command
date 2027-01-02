import { type ReactNode } from 'react';
import { type MkTone } from '../../../components/master-kit';
import type { VaultShipmentDoc } from '../../../components/evidence-vault/vaultTypes';
import type { ShipSendDeal, ShipSendOwner } from '../core-masters/customer/CustomerEvidenceVaultModal';
import { CONVERT_ICON } from './ConvertToPiModal';

export type QPITab = 'quotation' | 'pi';
export type QPIScope = 'international' | 'domestic';

export type Quotation = {
  id?: number;
  qtNo: string;
  qtDate: string;
  oppId: string;
  leadId?: number | null;
  oppDate: string;
  customer: string;
  customerCode?: string;
  customerId?: number | null;
  consignee: string;
  consigneeCode?: string;
  consigneeId?: number | null;
  customerLoc?: string;
  consigneeLoc?: string;
  docType: 'International' | 'Domestic';
  currency: string;
  grandTotal?: number | null;
  salesManager: string;
  status?: string;
  emailedAt?: string | null;
  reminderCount?: number;
  canModify?: boolean;
  branchName?: string;
  createdBy?: string;
  createdById?: number | null;
  creatorUserType?: string;
  creatorDesignation?: string;
  zoho_status?: string;
};

export type PI = {
  id?: number;
  piNo: string;
  piDate: string;
  btId: string | null;
  btDate: string | null;
  convertFrom: string | null;
  oppId: string;
  leadId?: number | null;
  oppDate: string;
  customer: string;
  customerCode?: string;
  customerId?: number | null;
  consignee: string;
  consigneeCode?: string;
  consigneeId?: number | null;
  customerLoc?: string;
  consigneeLoc?: string;
  sameParty?: boolean | null;
  docType: 'International' | 'Domestic';
  currency: string;
  salesManager: string;
  emailedAt?: string | null;
  reminderCount?: number;
  canModify?: boolean;
  branchName?: string;
  createdBy?: string;
  createdById?: number | null;
  creatorUserType?: string;
  creatorDesignation?: string;
  victoryReached?: boolean;
  hasShipment?: boolean;
  zoho_status?: string;
};

export const ROWS_PER_PAGE = 10;
export const docCode = (code: string | null | undefined) =>
  (code ?? '').replace(/^(QT|PI)\/(\d{4}-\d{2})\/(\d+)$/, (_, kind: string, fy: string, n: string) => `${kind === 'QT' ? 'QTN' : kind}/${fy}/${n.padStart(3, '0')}`);
export function creatorRole(userType: string | undefined, branchName: string | undefined): string {
  const t = String(userType ?? '').toLowerCase();
  if (t === 'super_admin') return 'Super Admin';
  if (t === 'client_admin') return 'Client Admin';
  if (t === 'client_user') return 'Client user';
  if (t === 'branch_user' || t === 'employee') return branchName || 'Branch';
  return '';
}

export function piPayloadFromQuotation(q: Quotation) {
  return {
    id: q.id,
    piNo: q.qtNo, piDate: q.qtDate,
    oppId: q.oppId, oppDate: q.oppDate,
    customer: q.customer, consignee: q.consignee,
    docType: q.docType, currency: q.currency,
    salesManager: q.salesManager,
  };
}

export function currencyCode(v: string | null | undefined): string {
  if (!v) return '';
  return String(v).split(/\s*[-–—]\s*/)[0].trim();
}

export function displayCurrency(v: string | null | undefined, docType: string | null | undefined): string {
  const code = currencyCode(v);
  if (code) return code;
  return String(docType ?? '').trim() === 'Domestic' ? 'INR' : '';
}

export function piPayloadFromPI(p: PI) {
  return {
    id: p.id,
    piNo: p.piNo, piDate: p.piDate,
    btId: p.btId ?? '0', btDate: p.btDate ?? 'NA',
    oppId: p.oppId, oppDate: p.oppDate,
    customer: p.customer, consignee: p.consignee,
    docType: p.docType, currency: p.currency,
    salesManager: p.salesManager,
  };
}

export type AnchorRect = { top: number; bottom: number; left: number; right: number };

export const QPI_ICO = {
  convert: CONVERT_ICON,
  quotation: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="13" y2="17" /></>,
  pi: <><rect x="4" y="2" width="16" height="20" rx="2" /><line x1="8" y1="7" x2="16" y2="7" /><line x1="8" y1="11" x2="16" y2="11" /><line x1="8" y1="15" x2="12" y2="15" /></>,
  del: <><path d="M3 6h18" /><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><line x1="10" y1="11" x2="10" y2="17" /><line x1="14" y1="11" x2="14" y2="17" /></>,
  more: <><circle cx="12" cy="5" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="12" cy="19" r="1" /></>,
};

export const PI_SIG: Record<string, { tone: MkTone; label: string }> = {
  completed: { tone: 'green', label: 'Signed' },
  inprogress: { tone: 'amber', label: 'Sent' },
  declined: { tone: 'crimson', label: 'Declined' },
};
export const PI_SIG_PENDING = { tone: 'red' as MkTone, label: 'Pending' };
const SIG_DOC_STATUS: Record<string, VaultShipmentDoc['status']> = { completed: 'Signed', inprogress: 'Pending', declined: 'Declined', recalled: 'Recalled', expired: 'Expired' };
export type PiSig = { id: number; status: string; reminders: number };
export const piShipDoc = (r: PI, sig?: PiSig): VaultShipmentDoc => ({
  sig_req_id: sig?.id ?? 0,
  signature_request_id: sig?.id ?? null,
  name: 'Proforma Invoice',
  required: 'M',
  status: (sig && SIG_DOC_STATUS[sig.status]) || 'Draft',
  uploaded_on: r.piDate,
  generated_at: r.piDate || null,
  valid_upto: '',
  pi_id: r.id ?? null,
  pi_code: r.piNo,
  reminder_count: sig?.reminders ?? 0,
});
export type PiSignTarget = { leadId: number | null; doc: VaultShipmentDoc; party: 'buyer'; customer: ShipSendOwner; consignee: ShipSendOwner; deal: ShipSendDeal };

export const READ_ONLY_HINT = 'View-only — you don\'t have permission to modify this record.';

export type MenuExtra = { key: string; label: string; sub: string; icon: ReactNode; title?: string; disabled?: boolean; onClick: () => void };
