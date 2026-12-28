import ClmDocMasterPage, { type ClmDocMasterConfig } from '../shared/ClmDocMasterPage';

export type Dd = { id: number; code: string; name: string; authority: string; authority_names?: string; status: 'active'|'inactive'; in_use?: boolean; used_in?: string[] };
export type Authority = { id: number; code: string; name: string };

const ICON = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /><polyline points="8 11 10.3 13.3 14.3 9.3" /></svg>;
const HEAD_ICON = <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /><polyline points="8 11 10 13 14 9" /></svg>;

const CFG: ClmDocMasterConfig = {
  key: 'dd',
  endpoint: '/clm/dd-documents',
  headerIcon: HEAD_ICON,
  icon: ICON,
  title: 'Due Diligence (DD)',
  subtitle: 'Run risk verification checks on parties before agreements are executed.',
  detailsTitle: 'DD Document Details',
  detailsSub: 'Due diligence documents and the authorities that issue them for party risk checks',
  searchPlaceholder: 'Search by DD ID, document name, issuing authority or created by...',
  idLabel: 'DD ID',
  nameLabel: 'DD Document Name',
  codeLabel: 'DD Code',
  statusLabel: 'DD Status',
  authFieldLabel: 'Issuing Authorities',
  namePlaceholder: 'e.g. Audited Financials, Board Resolution',
  noun: 'DD document',
  nounPlural: 'DD documents',
  Noun: 'DD Document',
  NounPlural: 'DD Documents',
  formAddSub: 'Register a DD document and the authorities that issue it',
  module: 'clm.due_diligence',
  formEditSub: 'Update the document name or its issuing authorities',
  cardTitle: 'DD Document Details',
  cardSub: 'Code is generated automatically — name the document and pick one or more issuing authorities',
  exportFile: 'DD_Documents',
  sample: { name: 'Audited Financials', auth: 'ICAI' },
  importNameNote: 'Name of the due diligence document, e.g. Audited Financials, Board Resolution — must not already exist in Due Diligence. Max 255 characters.',
};

export default function ClmDdPage() {
  return <ClmDocMasterPage cfg={CFG} />;
}
