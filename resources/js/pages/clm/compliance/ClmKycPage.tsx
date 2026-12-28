import ClmDocMasterPage, { type ClmDocMasterConfig } from '../shared/ClmDocMasterPage';

export type Kyc = { id: number; code: string; name: string; authority: string; authority_names?: string; status: 'active'|'inactive'; in_use?: boolean; used_in?: string[] };
export type Authority = { id: number; code: string; name: string };

const ICON = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="12" cy="11" r="3" /><path d="M7 18a5 5 0 0 1 10 0" /></svg>;
const HEAD_ICON = <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="12" cy="11" r="3" /><path d="M7 18a5 5 0 0 1 10 0" /></svg>;

const CFG: ClmDocMasterConfig = {
  key: 'kyc',
  endpoint: '/clm/kyc-documents',
  headerIcon: HEAD_ICON,
  icon: ICON,
  title: 'KYC Master',
  subtitle: 'Capture and verify customer & vendor KYC records before contracting.',
  detailsTitle: 'KYC Document Details',
  detailsSub: 'KYC documents and the authorities that issue them for customer & vendor verification',
  searchPlaceholder: 'Search by KYC ID, document name, issuing authority or created by...',
  idLabel: 'KYC ID',
  nameLabel: 'KYC Document Name',
  codeLabel: 'KYC Code',
  statusLabel: 'KYC Status',
  authFieldLabel: 'Issuing Authorities',
  namePlaceholder: 'e.g. PAN Card, Aadhaar Card, GST Certificate',
  noun: 'KYC document',
  nounPlural: 'KYC documents',
  Noun: 'KYC Document',
  NounPlural: 'KYC Documents',
  formAddSub: 'Register a KYC document and the authorities that issue it',
  module: 'clm.kyc',
  formEditSub: 'Update the document name or its issuing authorities',
  cardTitle: 'KYC Document Details',
  cardSub: 'Code is generated automatically — name the document and pick one or more issuing authorities',
  exportFile: 'KYC_Documents',
  sample: { name: 'PAN Card', auth: 'Income Tax Department' },
  importNameNote: 'Name of the KYC document, e.g. PAN Card, Aadhaar Card, GST Certificate — must not already exist in KYC Master. Max 255 characters.',
};

export default function ClmKycPage() {
  return <ClmDocMasterPage cfg={CFG} />;
}
