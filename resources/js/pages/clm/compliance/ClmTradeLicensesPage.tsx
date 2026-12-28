import ClmDocMasterPage, { type ClmDocMasterConfig } from '../shared/ClmDocMasterPage';

export type Tl = { id: number; code: string; name: string; authority: string; authority_names?: string; status: 'active'|'inactive'; in_use?: boolean; used_in?: string[] };
export type Authority = { id: number; code: string; name: string };

const ICON = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><circle cx="12" cy="13.5" r="2.5" /><path d="M10.6 15.7 10 19l2-1 2 1-.6-3.3" /></svg>;
const HEAD_ICON = <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><circle cx="12" cy="14" r="2.5" /><path d="M10.5 16.2 10 19l2-1 2 1-.5-2.8" /></svg>;

const CFG: ClmDocMasterConfig = {
  key: 'tl',
  endpoint: '/clm/trade-licenses',
  headerIcon: HEAD_ICON,
  icon: ICON,
  title: 'Trade Licenses',
  subtitle: 'Track statutory trade licenses, validity and renewals for every party.',
  detailsTitle: 'Trade License Details',
  detailsSub: 'Statutory trade licences and the authorities that issue them for every party',
  searchPlaceholder: 'Search by licence ID, licence name, issuing authority or created by...',
  idLabel: 'Licence ID',
  nameLabel: 'Licence Name',
  codeLabel: 'Licence Code',
  statusLabel: 'Licence Status',
  authFieldLabel: 'Issuing Authority',
  namePlaceholder: 'e.g. GST Registration, IEC Certificate',
  noun: 'trade license',
  nounPlural: 'trade licenses',
  Noun: 'Trade License',
  NounPlural: 'Trade Licenses',
  formAddSub: 'Register a trade license and the authorities that issue it',
  module: 'clm.trade_licenses',
  formEditSub: 'Update the licence name or its issuing authorities',
  cardTitle: 'Trade License Details',
  cardSub: 'Code is generated automatically — name the licence and pick one or more issuing authorities',
  exportFile: 'Trade_Licenses',
  sample: { name: 'IEC Certificate', auth: 'DGFT' },
  importNameNote: 'Name of the trade licence, e.g. GST Registration, IEC Certificate — must not already exist in Trade Licenses. Max 255 characters.',
};

export default function ClmTradeLicensesPage() {
  return <ClmDocMasterPage cfg={CFG} />;
}
