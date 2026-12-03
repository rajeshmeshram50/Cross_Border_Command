import { Fragment, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { SegmentNameList } from '../../../../components/ui/SegmentBadge';
import { createPortal } from 'react-dom';
import AuthorityBadges from '../../../clm/compliance/AuthorityBadges';
import { CLM_CSS } from '../../../clm/shared/clmShared';
import api from '../../../../api';
import { MasterSelect, MasterDatePicker } from '../../../master/masterFormKit';
import Tooltip from '../../../../components/ui/Tooltip';
import '../../../../components/ui/DataTable.css';
import WorklistPager from '../../../../components/ui/WorklistPager';
import DeleteConfirmModal from '../../../../components/ui/DeleteConfirmModal';
import { Shimmer, ShimmerTableRows } from '../../../../components/ui/Shimmer';
import { ACM_SHELL_CSS, StepperShimmer, Stage1FormShimmer, acmShell } from './AddCustomerModalShimmer';
import { downloadFile } from '../../../../utils/downloadFile';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import { useToast } from '../../../../contexts/ToastContext';
/* Side-effect import: the stage-2 upload popup is local now (S2UploadPopup), but this module
   still brings the evidence-vault stylesheet the form loaded with before. */
import './CustomerEvidenceVaultModal';
import { useConfirm } from '../../../../contexts/ConfirmContext';
import { useRuledSegments, type SegDocType } from '../../../../hooks/useRuledSegments';
import { useScrollLock } from '../../../../hooks/useScrollLock';
import SalesCustomerSendForSignatureModal from './SalesCustomerSendForSignatureModal';
import CustomerOriginPicker from './CustomerOriginPicker';
import AttachPicker from '../../../p2p/procurement-management/sourcing-tracker/AttachPicker';
import { FLAG_ICON, flagKind, compliantOf, riskOf, isHighReg, PartyListModal, dmy, parseDate, dummyCreated, contactsOf, type PartyContact } from '../PartyListKit';
import { Shell as CmcShell, ic as cic, I as CI } from './CustomerConsigneesModal';
import SearchClear from '../../../../components/ui/SearchClear';
import { readCustomerMasterBundle,writeCustomerMasterBundle, bustCustomerMasterBundle,} from './customerBundleCache';
import '../../../p2p/p2p-master-management/supplier-management/add-vendor-modal.css';
import '../../../p2p/purchase-management/order/create-po/po-supplier-theme.css';

type Stage = 1 | 2;
type StageTab = 'identification' | 'address-contact';
type KycSubTab = 'company-dd' | 'owner-kyc' | 'trade-licence' | 'bank' | 'gst';
type DocSubTab = 'company-dd' | 'owner-kyc' | 'trade-licence';
type EvTab = 'kyc-documents' | 'trade-documents';
type EvSubTab = 'dd' | 'kyc' | 'tl';
type Origin = 'domestic' | 'international';

interface LocationRow {
  id: string;
  type: string; line: string; country: string; state: string; city: string; pin: string;
  cpName: string; cpDesignation: string; cpContact: string; cpEmail: string; cpWhatsapp: 'yes' | 'no' | '';
  /* Business card — kept in the form only (no API field yet). */
  cardName?: string; cardUrl?: string;
}
const DEFAULT_ADDRESS_TYPE = 'Registered Office';
const PRIMARY_ID = '__primary__';

/* Stage 2 tab order (prototype): DD → Owner KYC → Trade Licence → Bank Details → GST Scrutiny (domestic only). */
const stage2Tabs = (domestic: boolean): KycSubTab[] =>
  ['company-dd', 'owner-kyc', 'trade-licence', 'bank', ...(domestic ? ['gst' as const] : [])];
const STAGE2_TAB_LABEL: Record<KycSubTab, string> = {
  'company-dd': 'Company Due Diligence', 'owner-kyc': 'Owner KYC', 'trade-licence': 'Trade Licence',
  'bank': 'Bank Details', 'gst': 'GST Scrutiny',
};
const STAGE2_TAB_ICON: Record<KycSubTab, string> = {
  'company-dd': 'ri-building-line', 'owner-kyc': 'ri-user-star-line', 'trade-licence': 'ri-file-shield-2-line',
  'bank': 'ri-bank-line', 'gst': 'ri-file-search-line',
};

/* Bank Details — UI only for now (no API yet), held in the form state. */
interface BankRow {
  id: string; bankName: string; branch: string; account: string; code: string; address: string;
  proofName: string; proofUrl: string;
}

const TIN_RE = /^[A-Za-z0-9][A-Za-z0-9 \/-]{2,31}$/;

interface MasterOpt { id: number; name: string; code?: string; regulatory_status?: string | null; }
interface StateOpt extends MasterOpt { country_id: number; }
interface StateCodeOpt { stateName: string; code: string; }
interface MasterLists {
  customerTypes:     MasterOpt[];
  segments:          MasterOpt[];
  classifications:   MasterOpt[];
  riskLevels:        MasterOpt[];
  addressTypes:      MasterOpt[];
  countries:         MasterOpt[];
  states:            StateOpt[];
  stateCodes:        StateCodeOpt[];
  designations:      MasterOpt[];
  documentTypes:     MasterOpt[];
}
const EMPTY_MASTERS: MasterLists = {
  customerTypes: [], segments: [], classifications: [], riskLevels: [],
  addressTypes: [], countries: [], states: [], stateCodes: [], designations: [], documentTypes: [],
};

const toSelectOpts = (rows: MasterOpt[]) => rows.map(o => ({ value: o.name, label: o.name }));

const optsWith = (rows: MasterOpt[], current?: string | null) => {
  const base = toSelectOpts(rows);
  const v = (current ?? '').trim();
  if (v && !base.some(o => o.value === v)) return [{ value: v, label: v }, ...base];
  return base;
};

const ALLOWED_DOC_EXTS = ['pdf', 'jpg', 'jpeg', 'png'];
const ALLOWED_PHOTO_EXTS = ['jpg', 'jpeg', 'png'];
const MAX_UPLOAD_MB = 2;
type FileKind = 'doc' | 'photo';
function validateUpload(file: File, kind: FileKind = 'doc'): string | null {
  const allowed = kind === 'photo' ? ALLOWED_PHOTO_EXTS : ALLOWED_DOC_EXTS;
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (!allowed.includes(ext)) {
    return `Only ${allowed.map(e => e.toUpperCase()).join(', ')} files are allowed (got .${ext}).`;
  }
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
    return `File must not exceed ${MAX_UPLOAD_MB} MB.`;
  }
  return null;
}

const KYC_PER_PAGE = 6;
const KYC_TAB_META: Record<DocSubTab, { title: string; sub: string; nameCol: string; placeholder: string }> = {
  'company-dd':   { title:'COMPANY DUE DILIGENCE', sub:'Licenses, statutory documents, and compliance proofs', nameCol:'DD Document Name',     placeholder:'Search DD document name...' },
  'owner-kyc':    { title:'OWNER KYC DETAILS',     sub:'Owner identity proofs, address proofs, and photographs', nameCol:'KYC Document Name', placeholder:'Search KYC document name...' },
  'trade-licence':{ title:'TRADE LICENCE',         sub:'Trade licence documents and regulatory approvals',     nameCol:'Document Name',         placeholder:'Search trade licence document...' },
};

const newId = (prefix: string) => prefix + '_' + Math.random().toString(36).slice(2, 9);

type StageMemoryEntry = { stage: Stage; maxStage: Stage; tab: StageTab; kycSub: KycSubTab; evTab: EvTab };
const stageMemory = new Map<string, StageMemoryEntry>();

/* One form, two parties (prototype: Add Customer and Add Consignee are the same form, consignee mode
   relabels it and adds the linked-customer steps). Sub-components read the wording from here. */
export type Party = 'customer' | 'consignee';
const PartyCtx = createContext<Party>('customer');
/* The customer / consignee name, for pop-up subtitles ("Certificate of Incorporation — Gulf Star Trading LLC"). */
const PartyNameCtx = createContext<string>('');
const usePartyWords = () => {
  const p = useContext(PartyCtx);
  const c = p === 'consignee';
  return { party: p, isCons: c, noun: c ? 'consignee' : 'customer', Noun: c ? 'Consignee' : 'Customer', NOUN: c ? 'CONSIGNEE' : 'CUSTOMER' };
};

/** The consignee being edited (consignee mode). */
export interface EditConsigneeLite {
  id: string; db_id?: number; company?: string; customerId?: string; customer_db_id?: number; same_as_customer?: boolean; country?: string;
}
/** A customer option for the consignee's linked-customer steps. */
interface LinkCust {
  db_id: number; id: string; name: string; legalName: string; type: string; classification: string; risk: string; website: string;
  country: string; state: string; city: string; pin: string; contact: string; phone: string; email: string;
  segment_ids: number[]; segments: { id?: number; code?: string | null; name: string; regulatory_status?: string | null }[];
  sameAsCount: number; gstNumber: string;
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  raw?: any;
}

export interface EditCustomer {
  id: string; db_id?: number; company: string; type: string; segment: string; segment_ids?: number[];
  country: string; contact: string; phone: string; email: string;
  whatsapp: 'Yes' | 'No';
  gstApplicable?: 'Yes' | 'No';
  gstNumber?: string;
}

type GstRow = {
  id: number | string;
  gst_number: string;
  status: string;
  last_filing_date: string | null;
  prev_non_gst_2a_invoice: string | null;
  red_flags: string | null;
  _local?: boolean;
};
/* Consignee GST scrutiny — the API has no consignee GST scrutiny endpoint yet, so the rows are kept in this
   browser per consignee (saved with the consignee, read back when it is edited). */
const consGstKey = (id: number) => `acm-consignee-gst:${id}`;
const readConsGst = (id: number): GstRow[] => {
  try { const v = JSON.parse(localStorage.getItem(consGstKey(id)) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
};
const writeConsGst = (id: number, rows: GstRow[]) => {
  try {
    if (rows.length) localStorage.setItem(consGstKey(id), JSON.stringify(rows.map(r => ({ ...r, _local: true }))));
    else localStorage.removeItem(consGstKey(id));
  } catch { /* storage full / blocked — rows stay for this session only */ }
};
type GstDraft = {
  gstNumber: string;
  status: 'Active' | 'Inactive';
  lastFilingDate: string;
  prevNonGst2aInvoice: string;
  redFlags: string;
};

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const DOMESTIC_COUNTRY = 'India';
function isDomesticCountry(country?: string): boolean {
  return (country ?? '').trim() === DOMESTIC_COUNTRY;
}

const PIN_DOMESTIC_RE = /^[0-9]{6}$/;
const ZIP_INTL_RE = /^[A-Za-z0-9\s\-]+$/;

const pinLabel = (country?: string) => (isDomesticCountry(country) ? 'PIN Code' : 'Zip Code');
const pinMaxLen = (country?: string) => (isDomesticCountry(country) ? 6 : 12);
const pinPlaceholder = (country?: string) =>
  isDomesticCountry(country) ? 'Enter 6-digit PIN code' : 'Enter zip code';

const pinSanitize = (v: string, country?: string) =>
  isDomesticCountry(country)
    ? v.replace(/\D/g, '').slice(0, 6)
    : v.replace(/[^A-Za-z0-9\s\-]/g, '').slice(0, 12);

function pinError(v: string, country?: string): string | undefined {
  const s = (v ?? '').trim();
  const domestic = isDomesticCountry(country);
  if (!s) return domestic ? 'PIN Code is required' : 'Zip Code is required';
  if (domestic) {
    return PIN_DOMESTIC_RE.test(s) ? undefined : 'PIN Code must be exactly 6 digits';
  }
  if (s.length < 3)  return 'Zip Code must be at least 3 characters';
  if (s.length > 12) return 'Zip Code must be 12 characters or fewer';
  return ZIP_INTL_RE.test(s)
    ? undefined
    : 'Zip Code can contain only letters, digits, spaces and hyphens';
}

const cleanPinFor = (v: any, country?: string): string | null => {
  const s = String(v ?? '').trim();
  return s && !pinError(s, country) ? s : null;
};

function countryHasStates(masters: MasterLists, country?: string): boolean {
  const name = (country ?? '').trim();
  if (!name) return false;
  const c = masters.countries.find(x => x.name === name);
  return !!c && masters.states.some(s => s.country_id === c.id);
}

function gstNumberError(v: string, stateCode?: string): string | undefined {
  if (!v.trim()) return 'GST Number is required';
  if (v.length !== 15) return `GST Number must be 15 characters (you've entered ${v.length}). Format: 2 digits, 5 letters, 4 digits, 1 letter, 1 digit/letter, Z, 1 digit/letter — e.g. 27AADCI6120M1ZH`;
  if (!/^[0-9]{2}/.test(v)) return 'First 2 characters must be digits (state code) — e.g. 27';
  if (!/^[0-9]{2}[A-Z]{5}/.test(v)) return 'Characters 3–7 must be 5 letters (PAN) — e.g. AADCI';
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}/.test(v)) return 'Characters 8–11 must be 4 digits — e.g. 6120';
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]/.test(v)) return 'Character 12 must be a letter — e.g. M';
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]/.test(v)) return 'Character 13 (entity code) must be a digit or letter';
  if (v[13] !== 'Z') return 'Character 14 must be the letter Z';
  if (!GSTIN_RE.test(v)) return 'Character 15 (checksum) must be a digit or letter';
  // The GST state code is no longer matched against the address state (removed on request).
  void stateCode;
  return undefined;
}

interface Props {
  open: boolean;
  onClose: () => void;
  customer?: EditCustomer | null;
  onSaved?: (savedId?: number | null) => void;
  leadCurrency?: string | null;
  initialStage?: Stage;
  /* Origin already chosen on the list page (CustomerOriginPicker) — the form skips its own picker. */
  initialOrigin?: Origin | null;
  /* Consignee mode */
  party?: Party;
  consignee?: EditConsigneeLite | null;
  preselectedCustomerId?: string;
  preselectedCustomerDbId?: number;
  existingMirrorCount?: number;
}

export default function AddCustomerModal(props: Props) {
  return <PartyCtx.Provider value={props.party ?? 'customer'}><PartyForm {...props} /></PartyCtx.Provider>;
}

function PartyForm({ open, onClose, customer, onSaved, initialStage, leadCurrency, initialOrigin, party = 'customer', consignee, preselectedCustomerId, preselectedCustomerDbId }: Props) {
  const C = party === 'consignee';
  const W = usePartyWords();
  /* The record being edited — a customer (customer mode) or a consignee (consignee mode). */
  const rec: { db_id?: number; id?: string; company?: string; country?: string } | null = C ? (consignee ?? null) : (customer ?? null);
  const isEdit = !!rec;
  const BASE = C ? '/consignees' : '/customers';
  const memKeyOf = (id: number | null | undefined) => (id ? `${party}:${id}` : null);
  const toast = useToast();
  const confirm = useConfirm();

  const confirmOrphanDocs = async (err: any): Promise<boolean> => {
    const data = err?.response?.data;
    if (err?.response?.status !== 409 || !data?.requires_doc_confirmation) return false;
    const docs = (data.orphan_documents ?? []) as Array<{ name: string; category?: string }>;
    return confirm({
      title: 'Remove segment & delete its documents?',
      tone: 'danger',
      confirmLabel: 'Delete & Remove',
      cancelLabel: 'Keep Segment',
      message: (
        <div>
          <div>{data.message}</div>
          {docs.length > 0 && (
            <ul style={{ margin: '10px 0 0 18px', padding: 0 }}>
              {docs.map((d, i) => <li key={i}>{d.name}{d.category ? ` (${d.category})` : ''}</li>)}
            </ul>
          )}
        </div>
      ),
    });
  };
  const [stage, setStage] = useState<Stage>(1);
  const [maxStage, setMaxStage] = useState<Stage>(1);
  const [tab, setTab] = useState<StageTab>('identification');
  const [kycSub, setKycSub] = useState<KycSubTab>('company-dd');
  const [kycPage, setKycPage] = useState<Record<KycSubTab, number>>({ 'company-dd':1, 'owner-kyc':1, 'trade-licence':1, 'bank':1, 'gst':1 });
  const [kycSearch, setKycSearch] = useState('');
  const [evTab, setEvTab] = useState<EvTab>('kyc-documents');
  const [, setEvSub] = useState<EvSubTab>('dd');
  const [historyOpen, setHistoryOpen] = useState(false);

  const [masters, setMasters] = useState<MasterLists>(EMPTY_MASTERS);
  const [mastersLoading, setMastersLoading] = useState<boolean>(true);
  const { ruledCodes: ruledSegCodes, typesByCode: segTypesByCode, loaded: segRulesLoaded } = useRuledSegments(open);
  const segTypesById = useMemo(() => {
    const m = new Map<string, Set<SegDocType>>();
    for (const s of masters.segments) {
      const t = segTypesByCode.get(String(s.code ?? ''));
      if (t && t.size) m.set(String(s.id), new Set(t));
    }
    return m;
  }, [masters.segments, segTypesByCode]);
  const segNameOf = (v: string) => masters.segments.find(s => String(s.id) === String(v))?.name ?? String(v);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    type IdNamed = { id: number | string; name?: string | null };
    type Bundle = {
      customer_types: IdNamed[];
      segments: Array<{ id: number | string; name?: string | null; title?: string | null; code?: string | null; regulatory_status?: string | null }>;
      customer_classifications: IdNamed[];
      risk_levels: IdNamed[];
      address_types: IdNamed[];
      countries: IdNamed[];
      states: Array<{ id: number | string; name?: string | null; country_id?: number | string | null }>;
      state_codes?: Array<{ id: number | string; state_id?: number | string | null; state_code?: string | null; state?: { id: number | string; name?: string | null; country_id?: number | string | null } | null }>;
      designations: IdNamed[];
      document_type: Array<{ id: number | string; title?: string | null }>;
    };

    const pickName = (rows: IdNamed[]): MasterOpt[] => (rows || [])
      .map(r => ({ id: Number(r.id), name: String(r.name ?? '') }))
      .filter(r => r.name);
    const pickStates = (rows: Bundle['states']): StateOpt[] => (rows || [])
      .map(r => ({ id: Number(r.id), name: String(r.name ?? ''), country_id: Number(r.country_id) }))
      .filter(r => r.name);

    const hydrate = (b: Bundle) => {
      const segments: MasterOpt[] = (b.segments || [])
        .map(r => ({ id: Number(r.id), name: String(r.title ?? r.name ?? ''), code: String(r.code ?? ''), regulatory_status: r.regulatory_status ?? null }))
        .filter(r => r.name);
      const countries = pickName([...(b.countries ?? [])].sort((a, b) =>
        String(a.name ?? '').localeCompare(String(b.name ?? '')))
      );
      const documentTypes: MasterOpt[] = (b.document_type || [])
        .map(r => ({ id: Number(r.id), name: String(r.title ?? '') }))
        .filter(r => r.name);
      const stateCodes: StateCodeOpt[] = (b.state_codes || [])
        .map(r => ({ stateName: String(r.state?.name ?? ''), code: String(r.state_code ?? '') }))
        .filter(r => r.stateName && r.code);

      setMasters({
        customerTypes:   pickName(b.customer_types),
        segments,
        classifications: pickName(b.customer_classifications),
        riskLevels:      pickName(b.risk_levels),
        addressTypes:    pickName(b.address_types),
        countries,
        states:          pickStates(b.states),
        stateCodes,
        designations:    pickName(b.designations),
        documentTypes,
      });
    };

    const cached = readCustomerMasterBundle<Bundle>();
    if (cached) {
      hydrate(cached);
      setMastersLoading(false);
    }

    (async () => {
      try {
        const res = await api.get<Bundle>('/customers/master-bundle');
        if (cancelled) return;
        hydrate(res.data);
        writeCustomerMasterBundle(res.data);
      } catch {
      } finally {
        if (!cancelled) setMastersLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [open]);

  const [form, setForm] = useState({
    coName:'', coLegal:'', coType:'', coWeb:'', coSeg:[] as string[], coClass:'', coRisk:'',
    coGstApplicable:'Yes' as 'Yes'|'No'|'',
    coGstNumber:'', coTin:'',
    addrType: DEFAULT_ADDRESS_TYPE, addr:'', country:'', state:'', stateCode:'', city:'', pin:'',
    cpName:'', cpDesig:'', cpTel:'', cpEmail:'', cpWa:'yes' as 'yes'|'no'|'',
    cpCardName:'', cpCardUrl:'',
  });
  /* Domestic / International — picked before the form opens (prototype "Choose the customer's origin");
     an existing customer's origin follows its country and cannot change. */
  const [originPick, setOriginPick] = useState<Origin | null>(null);
  const origin: Origin | null = originPick
    ?? (isEdit ? (isDomesticCountry(form.country || rec?.country) ? 'domestic' : 'international') : null);
  const domesticOrigin = origin === 'domestic';
  const hasPrimary = !!(form.addr || '').trim() || !!(form.cpName || '').trim();
  const [banks, setBanks] = useState<BankRow[]>([]);

  /* ── Consignee mode: linked customers (first = primary), Same as Customer ── */
  const [linkCusts, setLinkCusts] = useState<LinkCust[]>([]);
  const [linkCustsLoading, setLinkCustsLoading] = useState(false);
  const [primaryCustId, setPrimaryCustId] = useState<number | null>(null);
  const [extraCustIds, setExtraCustIds] = useState<number[]>([]);
  const [sameAs, setSameAs] = useState(false);
  const [sameAsOwn, setSameAsOwn] = useState<number | null>(null); // the source this consignee already had when opened
  const [consPop, setConsPop] = useState<'linked' | 'same' | null>(null);
  const [sameAsBusy, setSameAsBusy] = useState(false);
  /* Linked Customers › Link Customer › Add New Customer — the nested customer form; its saved id is linked once. */
  const [newCustOpen, setNewCustOpen] = useState(false);
  const [linkReload, setLinkReload] = useState(0);
  const newCustLinkedRef = useRef<Set<number>>(new Set());
  const linkedIds = primaryCustId ? [primaryCustId, ...extraCustIds.filter(x => x !== primaryCustId)] : [];
  const linkedRows = linkedIds.map(id => linkCusts.find(c => c.db_id === id)).filter((x): x is LinkCust => !!x);
  useEffect(() => {
    if (!open || !C) return;
    let cancelled = false;
    setLinkCustsLoading(true);
    api.get('/customers', { params: { tab: 'all' } })
      .then(r => {
        if (cancelled) return;
        const rows: any[] = Array.isArray(r.data?.data) ? r.data.data : [];
        setLinkCusts(rows.filter(c => typeof c.db_id === 'number').map(c => ({
          db_id: c.db_id, id: String(c.id ?? ''), name: c.company ?? '', legalName: c.legalName ?? c.company ?? '',
          type: c.type ?? '', classification: c.classification ?? '', risk: c.riskLevel ?? '', website: c.website ?? '',
          country: c.country ?? '', state: c.state ?? '', city: c.city ?? '', pin: c.pin ?? '',
          contact: c.contact ?? '', phone: c.phone ?? '', email: c.email ?? '',
          segment_ids: Array.isArray(c.segment_ids) ? c.segment_ids.map(Number) : [],
          segments: Array.isArray(c.segments) ? c.segments : [],
          sameAsCount: typeof c.sameAsCustomerConsigneeCount === 'number' ? c.sameAsCustomerConsigneeCount : 0,
          gstNumber: c.gstNumber ?? '',
          raw: c,
        })));
      })
      .catch(() => { if (!cancelled) setLinkCusts([]); })
      .finally(() => { if (!cancelled) setLinkCustsLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, C, linkReload]);
  /* Opened from a customer's Map Consignee: that customer is the primary and sets the origin. */
  useEffect(() => {
    if (!open || !C || isEdit || primaryCustId) return;
    if (!preselectedCustomerId && !preselectedCustomerDbId) return;
    const c = linkCusts.find(x => (preselectedCustomerDbId && x.db_id === preselectedCustomerDbId) || (preselectedCustomerId && x.id === preselectedCustomerId));
    if (!c) return;
    setPrimaryCustId(c.db_id);
    const o: Origin = isDomesticCountry(c.country) ? 'domestic' : 'international';
    setOriginPick(o);
    setForm(prev => ({ ...prev, country: o === 'domestic' ? DOMESTIC_COUNTRY : (isDomesticCountry(prev.country) ? '' : prev.country) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, C, isEdit, linkCusts, preselectedCustomerId, preselectedCustomerDbId]);
  const setF = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm(prev => ({ ...prev, [k]: v }));

  const [locations, setLocations] = useState<LocationRow[]>([]);

  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    const phone = (form.cpTel   || '').trim();
    const email = (form.cpEmail || '').trim().toLowerCase();
    const dupPhoneMsg = 'This phone number is already used by another address on this customer';
    const dupEmailMsg = 'This email is already used by another address on this customer';
    setErrors(prev => {
      const next = { ...prev };
      const phoneDup = phone && locations.some(l => (l.cpContact || '').trim() === phone);
      const emailDup = email && locations.some(l => (l.cpEmail   || '').trim().toLowerCase() === email);
      if (phoneDup) next.cpTel = dupPhoneMsg;
      else if (next.cpTel === dupPhoneMsg) delete next.cpTel;
      if (emailDup) next.cpEmail = dupEmailMsg;
      else if (next.cpEmail === dupEmailMsg) delete next.cpEmail;
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.cpTel, form.cpEmail, locations]);

  useEffect(() => {
    if (!isDomesticCountry(form.country)) return;
    setForm(prev => (/\D/.test(prev.cpTel) || prev.cpTel.length > 10)
      ? { ...prev, cpTel: prev.cpTel.replace(/\D/g, '').slice(0, 10) } : prev);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.country]);

  const [savedDbId, setSavedDbId] = useState<number | null>(rec?.db_id ?? null);

  const [gstRows, setGstRows] = useState<GstRow[]>([]);
  const [, setGstPopupOpen] = useState(false);
  const [mapLeadLocked, setMapLeadLocked] = useState(false);
  const [lockedSegments, setLockedSegments] = useState<string[]>([]);
  const [lockedSegmentReasons, setLockedSegmentReasons] = useState<Record<string, string>>({});
  const [segReqKeys, setSegReqKeys] = useState<Record<string, string[]>>({});
  const [uploadedKeys, setUploadedKeys] = useState<string[]>([]);
  const gstRowsRef = useRef<GstRow[]>([]);
  useEffect(() => { gstRowsRef.current = gstRows; }, [gstRows]);

  useEffect(() => {
    const gst = (form.coGstNumber ?? '').trim().toUpperCase();
    if (gst.length !== 15) return;
    setGstRows(prev => prev.some(r => r.gst_number !== gst)
      ? prev.map(r => ({ ...r, gst_number: gst }))
      : prev);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.coGstNumber]);

  const gstBody = (r: { gst_number: string; status: string; last_filing_date: string | null; prev_non_gst_2a_invoice: string | null; red_flags: string | null }) => ({
    gst_number:              r.gst_number,
    status:                  r.status,
    last_filing_date:        r.last_filing_date || null,
    prev_non_gst_2a_invoice: r.prev_non_gst_2a_invoice || null,
    red_flags:               r.red_flags || null,
  });

  const addGstRow = async (draft: GstDraft): Promise<boolean> => {
    const id = C ? null : (rec?.db_id ?? savedDbId);
    const row = {
      gst_number: draft.gstNumber,
      status: draft.status,
      last_filing_date: draft.lastFilingDate || null,
      prev_non_gst_2a_invoice: draft.prevNonGst2aInvoice || null,
      red_flags: draft.redFlags || null,
    };
    if (id) {
      try {
        const { data } = await api.post(`/customers/${id}/gst-scrutiny`, gstBody(row));
        setGstRows(prev => [data.data, ...prev]);
        toast.success('GST scrutiny saved', row.gst_number);
      } catch (err: any) {
        toast.error('Could not save GST scrutiny', err?.response?.data?.message ?? 'Please try again.');
        return false;
      }
    } else {
      setGstRows(prev => [{ id: `local-${prev.length}-${draft.gstNumber}`, _local: true, ...row } as GstRow, ...prev]);
    }
    return true;
  };

  const deleteGstRow = async (row: GstRow): Promise<boolean> => {
    const id = C ? null : (rec?.db_id ?? savedDbId);
    if (row._local || !id) { setGstRows(prev => prev.filter(r => r.id !== row.id)); return true; }
    try {
      await api.delete(`/customers/${id}/gst-scrutiny/${row.id}`);
      setGstRows(prev => prev.filter(r => r.id !== row.id));
      return true;
    } catch (err: any) {
      toast.error('Could not delete GST scrutiny', err?.response?.data?.message ?? 'Please try again.');
      return false;
    }
  };

  const flushLocalGst = async (newId: number) => {
    if (C) { writeConsGst(newId, gstRowsRef.current); return; }
    const locals = gstRowsRef.current.filter(r => r._local);
    if (!locals.length) return;
    for (const r of locals) {
      try { await api.post(`/customers/${newId}/gst-scrutiny`, gstBody(r)); } catch {  }
    }
    try {
      const { data } = await api.get(`/customers/${newId}/gst-scrutiny`);
      setGstRows(data.data ?? []);
    } catch {  }
  };

  const inFlightRef = useRef(false);

  const dirtySavedRef = useRef(false);

  const gstGateRef = useRef<{ status: string; takenBy: string | null }>({ status: 'idle', takenBy: null });
  const reportGstGate = useCallback((g: { status: string; takenBy: string | null }) => {
    gstGateRef.current = g;
  }, []);

  const [, setTdDocs] = useState<TdDocRow[]>([]);

  const [sendForSignature, setSendForSignature] = useState<number[] | null>(null);

  const [recentReminds, setRecentReminds] = useState<Record<number, number>>({});
  useEffect(() => {
    const expiries = Object.values(recentReminds);
    if (expiries.length === 0) return;
    const earliest = Math.min(...expiries);
    const wait = Math.max(50, earliest - Date.now() + 50);
    const id = window.setTimeout(() => {
      setRecentReminds(prev => {
        const now = Date.now();
        const fresh: Record<number, number> = {};
        for (const k in prev) if (prev[k] > now) fresh[+k] = prev[k];
        return fresh;
      });
    }, wait);
    return () => window.clearTimeout(id);
  }, [recentReminds]);

  type SigInfo = { status: TdSigStatus; signatureRequestId: number; signedUrl?: string; certificateUrl?: string; reminderCount?: number; lastReminderAt?: string | null };
  const [sigStatusByDoc, setSigStatusByDoc] = useState<Record<number, SigInfo>>({});

  useEffect(() => {
    const partyId = rec?.db_id ?? savedDbId;
    if (!open || evTab !== 'trade-documents' || !partyId) return;

    let cancelled = false;

    const fetchAndUpdate = async (withSync: boolean) => {
      try {
        const r = await api.get('/clm/signature-requests', {
          params: { party_id: partyId, model_name: C ? 'Consignee' : 'Customer', sync: withSync ? 1 : 0 },
        });
        if (cancelled) return;
        const rows: Array<{
          id: number;
          status: TdSigStatus;
          trade_doc_ids: number[];
          signed_document_paths?: Array<{ url?: string; path?: string; file_url?: string }> | string[] | null;
          signed_document_path?: string | null;
          signed_document_url?: string | null;
          certificate_path?: string | null;
          certificate_url?: string | null;
          file_url?: string | null;
          reminder_count?: number;
          last_reminder_sent_at?: string | null;
        }> = Array.isArray(r.data?.data) ? r.data.data : [];

        const map: Record<number, SigInfo> = {};
        for (const row of rows) {
          const ids = Array.isArray(row.trade_doc_ids) ? row.trade_doc_ids : [];
          for (let i = 0; i < ids.length; i++) {
            const docId = Number(ids[i]);
            if (!docId || map[docId]) continue;
            const signedArr = row.signed_document_paths;
            let rawSignedUrl: string | null = null;
            if (Array.isArray(signedArr)) {
              const entry = signedArr[i] as { url?: string; path?: string; file_url?: string } | string | undefined;
              if (typeof entry === 'string') rawSignedUrl = entry;
              else if (entry && typeof entry === 'object') rawSignedUrl = entry.url || entry.file_url || entry.path || null;
            }
            if (!rawSignedUrl) rawSignedUrl = row.signed_document_url || null;
            if (!rawSignedUrl) rawSignedUrl = row.signed_document_path || null;
            const rawCertUrl = row.certificate_url || row.certificate_path || null;
            map[docId] = {
              status: row.status,
              signatureRequestId: row.id,
              signedUrl:      rawSignedUrl ? resolveFileUrl(rawSignedUrl) : undefined,
              certificateUrl: rawCertUrl   ? resolveFileUrl(rawCertUrl)   : undefined,
              reminderCount:  typeof row.reminder_count === 'number' ? row.reminder_count : undefined,
              lastReminderAt: row.last_reminder_sent_at ?? null,
            };
          }
        }
        setSigStatusByDoc(map);
      } catch {
      }
    };

    fetchAndUpdate(false);
    const iv = window.setInterval(() => fetchAndUpdate(true), 15000);
    return () => { cancelled = true; window.clearInterval(iv); };
  }, [open, stage, evTab, rec?.db_id, savedDbId]);

  useEffect(() => {
    setTdDocs(prev => prev.map(d => {
      if (!d.db_id) return d;
      const info = sigStatusByDoc[d.db_id];
      if (!info) return d;
      return {
        ...d,
        sent: d.sent || info.status !== 'idle',
        status: info.status,
        signature_request_id: info.signatureRequestId,
        signed_url:      info.signedUrl      ?? d.signed_url,
        certificate_url: info.certificateUrl ?? d.certificate_url,
        reminder_count:        info.reminderCount  ?? d.reminder_count        ?? 0,
        last_reminder_sent_at: info.lastReminderAt ?? d.last_reminder_sent_at ?? null,
      };
    }));
  }, [sigStatusByDoc]);

  type SegDocRow = { id:number; code:string; name:string; authority?:string|null; expiry?:string|null; status?:string; requirement:'M'|'O' };
  type SegmentDocs = { kyc: SegDocRow[]; dd: SegDocRow[]; tl: SegDocRow[]; td: SegDocRow[]; qc: SegDocRow[] };
  const EMPTY_SEG_DOCS: SegmentDocs = { kyc:[], dd:[], tl:[], td:[], qc:[] };
  const [segmentDocs, setSegmentDocs] = useState<SegmentDocs>(EMPTY_SEG_DOCS);
  const [, setSegCodeMap] = useState<Record<string, string[]>>({});
  const [segmentDocsLoading, setSegmentDocsLoading] = useState(false);


  type SegRefUpload = SegRefUploadEntry;
  const [segmentRefUploads, setSegmentRefUploads] = useState<Record<string, SegRefUpload>>({});

  const SUB_TO_CAT_C: Record<string, 'kyc' | 'dd' | 'tl'> = {
    'company-dd':    'dd',
    'owner-kyc':     'kyc',
    'trade-licence': 'tl',
  };
  const persistSegmentRefUpload = async (refKey: string, file: File, docName: string, opts?: { issueDate?: string; expiryDate?: string }) => {
    const fileErr = validateUpload(file, 'doc');
    if (fileErr) {
      toast.error('Unsupported file', fileErr);
      return;
    }
    const ownerId = savedDbId || rec?.db_id || null;
    if (!ownerId) {
      toast.error('Save first', `Save the ${W.noun} before attaching reference documents.`);
      return;
    }
    const [sub, doc_code] = refKey.split('::');
    const category = SUB_TO_CAT_C[sub];
    if (!category || !doc_code) return;
    const fd = new FormData();
    fd.append('category', category);
    fd.append('doc_code', doc_code);
    fd.append('doc_name', docName || doc_code);
    if (opts?.issueDate)  fd.append('issue_date', opts.issueDate);
    if (opts?.expiryDate) fd.append('expiry_date', opts.expiryDate);
    fd.append('attachment', file);
    try {
      const { data } = await api.post(`/segment-uploads/${party}/${ownerId}`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const row = data?.data;
      if (row?.attachment_url) {
        setSegmentRefUploads(prev => {
          const existing = prev[refKey];
          if (existing?.url && existing.url.startsWith('blob:')) {
            try { URL.revokeObjectURL(existing.url); } catch {}
          }
          return {
            ...prev,
            [refKey]: {
              file: null, url: row.attachment_url, name: row.attachment_name || file.name,
              issueDate: row.issue_date ?? null, expiryDate: row.expiry_date ?? null,
            },
          };
        });
      }
    } catch (err: any) {
      toast.error('Upload failed', err?.response?.data?.message ?? 'Could not save the attachment.');
    }
  };

  const [locModal, setLocModal] = useState<{ open:boolean; editing:string|null }>({ open:false, editing:null });

  const [delModal, setDelModal] = useState<{ open:boolean; id:string|null }>({ open:false, id:null });
  const [delLocBusy, setDelLocBusy] = useState(false);

  const [docModal, setDocModal] = useState<{ open:boolean; sub:KycSubTab }>({ open:false, sub:'company-dd' });

  type KycDocRowApi = {
    id: number; kind: 'dd' | 'tl'; name: string; license_number?: string | null;
    issuing_authority?: string | null; issue_date?: string | null; expiry_date?: string | null;
    attachment_path?: string | null; attachment_url?: string | null; attachment_name?: string | null;
    description?: string | null; status?: string;
  };
  type KycOwnerRowApi = {
    id: number; owner_name: string; designation?: string | null; official_email?: string | null;
    phone_number?: string | null;
    id_proof_path?: string | null;       id_proof_url?: string | null;
    address_proof_path?: string | null;  address_proof_url?: string | null;
    photograph_path?: string | null;     photograph_url?: string | null;
    status?: string;
  };
  const [kycDocs,   setKycDocs]   = useState<KycDocRowApi[]>([]);
  const [kycOwners, setKycOwners] = useState<KycOwnerRowApi[]>([]);

  const [kycDelModal, setKycDelModal] = useState<{ open: boolean; kind: 'doc' | 'owner'; id: number | null; label?: string }>({ open: false, kind: 'doc', id: null });
  const [kycDeleting, setKycDeleting] = useState(false);

  const [editDocId,   setEditDocId]   = useState<number | null>(null);
  const [editOwnerId, setEditOwnerId] = useState<number | null>(null);

  const [saving, setSaving] = useState(false);

  const [hydrating, setHydrating] = useState(false);
  const showShimmer = hydrating || mastersLoading;

  // The card fits the (shorter) international Customer Identification form; remember that height so the
  // Address & Contact Details tab keeps it instead of jumping to the full fixed height.
  const cardRef = useRef<HTMLDivElement>(null);
  const [stage1CardH, setStage1CardH] = useState<number | null>(null);
  useLayoutEffect(() => {
    // Forget it on close: SalesMatrixDetail keeps this modal mounted between opens.
    if (!open) { setStage1CardH(null); return; }
    if (stage === 1 && tab === 'identification' && !showShimmer && cardRef.current) setStage1CardH(cardRef.current.offsetHeight);
  }, [open, stage, tab, showShimmer, form.country]);

  useEffect(() => {
    if (!open) return;
    const memKey = memKeyOf(rec?.db_id);
    const remembered = memKey ? stageMemory.get(memKey) : null;
    const landing = Math.min(2, (isEdit && initialStage) ? initialStage : 1) as Stage;
    setStage   (landing);
    setMaxStage(Math.min(2, Math.max(remembered?.maxStage ?? 1, landing)) as Stage);
    setTab     ('identification');
    setKycSub  (remembered?.kycSub   ?? 'company-dd');
    setEvTab   (remembered?.evTab    ?? 'kyc-documents');
    setKycPage({ 'company-dd':1, 'owner-kyc':1, 'trade-licence':1, 'bank':1, 'gst':1 });
    setKycSearch('');
    setEvSub('dd');
    setHistoryOpen(false);
    setForm({
      coName:   customer?.company ?? '',
      coLegal:  customer?.company ?? '',
      coType:   customer?.type ?? '',
      coWeb:    '',
      coSeg:    (customer?.segment_ids ?? []).map(String),
      coClass:  '',
      coRisk:   '',
      coGstApplicable: (customer?.gstApplicable as 'Yes'|'No'|undefined) ?? 'No',
      coGstNumber: (customer?.gstNumber as string|undefined) ?? '', coTin: '',
      addrType: DEFAULT_ADDRESS_TYPE,
      addr:     '',
      country:  customer?.country ?? (initialOrigin === 'domestic' ? DOMESTIC_COUNTRY : ''),
      state:    '',
      stateCode: '',
      city:     '',
      pin:      '',
      cpName:   customer?.contact ?? '',
      cpDesig:  '',
      cpTel:    customer?.phone ?? '',
      cpEmail:  customer?.email ?? '',
      cpWa:     customer?.whatsapp === 'No' ? 'no' : 'yes', cpCardName: '', cpCardUrl: '',
    });
    setLocations([]); setBanks([]); setOriginPick(rec ? null : (initialOrigin ?? null));
    setPrimaryCustId(null); setExtraCustIds([]); setSameAs(false); setSameAsOwn(null); setConsPop(null);
    setKycDocs([]);
    setKycOwners([]);
    setGstRows([]);
    setGstPopupOpen(false);
    setMapLeadLocked(false);
    setLockedSegments([]);
    setSegReqKeys({});
    setUploadedKeys([]);
    setErrors({});
    setSavedDbId(rec?.db_id ?? null);
    setTdDocs([]);
    setSegmentDocs(EMPTY_SEG_DOCS);
    Object.values(segmentRefUploads).forEach(u => { try { URL.revokeObjectURL(u.url); } catch {} });
    setSegmentRefUploads({});
    setLocModal({ open:false, editing:null });
    setHydrating(!!rec?.db_id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, rec?.db_id ?? null, rec?.id ?? null]);

  useEffect(() => {
    if (!open) return;
    const memKey = memKeyOf(rec?.db_id);
    if (memKey == null) return;
    stageMemory.set(memKey, { stage, maxStage, tab, kycSub, evTab });
  }, [open, rec?.db_id, stage, maxStage, tab, kycSub, evTab]);

  useEffect(() => {
    if (!open || !rec?.db_id) return;
    let cancelled = false;
    setHydrating(true);

    api.get(`${BASE}/${rec!.db_id}`)
      .then(r => {
        if (cancelled) return;
        const d = r.data?.data ?? r.data ?? {};
        const pa = d.primary_address ?? {};
        setMapLeadLocked(d.isMapLead === 'Yes');
        setLockedSegments(Array.isArray(d.locked_segments) ? d.locked_segments : []);
        setLockedSegmentReasons(d.locked_segment_reasons && typeof d.locked_segment_reasons === 'object' ? d.locked_segment_reasons : {});
        setSegReqKeys(d.segment_required_doc_keys && typeof d.segment_required_doc_keys === 'object' ? d.segment_required_doc_keys : {});
        setUploadedKeys(Array.isArray(d.uploaded_doc_keys) ? d.uploaded_doc_keys : []);
        if (C) {
          const pid = typeof d.customer_id === 'number' ? d.customer_id : null;
          const ids: number[] = Array.isArray(d.customer_ids) ? d.customer_ids.map(Number).filter(Boolean) : [];
          setPrimaryCustId(pid ?? ids[0] ?? null);
          setExtraCustIds(ids.filter(x => x !== pid));
          setSameAs(!!d.same_as_customer);
          setSameAsOwn(d.same_as_customer ? (pid ?? null) : null);
        }
        setForm({
          coName:   d.company       ?? '',
          coLegal:  d.legalName     ?? d.company ?? '',
          coType:   d.type          ?? '',
          coWeb:    d.website       ?? '',
          coSeg:    Array.isArray(d.segment_ids) ? d.segment_ids.map(String) : [],
          coClass:  d.classification ?? '',
          coRisk:   d.riskLevel     ?? '',
          coGstApplicable: (d.gstApplicable as 'Yes'|'No'|undefined) ?? 'No',
          coGstNumber: (d.gstNumber as string|undefined) ?? '', coTin: '',
          addrType: pa.type || DEFAULT_ADDRESS_TYPE,
          addr:     pa.address_line ?? d.addr    ?? '',
          country:  pa.country      ?? d.country ?? '',
          state:    pa.state        ?? d.state   ?? '',
          stateCode: pa.state_code  ?? d.stateCode ?? '',
          city:     pa.city         ?? d.city    ?? '',
          pin:      pa.pin          ?? d.pin     ?? '',
          cpName:   pa.cp_name        ?? d.contact ?? '',
          cpDesig:  pa.cp_designation ?? d.cpDesig ?? '',
          cpTel:    pa.cp_contact     ?? d.phone   ?? '',
          cpEmail:  pa.cp_email       ?? d.email   ?? '',
          cpWa:     (pa.cp_whatsapp === 'no' || d.whatsapp === 'No') ? 'no' : 'yes', cpCardName: '', cpCardUrl: '',
        });
        const extra = Array.isArray(d.locations) ? d.locations : [];
        setLocations(extra.map((a: any) => ({
          id:             'loc_' + String(a.id),
          type:           a.type           ?? '',
          line:           a.address_line   ?? '',
          country:        a.country        ?? '',
          state:          a.state          ?? '',
          city:           a.city           ?? '',
          pin:            a.pin            ?? '',
          cpName:         a.cp_name        ?? '',
          cpDesignation:  a.cp_designation ?? '',
          cpContact:      a.cp_contact     ?? '',
          cpEmail:        a.cp_email       ?? '',
          cpWhatsapp:     a.cp_whatsapp === 'no' ? 'no' : 'yes',
        })));

        const root = r.data ?? {};
        setKycDocs(Array.isArray(root.documents) ? root.documents : []);
        setKycOwners(Array.isArray(root.owners) ? root.owners : []);
        setGstRows(Array.isArray(root.gst_scrutiny) ? root.gst_scrutiny : (C && rec?.db_id ? readConsGst(rec.db_id) : []));

        const refs = Array.isArray(root.segment_uploads?.data) ? root.segment_uploads.data : [];
        const CAT_TO_SUB: Record<string, string> = { dd: 'company-dd', kyc: 'owner-kyc', tl: 'trade-licence' };
        const hydrated: Record<string, SegRefUpload> = {};
        for (const ref of refs) {
          const sub = CAT_TO_SUB[ref.category];
          if (!sub || !ref.doc_code) continue;
          hydrated[`${sub}::${ref.doc_code}`] = {
            file: null as unknown as File,
            url:  ref.attachment_url || '',
            name: ref.attachment_name || '',
            issueDate:  ref.issue_date ?? null,
            expiryDate: ref.expiry_date ?? null,
          };
        }
        if (Object.keys(hydrated).length > 0) setSegmentRefUploads(hydrated);
      })
      .catch(() => {  })
      .finally(() => { if (!cancelled) setHydrating(false); });

    return () => { cancelled = true; };
  }, [open, rec?.db_id]);

  useEffect(() => {
    if (!open) return;
    if (stage < 2 && maxStage < 2 && !isEdit) return;

    const picked = (form.coSeg ?? []).filter(Boolean);
    if (picked.length === 0) { setSegmentDocs(EMPTY_SEG_DOCS); setTdDocs([]); setSegmentDocsLoading(false); return; }
    const segRows = picked
      .map(v => masters.segments.find(s => String(s.id) === v))
      .filter((r): r is { id:number; name:string } => !!r);
    if (segRows.length === 0) { setSegmentDocs(EMPTY_SEG_DOCS); setTdDocs([]); setSegmentDocsLoading(false); return; }

    let cancelled = false;
    setSegmentDocsLoading(true);
    const custDocType: SegDocType = isDomesticCountry(form.country) ? 'domestic' : 'international';
    Promise.all([
      Promise.all(
        segRows.map(s =>
          api.get(`/clm/segment-rules/for-segment/${s.id}`, { params: { document_type: custDocType } })
            .then(r => r.data?.data ?? {})
            .catch(() => ({}))
        )
      ),
      // view=list: only `code` is read from these rows, and the full version
      // carries every trade document's drafted body — over a megabyte for this
      // party (113 kB even after gzip).
      api.get(`/clm/trade-doc-library/for-party/${C ? 'consignee' : 'buyer'}`, { params: { view: 'list' } })
        .then(r => Array.isArray(r.data?.data) ? r.data.data : [])
        .catch(() => [] as Array<{ code: string }>),
    ]).then(([results, partyDocs]) => {
      if (cancelled) return;
      const mergeCat = (cat: 'kyc'|'dd'|'tl'|'td'|'qc') => {
        const map = new Map<string, SegDocRow>();
        for (const r of results) {
          const rows: SegDocRow[] = Array.isArray(r?.[cat]) ? r[cat] : [];
          for (const d of rows) {
            const existing = map.get(d.code);
            if (!existing) { map.set(d.code, d); continue; }
            if (existing.requirement !== 'M' && d.requirement === 'M') {
              map.set(d.code, { ...existing, requirement: 'M' });
            }
          }
        }
        return Array.from(map.values());
      };
      const merged: SegmentDocs = {
        kyc: mergeCat('kyc'),
        dd:  mergeCat('dd'),
        tl:  mergeCat('tl'),
        td:  mergeCat('td'),
        qc:  mergeCat('qc'),
      };
      setSegmentDocs(merged);
      const codeMap: Record<string, string[]> = {};
      results.forEach((r: any, i: number) => {
        const seg = segRows[i];
        if (!seg) return;
        const codes = new Set<string>();
        (['kyc', 'dd', 'tl'] as const).forEach(cat => {
          const rows: SegDocRow[] = Array.isArray(r?.[cat]) ? r[cat] : [];
          rows.forEach(d => { if (d?.code) codes.add(d.code); });
        });
        codeMap[String(seg.id)] = Array.from(codes);
      });
      setSegCodeMap(codeMap);
      const partyById = new Map<string, number>(
        (partyDocs as Array<{ code: string; id: number }>).map(p => [p.code, p.id]),
      );
      const buyerTd = merged.td.filter(d => partyById.has(d.code));
      setTdDocs(buyerTd.map(d => ({
        id: `td_${d.code}`,
        db_id: partyById.get(d.code) ?? null,
        name: d.name,
        selected: d.requirement === 'M',
        sent: false,
        status: 'idle' as TdSigStatus,
      })));
    }).finally(() => { if (!cancelled) setSegmentDocsLoading(false); });

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, stage, maxStage, form.coSeg, form.country, masters.segments]);

  useEffect(() => {
    const id = 'acm-fonts';
    if (document.getElementById(id)) return;
    const link = document.createElement('link');
    link.id = id;
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=DM+Sans:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;700&display=swap';
    document.head.appendChild(link);
  }, []);

  useScrollLock(open, '.acm-root');

  /* Customer form theme = prototype teal. The shared vendor-form inputs (avm-*) read --sv-* variables;
     po-supplier-theme.css maps them to teal on <body>, which also reaches the menus that portal there. */
  useEffect(() => {
    if (!open) return;
    const b = document.body;
    if (b.classList.contains('po-supplier-teal')) return;
    b.classList.add('po-supplier-teal');
    return () => b.classList.remove('po-supplier-teal');
  }, [open]);

  // Replacing the loading shell: it already played the open animation.
  const [settled] = useState(() => acmShell.shown);
  useEffect(() => { acmShell.shown = false; }, []);

  const handleClose = () => {
    if (inFlightRef.current || saving) return;
    if (dirtySavedRef.current) {
      dirtySavedRef.current = false;
      onSaved?.(savedDbId ?? rec?.db_id ?? null);
    }
    onClose();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (locModal.open) { setLocModal({ open:false, editing:null }); return; }
      handleClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, locModal.open, onClose, onSaved]);

  if (!open) return null;

  const gotoStage = (s: Stage) => {
    if (s > maxStage) return;
    setStage(s);
    if (s === 1) setTab('identification');
  };

  const stage1FieldRule = (k: string, f: typeof form): string | null => {
    switch (k) {
      case 'coName':
        if (!f.coName.trim()) return 'Company name is required';
        if (f.coName.trim().length < 2) return 'Company name must be at least 2 characters';
        if (f.coName.trim().length > 30) return 'Company name must be 30 characters or fewer';
        if (!/^[\p{L}\p{N} .,'&()\-\/]+$/u.test(f.coName.trim()))
          return 'Company name has invalid characters — letters, numbers and . , & \' - ( ) / only';
        if (!/\p{L}/u.test(f.coName)) return 'Company name must contain at least one letter';
        return null;
      case 'coLegal':
        if (!f.coLegal.trim()) return 'Legal name is required';
        if (f.coLegal.trim().length < 2) return 'Legal name must be at least 2 characters';
        if (f.coLegal.trim().length > 100) return 'Legal name must be 100 characters or fewer';
        if (!/^[\p{L}\p{N} .,'&()\-\/]+$/u.test(f.coLegal.trim()))
          return 'Legal name has invalid characters — letters, numbers and . , & \' - ( ) / only';
        if (!/\p{L}/u.test(f.coLegal)) return 'Legal name must contain at least one letter';
        return null;
      case 'coType':
        return null; // optional (prototype)
      case 'coSeg': {
        if (!f.coSeg || f.coSeg.length === 0) return 'Select at least one segment';
        if (segRulesLoaded && origin) {
          const custType: SegDocType = domesticOrigin ? 'domestic' : 'international';
          const custLabel = custType === 'domestic' ? 'Domestic' : 'International';
          const mismatched = (f.coSeg as string[]).filter(id => {
            const types = segTypesById.get(id);
            return types && types.size > 0 && !types.has(custType);
          }).map(segNameOf);
          if (mismatched.length) {
            return `${mismatched.join(', ')} ${mismatched.length > 1 ? 'have' : 'has'} no ${custLabel} rule — this is a ${custLabel} customer, so the segment's document type must match.`;
          }
        }
        return null;
      }
      case 'coClass':
        return null; // optional (prototype)
      case 'coRisk':
        if (!f.coRisk) return 'Select a risk level';
        return null;
      case 'coGstApplicable':
        return null;
      case 'coGstNumber':
        if (!domesticOrigin) return null;
        // consignee GST has no API field yet — never block an existing consignee on it
        if (C && isEdit && !(f.coGstNumber ?? '').trim()) return null;
        return gstNumberError((f.coGstNumber ?? '').trim(), f.stateCode) ?? null;
      case 'coTin': {
        if (domesticOrigin) return null;
        const t = (f.coTin ?? '').trim();
        // TIN has no API field yet, so an existing customer is never blocked on it.
        if (!t) return isEdit ? null : 'Tax Identification Number (TIN) is required';
        return TIN_RE.test(t) ? null : 'TIN may contain only letters, digits, spaces, "/" and "-" (3–32 characters)';
      }
      case 'coWeb':
        if (!f.coWeb || !f.coWeb.trim()) return null;
        if (f.coWeb.trim().length > 200) return 'Website must be 200 characters or fewer';
        if (!/^(https?:\/\/)?([\w-]+\.)+[A-Za-z]{2,}(\/[\w\-./?%&=#]*)?$/.test(f.coWeb.trim()))
          return 'Enter a valid website (e.g. https://example.com)';
        return null;
      case 'addrType':
        if (!f.addrType) return 'Select an address type';
        return null;
      case 'addr':
        if (!f.addr.trim()) return 'Address is required';
        if (f.addr.trim().length < 4) return 'Address must be at least 4 characters';
        if (f.addr.trim().length > 75) return 'Address must be 75 characters or fewer';
        if (!/[A-Za-z]/.test(f.addr)) return 'Address must contain at least one letter';
        return null;
      case 'country':
        if (!f.country) return 'Select a country';
        return null;
      case 'state':
        if (!f.state) {
          return countryHasStates(masters, f.country)
            ? 'Select a state'
            : 'No states found for this country';
        }
        return null;
      case 'city':
        if (!f.city.trim()) return 'City is required';
        if (f.city.trim().length > 30) return 'City must be 30 characters or fewer';
        if (!/^[A-Za-z][A-Za-z .'\-]*$/.test(f.city.trim()))
          return 'City can contain only letters, spaces, dots, hyphens and apostrophes';
        return null;
      case 'pin':
        return pinError(f.pin, f.country) ?? null;
      case 'cpName':
        if (!f.cpName.trim()) return 'Contact person name is required';
        if (f.cpName.trim().length > 60) return 'Name must be 60 characters or fewer';
        if (!/^[A-Za-z][A-Za-z .'\-]*$/.test(f.cpName.trim()))
          return 'Name can contain only letters, spaces, dots, hyphens and apostrophes';
        return null;
      case 'cpDesig':
        if (!f.cpDesig.trim()) return 'Designation is required';
        return null;
      case 'cpTel':
        if (!f.cpTel.trim()) return 'Contact number is required';
        if (isDomesticCountry(f.country)) { if (!/^\d{10}$/.test(f.cpTel)) return 'Enter a valid 10-digit mobile number'; }
        else if (!/^\+?[0-9\s-]{7,15}$/.test(f.cpTel)) return 'Phone must be 7–15 digits';
        if (locations.some(l => (l.cpContact || '').trim() === f.cpTel.trim()))
          return 'This phone number is already used by another address on this customer';
        return null;
      case 'cpEmail':
        if (!f.cpEmail.trim()) return 'Email is required';
        if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}$/.test(f.cpEmail)) return 'Enter a valid email address';
        if (locations.some(l => (l.cpEmail || '').trim().toLowerCase() === f.cpEmail.trim().toLowerCase()))
          return 'This email is already used by another address on this customer';
        return null;
      case 'cpWa':
        if (!f.cpWa) return 'Select WhatsApp preference';
        return null;
    }
    return null;
  };

  /* Basic details are validated inline; the primary address + contact live in the Address & Contact
     Person list (added through its popup), so their rules surface as one message on that list. */
  const BASIC_FIELD_KEYS = ['coName','coLegal','coType','coSeg','coClass','coRisk','coGstNumber','coTin','coWeb'];
  const PRIMARY_ADDR_KEYS = ['addrType','addr','country','state','city','pin','cpName','cpDesig','cpTel','cpEmail','cpWa'];
  const addressesError = (f: typeof form): string | null => {
    if (!(f.addr || '').trim() && !(f.cpName || '').trim()) return 'Add at least one address & contact person';
    for (const k of PRIMARY_ADDR_KEYS) {
      const msg = stage1FieldRule(k, f);
      if (msg) return `Primary address (row 1) — ${msg}. Edit it to fix.`;
    }
    return null;
  };
  const STAGE1_FIELD_KEYS = [...BASIC_FIELD_KEYS, ...PRIMARY_ADDR_KEYS];

  const validateStage1 = (): boolean => {
    const next: Record<string, string> = {};
    for (const k of BASIC_FIELD_KEYS) {
      const msg = stage1FieldRule(k, form);
      if (msg) next[k] = msg;
    }
    const addrMsg = addressesError(form);
    if (addrMsg) next.addresses = addrMsg;
    if (domesticOrigin && !next.coGstNumber) {
      const gate = gstGateRef.current;
      if (gate.status === 'taken') {
        next.coGstNumber = gate.takenBy
          ? `This GST Number is already registered to ${gate.takenBy}. Enter a different one.`
          : 'This GST Number is already registered to another customer. Enter a different one.';
      } else if (gate.status === 'checking') {
        next.coGstNumber = 'Still checking whether this GST Number is already registered — one moment.';
      }
    }
    setErrors(next);
    if (Object.keys(next).length === 0) return true;
    const firstKey = Object.keys(next)[0];
    const el = document.querySelector<HTMLElement>(`[data-field="${firstKey}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return false;
  };

  const stageComplete: [boolean, boolean, boolean] = (() => {
    const s1 = STAGE1_FIELD_KEYS.every(k => !stage1FieldRule(k, form));

    const subFor = (cat: 'dd' | 'kyc' | 'tl') =>
      cat === 'dd' ? 'company-dd' : cat === 'kyc' ? 'owner-kyc' : 'trade-licence';
    let mandTotal = 0, mandDone = 0, anyDoc = false, anyUpload = false;
    (['dd', 'kyc', 'tl'] as const).forEach(cat => {
      ((segmentDocs as any)[cat] || []).forEach((d: any) => {
        anyDoc = true;
        const up = !!segmentRefUploads[`${subFor(cat)}::${d.code}`];
        if (up) anyUpload = true;
        if (d.requirement === 'M') { mandTotal++; if (up) mandDone++; }
      });
    });
    const docsComplete = !anyDoc
      ? true
      : mandTotal > 0 ? mandDone === mandTotal : anyUpload;

    return [s1, docsComplete, docsComplete];
  })();

  const validateField = (k: string, nextForm: typeof form) => {
    const msg = stage1FieldRule(k, nextForm);
    setErrors(prev => {
      if (!(k in prev)) return prev;
      const next = { ...prev };
      if (msg) next[k] = msg;
      else delete next[k];
      return next;
    });
  };

  const buildPayload = (): Record<string, any> => C ? buildConsigneePayload() : buildCustomerPayload();
  /* Consignee API: linked customers + Same-as flag; segment is derived from the customers server-side. */
  const buildConsigneePayload = () => {
    const base = buildCustomerPayload();
    return {
      customer_id:      linkedIds[0] ?? null,
      customer_ids:     linkedIds,
      company_name:     base.company_name,
      legal_name:       base.legal_name || null,
      segment:          base.segment || null,
      classification:   base.classification || null,
      risk_level:       base.risk_level || null,
      website:          base.website || null,
      status:           'Active' as const,
      same_as_customer: sameAs,
      primary_address:  base.primary_address,
      locations:        base.locations,
    };
  };
  const buildCustomerPayload = () => ({
    company_name:   form.coName,
    legal_name:     form.coLegal,
    type:           form.coType,
    segment:        (form.coSeg ?? []).map(segNameOf).join(', '),
    segment_ids:    (form.coSeg ?? []).map(Number).filter(Boolean),
    classification: form.coClass,
    risk_level:     form.coRisk,
    gst_applicable: domesticOrigin ? 'Yes' : 'No',
    gst_number:     domesticOrigin ? ((form.coGstNumber ?? '').trim().toUpperCase() || null) : null,
    website:        form.coWeb,
    status:         'Active' as const,
    primary_address: {
      type:           form.addrType,
      address_line:   form.addr,
      country:        form.country,
      state:          form.state,
      state_code:     form.stateCode || null,
      city:           form.city,
      pin:            cleanPinFor(form.pin, form.country),
      cp_name:        form.cpName,
      cp_designation: form.cpDesig,
      cp_contact:     form.cpTel,
      cp_email:       form.cpEmail,
      cp_whatsapp:    form.cpWa,
    },
    locations: locations.map(l => ({
      type:           l.type,
      address_line:   l.line,
      country:        l.country,
      state:          l.state,
      city:           l.city,
      pin:            cleanPinFor(l.pin, l.country),
      cp_name:        l.cpName,
      cp_designation: l.cpDesignation,
      cp_contact:     l.cpContact,
      cp_email:       l.cpEmail,
      cp_whatsapp:    l.cpWhatsapp,
    })),
  });

  /* GST Scrutiny is a Stage 2 tab now (domestic only); at least one entry is still needed before submit. */
  const gstScrutinyComplete = C || !domesticOrigin || gstRows.length > 0;
  const kycTabs = stage2Tabs(domesticOrigin);

  const promptForGstScrutiny = () => {
    toast.warning('GST Scrutiny required', 'Add at least one GST Scrutiny entry before submitting this customer.');
    setStage(2); setMaxStage(m => Math.max(m, 2) as Stage); setKycSub('gst');
  };

  const currencyCountryBlock = (): string | null => {
    const lc = (leadCurrency ?? '').trim().toUpperCase();
    const country = (form.country ?? '').trim();
    if (!lc || !country) return null;
    const isIndia = isDomesticCountry(country);
    if (lc === 'INR' && !isIndia)
      return 'This opportunity is priced in INR (a domestic sale) — the customer must be based in India. Set the country to India, or map this customer to an export-currency opportunity.';
    if (lc !== 'INR' && isIndia)
      return `This opportunity is priced in ${lc} (an export sale) — the customer must be based outside India. Pick a non-Indian country.`;
    return null;
  };

  /* Stage 1 errors: open the tab that holds the first failing field (Country, State, Address and
     contact fields live on Address & Contact, the rest on Identification), mark the fields red
     and scroll to the first one, so a warning toast is never left without a highlighted field. */
  const ADDRESS_TAB_KEYS = new Set(['addrType', 'addr', 'country', 'state', 'city', 'pin', 'cpName', 'cpDesig', 'cpTel', 'cpEmail', 'cpWa']);
  const showStage1Errors = (raw: Record<string, string>) => {
    // Address / contact errors (primary or extra locations) belong to the Address & Contact Person list.
    const next: Record<string, string> = {};
    let addrMsg = '';
    for (const [k, v] of Object.entries(raw)) {
      if (ADDRESS_TAB_KEYS.has(k)) { if (!addrMsg) addrMsg = `Primary address (row 1) — ${v}`; }
      else if (k.startsWith('locations.')) { if (!addrMsg) addrMsg = `Address row ${Number(k.split('.')[1]) + 2} — ${v}`; }
      else next[k] = v;
    }
    if (addrMsg) next.addresses = addrMsg;
    setErrors(next);
    setStage(1);
    const firstKey = Object.keys(next)[0];
    window.setTimeout(() => {
      document.querySelector<HTMLElement>(`[data-field="${firstKey}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
  };
  const flagCountryBlock = (msg: string) => {
    showStage1Errors({ country: 'Country does not match the opportunity currency.' });
    toast.error('Country doesn’t match the opportunity', msg);
  };

  const submitCustomer = async () => {
    const ccBlock = currencyCountryBlock();
    if (ccBlock) { flagCountryBlock(ccBlock); return; }
    if (!gstScrutinyComplete) { promptForGstScrutiny(); return; }
    if (inFlightRef.current || saving) return;
    inFlightRef.current = true;
    setSaving(true);
    try {
      const persistedDbId = (isEdit && rec?.db_id) || savedDbId;
      let finalDbId: number | null = persistedDbId || null;
      const attempt = async (confirmDocRemoval: boolean): Promise<void> => {
        const payload = { ...buildPayload(), ...(confirmDocRemoval ? { confirm_segment_doc_removal: true } : {}) };
        try {
          if (persistedDbId) {
            await api.put(`${BASE}/${persistedDbId}`, payload);
          } else {
            const r = await api.post(BASE, payload);
            const newId = r.data?.data?.db_id ?? null;
        finalDbId = newId;
            if (newId) { setSavedDbId(newId); await flushLocalGst(newId); }
          }
        } catch (e: any) {
          if (!confirmDocRemoval && await confirmOrphanDocs(e)) return attempt(true);
          throw e;
        }
      };
      await attempt(false);
      if (C && finalDbId) writeConsGst(finalDbId, gstRowsRef.current);
      if (persistedDbId) stageMemory.delete(memKeyOf(persistedDbId)!);
      dirtySavedRef.current = false;
      onSaved?.(finalDbId);
      onClose();
    } catch (err: any) {
      const apiErrors = err?.response?.data?.errors ?? null;
      if (apiErrors && typeof apiErrors === 'object') {
        const next: Record<string, string> = {};
        for (const [key, msgs] of Object.entries(apiErrors)) {
          const msg = Array.isArray(msgs) ? String((msgs as any[])[0]) : String(msgs);
          const map: Record<string, string> = {
            'company_name': 'coName', 'legal_name': 'coLegal',
            'type': 'coType', 'segment': 'coSeg',
            'classification': 'coClass', 'risk_level': 'coRisk',
            'primary_address.type': 'addrType', 'primary_address.address_line': 'addr',
            'primary_address.country': 'country', 'primary_address.state': 'state',
            'primary_address.city': 'city', 'primary_address.pin': 'pin',
            'primary_address.cp_name': 'cpName', 'primary_address.cp_designation': 'cpDesig',
            'primary_address.cp_contact': 'cpTel', 'primary_address.cp_email': 'cpEmail',
            'primary_email': 'cpEmail',
            'primary_address.cp_whatsapp': 'cpWa',
          };
          next[map[key] ?? key] = msg;
        }
        showStage1Errors(next);
        const known = new Set(['coName', 'coLegal', 'coType', 'coSeg', 'coClass', 'coRisk', ...ADDRESS_TAB_KEYS]);
        if (!Object.keys(next).some(k => known.has(k))) {
          toast.error('Save failed', err?.response?.data?.message ?? 'Please try again.');
        }
      } else {
        toast.error('Save failed', err?.response?.data?.message ?? 'Please try again.');
      }
    } finally {
      setSaving(false);
      inFlightRef.current = false;
    }
  };

  const persistStage1 = async (): Promise<number | null> => {
    const ccBlock = currencyCountryBlock();
    if (ccBlock) { flagCountryBlock(ccBlock); return null; }
    if (inFlightRef.current || saving) return savedDbId;
    inFlightRef.current = true;
    setSaving(true);
    const _saveStart = Date.now();
    try {
      const attempt = async (confirmDocRemoval: boolean): Promise<number | null> => {
        const payload = { ...buildPayload(), ...(confirmDocRemoval ? { confirm_segment_doc_removal: true } : {}) };
        const persistedDbId = (isEdit && rec?.db_id) || savedDbId;
        try {
          if (persistedDbId) {
            await api.put(`${BASE}/${persistedDbId}`, payload);
            dirtySavedRef.current = true;
            return persistedDbId;
          }
          const r = await api.post(BASE, payload);
          const newId = r.data?.data?.db_id ?? null;
          if (newId) { setSavedDbId(newId); await flushLocalGst(newId); }
          dirtySavedRef.current = true;
          return newId;
        } catch (e: any) {
          if (!confirmDocRemoval && await confirmOrphanDocs(e)) return attempt(true);
          throw e;
        }
      };
      return await attempt(false);
    } catch (err: any) {
      const apiErrors = err?.response?.data?.errors ?? null;
      if (apiErrors && typeof apiErrors === 'object') {
        const next: Record<string, string> = {};
        const map: Record<string, string> = {
          'company_name': 'coName', 'legal_name': 'coLegal',
          'type': 'coType', 'segment': 'coSeg',
          'classification': 'coClass', 'risk_level': 'coRisk',
          'primary_address.type': 'addrType', 'primary_address.address_line': 'addr',
          'primary_address.country': 'country', 'primary_address.state': 'state',
          'primary_address.city': 'city', 'primary_address.pin': 'pin',
          'primary_address.cp_name': 'cpName', 'primary_address.cp_designation': 'cpDesig',
          'primary_address.cp_contact': 'cpTel', 'primary_address.cp_email': 'cpEmail',
          'primary_email': 'cpEmail',
          'primary_address.cp_whatsapp': 'cpWa',
        };
        for (const [key, msgs] of Object.entries(apiErrors)) {
          const msg = Array.isArray(msgs) ? String((msgs as any[])[0]) : String(msgs);
          next[map[key] ?? key] = msg;
        }
        showStage1Errors(next);
        const known = new Set(['coName', 'coLegal', 'coType', 'coSeg', 'coClass', 'coRisk', ...ADDRESS_TAB_KEYS]);
        if (!Object.keys(next).some(k => known.has(k))) {
          toast.error('Save failed', err?.response?.data?.message ?? 'Please try again.');
        }
      } else {
        toast.error('Save failed', err?.response?.data?.message ?? 'Please try again.');
      }
      return null;
    } finally {
      const elapsed = Date.now() - _saveStart;
      if (elapsed < 350) await new Promise(r => setTimeout(r, 350 - elapsed));
      setSaving(false);
      inFlightRef.current = false;
    }
  };

  const goNext = async () => {
    if (stage === 1) {
      if (!validateStage1()) return;
      const id = await persistStage1();
      if (!id) return;
      setStage(2); setMaxStage(m => Math.max(m, 2) as Stage);
      setKycSub('company-dd');
    } else {
      const i = kycTabs.indexOf(kycSub);
      if (i >= 0 && i < kycTabs.length - 1) { setKycSub(kycTabs[i + 1]); setKycSearch(''); return; }
      submitCustomer();
    }
  };
  const goPrev = () => {
    if (stage === 1) return;
    const i = kycTabs.indexOf(kycSub);
    if (i > 0) { setKycSub(kycTabs[i - 1]); setKycSearch(''); return; }
    setStage(1);
  };

  const atStart = stage === 1;
  const onFinalTab = stage === 2 && kycSub === kycTabs[kycTabs.length - 1];
  /* Edit mode, Stage 2: the prototype's footer is Previous + "Update Customer / Consignee" on every
     document tab, and it saves straight away (submitCustomer) instead of stepping to the next tab. */
  const updateNow = isEdit && stage === 2;
  const nextLabel = updateNow
    ? `Update ${W.Noun}`
    : onFinalTab
      ? (isEdit ? 'Update Customer' : 'Submit Customer')
      : 'Save & Next';

  const stage2Missing = '';
  const nextLocked = false;

  /* Step 0 — Add Customer: choose Domestic or International before the form opens. */
  if (!origin) {
    const lc = (leadCurrency ?? '').trim().toUpperCase();
    const forced: Origin | null = lc ? (lc === 'INR' ? 'domestic' : 'international') : null;
    return createPortal((
      <>
        <style>{SCOPED_CSS}</style>
        <CustomerOriginPicker
          party={party}
          forced={forced}
          leadCurrency={lc || null}
          onCancel={handleClose}
          onContinue={(o) => {
            setOriginPick(o);
            setForm(prev => ({ ...prev, country: o === 'domestic' ? DOMESTIC_COUNTRY : (isDomesticCountry(prev.country) ? '' : prev.country) }));
          }}
        />
      </>
    ), document.body);
  }

  /* Consignee — opened from a customer's Map Consignee: wait for that customer before showing the form. */
  if (C && !isEdit && !primaryCustId && (preselectedCustomerId || preselectedCustomerDbId)) {
    return createPortal((<><style>{SCOPED_CSS}</style><div className="acm-och-ov acm-wait"><span className="acm-wait__spin" /></div></>), document.body);
  }
  /* Consignee — step 1: choose the customers this consignee is mapped to. */
  if (C && !isEdit && !primaryCustId) {
    return createPortal((
      <>
        <style>{ACM_SHELL_CSS}</style>
        <style>{SCOPED_CSS}</style>
        <CustomerPickStep
          origin={origin}
          options={linkCusts}
          loading={linkCustsLoading}
          onBack={() => setOriginPick(null)}
          onCancel={handleClose}
          onContinue={(ids) => {
            setPrimaryCustId(ids[0]); setExtraCustIds(ids.slice(1));
            /* International consignee: start the address in the primary customer's country (domestic is always India). */
            const primary = linkCusts.find(c => c.db_id === ids[0]);
            if (origin === 'international' && primary?.country && !isDomesticCountry(primary.country)) {
              setForm(prev => ((prev.country ?? '').trim() ? prev : { ...prev, country: primary.country }));
            }
          }}
        />
      </>
    ), document.body);
  }

  const effSub: KycSubTab = kycTabs.includes(kycSub) ? kycSub : 'company-dd';

  /* Same as Customer — copy the chosen linked customer's details, addresses and contacts (not attachments). */
  const applySameAs = async (custId: number) => {
    setSameAsBusy(true);
    try {
      const r = await api.get(`/customers/${custId}`);
      const d = r.data?.data ?? {};
      const pa = d.primary_address ?? {};
      setForm(prev => ({
        ...prev,
        coName: d.company ?? '', coLegal: d.legalName ?? d.company ?? '', coWeb: d.website ?? '', coType: d.type ?? '',
        coClass: d.classification ?? '', coRisk: d.riskLevel ?? '',
        coGstNumber: domesticOrigin ? (d.gstNumber ?? '') : '', coTin: domesticOrigin ? '' : prev.coTin,
        addrType: pa.type || DEFAULT_ADDRESS_TYPE, addr: pa.address_line ?? '', country: pa.country ?? prev.country, state: pa.state ?? '',
        stateCode: pa.state_code ?? '', city: pa.city ?? '', pin: pa.pin ?? '',
        cpName: pa.cp_name ?? '', cpDesig: pa.cp_designation ?? '', cpTel: pa.cp_contact ?? '', cpEmail: pa.cp_email ?? '',
        cpWa: pa.cp_whatsapp === 'no' ? 'no' : 'yes', cpCardName: '', cpCardUrl: '',
      }));
      const extra: any[] = Array.isArray(d.locations) ? d.locations : [];
      setLocations(extra.map((a: any) => ({
        id: newId('loc'), type: a.type ?? '', line: a.address_line ?? '', country: a.country ?? '', state: a.state ?? '', city: a.city ?? '', pin: a.pin ?? '',
        cpName: a.cp_name ?? '', cpDesignation: a.cp_designation ?? '', cpContact: a.cp_contact ?? '', cpEmail: a.cp_email ?? '',
        cpWhatsapp: a.cp_whatsapp === 'no' ? 'no' : 'yes',
      })));
      // the source becomes the primary customer (the server keys the Same-as rule on it)
      const others = linkedIds.filter(x => x !== custId);
      setPrimaryCustId(custId); setExtraCustIds(others);
      setSameAs(true); setErrors({}); setStage(1); setConsPop(null);
      toast.success('Consignee filled with customer details', d.company ?? '');
    } catch (err: any) {
      toast.error('Could not load the customer', err?.response?.data?.message ?? 'Please try again.');
    } finally { setSameAsBusy(false); }
  };

  /* Address & Contact Person list — row 1 is the primary address (sent as primary_address). */
  const primaryRow: LocationRow = {
    id: PRIMARY_ID, type: form.addrType, line: form.addr, country: form.country, state: form.state, city: form.city, pin: form.pin,
    cpName: form.cpName, cpDesignation: form.cpDesig, cpContact: form.cpTel, cpEmail: form.cpEmail, cpWhatsapp: form.cpWa,
    cardName: form.cpCardName, cardUrl: form.cpCardUrl,
  };
  const addressRows: LocationRow[] = hasPrimary ? [primaryRow, ...locations] : [...locations];
  const writePrimary = (rec: Omit<LocationRow, 'id'>) => setForm(prev => ({
    ...prev,
    addrType: rec.type, addr: rec.line, country: rec.country, state: rec.state,
    stateCode: isDomesticCountry(rec.country) ? (masters.stateCodes.find(sc => sc.stateName === rec.state)?.code ?? '') : '',
    city: rec.city, pin: rec.pin,
    cpName: rec.cpName, cpDesig: rec.cpDesignation, cpTel: rec.cpContact, cpEmail: rec.cpEmail, cpWa: rec.cpWhatsapp,
    cpCardName: rec.cardName ?? '', cpCardUrl: rec.cardUrl ?? '',
  }));
  const clearAddrError = () => setErrors(e => { if (!e.addresses) return e; const n = { ...e }; delete n.addresses; return n; });

  return createPortal((
    <PartyNameCtx.Provider value={form.coName || rec?.company || ''}>
    <div className={`acm-root${settled ? ' acm-root--settled' : ''}`}>
      <style>{ACM_SHELL_CSS}</style>
      <style>{SCOPED_CSS}</style>
      <style>{CLM_CSS}</style>
      <div className="acm-card" ref={cardRef}>

        <div className="acm-header">
          <div className="acm-header-left">
            <div className="acm-header-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2">
                <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                <circle cx="9" cy="7" r="4" />
                <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
                <path d="M16 3.13a4 4 0 0 1 0 7.75" />
              </svg>
            </div>
            <div>
              <div className="acm-title">{isEdit ? `Edit ${W.Noun} — ${rec!.id || rec!.company}` : `Add ${W.Noun}`}</div>
              <div className="acm-subtitle">{isEdit ? `Review, update, and modify this ${W.noun} profile, addresses, contacts, and compliance details.` : C ? 'Capture, verify, and onboard consignees with complete compliance and delivery readiness.' : 'Capture, verify, and onboard customers with complete compliance and sales readiness.'}</div>
            </div>
          </div>
          <div className="acm-header-right">
            {C && (<>
              <button type="button" className={`acm-hd-btn${sameAs ? ' is-on' : ''}`} onClick={() => setConsPop('same')} title="Copy a linked customer's details into this consignee">
                {lcIc(LC_I.copy, 14)}<span>Same as Customer</span>
              </button>
              <button type="button" className="acm-hd-btn" onClick={() => setConsPop('linked')} title="View and manage customers linked to this consignee">
                {lcIc(LC_I.users, 14)}<span>Linked Customers</span><b className="acm-hd-cnt">{linkedIds.length}</b>
              </button>
            </>)}
            <button type="button" className="acm-close" onClick={handleClose} aria-label="Close">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </div>
        </div>

        {showShimmer && <div className="acm-top-progress" role="progressbar" aria-label="Loading"><span /></div>}

        {showShimmer
          ? <StepperShimmer />
          : <Stepper stage={stage} maxStage={maxStage} onGoto={gotoStage} complete={stageComplete} />}


        <div className="acm-body">
          {/* Inside the scrolling body, so opening it pushes the KYC tabs and table down
              (scroll to reach them) instead of squeezing them into the space left below it. */}
          {stage > 1 && (
          <div className={`acm-sum${historyOpen ? ' is-open' : ''}`}>
            <div className="acm-sum__hd" role="button" aria-expanded={historyOpen} onClick={() => setHistoryOpen(o => !o)}>
              <span className="acm-sum__ico">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v5h5"/><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8"/><path d="M12 7v5l4 2"/></svg>
              </span>
              <div className="acm-sum__mid">
                <div className="acm-sum__row"><span className="acm-sum__label">Summary</span><span className="acm-sum__sep" /><span className="acm-sum__title">What We Did in the Previous Stages</span></div>
                <div className="acm-sum__sub">Read-only summary of all completed stages so far — {stage - 1} stage{stage - 1 === 1 ? '' : 's'} done.</div>
              </div>
              <span className="acm-sum__toggle"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9"/></svg></span>
            </div>
            {historyOpen && (
              <div className="acm-sum__bd">
                <HistoryStage1 form={form} locations={locations} customerId={rec?.id} segments={masters.segments} domestic={domesticOrigin} linked={C ? linkedRows : undefined} sameAs={sameAs} />
              </div>
            )}
          </div>
          )}
          {stage === 1 && showShimmer && <Stage1FormShimmer />}
          {stage === 1 && !showShimmer && (<>
            <Stage1Identification domestic={domesticOrigin} isEdit={isEdit} form={form} setF={setF} masters={masters} errors={errors} currentCustomerId={savedDbId ?? rec?.db_id ?? null} unruledSegments={segRulesLoaded ? masters.segments.filter(s => !ruledSegCodes.has(s.code ?? '')).map(s => String(s.id)) : []} clearErr={(k) => setErrors(e => { if (!e[k]) return e; const n = { ...e }; delete n[k]; return n; })} validateField={validateField} segTypesById={segTypesById} onGstGate={reportGstGate} guardSegmentRemove={(prev, vs) => {
              const removed = prev.filter(s => !vs.includes(s));
              if (!removed.length) return vs;
              const lockedRemoved = removed.filter(s => lockedSegments.some(l => l.toLowerCase() === segNameOf(s).toLowerCase()));
              const uploadedSet = new Set(uploadedKeys);
              const keepKeys = new Set(vs.flatMap(s => segReqKeys[segNameOf(s)] ?? []));
              const docRemoved = removed.filter(s => !lockedRemoved.includes(s)
                && (segReqKeys[segNameOf(s)] ?? []).some(k => uploadedSet.has(k) && !keepKeys.has(k)));
              if (lockedRemoved.length) {
                const reasonOf = (s: string) => lockedSegmentReasons[segNameOf(s).trim().toLowerCase()] ?? 'pi';
                const piNames   = lockedRemoved.filter(s => reasonOf(s) !== 'product').map(segNameOf);
                const prodNames = lockedRemoved.filter(s => reasonOf(s) === 'product').map(segNameOf);
                if (piNames.length) {
                  toast.error('Cannot remove segment', `${piNames.join(', ')} — this segment is currently in use.`);
                }
                if (prodNames.length) {
                  toast.error('Cannot remove segment', `${prodNames.join(', ')} — a product in this segment is mapped to an opportunity. Unmap it in Product Directory first.`);
                }
              }
              if (docRemoved.length) {
                toast.error('Cannot remove segment', `${docRemoved.map(segNameOf).join(', ')} — has its own uploaded document.`);
              }
              const blocked = [...lockedRemoved, ...docRemoved];
              if (blocked.length) {
                vs = [...vs, ...blocked.filter(s => !vs.includes(s))];
              }
              return vs;
            }} />
            <Stage1AddressContacts
              rows={addressRows}
              error={errors.addresses}
              onAdd={() => { clearAddrError(); setLocModal({ open:true, editing:null }); }}
              onEdit={(id) => { clearAddrError(); setLocModal({ open:true, editing:id }); }}
              onDel={(id) => setDelModal({ open:true, id })}
            />
          </>)}
          {stage === 2 && showShimmer && <Stage2Shimmer />}
          {stage === 2 && !showShimmer && (effSub === 'bank' || effSub === 'gst') && (
            <div className="acm-kyc-stage acm-s2">
              <KycTabRail tabs={kycTabs} sub={effSub} setSub={(s) => { setKycSub(s); setKycSearch(''); }} />
              {effSub === 'bank'
                ? <BankDetailsPanel domestic={domesticOrigin} customerName={form.coName || `this ${W.noun}`} rows={banks} setRows={setBanks} />
                : <GstScrutinyPanel rows={gstRows} onAdd={addGstRow} onDelete={deleteGstRow} defaultGstNumber={form.coGstNumber} customerName={form.coName || `this ${W.noun}`} />}
            </div>
          )}
          {stage === 2 && !showShimmer && effSub !== 'bank' && effSub !== 'gst' && (
            <Stage2KYC
              tabs={kycTabs}
              sub={effSub} setSub={(s) => { setKycSub(s); setKycSearch(''); }}
              page={kycPage} setPage={(s, p) => setKycPage(prev => ({ ...prev, [s]: p }))}
              search={kycSearch} setSearch={setKycSearch}
              onAdd={(s) => { setEditDocId(null); setEditOwnerId(null); setDocModal({ open: true, sub: s }); }}
              docs={kycDocs}
              owners={kycOwners}
              loading={segmentDocsLoading}
              segmentName={(form.coSeg ?? []).map(segNameOf).join(', ')}
              segmentDocs={segmentDocs}
              segmentRefUploads={segmentRefUploads}
              setSegmentRefUploads={setSegmentRefUploads}
              persistSegmentRefUpload={persistSegmentRefUpload}
              customerSaved={!!savedDbId}
              onEditDoc={(id) => {
                const row = kycDocs.find(d => d.id === id);
                if (!row) return;
                setEditDocId(id);
                setDocModal({ open: true, sub: row.kind === 'dd' ? 'company-dd' : 'trade-licence' });
              }}
              onDeleteDoc={(id) => {
                const row = kycDocs.find(d => d.id === id);
                setKycDelModal({ open: true, kind: 'doc', id, label: row?.name });
              }}
              onEditOwner={(id) => {
                setEditOwnerId(id);
                setDocModal({ open: true, sub: 'owner-kyc' });
              }}
              onDeleteOwner={(id) => {
                const row = kycOwners.find(o => o.id === id);
                setKycDelModal({ open: true, kind: 'owner', id, label: row?.owner_name });
              }}
            />
          )}
          
        </div>

        <div className={`acm-footer${stage === 2 ? ' acm-footer--s2' : ''}`}>
          <div className="acm-req-note">
            <span className="acm-req-dot" />
            <span>Fields marked with <span className="acm-req-star">*</span> are required</span>
          </div>
          <div className="acm-footer-actions">
            {!atStart && (
              <button type="button" className="acm-btn-prev" onClick={goPrev}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="15 18 9 12 15 6"/></svg>
                Previous
              </button>
            )}
            <Tooltip label={nextLocked ? stage2Missing : ''} disabled={!nextLocked}>
              <button
                type="button"
                className="acm-btn-next"
                onClick={updateNow ? submitCustomer : goNext}
                disabled={saving || nextLocked}
                style={
                  saving      ? { opacity:.7, cursor:'wait' } :
                  nextLocked  ? { opacity:.55, cursor:'not-allowed' } :
                  undefined
                }
              >
                {saving ? (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" className="acm-cust-spin">
                    <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                  </svg>
                ) : (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v13a2 2 0 0 1-2 2z" />
                    <polyline points="17 21 17 13 7 13 7 21" />
                    <polyline points="7 3 7 8 15 8" />
                  </svg>
                )}
                <span>{saving ? 'Saving…' : nextLabel}</span>
              </button>
            </Tooltip>
          </div>
        </div>

        {saving && (
          <div className="acm-save-lock" aria-live="polite" aria-busy="true">
            <span className="acm-save-lock-spinner" />
            <span className="acm-save-lock-text">{isEdit ? 'Updating…' : 'Saving…'}</span>
          </div>
        )}

      </div>

      {locModal.open && (() => {
        const editingId = locModal.editing;
        const others = addressRows.filter(r => r.id !== editingId);
        const existingEmails = others.map(l => (l.cpEmail || '').trim().toLowerCase()).filter(Boolean);
        const existingPhones = others.map(l => (l.cpContact || '').trim()).filter(Boolean);
        const usedAddressTypes = others.map(l => (l.type || '').trim()).filter(Boolean);
        const editingRow = editingId ? addressRows.find(r => r.id === editingId) ?? null : null;
        const isPrimary = editingId === PRIMARY_ID || (!editingId && !hasPrimary);
        return (
          <LocationSubModal
            editing={editingRow}
            masters={masters}
            disallowedTypes={usedAddressTypes}
            existingEmails={existingEmails}
            existingPhones={existingPhones}
            origin={domesticOrigin ? 'domestic' : 'international'}
            countryLocked={isPrimary && mapLeadLocked}
            onCountryLocked={() => toast.warning('Country is locked', 'This customer is already mapped to a lead. Opportunities, quotations and proforma invoices were raised against its current country, so it can no longer be changed.')}
            customerName={form.coName || (isEdit ? customer?.company : '') || 'this customer'}
            onClose={() => setLocModal({ open:false, editing:null })}
            onSave={(rec) => {
              if (isPrimary) writePrimary(rec);
              else if (editingId) setLocations(prev => prev.map(l => l.id === editingId ? { ...rec, id: l.id } : l));
              else setLocations(prev => [...prev, { ...rec, id: newId('loc') }]);
              clearAddrError();
              setLocModal({ open:false, editing:null });
            }}
          />
        );
      })()}

      <DeleteConfirmModal
        open={delModal.open}
        title="Delete Address & Contact"
        itemName={delModal.id ? (addressRows.find(l => l.id === delModal.id)?.type || 'this address') : undefined}
        subMessage={delModal.id === PRIMARY_ID && locations.length
          ? 'This removes the primary address and its contact person; the next address in the list becomes the primary one.'
          : 'This will remove the address and its contact person from this customer. The action cannot be undone.'}
        loading={delLocBusy}
        onClose={() => { if (!delLocBusy) setDelModal({ open:false, id:null }); }}
        onConfirm={() => {
          if (delLocBusy) return;
          const id = delModal.id;
          if (id === PRIMARY_ID && mapLeadLocked) {
            setDelModal({ open:false, id:null });
            toast.warning('Primary address is locked', 'This customer is already mapped to a lead, so its primary address cannot be removed — edit it instead.');
            return;
          }
          setDelLocBusy(true);
          setTimeout(() => {
            if (id === PRIMARY_ID) {
              const [next, ...rest] = locations;
              if (next) { writePrimary(next); setLocations(rest); }
              else writePrimary({ type: DEFAULT_ADDRESS_TYPE, line: '', country: domesticOrigin ? DOMESTIC_COUNTRY : '', state: '', city: '', pin: '', cpName: '', cpDesignation: '', cpContact: '', cpEmail: '', cpWhatsapp: 'yes' });
            } else if (id) setLocations(prev => prev.filter(l => l.id !== id));
            setDelLocBusy(false);
            setDelModal({ open:false, id:null });
          }, 450);
        }}
      />

      <DeleteConfirmModal
        open={kycDelModal.open}
        title={kycDelModal.kind === 'doc' ? 'Delete Document' : 'Delete Owner'}
        itemName={kycDelModal.label || (kycDelModal.kind === 'doc' ? 'this document' : 'this owner')}
        subMessage={kycDelModal.kind === 'doc'
          ? 'This will permanently delete the document and its uploaded attachment.'
          : 'This will permanently delete the owner record and all uploaded identity proofs.'}
        onClose={() => { if (!kycDeleting) setKycDelModal({ open: false, kind: kycDelModal.kind, id: null }); }}
        loading={kycDeleting}
        onConfirm={async () => {
          const id = kycDelModal.id;
          const kind = kycDelModal.kind;
          if (!id || !rec?.db_id) { setKycDelModal({ open: false, kind, id: null }); return; }
          setKycDeleting(true);
          try {
            if (kind === 'doc') {
              await api.delete(`${BASE}/${rec!.db_id}/documents/${id}`);
              setKycDocs(prev => prev.filter(d => d.id !== id));
            } else {
              await api.delete(`${BASE}/${rec!.db_id}/owners/${id}`);
              setKycOwners(prev => prev.filter(o => o.id !== id));
            }
          } catch (err: any) {
            toast.error('Delete failed', err?.response?.data?.message ?? 'Please try again.');
          } finally {
            setKycDelModal({ open: false, kind, id: null });
            setKycDeleting(false);
          }
        }}
      />

      {docModal.open && docModal.sub === 'owner-kyc' && (
        <OwnerDDSubModal
          base={BASE}
          masters={masters}
          customerId={savedDbId}
          editing={editOwnerId ? kycOwners.find(o => o.id === editOwnerId) ?? null : null}
          onClose={() => { setEditOwnerId(null); setDocModal(m => ({ ...m, open: false })); }}
          onSaved={(row) => {
            setKycOwners(prev => editOwnerId
              ? prev.map(o => o.id === editOwnerId ? row : o)
              : [row, ...prev]);
            setEditOwnerId(null);
            setDocModal(m => ({ ...m, open: false }));
          }}
        />
      )}
      {docModal.open && docModal.sub !== 'owner-kyc' && (
        <DocumentSubModal
          base={BASE}
          sub={docModal.sub}
          masters={masters}
          customerId={savedDbId}
          editing={editDocId ? kycDocs.find(d => d.id === editDocId) ?? null : null}
          onDocTypeAdded={(opt) => setMasters(m => ({ ...m, documentTypes: [...m.documentTypes, opt] }))}
          onClose={() => { setEditDocId(null); setDocModal(m => ({ ...m, open: false })); }}
          onSaved={(row) => {
            setKycDocs(prev => editDocId
              ? prev.map(d => d.id === editDocId ? row : d)
              : [row, ...prev]);
            setEditDocId(null);
            setDocModal(m => ({ ...m, open: false }));
          }}
        />
      )}

      <SalesCustomerSendForSignatureModal
        boxSize={{ width: 240, height: 55 }}
        open={Array.isArray(sendForSignature)}
        multiBox
        customer={(() => {
          const partyId = (rec?.db_id ?? savedDbId) ?? null;
          if (!partyId) return null;
          return {
            id:      rec?.id ?? `c-${partyId}`,
            db_id:   partyId,
            company: form.coName || customer?.company || '',
            contact: form.cpName || customer?.contact || '',
            email:   form.cpEmail || customer?.email || '',
          };
        })()}
        preselectedDocIds={sendForSignature ?? undefined}
        onClose={() => setSendForSignature(null)}
        onSent={(sentDocIds) => {
          const sentSet = new Set(sentDocIds);
          setTdDocs(prev => prev.map(d => (d.db_id && sentSet.has(d.db_id))
            ? { ...d, sent: true, status: 'inprogress' as TdSigStatus }
            : d));
          setSendForSignature(null);
        }}
      />

      {C && consPop === 'linked' && (
        <LinkedCustomersPop
          origin={origin}
          linked={linkedRows}
          all={linkCusts}
          sameAsId={sameAs ? primaryCustId : null}
          consigneeCode={rec?.id || 'this consignee'}
          onLink={(ids) => {
            setExtraCustIds(prev => [...prev, ...ids.filter(id => id !== primaryCustId && !prev.includes(id))]);
            toast.success(`${ids.length} customer${ids.length > 1 ? 's' : ''} linked to this consignee`, 'Saved with the consignee.');
          }}
          onUnlink={(id) => {
            const c = linkCusts.find(x => x.db_id === id);
            if (id === primaryCustId) { const [next, ...rest] = extraCustIds; setPrimaryCustId(next ?? null); setExtraCustIds(rest); }
            else setExtraCustIds(prev => prev.filter(x => x !== id));
            toast.info(`${c?.name ?? 'Customer'} unlinked`, 'Saved with the consignee.');
          }}
          onAddNew={() => setNewCustOpen(true)}
          onClose={() => setConsPop(null)}
        />
      )}
      {C && newCustOpen && (
        <AddCustomerModal
          open
          initialOrigin={origin}
          onClose={() => setNewCustOpen(false)}
          onSaved={(id) => {
            if (!id || newCustLinkedRef.current.has(id)) return;
            newCustLinkedRef.current.add(id);
            setExtraCustIds(prev => (id === primaryCustId || prev.includes(id) ? prev : [...prev, id]));
            setLinkReload(n => n + 1);
            toast.success('New customer linked to this consignee', 'Saved with the consignee.');
          }}
        />
      )}
      {C && consPop === 'same' && (
        <SameAsPop
          linked={linkedRows}
          sameAsId={sameAs ? primaryCustId : null}
          ownSourceId={sameAsOwn}
          busy={sameAsBusy}
          onApply={applySameAs}
          onTurnOff={() => { setSameAs(false); setConsPop(null); toast.info('Same as Customer turned off', 'The copied details stay in the form and can be edited.'); }}
          onManage={() => setConsPop('linked')}
          onClose={() => setConsPop(null)}
        />
      )}
    </div>
    </PartyNameCtx.Provider>
  ), document.body);
}

const EMPTY_GST_DRAFT: GstDraft = { gstNumber: '', status: 'Active', lastFilingDate: '', prevNonGst2aInvoice: '', redFlags: '' };
const GST_STATUS_OPTS = [{ value: 'Active', label: 'Active' }, { value: 'Inactive', label: 'Inactive' }];

/* Shared pop-up shell for the Stage 2 add forms (GST Scrutiny, Bank Details) — prototype header / footer. */
function PopShell({ icon, title, sub, busy, onClose, onSave, saveLabel, children, foot, note, wide, z }: {
  icon: React.ReactNode; title: string; sub: React.ReactNode; busy?: boolean;
  onClose: () => void; onSave?: () => void; saveLabel?: string; children: React.ReactNode;
  /* custom footer buttons (replace Cancel / Save) and note */
  foot?: React.ReactNode; note?: React.ReactNode; wide?: boolean; z?: number;
}) {
  return (
    <div className="acm-sub-modal acm-cua-ov" style={z ? { zIndex: z } : undefined} onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className={`acm-sub-card acm-doc-sub-card acm-cua-card${wide ? ' is-xwide' : ''}`} role="dialog" aria-modal="true" aria-busy={busy || undefined}>
        <div className="acm-pop-hd">
          <div className="acm-pop-hd__ico">{icon}</div>
          <div className="acm-pop-hd__mid">
            <div className="acm-pop-hd__t">{title}</div>
            <div className="acm-pop-hd__s">{sub}</div>
          </div>
          <Tooltip label="Close">
            <button type="button" className="acm-sub-close" onClick={() => { if (!busy) onClose(); }} disabled={busy} aria-label="Close">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </Tooltip>
        </div>
        <div className={`acm-sub-body acm-pop-bd${busy ? ' is-busy' : ''}`}>{children}</div>
        <div className="acm-pop-ft">
          <span className="acm-pop-ft__note">{IC_INFO}{note ?? 'Fields marked * are required'}</span>
          <div className="acm-pop-ft__b">{foot ?? (<>
            <button type="button" className="acm-btn-mini-cancel" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="button" className="acm-btn-save acm-doc-save" onClick={onSave} disabled={busy}>
              {busy
                ? <svg className="acm-loading-spinner" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56" /></svg>
                : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><polyline points="20 6 9 17 4 12"/></svg>}
              {busy ? 'Saving…' : saveLabel}
            </button>
          </>)}</div>
        </div>
      </div>
    </div>
  );
}

/* Stage 2 panel heading (Bank Details / GST Scrutiny) — same card as the document tabs. */
function PanelHead({ icon, title, sub, count, countLabel, onAdd, addLabel }: {
  icon: React.ReactNode; title: string; sub: string; count: number; countLabel: string; onAdd: () => void; addLabel: string;
}) {
  return (
    <div className="acm-section-head">
      <div className="acm-section-head-row" style={{ width: '100%' }}>
        <div className="acm-section-icon">{icon}</div>
        <div>
          <span className="acm-section-title">{title}</span>
          <span className="acm-section-sub">{sub}</span>
        </div>
        <div className="acm-doc-count">{count} {countLabel}{count === 1 ? '' : 's'}</div>
        <button type="button" className="acm-add-pill" onClick={onAdd}>
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
          {addLabel}
        </button>
      </div>
    </div>
  );
}

const ellip = (v?: string | null, w = 200) => {
  const t = (v ?? '').trim();
  if (!t) return '—';
  const span = <span style={{ display: 'inline-block', maxWidth: w, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', verticalAlign: 'middle' }}>{t}</span>;
  return t.length > 26 ? <Tooltip label={t}>{span}</Tooltip> : span;
};

const IC_GST  = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>;
const IC_DOC  = <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><circle cx="11.5" cy="14.5" r="2.5"/><line x1="13.3" y1="16.3" x2="15" y2="18"/></svg>;
const IC_FLAG = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>;
const IC_BANK = (w = 14) => <svg width={w} height={w} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M3 21h18M5 21V10M19 21V10M9 21v-6h6v6M12 3l9 5H3z"/></svg>;
const IC_DEL  = <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /></svg>;

/* Stage 2 › GST Scrutiny (domestic only) — GST number, status, and filing history. */
function GstScrutinyPanel({ rows, onAdd, onDelete, defaultGstNumber, customerName }: {
  rows: GstRow[];
  onAdd: (draft: GstDraft) => Promise<boolean>;
  onDelete: (row: GstRow) => Promise<boolean>;
  defaultGstNumber?: string;
  customerName: string;
}) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<GstDraft>(EMPTY_GST_DRAFT);
  const [errs, setErrs] = useState<{ gstNumber?: string; lastFilingDate?: string }>({});
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [page, setPage] = useState(1);
  const [del, setDel] = useState<GstRow | null>(null);
  const [delBusy, setDelBusy] = useState(false);
  const PER = 6;
  const pageCount = Math.max(1, Math.ceil(rows.length / PER));
  const safePage = Math.min(page, pageCount);
  const pageRows = rows.slice((safePage - 1) * PER, safePage * PER);
  const setD = <K extends keyof GstDraft>(k: K, v: GstDraft[K]) => setDraft(prev => ({ ...prev, [k]: v }));
  const open = () => { setDraft({ ...EMPTY_GST_DRAFT, gstNumber: ((defaultGstNumber || rows[0]?.gst_number || '') as string).toUpperCase() }); setErrs({}); setAdding(true); };
  const save = async () => {
    if (busyRef.current) return;
    const e: typeof errs = {};
    const gstErr = gstNumberError(draft.gstNumber);
    if (gstErr) e.gstNumber = gstErr;
    if (!draft.lastFilingDate) e.lastFilingDate = 'GST Last Filing Date is required';
    if (Object.keys(e).length) { setErrs(e); return; }
    busyRef.current = true; setBusy(true);
    let ok = false;
    try { ok = await onAdd(draft); } finally { busyRef.current = false; setBusy(false); }
    if (ok) { setAdding(false); setPage(1); }
  };
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="acm-section acm-section-purple acm-s2card">
      <S2Head icon={IC_GST} title="GST SCRUTINY" sub="GST number, status, and filing history" count={rows.length} countLabel="record" onAdd={open} addLabel="Add GST Scrutiny" />
      <div className="acm-section-body acm-section-body-table">
        <div className="acm-table-wrap acm-s2wrap">
          {/* Prototype columns; GST rows carry no scrutiny date, so that column shows the prototype's "—". */}
          <table className="acm-s2tbl">
            <thead>
              <tr><th>Sr No</th><th>Scrutiny Date</th><th>GST Number</th><th>GST Status</th><th>Last Filing</th><th className="is-l">Invoice Ref</th><th className="is-l">Red Flags</th><th></th></tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr className="acm-empty-row"><td colSpan={8} className="acm-gst-empty">No GST scrutiny records. Click “Add GST Scrutiny” to begin.</td></tr>
              ) : pageRows.map((r, i) => (
                <tr key={r.id}>
                  <td><span className="acm-s2sr">{s2Pad((safePage - 1) * PER + i + 1)}</span></td>
                  <td><span className="acm-s2idate is-na">—</span></td>
                  <td><span className="acm-s2mono">{r.gst_number}</span></td>
                  <td><span className={`acm-gst-status acm-gst-status-${String(r.status).toLowerCase()}`}>{r.status}</span></td>
                  <td><S2IssueDate value={r.last_filing_date} /></td>
                  <td className="is-l">{ellip(r.prev_non_gst_2a_invoice)}</td>
                  <td className="is-l">{ellip(r.red_flags)}</td>
                  <td>
                    <div className="acm-s2acts">
                      <S2ActBtn label="Remove" icon={S2_I.del} onClick={() => setDel(r)} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length > PER && <div className="acm-doc-pag-wrap"><WorklistPager className="wl-teal" total={rows.length} page={safePage} pageSize={PER} onPage={setPage} /></div>}
      </div>

      {adding && (
        <PopShell icon={IC_DOC} title="Add GST Scrutiny" sub={`Record the GST check for ${customerName}`} busy={busy}
          onClose={() => setAdding(false)} onSave={save} saveLabel="Save GST Scrutiny">
          <SubSection icon={IC_GST} title="GST SCRUTINY DETAILS" sub="GSTIN, current status and the last return filing date">
            <div className="acm-g3">
              <Field label="GST Number" required error={errs.gstNumber}>
                <input className={`avm-input avm-input-ro${errs.gstNumber ? ' acm-input-error' : ''}`} value={draft.gstNumber} readOnly
                  title="Comes from the customer's GST Number — change it on the customer form" placeholder="—" />
              </Field>
              <Field label="GST Status" required>
                <MasterSelect value={draft.status} options={GST_STATUS_OPTS} placeholder="Select GST status" onChange={v => setD('status', v as GstDraft['status'])} />
              </Field>
              <Field label="GST Last Filing Date" required error={errs.lastFilingDate}>
                <MasterDatePicker value={draft.lastFilingDate} onChange={v => { setD('lastFilingDate', v); setErrs(p => ({ ...p, lastFilingDate: undefined })); }} placeholder="dd/mm/yyyy" maxDate={today} popupClassName="acm-gst-cal" />
              </Field>
            </div>
          </SubSection>
          <SubSection icon={IC_FLAG} title="REMARKS & RED FLAGS" sub="Invoice mismatches and anything that needs attention">
            <div className="acm-g2">
              <Field label="Previous Non-GST 2A Reflected Invoice">
                <input className="avm-input" value={draft.prevNonGst2aInvoice} maxLength={50} onChange={e => setD('prevNonGst2aInvoice', e.target.value)} placeholder="Enter invoice reference" />
              </Field>
              <Field label="Red Flags">
                <input className="avm-input" value={draft.redFlags} maxLength={300} onChange={e => setD('redFlags', e.target.value)} placeholder="Enter red flags" />
              </Field>
            </div>
          </SubSection>
        </PopShell>
      )}

      <DeleteConfirmModal
        open={!!del}
        title="Delete GST Scrutiny"
        itemName={del?.gst_number}
        subMessage="This removes the GST scrutiny record from this customer."
        loading={delBusy}
        onClose={() => { if (!delBusy) setDel(null); }}
        onConfirm={async () => {
          if (!del || delBusy) return;
          setDelBusy(true);
          try { await onDelete(del); } finally { setDelBusy(false); setDel(null); }
        }}
      />
    </div>
  );
}

const EMPTY_BANK: Omit<BankRow, 'id'> = { bankName: '', branch: '', account: '', code: '', address: '', proofName: '', proofUrl: '' };

/* Stage 2 › Bank Details — account used for receipts from this customer.
   Held in the form only for now: there is no bank-details API yet, so rows are not saved with the customer. */
function BankDetailsPanel({ domestic, customerName, rows, setRows }: {
  domestic: boolean; customerName: string; rows: BankRow[]; setRows: React.Dispatch<React.SetStateAction<BankRow[]>>;
}) {
  const W = usePartyWords();
  const toast = useToast();
  const [edit, setEdit] = useState<{ id: string | null; d: Omit<BankRow, 'id'> } | null>(null);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [del, setDel] = useState<BankRow | null>(null);
  const intl = !domestic;
  const proofLabel = intl ? 'Bank Letter / Account Confirmation' : 'Cancelled Cheque';
  const rule = (k: string, d: Omit<BankRow, 'id'>): string | null => {
    switch (k) {
      case 'bankName': return d.bankName.trim() ? null : 'Enter bank name';
      case 'branch':   return d.branch.trim() ? null : 'Enter branch';
      case 'account':
        if (!d.account.trim()) return intl ? 'Enter account no / IBAN' : 'Enter account number';
        return intl
          ? (/^[A-Z0-9 ]{5,34}$/.test(d.account) ? null : 'Account No / IBAN may contain only letters, digits and spaces (5–34)')
          : (/^[0-9]{6,18}$/.test(d.account) ? null : 'Account Number must be 6–18 digits');
      case 'code':
        if (!d.code.trim()) return intl ? 'Enter SWIFT / BIC code' : 'Enter IFSC code';
        return intl
          ? (/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(d.code) ? null : 'SWIFT / BIC must be 8 or 11 characters (e.g. EBILAEAD)')
          : (/^[A-Z]{4}0[A-Z0-9]{6}$/.test(d.code) ? null : 'IFSC must be 11 characters — e.g. HDFC0001234');
      case 'proof': return d.proofName ? null : (intl ? 'Upload the bank letter' : 'Upload the cancelled cheque');
    }
    return null;
  };
  const set = <K extends keyof Omit<BankRow, 'id'>>(k: K, v: string) => setEdit(prev => {
    if (!prev) return prev;
    const d = { ...prev.d, [k]: v };
    setErrs(e => { const n = { ...e }; const m = rule(k, d); if (m && e[k]) n[k] = m; else delete n[k]; return n; });
    return { ...prev, d };
  });
  const pickProof = (f: File) => {
    const ext = (f.name.split('.').pop() || '').toLowerCase();
    if (!['pdf', 'jpg', 'jpeg', 'png'].includes(ext)) { toast.error('Unsupported file', 'Proof must be a PDF, JPG or PNG file.'); return; }
    if (f.size > 10 * 1024 * 1024) { toast.error('File too large', 'Proof must not exceed 10 MB.'); return; }
    setEdit(prev => prev ? { ...prev, d: { ...prev.d, proofName: f.name, proofUrl: URL.createObjectURL(f) } } : prev);
    setErrs(e => { const n = { ...e }; delete n.proof; return n; });
  };
  const save = () => {
    if (!edit) return;
    const next: Record<string, string> = {};
    for (const k of ['bankName', 'branch', 'account', 'code', 'proof']) { const m = rule(k, edit.d); if (m) next[k] = m; }
    setErrs(next);
    if (Object.keys(next).length) return;
    if (edit.id) setRows(prev => prev.map(r => r.id === edit.id ? { ...edit.d, id: r.id } : r));
    else setRows(prev => [...prev, { ...edit.d, id: newId('bank') }]);
    setEdit(null);
  };
  return (
    <div className="acm-section acm-section-purple acm-s2card">
      <S2Head icon={IC_BANK()} title={`${W.NOUN} BANK DETAILS`}
        sub={intl ? 'Account / IBAN, SWIFT / BIC and bank letter proof' : 'Account, IFSC, and cancelled cheque proof'}
        count={rows.length} countLabel="account" onAdd={() => { setErrs({}); setEdit({ id: null, d: { ...EMPTY_BANK } }); }} addLabel="Add More Bank" />
      <div className="acm-section-body acm-section-body-table">
        <div className="acm-table-wrap acm-s2wrap">
          <table className="acm-s2tbl">
            <thead>
              <tr><th>Sr No</th><th className="is-l">Bank Name</th><th className="is-l">Branch</th><th>{intl ? 'Account No / IBAN' : 'Account No'}</th><th>{intl ? 'SWIFT / BIC' : 'IFSC Code'}</th><th className="is-l">Branch Address</th><th>Proof</th><th></th></tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr className="acm-empty-row"><td colSpan={8} className="acm-gst-empty">No bank records added yet.</td></tr>
              ) : rows.map((b, i) => (
                <tr key={b.id}>
                  <td><span className="acm-s2sr">{s2Pad(i + 1)}</span></td>
                  <td className="is-l"><span className="acm-s2name">{ellip(b.bankName, 160)}</span></td>
                  <td className="is-l">{ellip(b.branch, 140)}</td>
                  <td><span className="acm-s2mono">{b.account}</span></td>
                  <td><span className="acm-s2mono">{b.code}</span></td>
                  <td className="is-l">{ellip(b.address, 180)}</td>
                  <td>{b.proofUrl
                    ? <Tooltip label={b.proofName}><a className="acm-s2exp is-na acm-s2proof" href={b.proofUrl} target="_blank" rel="noopener noreferrer">{intl ? 'Bank Letter' : 'Cheque'}</a></Tooltip>
                    : <span className="acm-s2idate is-na">—</span>}</td>
                  <td>
                    <div className="acm-s2acts">
                      <S2ActBtn kind="edit" label="Edit" icon={S2_I.edit} onClick={() => { setErrs({}); setEdit({ id: b.id, d: { ...b } }); }} />
                      <S2ActBtn label="Remove" icon={S2_I.del} onClick={() => setDel(b)} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {edit && (
        <PopShell icon={IC_BANK(20)} title={edit.id ? 'Edit Bank Details' : 'Add Bank Details'}
          sub={`Bank account used for receipts from ${customerName} · ${intl ? 'international (SWIFT)' : 'domestic (IFSC)'}`}
          onClose={() => setEdit(null)} onSave={save} saveLabel={edit.id ? 'Update Bank Details' : 'Save Bank Details'}>
          <SubSection icon={IC_BANK()} title="BANK ACCOUNT DETAILS" sub={intl ? 'Bank, branch, account number / IBAN and SWIFT / BIC' : 'Bank, branch, account number and IFSC'}>
            <div className="acm-g4">
              <Field label="Bank Name" required error={errs.bankName}><input className={`avm-input${errs.bankName ? ' acm-input-error' : ''}`} value={edit.d.bankName} maxLength={128} onChange={e => set('bankName', e.target.value)} placeholder="Enter bank name" /></Field>
              <Field label="Branch" required error={errs.branch}><input className={`avm-input${errs.branch ? ' acm-input-error' : ''}`} value={edit.d.branch} maxLength={128} onChange={e => set('branch', e.target.value)} placeholder="Enter branch" /></Field>
              {intl
                ? <Field label="Account No / IBAN" required error={errs.account}><input className={`avm-input acm-mono${errs.account ? ' acm-input-error' : ''}`} value={edit.d.account} maxLength={34} onChange={e => set('account', e.target.value.toUpperCase().replace(/[^A-Z0-9 ]/g, ''))} placeholder="e.g. AE07 0331 2345 6789 0123 456" /></Field>
                : <Field label="Account Number" required error={errs.account}><input className={`avm-input acm-mono${errs.account ? ' acm-input-error' : ''}`} value={edit.d.account} inputMode="numeric" maxLength={18} onChange={e => set('account', e.target.value.replace(/[^0-9]/g, ''))} placeholder="Enter account number" /></Field>}
              {intl
                ? <Field label="SWIFT / BIC Code" required error={errs.code}><input className={`avm-input acm-mono${errs.code ? ' acm-input-error' : ''}`} value={edit.d.code} maxLength={11} onChange={e => set('code', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="e.g. EBILAEAD" /></Field>
                : <Field label="IFSC Code" required error={errs.code}><input className={`avm-input acm-mono${errs.code ? ' acm-input-error' : ''}`} value={edit.d.code} maxLength={11} onChange={e => set('code', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="e.g. HDFC0001234" /></Field>}
            </div>
          </SubSection>
          <SubSection icon={IC_PIN} title="BRANCH ADDRESS & PROOF" sub={intl ? 'Branch address and a bank letter / account confirmation as proof' : 'Branch address and a cancelled cheque as proof of account'}>
            <div className="acm-g2">
              <div className="acm-field avm-field">
                <span className="avm-field-label">Branch Address <span className="acm-opt">Optional</span></span>
                <input className="avm-input" value={edit.d.address} maxLength={255} onChange={e => set('address', e.target.value)} placeholder="Enter branch address" />
              </div>
              <Field label={proofLabel} required error={errs.proof}>
                <DropBox
                  name={edit.d.proofName}
                  url={edit.d.proofUrl}
                  camera={{ title: intl ? 'Take bank letter photo' : 'Take cancelled cheque photo', subject: intl ? 'Bank letter' : 'Cancelled cheque', namePrefix: intl ? 'bank-letter' : 'cancelled-cheque' }}
                  onClear={() => setEdit(prev => prev ? { ...prev, d: { ...prev.d, proofName: '', proofUrl: '' } } : prev)}
                  hint="PDF, JPG or PNG"
                  placeholder={intl ? 'Upload bank letter' : 'Upload cancelled cheque'}
                  accept=".pdf,.jpg,.jpeg,.png"
                  invalid={!!errs.proof}
                  onPick={pickProof}
                />
              </Field>
            </div>
          </SubSection>
        </PopShell>
      )}

      <DeleteConfirmModal
        open={!!del}
        title="Delete Bank Details"
        itemName={del ? `${del.bankName} · ${del.account}` : undefined}
        subMessage={`This removes the bank account from this ${W.noun}.`}
        onClose={() => setDel(null)}
        onConfirm={() => { if (del) setRows(prev => prev.filter(r => r.id !== del.id)); setDel(null); }}
      />
    </div>
  );
}

/* ═════ Consignee mode — linked customers (prototype cnPick / cnLink / Same as Customer) ═════ */
const lcInitials = (n: string) => String(n || '?').split(/\s+/).filter(w => /\w/.test(w)).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';
const lcStatus = (c: LinkCust) => compliantOf(c.classification || '', riskOf(c.risk));
const LC_I = {
  users: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></>,
  truck: <><rect x="1" y="3" width="15" height="13" rx="1"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></>,
  copy:  <><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></>,
  link:  <><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></>,
  unlink:<><path d="M18.84 12.25l1.72-1.71a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M5.17 11.75l-1.71 1.71a5 5 0 0 0 7.07 7.07l1.71-1.71"/><line x1="8" y1="2" x2="8" y2="5"/><line x1="2" y1="8" x2="5" y2="8"/><line x1="16" y1="19" x2="16" y2="22"/><line x1="19" y1="16" x2="22" y2="16"/></>,
  cat:   <><path d="M3 9l1-5h16l1 5"/><path d="M3 9h18v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/></>,
  pin:   <><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></>,
  user:  <><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></>,
  x:     <><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></>,
  check: <polyline points="20 6 9 17 4 12"/>,
  chev:  <polyline points="6 9 12 15 18 9"/>,
  search:<><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></>,
  back:  <><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></>,
  next:  <><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></>,
  lock:  <><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></>,
  plus:  <><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></>,
};
const lcIc = (d: React.ReactNode, w = 14, sw = 2.2) => <svg width={w} height={w} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
function LcStatus({ c }: { c: LinkCust }) {
  const ok = lcStatus(c) === 'Compliant';
  return <span className={`acm-lc-st${ok ? '' : ' is-no'}`}><i />{ok ? 'Compliant' : 'Non Compliant'}</span>;
}
function LcMeta({ c }: { c: LinkCust }) {
  return (
    <span className="acm-lc-meta">
      <span>{lcIc(LC_I.cat, 11)}{c.type || '—'}</span><i />
      <span>{lcIc(LC_I.pin, 11)}{[c.state, c.country].filter(Boolean).join(', ') || '—'}</span><i />
      <span>{lcIc(LC_I.user, 11)}{c.contact || '—'}</span>
    </span>
  );
}

/* Multi-select of customers (same origin) — prototype cnx dropdown + selected preview. */
function CustomerMultiPick({ options, value, onChange, origin, loading, primaryTag = true }: {
  options: LinkCust[]; value: number[]; onChange: (v: number[]) => void; origin: Origin; loading?: boolean; primaryTag?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [pos, setPos] = useState<React.CSSProperties>({});
  const trigRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const byId = useMemo(() => new Map(options.map(c => [c.db_id, c])), [options]);
  const picked = value.map(id => byId.get(id)).filter((x): x is LinkCust => !!x);
  const ql = q.trim().toLowerCase();
  const list = options.filter(c => !ql || [c.name, c.id, c.type, c.state, c.country, c.contact].join(' ').toLowerCase().includes(ql));
  const allOn = list.length > 0 && list.every(c => value.includes(c.db_id));
  const toggle = (id: number) => onChange(value.includes(id) ? value.filter(x => x !== id) : [...value, id]);
  const place = () => {
    const r = trigRef.current?.getBoundingClientRect(); if (!r) return;
    const below = window.innerHeight - r.bottom - 16;
    const up = below < 300 && r.top > below;
    const room = (up ? r.top - 22 : below - 6) - 64;
    setPos({ left: r.left, width: r.width, ...(up ? { bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6 }), ['--lc-lh' as any]: `${Math.max(160, Math.min(340, room))}px` });
  };
  useEffect(() => {
    if (!open) return;
    place();
    const onDown = (e: MouseEvent) => { const t = e.target as Node; if (menuRef.current?.contains(t) || trigRef.current?.contains(t)) return; setOpen(false); };
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('resize', place);
    return () => { document.removeEventListener('mousedown', onDown, true); window.removeEventListener('resize', place); };
  }, [open]);
  const word = origin === 'international' ? 'international' : 'domestic';
  return (
    <>
      <button type="button" ref={trigRef} className={`acm-lc-trig${open ? ' is-open' : ''}`} onClick={() => { setQ(''); setOpen(o => !o); }} disabled={loading}>
        <span className="acm-lc-trig__v">
          {!picked.length
            ? <span className="acm-lc-ph">{loading ? 'Loading customers…' : `Select ${word} customers`}</span>
            : <>
                {picked.slice(0, 3).map(c => <span key={c.db_id} className="acm-lc-chip"><span className="acm-lc-av is-xs">{lcInitials(c.name)}</span>{c.name}</span>)}
                {picked.length > 3 && <span className="acm-lc-chip is-more">+{picked.length - 3} more</span>}
              </>}
        </span>
        <span className="acm-lc-chev">{lcIc(LC_I.chev, 14)}</span>
      </button>
      <div className={`acm-lc-prev${picked.length ? '' : ' is-empty'}`}>
        {!picked.length ? (
          <div className="acm-lc-empty">{lcIc(LC_I.users, 18)}<span>Select one or more customers to see their details here.</span></div>
        ) : (
          <>
            <div className="acm-lc-sel__hd"><b>{picked.length} customer{picked.length === 1 ? '' : 's'} selected</b><button type="button" className="acm-lc-clr" onClick={() => onChange([])}>Clear all</button></div>
            <div className="acm-lc-sel">
              {picked.map((c, i) => (
                <div key={c.db_id} className="acm-lc-row">
                  <span className="acm-lc-av is-sm">{lcInitials(c.name)}</span>
                  <div className="acm-lc-row__b">
                    <div className="acm-lc-row__t"><b>{c.name}</b><span className="acm-lc-code">{c.id}</span>{primaryTag && i === 0 && <span className="acm-lc-pri">Primary</span>}</div>
                    <LcMeta c={c} />
                  </div>
                  <LcStatus c={c} />
                  <button type="button" className="acm-lc-rm" aria-label="Remove" onClick={() => toggle(c.db_id)}>{lcIc(LC_I.x, 12)}</button>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
      {open && createPortal(
        <div ref={menuRef} className="acm-lc-menu" style={pos} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } }}>
          <div className="acm-lc-msearch">{lcIc(LC_I.search, 13)}<input autoFocus type="text" value={q} onChange={e => setQ(e.target.value)} placeholder="Search by name, code, category, country or contact…" /></div>
          <div className="acm-lc-mlist">
            {list.length ? (
              <>
                <div className="acm-lc-gh">{origin === 'international' ? 'International' : 'Domestic'} Customers<span>{list.length}</span>
                  <button type="button" className="acm-lc-all" onClick={() => { onChange(allOn ? value.filter(id => !list.some(c => c.db_id === id)) : [...value, ...list.map(c => c.db_id).filter(id => !value.includes(id))]); if (!allOn) setOpen(false); }}>{allOn ? 'Deselect all' : 'Select all'}</button>
                </div>
                {list.map(c => {
                  const on = value.includes(c.db_id);
                  return (
                    <button key={c.db_id} type="button" className={`acm-lc-opt${on ? ' is-on' : ''}`} onClick={() => toggle(c.db_id)}>
                      <span className="acm-lc-box">{lcIc(LC_I.check, 11, 3)}</span>
                      <span className="acm-lc-av">{lcInitials(c.name)}</span>
                      <span className="acm-lc-opt__b">
                        <span className="acm-lc-opt__t"><span className="acm-lc-code is-solid">{c.id}</span><b>{c.name}</b>{c.sameAsCount > 0 && <span className="acm-lc-used" title="Already the Same as Customer source of another consignee — can only be linked">{lcIc(LC_I.copy, 10)}Used for Consignee</span>}<span className={`acm-lc-otag${origin === 'international' ? ' is-intl' : ''}`}>{origin === 'international' ? 'International' : 'Domestic'}</span></span>
                        <LcMeta c={c} />
                      </span>
                      <LcStatus c={c} />
                    </button>
                  );
                })}
              </>
            ) : (
              <div className="acm-lc-mempty">{q ? `No customers match “${q}”` : `No ${word} customers available`}</div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

/* Add Consignee — step 1: choose the customers this consignee is mapped to (first = primary). */
function CustomerPickStep({ origin, options, loading, onBack, onCancel, onContinue }: {
  origin: Origin; options: LinkCust[]; loading: boolean; onBack: () => void; onCancel: () => void; onContinue: (ids: number[]) => void;
}) {
  const [sel, setSel] = useState<number[]>([]);
  const word = origin === 'international' ? 'international' : 'domestic';
  const avail = options.filter(c => isDomesticCountry(c.country) === (origin === 'domestic')).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <PopShell icon={lcIc(LC_I.truck, 20)} title="Add Consignee" sub={`Select the customers you want to map this ${word} consignee to`} onClose={onCancel}
      foot={<>
        <button type="button" className="acm-btn-mini-cancel" onClick={onBack}>{lcIc(LC_I.back, 13)} Back</button>
        <button type="button" className="acm-btn-save acm-doc-save" disabled={!sel.length} onClick={() => onContinue(sel)}>Continue {lcIc(LC_I.next, 13)}</button>
      </>}>
      <SubSection icon={lcIc(LC_I.users)} title="SELECT CUSTOMERS" sub={`Showing ${word} customers only · the consignee will be linked to every selected customer · the first one is the primary`}>
        <div className="acm-field avm-field">
          <span className="avm-field-label">Customers<span className="avm-req">*</span></span>
          <CustomerMultiPick options={avail} value={sel} onChange={setSel} origin={origin} loading={loading} />
        </div>
      </SubSection>
    </PopShell>
  );
}

const LC_PAGE = 5;const LC_USERS = <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>;const LC_BLDG = <><rect x="4" y="2" width="16" height="20" rx="2" /><line x1="9" y1="6" x2="9.01" y2="6" /><line x1="15" y1="6" x2="15.01" y2="6" /><line x1="9" y1="10" x2="9.01" y2="10" /><line x1="15" y1="10" x2="15.01" y2="10" /><line x1="9" y1="14" x2="9.01" y2="14" /><line x1="15" y1="14" x2="15.01" y2="14" /><path d="M10 22v-4h4v4" /></>;
/* Consignee header › Linked Customers — view, link more (same origin), unlink. Saved with the consignee. */
function LinkedCustomersPop({ origin, linked, all, sameAsId, consigneeCode, onLink, onUnlink, onAddNew, onClose }: {
  origin: Origin; linked: LinkCust[]; all: LinkCust[]; sameAsId: number | null; consigneeCode: string;
  onLink: (ids: number[]) => void; onUnlink: (id: number) => void; onAddNew: () => void; onClose: () => void;
}) {
  /* Link Customer → prototype flow: "How do you want to link?" (Add New / Link Existing) → Link Customers picker. */
  const [step, setStep] = useState<'choose' | 'link' | null>(null);
  const [choice, setChoice] = useState<'new' | 'link'>('new');
  const [sel, setSel] = useState<number[]>([]);
  const [q, setQ] = useState('');
  const word = origin === 'international' ? 'international' : 'domestic';
  const avail = all.filter(c => isDomesticCountry(c.country) === (origin === 'domestic') && !linked.some(l => l.db_id === c.db_id)).sort((a, b) => a.name.localeCompare(b.name));
  const ql = q.trim().toLowerCase();
  const rows = linked.filter(c => !ql || [c.id, c.name, c.type, c.classification, c.country, c.state, c.contact, c.segments.map(s => `${s.code ?? ''} ${s.name}`).join(' ')].join(' ').toLowerCase().includes(ql));
  const [page, setPage] = useState(1);
  const [listPop, setListPop] = useState<{ kind: 'seg' | 'contact'; code: string; name: string; segs: { name: string; code: string; reg: 'hi' | 'lo' | null }[]; contacts: PartyContact[] } | null>(null);
  const pages = Math.max(1, Math.ceil(rows.length / LC_PAGE));
  const pg = Math.min(page, pages);
  const slice = rows.slice((pg - 1) * LC_PAGE, pg * LC_PAGE);
  return (
    <>
      {/* Same pop-up as the Consignee list's Linked Customers (prototype cnlLinked). z 10000 = the form layer: it opens after the consignee form (so above it), and the Add New Customer form opens after it (so in front). */}
      <CmcShell wide z={10000} icon={LC_USERS} title="Linked Customers" sub={`Customers linked to this ${word} consignee`} onClose={onClose}
        footNote={<>Changes apply to <b className="cmc-chip">{consigneeCode}</b> · only {word} customers can be linked</>}
        footBtns={<>
          <button type="button" className="cmc-btn cmc-btn--g" onClick={onClose}>Cancel</button>
          <button type="button" className="cmc-btn cmc-btn--p" onClick={onClose}>{cic(CI.check)}Save Mapping</button>
        </>}>
        <div className="cmc-card">
          <div className="cmc-sec">
            <span className="cmc-sec__ico">{cic(LC_USERS)}</span>
            <div className="cmc-sec__t">
              <b>LINKED CUSTOMERS <span className="cmc-badge">{linked.length}</span></b>
              <small>Customers this consignee receives goods for</small>
            </div>
            <div className="cmc-q">
              {cic(CI.search, 14)}
              <input type="text" value={q} onChange={e => { setQ(e.target.value); setPage(1); }} placeholder="Search customer, code, segment or country..." />
              {q && <button type="button" className="cmc-q__x" aria-label="Clear search" onClick={() => { setQ(''); setPage(1); }}>{cic(CI.x, 12)}</button>}
            </div>
            <button type="button" className="cmc-addbtn" onClick={() => { setSel([]); setChoice('new'); setStep('choose'); }}>{cic(CI.plus, 13)}Link Customer</button>
          </div>
          <div className="cmc-tw">
            <table className="cmc-tbl" style={{ minWidth: 1370 }}>
              <colgroup>
                <col style={{ width: 52 }} /><col style={{ width: 96 }} /><col style={{ width: 240 }} />
                <col style={{ width: 190 }} /><col style={{ width: 160 }} /><col style={{ width: 210 }} /><col style={{ width: 220 }} />
                <col style={{ width: 130 }} /><col style={{ width: 72 }} />
              </colgroup>
              <thead><tr>
                <th>Sr. No</th><th>Customer Code</th><th className="is-l">Customer</th><th>Customer Segment</th>
                <th>Classification &amp; Flags</th><th className="is-l">Location</th><th className="is-l">Contact Person</th><th>Compliant Status</th><th>Action</th>
              </tr></thead>
              <tbody>
                {linked.length === 0 ? (
                  <tr><td colSpan={9}><div className="cmc-none">No customers linked to this consignee yet — use <b>Link Customer</b> to link one.</div></td></tr>
                ) : rows.length === 0 ? (
                  <tr><td colSpan={9}><div className="cmc-none">No linked customer matches “{q}”</div></td></tr>
                ) : slice.map((c, i) => {
                  const segs = c.segments;
                  const seg = segs[0];
                  const fk = c.classification ? flagKind(c.classification) : null;
                  const isSrc = sameAsId === c.db_id;
                  const only = linked.length === 1;
                  const lock = isSrc ? 'This customer is the Same as Customer source — turn Same as Customer off first' : only ? 'A consignee must stay linked to at least one customer' : '';
                  const india = isDomesticCountry(c.country);
                  const iso = String(c.raw?.country_iso ?? '');
                  const cs = contactsOf(c.raw ?? {});
                  const ok = lcStatus(c) === 'Compliant';
                  return (
                    <tr key={c.db_id}>
                      <td><span className="cmc-sr">{(pg - 1) * LC_PAGE + i + 1}</span></td>
                      <td><span className="cmc-idcell"><span className="cmc-idpill">{c.id}</span><span className="cmc-iddate">{dmy(parseDate(c.raw?.created_at ?? c.raw?.createdAt) ?? dummyCreated(c.id))}</span></span></td>
                      <td className="is-l">
                        <div className="cmc-name">
                          <span className="cmc-name__ico">{cic(LC_BLDG, 15)}</span>
                          <div className="cmc-name__t">
                            <b title={c.name}>{c.name || '—'}</b>
                            {c.type && <span className="cmc-type"><i />{c.type}</span>}
                            {(c.state || c.country) && <span className="cmc-name__loc">{cic(CI.pin, 11)}{[c.state, c.country].filter(Boolean).join(', ')}</span>}
                            {isSrc && <span className="cmc-used" title={`Used as the Same as Customer source for ${consigneeCode}`}>{cic(CI.copy, 10)}Used for Consignee – {consigneeCode}</span>}
                            {!isSrc && c.sameAsCount > 0 && <span className="cmc-used" title="Already the Same as Customer source of another consignee">{cic(CI.copy, 10)}Used for another consignee{c.sameAsCount > 1 ? ` +${c.sameAsCount - 1}` : ''}</span>}
                          </div>
                        </div>
                      </td>
                      <td>
                        {!seg ? <span className="cmc-nomap">—</span> : (
                          <div className="cmc-seg">
                            <div className="cmc-segc">
                              <span className="cmc-segc__b" title={seg.name}>{seg.name}</span>
                              {seg.code && <b className="cmc-segc__id">{seg.code}</b>}
                              {seg.regulatory_status != null && seg.regulatory_status !== '' && (
                                <span className={`cmc-reg ${isHighReg(seg.regulatory_status) ? 'is-hi' : 'is-lo'}`}><i />{isHighReg(seg.regulatory_status) ? 'High' : 'Low'} Regulatory</span>
                              )}
                            </div>
                            {segs.length > 1 && (
                              <Tooltip label={segs.map(s => (s.code ? `${s.code}: ${s.name}` : s.name)).join(', ')}>
                                <button type="button" className="cmc-more" onClick={() => setListPop({ kind: 'seg', code: c.id, name: c.name, segs: segs.map(s => ({ name: s.name, code: s.code ?? '', reg: s.regulatory_status ? (isHighReg(s.regulatory_status) ? 'hi' as const : 'lo' as const) : null })), contacts: [] })}>+{segs.length - 1} more</button>
                              </Tooltip>
                            )}
                          </div>
                        )}
                      </td>
                      <td>{fk
                        ? <span className={`cmc-flag cmc-flag--${fk}`}>{cic(FLAG_ICON[fk], 11)}{c.classification}</span>
                        : <span className="cmc-nomap">—</span>}</td>
                      <td className="is-l">
                        <div className="cmc-loc">
                          <span className="cmc-loc__ico">{cic(india ? CI.pin : CI.globe, 15)}</span>
                          <div className="cmc-loc__b">
                            <div className="cmc-loc__top"><b>{india ? (c.city || c.state || '—') : (c.country || '—')}</b>{iso && !india && <span className="cmc-loc__cc">{iso}</span>}</div>
                            <div className="cmc-loc__row">
                              <span>{india ? `${c.state || '—'}, India` : (c.state || c.city || '—')}</span>
                              {c.pin && <><i /><span><em>{india ? 'PIN' : 'ZIP'}</em>{c.pin}</span></>}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="is-l">
                        <div className="cmc-contact">
                          <b><span className="cmc-contact__n" title={c.contact}>{c.contact || '—'}</span>{cs.length > 1 && (
                            <Tooltip label={`View all ${cs.length} contacts`}>
                              <button type="button" className="cul-contact-more" onClick={() => setListPop({ kind: 'contact', code: c.id, name: c.name, segs: [], contacts: cs })}>+{cs.length - 1}</button>
                            </Tooltip>
                          )}</b>
                          {c.phone && <span className={c.raw?.whatsapp === 'Yes' ? 'is-wa' : ''}>{cic(CI.phone, 11)}{c.phone}</span>}
                          {c.email && <span>{cic(CI.mail, 11)}<a href={`mailto:${c.email}`} title={c.email}>{c.email}</a></span>}
                        </div>
                      </td>
                      <td><span className={`cmc-st${ok ? '' : ' is-no'}`}><i />{ok ? 'Compliant' : 'Non Compliant'}</span></td>
                      <td>
                        <div className="cmc-acts">
                          <Tooltip label={lock || 'Unlink Customer'}>
                            <span><button type="button" className="cmc-act" aria-label="Unlink Customer" disabled={!!lock} onClick={() => onUnlink(c.db_id)}>{cic(CI.unlink, 15)}</button></span>
                          </Tooltip>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {linked.length > 0 && (
            <div className="cmc-foot">
              <span className="cmc-pg-info">
                {rows.length ? <>Showing <b>{(pg - 1) * LC_PAGE + 1}–{Math.min(pg * LC_PAGE, rows.length)}</b> of <b>{rows.length}</b> customer{rows.length === 1 ? '' : 's'}</> : <>Showing <b>0</b> of <b>0</b> customers</>}
              </span>
              <div className="cmc-pg-ctrls">
                <button type="button" className="cmc-pg-btn" disabled={pg === 1} onClick={() => setPage(pg - 1)}>Prev</button>
                {Array.from({ length: pages }, (_, k) => k + 1).map(n => (
                  <button key={n} type="button" className={`cmc-pg-num${n === pg ? ' is-active' : ''}`} onClick={() => setPage(n)}>{n}</button>
                ))}
                <button type="button" className="cmc-pg-btn" disabled={pg === pages} onClick={() => setPage(pg + 1)}>Next</button>
              </div>
            </div>
          )}
        </div>
      </CmcShell>
      {listPop && createPortal(
        <PartyListModal kind={listPop.kind} who="Customer" code={listPop.code} name={listPop.name} domestic={origin === 'domestic'} segs={listPop.segs} contacts={listPop.contacts} onClose={() => setListPop(null)} />,
        document.body,
      )}
      {/* Rendered on document.body so they open above the Linked Customers pop-up (also on body), not behind it. */}
      {step && createPortal(<>
      {step === 'choose' && (
        <PopShell z={10010} icon={lcIc(LC_I.users, 20)} title="Link Customer" sub={<>{consigneeCode} · add a new customer or link existing ones</>} onClose={() => setStep(null)}
          note="Customers are linked to consignees of the same origin"
          foot={<>
            <button type="button" className="acm-btn-mini-cancel" onClick={() => setStep(null)}>{lcIc(LC_I.back, 13)} Back</button>
            <button type="button" className="acm-btn-save acm-doc-save" onClick={() => {
              if (choice === 'link') { setStep('link'); return; }
              setStep(null); onAddNew();
            }}>Continue {lcIc(LC_I.next, 13)}</button>
          </>}>
          <SubSection icon={lcIc(LC_I.users)} title="HOW DO YOU WANT TO LINK?" sub="Choose how the customer for this consignee should be added">
            <div className="acm-mapc-grid">
              {([
                { k: 'new' as const, ico: LC_I.plus, t: 'Add New Customer', tag: 'Create', dis: false,
                  d: `Create a new ${word} customer — it is linked to this consignee as soon as it is saved.`,
                  pts: ['Full customer form · stage 1 & 2', 'Linked to this consignee on save', 'Saved to the customer master'] },
                { k: 'link' as const, ico: LC_I.link, t: 'Link Existing Customers', tag: 'Link', dis: avail.length === 0,
                  d: `Pick one or more existing ${word} customers and link them to this consignee.`,
                  pts: ['Multi-select from the customer master', `Only ${word} customers not yet linked`, `${avail.length} customer${avail.length === 1 ? '' : 's'} available`] },
              ]).map(c => (
                <button key={c.k} type="button" disabled={c.dis} className={`acm-mapc${choice === c.k ? ' is-on' : ''}${c.dis ? ' is-dis' : ''}`} onClick={() => setChoice(c.k)}>
                  <span className="acm-mapc__top"><span className="acm-mapc__ico">{lcIc(c.ico, 18)}</span><span className="acm-mapc__tag">{c.tag}</span><span className="acm-mapc__radio"><i /></span></span>
                  <b>{c.t}</b><small>{c.d}</small>
                  <span className="acm-mapc__pts">{c.pts.map(p => <span key={p}>{lcIc(LC_I.check, 10, 3)}{p}</span>)}</span>
                </button>
              ))}
            </div>
          </SubSection>
        </PopShell>
      )}
      {step === 'link' && (
        <PopShell z={10010} icon={lcIc(LC_I.link, 20)} title="Link Customers" sub={`Link one or more ${word} customers to this consignee`} onClose={() => setStep(null)}
          foot={<>
            <button type="button" className="acm-btn-mini-cancel" onClick={() => setStep('choose')}>{lcIc(LC_I.back, 13)} Back</button>
            <button type="button" className="acm-btn-save acm-doc-save" disabled={!sel.length} onClick={() => { onLink(sel); setSel([]); setStep(null); }}>
              {lcIc(LC_I.link, 13)} {sel.length > 1 ? `Link ${sel.length} Customers` : 'Link Customer'}
            </button>
          </>}>
          <SubSection icon={lcIc(LC_I.users)} title="SELECT CUSTOMER" sub={`${avail.length} ${word} customer${avail.length === 1 ? '' : 's'} available · already linked customers are hidden`}>
            <div className="acm-field avm-field">
              <span className="avm-field-label">Customers<span className="avm-req">*</span></span>
              <CustomerMultiPick options={avail} value={sel} onChange={setSel} origin={origin} primaryTag={false} />
            </div>
          </SubSection>
        </PopShell>
      )}
      </>, document.body)}
    </>
  );
}

/* Consignee header › Same as Customer — copy a linked customer's details + addresses / contacts. */
function SameAsPop({ linked, sameAsId, ownSourceId, busy, onApply, onTurnOff, onManage, onClose }: {
  linked: LinkCust[]; sameAsId: number | null; ownSourceId: number | null; busy: boolean;
  onApply: (id: number) => void; onTurnOff: () => void; onManage: () => void; onClose: () => void;
}) {
  const usedElsewhere = (c: LinkCust) => c.sameAsCount > 0 && c.db_id !== ownSourceId;
  const free = linked.filter(c => !usedElsewhere(c));
  const [pick, setPick] = useState<number | null>(sameAsId ?? (free.length === 1 ? free[0].db_id : null));
  return (
    <PopShell icon={lcIc(LC_I.copy, 20)} title="Same as Customer" sub="Copy a linked customer's details into this consignee" onClose={onClose} busy={busy}
      note={<>Only linked customers are listed · <a href="#" onClick={e => { e.preventDefault(); onManage(); }}>Manage linked customers</a></>}
      foot={<>
        {sameAsId && <button type="button" className="acm-btn-mini-cancel" onClick={onTurnOff} disabled={busy}>Turn off</button>}
        <button type="button" className="acm-btn-mini-cancel" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="acm-btn-save acm-doc-save" disabled={!pick || busy} onClick={() => pick && onApply(pick)}>{lcIc(LC_I.copy, 13)} {busy ? 'Copying…' : 'Apply Customer Details'}</button>
      </>}>
      <SubSection icon={lcIc(LC_I.copy)} title="SELECT LINKED CUSTOMER" sub="Choose whose details should be copied into this consignee">
        {!linked.length && <div className="acm-lc-none">No customers are linked to this consignee yet. <a href="#" onClick={e => { e.preventDefault(); onManage(); }}>Link a customer</a> first.</div>}
        {linked.length > 0 && !free.length && (
          <div className="acm-lc-usedall">{IC_INFO}<span>Every linked customer has already been used to create another consignee. They stay linked to this consignee, but their details can't be copied — fill the consignee details manually or link another customer.</span></div>
        )}
        <div className="acm-lc-same-list">
          {linked.map(c => {
            const used = usedElsewhere(c);
            const on = !used && pick === c.db_id;
            const card = (
              <button key={c.db_id} type="button" disabled={used} className={`acm-lc-sc${on ? ' is-on' : ''}${used ? ' is-used' : ''}`} onClick={() => setPick(c.db_id)}>
                <span className="acm-lc-radio">{used ? lcIc(LC_I.lock, 11) : <i />}</span>
                <span className="acm-lc-av">{lcInitials(c.name)}</span>
                <span className="acm-lc-opt__b">
                  <span className="acm-lc-opt__t"><b>{c.name}</b><span className="acm-lc-code">{c.id}</span>{used && <span className="acm-lc-linkonly">Link only</span>}{sameAsId === c.db_id && <span className="acm-lc-same">Current source</span>}</span>
                  <LcMeta c={c} />
                </span>
                <LcStatus c={c} />
              </button>
            );
            return used ? <Tooltip key={c.db_id} label="Already used as the Same as Customer source of another consignee — link only">{card}</Tooltip> : card;
          })}
        </div>
        <div className="acm-lc-will">
          <b>{IC_INFO}What will be copied</b>
          <span><em className="is-ok">{lcIc(LC_I.check, 11)}Copied</em>All text fields, addresses &amp; contact persons.</span>
          <span><em className="is-no">{lcIc(LC_I.x, 11)}Not copied</em>Attachments — upload them for this consignee.</span>
          <span className="acm-lc-will__n">Existing consignee values will be replaced and stay editable.</span>
        </div>
      </SubSection>
    </PopShell>
  );
}

function Stepper({ stage, maxStage, onGoto, complete }: { stage: Stage; maxStage: Stage; onGoto: (s: Stage) => void; complete: [boolean, boolean, boolean] }) {
  const W = usePartyWords();
  const steps = [
    { n:1 as Stage, title:`${W.Noun} Legal Identity`, sub:'Company, GST, PAN & contact',
      icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg> },
    { n:2 as Stage, title:'Standard Documentation', sub:'Due diligence, KYC, licence & bank',
      icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg> },
  ];
  const CHECK_BADGE = <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>;
  const CHECK_NUM = <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5"><polyline points="20 6 9 17 4 12"/></svg>;

  return (
    <div className="acm-stepper">
      {steps.map((s, i) => {
        const visited = s.n <= maxStage;
        const isActive = s.n === stage;
        const isDone = !isActive && visited && complete[s.n - 1];
        const cls = isActive
          ? 'acm-step-active'
          : isDone
            ? 'acm-step-done'
            : visited
              ? 'acm-step-incomplete'
              : 'acm-step-pending';
        const showCheck = isDone;
        return (
          <Fragment key={s.n}>
            <div className={`acm-step ${cls}`} onClick={() => onGoto(s.n)}>
              <div className="acm-step-badge-wrap">
                <div className="acm-step-badge">{showCheck ? CHECK_BADGE : s.icon}</div>
                <div className="acm-step-num">{showCheck ? CHECK_NUM : s.n}</div>
              </div>
              <div className="acm-step-text">
                <div className="acm-step-title">{s.title}</div>
                <div className="acm-step-sub">{s.sub}</div>
              </div>
              {isActive && <span className="acm-step-pill acm-step-pill-active">In Progress</span>}
              {isDone && <span className="acm-step-pill acm-step-pill-done">Completed</span>}
            </div>
            {i < steps.length - 1 && (
              <div className="acm-step-connector"><div className="acm-connector-line" data-done={s.n < maxStage ? '1' : '0'} /></div>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}


function Stage2Shimmer() {
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        <Shimmer height={46} width={460} radius={11} />
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 12 }}>
        <Shimmer height={36} width="60%" radius={8} />
        <Shimmer height={36} width={170} radius={8} />
      </div>
      <div style={{ border: '1px solid var(--vz-border-color)', borderRadius: 10, overflow: 'hidden' }}>
        <div style={{ padding: '12px 14px', background: 'rgba(8,145,178,0.04)' }}>
          <Shimmer height={11} width="40%" radius={4} />
        </div>
        {[0, 1, 2].map((i) => (
          <div key={i} style={{ display: 'flex', gap: 14, padding: '14px', borderTop: '1px solid var(--vz-border-color)' }}>
            <Shimmer height={14} width={28} radius={4} />
            <Shimmer height={14} width="22%" radius={4} />
            <Shimmer height={14} width="18%" radius={4} />
            <Shimmer height={14} width="18%" radius={4} />
            <Shimmer height={14} width="14%" radius={4} />
            <Shimmer height={14} width={70} radius={4} />
          </div>
        ))}
      </div>
    </div>
  );
}


/* Customer Segment · multi-select — prototype "sfseg" dropdown: ID chip + name + regulatory pill,
   search, "N selected" footer with Clear / Done. The panel portals to <body> so it is never clipped. */
type SegOpt = { value: string; code: string; name: string; high: boolean; disabled?: string };
function SegmentMultiSelect({ value, options, invalid, onChange, disabled = false, disabledHint }: {
  value: string[]; options: SegOpt[]; invalid?: boolean; onChange: (v: string[]) => void; disabled?: boolean; disabledHint?: string;
}) {
  const trigRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [pos, setPos] = useState<React.CSSProperties>({});
  const byVal = useMemo(() => new Map(options.map(o => [o.value, o])), [options]);
  const sel = value.filter(v => byVal.has(v));

  const place = useCallback(() => {
    const r = trigRef.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom;
    const up = below < 340 && r.top > below;
    setPos({ left: r.left, width: Math.max(r.width, 420), ...(up ? { bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6 }) });
  }, []);
  useLayoutEffect(() => { if (open) place(); }, [open, place]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || trigRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onMove = () => place();
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open, place]);

  const qq = q.trim().toLowerCase();
  const list = options.filter(o => !qq || `${o.code} ${o.name}`.toLowerCase().includes(qq));
  const toggle = (v: string) => onChange(sel.includes(v) ? sel.filter(x => x !== v) : [...sel, v]);
  const CK = <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>;

  return (
    <div className={`acm-sfseg${open ? ' is-open' : ''}${invalid ? ' is-invalid' : ''}`}>
      <button type="button" ref={trigRef} className="acm-sfseg__trig" disabled={disabled} title={disabled ? disabledHint : undefined} onClick={() => { if (disabled) return; setQ(''); setOpen(o => !o); }} aria-haspopup="listbox" aria-expanded={open}>
        <span className="acm-sfseg__val">
          {sel.length === 0
            ? <span className="acm-sfseg__ph">Select Segment</span>
            : <>
                {sel.slice(0, 2).map(v => { const o = byVal.get(v)!; return (
                  <span key={v} className="acm-sfseg__tag" title={`${o.code}: ${o.name}`}>{o.code && <b>{o.code}</b>}<span>{o.name}</span></span>
                ); })}
                {sel.length > 2 && <span className="acm-sfseg__more">+{sel.length - 2}</span>}
              </>}
        </span>
      </button>
      {open && createPortal(
        <div ref={panelRef} className="acm-sfseg-panel" style={pos} role="listbox" aria-multiselectable="true"
          onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); trigRef.current?.focus(); } }}>
          <div className="acm-sfseg-search">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            <input autoFocus type="text" value={q} onChange={e => setQ(e.target.value)} placeholder="Search segment ID or name" />
          </div>
          <div className="acm-sfseg-list">
            {list.length === 0 && <div className="acm-sfseg-empty">No segments match</div>}
            {list.map(o => {
              const on = sel.includes(o.value);
              const blocked = !!o.disabled && !on;
              const row = (
                <button key={o.value} type="button" role="option" aria-selected={on} aria-disabled={blocked || undefined}
                  className={`acm-sfseg-opt${on ? ' is-on' : ''}${blocked ? ' is-disabled' : ''}`}
                  onClick={() => { if (!blocked) toggle(o.value); }}>
                  <span className="acm-sfseg-box">{CK}</span>
                  {o.code && <span className="acm-sfseg-chip">{o.code}</span>}
                  <span className="acm-sfseg-opt__t">{o.name}</span>
                  <span className={`acm-sfseg-reg ${o.high ? 'is-hi' : 'is-lo'}`}>{o.high ? 'High' : 'Low'} Regulatory</span>
                </button>
              );
              return blocked ? <Tooltip key={o.value} label={o.disabled}>{row}</Tooltip> : row;
            })}
          </div>
          <div className="acm-sfseg-ft">
            <span>{sel.length} selected</span>
            <button type="button" className="acm-sfseg-ft__clr" onClick={() => onChange([])}>Clear</button>
            <button type="button" className="acm-sfseg-ft__done" onClick={() => setOpen(false)}>Done</button>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

function Stage1Identification({ domestic, isEdit, form, setF, masters, errors, clearErr, validateField, guardSegmentRemove, currentCustomerId, unruledSegments = [], segTypesById, onGstGate }:
  { domestic: boolean; isEdit: boolean;
    form: any; setF: (k: any, v: any) => void; masters: MasterLists; errors: Record<string, string>; clearErr: (k: string) => void; validateField: (k: string, nextForm: any) => void; guardSegmentRemove: (prev: string[], next: string[]) => string[];
    currentCustomerId?: number | null;
    unruledSegments?: string[];
    segTypesById: Map<string, Set<SegDocType>>;
    onGstGate?: (g: { status: string; takenBy: string | null }) => void }) {
  const W = usePartyWords();
  const set = (k: string, v: any) => {
    setF(k as any, v);
    validateField(k, { ...form, [k]: v });
  };

  const [gstStatus, setGstStatus] = useState<'idle' | 'checking' | 'valid' | 'invalid' | 'taken'>('idle');
  const [gstTakenBy, setGstTakenBy] = useState<string | null>(null);
  const gstRaw = (form.coGstNumber ?? '').trim();
  const gstApplicable = domestic;
  useEffect(() => {
    if (!gstApplicable || !gstRaw) { setGstStatus('idle'); setGstTakenBy(null); return; }
    setGstStatus('checking');
    setGstTakenBy(null);
    let cancelled = false;
    const t = window.setTimeout(() => {
      validateField('coGstNumber', { ...form, coGstNumber: gstRaw });
      if (gstNumberError(gstRaw, form.stateCode)) { setGstStatus('invalid'); return; }
      if (W.isCons) { setGstStatus('valid'); return; } // GST uniqueness is a customer rule
      api.get('/customers/gst-available', {
        params: { gst_number: gstRaw, ignore_id: currentCustomerId ?? undefined },
      })
        .then(r => {
          if (cancelled) return;
          const d = r.data?.data ?? r.data ?? {};
          if (d.available === false) { setGstTakenBy(d.taken_by ?? null); setGstStatus('taken'); }
          else setGstStatus('valid');
        })
        .catch(() => { if (!cancelled) setGstStatus('valid'); });
    }, 500);
    return () => { cancelled = true; window.clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gstRaw, gstApplicable, form.stateCode]);

  const gstStateMismatch = useMemo(
    () => (gstApplicable && GSTIN_RE.test(gstRaw))
      ? gstNumberError(gstRaw, form.stateCode) ?? null
      : null,
    [gstApplicable, gstRaw, form.stateCode],
  );

  useEffect(() => { onGstGate?.({ status: gstStatus, takenBy: gstTakenBy }); }, [gstStatus, gstTakenBy, onGstGate]);

  return (
    <div className="acm-section acm-section-purple">
      <div className="acm-section-head">
        <div className="acm-section-icon"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg></div>
        <div>
          <span className="acm-section-title">BASIC {W.NOUN} DETAILS</span>
          <span className="acm-section-sub">{W.Noun} identity, segment, and risk classification</span>
        </div>
      </div>
      <div className="acm-section-body">
        <div className="acm-g4">
          <Field label="Company Name" required error={errors.coName} fieldKey="coName"><input className={`avm-input${errors.coName ? ' acm-input-error' : ''}`} value={form.coName} maxLength={30} onChange={e => set('coName', e.target.value.slice(0, 30))} placeholder="e.g. ABC Logistics" /></Field>
          <Field label="Company Legal Name" required error={errors.coLegal} fieldKey="coLegal"><input className={`avm-input${errors.coLegal ? ' acm-input-error' : ''}`} value={form.coLegal} onChange={e => set('coLegal', e.target.value)} placeholder="ABC Logistics Pvt Ltd" /></Field>
          <Field label="Company Website" error={errors.coWeb} fieldKey="coWeb"><input className={`avm-input${errors.coWeb ? ' acm-input-error' : ''}`} value={form.coWeb} onChange={e => set('coWeb', e.target.value)} placeholder="https://abclogistics.com" /></Field>
          <Field label={`${W.Noun} Category`} error={errors.coType} fieldKey="coType">
            <MasterSelect value={form.coType} options={optsWith(masters.customerTypes, form.coType)} placeholder="Select category" invalid={!!errors.coType} allowDeselect onChange={v => set('coType', v)} />
          </Field>

          <Field label={`${W.Noun} Segment`} tag={<span className="acm-multi-pill">Multi-select</span>} required error={errors.coSeg} fieldKey="coSeg">
            <SegmentMultiSelect
              value={form.coSeg ?? []}
              invalid={!!errors.coSeg}
              options={[...masters.segments]
                .sort((a, b) => (a.code ?? '').localeCompare(b.code ?? '', undefined, { numeric: true }))
                .map(o => {
                  const id = String(o.id);
                  const t = segTypesById.get(id);
                  const want: SegDocType = domestic ? 'domestic' : 'international';
                  const disabled = unruledSegments.includes(id)
                    ? 'No document rule defined in the Document Control Panel yet'
                    : (t && t.size > 0 && !t.has(want))
                      ? `No ${domestic ? 'Domestic' : 'International'} rule — not available for a ${domestic ? 'domestic' : 'international'} customer`
                      : undefined;
                  return { value: id, code: o.code ?? '', name: o.name, high: String(o.regulatory_status ?? '').toLowerCase().startsWith('high'), disabled };
                })}
              onChange={vs => set('coSeg', guardSegmentRemove(form.coSeg ?? [], vs))}
            />
          </Field>
          <Field label="Classification & Flags" error={errors.coClass} fieldKey="coClass">
            <MasterSelect value={form.coClass} options={optsWith(masters.classifications, form.coClass)} placeholder="Select classification" invalid={!!errors.coClass} allowDeselect onChange={v => set('coClass', v)} />
          </Field>
          <Field label="Risk Level" required error={errors.coRisk} fieldKey="coRisk">
            <MasterSelect value={form.coRisk} options={optsWith(masters.riskLevels, form.coRisk)} placeholder="Select risk level" invalid={!!errors.coRisk} onChange={v => set('coRisk', v)} />
          </Field>
          {domestic ? (
            <Field label="GST Number" required error={errors.coGstNumber} fieldKey="coGstNumber">
              <input
                className={`avm-input ${errors.coGstNumber || gstStateMismatch || gstStatus === 'taken' ? 'acm-input-error' : ''} ${gstStatus === 'valid' && !gstStateMismatch ? 'acm-input-ok' : ''}`}
                placeholder="e.g. 27AAAAA0000A1Z5"
                maxLength={15}
                value={form.coGstNumber ?? ''}
                onChange={e => { setF('coGstNumber', e.target.value.toUpperCase().replace(/\s+/g, '')); clearErr('coGstNumber'); }}
              />
              {gstStatus === 'checking' && !gstStateMismatch && (
                <div className="acm-gst-hint acm-gst-checking">Checking GST Number…</div>
              )}
              {gstStatus === 'valid' && !gstStateMismatch && (
                <div className="acm-gst-hint acm-gst-ok">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><polyline points="20 6 9 17 4 12"/></svg>
                  GST Number is valid
                </div>
              )}
              {gstStateMismatch && !errors.coGstNumber && (
                <div className="acm-gst-hint acm-gst-taken">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                  {gstStateMismatch}
                </div>
              )}
              {gstStatus === 'taken' && (
                <div className="acm-gst-hint acm-gst-taken">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                  {gstTakenBy ? `Already used by ${gstTakenBy}` : 'This GST Number is already taken'}
                </div>
              )}
            </Field>
          ) : (
            <Field label="Tax Identification Number (TIN)" required={!isEdit} error={errors.coTin} fieldKey="coTin">
              <input
                className={`avm-input${errors.coTin ? ' acm-input-error' : ''}`}
                placeholder="e.g. GB123456789"
                maxLength={32}
                value={form.coTin ?? ''}
                onChange={e => set('coTin', e.target.value.toUpperCase())}
              />
            </Field>
          )}
        </div>
      </div>
    </div>
  );
}

const initialsOf = (n: string) => String(n || '?').split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';

/* Address & Contact Person Details — every address (row 1 = primary) is added and edited through the popup. */
function Stage1AddressContacts({ rows, error, onAdd, onEdit, onDel }:
  { rows: LocationRow[]; error?: string;
    onAdd: () => void;
    onEdit: (id: string) => void;
    onDel: (id: string) => void;
  }) {
  const W = usePartyWords();
  const IC_PH = <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>;
  const IC_ML = <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>;
  return (
    <div className={`acm-section acm-section-purple acm-sec-stack${error ? ' acm-section-err' : ''}`} data-field="addresses">
      <div className="acm-section-head">
        <div className="acm-section-head-row" style={{ width: '100%' }}>
          <div className="acm-section-icon"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/></svg></div>
          <div>
            <span className="acm-section-title">ADDRESS &amp; CONTACT PERSON DETAILS {rows.length > 0 && <span className="acm-count-pill">{rows.length}</span>}</span>
            <span className="acm-section-sub">Points of contact for this {W.noun}</span>
          </div>
          <button type="button" className="acm-add-pill" onClick={onAdd}>
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
            Add Contact Person
          </button>
        </div>
      </div>
      {error && <div className="acm-addr-err" role="alert"><i className="ri-error-warning-line" /> {error}</div>}
      <div className="acm-section-body acm-section-body-table">
        {rows.length === 0 ? (
          <div className="acm-empty-card">
            <div className="acm-empty-card__ico"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg></div>
            <div className="acm-empty-card__t">No addresses or contact persons added yet</div>
            <div className="acm-empty-card__s">Use <b>Add Contact Person</b> to add an address and point of contact for this {W.noun}.</div>
          </div>
        ) : (
          <div className="acm-table-wrap dt-root hr-dt" data-accent="teal">
            <table className="acm-table dt-table acm-cua-tbl">
              <thead>
                <tr>
                  <th>Sr. No</th><th className="is-l">Address</th><th className="is-l">Contact Person</th>
                  <th>Contact Details</th><th>WhatsApp</th><th>Attachment</th><th>Action</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((l, i) => {
                  const cityState = [l.city, l.state].filter((x, j, a) => x && a.indexOf(x) === j).join(', ');
                  return (
                    <tr key={l.id}>
                      <td><span className="dt-serial">{i + 1}</span></td>
                      <td className="is-l">
                        <div className="acm-cua-ad">
                          <span className="acm-cua-ad__ico">{IC_PIN}</span>
                          <div className="acm-cua-ad__b">
                            <span className="acm-cua-ad__type">{l.type || 'Address'}</span>
                            <b className="acm-cua-ad__l" title={l.line}>{l.line || '—'}</b>
                            <div className="acm-cua-ad__meta">
                              <span>{cityState || '—'}</span><i /><span>{l.country || '—'}</span>
                              {l.pin && <><i /><span className="acm-cua-zip">{isDomesticCountry(l.country) ? 'PIN' : 'ZIP'} {l.pin}</span></>}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="is-l">
                        <div className="acm-cua-cp">
                          <span className="acm-cua-av">{initialsOf(l.cpName)}</span>
                          <div><b>{l.cpName || '—'}</b><small>{l.cpDesignation || '—'}</small></div>
                        </div>
                      </td>
                      <td>
                        <div className="acm-cua-cd">
                          <span>{IC_PH}{l.cpContact || '—'}</span>
                          <span>{IC_ML}{l.cpEmail || '—'}</span>
                        </div>
                      </td>
                      <td>{l.cpWhatsapp === 'yes'
                        ? <span className="acm-wa-pill is-on"><i />Yes</span>
                        : <span className="acm-wa-pill"><i />No</span>}</td>
                      <td>{l.cardName
                        ? (
                          <span className="acm-cua-file" title={l.cardName}>
                            {IC_FILE}<span className="acm-cua-file__n">{l.cardName}</span>
                            {l.cardUrl && (
                              <>
                                <Tooltip label={`View ${l.cardName}`}><button type="button" className="acm-cua-file__b" aria-label="View" onClick={() => window.open(l.cardUrl, '_blank', 'noopener')}><i className="ri-eye-line" /></button></Tooltip>
                                <Tooltip label={`Download ${l.cardName}`}><a className="acm-cua-file__b" aria-label="Download" href={l.cardUrl} download={l.cardName}><i className="ri-download-2-line" /></a></Tooltip>
                              </>
                            )}
                          </span>
                        )
                        : <span className="acm-cua-nofile">Not attached</span>}</td>
                      <td>
                        <div className="acm-row-actions">
                          <Tooltip label="Edit">
                            <button type="button" className="acm-row-btn" aria-label="Edit" onClick={() => onEdit(l.id)}>
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>
                            </button>
                          </Tooltip>
                          <Tooltip label="Remove">
                            <button type="button" className="acm-row-btn acm-row-btn-del" aria-label="Delete" onClick={() => onDel(l.id)}>
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /></svg>
                            </button>
                          </Tooltip>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}


type SegRefUploadEntry = {
  file: File | null; url: string; name: string;
  issueDate?: string | null; expiryDate?: string | null;
};

/* ═════ Stage 2 document tables — prototype sf-doc-table cells ═════ */
const s2Pad = (n: number) => String(n).padStart(2, '0');
/* dd/mm/yyyy for an ISO date; anything else is shown as stored. */
const s2Dmy = (v?: string | null) => {
  const m = String(v ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(v ?? '');
};
/* MM/YYYY from an ISO, dd/mm/yyyy or mm/yyyy date — null when the value is not a date. */
const s2MonthYear = (v?: string | null): string | null => {
  const t = String(v ?? '').trim();
  let m = t.match(/^(\d{4})-(\d{2})(?:-\d{2})?/);
  if (m) return `${m[2]}/${m[1]}`;
  m = t.match(/^\d{1,2}[/-](\d{1,2})[/-](\d{4})$/);
  if (m) return `${m[1].padStart(2, '0')}/${m[2]}`;
  m = t.match(/^(\d{1,2})[/-](\d{4})$/);
  if (m) return `${m[1].padStart(2, '0')}/${m[2]}`;
  return null;
};
const S2_I = {
  up:    <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></>,
  dl:    <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></>,
  eye:   <><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></>,
  re:    <><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></>,
  edit:  <><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/></>,
  del:   <><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></>,
  doc:   <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></>,
  cal:   <><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></>,
  check: <polyline points="20 6 9 17 4 12"/>,
  x:     <><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></>,
  info:  <><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></>,
  search:<><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></>,
};
const s2Ic = (d: React.ReactNode, w = 14, sw = 2.2) => <svg width={w} height={w} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">{d}</svg>;

/* Issuing date — dd/mm/yyyy, or the prototype's "—". */
function S2IssueDate({ value }: { value?: string | null }) {
  return value
    ? <span className="acm-s2idate">{s2Dmy(value)}</span>
    : <span className="acm-s2idate is-na">—</span>;
}

/* Expiry pill — MM/YYYY coloured by the end of that month (expired red, ≤ 90 days amber, else green);
   "Varies" amber; any other master text (e.g. Lifetime) grey; nothing at all → N/A. */
function S2Expiry({ value, fallback }: { value?: string | null; fallback?: string | null }) {
  const my = s2MonthYear(value) ?? (value ? null : s2MonthYear(fallback));
  if (!my) {
    const f = String((value || fallback) ?? '').trim();
    if (/^varies$/i.test(f)) return <span className="acm-s2exp is-warn">Varies</span>;
    const na = !f || /^(n\/?a|—|-)$/i.test(f);
    return <span className="acm-s2exp is-na">{na ? 'N/A' : f}</span>;
  }
  const [mm, yy] = my.split('/').map(Number);
  const diff = (new Date(yy, mm, 0).getTime() - Date.now()) / 864e5;
  const tone = diff < 0 ? 'is-bad' : diff <= 90 ? 'is-warn' : 'is-ok';
  return (
    <Tooltip label={diff < 0 ? 'Expired' : diff <= 90 ? 'Expiring within 90 days' : 'Valid'}>
      <span className={`acm-s2exp ${tone}`}>{my}</span>
    </Tooltip>
  );
}

/* Mandatory | Optional segmented control. Display only — the requirement comes from the segment rules. */
function S2Requirement({ mandatory }: { mandatory: boolean | null }) {
  if (mandatory === null) return <span className="acm-s2idate is-na">—</span>;
  return (
    <span className="acm-s2req" role="group" aria-label={`Requirement: ${mandatory ? 'Mandatory' : 'Optional'}`}>
      <span className={`acm-s2req-b${mandatory ? ' is-on' : ''}`}>{mandatory && s2Ic(S2_I.check, 10, 3)}Mandatory</span>
      <span className={`acm-s2req-b${!mandatory ? ' is-on' : ''}`}>{!mandatory && s2Ic(S2_I.check, 10, 3)}Optional</span>
    </span>
  );
}

/* Issuing authority as plain text — the first one, "+N" for the rest (all of them in the tooltip). */
function S2Authority({ value }: { value?: string | null }) {
  const list = String(value ?? '').split(',').map(s => s.trim()).filter(s => s && s !== '—');
  if (!list.length) return <span className="acm-s2auth is-na">—</span>;
  if (list.length === 1) return <span className="acm-s2auth" title={list[0]}>{list[0]}</span>;
  return (
    <span className="acm-s2auth-one">
      <span className="acm-s2auth" title={list[0]}>{list[0]}</span>
      <Tooltip label={list.join(', ')}><span className="acm-s2auth-more">+{list.length - 1}</span></Tooltip>
    </span>
  );
}

/* 40px action button (prototype sf-doc-act). `up` is the filled teal one. */
function S2ActBtn({ kind, label, icon, onClick, href }: { kind?: 'up' | 'del' | 'view' | 'edit'; label: string; icon: React.ReactNode; onClick?: (e: React.MouseEvent) => void; href?: string }) {
  const cls = `acm-s2act${kind ? ` acm-s2act--${kind}` : ''}`;
  return (
    <Tooltip label={label}>
      {href
        ? <a href={href} target="_blank" rel="noreferrer" className={cls} aria-label={label} onClick={onClick}>{s2Ic(icon)}</a>
        : <button type="button" className={cls} aria-label={label} onClick={onClick}>{s2Ic(icon)}</button>}
    </Tooltip>
  );
}

/* View button for a stored attachment — same cache-busting open as BustedLink. */
function S2ViewBtn({ url, path, label = 'View attachment' }: { url?: string | null; path?: string | null; label?: string }) {
  const href = url || (path ? resolveFileUrl(path) : '');
  if (!href) return null;
  return (
    <S2ActBtn kind="view" label={label} icon={S2_I.eye} href={href} onClick={(e) => {
      e.preventDefault();
      const sep = href.includes('?') ? '&' : '?';
      window.open(`${href}${sep}t=${Date.now()}`, '_blank', 'noopener,noreferrer');
    }} />
  );
}

/* Upload / Re-upload a segment document — prototype sfDocOpen form (Document Details AUTO fields,
   Validity & Attachment). Same checks and the same onSubmit(file, {issueDate, expiryDate}) as before. */
function S2UploadPopup({ doc, category, onClose, onSubmit }: {
  doc: { name: string; code: string; authority?: string | null; expiry?: string | null; attachment?: string | null; attachment_url?: string | null };
  category: 'kyc' | 'dd' | 'tl';
  onClose: () => void;
  onSubmit: (f: File, opts?: { issueDate?: string; expiryDate?: string }) => void;
}) {
  const partyName = useContext(PartyNameCtx);
  const toast = useToast();
  const noExpiry = (v?: string | null) => !v || /^(lifetime|n\/a|—|-|varies|)$/i.test(v.trim());
  const toISO = (v?: string | null) => {
    if (!v) return '';
    const t = v.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
    const m = t.match(/^(\d{2})[/-](\d{2})[/-](\d{4})$/);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
  };
  const [file, setFile] = useState<File | null>(null);
  const [issueDate, setIssueDate] = useState('');
  const [hasExpiry, setHasExpiry] = useState(!noExpiry(doc.expiry));
  const [expiryDate, setExpiryDate] = useState(toISO(doc.expiry));
  const [tried, setTried] = useState(false);
  const fileUrl = useMemo(() => (file ? URL.createObjectURL(file) : undefined), [file]);
  useEffect(() => () => { if (fileUrl) URL.revokeObjectURL(fileUrl); }, [fileUrl]);
  const today = new Date().toISOString().slice(0, 10);

  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!/\.(pdf|jpe?g|png)$/i.test(f.name)) {
      toast.error('Unsupported file type', 'Only PDF, JPG or PNG files are allowed.');
      return;
    }
    if (f.size > 2 * 1024 * 1024) {
      toast.error('File too large', `${f.name} exceeds the 2 MB limit.`);
      return;
    }
    setFile(f);
  };
  const save = () => {
    setTried(true);
    if (!file) return;
    if (hasExpiry && !expiryDate) {
      toast.error('Expiry required', 'Pick an expiry date, or set Expiry to "No".');
      return;
    }
    if (issueDate && hasExpiry && expiryDate && expiryDate < issueDate) {
      toast.error('Dates out of order', 'The expiry date cannot be before the issued date.');
      return;
    }
    onSubmit(file, { issueDate: issueDate || undefined, expiryDate: hasExpiry ? expiryDate : undefined });
  };
  const kind = category === 'kyc' ? 'KYC' : category === 'tl' ? 'Trade Licence' : 'Due Diligence';
  const reup = !!doc.attachment;
  const authority = String(doc.authority ?? '').split(',').map(s => s.trim()).filter(s => s && s !== '—').join(', ');
  const auto = (label: string, value: string) => (
    <div className="acm-s2up-f">
      <label>{label}</label>
      <div className="acm-s2up-auto"><input type="text" value={value || '—'} readOnly tabIndex={-1} title={value} /><span className="acm-s2up-auto-tag">AUTO</span></div>
    </div>
  );
  return createPortal(
    <div className="acm-s2up-ov" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="acm-s2up-modal" role="dialog" aria-modal="true">
        <div className="acm-s2up-hd">
          <div className="acm-s2up-hd-ico">{s2Ic(S2_I.up, 22)}</div>
          <div className="acm-s2up-hd-mid">
            <div className="acm-s2up-hd-t">{(reup ? 'Re-upload ' : 'Upload ') + kind + ' Document'}</div>
            <div className="acm-s2up-hd-s">{doc.name || doc.code}{partyName ? ` — ${partyName}` : ''}</div>
          </div>
          <button type="button" className="acm-s2up-x" onClick={onClose} aria-label="Close">{s2Ic(S2_I.x)}</button>
        </div>
        <div className="acm-s2up-bd">
          <div className="acm-s2up-card">
            <div className="acm-s2up-sec">
              <span className="acm-s2up-sec-ico">{s2Ic(S2_I.doc, 14)}</span>
              <div><b>DOCUMENT DETAILS</b><small>Document code, document name and issuing authority are fetched from the checklist</small></div>
            </div>
            <div className="acm-s2up-g3">
              {auto('Document Code', doc.code)}
              {auto('Document Name', doc.name)}
              {auto('Issuing Authority', authority)}
            </div>
          </div>
          <div className="acm-s2up-card">
            <div className="acm-s2up-sec">
              <span className="acm-s2up-sec-ico">{s2Ic(S2_I.cal, 14)}</span>
              <div><b>VALIDITY &amp; ATTACHMENT</b><small>Issue date is optional — add an expiry date if the document expires</small></div>
            </div>
            <div className="acm-s2up-g3">
              <div className="acm-s2up-f">
                <label>Issue Date <span className="acm-s2up-opt">Optional</span></label>
                <MasterDatePicker value={issueDate} onChange={setIssueDate} placeholder="dd/mm/yyyy" maxDate={today} popupClassName="acm-s2up-cal" />
              </div>
              <div className="acm-s2up-f">
                <label>Expiry <span className="acm-s2up-opt">Has an expiry date?</span></label>
                <div
                  className={`acm-s2up-tg${hasExpiry ? ' is-on' : ''}`}
                  role="switch" aria-checked={hasExpiry} tabIndex={0}
                  onClick={() => { if (hasExpiry) { setHasExpiry(false); setExpiryDate(''); } else setHasExpiry(true); }}
                  onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); (e.currentTarget as HTMLElement).click(); } }}
                >
                  <span className="acm-s2up-sw"><span /></span>
                  <span className="acm-s2up-tg-st">{hasExpiry ? 'Yes — document expires' : 'No expiry date'}</span>
                </div>
              </div>
              {hasExpiry && (
                <div className={`acm-s2up-f${tried && !expiryDate ? ' is-err' : ''}`}>
                  <label>Expiry Date <i className="acm-s2up-req">*</i></label>
                  <MasterDatePicker value={expiryDate} onChange={setExpiryDate} placeholder="dd/mm/yyyy" minDate={issueDate || today} popupClassName="acm-s2up-cal" />
                  {tried && !expiryDate && <span className="acm-s2up-err">Select the expiry date</span>}
                </div>
              )}
              <div className={`acm-s2up-f acm-s2up-full${tried && !file ? ' is-err' : ''}`}>
                <label>Attachment <i className="acm-s2up-req">*</i></label>
                {/* Upload file / Take photo menu; with a file: View · Download · Replace · Remove (Service form actions) */}
                {/* Re-upload: the current file sits in the same file row (View · Download · Replace);
                    a picked replacement takes its place, and Remove on it goes back to the current file. */}
                <DropBox
                  name={file?.name ?? (reup ? (doc.attachment ?? undefined) : undefined)}
                  url={fileUrl ?? (reup && doc.attachment_url ? resolveFileUrl(doc.attachment_url) : undefined)}
                  size={file?.size}
                  placeholder={reup ? 'Click to upload a replacement' : 'Click to upload document'}
                  hint="PDF, JPG or PNG · up to 2 MB"
                  accept=".pdf,.jpg,.jpeg,.png"
                  invalid={tried && !file}
                  onPick={f => pick(f)}
                  onClear={file ? () => setFile(null) : undefined}
                  camera={{ title: `Take ${doc.name} photo`, subject: doc.name, namePrefix: 'document' }}
                />
                {tried && !file && <span className="acm-s2up-err">Attach the document</span>}
              </div>
            </div>
          </div>
        </div>
        <div className="acm-s2up-ft">
          <span className="acm-s2up-ft-note">{s2Ic(S2_I.info, 13)}Fields marked AUTO are fetched and locked</span>
          <div className="acm-s2up-ft-b">
            <button type="button" className="acm-s2up-btn acm-s2up-btn--g" onClick={onClose}>Cancel</button>
            <button type="button" className="acm-s2up-btn acm-s2up-btn--p" onClick={save}>{s2Ic(S2_I.check, 14, 2.6)}{reup ? 'Update Document' : 'Save Document'}</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function SegmentRefRowActions({ refKey, docName, docCode, authority, expiry, category, uploads, setUploads, persistUpload }: {
  refKey: string;
  docName: string;
  docCode: string;
  authority?: string | null;
  expiry?: string | null;
  category: 'kyc' | 'dd' | 'tl';
  uploads: Record<string, SegRefUploadEntry>;
  setUploads: React.Dispatch<React.SetStateAction<Record<string, SegRefUploadEntry>>>;
  persistUpload: (refKey: string, file: File, docName: string, opts?: { issueDate?: string; expiryDate?: string }) => Promise<void> | void;
}) {
  const toast = useToast();
  const uploaded = uploads[refKey];
  const [uploadOpen, setUploadOpen] = useState(false);
  const onPick = (f: File | undefined, opts?: { issueDate?: string; expiryDate?: string }): boolean => {
    if (!f) return false;
    const err = validateUpload(f, 'doc');
    if (err) {
      toast.error('File rejected', err);
      return false;
    }
    setUploads(prev => {
      const existing = prev[refKey];
      if (existing?.url && existing.url.startsWith('blob:')) {
        try { URL.revokeObjectURL(existing.url); } catch {}
      }
      return { ...prev, [refKey]: {
        file: f, url: URL.createObjectURL(f), name: f.name,
        issueDate: opts?.issueDate ?? null, expiryDate: opts?.expiryDate ?? null,
      } };
    });
    void persistUpload(refKey, f, docName, opts);
    return true;
  };


  const popup = uploadOpen ? (
    <S2UploadPopup
      doc={{
        name: docName,
        code: docCode,
        authority: authority ?? null,
        expiry: expiry ?? null,
        attachment: uploaded?.name ?? null,
        attachment_url: uploaded?.url ?? null,
      }}
      category={category}
      onClose={() => setUploadOpen(false)}
      onSubmit={(f, opts) => { if (onPick(f, opts)) setUploadOpen(false); }}
    />
  ) : null;

  if (!uploaded) {
    return (
      <div className="acm-s2acts">
        {popup}
        <S2ActBtn kind="up" label="Upload" icon={S2_I.up} onClick={() => setUploadOpen(true)} />
      </div>
    );
  }
  return (
    <div className="acm-s2acts">
      {popup}
      <S2ActBtn kind="view" label={`View ${uploaded.name}`} icon={S2_I.eye} href={uploaded.url} />
      <S2ActBtn label={`Download ${uploaded.name}`} icon={S2_I.dl} href={uploaded.url} onClick={e => { e.preventDefault(); void downloadFile(uploaded.url, uploaded.name); }} />
      <S2ActBtn label="Re-upload (replace file)" icon={S2_I.re} onClick={() => setUploadOpen(true)} />
    </div>
  );
}

function KycTabRail({ tabs, sub, setSub }: { tabs: KycSubTab[]; sub: KycSubTab; setSub: (s: KycSubTab) => void }) {
  return (
    /* Prototype stage-2 tabs (slm-stab): icon tile + label, teal underline on the active tab. */
    <div className="acm-s2tabs" role="tablist">
      {tabs.map(s => (
        <button
          key={s}
          type="button"
          role="tab"
          aria-selected={sub === s}
          className={`acm-s2tab${sub === s ? ' is-active' : ''}`}
          onClick={() => setSub(s)}
        >
          <span className="acm-s2tab-ico">{s2Ic(S2_TAB_SVG[s], 12)}</span>
          <span className="acm-s2tab-lbl">{STAGE2_TAB_LABEL[s]}</span>
        </button>
      ))}
    </div>
  );
}
const S2_TAB_SVG: Record<KycSubTab, React.ReactNode> = {
  'company-dd':    <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></>,
  'owner-kyc':     <><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="11" r="2.5"/><line x1="14" y1="10" x2="18" y2="10"/><line x1="14" y1="14" x2="18" y2="14"/><path d="M5.5 17a3.5 3.5 0 0 1 7 0"/></>,
  'trade-licence': <><circle cx="12" cy="8" r="6"/><polyline points="8.2 13.9 7 22 12 19 17 22 15.8 13.9"/></>,
  'bank':          <><line x1="3" y1="22" x2="21" y2="22"/><line x1="6" y1="18" x2="6" y2="11"/><line x1="10" y1="18" x2="10" y2="11"/><line x1="14" y1="18" x2="14" y2="11"/><line x1="18" y1="18" x2="18" y2="11"/><polygon points="12 2 20 7 4 7"/></>,
  'gst':           <><path d="M12 2l8 4v6c0 5-3.5 8-8 10-4.5-2-8-5-8-10V6z"/><path d="M9 12l2 2 4-4"/></>,
};

/* Stage 2 card head (prototype sf-doc-head): icon · TITLE | note · filled "N documents" pill · optional add button. */
function S2Head({ icon, title, sub, count, countLabel, onAdd, addLabel }: {
  icon: React.ReactNode; title: string; sub: string; count: number; countLabel: string; onAdd?: () => void; addLabel?: string;
}) {
  return (
    <div className="acm-s2head">
      <span className="acm-s2head-ico">{icon}</span>
      <b className="acm-s2head-t">{title}</b>
      <span className="acm-s2head-note">{sub}</span>
      <span className="acm-s2count">{count} {countLabel}{count === 1 ? '' : 's'}</span>
      {onAdd && (
        <button type="button" className="acm-s2add" onClick={onAdd}>
          {s2Ic(<><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></>, 12, 2.8)}
          {addLabel}
        </button>
      )}
    </div>
  );
}

function Stage2KYC({ tabs, sub, setSub, page, setPage, search, setSearch,  docs, owners, loading,  segmentDocs, segmentRefUploads, setSegmentRefUploads, persistSegmentRefUpload,  onEditDoc, onDeleteDoc, onEditOwner, onDeleteOwner }:
  { tabs: KycSubTab[]; sub: DocSubTab; setSub: (s: KycSubTab) => void;
    page: Record<KycSubTab, number>; setPage: (s: KycSubTab, p: number) => void;
    search: string; setSearch: (s: string) => void;
    onAdd: (s: KycSubTab) => void;
    loading?: boolean;
    docs: { id:number; kind:'dd'|'tl'; name:string; license_number?:string|null; issuing_authority?:string|null; issue_date?:string|null; expiry_date?:string|null; attachment_path?:string|null; attachment_url?:string|null; attachment_name?:string|null; status?:string }[];
    owners: { id:number; owner_name:string; designation?:string|null; official_email?:string|null; phone_number?:string|null; id_proof_path?:string|null; id_proof_url?:string|null; address_proof_path?:string|null; address_proof_url?:string|null; photograph_path?:string|null; photograph_url?:string|null; status?:string }[];
    segmentName: string;
    segmentDocs: { kyc:{ id:number; code:string; name:string; authority?:string|null; expiry?:string|null; status?:string; requirement:'M'|'O' }[]; dd:any[]; tl:any[]; td:any[]; qc:any[] };
    segmentRefUploads: Record<string, SegRefUploadEntry>;
    setSegmentRefUploads: React.Dispatch<React.SetStateAction<Record<string, SegRefUploadEntry>>>;
    persistSegmentRefUpload: (refKey: string, file: File, docName: string, opts?: { issueDate?: string; expiryDate?: string }) => Promise<void> | void;
    customerSaved: boolean;
    onEditDoc:     (id:number) => void;
    onDeleteDoc:   (id:number) => void;
    onEditOwner:   (id:number) => void;
    onDeleteOwner: (id:number) => void;
  }) {
  const meta = KYC_TAB_META[sub];

  const isOwners      = sub === 'owner-kyc';
  const isTradeLegacy = sub === 'trade-licence';
  const kind: 'dd' | 'tl' = sub === 'company-dd' ? 'dd' : 'tl';

  const q = search.toLowerCase().trim();
  const filteredDocs = useMemo(() => {
    const base = docs.filter(d => d.kind === kind);
    if (!q) return base;
    return base.filter(d =>
      (d.name || '').toLowerCase().includes(q) ||
      (d.license_number || '').toLowerCase().includes(q) ||
      (d.issuing_authority || '').toLowerCase().includes(q));
  }, [docs, kind, q]);
  const filteredOwners = useMemo(() => {
    if (!q) return owners;
    return owners.filter(o =>
      (o.owner_name || '').toLowerCase().includes(q) ||
      (o.designation || '').toLowerCase().includes(q) ||
      (o.official_email || '').toLowerCase().includes(q));
  }, [owners, q]);
  const segmentRefSource = useMemo(() => {
    const norm = (rows: any[]) => rows.map(d => ({
      code:      d.code,
      name:      d.name,
      authority: d.authority ?? '—',
      expiry:    d.expiry ?? 'N/A',
      status:    d.requirement === 'M' ? 'mandatory' : 'optional',
    }));
    if (sub === 'company-dd')   return norm(segmentDocs.dd || []);
    if (sub === 'owner-kyc')    return norm(segmentDocs.kyc || []);
    if (sub === 'trade-licence') return norm(segmentDocs.tl || []);
    return [];
  }, [sub, segmentDocs]);
  const filteredTradeLegacy = useMemo(() => {
    if (!q) return segmentRefSource;
    return segmentRefSource.filter(d =>
      d.code.toLowerCase().includes(q) ||
      d.name.toLowerCase().includes(q) ||
      (d.authority || '').toLowerCase().includes(q));
  }, [q, segmentRefSource]);
  const showSegmentRef =
       (isTradeLegacy            && filteredDocs.length === 0 && (segmentDocs.tl?.length ?? 0) > 0)
    || (sub === 'company-dd'     && filteredDocs.length === 0 && (segmentDocs.dd?.length ?? 0) > 0)
    || (sub === 'owner-kyc'      && owners.length === 0);

  const totalRows = showSegmentRef ? filteredTradeLegacy.length
                  : isOwners       ? filteredOwners.length
                  : filteredDocs.length;

  const [rpp, setRpp] = useState(KYC_PER_PAGE);
  const maxPage = Math.max(1, Math.ceil(totalRows / rpp));
  const curPage = Math.min(page[sub], maxPage);
  const start = (curPage - 1) * rpp;
  const docSlice    = filteredDocs.slice(start, start + rpp);
  const ownerSlice  = filteredOwners.slice(start, start + rpp);
  const legacySlice = filteredTradeLegacy.slice(start, start + rpp);

  const codeFor = (kindLetters: string, sr: number) => `${kindLetters}-${String(sr).padStart(3, '0')}`;

  const nameCol = isOwners ? 'KYC Document Name' : 'Document Name';
  const docHead = (
    <tr>
      <th>Sr No</th><th>Document Code</th><th className="is-l">{nameCol}</th>
      <th className="is-l">Issuing Authority</th><th>Issuing Date</th><th>Expiry</th>
      <th>Requirement</th><th>Actions</th>
    </tr>
  );
  const ownerHead = (
    <tr>
      <th>Sr No</th><th className="is-l">Owner Name</th><th className="is-l">Designation</th><th className="is-l">Email</th><th>Phone</th>
      <th>ID Proof</th><th>Address Proof</th><th>Photograph</th><th>Actions</th>
    </tr>
  );
  const nameCell = (v: string, sub?: string | null) => {
    const span = <span className="acm-s2name">{v || '—'}</span>;
    return (
      <>
        {v.length > 32 ? <Tooltip label={v}>{span}</Tooltip> : span}
        {sub ? <span className="acm-s2name-sub">{sub}</span> : null}
      </>
    );
  };

  return (
    <div className="acm-kyc-stage acm-s2">
      <KycTabRail tabs={tabs} sub={sub} setSub={setSub} />

      <div className="acm-section acm-section-purple acm-s2card">
        <S2Head
          icon={s2Ic(S2_I.doc, 13)}
          title={meta.title}
          sub={meta.sub}
          count={totalRows}
          countLabel={(!showSegmentRef && isOwners) ? 'owner' : 'document'}
        />

        <div className="acm-s2search ui-search-abs">
          {s2Ic(S2_I.search)}
          <input autoComplete="off" type="search" placeholder={meta.placeholder} value={search} onChange={e => setSearch(e.target.value)} />
          <SearchClear show={search} onClear={() => { setSearch(''); }} />
        </div>

        <div className="acm-section-body acm-section-body-table">
          <div className="acm-table-wrap acm-s2wrap">
            {loading ? (
              <table className="acm-s2tbl">
                <thead>{isOwners ? ownerHead : docHead}</thead>
                <tbody><ShimmerTableRows rows={4} cols={isOwners ? 9 : 8} /></tbody>
              </table>
            ) : showSegmentRef ? (
              <table className="acm-s2tbl">
                <thead>{docHead}</thead>
                <tbody>
                  {totalRows === 0 ? (
                    <tr className="acm-empty-row"><td colSpan={8}>
                      {q
                        ? 'No reference documents match your search.'
                        : 'No standard documents are configured for this segment yet.'}
                    </td></tr>
                  ) : legacySlice.map((dl, i) => {
                    const sr = start + i + 1;
                    const up = segmentRefUploads[`${sub}::${dl.code}`];
                    return (
                      <tr key={dl.code}>
                        <td><span className="acm-s2sr">{s2Pad(sr)}</span></td>
                        <td><span className="acm-s2code">{dl.code}</span></td>
                        <td className="is-l">{nameCell(dl.name || '')}</td>
                        <td className="is-l"><S2Authority value={dl.authority} /></td>
                        <td><S2IssueDate value={up?.issueDate} /></td>
                        <td><S2Expiry value={up?.expiryDate} fallback={dl.expiry} /></td>
                        <td><S2Requirement mandatory={dl.status === 'mandatory'} /></td>
                        <td>
                          <SegmentRefRowActions
                            refKey={`${sub}::${dl.code}`}
                            docName={dl.name}
                            docCode={dl.code}
                            authority={dl.authority}
                            expiry={dl.expiry}
                            category={sub === 'owner-kyc' ? 'kyc' : sub === 'trade-licence' ? 'tl' : 'dd'}
                            uploads={segmentRefUploads}
                            setUploads={setSegmentRefUploads}
                            persistUpload={persistSegmentRefUpload}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : isOwners ? (
              <table className="acm-s2tbl">
                <thead>{ownerHead}</thead>
                <tbody>
                  {totalRows === 0 ? (
                    <tr className="acm-empty-row"><td colSpan={9}>{q ? 'No owners match your search.' : 'No owners captured yet. Click "+ Add Owner KYC Document" to add one.'}</td></tr>
                  ) : ownerSlice.map((o, i) => (
                    <tr key={o.id}>
                      <td><span className="acm-s2sr">{s2Pad(start + i + 1)}</span></td>
                      <td className="is-l">{nameCell(o.owner_name || '')}</td>
                      <td className="is-l"><span className="acm-s2auth">{o.designation || '—'}</span></td>
                      <td className="is-l"><span className="acm-s2auth">{o.official_email || '—'}</span></td>
                      <td><span className="acm-s2mono">{o.phone_number || '—'}</span></td>
                      <td><BustedLink url={o.id_proof_url}      path={o.id_proof_path}      className="acm-s2link" /></td>
                      <td><BustedLink url={o.address_proof_url} path={o.address_proof_path} className="acm-s2link" /></td>
                      <td><BustedLink url={o.photograph_url}    path={o.photograph_path}    className="acm-s2link" /></td>
                      <td>
                        <div className="acm-s2acts">
                          <S2ActBtn kind="edit" label="Edit" icon={S2_I.edit} onClick={() => onEditOwner(o.id)} />
                          <S2ActBtn kind="del" label="Delete" icon={S2_I.del} onClick={() => onDeleteOwner(o.id)} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table className="acm-s2tbl">
                <thead>{docHead}</thead>
                <tbody>
                  {totalRows === 0 ? (
                    <tr className="acm-empty-row"><td colSpan={8}>{q ? 'No documents match your search.' : 'No documents in this bucket yet.'}</td></tr>
                  ) : docSlice.map((d, i) => {
                    const sr = start + i + 1;
                    return (
                      <tr key={d.id}>
                        <td><span className="acm-s2sr">{s2Pad(sr)}</span></td>
                        <td><span className="acm-s2code">{codeFor(kind.toUpperCase(), sr)}</span></td>
                        <td className="is-l">{nameCell(d.name || '', d.license_number ? `Licence No · ${d.license_number}` : null)}</td>
                        <td className="is-l"><S2Authority value={d.issuing_authority} /></td>
                        <td><S2IssueDate value={d.issue_date} /></td>
                        <td><S2Expiry value={d.expiry_date} /></td>
                        <td><S2Requirement mandatory={null} /></td>
                        <td>
                          <div className="acm-s2acts">
                            <S2ViewBtn url={d.attachment_url} path={d.attachment_path} label={d.attachment_name ? `View ${d.attachment_name}` : 'View attachment'} />
                            <S2ActBtn kind="edit" label="Edit" icon={S2_I.edit} onClick={() => onEditDoc(d.id)} />
                            <S2ActBtn kind="del" label="Delete" icon={S2_I.del} onClick={() => onDeleteDoc(d.id)} />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
          {totalRows > KYC_PER_PAGE && (
            <div className="acm-doc-pag-wrap">
              <WorklistPager
                className="wl-teal"
                total={totalRows}
                page={curPage}
                pageSize={rpp}
                onPage={(p) => setPage(sub, p)}
                onPageSize={(n) => { setRpp(n); setPage(sub, 1); }}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}



type TdSigStatus = 'idle' | 'inprogress' | 'completed' | 'declined' | 'recalled' | 'expired';
type TdDocRow = {
  id: string; db_id: number | null;
  name: string; selected: boolean; sent: boolean;
  status?: TdSigStatus;
  signature_request_id?: number;
  signed_url?: string;
  certificate_url?: string;
  cooldownActive?: boolean;
  reminder_count?: number;
  last_reminder_sent_at?: string | null;
};




function KycFileSlot({
  label, required, kind = 'doc', accept, value, existingUrl, existingName,
  removeExisting, error, fieldKey,
  onPick, onRemoveExisting, onRestoreExisting,
}: {
  label: string;
  required?: boolean;
  kind?: FileKind;
  accept: string;
  value: File | null;
  existingUrl?: string | null;
  existingName?: string | null;
  removeExisting: boolean;
  error?: string;
  fieldKey?: string;
  onPick: (file: File | null) => void;
  onRemoveExisting: () => void;
  onRestoreExisting: () => void;
}) {
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!value) { setBlobUrl(null); return; }
    const url = URL.createObjectURL(value);
    setBlobUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [value]);

  const hasNew      = !!value;
  const showExisting = !hasNew && !!existingUrl && !removeExisting;
  const showRemoved  = !hasNew && removeExisting && !!existingUrl;
  const hintText     = kind === 'photo'
    ? `JPG, JPEG, PNG — max ${MAX_UPLOAD_MB} MB`
    : `PDF, DOC, DOCX, JPG, PNG — max ${MAX_UPLOAD_MB} MB`;

  const handlePick = (f: File | null) => {
    if (!f) { onPick(null); return; }
    const err = validateUpload(f, kind);
    if (err) {
      toast.error('File rejected', err);
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    onPick(f);
  };

  const previewUrl = hasNew ? blobUrl : (showExisting ? existingUrl : null);
  const previewName = hasNew ? value!.name : existingName || 'attachment';
  const openPreview = () => {
    if (!previewUrl) return;
    let url = previewUrl;
    if (!hasNew) {
      const sep = url.includes('?') ? '&' : '?';
      url = `${url}${sep}t=${Date.now()}`;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className={`acm-field avm-field avm-master-select${error ? ' has-error' : ''}`} data-field={fieldKey}>
      <span className="avm-field-label">{label}{required && <span className="avm-req">*</span>}</span>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        hidden
        onChange={e => handlePick(e.target.files?.[0] ?? null)}
      />
      {hasNew || showExisting ? (
        <div className={`acm-fileslot-chip ${hasNew ? 'is-new' : 'is-existing'}`}>
          <div className="acm-fileslot-icon">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
          </div>
          <span className="acm-fileslot-name" title={previewName}>{previewName}</span>
          <div className="acm-fileslot-actions">
            <Tooltip label="Preview">
              <button
                type="button"
                className="acm-fileslot-btn acm-fileslot-btn-view"
                aria-label="Preview"
                disabled={!previewUrl}
                onClick={openPreview}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
              </button>
            </Tooltip>
            <Tooltip label="Replace">
              <button
                type="button"
                className="acm-fileslot-btn"
                aria-label="Replace"
                onClick={() => inputRef.current?.click()}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
              </button>
            </Tooltip>
            <Tooltip label="Remove">
              <button
                type="button"
                className="acm-fileslot-btn acm-fileslot-btn-del"
                aria-label="Remove"
                onClick={() => {
                  if (hasNew) {
                    onPick(null);
                    if (inputRef.current) inputRef.current.value = '';
                  } else {
                    onRemoveExisting();
                  }
                }}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>
              </button>
            </Tooltip>
          </div>
        </div>
      ) : showRemoved ? (
        <div className="acm-fileslot-removed">
          <span className="acm-fileslot-removed-text">Attachment will be removed on save</span>
          <div className="acm-fileslot-actions">
            <Tooltip label="Undo">
              <button
                type="button"
                className="acm-fileslot-btn"
                aria-label="Undo"
                onClick={onRestoreExisting}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 .49-4.5"/></svg>
              </button>
            </Tooltip>
            <Tooltip label="Pick a different file">
              <button
                type="button"
                className="acm-fileslot-btn"
                aria-label="Replace"
                onClick={() => inputRef.current?.click()}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
              </button>
            </Tooltip>
          </div>
        </div>
      ) : (
        <Tooltip label={hintText}>
          <button type="button" className={`acm-fileslot-drop ${error ? 'acm-input-error' : ''}`} onClick={() => inputRef.current?.click()}>
            <span className="acm-fileslot-drop-icon">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
            </span>
            <span className="acm-fileslot-drop-title">Click to upload</span>
            <span className="acm-fileslot-drop-size">max {MAX_UPLOAD_MB} MB</span>
          </button>
        </Tooltip>
      )}
      {error && <span className="avm-field-error" title={error}><i className="ri-error-warning-line" /> {error}</span>}
    </div>
  );
}

type NewDoc = {
  name: string;
  license: string;
  authority: string;
  issueDate: string;
  expiryDate: string;
  attachment: File | null;
};
function DocumentSubModal({ sub, masters, customerId, editing, onClose, onSaved, onDocTypeAdded, base = '/customers' }:
  { sub: KycSubTab; masters: MasterLists; customerId: number | null; base?: string;
    editing?: { id: number; name: string; license_number?: string | null; issuing_authority?: string | null; issue_date?: string | null; expiry_date?: string | null; attachment_name?: string | null; attachment_url?: string | null; attachment_path?: string | null } | null;
    onClose: () => void;
    onSaved: (row: any) => void;
    onDocTypeAdded: (opt: MasterOpt) => void }) {
  const W = usePartyWords();
  const toast = useToast();
  const [d, setD] = useState<NewDoc>(() => editing ? {
    name:       editing.name             ?? '',
    license:    editing.license_number   ?? '',
    authority:  editing.issuing_authority ?? '',
    issueDate:  editing.issue_date       ?? '',
    expiryDate: editing.expiry_date      ?? '',
    attachment: null,
  } : { name: '', license: '', authority: '', issueDate: '', expiryDate: '', attachment: null });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [removeAttachment, setRemoveAttachment] = useState(false);
  const [typeModal, setTypeModal] = useState(false);
  const set = <K extends keyof NewDoc>(k: K, v: NewDoc[K]) => {
    setD(prev => ({ ...prev, [k]: v }));
    setErrs(prev => { if (!prev[k as string]) return prev; const n = { ...prev }; delete n[k as string]; return n; });
  };
  const docOptions = (() => {
    const base = masters.documentTypes.map(x => ({ value: x.name, label: x.name }));
    if (d.name && !base.some(o => o.value === d.name)) {
      return [{ value: d.name, label: d.name }, ...base];
    }
    return base;
  })();
  const submit = async () => {
    if (saving) return;
    const next: Record<string, string> = {};
    if (!d.name.trim())      next.name      = 'Document name is required';
    if (!d.license.trim())   next.license   = 'License number is required';
    else if (d.license.trim().length > 25) next.license = 'License number must be 25 characters or fewer';
    if (!d.authority.trim()) next.authority = 'Issuing authority is required';
    if (!d.issueDate)        next.issueDate = 'Issue date is required';
    else {
      const today = new Date().toISOString().slice(0, 10);
      if (d.issueDate > today) next.issueDate = 'Issue date cannot be in the future';
    }
    if (!d.expiryDate)       next.expiryDate = 'Expiry date is required';
    else {
      const today = new Date().toISOString().slice(0, 10);
      if (d.expiryDate < today) next.expiryDate = 'Expiry date cannot be in the past';
    }
    if (d.issueDate && d.expiryDate && d.expiryDate < d.issueDate) {
      next.expiryDate = 'Expiry date must be on or after the issue date';
    }
    if (sub === 'company-dd') {
      const hasNew      = !!d.attachment;
      const hasExisting = !!editing?.attachment_url && !removeAttachment;
      if (!hasNew && !hasExisting) {
        next.attachment = 'Attachment is required for Company Due Diligence documents';
      }
    }
    setErrs(next);
    if (Object.keys(next).length > 0) return;

    if (!customerId) {
      toast.warning(`Save ${W.noun} first`, 'Complete Stage 1 before adding KYC documents.');
      return;
    }

    const kind = sub === 'company-dd' ? 'dd' : 'tl';
    const fd = new FormData();
    fd.append('kind', kind);
    fd.append('name', d.name.trim());
    fd.append('license_number', d.license.trim());
    fd.append('issuing_authority', d.authority.trim());
    if (d.issueDate)  fd.append('issue_date',  d.issueDate);
    if (d.expiryDate) fd.append('expiry_date', d.expiryDate);
    if (d.attachment) {
      fd.append('attachment', d.attachment);
    } else if (removeAttachment && editing?.attachment_url) {
      fd.append('remove_attachment', '1');
    }
    fd.append('status', 'Active');

    setSaving(true);
    try {
      const url = editing
        ? `${base}/${customerId}/documents/${editing.id}`
        : `${base}/${customerId}/documents`;
      const { data } = await api.post(url, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const row = data?.data ?? data;
      onSaved(row);
    } catch (err: any) {
      const apiErrors = err?.response?.data?.errors;
      if (apiErrors && typeof apiErrors === 'object') {
        const map: Record<string, string> = {
          name: 'name', license_number: 'license', issuing_authority: 'authority',
          issue_date: 'issueDate', expiry_date: 'expiryDate', attachment: 'name',
        };
        const next2: Record<string, string> = {};
        for (const [k, msgs] of Object.entries(apiErrors)) {
          const localKey = map[k] ?? k;
          next2[localKey] = Array.isArray(msgs) ? String((msgs as any[])[0]) : String(msgs);
        }
        setErrs(next2);
      } else {
        toast.error('Save failed', err?.response?.data?.message ?? 'Could not save the document. Try again.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="acm-sub-modal">
      <div className="acm-sub-card acm-doc-sub-card">
        <div className="acm-sub-header acm-doc-sub-header">
          <div className="acm-sub-title acm-doc-sub-title">{editing ? 'Edit Document / License' : 'Add New Document / License'}</div>
          <Tooltip label="Close">
            <button type="button" className="acm-sub-close" onClick={onClose} aria-label="Close">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </Tooltip>
        </div>
        <div className="acm-sub-body">
          <div className="acm-row acm-row-2">
            <Field label="Document / License Name" required error={errs.name}>
              <div className="acm-doc-name-row">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <MasterSelect
                    value={d.name}
                    options={docOptions}
                    placeholder="Select Document / License"
                    invalid={!!errs.name}
                    onChange={v => set('name', v)}
                  />
                </div>
                <Tooltip label="Add new document type">
                  <button
                    type="button"
                    className="acm-doc-plus-btn"
                    aria-label="Add new document type"
                    onClick={() => setTypeModal(true)}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                  </button>
                </Tooltip>
              </div>
            </Field>
            <Field label="License Number" required error={errs.license}>
              <input className={`avm-input${errs.license ? ' acm-input-error' : ''}`} value={d.license} maxLength={25} onChange={e => set('license', e.target.value.slice(0, 25))} placeholder="Enter license number (max 25)" />
            </Field>
          </div>
          <div className="acm-row acm-row-4">
            <Field label="Issuing Authority" required error={errs.authority}>
              <input className={`avm-input${errs.authority ? ' acm-input-error' : ''}`} value={d.authority} onChange={e => set('authority', e.target.value)} placeholder="Enter issuing authority" />
            </Field>
            <Field label="Issuing Date" required error={errs.issueDate}>
              <MasterDatePicker
                value={d.issueDate}
                maxDate={(() => {
                  const today = new Date().toISOString().slice(0, 10);
                  return d.expiryDate && d.expiryDate < today ? d.expiryDate : today;
                })()}
                invalid={!!errs.issueDate}
                onChange={(v: string) => {
                  set('issueDate', v);
                  if (d.expiryDate && v && d.expiryDate < v) set('expiryDate', '');
                }}
                placeholder="DD/MM/YYYY"
              />
            </Field>
            <Field label="Expiry Date" required error={errs.expiryDate}>
              <MasterDatePicker
                value={d.expiryDate}
                minDate={(() => {
                  const today = new Date().toISOString().slice(0, 10);
                  return d.issueDate && d.issueDate > today ? d.issueDate : today;
                })()}
                invalid={!!errs.expiryDate}
                onChange={(v: string) => set('expiryDate', v)}
                placeholder="DD/MM/YYYY"
              />
            </Field>
            <KycFileSlot
              label="Attachment"
              required={sub === 'company-dd'}
              kind="doc"
              accept=".pdf,.jpg,.jpeg,.png"
              value={d.attachment}
              existingUrl={editing?.attachment_url ?? null}
              existingName={editing?.attachment_name ?? null}
              removeExisting={removeAttachment}
              error={errs.attachment}
              fieldKey="attachment"
              onPick={(f) => {
                set('attachment', f);
                if (f) {
                  setRemoveAttachment(false);
                  setErrs(s => { const n = { ...s }; delete n.attachment; return n; });
                }
              }}
              onRemoveExisting={() => setRemoveAttachment(true)}
              onRestoreExisting={() => setRemoveAttachment(false)}
            />
          </div>
        </div>
        <div className="acm-sub-footer acm-doc-sub-footer">
          <button type="button" className="acm-btn-mini-cancel" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className="acm-btn-save acm-doc-save" onClick={submit} disabled={saving}>
            {saving ? 'Saving…' : (editing ? 'Update' : 'Save')}
          </button>
        </div>
      </div>

      {typeModal && (
        <AddDocumentTypeMasterModal
          onClose={() => setTypeModal(false)}
          onSaved={(opt) => {
            onDocTypeAdded(opt);
            set('name', opt.name);
            setTypeModal(false);
          }}
        />
      )}
    </div>
  );
}

function AddDocumentTypeMasterModal({ onClose, onSaved }:
  { onClose: () => void; onSaved: (opt: MasterOpt) => void }) {
  const toast = useToast();
  const [title, setTitle]               = useState('');
  const [applicableTo, setApplicableTo] = useState('');
  const [isMandatory, setIsMandatory]   = useState('');
  const [status, setStatus]             = useState('Active');
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (saving) return;
    const next: Record<string, string> = {};
    if (!title.trim()) next.title = 'Document type name is required';
    if (!status)       next.status = 'Status is required';
    setErrs(next);
    if (Object.keys(next).length) return;

    setSaving(true);
    try {
      const { data } = await api.post('/master/document_type', {
        title:         title.trim(),
        applicable_to: applicableTo || null,
        is_mandatory:  isMandatory  || null,
        status,
      });
      const row = data?.data ?? data;
      onSaved({ id: Number(row?.id ?? 0), name: String(row?.title ?? title.trim()) });
      bustCustomerMasterBundle();
    } catch (err: any) {
      const apiErrors = err?.response?.data?.errors;
      if (apiErrors && typeof apiErrors === 'object') {
        const next2: Record<string, string> = {};
        for (const [k, msgs] of Object.entries(apiErrors)) {
          next2[k] = Array.isArray(msgs) ? String((msgs as any[])[0]) : String(msgs);
        }
        setErrs(next2);
      } else {
        toast.error('Save failed', err?.response?.data?.message ?? 'Could not save the document type. Try again.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="acm-sub-modal acm-doc-type-sub-modal">
      <div className="acm-sub-card acm-doc-sub-card acm-doc-type-master-card">
        <div className="acm-sub-header acm-doc-sub-header acm-doc-type-master-head">
          <div className="acm-doc-type-master-head-left">
            <div className="acm-doc-type-master-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
            </div>
            <div>
              <div className="acm-sub-title acm-doc-sub-title" style={{ textAlign: 'left' }}>Add Document Type</div>
              <div className="acm-doc-type-master-sub">Fill in the details to register a new document type</div>
            </div>
          </div>
          <Tooltip label="Close">
            <button type="button" className="acm-sub-close" onClick={onClose} aria-label="Close">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </Tooltip>
        </div>
        <div className="acm-sub-body acm-doc-type-master-body">
          <div className="acm-row acm-row-1">
            <Field label="Document Type Name" required error={errs.title}>
              <input
                className={`avm-input${errs.title ? ' acm-input-error' : ''}`}
                value={title}
                onChange={e => { setTitle(e.target.value); if (errs.title) setErrs(p => { const n = { ...p }; delete n.title; return n; }); }}
                placeholder="e.g. GST Registration Certificate"
                autoFocus
              />
            </Field>
          </div>
          <div className="acm-row acm-row-1">
            <Field label="Applicable To" error={errs.applicable_to}>
              <MasterSelect
                value={applicableTo}
                options={[
                  { value: 'Customer', label: 'Customer' },
                  { value: 'Vendor',   label: 'Supplier' },
                  { value: 'Both',     label: 'Both' },
                  { value: 'Internal', label: 'Internal' },
                ]}
                placeholder="Select…"
                invalid={!!errs.applicable_to}
                onChange={v => setApplicableTo(v)}
              />
            </Field>
          </div>
          <div className="acm-row acm-row-1">
            <Field label="Is Mandatory" error={errs.is_mandatory}>
              <MasterSelect
                value={isMandatory}
                options={[{ value: 'Yes', label: 'Yes' }, { value: 'No', label: 'No' }]}
                placeholder="Select…"
                invalid={!!errs.is_mandatory}
                onChange={v => setIsMandatory(v)}
              />
            </Field>
          </div>
          <div className="acm-row acm-row-1">
            <Field label="Status" required error={errs.status}>
              <MasterSelect
                value={status}
                options={[{ value: 'Active', label: 'Active' }, { value: 'Inactive', label: 'Inactive' }]}
                placeholder="Select…"
                invalid={!!errs.status}
                onChange={v => setStatus(v)}
              />
            </Field>
          </div>
        </div>
        <div className="acm-sub-footer acm-doc-sub-footer acm-doc-type-master-footer">
          <button type="button" className="acm-btn-mini-cancel" onClick={onClose} disabled={saving}>
            <span style={{ marginRight: 6 }}>×</span> Cancel
          </button>
          <button type="button" className="acm-btn-save acm-doc-save acm-doc-type-master-save" onClick={submit} disabled={saving}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v13a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
            <span>{saving ? 'Saving…' : 'Save Document Type'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

type NewOwnerDD = {
  ownerName:     string;
  designation:   string;
  officialEmail: string;
  phoneNumber:   string;
  idProof:       File | null;
  addressProof:  File | null;
  photograph:    File | null;
};
function OwnerDDSubModal({ masters, customerId, editing, onClose, onSaved, base = '/customers' }:
  { masters: MasterLists; customerId: number | null; base?: string;
    editing?: { id: number; owner_name: string; designation?: string | null; official_email?: string | null; phone_number?: string | null; id_proof_path?: string | null; id_proof_url?: string | null; id_proof_name?: string | null; address_proof_path?: string | null; address_proof_url?: string | null; address_proof_name?: string | null; photograph_path?: string | null; photograph_url?: string | null; photograph_name?: string | null } | null;
    onClose: () => void;
    onSaved: (row: any) => void }) {
  const W = usePartyWords();
  const toast = useToast();
  const [d, setD] = useState<NewOwnerDD>(() => editing ? {
    ownerName:     editing.owner_name      ?? '',
    designation:   editing.designation     ?? '',
    officialEmail: editing.official_email  ?? '',
    phoneNumber:   editing.phone_number    ?? '',
    idProof: null, addressProof: null, photograph: null,
  } : {
    ownerName: '', designation: '', officialEmail: '', phoneNumber: '',
    idProof: null, addressProof: null, photograph: null,
  });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [removeIdProof,      setRemoveIdProof]      = useState(false);
  const [removeAddressProof, setRemoveAddressProof] = useState(false);
  const [removePhotograph,   setRemovePhotograph]   = useState(false);
  const set = <K extends keyof NewOwnerDD>(k: K, v: NewOwnerDD[K]) => {
    setD(prev => ({ ...prev, [k]: v }));
    setErrs(prev => { if (!prev[k as string]) return prev; const n = { ...prev }; delete n[k as string]; return n; });
  };
  const submit = async () => {
    if (saving) return;
    const next: Record<string, string> = {};
    if (!d.ownerName.trim())                            next.ownerName    = 'Owner name is required';
    if (!d.designation)                                 next.designation  = 'Select a designation';
    if (!d.officialEmail.trim())                        next.officialEmail = 'Official email is required';
    else if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}$/.test(d.officialEmail))   next.officialEmail = 'Enter a valid email';
    if (!d.phoneNumber.trim())                          next.phoneNumber  = 'Phone number is required';
    else if (!/^\+?[0-9\s-]{7,15}$/.test(d.phoneNumber)) next.phoneNumber = 'Phone must be 7–15 digits';
    const has = (file: File | null, existing: string | null | undefined, remove: boolean) =>
      !!file || (!!existing && !remove);
    if (!has(d.idProof,      editing?.id_proof_url,      removeIdProof))      next.idProof      = 'ID proof is required';
    if (!has(d.addressProof, editing?.address_proof_url, removeAddressProof)) next.addressProof = 'Address proof is required';
    if (!has(d.photograph,   editing?.photograph_url,    removePhotograph))   next.photograph   = 'Photograph is required';
    setErrs(next);
    if (Object.keys(next).length > 0) {
      return;
    }

    if (!customerId) {
      toast.warning(`Save ${W.noun} first`, 'Complete Stage 1 before adding owner KYC.');
      return;
    }

    const fd = new FormData();
    fd.append('owner_name',     d.ownerName.trim());
    fd.append('designation',    d.designation);
    fd.append('official_email', d.officialEmail.trim());
    fd.append('phone_number',   d.phoneNumber.trim());
    if (d.idProof)           fd.append('id_proof',           d.idProof);
    else if (removeIdProof && editing?.id_proof_url) fd.append('remove_id_proof', '1');
    if (d.addressProof)      fd.append('address_proof',      d.addressProof);
    else if (removeAddressProof && editing?.address_proof_url) fd.append('remove_address_proof', '1');
    if (d.photograph)        fd.append('photograph',         d.photograph);
    else if (removePhotograph && editing?.photograph_url) fd.append('remove_photograph', '1');
    fd.append('status', 'Active');

    setSaving(true);
    try {
      const url = editing
        ? `${base}/${customerId}/owners/${editing.id}`
        : `${base}/${customerId}/owners`;
      const { data } = await api.post(url, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      onSaved(data?.data ?? data);
    } catch (err: any) {
      const apiErrors = err?.response?.data?.errors;
      if (apiErrors && typeof apiErrors === 'object') {
        const map: Record<string, string> = {
          owner_name: 'ownerName', designation: 'designation',
          official_email: 'officialEmail', phone_number: 'phoneNumber',
          id_proof: 'idProof', address_proof: 'addressProof', photograph: 'photograph',
        };
        const next2: Record<string, string> = {};
        for (const [k, msgs] of Object.entries(apiErrors)) {
          const localKey = map[k] ?? k;
          next2[localKey] = Array.isArray(msgs) ? String((msgs as any[])[0]) : String(msgs);
        }
        setErrs(next2);
      } else {
        toast.error('Save failed', err?.response?.data?.message ?? 'Could not save the owner. Try again.');
      }
    } finally {
      setSaving(false);
    }
  };
  const SLOT_META: Record<'idProof' | 'addressProof' | 'photograph', {
    label: string; kind: FileKind; accept: string;
    existingUrl: string | null | undefined; existingName: string | null | undefined;
    removeFlag: boolean; setRemoveFlag: (v: boolean) => void;
  }> = {
    idProof: {
      label: 'ID Proof', kind: 'doc',
      accept: '.pdf,.jpg,.jpeg,.png',
      existingUrl:  editing?.id_proof_url,
      existingName: editing?.id_proof_name,
      removeFlag:    removeIdProof,
      setRemoveFlag: setRemoveIdProof,
    },
    addressProof: {
      label: 'Address Proof', kind: 'doc',
      accept: '.pdf,.jpg,.jpeg,.png',
      existingUrl:  editing?.address_proof_url,
      existingName: editing?.address_proof_name,
      removeFlag:    removeAddressProof,
      setRemoveFlag: setRemoveAddressProof,
    },
    photograph: {
      label: 'Photograph', kind: 'photo',
      accept: '.jpg,.jpeg,.png',
      existingUrl:  editing?.photograph_url,
      existingName: editing?.photograph_name,
      removeFlag:    removePhotograph,
      setRemoveFlag: setRemovePhotograph,
    },
  };
  const slot = (field: 'idProof' | 'addressProof' | 'photograph') => {
    const m = SLOT_META[field];
    return (
      <KycFileSlot
        label={m.label}
        required
        kind={m.kind}
        accept={m.accept}
        value={d[field]}
        existingUrl={m.existingUrl ?? null}
        existingName={m.existingName ?? null}
        removeExisting={m.removeFlag}
        error={errs[field]}
        fieldKey={field}
        onPick={(f) => {
          set(field, f);
          if (f) {
            m.setRemoveFlag(false);
            setErrs(s => { const n = { ...s }; delete n[field]; return n; });
          }
        }}
        onRemoveExisting={() => m.setRemoveFlag(true)}
        onRestoreExisting={() => m.setRemoveFlag(false)}
      />
    );
  };
  return (
    <div className="acm-sub-modal">
      <div className="acm-sub-card acm-doc-sub-card">
        <div className="acm-sub-header acm-doc-sub-header">
          <div className="acm-sub-title acm-doc-sub-title">{editing ? 'Edit Owner Due Diligence' : 'Add Owner Due Diligence'}</div>
          <Tooltip label="Close">
            <button type="button" className="acm-sub-close" onClick={onClose} aria-label="Close">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </Tooltip>
        </div>
        <div className="acm-sub-body">
          <div className="acm-row acm-row-4">
            <Field label="Owner Name" required error={errs.ownerName}>
              <input className={`avm-input${errs.ownerName ? ' acm-input-error' : ''}`} value={d.ownerName} onChange={e => set('ownerName', e.target.value)} placeholder="Enter owner name" />
            </Field>
            <Field label="Designation" required error={errs.designation}>
              <MasterSelect value={d.designation} options={optsWith(masters.designations, d.designation)} placeholder="Select designation" invalid={!!errs.designation} onChange={v => set('designation', v)} />
            </Field>
            <Field label="Official Email" required error={errs.officialEmail}>
              <input className={`avm-input${errs.officialEmail ? ' acm-input-error' : ''}`} type="email" value={d.officialEmail} onChange={e => set('officialEmail', e.target.value)} placeholder="name@company.com" />
            </Field>
            <Field label="Phone Number" required error={errs.phoneNumber}>
              <input className={`avm-input${errs.phoneNumber ? ' acm-input-error' : ''}`} type="tel" value={d.phoneNumber} onChange={e => set('phoneNumber', e.target.value)} placeholder="7–15 digit number" />
            </Field>
          </div>
          <div className="acm-row acm-row-3">
            {slot('idProof')}
            {slot('addressProof')}
            {slot('photograph')}
          </div>
        </div>
        <div className="acm-sub-footer acm-doc-sub-footer">
          <button type="button" className="acm-btn-mini-cancel" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className="acm-btn-save acm-doc-save" onClick={submit} disabled={saving}>
            {saving ? 'Saving…' : (editing ? 'Update' : 'Save')}
          </button>
        </div>
      </div>
    </div>
  );
}

const CARD_EXTS = ['pdf', 'jpg', 'jpeg', 'png', 'webp'];
const CARD_MAX_MB = 10;

/* Prototype toggle (WhatsApp Enabled?) — same height as the inputs. */
function WaToggle({ value, onChange }: { value: 'yes' | 'no' | ''; onChange: (v: 'yes' | 'no') => void }) {
  const on = value === 'yes';
  return (
    <button type="button" className={`acm-wa-tg${on ? ' is-on' : ''}`} onClick={() => onChange(on ? 'no' : 'yes')} aria-pressed={on} aria-label="WhatsApp enabled">
      <span className="acm-wa-tg__sw"><span /></span>
      <span className="acm-wa-tg__st">{on ? 'Enabled' : 'Disabled'}</span>
    </button>
  );
}

function SubSection({ icon, title, sub, children }: { icon: React.ReactNode; title: string; sub: string; children: React.ReactNode }) {
  return (
    <div className="acm-section acm-section-purple acm-pop-sec">
      <div className="acm-section-head">
        <div className="acm-section-icon">{icon}</div>
        <div>
          <span className="acm-section-title">{title}</span>
          <span className="acm-section-sub">{sub}</span>
        </div>
      </div>
      <div className="acm-section-body">{children}</div>
    </div>
  );
}
const IC_PIN  = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>;
const IC_USER = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>;
const IC_UP   = <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>;
const IC_FILE = <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>;
const IC_INFO = <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>;

/* Attachment box (business card, bank proof) — prototype upload area.
   Click → "Add attachment" menu: Upload file / Take photo (the app's shared AttachPicker + live camera).
   With a file: View · Download · Replace · Remove (same actions as the Service form attachment). */
const DROP_I = {
  eye:     <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z" /><circle cx="12" cy="12" r="3" /></svg>,
  dl:      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>,
  replace: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 0 1-15.36 6.36L3 16" /><path d="M3 12a9 9 0 0 1 15.36-6.36L21 8" /><polyline points="21 3 21 8 16 8" /><polyline points="3 21 3 16 8 16" /></svg>,
  trash:   <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>,
  clip:    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" /></svg>,
};
const DROP_VIEWABLE = ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif'];
function DropBox({ name, url, size, hint, placeholder, accept, invalid, onPick, onClear, camera }: {
  name?: string; url?: string; size?: number; hint: string; placeholder: string; accept: string; invalid?: boolean;
  onPick: (f: File) => void; onClear?: () => void;
  camera?: { title: string; subject: string; namePrefix: string };
}) {
  const boxRef = useRef<HTMLButtonElement>(null);
  const repRef = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<'box' | 'replace' | null>(null);
  const cam = camera ?? { title: 'Take attachment photo', subject: 'Attachment', namePrefix: 'attachment' };
  const ext = (name?.split('.').pop() || '').toLowerCase();
  const open = (mode: 'view' | 'download') => {
    if (!url) return;
    if (mode === 'view') { window.open(url, '_blank', 'noopener'); return; }
    const a = document.createElement('a'); a.href = url; a.download = name || 'attachment';
    document.body.appendChild(a); a.click(); a.remove();
  };
  const picker = (
    <AttachPicker anchorRef={menu === 'replace' ? repRef : boxRef} open={!!menu} onClose={() => setMenu(null)} accept={accept}
      onFile={f => { setMenu(null); onPick(f); }} camera={cam} />
  );
  if (!name) {
    return (
      <>
        <button type="button" ref={boxRef} className={`acm-drop${invalid ? ' is-invalid' : ''}`} aria-haspopup="menu" aria-expanded={menu === 'box'}
          onClick={() => setMenu(m => (m ? null : 'box'))}>
          <span className="acm-drop__ico">{IC_UP}</span>
          <span className="acm-drop__t">{placeholder}</span>
          <span className="acm-drop__s">{hint}</span>
        </button>
        {picker}
      </>
    );
  }
  return (
    <div className={`acm-drop has-file${invalid ? ' is-invalid' : ''}`}>
      <span className="acm-drop__ico">{DROP_I.clip}</span>
      <span className="acm-drop__info">
        <b title={name}>{name}</b>
        <span>{size != null ? `${size < 1024 * 1024 ? `${(size / 1024).toFixed(1)} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`} · ` : ''}{url && !url.startsWith('blob:') ? 'Attached' : 'Ready to upload'}</span>
      </span>
      <span className="acm-attacts">
        {url && DROP_VIEWABLE.includes(ext) && (
          <Tooltip label="View file"><button type="button" className="acm-attact" aria-label={`View ${name}`} onClick={() => open('view')}>{DROP_I.eye}</button></Tooltip>
        )}
        {url && (
          <Tooltip label="Download file"><button type="button" className="acm-attact" aria-label={`Download ${name}`} onClick={() => open('download')}>{DROP_I.dl}</button></Tooltip>
        )}
        <Tooltip label="Replace file">
          <button type="button" ref={repRef} className="acm-attact" aria-label="Replace file" aria-haspopup="menu" aria-expanded={menu === 'replace'}
            onClick={() => setMenu(m => (m ? null : 'replace'))}>{DROP_I.replace}</button>
        </Tooltip>
        {onClear && (
          <Tooltip label="Remove file"><button type="button" className="acm-attact acm-attact--del" aria-label={`Remove ${name}`} onClick={onClear}>{DROP_I.trash}</button></Tooltip>
        )}
      </span>
      {picker}
    </div>
  );
}

function LocationSubModal({ editing, masters, disallowedTypes, existingEmails = [], existingPhones = [], origin, countryLocked = false, onCountryLocked, customerName, onClose, onSave }:
  { editing: LocationRow | null; masters: MasterLists; disallowedTypes?: string[];
    existingEmails?: string[];
    existingPhones?: string[];
    origin: Origin;
    countryLocked?: boolean;
    onCountryLocked?: () => void;
    customerName: string;
    onClose: () => void; onSave: (rec: Omit<LocationRow, 'id'>) => void }) {
  const toast = useToast();
  const domestic = origin === 'domestic';
  const initialType = editing
    ? editing.type
    : (disallowedTypes?.includes(DEFAULT_ADDRESS_TYPE) ? '' : DEFAULT_ADDRESS_TYPE);
  const [d, setD] = useState<Omit<LocationRow, 'id'>>(() => editing ? { ...editing } : {
    type: initialType, line: '', country: domestic ? DOMESTIC_COUNTRY : '', state: '', city: '', pin: '',
    cpName: '', cpDesignation: '', cpContact: '', cpEmail: '', cpWhatsapp: 'yes' as 'yes' | 'no' | '',
    cardName: '', cardUrl: '',
  });
  const availableAddressTypes = useMemo(() => {
    if (!disallowedTypes || disallowedTypes.length === 0) return masters.addressTypes;
    return masters.addressTypes.filter(t => !disallowedTypes.includes(t.name) || t.name === d.type);
  }, [masters.addressTypes, disallowedTypes, d.type]);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const locFieldRule = (k: string, dd: typeof d): string | null => {
    switch (k) {
      case 'type':
        if (!dd.type) return 'Select address type';
        return null;
      case 'line':
        if (!dd.line.trim()) return 'Enter address';
        if (dd.line.trim().length < 4) return 'Address must be at least 4 characters';
        if (dd.line.trim().length > 75) return 'Address must be 75 characters or fewer';
        if (!/[A-Za-z]/.test(dd.line)) return 'Address must contain at least one letter';
        return null;
      case 'country':
        if (!dd.country) return 'Select country';
        return null;
      case 'state':
        if (!dd.state) {
          return countryHasStates(masters, dd.country)
            ? 'Select state'
            : 'No states found for this country';
        }
        return null;
      case 'city':
        if (!dd.city.trim()) return 'Enter city';
        if (dd.city.trim().length > 30) return 'City must be 30 characters or fewer';
        if (!/^[A-Za-z][A-Za-z .'\-]*$/.test(dd.city.trim()))
          return 'City can contain only letters, spaces, dots, hyphens and apostrophes';
        return null;
      case 'pin':
        return pinError(dd.pin, dd.country) ?? null;
      case 'cpName':
        if (!dd.cpName.trim()) return 'Enter contact person name';
        if (dd.cpName.trim().length > 60) return 'Name must be 60 characters or fewer';
        if (!/^[A-Za-z][A-Za-z .'\-]*$/.test(dd.cpName.trim()))
          return 'Name can contain only letters, spaces, dots, hyphens and apostrophes';
        return null;
      case 'cpDesignation':
        if (!dd.cpDesignation.trim()) return 'Enter designation';
        return null;
      case 'cpContact':
        if (!dd.cpContact.trim()) return 'Enter contact no';
        if (isDomesticCountry(dd.country)) { if (!/^\d{10}$/.test(dd.cpContact)) return 'Enter a valid 10-digit mobile number'; }
        else if (!/^\+?[0-9\s-]{7,15}$/.test(dd.cpContact)) return 'Enter a valid contact no (7–15 digits)';
        if (existingPhones.includes(dd.cpContact.trim()))
          return 'This phone number is already used by another address on this customer';
        return null;
      case 'cpEmail':
        if (!dd.cpEmail.trim()) return 'Enter email id';
        if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}$/.test(dd.cpEmail)) return 'Enter a valid email id';
        if (existingEmails.includes(dd.cpEmail.trim().toLowerCase()))
          return 'This email is already used by another address on this customer';
        return null;
    }
    return null;
  };
  const set = <K extends keyof typeof d>(k: K, v: (typeof d)[K]) => {
    const nextD = { ...d, [k]: v } as typeof d;
    setD(nextD);
    const msg = locFieldRule(k as string, nextD);
    setErrs(prev => {
      const next = { ...prev };
      if (msg) next[k as string] = msg;
      else delete next[k as string];
      return next;
    });
  };
  const selectedCountry = masters.countries.find(c => c.name === d.country);
  const states = selectedCountry
    ? masters.states.filter(s => s.country_id === selectedCountry.id)
    : [];
  const locHasStates = countryHasStates(masters, d.country);
  const countryOpts = domestic
    ? [{ value: DOMESTIC_COUNTRY, label: DOMESTIC_COUNTRY }]
    : optsWith(masters.countries.filter(c => c.name !== DOMESTIC_COUNTRY), d.country);
  const pickCard = (f: File) => {
    const ext = (f.name.split('.').pop() || '').toLowerCase();
    if (!CARD_EXTS.includes(ext)) { toast.error('Unsupported file', 'Business card must be a PDF, JPG, PNG or WEBP file.'); return; }
    if (f.size > CARD_MAX_MB * 1024 * 1024) { toast.error('File too large', `Business card must not exceed ${CARD_MAX_MB} MB.`); return; }
    if (d.cardUrl && d.cardUrl.startsWith('blob:')) { try { URL.revokeObjectURL(d.cardUrl); } catch {} }
    setD(prev => ({ ...prev, cardName: f.name, cardUrl: URL.createObjectURL(f) }));
  };
  const submit = () => {
    const next: Record<string, string> = {};
    const keys = ['type','line','country','state','city','pin','cpName','cpDesignation','cpContact','cpEmail'];
    for (const k of keys) {
      const msg = locFieldRule(k, d);
      if (msg) next[k] = msg;
    }
    setErrs(next);
    if (Object.keys(next).length === 0) { onSave({ ...d, cpWhatsapp: d.cpWhatsapp || 'no' }); return; }
  };
  return (
    <div className="acm-sub-modal acm-cua-ov" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="acm-sub-card acm-doc-sub-card acm-cua-card" role="dialog" aria-modal="true">
        <div className="acm-pop-hd">
          <div className="acm-pop-hd__ico">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/></svg>
          </div>
          <div className="acm-pop-hd__mid">
            <div className="acm-pop-hd__t">{editing ? 'Edit' : 'Add'} Address &amp; Contact Person</div>
            <div className="acm-pop-hd__s">{editing ? 'Update this address and point of contact' : 'Add an address and point of contact'} for {customerName}</div>
          </div>
          <Tooltip label="Close">
            <button type="button" className="acm-sub-close" onClick={onClose} aria-label="Close">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </Tooltip>
        </div>
        <div className="acm-sub-body acm-pop-bd">
          <SubSection icon={IC_PIN} title="ADDRESS DETAILS" sub="Address type, complete address and location">
            <div className="acm-g4">
              <Field label="Address Type" required error={errs.type}>
                <MasterSelect value={d.type} options={optsWith(availableAddressTypes, d.type)} placeholder="Select address type" invalid={!!errs.type} onChange={v => set('type', v)} />
              </Field>
              <div className="acm-s3">
                <Field label="Address" required error={errs.line}><input className={`avm-input${errs.line ? ' acm-input-error' : ''}`} value={d.line} onChange={e => set('line', e.target.value)} placeholder="Enter complete address" maxLength={75} /></Field>
              </div>
              <Field label="Country" required error={errs.country}>
                <div onClickCapture={e => { if (countryLocked) { e.stopPropagation(); onCountryLocked?.(); } }}>
                  <MasterSelect
                    value={d.country}
                    options={countryOpts}
                    disabled={domestic || countryLocked}
                    placeholder="Select country"
                    invalid={!!errs.country}
                    onChange={v => {
                      const nd = { ...d, country: v, state: '' } as typeof d;
                      setD(nd);
                      setErrs(prev => {
                        const next = { ...prev };
                        const c = locFieldRule('country', nd); if (c) next.country = c; else delete next.country;
                        const s = locFieldRule('state', nd);   if (s) next.state = s; else delete next.state;
                        return next;
                      });
                    }} />
                </div>
              </Field>
              <Field label="State" required error={errs.state}>
                <MasterSelect
                  value={d.state}
                  options={(() => {
                    const base = states.map(s => ({ value: s.name, label: s.name }));
                    if (d.state && !base.some(o => o.value === d.state)) return [{ value: d.state, label: d.state }, ...base];
                    return base;
                  })()}
                  placeholder={!d.country ? 'Select country first' : locHasStates ? 'Select state' : 'No states available'}
                  disabled={!d.country || !locHasStates}
                  invalid={!!errs.state}
                  onChange={v => set('state', v)}
                />
              </Field>
              <Field label="City" required error={errs.city}><input className={`avm-input${errs.city ? ' acm-input-error' : ''}`} value={d.city} onChange={e => set('city', e.target.value)} placeholder="Enter city" /></Field>
              <Field label={domestic ? 'PIN Code' : 'ZIP Code'} required error={errs.pin}><input className={`avm-input${errs.pin ? ' acm-input-error' : ''}`} value={d.pin} onChange={e => set('pin', pinSanitize(e.target.value, d.country))} inputMode={domestic ? 'numeric' : 'text'} maxLength={pinMaxLen(d.country)} placeholder={domestic ? 'Enter 6-digit PIN code' : 'Enter ZIP code'} /></Field>
            </div>
          </SubSection>
          <SubSection icon={IC_USER} title="CONTACT PERSON DETAILS" sub="Name, designation and how to reach this person">
            <div className="acm-g4">
              <Field label="Contact Person Name" required error={errs.cpName}><input className={`avm-input${errs.cpName ? ' acm-input-error' : ''}`} value={d.cpName} onChange={e => set('cpName', e.target.value)} placeholder="Full name" /></Field>
              <Field label="Designation" required error={errs.cpDesignation}>
                <input className={`avm-input ${errs.cpDesignation ? 'acm-input-error' : ''}`} placeholder="e.g. Sales Manager" value={d.cpDesignation} onChange={e => set('cpDesignation', e.target.value)} maxLength={60} />
              </Field>
              <Field label="Contact No" required error={errs.cpContact}>{isDomesticCountry(d.country) ? (
                <div className="avm-phone-in">
                  <span className="avm-phone-cc">+91</span>
                  <input className="avm-input avm-phone-field" type="tel" inputMode="numeric" maxLength={10} value={d.cpContact} onChange={e => set('cpContact', e.target.value.replace(/\D/g, '').slice(0, 10))} placeholder="10-digit mobile" />
                </div>
              ) : (
                <input className={`avm-input${errs.cpContact ? ' acm-input-error' : ''}`} type="tel" value={d.cpContact} onChange={e => set('cpContact', e.target.value)} placeholder="7–15 digit mobile" />
              )}</Field>
              <Field label="Email Id" required error={errs.cpEmail}><input className={`avm-input${errs.cpEmail ? ' acm-input-error' : ''}`} type="email" value={d.cpEmail} onChange={e => set('cpEmail', e.target.value)} placeholder="name@company.com" /></Field>
              <Field label="WhatsApp Enabled?" required>
                <WaToggle value={d.cpWhatsapp} onChange={v => set('cpWhatsapp', v)} />
              </Field>
              <div className="acm-s3">
                <div className="acm-field avm-field">
                  <span className="avm-field-label">Attachment (Business Card) <span className="acm-opt">Optional</span></span>
                  <DropBox
                    name={d.cardName}
                    url={d.cardUrl}
                    camera={{ title: 'Take business card photo', subject: 'Business card', namePrefix: 'business-card' }}
                    hint="PDF, JPG or PNG · up to 10 MB"
                    placeholder="Click to upload business card"
                    accept=".pdf,.jpg,.jpeg,.png,.webp"
                    onPick={pickCard}
                    onClear={() => setD(prev => ({ ...prev, cardName: '', cardUrl: '' }))}
                  />
                </div>
              </div>
            </div>
          </SubSection>
        </div>
        <div className="acm-pop-ft">
          <span className="acm-pop-ft__note">{IC_INFO}Fields marked * are required</span>
          <div className="acm-pop-ft__b">
            <button type="button" className="acm-btn-mini-cancel" onClick={onClose}>Cancel</button>
            <button type="button" className="acm-btn-save acm-doc-save" onClick={submit}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><polyline points="20 6 9 17 4 12"/></svg>
              {editing ? 'Update' : 'Save'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function ReadInline({ label, value, span, node: rich, tip }: { label: string; value?: string | null; span?: number; node?: React.ReactNode; tip?: React.ReactNode }) {
  const v = (value ?? '').toString().trim();
  const node = (
    <div className="acm-hs-inline" style={span ? { gridColumn: `span ${span}` } : undefined}>
      <span className="acm-hs-inline-lbl">{label} :</span>
      <span className={`acm-hs-inline-val ${!v ? 'is-empty' : ''}`}>{v ? (rich ?? v) : '—'}</span>
    </div>
  );
  const tipLabel = <span style={{ fontWeight: 500 }}>{tip ? <>{label}: {tip}</> : `${label}: ${v}`}</span>;
  return v ? <Tooltip label={tipLabel}>{node}</Tooltip> : node;
}

/* "What We Did in the Previous Stages" — prototype cposum stage card: numbered header + Completed badge,
   field groups in a 4-column grid (label over value, "— Not provided" when empty). */
function SumField({ label, value, span, full }: { label: string; value?: React.ReactNode; span?: number; full?: boolean }) {
  const empty = value == null || (typeof value === 'string' && !value.trim());
  return (
    <div className={`acm-sumf${full ? ' is-full' : ''}`} style={span ? { gridColumn: `span ${span}` } : undefined}>
      <div className="acm-sumf__l">{label}</div>
      <div className={`acm-sumf__v${empty ? ' is-empty' : ''}`}>{empty ? '— Not provided' : value}</div>
    </div>
  );
}
function HistoryStage1({ form, locations, customerId, segments = [], domestic, linked, sameAs }: { form: any; locations: LocationRow[]; customerId?: string; segments?: MasterOpt[]; domestic: boolean; linked?: LinkCust[]; sameAs?: boolean }) {
  const W = usePartyWords();
  const segItems = (form.coSeg ?? []).map((v: string) => segments.find(s => String(s.id) === String(v))).filter(Boolean) as MasterOpt[];
  const hasPrimary = !!(form.addr || '').trim() || !!(form.cpName || '').trim();
  const count = (hasPrimary ? 1 : 0) + locations.length;
  const all = [
    ...(hasPrimary ? [{ type: form.addrType, cpName: form.cpName, city: form.city }] : []),
    ...locations.map(l => ({ type: l.type, cpName: l.cpName, city: l.city })),
  ].map(a => `${a.type ? a.type + ' — ' : ''}${a.cpName}${a.city ? ` (${a.city})` : ''}`).join(', ');
  const check = <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>;
  return (
    <div className="acm-sum-stage">
      <div className="acm-sum-stage__hd">
        <span className="acm-sum-stage__num">01</span>
        <span className="acm-sum-stage__t">{W.Noun} Legal Identity</span>
        <span className="acm-sum-stage__done">{check} Completed</span>
      </div>
      <div className="acm-sum-stage__bd">
        <div className="acm-sum-grp">
          <div className="acm-sum-grp__t">Basic Company Details</div>
          <div className="acm-sum-grid">
            <SumField label="Company Name"       value={form.coName} />
            <SumField label="Company Legal Name" value={form.coLegal} />
            <SumField label="Company Website"    value={form.coWeb} />
            <SumField label={`${W.Noun} Segment`} value={segItems.map(s => s.name).join(', ')} />
            <SumField label={`${W.Noun} Category`} value={form.coType} />
            <SumField label="Classification & Flags" value={form.coClass} />
            <SumField label="Risk Level"         value={form.coRisk} />
            {domestic
              ? <SumField label="GST Number" value={form.coGstNumber} />
              : <SumField label="Tax Identification Number (TIN)" value={form.coTin} />}
            <SumField label="Origin"             value={domestic ? 'Domestic' : 'International'} />
            <SumField label="Edit Reference"     value={customerId || `New ${W.Noun}`} span={3} />
          </div>
        </div>
        {linked && (
          <div className="acm-sum-grp">
            <div className="acm-sum-grp__t">Linked Customers</div>
            <div className="acm-sum-grid">
              <SumField label="Linked Customers" value={linked.length ? `${linked.length} linked` : ''} />
              <SumField label="Primary Customer" value={linked[0] ? `${linked[0].name}${linked[0].id ? ` · ${linked[0].id}` : ''}` : ''} />
              <SumField label="Same as Customer" value={sameAs && linked[0] ? `Yes — copied from ${linked[0].name}` : 'No'} span={2} />
              {linked.length > 1 && <SumField label="All Linked Customers" value={linked.map(c => (c.id ? `${c.name} (${c.id})` : c.name)).join(', ')} full />}
            </div>
          </div>
        )}
        <div className="acm-sum-grp">
          <div className="acm-sum-grp__t">Address &amp; Contact Person Details</div>
          <div className="acm-sum-grid">
            <SumField label="Addresses & Contacts" value={count ? `${count} added` : ''} />
            <SumField label="Primary Contact"      value={hasPrimary ? `${form.cpName}${form.cpDesig ? ' · ' + form.cpDesig : ''}` : ''} />
            <SumField label="Contact No"           value={hasPrimary ? form.cpTel : ''} />
            <SumField label="Email"                value={hasPrimary ? form.cpEmail : ''} />
            {count > 0 && <SumField label="All Addresses & Contacts" value={all} full />}
          </div>
        </div>
      </div>
    </div>
  );
}

function Field({ label, tag, required, children, error, fieldKey }: { label: string; tag?: React.ReactNode; required?: boolean; children: React.ReactNode; error?: string; fieldKey?: string }) {
  return (
    <div className={`acm-field avm-field avm-master-select${error ? ' has-error' : ''}`} data-field={fieldKey}>
      <span className="avm-field-label">{label}{tag}{required && <span className="avm-req">*</span>}</span>
      {children}
      {error && <span className="avm-field-error" title={error}><i className="ri-error-warning-line" /> {error}</span>}
    </div>
  );
}

function BustedLink({ url, path, label = 'View', className = 'acm-attach-link' }:
  { url?: string | null; path?: string | null; label?: string; className?: string }) {
  const href = url || (path ? resolveFileUrl(path) : '');
  if (!href) return <span style={{ color: '#9ca3af' }}>—</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
      onClick={(e) => {
        e.preventDefault();
        const sep = href.includes('?') ? '&' : '?';
        window.open(`${href}${sep}t=${Date.now()}`, '_blank', 'noopener,noreferrer');
      }}
    >
      {label}
    </a>
  );
}

function TruncatedCell({ text, max = 28, mono = false }: { text: string; max?: number; mono?: boolean }) {
  const t = (text ?? '').trim();
  if (!t) return <span style={{ color: '#9ca3af' }}>—</span>;
  const style: React.CSSProperties | undefined = mono
    ? { fontFamily: 'ui-monospace, "JetBrains Mono", monospace', fontSize: 11.5 }
    : undefined;
  if (t.length <= max) return <span style={style}>{t}</span>;
  return (
    <Tooltip label={t} maxWidth={320}>
      <span style={style}>{t.slice(0, max - 1)}…</span>
    </Tooltip>
  );
}

const SCOPED_CSS = `
/* ═════ Customer form v2 (Kryptone_V2 prototype) ═════ */
/* Form body / pop-ups / picker scrollbar: light teal, 6px. Chrome would use scrollbar-color/width over
   ::-webkit-scrollbar (and "thin" is wider than 6px), so the standard properties are for Firefox only. */
/* reset the shell's / dark theme's standard scrollbar props so Chromium uses the 6px webkit bar */
html .acm-root .acm-body, html .acm-cua-card .acm-pop-bd, html .acm-och-box { scrollbar-width: auto; scrollbar-color: auto; }
@supports (-moz-appearance: none) {
  html .acm-root .acm-body, html .acm-cua-card .acm-pop-bd, html .acm-och-box { scrollbar-width: thin; scrollbar-color: #a5e6f1 transparent; }
}
.acm-root .acm-body::-webkit-scrollbar, .acm-cua-card .acm-pop-bd::-webkit-scrollbar, .acm-och-box::-webkit-scrollbar { width: 6px; height: 6px; }
.acm-root .acm-body::-webkit-scrollbar-track, .acm-cua-card .acm-pop-bd::-webkit-scrollbar-track, .acm-och-box::-webkit-scrollbar-track { background: #f0fbfd; border-radius: 99px; }
.acm-root .acm-body::-webkit-scrollbar-thumb, .acm-cua-card .acm-pop-bd::-webkit-scrollbar-thumb, .acm-och-box::-webkit-scrollbar-thumb { background: #a5e6f1; border-radius: 99px; }
.acm-root .acm-body::-webkit-scrollbar-thumb:hover, .acm-cua-card .acm-pop-bd::-webkit-scrollbar-thumb:hover, .acm-och-box::-webkit-scrollbar-thumb:hover { background: #67e8f9; }
.acm-root .acm-body::-webkit-scrollbar-button, .acm-cua-card .acm-pop-bd::-webkit-scrollbar-button { display: none; height: 0; width: 0; }
[data-bs-theme="dark"] .acm-root .acm-body::-webkit-scrollbar-track, [data-bs-theme="dark"] .acm-cua-card .acm-pop-bd::-webkit-scrollbar-track { background: rgba(34,211,238,.05); }
[data-bs-theme="dark"] .acm-root .acm-body::-webkit-scrollbar-thumb, [data-bs-theme="dark"] .acm-cua-card .acm-pop-bd::-webkit-scrollbar-thumb { background: rgba(34,211,238,.35); }
/* Stage 1 stacks its sections in the scrolling body: they keep their height (no squeeze-and-clip). */
.acm-body > .acm-section { flex-shrink: 0; }
body.po-supplier-teal .master-select-badge-pop-item { background: #cffafe; color: #0e7490; }
/* Single-select dropdowns (MasterSelect) — prototype "td" dropdown: teal field, menu, search and options.
   Scoped to body.po-supplier-teal (set while this form is open) because the menu portals to <body>. */
body.po-supplier-teal .acm-root .master-select-toggle, body.po-supplier-teal .acm-sub-modal .master-select-toggle { border-color: #dfeaf0; background: #fbfdfe; box-shadow: inset 0 1px 2px rgba(15,23,42,.04); }
body.po-supplier-teal .master-select-toggle:hover:not(:disabled) { border-color: #a5e4f0; box-shadow: none; }
body.po-supplier-teal .master-select-wrap.show .master-select-toggle { border-color: #22d3ee !important; background: #fff; box-shadow: 0 0 0 4px rgba(34,211,238,.14) !important; }
body.po-supplier-teal .master-select-chev, body.po-supplier-teal .master-select-wrap.show .master-select-chev { color: #0891b2; }
body.po-supplier-teal .master-select-menu.dropdown-menu { padding: 0 !important; border: 1px solid #c9ebf2 !important; border-radius: 14px !important; overflow: hidden; box-shadow: 0 22px 50px -14px rgba(8,47,73,.45), 0 4px 12px rgba(8,145,178,.12) !important; }
body.po-supplier-teal .master-select-search { margin: 8px; }
body.po-supplier-teal .master-select-search-input { height: 36px; border-radius: 10px; background: #f3fbfd; border: 1px solid #d7eef4; color: #0f172a; font-weight: 600; font-size: 12px; }
body.po-supplier-teal .master-select-search-input:focus { border-color: #22d3ee; box-shadow: 0 0 0 3px rgba(34,211,238,.14); background: #fff; }
body.po-supplier-teal .master-select-search-icon { color: #0891b2; }
body.po-supplier-teal .master-select-list { padding: 4px 6px 6px; }
body.po-supplier-teal .master-select-list::-webkit-scrollbar-thumb { background: #bfe3ec; }
body.po-supplier-teal .master-select-item { display: flex !important; align-items: center; gap: 8px; padding: 9px 10px !important; border-radius: 9px !important; font-size: 12.5px !important; font-weight: 600; color: #1e293b !important; }
body.po-supplier-teal .master-select-item:hover, body.po-supplier-teal .master-select-item:focus { background: #ecfeff !important; color: #0e7490 !important; }
body.po-supplier-teal .master-select-item.active { background: linear-gradient(135deg, #e0f7fb, #ecfeff) !important; color: #0c4a5e !important; font-weight: 800; }
body.po-supplier-teal .master-select-item.active::after { content: ''; margin-left: auto; flex: 0 0 18px; width: 18px; height: 18px; border-radius: 50%; background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23fff' stroke-width='3.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='20 6 9 17 4 12'/%3E%3C/svg%3E") center/10px 10px no-repeat, linear-gradient(135deg, #22d3ee, #0891b2); }
body.po-supplier-teal .master-select-empty { padding: 16px; text-align: center; font-size: 11.5px; font-weight: 600; color: #94a3b8; }
[data-bs-theme="dark"] body.po-supplier-teal .master-select-menu.dropdown-menu { border-color: rgba(34,211,238,.22) !important; }
[data-bs-theme="dark"] body.po-supplier-teal .master-select-search-input { background: rgba(34,211,238,.06); border-color: rgba(34,211,238,.2); color: #e2f4f7; }
[data-bs-theme="dark"] body.po-supplier-teal .master-select-item { color: #e2f4f7 !important; }
[data-bs-theme="dark"] body.po-supplier-teal .master-select-item:hover, [data-bs-theme="dark"] body.po-supplier-teal .master-select-item:focus, [data-bs-theme="dark"] body.po-supplier-teal .master-select-item.active { background: rgba(34,211,238,.14) !important; color: #fff !important; }
/* 4 / 3 / 2-column grids with 8px rhythm; .acm-s3 spans three columns */
.acm-g4, .acm-g3, .acm-g2 { display: grid; gap: 12px 14px; align-items: start; }
.acm-g4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.acm-g3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.acm-g2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.acm-g4 > .acm-s3 { grid-column: span 3; }
.acm-g4 > * , .acm-g3 > *, .acm-g2 > * { min-width: 0; }
.acm-opt { margin-left: 6px; font-size: 10px; font-weight: 600; color: #94a3b8; text-transform: none; letter-spacing: 0; }

/* Origin chip in the form header */
.acm-origin-chip { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px; border-radius: 999px; font-size: 11.5px; font-weight: 700; color: #0f766e; background: #ecfdf5; border: 1px solid #a7f3d0; white-space: nowrap; }
.acm-origin-chip.is-intl { color: #3730a3; background: #eef2ff; border-color: #c7d2fe; }
.acm-origin-chip i { font-size: 14px; }

/* Customer Segment dropdown (prototype sfseg) */
.acm-multi-pill { display: inline-flex; align-items: center; height: 18px; padding: 0 8px; margin-left: 6px; border-radius: 999px; border: 1px solid #67e8f9; background: linear-gradient(135deg, #cffafe, #a5f3fc); color: #0e7490; font: 800 8.5px/1 'DM Sans', sans-serif; letter-spacing: .425px; text-transform: uppercase; vertical-align: middle; }
.acm-sfseg { position: relative; width: 100%; }
.acm-sfseg__trig { width: 100%; display: flex; align-items: center; height: 40px; padding: 0 36px 0 8px; border-radius: 10px; border: 1px solid #dfeaf0; background: #fbfdfe url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%230891b2' stroke-width='2.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E") no-repeat calc(100% - 13px) 50%/12px 12px; box-shadow: inset 0 1px 2px rgba(15,23,42,.04); cursor: pointer; text-align: left; font: inherit; }
.acm-sfseg.is-open .acm-sfseg__trig { border-color: #22d3ee; box-shadow: 0 0 0 3px rgba(34,211,238,.16); background-color: #fff; }
.acm-sfseg.is-invalid .acm-sfseg__trig { border-color: #ef4444; }
.acm-sfseg__val { display: flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden; }
.acm-sfseg__ph { padding-left: 4px; font: 600 12.5px/1 'DM Sans', sans-serif; color: #9fb0bf; }
.acm-sfseg__tag { display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 10px 0 4px; border-radius: 999px; border: 1px solid #bfe9f1; background: #ecfeff; color: #0e7490; font: 700 11px/1 'DM Sans', sans-serif; white-space: nowrap; max-width: 150px; min-width: 0; flex-shrink: 1; }
.acm-sfseg__tag > span { overflow: hidden; text-overflow: ellipsis; }
.acm-sfseg__tag b { flex-shrink: 0; height: 16px; padding: 0 6px; border-radius: 999px; background: linear-gradient(135deg, #22d3ee, #0891b2); color: #fff; font: 800 9px/16px 'DM Sans', sans-serif; }
.acm-sfseg__more { flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center; min-width: 24px; height: 22px; padding: 0 7px; border-radius: 999px; background: linear-gradient(135deg, #22d3ee, #0891b2); color: #fff; font: 900 10.5px/1 'DM Sans', sans-serif; }
.acm-sfseg-panel { position: fixed; z-index: 10060; max-height: 340px; display: flex; flex-direction: column; border-radius: 14px; background: #fff; border: 1px solid #c4ecf4; box-shadow: 0 24px 48px -16px rgba(8,80,110,.35); overflow: hidden; font-family: 'DM Sans', sans-serif; }
.acm-sfseg-search { display: flex; align-items: center; gap: 8px; margin: 10px 10px 6px; padding: 0 12px; height: 40px; flex-shrink: 0; border-radius: 10px; background: #f4fbfd; border: 1px solid #d4eef4; color: #0891b2; }
.acm-sfseg-search input { flex: 1; height: 100%; padding: 0; border: 0; outline: 0; background: transparent; font: 500 12.5px 'DM Sans', sans-serif; color: #0f172a; }
.acm-sfseg-search input::placeholder { font-weight: 600; color: #9fb0bf; }
.acm-sfseg-list { flex: 1; overflow: auto; padding: 0 6px 6px; }
.acm-sfseg-list::-webkit-scrollbar { width: 6px; }
.acm-sfseg-list::-webkit-scrollbar-track { background: #f0fbfd; border-radius: 99px; }
.acm-sfseg-list::-webkit-scrollbar-thumb { background: #a5e6f1; border-radius: 99px; }
.acm-sfseg-list::-webkit-scrollbar-button { display: none; height: 0; }
@supports (-moz-appearance: none) { .acm-sfseg-list { scrollbar-width: thin; scrollbar-color: #a5e6f1 transparent; } }
.acm-sfseg-grp { padding: 8px 8px 4px; font: 800 9.5px/1 'DM Sans', sans-serif; letter-spacing: .7px; text-transform: uppercase; color: #0e7490; }
.acm-sfseg-opt { width: 100%; display: flex; align-items: center; gap: 10px; padding: 8px; border: 0; border-radius: 9px; background: transparent; cursor: pointer; text-align: left; font: inherit; }
/* Disabled rows sit inside a Tooltip wrapper — let it fill the row so the regulatory badge stays on the right. */
.acm-sfseg-list > :not(.acm-sfseg-opt):not(.acm-sfseg-empty):not(.acm-sfseg-grp) { display: flex !important; width: 100%; }
.acm-sfseg-list > :not(.acm-sfseg-opt) > .acm-sfseg-opt { flex: 1 1 auto; width: 100%; }
.acm-sfseg-opt:hover { background: #f3fbfd; }
.acm-sfseg-opt.is-on { background: #ecfeff; }
.acm-sfseg-opt.is-disabled { cursor: not-allowed; opacity: .45; }
.acm-sfseg-opt.is-disabled:hover { background: transparent; }
.acm-sfseg-box { width: 18px; height: 18px; flex-shrink: 0; border-radius: 6px; border: 1.5px solid #a5dfeb; background: #fff; display: inline-flex; align-items: center; justify-content: center; color: transparent; }
.acm-sfseg-opt.is-on .acm-sfseg-box { background: linear-gradient(135deg, #22d3ee, #0891b2); border-color: transparent; color: #fff; }
.acm-sfseg-chip { flex-shrink: 0; font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 10.5px; font-weight: 800; color: #0e7490; background: #ecfeff; border: 1px solid #bfe9f1; border-radius: 6px; padding: 2px 6px; }
.acm-sfseg-opt__t { flex: 1; min-width: 0; font: 600 12.5px/1.2 'DM Sans', sans-serif; color: #0f172a; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.acm-sfseg-opt.is-on .acm-sfseg-opt__t { font-weight: 800; color: #0c2c3a; }
.acm-sfseg-reg { margin-left: auto; flex-shrink: 0; display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border-radius: 999px; font: 800 9.5px/1 'DM Sans', sans-serif; white-space: nowrap; }
.acm-sfseg-reg.is-hi { color: #b91c1c; background: #fef2f2; border: 1px solid #fecaca; }
.acm-sfseg-reg.is-lo { color: #047857; background: #ecfdf5; border: 1px solid #a7f3d0; }
.acm-sfseg-empty { padding: 16px; text-align: center; font: 600 12px 'DM Sans', sans-serif; color: #94a3b8; }
.acm-sfseg-ft { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-top: 1px solid #e8f3f6; background: #fbfeff; }
.acm-sfseg-ft span { flex: 1; font: 700 11px 'DM Sans', sans-serif; color: #0e7490; }
.acm-sfseg-ft button { height: 32px; padding: 0 14px; border-radius: 9px; font: 800 11.5px/1 'DM Sans', sans-serif; cursor: pointer; }
.acm-sfseg-ft__clr { border: 1px solid #d4eef4; background: #fff; color: #0e7490; }
.acm-sfseg-ft__done { border: 0; color: #fff; background: linear-gradient(135deg, #0e7490, #0891b2 60%, #22c3dd); box-shadow: 0 6px 14px -8px rgba(8,145,178,.8); }
[data-bs-theme="dark"] .acm-sfseg__trig { background-color: #0f2530; border-color: rgba(34,211,238,.22); }
[data-bs-theme="dark"] .acm-sfseg-panel { background: #10202a; border-color: rgba(34,211,238,.22); }
[data-bs-theme="dark"] .acm-sfseg-search { background: rgba(34,211,238,.06); border-color: rgba(34,211,238,.18); }
[data-bs-theme="dark"] .acm-sfseg-search input, [data-bs-theme="dark"] .acm-sfseg-opt__t { color: #e2f4f7; }
[data-bs-theme="dark"] .acm-sfseg-opt.is-on .acm-sfseg-opt__t { color: #fff; }
[data-bs-theme="dark"] .acm-sfseg-opt:hover, [data-bs-theme="dark"] .acm-sfseg-opt.is-on { background: rgba(34,211,238,.10); }
[data-bs-theme="dark"] .acm-sfseg-box { background: transparent; border-color: rgba(34,211,238,.4); }
[data-bs-theme="dark"] .acm-sfseg-ft { background: rgba(34,211,238,.04); border-top-color: rgba(34,211,238,.14); }
[data-bs-theme="dark"] .acm-sfseg-ft__clr { background: transparent; border-color: rgba(34,211,238,.3); color: #67e8f9; }

/* Address & Contact Person list */
.acm-count-pill { display: inline-flex; align-items: center; justify-content: center; min-width: 20px; height: 18px; padding: 0 6px; margin-left: 6px; border-radius: 999px; background: #0891b2; color: #fff; font-size: 10.5px; font-weight: 800; vertical-align: middle; }
.acm-section-err { box-shadow: 0 0 0 1.5px rgba(239,68,68,.55) inset; }
.acm-addr-err { margin: 0 14px 8px; padding: 8px 12px; border-radius: 8px; background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; font-size: 12px; font-weight: 600; display: flex; align-items: center; gap: 6px; }
.acm-empty-card { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: 28px 16px; text-align: center; }
.acm-empty-card__ico { width: 48px; height: 48px; border-radius: 14px; display: inline-flex; align-items: center; justify-content: center; background: #ecfeff; color: #0891b2; }
.acm-empty-card__t { font-size: 13.5px; font-weight: 700; color: #0f2b3d; }
.acm-empty-card__s { font-size: 12px; color: #64748b; }
.acm-cua-tbl { min-width: 980px; }
.acm-cua-tbl th, .acm-cua-tbl td { text-align: center; }
.acm-cua-tbl th.is-l, .acm-cua-tbl td.is-l { text-align: left; }
/* Sr. No: prototype whm-sr chip (light teal, not the dark dt-serial square). */
.acm-cua-tbl .dt-serial.dt-serial { display: inline-flex; align-items: center; justify-content: center; min-width: 24px; height: 24px; padding: 0 9px; border-radius: 7px; background: #ecfeff; border: 1px solid #bfe9f1; color: #0e7490; font: 800 10.5px/1 'DM Sans', sans-serif; box-shadow: none; }
[data-bs-theme="dark"] .acm-cua-tbl .dt-serial.dt-serial { background: rgba(34,211,238,.1); border-color: rgba(34,211,238,.3); color: #67e8f9; }
/* Row actions: same as the Customer list's action buttons (.cul-act / .cul-act--edit): 40px, teal. */.acm-cua-tbl .acm-row-actions { display: inline-flex; align-items: center; justify-content: center; gap: 8px; }.acm-cua-tbl .acm-row-btn.acm-row-btn { width: 40px; height: 40px; min-width: 40px; padding: 0; border: 0; border-radius: 10px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; color: #0e7490; background: linear-gradient(150deg, #ffffff 0%, #e6fafd 100%); box-shadow: 0 2px 6px -2px rgba(8,145,178,.35), inset 0 1px 0 #fff; transition: background .18s, color .18s, transform .18s, box-shadow .18s; }.acm-cua-tbl .acm-row-btn.acm-row-btn svg { width: 16px; height: 16px; stroke-width: 2.3; }.acm-cua-tbl .acm-row-btn.acm-row-btn:hover { color: #fff; transform: translateY(-1px); background: linear-gradient(140deg, #22d3ee 0%, #0891b2 55%, #0e7490 100%); box-shadow: 0 8px 16px -6px rgba(8,145,178,.7), inset 0 1px 0 rgba(255,255,255,.3); }.acm-cua-tbl .acm-row-btn.acm-row-btn:not(.acm-row-btn-del) { color: #fff; background: linear-gradient(140deg, #22d3ee 0%, #0891b2 55%, #0e7490 100%); box-shadow: 0 6px 12px -6px rgba(8,145,178,.75), inset 0 1px 0 rgba(255,255,255,.3); }.acm-cua-tbl .acm-row-btn.acm-row-btn:not(.acm-row-btn-del):hover { background: linear-gradient(140deg, #0891b2, #0e7490 60%, #0b4f63); }[data-bs-theme="dark"] .acm-cua-tbl .acm-row-btn.acm-row-btn-del { background: #0c1a22; box-shadow: inset 0 0 0 1px rgba(34,211,238,.3); color: #67e8f9; }
.acm-cua-ad { display: flex; align-items: center; gap: 12px; min-width: 260px; max-width: 380px; }
.acm-cua-ad__ico { flex: 0 0 36px; width: 36px; height: 36px; border-radius: 10px; display: inline-flex; align-items: center; justify-content: center; background: linear-gradient(140deg, #22d3ee, #0891b2); color: #fff; box-shadow: 0 6px 12px -6px rgba(8,145,178,.7); }
.acm-cua-ad__b { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.acm-cua-ad__type { display: inline-flex; align-items: center; gap: 6px; font-size: 10px; font-weight: 800; letter-spacing: .5px; text-transform: uppercase; color: #0891b2; }
.acm-cua-ad__l { font-size: 12.5px; font-weight: 700; color: #0f2b3d; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.acm-cua-ad__meta { display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 500; color: #64748b; white-space: nowrap; }
.acm-cua-ad__meta i { width: 3px; height: 3px; border-radius: 50%; background: #67e8f9; flex: 0 0 3px; }
.acm-cua-zip { display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: 5px; background: #ecfeff; border: 1px solid #bfeaf2; color: #0e7490; font-weight: 700; font-size: 10px; }
.acm-cua-cp { display: flex; align-items: center; gap: 10px; }
.acm-cua-cp b { display: block; font-size: 12.5px; color: #0f2b3d; }
.acm-cua-cp small { display: block; font-size: 11px; color: #64748b; }
.acm-cua-av { flex: 0 0 30px; width: 30px; height: 30px; border-radius: 9px; display: grid; place-items: center; background: linear-gradient(135deg, #22d3ee, #0891b2 60%, #0e7490); color: #fff; font-size: 11px; font-weight: 800; box-shadow: 0 4px 10px -4px rgba(8,145,178,.6); }
.acm-cua-cd { display: inline-flex; flex-direction: column; gap: 5px; align-items: flex-start; }
.acm-cua-cd span { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; color: #0f2b3d; white-space: nowrap; }
.acm-cua-cd svg { color: #0891b2; flex: 0 0 auto; }
.acm-wa-pill { display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 9px; border-radius: 999px; font: 700 10.5px/1 'DM Sans', sans-serif; background: #f1f5f9; border: 1px solid #e2e8f0; color: #64748b; white-space: nowrap; box-sizing: border-box; }
.acm-wa-pill i { width: 6px; height: 6px; flex: 0 0 6px; border-radius: 50%; background: #94a3b8; }
.acm-wa-pill.is-on { background: #d1fae5; border-color: #a7f3d0; color: #047857; }
.acm-wa-pill.is-on i { background: #10b981; box-shadow: 0 0 0 3px rgba(16,185,129,.18); }
[data-bs-theme="dark"] .acm-wa-pill { background: rgba(148,163,184,.1); border-color: rgba(148,163,184,.25); color: #94a3b8; }
[data-bs-theme="dark"] .acm-wa-pill.is-on { background: rgba(16,185,129,.14); border-color: rgba(16,185,129,.35); color: #6ee7b7; }
.acm-cua-file { display: inline-flex; align-items: center; gap: 6px; max-width: 200px; height: 28px; padding: 0 4px 0 8px; border-radius: 8px; background: #ecfeff; border: 1px solid #bfeaf2; color: #0e7490; font-size: 11.5px; font-weight: 600; }
.acm-cua-file__n { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.acm-cua-file__b { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: 6px; border: none; background: #fff; color: #0e7490; cursor: pointer; text-decoration: none; flex: 0 0 auto; }
.acm-cua-file__b:hover { background: #0891b2; color: #fff; }
.acm-cua-none { font-size: 11.5px; color: #94a3b8; font-weight: 600; }
/* "Not attached" — prototype sfc-bc--none pill */
.acm-cua-nofile { display: inline-flex; align-items: center; height: 28px; padding: 0 10px; border-radius: 8px; border: 1px solid #e2e8f0; background: #f8fafc; color: #94a3b8; font: 600 11px/1 'DM Sans', sans-serif; white-space: nowrap; box-sizing: border-box; }
[data-bs-theme="dark"] .acm-cua-nofile { background: rgba(148,163,184,.08); border-color: rgba(148,163,184,.22); color: #94a3b8; }
.acm-mono { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 12px; letter-spacing: .02em; }
.acm-proof-pill { display: inline-flex; align-items: center; height: 24px; padding: 0 10px; border-radius: 999px; background: #ecfeff; border: 1px solid #bfeaf2; color: #0e7490; font-size: 11px; font-weight: 700; text-decoration: none; }
.acm-proof-pill:hover { background: #0891b2; color: #fff; }

/* Prototype pop-up (Address & Contact Person, GST Scrutiny, Bank Details) */
.acm-cua-ov { z-index: 10001; }
.acm-cua-card { width: min(1100px, 96vw) !important; max-height: 90vh; display: flex; flex-direction: column; }
.acm-pop-hd { display: flex; align-items: center; gap: 12px; padding: 14px 16px; background: radial-gradient(circle at 88% 15%, rgba(255,255,255,.14) 0%, transparent 45%), radial-gradient(circle at 10% 95%, rgba(255,255,255,.08) 0%, transparent 40%), linear-gradient(120deg, #0b4f63 0%, #0e7490 38%, #0891b2 70%, #22d3ee 100%); color: #fff; }
.acm-pop-hd__ico { flex: 0 0 40px; width: 40px; height: 40px; border-radius: 12px; display: inline-flex; align-items: center; justify-content: center; background: rgba(255,255,255,.16); color: #fff; }
.acm-pop-hd__mid { flex: 1; min-width: 0; }
.acm-pop-hd__t { font-size: 15px; font-weight: 800; letter-spacing: .01em; }
.acm-pop-hd__s { font-size: 12px; opacity: .85; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.acm-pop-hd .acm-sub-close { background: rgba(255,255,255,.16); color: #fff; border-color: rgba(255,255,255,.3); }
.acm-pop-bd { display: flex; flex-direction: column; gap: 8px; padding: 8px !important; overflow-y: auto; }
.acm-pop-bd.is-busy { pointer-events: none; opacity: .7; }
.acm-pop-sec { margin: 0 !important; }
.acm-pop-ft { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 16px; border-top: 1px solid #cffafe; }
.acm-pop-ft__note { display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; color: #64748b; }
.acm-pop-ft__b { display: flex; gap: 8px; }
.acm-pop-ft .acm-btn-save { display: inline-flex; align-items: center; gap: 6px; }

/* WhatsApp toggle — input height */
.acm-wa-tg { display: flex; align-items: center; gap: 10px; width: 100%; height: 42px; padding: 0 12px; border-radius: 12px; border: 1px dashed #d4e6ec; background: #f6fafb; cursor: pointer; font: inherit; box-sizing: border-box; transition: background .15s, border-color .15s; }
.acm-wa-tg:hover { border-color: #c4e3ec; background: #fff; }
.acm-wa-tg.is-on { border: 1px solid #bfe9f1; background: linear-gradient(135deg, #ecfeff, #f0fdfa); }
.acm-wa-tg__sw { position: relative; width: 42px; height: 24px; flex: 0 0 42px; border-radius: 999px; background: #cbd5e1; transition: background .2s; }
.acm-wa-tg__sw span { position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: linear-gradient(180deg, #fff, #f1f5f9); box-shadow: 0 2px 4px rgba(15,23,42,.25); transition: transform .2s; }
.acm-wa-tg.is-on .acm-wa-tg__sw { background: linear-gradient(135deg, #22d3ee, #0891b2 60%, #0e7490); box-shadow: inset 0 1px 2px rgba(0,0,0,.15), 0 0 0 3px rgba(34,211,238,.15); }
.acm-wa-tg.is-on .acm-wa-tg__sw span { transform: translateX(18px); }
.acm-wa-tg__st { font-size: 12px; font-weight: 700; color: #94a3b8; }
.acm-wa-tg.is-on .acm-wa-tg__st { color: #0e7490; font-weight: 800; }

/* Drop box (business card / bank proof) — input height */
.acm-drop { position: relative; display: flex; align-items: center; gap: 10px; height: 42px; padding: 0 12px 0 6px; border-radius: 12px; border: 1.5px dashed #a5e9f3; background: #f5fdfe; cursor: pointer; min-width: 0; box-sizing: border-box; transition: background .15s, border-color .15s; }
.acm-drop:hover { background: #ecfeff; border-color: #22d3ee; }
.acm-drop.is-invalid { border-color: #ef4444; background: #fef2f2; }
.acm-drop.has-file { border-style: solid; border-color: #a5e9f3; background: #fff; }
.acm-drop__ico { flex: 0 0 28px; width: 28px; height: 28px; border-radius: 8px; display: grid; place-items: center; background: linear-gradient(135deg, #22d3ee, #0891b2 60%, #0e7490); color: #fff; }
.acm-drop__t { font-size: 12.5px; font-weight: 800; color: #0e7490; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; max-width: 60%; }
.acm-drop__s { margin-left: auto; font-size: 10.5px; font-weight: 600; color: #64748b; white-space: nowrap; }
button.acm-drop { width: 100%; font: inherit; text-align: left; }
.acm-drop__info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.acm-drop__info b { font: 800 12.5px/1.2 'DM Sans', sans-serif; color: #0e7490; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.acm-drop__info span { font: 600 10.5px/1.2 'DM Sans', sans-serif; color: #64748b; white-space: nowrap; }
.acm-drop.has-file { cursor: default; padding-right: 6px; }
.acm-attacts { flex: 0 0 auto; display: flex; align-items: center; gap: 6px; padding-left: 10px; border-left: 1px dashed #bfe6ef; }
.acm-attact { width: 30px; height: 30px; border-radius: 9px; border: 0; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; color: #0e7490;
  background: linear-gradient(150deg, #ffffff 0%, #e6fafd 100%); box-shadow: 0 2px 6px -2px rgba(8,145,178,.35), inset 0 1px 0 #fff;
  transition: background .18s, color .18s, transform .18s, box-shadow .18s; }
.acm-attact:hover { transform: translateY(-1px); color: #fff; background: linear-gradient(140deg, #22d3ee 0%, #0891b2 55%, #0e7490 100%); box-shadow: 0 8px 16px -6px rgba(8,145,178,.7), inset 0 1px 0 rgba(255,255,255,.3); }
[data-bs-theme="dark"] .acm-attacts { border-left-color: rgba(34,211,238,.3); }
[data-bs-theme="dark"] .acm-attact { color: #67e8f9; background: rgba(34,211,238,.08); box-shadow: inset 0 0 0 1px rgba(34,211,238,.25); }
[data-bs-theme="dark"] .acm-drop__info b { color: #67e8f9; }
/* the shared "Add attachment" menu sits at z-index 3200 — lift it over this form's pop-ups (10001) */
/* Lift the shared "Add attachment" menu and its live camera above every pop-up of this form —
   the Upload Document pop-up sits at z-index 100000 (address / bank pop-ups at 10001). */
body.po-supplier-teal .sta-att { z-index: 100100 !important; }
body.po-supplier-teal .spi-mdl-backdrop.cam-layer { z-index: 100200 !important; }

/* Summary groups */
.acm-hs-group-t { margin: 6px 0 6px; font-size: 10.5px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: #0891b2; }
.acm-hs-group-t:first-child { margin-top: 0; }


[data-bs-theme="dark"] .acm-och-t, [data-bs-theme="dark"] .acm-och-row__v, [data-bs-theme="dark"] .acm-cua-ad__l,
[data-bs-theme="dark"] .acm-cua-cp b, [data-bs-theme="dark"] .acm-cua-cd span, [data-bs-theme="dark"] .acm-empty-card__t { color: #e5fbff; }
[data-bs-theme="dark"] .acm-wa-tg { border-color: rgba(34,211,238,.22); background: rgba(34,211,238,.04); }
[data-bs-theme="dark"] .acm-wa-tg.is-on { background: rgba(34,211,238,.1); border-color: rgba(34,211,238,.35); }
[data-bs-theme="dark"] .acm-wa-tg.is-on .acm-wa-tg__st, [data-bs-theme="dark"] .acm-drop__t { color: #67e8f9; }
[data-bs-theme="dark"] .acm-drop { background: rgba(34,211,238,.06); border-color: rgba(34,211,238,.35); }
[data-bs-theme="dark"] .acm-drop__t { color: #bfeaf2; }
[data-bs-theme="dark"] .acm-pop-ft { border-top-color: rgba(34,211,238,.18); }
[data-bs-theme="dark"] .acm-addr-err { background: rgba(239,68,68,.12); border-color: rgba(239,68,68,.35); color: #fca5a5; }
[data-bs-theme="dark"] .acm-cua-file, [data-bs-theme="dark"] .acm-cua-zip, [data-bs-theme="dark"] .acm-proof-pill { background: rgba(34,211,238,.12); border-color: rgba(34,211,238,.25); color: #67e8f9; }
[data-bs-theme="dark"] .acm-cua-file__b { background: rgba(255,255,255,.08); color: #67e8f9; }

@media (max-width: 900px) {
  .acm-g4 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .acm-g4 > .acm-s3 { grid-column: span 2; }
  .acm-g3 { grid-template-columns: 1fr; }
}
@media (max-width: 560px) {
  .acm-g4, .acm-g2 { grid-template-columns: 1fr; }
  .acm-g4 > .acm-s3 { grid-column: auto; }
}
/* ═════ end Customer form v2 ═════ */

@keyframes acm-cust-spin { to { transform: rotate(360deg); } }
.acm-cust-spin { animation: acm-cust-spin .9s linear infinite; transform-origin: 50% 50%; }
@keyframes acm-hydrate-slide {
  0%   { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}

@keyframes acmSlideUp { from { opacity: 0; transform: translateY(24px) scale(.96); } to { opacity: 1; transform: translateY(0) scale(1); } }

.acm-save-lock {
  position: absolute; inset: 0; z-index: 60;
  display: flex; flex-direction: column; gap: 12px;
  align-items: center; justify-content: center;
  background: rgba(255, 255, 255, 0.62);
  -webkit-backdrop-filter: blur(2px); backdrop-filter: blur(2px);
  cursor: progress;
}
.acm-save-lock-spinner {
  width: 40px; height: 40px; border-radius: 50%;
  border: 3.5px solid rgba(8,145,178, 0.22);
  border-top-color: #0891b2;
  animation: acmSpin .7s linear infinite;
}
.acm-save-lock-text { font-size: 13px; font-weight: 700; color: #0e7490; letter-spacing: .2px; }
@keyframes acmSpin { to { transform: rotate(360deg); } }
[data-bs-theme="dark"] .acm-save-lock { background: rgba(11, 18, 32, 0.66); }
[data-bs-theme="dark"] .acm-save-lock-spinner { border-color: rgba(34,211,238, 0.22); border-top-color: #22d3ee; }
[data-bs-theme="dark"] .acm-save-lock-text { color: #67e8f9; }

.acm-close {
  width: 40px; height: 40px; border-radius: 10px;
  border: 1px solid rgba(255,255,255,.25);
  background: rgba(255,255,255,.12);
  color: #fff;
  cursor: pointer;
  display: flex; align-items: center; justify-content: center;
  transition: background .15s, transform .12s;
  position: relative; z-index: 1;
}
.acm-close:hover { background: rgba(255,255,255,.22); transform: rotate(90deg); }
@keyframes acmPillFade { from { opacity: 0; transform: translateY(-2px) } to { opacity: 1; transform: none } }
.acm-loading-spinner {
  display: inline-flex; width: 12px; height: 12px;
  flex: 0 0 auto;
  animation: acmSpin .8s linear infinite;
}
@media (prefers-reduced-motion: reduce) { .acm-loading-spinner { animation-duration: 2.4s; } }
@keyframes acmSpin { to { transform: rotate(360deg); } }

.acm-connector-line { width: 100%; height: 2px; background: #bfeaf2; border-radius: 2px; }
.acm-step-badge { width: 38px; height: 38px; border-radius: 12px; display: flex; align-items: center; justify-content: center; color: #fff; background: linear-gradient(135deg, #67e8f9, #22d3ee); box-shadow: 0 4px 12px rgba(34,211,238,.4), 0 1px 0 rgba(255,255,255,.4) inset; transition: all .25s; }
.acm-step-num { position: absolute; right: -4px; bottom: -4px; width: 17px; height: 17px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: #fff; color: #0e7490; border: 1.5px solid #fff; box-shadow: 0 0 0 1px rgba(34,211,238,.55), 0 1px 3px rgba(29,129,149,.28); font-size: 9.5px; font-weight: 800; line-height: 1; }
.acm-step-title { font-size: 13.5px; font-weight: 600; color: #0f2b3d; letter-spacing: -0.01em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.acm-step-sub { font-size: 11px; font-weight: 500; color: #0891b2; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.acm-step-pill { flex-shrink: 0; padding: 4px 11px; border-radius: 99px; font-size: 9.5px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: #fff; }
.acm-step-pill-active { background: linear-gradient(135deg, #06b6d4, #0891b2); box-shadow: 0 3px 8px rgba(8,145,178,.4); }
.acm-step-pill-done { background: linear-gradient(135deg, #22c55e, #16a34a); box-shadow: 0 3px 8px rgba(22,163,74,.35); }
.acm-step-active { border-color: #22d3ee; background: linear-gradient(135deg, #f2fdff, #e4f7fb); box-shadow: 0 10px 26px rgba(8,145,178,.2), 0 0 0 1px rgba(34,211,238,.3), 0 1px 0 rgba(255,255,255,.8) inset; }
.acm-step-active .acm-step-badge { background: linear-gradient(135deg, #06b6d4, #0891b2, #155e75); box-shadow: 0 6px 16px rgba(8,145,178,.55), 0 1px 0 rgba(255,255,255,.4) inset; }
.acm-step-done { border-color: #86efac; background: linear-gradient(135deg, #f0fdf4, #d6fadf); box-shadow: 0 8px 22px rgba(34,197,94,.18), 0 1px 0 rgba(255,255,255,.7) inset; }
.acm-step-done .acm-step-badge { background: linear-gradient(135deg, #22c55e, #16a34a); box-shadow: 0 4px 12px rgba(22,163,74,.4); }
.acm-step-done .acm-step-num { background: linear-gradient(135deg, #16a34a, #15803d); color: #fff; box-shadow: 0 1px 3px rgba(22,163,74,.3); }
.acm-step-done .acm-step-title { color: #15803d; }
.acm-step-done .acm-step-sub { color: #4d9e6a; }
.acm-step-incomplete { border-color: #e2e8f0; background: #f8fafc; }
.acm-step-incomplete .acm-step-badge { background: linear-gradient(135deg, #cbd5e1, #94a3b8); box-shadow: none; }
.acm-step-incomplete .acm-step-num { color: #64748b; box-shadow: 0 0 0 1px #cbd5e1; }
.acm-step-incomplete .acm-step-title { color: #475569; }
.acm-step-incomplete .acm-step-sub { color: #94a3b8; }

.acm-tab { background: none; border: none; border-bottom: 2.5px solid transparent; margin-bottom: -1.5px; padding: 8px 14px; font-family: inherit; font-size: 12px; font-weight: 700; color: #7baeb8; cursor: pointer; white-space: nowrap; transition: color .15s, border-color .15s; }
.acm-tab:hover, .acm-tab-on { color: #155e75; }
.acm-tab-on { border-bottom-color: #0891b2; }

.acm-kyc-stage { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }
.acm-kyc-stage .acm-section-purple { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }
.acm-kyc-stage .acm-section-body-table { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }
.acm-kyc-stage .acm-section-body-table .acm-table-wrap { flex: 1 1 auto; min-height: 168px; }
/* Short screens: the card still grows to the footer (no empty band under it) but never shrinks
   below its rows, so a long table scrolls the body instead of being crushed. */
@media (max-height: 820px) {
  .acm-kyc-stage,
  .acm-kyc-stage .acm-section-purple,
  .acm-kyc-stage .acm-section-body-table { flex: 1 0 auto; min-height: 0; }
  .acm-kyc-stage .acm-section-body-table .acm-table-wrap { flex: 1 0 auto; min-height: 0; max-height: none; }
}
/* "What you did in previous stages" now sits inside the body: the body's padding gives its sides,
   so drop the card-level margins. While it is open the KYC card keeps its full height and the
   body scrolls, rather than the card shrinking under its own table. */
.acm-body > .acm-history { margin: 0 0 12px; }
.acm-body:has(> .acm-hist-open) .acm-kyc-stage,
.acm-body:has(> .acm-hist-open) .acm-kyc-stage .acm-section-purple,
.acm-body:has(> .acm-hist-open) .acm-kyc-stage .acm-section-body-table { flex-shrink: 0; }
/* KYC tables look like the Customers list: the table and its pager are ONE box (no rounded
   bottom on the table meeting a second rounded band), and an empty table is one even white
   area with its message in the middle (no short tinted strip over blank white). */
.acm-kyc-stage .acm-section-body-table .acm-table-wrap { max-height: none; border-bottom: 0; border-radius: 12px 12px 0 0; box-shadow: none; }
.acm-kyc-stage .acm-doc-pag-wrap .wl-pager { border: 1px solid #e4f7fb; border-top: 2px solid #bfeaf2; border-radius: 0 0 12px 12px; }
.acm-kyc-stage .acm-table-wrap:has(.acm-empty-row) > .acm-table { height: 100%; }
.acm-kyc-stage .acm-table-wrap:has(.acm-empty-row) thead tr { height: 42px; }
.acm-kyc-stage .acm-empty-row td { background: #fff; vertical-align: middle; }
[data-bs-theme="dark"] .acm-kyc-stage .acm-section-body-table .acm-table-wrap { border-color: rgba(34,211,238,0.18); }
[data-bs-theme="dark"] .acm-kyc-stage .acm-doc-pag-wrap .wl-pager { border-color: rgba(34,211,238,0.18); border-top-color: rgba(34,211,238,0.30); }
/* KYC step: only an 8px gap between the card and the footer. */
.acm-body:has(.acm-kyc-stage) { padding-bottom: 8px !important; }
/* KYC table = the Customers list table: the header band runs edge to edge inside the card
   and the pager closes the card, with no second rounded box drawn around table + pager. */
.acm-kyc-stage .acm-section-body.acm-section-body-table { padding: 0 !important; }
.acm-kyc-stage .acm-section-body-table .acm-table-wrap.acm-table-wrap {
  border: 0 !important; border-radius: 0 !important; box-shadow: none !important; background: transparent;
}
.acm-kyc-stage .acm-doc-pag-wrap .wl-pager.wl-pager {
  border: 0 !important; border-top: 1px solid #e4f7fb !important; border-radius: 0 !important;
}
[data-bs-theme="dark"] .acm-kyc-stage .acm-doc-pag-wrap .wl-pager.wl-pager { border-top-color: rgba(34,211,238,0.18) !important; }
/* The card's purple left line sits above the sticky table header (z 5), so the header
   band no longer cuts it; 8px between the search bar and the table header. */
.acm-kyc-stage .acm-section-purple::before { z-index: 6; }
.acm-kyc-stage .acm-doc-toolbar { padding-bottom: 8px; }
/* GST Scrutiny form while Save waits on the server: fields and pickers take no input. */
.acm-gst-form.is-busy .acm-row { pointer-events: none; opacity: .6; transition: opacity .15s ease; }
.acm-gst-card .acm-close:disabled { opacity: .45; cursor: not-allowed; }
/* GST Last Filing Date picker in the popup's violet (the shared picker is teal). */
.acm-gst-form .master-datepicker-toggle.open,
.acm-gst-form .master-datepicker-toggle:focus { border-color: #0891b2 !important; box-shadow: 0 0 0 3px rgba(8,145,178,.15) !important; }
.acm-gst-form .master-datepicker-icon { color: #0891b2 !important; }
.master-datepicker-popup.acm-gst-cal .master-datepicker-nav:hover { background: rgba(8,145,178,.10); color: #0891b2; border-color: rgba(8,145,178,.3); }
.master-datepicker-popup.acm-gst-cal .master-datepicker-title-btn.is-clickable { background: rgba(8,145,178,.08); border-color: rgba(8,145,178,.18); color: #0891b2; }
.master-datepicker-popup.acm-gst-cal .master-datepicker-title-btn.is-clickable:hover { background: rgba(8,145,178,.18); border-color: rgba(8,145,178,.40); color: #0e7490; }
.master-datepicker-popup.acm-gst-cal .master-datepicker-day:hover:not(:disabled):not(.is-selected),
.master-datepicker-popup.acm-gst-cal .master-datepicker-cell:hover:not(.is-selected) { background: rgba(8,145,178,.10); color: #0891b2; }
.master-datepicker-popup.acm-gst-cal .master-datepicker-day.is-today,
.master-datepicker-popup.acm-gst-cal .master-datepicker-cell.is-today { background: rgba(8,145,178,.12); color: #0891b2; }
.master-datepicker-popup.acm-gst-cal .master-datepicker-day.is-selected,
.master-datepicker-popup.acm-gst-cal .master-datepicker-cell.is-selected { background: linear-gradient(135deg, #06b6d4, #0891b2); color: #fff; box-shadow: 0 3px 8px rgba(8,145,178,.30); }
.master-datepicker-popup.acm-gst-cal .master-datepicker-footer .today-btn { color: #0891b2; }
[data-bs-theme="dark"] .master-datepicker-popup.acm-gst-cal .master-datepicker-title-btn.is-clickable { background: rgba(34,211,238,.18); border-color: rgba(34,211,238,.35); color: #67e8f9; }
[data-bs-theme="dark"] .master-datepicker-popup.acm-gst-cal .master-datepicker-day.is-today,
[data-bs-theme="dark"] .master-datepicker-popup.acm-gst-cal .master-datepicker-cell.is-today { color: #67e8f9; }
[data-bs-theme="dark"] .master-datepicker-popup.acm-gst-cal .master-datepicker-footer .today-btn { color: #67e8f9; }
/* 8px between the Company DD / Owner KYC / Trade Licence tabs and the card below. */
.acm-kyc-stage .acm-subtabs-row.acm-subtabs-row { margin-bottom: 8px; }
/* Same 12px on the left and right of the popup content. The 8px scrollbar lives inside the
   right padding, so the scrollbar space is always reserved and taken out of that padding:
   4px + 8px gutter = 12px on the right, with or without a scrollbar. The stage cards above
   the body line up with it. */
.acm-body { scrollbar-gutter: stable; padding-left: 12px !important; padding-right: 4px !important; }
.acm-card > .acm-stepper { padding-left: 12px !important; padding-right: 12px !important; }
.acm-body::-webkit-scrollbar { width: 8px; }
.acm-body::-webkit-scrollbar-thumb { background: #bfeaf2; border-radius: 99px; }

.acm-section-icon { width: 25px; height: 25px; border-radius: 8px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; background: #f1fcfe; color: #0891b2; border: 1px solid #d4f4fa; }
.acm-section-title { font-size: 11px; font-weight: 600; letter-spacing: .02em; text-transform: uppercase; color: #155e75; }
.acm-section-sub { font-size: 10.5px; color: #22d3ee; font-weight: 500; display: inline-block; margin-left: 8px; }
.acm-section-sub::before { content: '|'; margin-right: 7px; color: #67e8f9; font-weight: 600; }
.acm-section-body-table { padding: 10px 14px 12px 18px !important; }
/* International address row has 5 fields (no State Code / GST): 3 on top, 2 halves below, instead of a hole in slot 6. */
.acm-row-3:has(> :nth-child(5):last-child) { grid-template-columns: repeat(6, 1fr); }
.acm-row-3:has(> :nth-child(5):last-child) > * { grid-column: span 2; }
.acm-row-3:has(> :nth-child(5):last-child) > :nth-child(n+4) { grid-column: span 3; }
/* The card height is sized for the longer domestic form; the international one is a row shorter, so let the card fit it instead of leaving an empty band above the footer. */
.acm-card:has(.acm-body > div > .acm-section .acm-row-3 > :nth-child(5):last-child) { height: auto; max-height: min(92vh, calc(100vh - 24px)); }
.acm-section-head-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; width: 100%; }
.acm-section-head-row > div:nth-child(2) { flex: 1; min-width: 0; }

/* Field chrome (label, input, placeholder, +91 addon, error, dropdown) comes from the Supplier form's
   add-vendor-modal.css via the avm-* classes. Only the customer-specific GST states remain here. */
.acm-field .avm-field-label { font-weight: 500; }
.acm-field .avm-input.acm-input-error { border-color: #ef4444; }
.acm-field .avm-input.acm-input-error:focus { box-shadow: 0 0 0 3px rgba(239,68,68,.15); }
.acm-row .acm-field > .acm-field-note { line-height: 1.35; }

.acm-field-note { display: block; color: #94a3b8; font-size: 10.5px; font-weight: 600; margin-top: 4px; letter-spacing: .02em; cursor: help; }
[data-bs-theme="dark"] .acm-field-note { color: #94a3b8; }

.acm-field .avm-input.acm-input-ok { border-color: #10b981; background: #f0fdf4; }
.acm-field .avm-input.acm-input-ok:focus { box-shadow: 0 0 0 3.5px rgba(16,185,129,.15); }
.acm-gst-hint { display: inline-flex; align-items: center; gap: 4px; font-size: 10.5px; font-weight: 600; margin-top: 4px; letter-spacing: .02em; }
.acm-gst-ok { color: #059669; }
.acm-gst-checking { color: #94a3b8; }
.acm-gst-taken { color: #ef4444; }
[data-bs-theme="dark"] .acm-field .avm-input.acm-input-ok { border-color: rgba(16,185,129,.55); background: rgba(16,185,129,.10); }
[data-bs-theme="dark"] .acm-gst-ok { color: #6ee7b7; }
[data-bs-theme="dark"] .acm-gst-checking { color: #94a3b8; }
[data-bs-theme="dark"] .acm-gst-taken { color: #fca5a5; }

.acm-hs-mirror { padding: 14px 18px 16px; }
.acm-hs-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  column-gap: 28px;
  row-gap: 13px;
}
.acm-hs-inline {
  display: flex; align-items: baseline; gap: 6px;
  font-size: 11.5px; min-width: 0;
  cursor: default; padding: 1px 2px; border-radius: 4px;
  transition: background .12s;
}
.acm-hs-inline:hover { background: rgba(8,145,178,0.06); }
.acm-hs-inline-lbl {
  color: #64748b; font-size: 11px; font-weight: 500;
  letter-spacing: .01em; white-space: nowrap; flex-shrink: 0;
}
.acm-hs-inline-val {
  color: #0e7490; font-weight: 600;
  line-height: 1.4; min-width: 0; flex: 1 1 auto;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.acm-hs-inline-val.is-empty { color: #cbd5e1; font-weight: 500; }

[data-bs-theme="dark"] .acm-hs-inline:hover { background: rgba(34,211,238,0.10); }
[data-bs-theme="dark"] .acm-hs-inline-lbl { color: #94a3b8; }
[data-bs-theme="dark"] .acm-hs-inline-val { color: #67e8f9; }
[data-bs-theme="dark"] .acm-hs-inline-val.is-empty { color: #475569; }

@media (max-width: 900px) {
  .acm-hs-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

.acm-footer {
  padding: 14px 22px; border-top: 1px solid #e2f4f7;
  background: #f2fafc;
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-shrink: 0;
}
.acm-req-note { font-size: 12px; color: #64748b; font-weight: 500; display: inline-flex; align-items: center; gap: 7px; }
.acm-req-dot { flex-shrink: 0; width: 7px; height: 7px; border-radius: 50%; background: #0891b2; }
.acm-req-star { color: #f06548; font-weight: 600; }
.acm-footer-actions { display: inline-flex; align-items: center; gap: 8px; }
.acm-btn-prev, .acm-btn-next {
  height: 40px; padding: 0 18px; border-radius: 10px; font-family: inherit; font-size: 11.5px; font-weight: 700;
  cursor: pointer; display: inline-flex; align-items: center; gap: 6px;
  transition: transform .12s, background .15s, box-shadow .15s, border-color .15s;
}
.acm-btn-prev { border: 1.5px solid #bfeaf2; background: #fff; color: #0891b2; }
.acm-btn-prev:hover { background: #f1fcfe; border-color: #0891b2; }
.acm-btn-next { position: relative; overflow: hidden; border: none; color: #fff; background: linear-gradient(135deg, #06b6d4, #0891b2, #155e75); box-shadow: 0 6px 18px rgba(8,145,178,.5), 0 1px 0 rgba(255,255,255,.2) inset; text-shadow: 0 1px 2px rgba(0,0,0,.18); }
.acm-btn-next:hover { transform: translateY(-1px); box-shadow: 0 8px 22px rgba(8,145,178,.6), 0 1px 0 rgba(255,255,255,.2) inset; }

.acm-subtabs-row { display: flex; gap: 8px; margin-bottom: 16px; flex-wrap: wrap; }
.acm-subtabs-row .dt-tabrail .dt-tab { height: 40px; font-size: 12.5px; }
.acm-nested-tab { padding: 7px 18px; border-radius: 10px; border: 1.5px solid #67e8f9; background: #fff; color: #0e7490; font-family: inherit; font-size: 12px; font-weight: 700; cursor: pointer; transition: all .2s; white-space: nowrap; }
.acm-nested-tab:hover:not(.is-active) { background: #cffafe; }
.acm-nested-tab.is-active { background: linear-gradient(135deg, #0891b2, #0e7490); color: #fff; border-color: #0891b2; box-shadow: 0 3px 10px rgba(40,187,217,.35); }
[data-bs-theme="dark"] .acm-nested-tab { background: transparent; color: #67e8f9; border: 1.5px solid rgba(34,211,238,0.40); }
[data-bs-theme="dark"] .acm-nested-tab:hover:not(.is-active) { background: rgba(34,211,238,0.10); }
[data-bs-theme="dark"] .acm-nested-tab.is-active { background: linear-gradient(135deg,#0e7490,#164e63); color: #fff; border-color: #0891b2; }

/* Full-width search under the card header; the count sits on the header's right
   (same layout as the Consignee / Supplier KYC cards). */
.acm-doc-toolbar { display: flex; align-items: center; padding: 10px 14px 0 18px; background: transparent; border-bottom: none; }
.acm-doc-search { position: relative; flex: 1; max-width: none; min-width: 0; }
.acm-doc-search input {
  width: 100%; height: 38px; padding: 0 34px 0 36px !important;
  border: 1px solid color-mix(in srgb, #22d3ee 20%, var(--vz-border-color, #e9ebec)) !important; border-radius: 10px !important;
  background: color-mix(in srgb, #22d3ee 5%, var(--vz-card-bg, #fff)) !important;
  font-family: inherit; font-size: 13px !important; color: var(--vz-body-color, #495057);
  transition: border-color .18s, box-shadow .18s, background .18s;
}
.acm-doc-search input::placeholder { color: #94a3b8; opacity: .45; font-weight: 400; }
.acm-doc-search input:focus { outline: none; background: var(--vz-card-bg, #fff) !important; border-color: #0891b2 !important; box-shadow: 0 0 0 3px rgba(8,145,178,.15) !important; }
.acm-doc-search-icon { position: absolute; left: 13px; top: 50%; transform: translateY(-50%); color: #22d3ee; pointer-events: none; }
.acm-doc-count {
  margin-left: auto; flex-shrink: 0;
  font-size: 11px; font-weight: 700; color: #0e7490; white-space: nowrap;
  padding: 5px 12px; border-radius: 999px; background: #f1fcfe; border: 1px solid #d4f4fa;
}
.acm-table-wrap {
  width: 100%;
  max-width: 100%;
  border: 1px solid #e4f7fb;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 2px 8px rgba(8,145,178,.06);
  overflow-x: auto;
  overflow-y: auto;
  max-height: 380px;
  -webkit-overflow-scrolling: touch;
  scrollbar-width: thin;
  scrollbar-color: #22d3ee #cffafe;
}
.acm-table-wrap::-webkit-scrollbar { height: 8px; width: 8px; }
.acm-table-wrap::-webkit-scrollbar-track { background: #cffafe; border-radius: 999px; }
.acm-table-wrap::-webkit-scrollbar-thumb { background: #22d3ee; border-radius: 999px; }
.acm-table-wrap::-webkit-scrollbar-thumb:hover { background: #0891b2; }
.acm-table-wrap::-webkit-scrollbar-corner { background: #cffafe; }
.acm-table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 12.5px; min-width: 900px; font-family: var(--font-sans); }
.acm-table thead tr { background: linear-gradient(180deg, #f0fdff, #e6fbff); }
.acm-table thead th {
  position: sticky;
  top: 0;
  z-index: 5;
  /* The list pages' header band (DataTable .hr-dt .dt-table thead th), violet. */
  background: linear-gradient(180deg, #f9feff, #edfafd);
  box-shadow: inset 0 -1.5px 0 #d9f5fb;
  padding: 10px 16px;
  text-align: left;
  font-size: 9.5px;
  font-weight: 800;
  letter-spacing: .07em;
  color: color-mix(in srgb, #155e75 55%, #64748b);
  text-transform: uppercase;
  box-shadow: inset 0 -1.5px 0 0 #cdeef4;
  white-space: nowrap;
}
.acm-table tbody td {
  padding: 14px 16px;
  border-bottom: 1px solid #ecfeff;
  color: #1f2937;
  vertical-align: middle;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.45;
}
.acm-table tbody td:not(:last-child) *:not(i):not(svg):not(svg *):not(.seg-reg-badge) {
  font-size: 11.5px;
  font-weight: 500;
}
.acm-table tbody td:not(:last-child) .acm-doc-code.acm-doc-code {
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 11px;
  font-weight: 600;
}
.master-select-menu.acm-seg-menu .master-select-item { font-family: var(--font-sans); font-weight: 500; }
.master-select-menu.acm-seg-menu .master-select-item.active { font-weight: 500; }
.acm-table tbody tr:last-child td { border-bottom: none; }
.acm-table tbody tr:hover td { background: #f0fdff; }
.acm-empty-row td { text-align: center; color: #9ca3af; padding: 26px 14px !important; font-size: 11.5px; font-style: italic; background: #fafaff; }
.acm-empty-row strong { color: #0e7490; font-style: normal; }

.acm-doc-code {
  display: inline-block;
  padding: 4px 10px;
  border-radius: 7px;
  background: linear-gradient(135deg, #ecfeff, #cffafe);
  color: #155e75;
  font-family: ui-monospace, 'JetBrains Mono', monospace;
  font-size: 11.5px;
  font-weight: 700;
  border: 1px solid #67e8f9;
  letter-spacing: .02em;
  white-space: nowrap;
}
.acm-badge { display:inline-flex; align-items:center; gap:4px; padding:3px 10px; border-radius:999px; font-size:11px; font-weight:700; border:1px solid transparent; white-space:nowrap; }
.acm-badge--mand   { background:#dcfce7; color:#15803d; border-color:#86efac; }
.acm-badge--opt    { background:#f3f4f6; color:#4b5563; border-color:#e5e7eb; }
.acm-badge--done   { background:#d1fae5; color:#065f46; border-color:#6ee7b7; }
.acm-badge--miss-m { background:#fee2e2; color:#b91c1c; border-color:#fecaca; }
.acm-badge--miss-o { background:#f3f4f6; color:#6b7280; border-color:#e5e7eb; }
[data-bs-theme="dark"] .acm-badge--mand   { background:rgba(16,185,129,0.18); color:#6ee7b7; border-color:rgba(16,185,129,0.40); }
[data-bs-theme="dark"] .acm-badge--opt    { background:rgba(255,255,255,0.06); color:#cbd5e1; border-color:rgba(255,255,255,0.14); }
[data-bs-theme="dark"] .acm-badge--done   { background:rgba(16,185,129,0.18); color:#6ee7b7; border-color:rgba(16,185,129,0.40); }
[data-bs-theme="dark"] .acm-badge--miss-m { background:rgba(239,68,68,0.18); color:#fca5a5; border-color:rgba(239,68,68,0.40); }
[data-bs-theme="dark"] .acm-badge--miss-o { background:rgba(255,255,255,0.06); color:#94a3b8; border-color:rgba(255,255,255,0.12); }
.acm-expiry-na, .acm-expiry-future, .acm-expiry-past, .acm-expiry-soon, .acm-issue-date {
  display: inline-block;
  padding: 4px 12px;
  border-radius: 20px;
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
  letter-spacing: .02em;
}
.acm-expiry-na     { background: #f3f4f6; color: #6b7280; border: 1px solid #e5e7eb; }
.acm-issue-date    { background: linear-gradient(135deg,#e0e7ff,#c7d2fe); color: #3730a3; border: 1px solid #a5b4fc; }
.acm-expiry-future { background: linear-gradient(135deg,#d1fae5,#a7f3d0); color: #047857; border: 1px solid #6ee7b7; }
.acm-expiry-past   { background: linear-gradient(135deg,#fee2e2,#fecaca); color: #b91c1c; border: 1px solid #fca5a5; }
.acm-expiry-soon   { background: linear-gradient(135deg,#fef3c7,#fde68a); color: #92400e; border: 1px solid #fcd34d; }

.acm-row-actions { display: inline-flex; gap: 4px; }
.acm-row-btn { width: 26px; height: 26px; border-radius: 7px; border: 1px solid #d9f2f7; background: #fff; color: #0891b2; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; padding: 0; }
.acm-row-btn:hover { background: #cffafe; border-color: #67e8f9; }
.acm-row-btn-del { color: #ef4444; }
.acm-row-btn-del:hover { background: #fee2e2; border-color: #fca5a5; }
.acm-doc-action { width: 28px; height: 28px; border-radius: 7px; border: 1.5px solid; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; padding: 0; transition: all .15s; }
.acm-doc-action-upload { border-color: #bae6fd; background: linear-gradient(135deg, #f0f9ff, #e0f2fe); color: #0284c7; }
.acm-doc-action-upload:hover { background: linear-gradient(135deg, #0ea5e9, #0284c7); color: #fff; border-color: #0284c7; }
.acm-doc-action-download { border-color: #bbf7d0; background: linear-gradient(135deg, #f0fdf4, #dcfce7); color: #16a34a; }
.acm-doc-action-download:hover { background: linear-gradient(135deg, #22c55e, #16a34a); color: #fff; border-color: #16a34a; }
.acm-doc-action-view { border-color: #67e8f9; background: linear-gradient(135deg, #ecfeff, #cffafe); color: #0e7490; }
.acm-doc-action-view:hover { background: linear-gradient(135deg, #22d3ee, #0891b2); color: #fff; }

.acm-pill-yes, .acm-pill-no { display: inline-block; padding: 2px 9px; border-radius: 20px; font-size: 10px; font-weight: 700; }
.acm-pill-yes { background: linear-gradient(135deg,#dcfce7,#bbf7d0); color: #15803d; border: 1px solid #86efac; }
.acm-pill-no { background: linear-gradient(135deg,#fee2e2,#fecaca); color: #b91c1c; border: 1px solid #fca5a5; }

.acm-primary-row td { background: linear-gradient(180deg, #f0fdff, #e6fbff); }
.acm-primary-row:hover td { background: #edfcff; }
.acm-type-cell { display: inline-flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.acm-primary-tag { display: inline-block; padding: 2px 8px; border-radius: 20px; font-size: 9.5px; font-weight: 800; letter-spacing: .04em; text-transform: uppercase; background: linear-gradient(135deg, #cffafe, #bfeaf2); color: #155e75; border: 1px solid #67e8f9; }

.acm-add-pill { display: inline-flex; align-items: center; gap: 6px; box-sizing: border-box; height: 40px; padding: 0 16px; border-radius: 10px; border: none; background: linear-gradient(135deg, #06b6d4, #0891b2, #155e75); color: #fff; font-family: inherit; font-size: 11.5px; font-weight: 700; line-height: 1; cursor: pointer; transition: transform .14s, box-shadow .14s; white-space: nowrap; box-shadow: 0 3px 9px rgba(8,145,178,.42); flex-shrink: 0; }
.acm-add-pill:hover { transform: translateY(-1px); box-shadow: 0 6px 16px rgba(8,145,178,.5); }

.acm-header-right { display: flex; align-items: center; gap: 8px; position: relative; z-index: 1; flex-shrink: 0; }
.acm-gst-btn { display: inline-flex; align-items: center; gap: 6px; box-sizing: border-box; height: 40px; padding: 0 16px; border-radius: 10px; border: 1px solid rgba(255,255,255,.25); background: rgba(255,255,255,.15); color: #fff; font-family: inherit; font-size: 11.5px; font-weight: 700; cursor: pointer; transition: all .18s; white-space: nowrap; position: relative; z-index: 1; }
.acm-gst-btn:hover:not(.is-disabled) { background: rgba(255,255,255,.25); transform: translateY(-1px); }
.acm-gst-btn.is-disabled { opacity: .45; cursor: not-allowed; }
.acm-gst-count { display: inline-flex; align-items: center; justify-content: center; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 9px; background: #fff; color: #0e7490; font-size: 11px; font-weight: 800; }
.acm-gst-btn.is-disabled .acm-gst-count { background: rgba(255,255,255,0.45); color: #0e7490; }

.acm-gst-overlay { position: fixed; inset: 0; background: rgba(12,35,40,0.55); backdrop-filter: blur(2px); display: flex; align-items: center; justify-content: center; z-index: 1200; padding: 24px; }
.acm-gst-card { width: min(920px, 96vw); max-height: 88vh; display: flex; flex-direction: column; background: var(--vz-card-bg, #fff); border: 0.5px solid #fff; border-radius: 18px; box-shadow: 0 24px 70px rgba(0,0,0,0.35); overflow: hidden; }
.acm-gst-head { position: relative; overflow: hidden; display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 17px 22px; background: linear-gradient(115deg, #164e63 0%, #155e75 30%, #0e7490 60%, #0891b2 82%, #06b6d4 100%); color: #fff; border-top-left-radius: 16px; border-top-right-radius: 16px; }
.acm-gst-head::before { content: ''; position: absolute; inset: 0; opacity: .35; pointer-events: none; background-image: radial-gradient(rgba(255,255,255,.16) 1px, transparent 1px); background-size: 16px 16px; }
.acm-gst-head-left { position: relative; z-index: 1; display: flex; align-items: center; gap: 12px; }
.acm-gst-head-icon { width: 38px; height: 38px; border-radius: 11px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; background: linear-gradient(135deg, rgba(255,255,255,.3), rgba(255,255,255,.12)); border: 1px solid rgba(255,255,255,.38); box-shadow: 0 5px 14px rgba(0,0,0,.18), 0 1px 0 rgba(255,255,255,.4) inset; }
.acm-gst-title { font-size: 16px; font-weight: 800; letter-spacing: -0.2px; line-height: 1.1; }
.acm-gst-sub { font-size: 11px; font-weight: 500; color: rgba(255,255,255,.82); text-shadow: none; line-height: 1.2; margin-top: 1px; }
.acm-gst-head-actions { position: relative; z-index: 1; display: flex; align-items: center; gap: 10px; }
.acm-gst-head-actions .acm-add-pill { background: rgba(255,255,255,0.18); border-color: rgba(255,255,255,0.55); color: #fff; box-shadow: none; }
.acm-gst-head-actions .acm-add-pill:hover { background: #fff; color: #0e7490; border-color: #fff; }
.acm-gst-body { padding: 20px 22px 22px; overflow-y: auto; }
.acm-gst-form { padding: 0; margin: 0; }
.acm-gst-form-card .acm-gst-form .acm-row-2 { grid-template-columns: repeat(3, 1fr); }
.acm-gst-form-card .acm-gst-form .acm-row-2 > .acm-field:last-child { grid-column: span 2; }
@media (max-width: 900px) {
  .acm-gst-form-card .acm-gst-form .acm-row-2 { grid-template-columns: repeat(2, 1fr); }
  .acm-gst-form-card .acm-gst-form .acm-row-2 > .acm-field:last-child { grid-column: auto; }
}
@media (max-width: 680px) {
  .acm-gst-form-card .acm-gst-form .acm-row-2 { grid-template-columns: 1fr; }
}
.acm-gst-form-actions { display: flex; justify-content: flex-end; gap: 12px; margin-top: 18px; }
.acm-btn-ghost { padding: 8px 18px; border-radius: 9px; border: 1.5px solid #67e8f9; background: #fff; color: #0e7490; font-family: inherit; font-size: 12.5px; font-weight: 700; cursor: pointer; }
.acm-btn-ghost:hover:not(:disabled) { background: #cffafe; }
.acm-btn-primary { display: inline-flex; align-items: center; justify-content: center; gap: 7px; padding: 8px 18px; border-radius: 9px; border: none; background: linear-gradient(135deg, #0891b2, #0e7490); color: #fff; font-family: inherit; font-size: 12.5px; font-weight: 700; cursor: pointer; }
.acm-btn-primary:disabled, .acm-btn-ghost:disabled { opacity: 0.6; cursor: not-allowed; }
.acm-gst-table-wrap { border: 1px solid #e9f4f6; border-radius: 12px; overflow: hidden; }
.acm-gst-table-wrap .wl-pager { margin-top: 0; border-radius: 0; }
.acm-gst-table { width: 100%; border-collapse: collapse; }
.acm-gst-table thead tr { background: transparent; }
.acm-gst-table th { text-align: left; padding: 10px 12px; white-space: nowrap; }
.acm-gst-table td { padding: 9px 12px; }
.acm-gst-table td .acm-gst-status { font-size: 11.5px; font-weight: 500; }
.acm-gst-table th:first-child, .acm-gst-table td:first-child { padding-left: 16px; }
.acm-gst-table th:last-child, .acm-gst-table td:last-child { padding-right: 16px; }
.acm-gst-srno-col { width: 64px; }
.acm-gst-empty { text-align: center; color: #9ca3af; padding: 26px 12px !important; white-space: normal !important; }
.acm-gst-status { display: inline-block; padding: 2px 10px; border-radius: 20px; font-size: 11px; font-weight: 700; }
.acm-gst-status-active { background: #dcfce7; color: #15803d; }
.acm-gst-status-inactive { background: #fee2e2; color: #b91c1c; }
.acm-gst-status-suspended { background: #fef3c7; color: #b45309; }
.acm-gst-status-cancelled { background: #fee2e2; color: #b91c1c; }

[data-bs-theme="dark"] .acm-gst-card { background: #0f1729; border-color: rgba(34,211,238,0.22); }
[data-bs-theme="dark"] .acm-gst-table-wrap { border-color: rgba(34,211,238,0.25); }
[data-bs-theme="dark"] .acm-gst-table thead tr { background: transparent; }
[data-bs-theme="dark"] .acm-gst-table td { color: #cbd5e1; border-top-color: rgba(34,211,238,0.15); }
[data-bs-theme="dark"] .acm-gst-status-active { background: rgba(34,197,94,0.15); color: #6ee7b7; box-shadow: inset 0 0 0 1px rgba(34,197,94,0.3); }
[data-bs-theme="dark"] .acm-gst-status-inactive,
[data-bs-theme="dark"] .acm-gst-status-cancelled { background: rgba(239,68,68,0.15); color: #fca5a5; box-shadow: inset 0 0 0 1px rgba(239,68,68,0.3); }
[data-bs-theme="dark"] .acm-gst-status-suspended { background: rgba(245,158,11,0.15); color: #fcd34d; box-shadow: inset 0 0 0 1px rgba(245,158,11,0.3); }
[data-bs-theme="dark"] .acm-btn-ghost { background: rgba(34,211,238,0.12); border-color: rgba(34,211,238,0.40); color: #67e8f9; }
[data-bs-theme="dark"] .acm-btn-ghost:hover:not(:disabled) { background: rgba(34,211,238,0.22); border-color: rgba(34,211,238,0.55); color: #bfeaf2; }

.acm-doc-pag-wrap { display: block; padding: 0; border: 0; background: transparent; }
.acm-doc-pag-wrap .wl-pager { margin-top: 0; padding-left: 16px; padding-right: 16px; }

.acm-attach-link {
  display: inline-flex; align-items: center; gap: 5px;
  color: #0891b2; font-family: inherit;
  font-size: 12px; font-weight: 700;
  cursor: pointer; background: none; border: none; padding: 0;
  text-decoration: none;
}
.acm-attach-link:hover { color: #155e75; text-decoration: underline; }

.acm-sub-modal { position: fixed; inset: 0; z-index: 10001; display: flex; align-items: center; justify-content: center; padding: 18px; background: rgba(20,20,30,.45); -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); }
.acm-sub-card { width: 100%; max-width: 880px; max-height: calc(100vh - 36px); background: #fff; border: 1px solid #e6f3f5; border-radius: 14px; overflow: hidden; display: flex; flex-direction: column; box-shadow: 0 20px 56px -16px rgba(15,15,30,.32), 0 8px 24px rgba(15,15,30,.14); animation: acmSlideUp .3s cubic-bezier(.34,1.56,.64,1); }
.acm-sub-header { background: linear-gradient(110deg, #0891b2 0%, #06b6d4 60%, #22d3ee 100%); padding: 14px 22px; display: flex; align-items: center; justify-content: space-between; flex-shrink: 0; }
.acm-sub-title { font-size: 16px; font-weight: 800; color: #fff; letter-spacing: -.3px; }
.acm-sub-close { width: 30px; height: 30px; border-radius: 50%; border: 1.5px solid rgba(255,255,255,.4); background: rgba(255,255,255,.15); color: #fff; cursor: pointer; display: flex; align-items: center; justify-content: center; padding: 0; }
.acm-sub-close:hover { background: rgba(255,255,255,.32); transform: rotate(90deg); }
.acm-sub-body { flex: 1; padding: 20px 24px; overflow-y: auto; background: linear-gradient(180deg, #fff 0%, #fafeff 100%); }
.acm-sub-footer { padding: 14px 22px; display: flex; justify-content: center; gap: 12px; border-top: 1px solid #eaf7f9; background: #f7fdfe; flex-shrink: 0; }
.acm-btn-save { display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box; height: 40px; padding: 0 18px; border-radius: 10px; border: none; background: linear-gradient(135deg, #0891b2, #155e75); color: #fff; font-family: inherit; font-size: 11.5px; font-weight: 700; cursor: pointer; box-shadow: 0 3px 10px rgba(40,187,217,.35); }

.acm-doc-sub-card { max-width: 920px; border-radius: 18px; background: #fff !important; box-shadow: 0 24px 60px -16px rgba(15,15,30,.32), 0 8px 24px rgba(15,15,30,.14); }
.acm-doc-sub-header {
  background: linear-gradient(135deg, #164e63 0%, #0e7490 35%, #0891b2 70%, #06b6d4 100%) !important;
  /* Title on the left (like the Consignee popups); right padding keeps it clear of the close button. */
  border-bottom: none; padding: 16px 64px 16px 22px; justify-content: flex-start; position: relative;
}
.acm-doc-sub-title { color: #fff; font-size: 17px; font-weight: 800; letter-spacing: -.2px; }
.acm-doc-sub-header .acm-sub-close {
  position: absolute; top: 50%; right: 18px; transform: translateY(-50%);
  width: 32px; height: 32px; border-radius: 50%;
  background: rgba(255,255,255,0.15) !important; border: 1px solid rgba(255,255,255,0.35) !important;
  color: #fff !important;
  z-index: 2;
}
.acm-doc-sub-header .acm-sub-close:hover { background: rgba(255,255,255,0.28) !important; transform: translateY(-50%) rotate(90deg); }
.acm-doc-sub-card .acm-sub-body { background: #fff !important; padding: 18px 26px 8px; }
.acm-doc-sub-footer { background: #fff !important; border-top: none; padding: 6px 22px 22px; justify-content: flex-end; }
.acm-doc-sub-footer .acm-btn-mini-cancel {
  background: #fff; border: 1.5px solid #67e8f9; color: #0891b2;
  padding: 0 22px; border-radius: 10px; font-weight: 700; font-size: 11.5px; cursor: pointer;
}
.acm-doc-sub-footer .acm-btn-mini-cancel:hover { background: #f5fdff; }
.acm-doc-save {
  background: linear-gradient(135deg, #164e63 0%, #0e7490 35%, #0891b2 70%, #06b6d4 100%) !important;
  box-shadow: 0 4px 12px rgba(40,187,217,.35);
  padding: 0 44px !important; min-width: 120px; font-size: 11.5px !important;
}
.acm-doc-save:hover { filter: brightness(1.08); box-shadow: 0 6px 16px rgba(40,187,217,.45); }
.acm-doc-name-row { display: flex; align-items: stretch; gap: 8px; }
.acm-doc-plus-btn {
  flex-shrink: 0; width: 38px; height: 38px; border-radius: 9px;
  border: 1.5px solid #67e8f9; background: #f5fdff; color: #0891b2;
  cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
  transition: background .15s, border-color .15s;
}
.acm-doc-plus-btn:hover { background: #cffafe; border-color: #0891b2; }

.acm-fileslot-drop {
  display: inline-flex; align-items: center; gap: 8px;
  width: 100%; height: 40px;
  padding: 0 12px;
  border: 1.5px dashed #67e8f9; border-radius: 10px;
  background: #f0fdff; color: #0e7490;
  cursor: pointer; transition: all .18s;
  font-family: inherit;
  white-space: nowrap;
  overflow: hidden;
}
.acm-fileslot-drop:hover { border-color: #0891b2; background: #cffafe; }
.acm-fileslot-drop.acm-input-error { border-color: #ef4444; background: #fef2f2; }
.acm-fileslot-drop-icon { display: inline-flex; flex-shrink: 0; color: #0891b2; }
.acm-fileslot-drop-title { font-size: 12px; font-weight: 700; color: #155e75; flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.acm-fileslot-drop-size {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(8,145,178,0.10);
  color: #0e7490;
  font-size: 10px; font-weight: 700;
  letter-spacing: .03em;
}

.acm-fileslot-chip {
  display: flex; align-items: center; gap: 8px;
  width: 100%; min-height: 40px; padding: 6px 8px 6px 10px;
  border: 1.5px solid #d9f2f7; border-radius: 10px;
  background: #fff;
}
.acm-fileslot-chip.is-existing { border-color: #67e8f9; background: linear-gradient(180deg, #f0fdff, #e6fbff); }
.acm-fileslot-chip.is-new      { border-color: #86efac; background: linear-gradient(180deg, #f0fdf4, #ecfdf5); }
.acm-fileslot-icon {
  width: 26px; height: 26px; border-radius: 7px;
  display: inline-flex; align-items: center; justify-content: center;
  background: #cffafe; color: #0e7490; flex-shrink: 0;
}
.acm-fileslot-chip.is-new .acm-fileslot-icon { background: #d1fae5; color: #047857; }
.acm-fileslot-name {
  flex: 1; min-width: 0;
  font-size: 11.5px; color: #075464; font-weight: 600;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.acm-fileslot-actions { display: inline-flex; gap: 4px; flex-shrink: 0; }
.acm-fileslot-btn {
  width: 26px; height: 26px; border-radius: 7px;
  border: 1px solid #d9f2f7; background: #fff;
  color: #0891b2; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
  padding: 0; transition: all .15s;
}
.acm-fileslot-btn:hover:not(:disabled) { background: #cffafe; border-color: #67e8f9; }
.acm-fileslot-btn:disabled { opacity: .45; cursor: not-allowed; }
.acm-fileslot-btn-view { border-color: #67e8f9; background: linear-gradient(135deg, #ecfeff, #cffafe); color: #0e7490; }
.acm-fileslot-btn-view:hover:not(:disabled) { background: linear-gradient(135deg, #22d3ee, #0891b2); color: #fff; border-color: #0891b2; }
.acm-fileslot-btn-del { color: #ef4444; }
.acm-fileslot-btn-del:hover:not(:disabled) { background: #fee2e2; border-color: #fca5a5; }

.acm-fileslot-removed {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  width: 100%; min-height: 40px; padding: 6px 8px 6px 12px;
  border: 1.5px dashed #fca5a5; border-radius: 10px;
  background: #fef2f2;
}
.acm-fileslot-removed-text { font-size: 11.5px; color: #b91c1c; font-weight: 600; }

[data-bs-theme="dark"] .acm-fileslot-drop { background: rgba(8,145,178,0.10); border-color: rgba(34,211,238,0.40); color: #67e8f9; }
[data-bs-theme="dark"] .acm-fileslot-drop:hover { background: rgba(8,145,178,0.18); border-color: #22d3ee; }
[data-bs-theme="dark"] .acm-fileslot-drop-title { color: #bfeaf2; }
[data-bs-theme="dark"] .acm-fileslot-drop-size { background: rgba(34,211,238,0.22); color: #bfeaf2; }
[data-bs-theme="dark"] .acm-fileslot-chip { background: #11182a; border-color: rgba(255,255,255,0.10); }
[data-bs-theme="dark"] .acm-fileslot-chip.is-existing { background: rgba(8,145,178,0.10); border-color: rgba(34,211,238,0.30); }
[data-bs-theme="dark"] .acm-fileslot-chip.is-new { background: rgba(16,185,129,0.10); border-color: rgba(110,231,183,0.40); }
[data-bs-theme="dark"] .acm-fileslot-icon { background: rgba(34,211,238,0.22); color: #67e8f9; }
[data-bs-theme="dark"] .acm-fileslot-chip.is-new .acm-fileslot-icon { background: rgba(16,185,129,0.22); color: #6ee7b7; }
[data-bs-theme="dark"] .acm-fileslot-name { color: #ecfdf5; }
[data-bs-theme="dark"] .acm-fileslot-btn { background: rgba(255,255,255,0.04); border-color: rgba(255,255,255,0.12); color: #67e8f9; }
[data-bs-theme="dark"] .acm-fileslot-btn:hover:not(:disabled) { background: rgba(34,211,238,0.18); border-color: rgba(34,211,238,0.40); }
[data-bs-theme="dark"] .acm-fileslot-btn-del { color: #fca5a5; }
[data-bs-theme="dark"] .acm-fileslot-btn-del:hover:not(:disabled) { background: rgba(239,68,68,0.18); border-color: rgba(252,165,165,0.50); }
[data-bs-theme="dark"] .acm-fileslot-removed { background: rgba(239,68,68,0.10); border-color: rgba(252,165,165,0.40); }
[data-bs-theme="dark"] .acm-fileslot-removed-text { color: #fca5a5; }

.acm-doc-type-sub-modal { z-index: 10002; }
.acm-doc-type-master-card { max-width: 560px; border-radius: 18px; }
.acm-doc-type-master-head { justify-content: space-between !important; padding: 18px 24px !important; }
.acm-doc-type-master-head-left { display: flex; align-items: center; gap: 14px; }
.acm-doc-type-master-icon {
  width: 44px; height: 44px; border-radius: 12px;
  background: rgba(255,255,255,0.20); border: 1px solid rgba(255,255,255,0.35);
  display: inline-flex; align-items: center; justify-content: center;
  color: #fff; flex-shrink: 0;
}
.acm-doc-type-master-sub { font-size: 11px; color: rgba(255,255,255,0.85); margin-top: 3px; }
.acm-doc-type-master-body { padding: 18px 24px 4px !important; }
.acm-doc-type-master-body .acm-row { margin-bottom: 14px; }
.acm-doc-type-master-footer { padding: 8px 24px 22px !important; justify-content: flex-end !important; }
.acm-doc-type-master-save {
  background: linear-gradient(135deg, #1e3a8a 0%, #1e40af 60%, #2563eb 100%) !important;
  display: inline-flex !important; align-items: center; gap: 8px;
  min-width: 200px;
}
.acm-doc-type-master-save:hover { filter: brightness(1.1); }
[data-bs-theme="dark"] .acm-doc-type-master-save {
  background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 60%, #1e40af 100%) !important;
}

[data-bs-theme="dark"] .acm-doc-sub-card {
  background: #11182a !important;
  border: 1px solid rgba(255,255,255,0.08);
  box-shadow: 0 24px 60px -16px rgba(0,0,0,.65), 0 8px 24px rgba(0,0,0,.45);
}
[data-bs-theme="dark"] .acm-doc-sub-header {
  background: linear-gradient(135deg, #105765 0%, #164e63 35%, #0e7490 70%, #0891b2 100%) !important;
}
[data-bs-theme="dark"] .acm-doc-sub-title { color: #fff; }
[data-bs-theme="dark"] .acm-doc-sub-header .acm-sub-close {
  background: rgba(255,255,255,0.15) !important;
  border-color: rgba(255,255,255,0.35) !important;
  color: #fff !important;
}
[data-bs-theme="dark"] .acm-doc-sub-header .acm-sub-close:hover { background: rgba(255,255,255,0.28) !important; }
[data-bs-theme="dark"] .acm-doc-sub-card .acm-sub-body { background: #11182a !important; }
[data-bs-theme="dark"] .acm-doc-sub-footer { background: #11182a !important; }
[data-bs-theme="dark"] .acm-doc-sub-footer .acm-btn-mini-cancel {
  background: transparent; border-color: rgba(34,211,238,0.45); color: #67e8f9;
}
[data-bs-theme="dark"] .acm-doc-sub-footer .acm-btn-mini-cancel:hover { background: rgba(34,211,238,0.12); }
[data-bs-theme="dark"] .acm-doc-save {
  background: linear-gradient(135deg, #105765 0%, #164e63 35%, #0e7490 70%, #0891b2 100%) !important;
  color: #fff !important;
  box-shadow: 0 4px 12px rgba(0,0,0,.55);
}
[data-bs-theme="dark"] .acm-doc-save:hover { filter: brightness(1.15); }
[data-bs-theme="dark"] .acm-doc-plus-btn {
  background: rgba(34,211,238,0.10);
  border-color: rgba(34,211,238,0.45);
  color: #67e8f9;
}
[data-bs-theme="dark"] .acm-doc-plus-btn:hover { background: rgba(34,211,238,0.20); border-color: #22d3ee; color: #cffafe; }
.acm-btn-save:hover { background: linear-gradient(135deg, #0e7490, #164e63); transform: translateY(-1px); }
.acm-btn-mini-cancel { display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box; height: 40px; padding: 0 18px; border-radius: 10px; border: 1.5px solid rgba(8,145,178,.3); background: #fff; color: #155e75; font-family: inherit; font-size: 11.5px; font-weight: 700; cursor: pointer; }
.acm-btn-mini-cancel:hover { border-color: #0891b2; }

.acm-radio-pills { display: inline-flex; gap: 10px; flex-wrap: wrap; }
.acm-radio-pill { display: inline-flex; align-items: center; gap: 8px; padding: 8px 18px; border: 1.5px solid #e1f0f3; border-radius: 9px; background: #fff; cursor: pointer; font-size: 12px; font-weight: 700; color: #6b7280; user-select: none; }
.acm-radio-pill input[type="radio"] { accent-color: #0891b2; width: 13px; height: 13px; margin: 0; }
.acm-radio-pill.is-active { border-color: #0891b2; background: #ecfeff; color: #155e75; box-shadow: 0 0 0 3px rgba(8,145,178,.10); }

.acm-history { margin: 10px 30px 0 22px; border-radius: 12px; border: 1.5px solid #67e8f9; background: #fff; overflow: hidden; box-shadow: 0 2px 12px rgba(40,187,217,.09); flex-shrink: 0; max-height: 46px; transition: max-height .38s cubic-bezier(.4,0,.2,1); }
.acm-history.acm-hist-open { max-height: 340px; }
.acm-history-header { height: 46px; box-sizing: border-box; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 0 16px; cursor: pointer; background: linear-gradient(110deg, #ecfeff 0%, #cffafe 100%); border-left: 4px solid #0891b2; user-select: none; }
.acm-history-header:hover { background: linear-gradient(110deg, #cffafe, #bfeaf2); }
.acm-history-header-left { display: flex; align-items: center; gap: 10px; min-width: 0; }
.acm-history-icon { width: 28px; height: 28px; border-radius: 8px; background: linear-gradient(135deg, #0891b2, #155e75); color: #fff; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.acm-history-title { font-size: 13px; font-weight: 700; letter-spacing: -0.01em; color: #075464; white-space: nowrap; }
.acm-history-meta { font-size: 10.5px; font-weight: 500; color: #0891b2; margin-top: 1px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.acm-history-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.acm-history-badge { padding: 3px 11px; border-radius: 20px; background: linear-gradient(135deg, #0891b2, #0e7490); color: #fff; font-size: 8.5px; font-weight: 800; letter-spacing: .05em; text-transform: uppercase; white-space: nowrap; }
.acm-history-chevron { width: 22px; height: 22px; border-radius: 50%; background: rgba(8,145,178,.12); display: flex; align-items: center; justify-content: center; color: #0891b2; transition: transform .3s; }
.acm-history-chevron.acm-open { transform: rotate(180deg); }
.acm-history-body { overflow-y: auto; max-height: calc(340px - 46px); border-top: 1px solid #cffafe; }

@media (max-width: 900px) {
  .acm-card { max-width: 100%; }
  .acm-row-3, .acm-row-4 { grid-template-columns: repeat(2, 1fr); }
}
@media (max-width: 680px) {
  .acm-row-2, .acm-row-3, .acm-row-4 { grid-template-columns: 1fr; }
  .acm-stepper { overflow-x: auto; }
  .acm-step { min-width: 200px; flex: 0 0 auto; }
}

[data-bs-theme="dark"] .acm-card {
  background: linear-gradient(165deg, #0b1220 0%, #11182a 45%, #131c30 100%);
  border-color: rgba(34,211,238,0.20);
  box-shadow: 0 32px 80px -20px rgba(0,0,0,0.7), 0 12px 30px rgba(0,0,0,0.45);
}
[data-bs-theme="dark"] .acm-body {
  background: #0c1322;
  scrollbar-color: #164e63 #11182a;
}
[data-bs-theme="dark"] .acm-body::-webkit-scrollbar-track { background: #11182a; }
[data-bs-theme="dark"] .acm-body::-webkit-scrollbar-thumb { background: #0e7490; }
[data-bs-theme="dark"] .acm-stepper,
[data-bs-theme="dark"] .acm-tabs { background: #0c1322; border-bottom-color: rgba(34,211,238,0.18); }

[data-bs-theme="dark"] .acm-header {
  background: linear-gradient(135deg, #183338 0%, #1c3d44 50%, #1d4249 100%);
  border-bottom-color: rgba(34,211,238,0.20);
}
[data-bs-theme="dark"] .acm-title { color: #cdeef4; }
[data-bs-theme="dark"] .acm-subtitle { color: #9aa0b4; }
[data-bs-theme="dark"] .acm-close {
  background: rgba(255,255,255,0.06);
  border-color: rgba(34,211,238,0.30);
  color: #67e8f9;
}
[data-bs-theme="dark"] .acm-close:hover {
  background: rgba(34,211,238,0.15);
  border-color: #22d3ee;
  color: #cdeef4;
}
[data-bs-theme="dark"] .acm-top-progress { background: rgba(34,211,238,.14); }
[data-bs-theme="dark"] .acm-top-progress > span { background: linear-gradient(90deg, transparent, #22d3ee 30%, #67e8f9 70%, transparent); }

[data-bs-theme="dark"] .acm-step-active { background: linear-gradient(135deg, rgba(29,129,149,0.45) 0%, rgba(40,187,217,0.30) 100%); border-color: #22d3ee; box-shadow: 0 6px 22px rgba(0,0,0,.4), 0 0 0 1px rgba(34,211,238,.15) inset; }
[data-bs-theme="dark"] .acm-step-active .acm-step-title { color: #f1f5f9; }
[data-bs-theme="dark"] .acm-step-active .acm-step-sub { color: #67e8f9; }
[data-bs-theme="dark"] .acm-step-done { background: linear-gradient(135deg, rgba(6,95,70,0.45) 0%, rgba(16,185,129,0.20) 100%); border-color: #34d399; box-shadow: 0 6px 20px rgba(0,0,0,.4); }
[data-bs-theme="dark"] .acm-step-done .acm-step-title { color: #d1fae5; }
[data-bs-theme="dark"] .acm-step-done .acm-step-sub { color: #6ee7b7; }
[data-bs-theme="dark"] .acm-step-incomplete { background: rgba(40,52,70,0.60); border-color: rgba(148,163,184,0.25); box-shadow: 0 4px 14px rgba(0,0,0,.30); }
[data-bs-theme="dark"] .acm-step-incomplete .acm-step-badge { background: #2b3650; color: #cbd5e1; }
[data-bs-theme="dark"] .acm-step-incomplete .acm-step-title { color: #cbd5e1; }
[data-bs-theme="dark"] .acm-step-incomplete .acm-step-sub { color: #94a3b8; }
[data-bs-theme="dark"] .acm-step-pending { background: rgba(40,52,70,0.75); border-color: rgba(34,211,238,0.18); opacity: 0.92; }
[data-bs-theme="dark"] .acm-step-pending .acm-step-badge { background: #232c44; border-color: rgba(34,211,238,0.25); color: #94a3b8; }
[data-bs-theme="dark"] .acm-step-pending .acm-step-num { background: #232c44; color: #cbd5e1; border-color: #11182a; }
[data-bs-theme="dark"] .acm-step-pending .acm-step-title { color: #cbd5e1; }
[data-bs-theme="dark"] .acm-step-pending .acm-step-sub { color: #94a3b8; }
[data-bs-theme="dark"] .acm-connector-line { background: rgba(255,255,255,0.06); }

[data-bs-theme="dark"] .acm-history { background: #11182a; border-color: rgba(34,211,238,0.20); box-shadow: 0 2px 12px rgba(0,0,0,0.35); }
[data-bs-theme="dark"] .acm-history-header { background: linear-gradient(110deg, rgba(29,129,149,0.30) 0%, rgba(40,187,217,0.20) 100%); border-left-color: #22d3ee; }
[data-bs-theme="dark"] .acm-history-header:hover { background: linear-gradient(110deg, rgba(29,129,149,0.40), rgba(40,187,217,0.30)); }
[data-bs-theme="dark"] .acm-history-title { color: #cffafe; }
[data-bs-theme="dark"] .acm-history-meta { color: #67e8f9; }
[data-bs-theme="dark"] .acm-history-body { border-top-color: rgba(34,211,238,0.18); }
[data-bs-theme="dark"] .acm-history-badge { background: rgba(8,145,178,0.30); color: #67e8f9; }
[data-bs-theme="dark"] .acm-history-icon { background: linear-gradient(135deg, #164e63, #105765); }
[data-bs-theme="dark"] .acm-history-chevron { background: rgba(34,211,238,0.15); color: #67e8f9; }

[data-bs-theme="dark"] .acm-tab-off { color: #9fc0c7; }
[data-bs-theme="dark"] .acm-tab-on { color: #67e8f9; border-bottom-color: #22d3ee; }
.acm-tab { border-radius: 9px 9px 0 0; transition: color .15s, border-color .15s, background .15s; }
.acm-tab-off:hover { color: #0e7490; background: rgba(8,145,178,.05); border-bottom-color: #67e8f9; }
.acm-tab-on { color: #155e75; background: rgba(8,145,178,.08); border-bottom-color: #0891b2; }
.acm-tab:focus-visible { outline: 2px solid #22d3ee; outline-offset: -2px; }
[data-bs-theme="dark"] .acm-tab-off:hover { color: #bfeaf2; background: rgba(34,211,238,.08); border-bottom-color: rgba(34,211,238,.45); }
[data-bs-theme="dark"] .acm-tab-on { background: rgba(34,211,238,.12); }
.acm-root .master-select-wrap:not(.show):not(.disabled) .master-select-toggle:hover:not(:disabled) {
  border-color: rgba(8,145,178,.55) !important;
  box-shadow: 0 2px 6px rgba(8,145,178,.08) !important;
}
.acm-root .master-select-wrap.show .master-select-toggle {
  background: var(--vz-card-bg, #fff) !important;
  border-color: #0891b2 !important;
  box-shadow: 0 0 0 3px rgba(8,145,178,.15), 0 4px 12px rgba(8,145,178,.12) !important;
}
.acm-root .master-select-wrap.show .master-select-chev { color: #0891b2; }
.acm-root .master-select-wrap.invalid .master-select-toggle { border-color: #ef4444 !important; }
.acm-root .master-select-wrap.invalid.show .master-select-toggle { box-shadow: 0 0 0 3px rgba(239,68,68,.15) !important; }
[data-bs-theme="dark"] .acm-root .master-select-wrap:not(.show):not(.disabled) .master-select-toggle:hover:not(:disabled) { border-color: #22d3ee !important; box-shadow: 0 2px 8px rgba(0,0,0,.3) !important; }
[data-bs-theme="dark"] .acm-root .master-select-wrap.show .master-select-toggle { background: #142b30 !important; border-color: #22d3ee !important; box-shadow: 0 0 0 3px rgba(34,211,238,.2) !important; }
[data-bs-theme="dark"] .acm-root .master-select-wrap.show .master-select-chev { color: #67e8f9; }

[data-bs-theme="dark"] .acm-section {
  background: #1f2942;
  border-color: rgba(34,211,238,0.35);
  box-shadow:
    0 6px 22px rgba(0,0,0,0.50),
    inset 0 1px 0 rgba(255,255,255,0.06);
}
[data-bs-theme="dark"] .acm-section-head {
  background: linear-gradient(110deg, rgba(8,145,178,0.22) 0%, rgba(34,211,238,0.10) 100%);
  border-bottom-color: rgba(34,211,238,0.28);
}
[data-bs-theme="dark"] .acm-section-icon { background: linear-gradient(135deg, #0891b2, #155e75); color: #fff; border-color: rgba(34,211,238,0.55); box-shadow: 0 2px 8px rgba(8,145,178,0.35); }
[data-bs-theme="dark"] .acm-section-title { color: #ffffff; }
[data-bs-theme="dark"] .acm-section-sub { color: #d1d5db; }

[data-bs-theme="dark"] .acm-root .master-select-toggle {
  background: #131c33;
  border-color: rgba(34,211,238,0.50);
  color: #ffffff;
}
[data-bs-theme="dark"] .acm-root .master-select-toggle:disabled { color: #94a3b8; }
[data-bs-theme="dark"] .acm-root .master-datepicker-toggle {
  background: #131c33;
  border-color: rgba(34,211,238,0.50);
  color: #ffffff;
}
[data-bs-theme="dark"] .acm-root .master-datepicker-toggle:hover { border-color: rgba(34,211,238,0.75); }
[data-bs-theme="dark"] .acm-root .master-datepicker-toggle::placeholder { color: #94a3b8; }
[data-bs-theme="dark"] .acm-root .master-datepicker-toggle:disabled { color: #94a3b8; }

[data-bs-theme="dark"] .acm-root .avm-master-select .master-select-wrap:not(.disabled):not(.show) .master-select-toggle:not(:disabled) {
  background: #0c2125 !important;
  border-color: #2a606b !important;
}
/* Locked dropdowns (Address Type, State before a Country is picked) take the
   same surface as the rest, not the lighter disabled purple. */
[data-bs-theme="dark"] .acm-root .avm-master-select .master-select-wrap.disabled .master-select-toggle,
[data-bs-theme="dark"] .acm-root .avm-master-select .master-select-toggle:disabled {
  background: #0c2125 !important;
  border-color: #2a606b !important;
}
.acm-root .master-select-placeholder {
  opacity: 1;
  color: color-mix(in srgb, var(--vz-secondary-color) 65%, transparent);
}
[data-bs-theme="dark"] .acm-field .avm-input.acm-input-error { background: rgba(239,68,68,0.10); border-color: #ef4444; }
[data-bs-theme="dark"] .acm-radio-pill { background: #131c33; border-color: rgba(34,211,238,0.40); color: #bfeaf2; }
[data-bs-theme="dark"] .acm-radio-pill.is-active { background: rgba(8,145,178,0.45); border-color: #22d3ee; color: #ffffff; }

[data-bs-theme="dark"] .acm-add-pill { background: rgba(34,211,238,0.12); border-color: rgba(34,211,238,0.40); color: #67e8f9; }
[data-bs-theme="dark"] .acm-add-pill:hover { background: rgba(34,211,238,0.22); border-color: #22d3ee; color: #cffafe; }
[data-bs-theme="dark"] .acm-row-btn { background: #1c2531; border-color: rgba(34,211,238,0.20); color: #67e8f9; }
[data-bs-theme="dark"] .acm-row-btn:hover { background: rgba(34,211,238,0.18); border-color: #22d3ee; color: #cffafe; }
[data-bs-theme="dark"] .acm-row-btn-del:hover { background: rgba(239,68,68,0.18); border-color: #ef4444; color: #fca5a5; }

[data-bs-theme="dark"] .acm-table thead tr {
  background: linear-gradient(180deg, rgba(28,37,49,0.85), rgba(17,24,42,0.85)) !important;
}
[data-bs-theme="dark"] .acm-table thead th {
  color: #67e8f9 !important;
  background: #16202d !important;
  box-shadow: inset 0 -1.5px 0 0 rgba(34,211,238,0.20) !important;
  border-bottom-color: transparent !important;
}
[data-bs-theme="dark"] .acm-table tbody td {
  color: #e2e8f0;
  border-bottom-color: rgba(255,255,255,0.06);
}
[data-bs-theme="dark"] .acm-table tbody tr:hover td { background: rgba(34,211,238,0.06) !important; }
[data-bs-theme="dark"] .acm-empty-row td { color: #64748b !important; background: transparent !important; }
[data-bs-theme="dark"] .acm-empty-row strong { color: #67e8f9 !important; }
[data-bs-theme="dark"] .acm-table tbody td[style*="color: rgb(31, 41, 55)"],
[data-bs-theme="dark"] .acm-table tbody td[style*="color:#1f2937"] { color: #f1f5f9 !important; }
[data-bs-theme="dark"] .acm-table tbody td[style*="color: rgb(107, 114, 128)"],
[data-bs-theme="dark"] .acm-table tbody td[style*="color:#6b7280"] { color: #94a3b8 !important; }
[data-bs-theme="dark"] .acm-section-body-table { background: transparent !important; }
[data-bs-theme="dark"] .acm-table-wrap { background: transparent; border-color: rgba(34,211,238,0.25); scrollbar-color: #0e7490 #11182a; }
[data-bs-theme="dark"] .acm-table-wrap::-webkit-scrollbar-track { background: #11182a; }
[data-bs-theme="dark"] .acm-table-wrap::-webkit-scrollbar-thumb { background: #0e7490; }
[data-bs-theme="dark"] .acm-table-wrap::-webkit-scrollbar-thumb:hover { background: #0891b2; }
[data-bs-theme="dark"] .acm-table-wrap::-webkit-scrollbar-corner { background: #11182a; }
[data-bs-theme="dark"] .acm-expiry-na     { background: rgba(255,255,255,0.05); color: #94a3b8; border-color: rgba(255,255,255,0.10); }
[data-bs-theme="dark"] .acm-issue-date    { background: rgba(99,102,241,0.20); color: #c7d2fe; border-color: rgba(99,102,241,0.40); }
[data-bs-theme="dark"] .acm-expiry-future { background: rgba(16,185,129,0.18); color: #6ee7b7; border-color: rgba(16,185,129,0.40); }
[data-bs-theme="dark"] .acm-expiry-past   { background: rgba(239,68,68,0.18); color: #fca5a5; border-color: rgba(239,68,68,0.40); }
[data-bs-theme="dark"] .acm-expiry-soon   { background: rgba(245,158,11,0.18); color: #fcd34d; border-color: rgba(245,158,11,0.40); }
[data-bs-theme="dark"] .acm-doc-code { background: rgba(34,211,238,0.15); color: #67e8f9; border-color: rgba(34,211,238,0.30); }
[data-bs-theme="dark"] .acm-pill-yes { background: rgba(16,185,129,0.18); color: #6ee7b7; border-color: rgba(16,185,129,0.40); }
[data-bs-theme="dark"] .acm-pill-no  { background: rgba(255,255,255,0.06); color: #94a3b8; border-color: rgba(255,255,255,0.20); }
[data-bs-theme="dark"] .acm-primary-row td { background: rgba(8,145,178,0.10); }
[data-bs-theme="dark"] .acm-primary-row:hover td { background: rgba(8,145,178,0.16); }
[data-bs-theme="dark"] .acm-primary-tag { background: rgba(8,145,178,0.20); color: #bfeaf2; border-color: rgba(34,211,238,0.40); }
[data-bs-theme="dark"] .acm-attach-link { color: #67e8f9; }
[data-bs-theme="dark"] .acm-attach-link:hover { color: #cffafe; }
[data-bs-theme="dark"] .acm-doc-action-upload { background: rgba(34,211,238,0.12); color: #67e8f9; border-color: rgba(34,211,238,0.30); }
[data-bs-theme="dark"] .acm-doc-action-download { background: rgba(16,185,129,0.12); color: #6ee7b7; border-color: rgba(16,185,129,0.30); }
[data-bs-theme="dark"] .acm-doc-action-view { background: rgba(56,189,248,0.12); color: #7dd3fc; border-color: rgba(56,189,248,0.30); }

[data-bs-theme="dark"] .acm-doc-toolbar { background: transparent; }
[data-bs-theme="dark"] .acm-doc-search input {
  background: #131c33 !important;
  border-color: rgba(34,211,238,0.40) !important;
  color: #ffffff;
}
[data-bs-theme="dark"] .acm-doc-search input::placeholder { color: #94a3b8; }
[data-bs-theme="dark"] .acm-doc-search input:focus {
  border-color: #22d3ee !important;
  box-shadow: 0 0 0 3px rgba(34,211,238,0.22) !important;
}
[data-bs-theme="dark"] .acm-doc-search-icon { color: #67e8f9; }
[data-bs-theme="dark"] .acm-doc-count { color: #67e8f9; background: rgba(8,145,178,0.18); border-color: rgba(34,211,238,0.35); }

[data-bs-theme="dark"] .acm-footer {
  background: linear-gradient(180deg, rgba(15,23,42,0.6) 0%, rgba(17,24,42,0.95) 100%);
  border-top-color: rgba(34,211,238,0.25);
}
[data-bs-theme="dark"] .acm-req-note { color: #67e8f9; font-weight: 600; }
[data-bs-theme="dark"] .acm-btn-prev { background: rgba(34,211,238,0.08); color: #bfeaf2; border-color: rgba(34,211,238,0.45); }
[data-bs-theme="dark"] .acm-btn-prev:hover { background: rgba(34,211,238,0.18); border-color: #22d3ee; color: #ffffff; }


@media (max-width: 1440px) {
  .acm-root { padding: 10px; }
  .acm-card {
    max-width: min(1224px, calc(100vw - 20px));
    height: min(94vh, calc(100vh - 16px));
  }
  .acm-header { padding: 12px 18px; }
  .acm-stepper { padding: 12px 26px 10px 18px; }
  .acm-history { margin: 10px 26px 0 18px; }
  .acm-body { padding: 14px 18px 16px; }
  .acm-footer { padding: 10px 18px; }
  .acm-section-body, .acm-sec-pad { padding: 14px; }
}

@media (max-width: 1280px) {
  .acm-row-4 { grid-template-columns: 1fr 1fr; }
  .acm-step { padding: 9px 11px; gap: 9px; }
  .acm-step-badge-wrap,
  .acm-step-badge { width: 34px; height: 34px; }
  .acm-step-title { font-size: 11.5px; }
  .acm-step-sub   { font-size: 9px; }
  .acm-step-connector { flex-basis: 18px; }
}

@media (max-width: 1024px) {
  .acm-root { padding: 8px; }
  .acm-card {
    max-width: min(1224px, calc(100vw - 16px));
    height: min(96vh, calc(100vh - 12px));
  }
  .acm-row-4 { grid-template-columns: 1fr 1fr; }
  .acm-row-3 { grid-template-columns: 1fr 1fr; }
  .acm-row-2 { grid-template-columns: 1fr 1fr; }
  .acm-section-body, .acm-sec-pad { padding: 12px; }
  .acm-stepper { padding: 10px 22px 8px 14px; flex-wrap: wrap; gap: 8px; }
  .acm-history { margin: 10px 22px 0 14px; }
  .acm-step-connector { display: none; }
  .acm-step { flex: 1 1 calc(50% - 6px); min-width: 0; }
  .acm-tabs { margin: 10px 22px 0 14px; }
  .acm-body { padding: 12px 14px 14px; }
}

@media (max-width: 640px) {
  .acm-root { padding: 0; align-items: stretch; }
  .acm-card {
    border-radius: 0;
    max-height: 100vh;
    height: 100vh;
    width: 100vw;
    max-width: 100vw;
  }
  .acm-header { padding: 14px 16px; flex-direction: column; align-items: flex-start; gap: 10px; }
  .acm-header-icon { width: 40px; height: 40px; }
  .acm-title { font-size: 16px; }
  .acm-subtitle   { font-size: 11.5px; }
  .acm-close { position: absolute; top: 12px; right: 12px; }
  .acm-stepper { flex-direction: column; align-items: stretch; gap: 8px; padding: 12px; }
  .acm-history { margin: 10px 12px 0; }
  .acm-step-connector { display: none; }
  .acm-step { width: 100%; flex: 0 0 auto; }
  .acm-tabs { margin: 8px 12px 0; overflow-x: auto; scrollbar-width: none; }
  .acm-tab { flex: 0 0 auto; font-size: 11.5px; padding: 8px 10px; }
  .acm-body { padding: 12px; }
  .acm-row-4, .acm-row-3, .acm-row-2 { grid-template-columns: 1fr; }
  .acm-row-3:has(> :nth-child(5):last-child) { grid-template-columns: 1fr; }
  .acm-row-3:has(> :nth-child(5):last-child) > * { grid-column: auto; }
  .acm-row { gap: 10px; }
  .acm-section-head { padding: 10px 12px; gap: 8px; }
  .acm-section-title { font-size: 12.5px; }
  .acm-section-sub { display: none; }
  .acm-section-body, .acm-sec-pad { padding: 10px; }
  .acm-footer {
    padding: 10px 12px 14px;
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }
  .acm-req-note { display: none; }
  .acm-footer-actions {
    width: 100%;
    display: flex;
    flex-direction: row;
    align-items: stretch;
    gap: 8px;
  }
  .acm-btn-prev, .acm-btn-next {
    flex: 1 1 0;
    min-width: 0;
    padding: 0 14px;
    font-size: 11.5px;
    justify-content: center;
  }
  .acm-sub-modal { padding: 0; align-items: stretch; }
  .acm-sub-card { border-radius: 0; max-height: 100vh; height: 100vh; width: 100vw; }
  .acm-sub-header { padding: 14px 16px; }
  .acm-sub-body { padding: 14px; }
  .acm-sub-footer {
    padding: 12px 14px 14px;
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }
  .acm-btn-mini-cancel, .acm-btn-save, .acm-doc-save { width: 100%; flex: 0 0 auto; }
  .acm-doc-toolbar { padding: 10px 12px 0 14px; }
  .acm-doc-pag-wrap .wl-pager { padding-left: 12px; padding-right: 12px; }
  .acm-doc-search { max-width: 100%; }
  .acm-doc-count { align-self: flex-start; }
  .acm-subtabs-row { flex-wrap: wrap; gap: 6px; }
  .acm-recap-grid { grid-template-columns: 1fr; }
  .acm-same-banner { padding: 10px 12px; gap: 10px; }
  .acm-same-banner-sub { font-size: 11.5px; }
  .acm-add-pill { font-size: 11.5px; padding: 0 12px; }
  .acm-section-head-row { flex-wrap: wrap; gap: 8px; }
}
/* ═════ 8px rhythm + Service-form typography (same as Service Management forms) ═════
   Applies to the customer form and every pop-up it opens (address, GST, bank, documents). */
:is(.acm-root, .acm-sub-modal) .acm-section { margin: 0 0 8px; }
:is(.acm-root, .acm-sub-modal) .acm-section:last-child { margin-bottom: 0; }
.acm-root .acm-body > .acm-section + .acm-section { margin-top: 0; }
.acm-root .acm-body { padding-top: 8px !important; padding-bottom: 8px !important; }
.acm-root .acm-body > .acm-history { margin: 0 0 8px; }
.acm-root .acm-kyc-stage { gap: 8px; }
.acm-root .acm-kyc-stage > * { margin-top: 0; margin-bottom: 0; }
/* Section header: 8px padding (12px on the left = 4px strip + 8px), 8px between icon / titles / actions. */
:is(.acm-root, .acm-sub-modal) .acm-section-head { padding: 8px 8px 8px 12px; gap: 8px; }
:is(.acm-root, .acm-sub-modal) .acm-section-head-row { gap: 8px; }
/* Section body: 8px all round (left 12px = strip + 8px). */
:is(.acm-root, .acm-sub-modal) .acm-section-body { padding: 8px 8px 8px 12px; }
:is(.acm-root, .acm-sub-modal) .acm-section-body.acm-section-body-table { padding: 8px 8px 8px 12px !important; }
.acm-root .acm-doc-toolbar { padding: 8px 8px 0 12px; }
/* Fields: 8px between every field, row and grid. */
:is(.acm-root, .acm-sub-modal) :is(.acm-g4, .acm-g3, .acm-g2) { gap: 8px; }
:is(.acm-root, .acm-sub-modal) .acm-row { gap: 8px; margin-bottom: 8px; }
:is(.acm-root, .acm-sub-modal) .acm-row:last-child { margin-bottom: 0; }
.acm-pop-bd { gap: 8px; padding: 8px !important; }
.acm-pop-ft { padding: 8px 16px; }
.acm-hs-mirror .acm-hs-grid { gap: 8px; }
.acm-addr-err { margin: 8px 8px 0 12px; }

/* Container header title + sub title — Service form look. */
:is(.acm-root, .acm-sub-modal) .acm-section-title { font-size: 11px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: #0e7490; }
:is(.acm-root, .acm-sub-modal) .acm-section-sub { margin-left: 6px; font-size: 10.5px; font-weight: 500; letter-spacing: 0; text-transform: none; color: #5fb4c6; }
:is(.acm-root, .acm-sub-modal) .acm-section-sub::before { margin-right: 6px; color: #a5f3fc; }
:is(.acm-root, .acm-sub-modal) .acm-section-icon { width: 30px; height: 30px; border-radius: 8px; background: #ecfeff; border: 1px solid #bfe9f1; color: #0891b2; box-shadow: none; flex-shrink: 0; }

/* Field labels — Service form look: small uppercase slate, 5px above the input. */
:is(.acm-root, .acm-sub-modal) .avm-field-label { display: inline-flex; align-items: center; gap: 4px; height: 16px; margin: 0 0 5px; line-height: 1; font-size: 9.5px; font-weight: 800; letter-spacing: .07em; text-transform: uppercase; color: #45707f; }
:is(.acm-root, .acm-sub-modal) .avm-field-label .avm-req { color: #f43f5e; margin-left: 0; }
:is(.acm-root, .acm-sub-modal) .avm-field-label .acm-opt { letter-spacing: 0; }
:is(.acm-root, .acm-sub-modal) .acm-field.has-error .avm-field-label { color: #45707f; }

[data-bs-theme="dark"] :is(.acm-root, .acm-sub-modal) .acm-section-title { color: #67e8f9; }
[data-bs-theme="dark"] :is(.acm-root, .acm-sub-modal) .acm-section-sub { color: #5fb4c6; }
[data-bs-theme="dark"] :is(.acm-root, .acm-sub-modal) .acm-section-icon { background: rgba(34,211,238,.12); border-color: rgba(34,211,238,.3); color: #67e8f9; }
[data-bs-theme="dark"] :is(.acm-root, .acm-sub-modal) .avm-field-label { color: #cbd5e1; }
/* Card headers whose subtitle sits under the title (prototype whm-sec: Address & Contact Person Details,
   and every pop-up card) — no "|" separator. Basic details / Stage 2 panels keep the inline "| subtitle". */
:is(.acm-root, .acm-sub-modal) :is(.acm-sec-stack, .acm-pop-sec) .acm-section-sub { display: block; margin: 3px 0 0; line-height: 1.3; }
:is(.acm-root, .acm-sub-modal) :is(.acm-sec-stack, .acm-pop-sec) .acm-section-sub::before { content: none; display: none; }
:is(.acm-root, .acm-sub-modal) :is(.acm-sec-stack, .acm-pop-sec) .acm-section-title { display: inline-flex; align-items: center; gap: 6px; }
/* Stage 2 tabs — prototype underline tabs (sf-dd-tabs): plain text + icon, 3px teal gradient under the active tab. */
.acm-root .acm-kyc-stage .acm-subtabs-row { margin: 0; }
.acm-root .acm-kyc-stage .dt-tabrail { display: block; width: 100%; padding: 0 !important; margin: 0 !important; background: transparent !important; border: 0 !important; border-bottom: 1px solid #e2eef3 !important; border-radius: 0 !important; box-shadow: none !important; }
.acm-root .acm-kyc-stage .dt-tabs { display: flex; gap: 22px !important; padding: 0 4px !important; background: transparent !important; border: 0 !important; box-shadow: none !important; }
.acm-root .acm-kyc-stage .dt-tab { position: relative; display: inline-flex; align-items: center; gap: 8px; height: 42px !important; min-height: 42px !important; padding: 0 2px !important; border: 0 !important; border-radius: 0 !important; background: transparent !important; box-shadow: none !important; color: #64748b !important; font: 700 12.5px/1 'DM Sans', sans-serif !important; cursor: pointer; transform: none !important; }
.acm-root .acm-kyc-stage .dt-tab::after { content: ''; position: absolute; left: 0; right: 0; bottom: -1px; height: 3px; border-radius: 3px 3px 0 0; background: transparent; }
.acm-root .acm-kyc-stage .dt-tab:hover { color: #0e7490 !important; }
.acm-root .acm-kyc-stage .dt-tab.on { color: #0e7490 !important; }
.acm-root .acm-kyc-stage .dt-tab.on::after { background: linear-gradient(90deg, #0e7490, #0891b2 50%, #22d3ee); }
.acm-root .acm-kyc-stage .dt-tab i { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: 7px; font-size: 13px; color: #94a3b8; background: transparent; }
.acm-root .acm-kyc-stage .dt-tab.on i { color: #fff; background: linear-gradient(135deg, #22d3ee, #0891b2 60%, #0e7490); box-shadow: 0 3px 8px -3px rgba(8,145,178,.6); }
[data-bs-theme="dark"] .acm-root .acm-kyc-stage .dt-tabrail { border-bottom-color: rgba(34,211,238,.18) !important; }
[data-bs-theme="dark"] .acm-root .acm-kyc-stage .dt-tab { color: #94a3b8 !important; }
[data-bs-theme="dark"] .acm-root .acm-kyc-stage .dt-tab.on, [data-bs-theme="dark"] .acm-root .acm-kyc-stage .dt-tab:hover { color: #67e8f9 !important; }
/* Document / record count badge — prototype sf-doc-count: teal gradient pill, white 10px text. */
:is(.acm-root, .acm-sub-modal) .acm-doc-count { display: inline-flex !important; align-items: center !important; height: 22px !important; padding: 0 10px !important; border-radius: 999px !important; border: 0 !important; background: linear-gradient(135deg, #22d3ee, #0891b2) !important; color: #fff !important; font: 800 10px/1 'DM Sans', sans-serif !important; box-shadow: 0 4px 10px -4px rgba(8,145,178,.6) !important; white-space: nowrap; }
[data-bs-theme="dark"] :is(.acm-root, .acm-sub-modal) .acm-doc-count { background: linear-gradient(135deg, #0891b2, #0e7490) !important; color: #fff !important; }
/* "What We Did in the Previous Stages" — prototype bref-box (Summary) + cposum stage card */
.acm-root .acm-body > .acm-sum { margin: 0 0 8px; flex-shrink: 0; }
.acm-sum { border-radius: 14px; border: 1px solid #c4ecf4; background: #fff; overflow: hidden; box-shadow: 0 1px 3px rgba(8,40,60,.05); }
.acm-sum__hd { display: flex; align-items: center; gap: 10px; padding: 8px 12px; cursor: pointer; user-select: none; background: linear-gradient(110deg, #e6fbff 0%, #d8f6fc 55%, #ecfeff 100%); }
.acm-sum.is-open .acm-sum__hd { border-bottom: 1px solid #c4ecf4; }
.acm-sum__ico { flex: 0 0 30px; width: 30px; height: 30px; border-radius: 9px; display: inline-flex; align-items: center; justify-content: center; color: #fff; background: linear-gradient(135deg, #22d3ee, #0891b2 60%, #0e7490); box-shadow: 0 4px 10px -4px rgba(8,145,178,.6); }
.acm-sum__mid { flex: 1; min-width: 0; }
.acm-sum__row { display: flex; align-items: center; gap: 8px; }
.acm-sum__label { font: 800 10px/1 'DM Sans', sans-serif; color: #0891b2; letter-spacing: .02em; }
.acm-sum__sep { width: 1px; height: 12px; background: #67e8f9; }
.acm-sum__title { font: 800 12px/1.2 'DM Sans', sans-serif; color: #0c2c3a; }
.acm-sum__sub { margin-top: 2px; font: 500 10.5px/1.3 'DM Sans', sans-serif; color: #0e7490; }
.acm-sum__toggle { flex: 0 0 24px; width: 24px; height: 24px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: #fff; border: 1px solid #bfe9f1; color: #0891b2; transform: rotate(-90deg); transition: transform .2s; }
.acm-sum.is-open .acm-sum__toggle { transform: rotate(0deg); }
.acm-sum__bd { padding: 8px; }
.acm-sum-stage { border: 1.5px solid #e1edf2; border-radius: 14px; overflow: hidden; background: #fff; box-shadow: 0 1px 3px rgba(8,40,60,.05); }
.acm-sum-stage__hd { display: flex; align-items: center; gap: 10px; padding: 8px 12px; background: linear-gradient(180deg, #f7fbfd, #edf5f9); border-bottom: 1.5px solid #e4eef2; }
.acm-sum-stage__num { width: 25px; height: 25px; border-radius: 7px; background: #0f2a38; color: #fff; font: 800 11px/1 'DM Sans', sans-serif; display: flex; align-items: center; justify-content: center; flex-shrink: 0; font-variant-numeric: tabular-nums; }
.acm-sum-stage__t { font: 800 13px/1.2 'DM Sans', sans-serif; color: #0c4a6e; }
.acm-sum-stage__done { margin-left: auto; display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; border-radius: 20px; background: #dcfce7; border: 1px solid #bbf7d0; color: #15803d; font: 800 8.5px/1 'DM Sans', sans-serif; letter-spacing: .05em; text-transform: uppercase; white-space: nowrap; }
.acm-sum-stage__bd { padding: 8px; display: flex; flex-direction: column; gap: 8px; }
.acm-sum-grp__t { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; font: 800 9.5px/1 'DM Sans', sans-serif; letter-spacing: .07em; text-transform: uppercase; color: #0891b2; }
.acm-sum-grp__t::before { content: ''; width: 14px; height: 2px; border-radius: 2px; background: #0891b2; flex-shrink: 0; }
.acm-sum-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 1px; border: 1px solid #e8eff3; border-radius: 10px; overflow: hidden; background: #e8eff3; }
.acm-sumf { padding: 9px 12px; background: #fcfdff; min-width: 0; }
.acm-sumf.is-full { grid-column: 1 / -1; }
.acm-sumf__l { margin-bottom: 3px; font: 800 8.5px/1.2 'DM Sans', sans-serif; letter-spacing: .05em; text-transform: uppercase; color: #7c97a8; }
.acm-sumf__v { font: 700 12px/1.35 'DM Sans', sans-serif; color: #0f2a38; word-break: break-word; }
.acm-sumf__v.is-empty { color: #b6c2cc; font-weight: 600; font-style: italic; }
[data-bs-theme="dark"] .acm-sum { background: #0e1b24; border-color: rgba(34,211,238,.2); }
[data-bs-theme="dark"] .acm-sum__hd { background: linear-gradient(110deg, #0c2630, #103642 60%, #0c2c38); }
[data-bs-theme="dark"] .acm-sum.is-open .acm-sum__hd { border-bottom-color: rgba(34,211,238,.2); }
[data-bs-theme="dark"] .acm-sum__title { color: #e2e8f0; }
[data-bs-theme="dark"] .acm-sum__label, [data-bs-theme="dark"] .acm-sum__sub { color: #7dd3fc; }
[data-bs-theme="dark"] .acm-sum__toggle { background: rgba(12,38,48,.7); border-color: rgba(34,211,238,.3); color: #7dd3fc; }
[data-bs-theme="dark"] .acm-sum-stage { background: #0f1d26; border-color: rgba(34,211,238,.16); }
[data-bs-theme="dark"] .acm-sum-stage__hd { background: rgba(34,211,238,.05); border-bottom-color: rgba(34,211,238,.16); }
[data-bs-theme="dark"] .acm-sum-stage__t { color: #e2e8f0; }
[data-bs-theme="dark"] .acm-sum-stage__done { background: rgba(16,185,129,.14); border-color: rgba(16,185,129,.35); color: #6ee7b7; }
[data-bs-theme="dark"] .acm-sum-grid { background: rgba(34,211,238,.12); border-color: rgba(34,211,238,.12); }
[data-bs-theme="dark"] .acm-sumf { background: #0f1d26; }
[data-bs-theme="dark"] .acm-sumf__v { color: #e2e8f0; }
[data-bs-theme="dark"] .acm-sumf__v.is-empty { color: #475569; }
@media (max-width: 900px) { .acm-sum-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
/* Summary box — exact prototype bref-box--teal (overrides the first pass above) */
.acm-root .acm-body > .acm-sum { position: relative; border-radius: 16px; border: 1px solid #9ce1ee; overflow: hidden; background: #fff;
  box-shadow: 0 2px 0 rgba(255,255,255,.9) inset, 0 8px 28px rgba(6,182,212,.2), 0 2px 8px rgba(0,0,0,.06); }
.acm-root .acm-body > .acm-sum::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 4px; z-index: 10; border-radius: 16px 0 0 16px; background: linear-gradient(180deg, #22d3ee, #0891b2, #0e7490); }
.acm-sum .acm-sum__hd { position: relative; overflow: hidden; display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 7px 12px 7px 14px;
  background: linear-gradient(110deg, #f0fdff 0%, #e8fbfd 25%, #cffafe 55%, #bff0f7 85%, #a5e9f3 100%); border-bottom: 1px solid transparent; }
.acm-sum.is-open .acm-sum__hd { border-bottom-color: #9ce1ee; }
.acm-sum .acm-sum__hd::before { content: ''; position: absolute; inset: 0; pointer-events: none; background-image: radial-gradient(ellipse at 10% 50%, rgba(103,232,249,.45) 0%, transparent 50%), radial-gradient(ellipse at 90% 50%, rgba(34,211,238,.28) 0%, transparent 55%); }
.acm-sum .acm-sum__hd::after { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 50%; pointer-events: none; background: linear-gradient(180deg, rgba(255,255,255,.5), transparent); }
.acm-sum .acm-sum__ico { position: relative; z-index: 1; flex: 0 0 36px; width: 36px; height: 36px; border-radius: 11px; background: linear-gradient(135deg, #06b6d4 0%, #0891b2 55%, #0e7490 100%); box-shadow: 0 0 0 3px rgba(6,182,212,.25), 0 4px 14px rgba(8,145,178,.45); }
.acm-sum .acm-sum__mid { position: relative; z-index: 1; display: flex; flex-direction: column; gap: 3px; }
.acm-sum .acm-sum__row { gap: 9px; }
.acm-sum .acm-sum__label { font: 800 9.5px/1 'DM Sans', sans-serif; letter-spacing: -.2px; color: #0891b2; white-space: nowrap; }
.acm-sum .acm-sum__sep { width: 1px; height: 13px; background: #9ce1ee; flex-shrink: 0; }
.acm-sum .acm-sum__title { font: 800 11px/1 'DM Sans', sans-serif; letter-spacing: -.2px; color: #0c4a6e; white-space: nowrap; }
.acm-sum .acm-sum__sub { margin: 0; font: 500 9.5px/1.2 'DM Sans', sans-serif; color: #0e7490; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.acm-sum .acm-sum__toggle { position: relative; z-index: 1; flex: 0 0 26px; width: 26px; height: 26px; border-radius: 8px; background: rgba(255,255,255,.8); border: 1.5px solid rgba(8,145,178,.22); color: #0891b2;
  box-shadow: 0 1px 4px rgba(8,145,178,.10), inset 0 1px 0 rgba(255,255,255,.9); transform: rotate(-90deg); transition: transform .24s cubic-bezier(.22,1,.36,1); }
.acm-sum.is-open .acm-sum__toggle { transform: rotate(0deg); }
.acm-sum .acm-sum__bd { padding: 14px; background: linear-gradient(180deg, #f0fdff 0%, #f8fafc 100%); }
.acm-sum .acm-sum-stage__hd { padding: 11px 14px; }
.acm-sum .acm-sum-stage__bd { padding: 14px; gap: 15px; }
.acm-sum .acm-sum-grp__t { margin-bottom: 9px; }
.acm-sum .acm-sumf { padding: 9px 12px; }
[data-bs-theme="dark"] .acm-root .acm-body > .acm-sum { background: #0e1b24; border-color: rgba(34,211,238,.2); box-shadow: 0 6px 22px rgba(0,0,0,.4); }
[data-bs-theme="dark"] .acm-sum .acm-sum__hd { background: linear-gradient(110deg, #0c2630, #103642 60%, #0c2c38); }
[data-bs-theme="dark"] .acm-sum .acm-sum__hd::after { background: none; }
[data-bs-theme="dark"] .acm-sum .acm-sum__title { color: #e2e8f0; }
[data-bs-theme="dark"] .acm-sum .acm-sum__label, [data-bs-theme="dark"] .acm-sum .acm-sum__sub { color: #7dd3fc; }
[data-bs-theme="dark"] .acm-sum .acm-sum__toggle { background: rgba(12,38,48,.7); border-color: rgba(34,211,238,.3); color: #7dd3fc; }
[data-bs-theme="dark"] .acm-sum .acm-sum__bd { background: linear-gradient(180deg, #0c1c24, #0a1720); }
/* Upload Document pop-up (S2UploadPopup) — prototype cpo modal: teal header band, section cards with the
   left strip and light icon tile, uppercase teal section titles, teal switch, 8px rhythm, footer divider. */
.acm-s2up-modal { width: 980px !important; border-radius: 18px !important; }
.acm-s2up-hd { align-items: center !important; gap: 12px !important; padding: 14px 16px !important; background: radial-gradient(circle at 88% 15%, rgba(255,255,255,.14) 0%, transparent 45%), radial-gradient(circle at 10% 95%, rgba(255,255,255,.08) 0%, transparent 40%), linear-gradient(120deg, #0b4f63 0%, #0e7490 38%, #0891b2 70%, #22d3ee 100%); color: #fff; }
.acm-s2up-hd-ico { width: 42px !important; height: 42px !important; border-radius: 12px !important; background: rgba(255,255,255,.16) !important; box-shadow: inset 0 0 0 1px rgba(255,255,255,.3) !important; }
.acm-s2up-hd-t { font-size: 16px !important; font-weight: 800 !important; letter-spacing: 0 !important; color: #fff !important; }
.acm-s2up-hd-s { color: rgba(255,255,255,.88) !important; }
.acm-s2up-x { background: rgba(255,255,255,.14) !important; color: #fff !important; border: 1px solid rgba(255,255,255,.3) !important; }
.acm-s2up-x:hover { background: rgba(255,255,255,.26) !important; color: #fff !important; }
.acm-s2up-bd { gap: 8px !important; padding: 8px !important; }
.acm-s2up-card { position: relative; overflow: hidden; padding: 0 8px 8px 12px !important; border-radius: 14px !important; border: 1px solid #e3f4f7 !important; box-shadow: none !important; }
.acm-s2up-card::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: linear-gradient(180deg, #22d3ee, #0891b2, #155e75); }
.acm-s2up-sec { gap: 8px !important; margin: 0 0 8px !important; padding: 8px 0 !important; border-bottom: 1px solid #ecf8fb !important; }
.acm-s2up-sec-ico { width: 30px !important; height: 30px !important; border-radius: 8px !important; background: #ecfeff !important; border: 1px solid #bfe9f1 !important; color: #0891b2 !important; box-shadow: none !important; }
.acm-s2up-sec b { font-size: 11px !important; font-weight: 800 !important; letter-spacing: .08em !important; text-transform: uppercase; color: #0e7490 !important; }
.acm-s2up-sec small { font-size: 10.5px !important; font-weight: 500; color: #5fb4c6 !important; }
.acm-s2up-g3 { gap: 8px !important; }
.acm-s2up-f { gap: 5px !important; }
.acm-s2up-tg.is-on .acm-s2up-sw { background: linear-gradient(135deg, #22d3ee, #0891b2 60%, #0e7490) !important; box-shadow: inset 0 1px 2px rgba(0,0,0,.15), 0 0 0 3px rgba(34,211,238,.15); }
.acm-s2up-ft { padding: 8px 16px !important; border-top: 1px solid #e3f4f7 !important; background: #fff !important; }
[data-bs-theme="dark"] .acm-s2up-card { border-color: rgba(34,211,238,.18) !important; }
[data-bs-theme="dark"] .acm-s2up-sec { border-bottom-color: rgba(34,211,238,.14) !important; }
[data-bs-theme="dark"] .acm-s2up-sec-ico { background: rgba(34,211,238,.12) !important; border-color: rgba(34,211,238,.3) !important; color: #67e8f9 !important; }
[data-bs-theme="dark"] .acm-s2up-sec b { color: #67e8f9 !important; }
[data-bs-theme="dark"] .acm-s2up-ft { border-top-color: rgba(34,211,238,.14) !important; background: transparent !important; }
/* Date fields — prototype: calendar icon on the left, dd/mm/yyyy, teal chevron on the right, light field. */
:is(.acm-root, .acm-sub-modal, .acm-s2up-ov) .master-datepicker-toggle { display: flex !important; align-items: center; gap: 8px; height: 42px !important; min-height: 42px; padding: 0 34px 0 10px !important; border-radius: 12px !important; border: 1px solid #dfeaf0 !important; background: #fbfdfe !important; box-shadow: inset 0 1px 2px rgba(15,23,42,.04) !important; position: relative; cursor: pointer; }
:is(.acm-root, .acm-sub-modal, .acm-s2up-ov) .master-datepicker-toggle.open { border-color: #22d3ee !important; background: #fff !important; box-shadow: 0 0 0 4px rgba(34,211,238,.14) !important; }
:is(.acm-root, .acm-sub-modal, .acm-s2up-ov) .master-datepicker-toggle .master-datepicker-icon { order: -1; flex: 0 0 24px; width: 24px; height: 24px; margin: 0 !important; border-radius: 7px; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; color: #0891b2 !important; background: #ecfeff; border: 1px solid #c4ecf4; position: static !important; transform: none !important; }
:is(.acm-root, .acm-sub-modal, .acm-s2up-ov) .master-datepicker-toggle::after { content: ''; position: absolute; right: 12px; top: 50%; width: 12px; height: 12px; transform: translateY(-50%); pointer-events: none;
  background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%230891b2' stroke-width='2.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E") center/12px 12px no-repeat; transition: transform .2s; }
:is(.acm-root, .acm-sub-modal, .acm-s2up-ov) .master-datepicker-toggle.open::after { transform: translateY(-50%) rotate(180deg); }
:is(.acm-root, .acm-sub-modal, .acm-s2up-ov) .master-datepicker-placeholder { flex: 1; font: 600 12.5px/1 'DM Sans', sans-serif; color: #9fb0bf; }
:is(.acm-root, .acm-sub-modal, .acm-s2up-ov) .master-datepicker-value { flex: 1; font: 600 12.5px/1 'DM Sans', sans-serif; color: #0f172a; }
:is(.acm-root, .acm-sub-modal, .acm-s2up-ov) .master-datepicker-clear { margin-left: auto; }
:is(.acm-root, .acm-sub-modal, .acm-s2up-ov) .master-datepicker-wrap.invalid .master-datepicker-toggle { border-color: #fda4af !important; box-shadow: 0 0 0 3px rgba(244,63,94,.08) !important; }
[data-bs-theme="dark"] :is(.acm-root, .acm-sub-modal, .acm-s2up-ov) .master-datepicker-toggle { background: rgba(34,211,238,.04) !important; border-color: rgba(34,211,238,.22) !important; }
[data-bs-theme="dark"] :is(.acm-root, .acm-sub-modal, .acm-s2up-ov) .master-datepicker-toggle .master-datepicker-icon { background: rgba(34,211,238,.12); border-color: rgba(34,211,238,.3); color: #67e8f9 !important; }
[data-bs-theme="dark"] :is(.acm-root, .acm-sub-modal, .acm-s2up-ov) .master-datepicker-value { color: #e2e8f0; }
/* Upload Document pop-up — prototype header ring + AUTO field colours */
.acm-s2up-hd { position: relative; overflow: hidden; }
.acm-s2up-hd::after { content: ''; position: absolute; top: -60px; right: -40px; width: 220px; height: 220px; border-radius: 50%; border: 26px solid rgba(255,255,255,.08); pointer-events: none; }
.acm-s2up-hd > * { position: relative; z-index: 1; }
.acm-s2up-hd-t { font-size: 15px !important; }
.acm-s2up-hd-s { font-size: 11.5px !important; font-weight: 600 !important; }
.acm-s2up-auto input { height: 40px !important; border: 1px solid #dceef3 !important; border-radius: 12px !important; background: #f3fbfd !important; color: #0c4a5e !important; font: 700 12.5px/1.2 'DM Sans', sans-serif !important; letter-spacing: normal !important; text-overflow: ellipsis; white-space: nowrap; overflow: hidden; padding-right: 64px !important; cursor: default; }
.acm-s2up-auto-tag { font: 800 8.5px/1 'DM Sans', sans-serif !important; letter-spacing: .1em !important; color: #fff !important; padding: 3px 7px !important; border-radius: 999px !important; background: linear-gradient(135deg, #22d3ee, #0891b2) !important; box-shadow: none !important; }
[data-bs-theme="dark"] .acm-s2up-auto input { background: rgba(34,211,238,.06) !important; border-color: rgba(34,211,238,.2) !important; color: #a5f3fc !important; }
/* Upload Document pop-up — taller attachment box (prototype sfdoc-drop: 56px, 36px icon) */
.acm-s2up-f .acm-drop { height: auto; min-height: 56px; padding: 8px 14px 8px 10px; gap: 12px; }
.acm-s2up-f .acm-drop__ico { flex: 0 0 36px; width: 36px; height: 36px; border-radius: 10px; }
.acm-s2up-f .acm-drop.has-file { padding-right: 10px; }

/* Header icon + close — prototype cpo-hd: white→teal tile with a teal icon, translucent close button */
.acm-root .acm-header-icon, .acm-pop-hd__ico, .acm-s2up-hd-ico { width: 50px !important; height: 50px !important; flex: 0 0 50px !important; border-radius: 16px !important; display: flex !important; align-items: center !important; justify-content: center !important; color: #0891b2 !important; background: linear-gradient(145deg, #fff, #e0f7fb) !important; border: 0 !important; box-shadow: 0 10px 24px -8px rgba(0,0,0,.35), inset 0 -2px 0 rgba(8,145,178,.15) !important; }
.acm-root .acm-header-icon svg, .acm-pop-hd__ico svg, .acm-s2up-hd-ico svg { stroke: #0891b2 !important; width: 22px; height: 22px; }
.acm-root .acm-header .acm-close, .acm-pop-hd .acm-sub-close, .acm-s2up-x { width: 40px !important; height: 40px !important; flex: 0 0 40px !important; border-radius: 10px !important; display: flex !important; align-items: center !important; justify-content: center !important; background: rgba(255,255,255,.16) !important; border: 1px solid rgba(255,255,255,.25) !important; color: #fff !important; box-shadow: none !important; }
.acm-root .acm-header .acm-close:hover, .acm-pop-hd .acm-sub-close:hover, .acm-s2up-x:hover { background: rgba(255,255,255,.28) !important; color: #fff !important; }
.acm-root .acm-header .acm-close svg, .acm-pop-hd .acm-sub-close svg, .acm-s2up-x svg { stroke: #fff !important; }
[data-bs-theme="dark"] .acm-root .acm-header-icon, [data-bs-theme="dark"] .acm-pop-hd__ico, [data-bs-theme="dark"] .acm-s2up-hd-ico { background: linear-gradient(145deg, #e0f7fb, #a5f3fc) !important; color: #0e7490 !important; }
/* Stage 2 vertical rhythm — exactly 8px: stepper → summary → tabs → document card. */
.acm-root .acm-card > .acm-stepper { padding-bottom: 0 !important; }
.acm-root .acm-body { padding-top: 8px !important; }
.acm-root .acm-body > .acm-sum { margin: 0 0 8px !important; }
.acm-root .acm-body > .acm-sum + .acm-kyc-stage, .acm-root .acm-body > .acm-kyc-stage { margin-top: 0 !important; padding-top: 0 !important; }
.acm-root .acm-kyc-stage { gap: 8px !important; }
.acm-root .acm-kyc-stage > .acm-subtabs-row, .acm-root .acm-kyc-stage > .acm-section { margin: 0 !important; }
.acm-root .acm-kyc-stage .dt-tab { height: 36px !important; min-height: 36px !important; }
/* Stage 2 card — search bar: exactly 8px above (from the card header line) and 8px below (to the table). */
.acm-root .acm-kyc-stage .acm-doc-toolbar { padding: 8px 8px 8px 12px !important; margin: 0 !important; }
.acm-root .acm-kyc-stage .acm-doc-toolbar .acm-doc-search { margin: 0 !important; }
.acm-root .acm-kyc-stage .acm-doc-toolbar + .acm-section-body,
.acm-root .acm-kyc-stage .acm-doc-toolbar + .acm-section-body-table { padding-top: 0 !important; margin-top: 0 !important; }
.acm-root .acm-kyc-stage .acm-doc-toolbar + .acm-section-body .acm-table-wrap { margin-top: 0 !important; }
/* Stage 2 document card — search bar sits exactly 8px under the header line and 8px above the table
   (its own 10px margins + the generic 8px body padding made it 10px / 18px). */
.acm-root .acm-s2card > .acm-s2search { margin: 8px 8px 8px 12px !important; }
.acm-root .acm-s2card > .acm-section-body.acm-section-body-table { padding: 0 !important; margin: 0 !important; }
/* Tab row hugs its content (22px icon tile + 3px underline) so the visible space to the summary box above
   and the document card below is the same 8px as everywhere else. */
.acm-root .acm-kyc-stage .dt-tab { height: 30px !important; min-height: 30px !important; padding: 0 2px 4px !important; align-items: center; }
.acm-root .acm-kyc-stage .dt-tabs { align-items: stretch !important; }
.acm-root .acm-kyc-stage { row-gap: 8px !important; gap: 8px !important; }
.acm-root .acm-body > .acm-sum { margin-bottom: 8px !important; }
/* Stepper — exactly 8px below the header and 8px above the next container (body has 8px top padding). */
.acm-root .acm-card > .acm-stepper { padding: 8px 12px 0 !important; margin: 0 !important; }
/* Equal 8px side gaps: stepper 8 / 8; body 8 on the left and 2 + the 6px reserved scrollbar lane = 8 on the right. */
.acm-root .acm-card > .acm-stepper { padding-left: 8px !important; padding-right: 8px !important; }
.acm-root .acm-body { padding-left: 8px !important; padding-right: 2px !important; scrollbar-gutter: stable; }
/* The shared rail is min-height 48px (.dt-tabrail.hr-dt) — with 30px tabs that left 18px of empty rail under the
   tabs, so the card sat far below and the active underline floated above the rail's bottom line. Hug the tabs. */
.acm-root .acm-kyc-stage .dt-tabrail, .acm-root .acm-kyc-stage .dt-tabrail.hr-dt { min-height: 0 !important; height: auto !important; }
.acm-root .acm-kyc-stage .dt-tabs { min-height: 0 !important; margin: 0 !important; }
/* Table horizontal scrollbar — same as the Service Management list view (thin grey bar, small grey arrow
   at each end, no hover effect). The standard scrollbar-* props are reset so Chromium uses these rules. */
html :is(.acm-root, .acm-sub-modal) .acm-table-wrap { scrollbar-width: auto !important; scrollbar-color: auto !important; }
:is(.acm-root, .acm-sub-modal) .acm-table-wrap::-webkit-scrollbar { height: 8px; }
:is(.acm-root, .acm-sub-modal) .acm-table-wrap::-webkit-scrollbar-track { background: transparent !important; }
:is(.acm-root, .acm-sub-modal) .acm-table-wrap::-webkit-scrollbar-thumb,
:is(.acm-root, .acm-sub-modal) .acm-table-wrap::-webkit-scrollbar-thumb:hover,
:is(.acm-root, .acm-sub-modal) .acm-table-wrap::-webkit-scrollbar-thumb:active {
  background: #cbd5e1 !important; background-clip: padding-box !important; border: 2px solid transparent !important; border-radius: 10px !important;
}
:is(.acm-root, .acm-sub-modal) .acm-table-wrap::-webkit-scrollbar-corner { background: transparent !important; }
:is(.acm-root, .acm-sub-modal) .acm-table-wrap::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
:is(.acm-root, .acm-sub-modal) .acm-table-wrap::-webkit-scrollbar-button:single-button:horizontal:decrement,
:is(.acm-root, .acm-sub-modal) .acm-table-wrap::-webkit-scrollbar-button:single-button:horizontal:increment {
  display: block; width: 8px; height: 8px; background-color: transparent; background-repeat: no-repeat; background-position: center; background-size: 5px 5px;
}
:is(.acm-root, .acm-sub-modal) .acm-table-wrap::-webkit-scrollbar-button:single-button:horizontal:decrement {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 6 6'%3E%3Cpolygon points='5,0 5,6 1,3' fill='%23b6c2cf'/%3E%3C/svg%3E");
}
:is(.acm-root, .acm-sub-modal) .acm-table-wrap::-webkit-scrollbar-button:single-button:horizontal:increment {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 6 6'%3E%3Cpolygon points='1,0 1,6 5,3' fill='%23b6c2cf'/%3E%3C/svg%3E");
}
[data-bs-theme="dark"] :is(.acm-root, .acm-sub-modal) .acm-table-wrap::-webkit-scrollbar-thumb,
[data-bs-theme="dark"] :is(.acm-root, .acm-sub-modal) .acm-table-wrap::-webkit-scrollbar-thumb:hover,
[data-bs-theme="dark"] :is(.acm-root, .acm-sub-modal) .acm-table-wrap::-webkit-scrollbar-thumb:active { background-color: rgba(255,255,255,.18) !important; }
/* Row actions in every table of the form (bank, GST, linked customers, address list) — the list-page look:
   Edit = filled teal (its hover colour), Delete / Unlink = the light teal tile, filled on hover. */
:is(.acm-root, .acm-sub-modal) .acm-table .acm-row-actions { display: inline-flex; align-items: center; justify-content: center; gap: 8px; }
:is(.acm-root, .acm-sub-modal) .acm-table .acm-row-btn.acm-row-btn { width: 40px; height: 40px; min-width: 40px; padding: 0; border: 0 !important; border-radius: 10px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
  color: #0e7490; background: linear-gradient(150deg, #ffffff 0%, #e6fafd 100%); box-shadow: 0 2px 6px -2px rgba(8,145,178,.35), inset 0 1px 0 #fff;
  transition: background .18s, color .18s, transform .18s, box-shadow .18s; }
:is(.acm-root, .acm-sub-modal) .acm-table .acm-row-btn.acm-row-btn svg { width: 16px; height: 16px; stroke-width: 2.3; }
:is(.acm-root, .acm-sub-modal) .acm-table .acm-row-btn.acm-row-btn:hover:not(:disabled) { color: #fff; transform: translateY(-1px); background: linear-gradient(140deg, #22d3ee 0%, #0891b2 55%, #0e7490 100%); box-shadow: 0 8px 16px -6px rgba(8,145,178,.7), inset 0 1px 0 rgba(255,255,255,.3); }
:is(.acm-root, .acm-sub-modal) .acm-table .acm-row-btn.acm-row-btn:not(.acm-row-btn-del) { color: #fff; background: linear-gradient(140deg, #22d3ee 0%, #0891b2 55%, #0e7490 100%); box-shadow: 0 6px 12px -6px rgba(8,145,178,.75), inset 0 1px 0 rgba(255,255,255,.3); }
:is(.acm-root, .acm-sub-modal) .acm-table .acm-row-btn.acm-row-btn:not(.acm-row-btn-del):hover:not(:disabled) { background: linear-gradient(140deg, #0891b2, #0e7490 60%, #0b4f63); }
:is(.acm-root, .acm-sub-modal) .acm-table .acm-row-btn.acm-row-btn.acm-row-btn-del { color: #0e7490; }
:is(.acm-root, .acm-sub-modal) .acm-table .acm-row-btn.acm-row-btn:disabled { opacity: .45; cursor: not-allowed; transform: none; }
[data-bs-theme="dark"] :is(.acm-root, .acm-sub-modal) .acm-table .acm-row-btn.acm-row-btn.acm-row-btn-del { background: #0c1a22; box-shadow: inset 0 0 0 1px rgba(34,211,238,.3); color: #67e8f9; }
[data-bs-theme="dark"] :is(.acm-root, .acm-sub-modal) .acm-table .acm-row-btn.acm-row-btn.acm-row-btn-del:hover:not(:disabled) { color: #fff; background: linear-gradient(140deg, #22d3ee 0%, #0891b2 55%, #0e7490 100%); }
/* Delete / Remove row actions — no red: the light teal tile, filled teal on hover (requested). */
.acm-s2act.acm-s2act--del { color: #0e7490 !important; background: linear-gradient(150deg, #ffffff 0%, #e6fafd 100%) !important; box-shadow: 0 2px 6px -2px rgba(8,145,178,.35), inset 0 1px 0 #fff !important; }
.acm-s2act.acm-s2act--del:hover { color: #fff !important; background: linear-gradient(140deg, #22d3ee 0%, #0891b2 55%, #0e7490 100%) !important; box-shadow: 0 8px 16px -6px rgba(8,145,178,.7) !important; }
[data-bs-theme="dark"] .acm-s2act.acm-s2act--del { color: #67e8f9 !important; background: rgba(34,211,238,.08) !important; box-shadow: inset 0 0 0 1px rgba(34,211,238,.25) !important; }
/* Pop-up footer buttons: icon + text gap, and a real disabled state (prototype greys Continue until a pick). */
.acm-pop-ft .acm-btn-mini-cancel, .acm-pop-ft .acm-btn-save { display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
.acm-pop-ft .acm-btn-save:disabled { opacity: .45; color: #fff !important; box-shadow: none !important; cursor: not-allowed; transform: none !important; }
.acm-pop-hd { position: relative; overflow: hidden; }
.acm-pop-hd::after { content: ''; position: absolute; top: -60px; right: -40px; width: 220px; height: 220px; border-radius: 50%; border: 26px solid rgba(255,255,255,.08); pointer-events: none; }
.acm-pop-hd > * { position: relative; z-index: 1; }
/* Linked Customers › Link Customer — "How do you want to link?" cards (prototype cmcc). */
.acm-mapc-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
@media (max-width: 760px) { .acm-mapc-grid { grid-template-columns: 1fr; } }
.acm-mapc { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; padding: 16px; border: 1.5px solid #e2eef2; border-radius: 16px; background: #fff; text-align: left; cursor: pointer; transition: all .18s ease; font-family: 'DM Sans', sans-serif; }
.acm-mapc:hover:not(:disabled) { border-color: #a5e6f1; background: #fbfeff; }
.acm-mapc.is-on { border-color: #22d3ee; background: linear-gradient(130deg, #ecfeff, #fff 70%); box-shadow: 0 0 0 3px rgba(34,211,238,.15), 0 12px 24px -18px rgba(8,145,178,.9); }
.acm-mapc.is-dis { opacity: .5; cursor: not-allowed; }
.acm-mapc__top { display: flex; align-items: center; gap: 10px; width: 100%; margin-bottom: 4px; }
.acm-mapc__ico { width: 42px; height: 42px; flex: 0 0 42px; border-radius: 12px; display: inline-flex; align-items: center; justify-content: center; background: #ecfeff; border: 1px solid #bfeaf2; color: #0891b2; }
.acm-mapc.is-on .acm-mapc__ico { background: linear-gradient(140deg, #22d3ee, #0891b2 55%, #0e7490); border-color: transparent; color: #fff; box-shadow: 0 6px 12px -6px rgba(8,145,178,.8); }
.acm-mapc__tag { margin-left: auto; display: inline-flex; align-items: center; height: 22px; padding: 0 10px; border-radius: 999px; background: #ecfeff; border: 1px solid #bfeaf2; color: #0e7490; font: 800 10px/1 'DM Sans', sans-serif; letter-spacing: .4px; text-transform: uppercase; }
.acm-mapc__radio { width: 20px; height: 20px; flex: 0 0 20px; border-radius: 50%; border: 1.5px solid #a7c4cf; display: inline-flex; align-items: center; justify-content: center; background: #fff; }
.acm-mapc.is-on .acm-mapc__radio { border-color: #0891b2; }
.acm-mapc.is-on .acm-mapc__radio i { width: 10px; height: 10px; border-radius: 50%; background: linear-gradient(135deg, #22d3ee, #0891b2); }
.acm-mapc > b { font: 800 14.5px/1.25 'DM Sans', sans-serif; color: #0f2b3d; }
.acm-mapc > small { font: 500 12px/1.45 'DM Sans', sans-serif; color: #5b7688; }
.acm-mapc__pts { display: flex; flex-direction: column; gap: 5px; width: 100%; margin-top: 6px; padding-top: 10px; border-top: 1px dashed #d7eef4; }
.acm-mapc__pts span { display: flex; align-items: center; gap: 7px; font: 600 11.5px/1.3 'DM Sans', sans-serif; color: #33505f; }
.acm-mapc__pts svg { flex: 0 0 16px; width: 16px; height: 16px; padding: 3px; border-radius: 50%; background: #ecfdf5; color: #059669; }
[data-bs-theme="dark"] .acm-mapc { background: #10202a; border-color: rgba(34,211,238,.18); }
[data-bs-theme="dark"] .acm-mapc.is-on { background: rgba(34,211,238,.1); border-color: rgba(34,211,238,.45); }
[data-bs-theme="dark"] .acm-mapc > b { color: #e5fbff; }
[data-bs-theme="dark"] :is(.acm-mapc > small, .acm-mapc__pts span) { color: #94a3b8; }
[data-bs-theme="dark"] :is(.acm-mapc__ico, .acm-mapc__tag) { background: rgba(34,211,238,.1); border-color: rgba(34,211,238,.25); color: #67e8f9; }
/* Buttons — one height (40px) for every action button in the form and its pop-ups. */
:is(.acm-root, .acm-sub-modal, .acm-s2up-ov, .acm-och-ov, .acm-cua-ov) :is(.acm-btn-mini-cancel, .acm-btn-save, .acm-btn-next, .acm-btn-prev, .acm-btn-primary, .acm-btn-ghost, .acm-add-pill, .acm-s2up-btn) { height: 40px !important; min-height: 40px !important; max-height: 40px !important; padding-top: 0 !important; padding-bottom: 0 !important; box-sizing: border-box !important; display: inline-flex !important; align-items: center !important; justify-content: center !important; }
/* ═════ end 8px rhythm ═════ */

/* ═════ Consignee mode — header buttons, linked customers, Same as Customer ═════ */
.acm-hd-btn { display: inline-flex; align-items: center; gap: 7px; height: 36px; padding: 0 14px; border-radius: 10px; border: 1px solid rgba(255,255,255,.4); background: rgba(255,255,255,.14); color: #fff; font: 700 12px/1 'DM Sans', sans-serif; cursor: pointer; white-space: nowrap; transition: background .15s; }
.acm-hd-btn:hover { background: rgba(255,255,255,.24); }
.acm-hd-btn.is-on { background: #fff; color: #0e7490; border-color: #fff; }
.acm-hd-cnt { display: inline-flex; align-items: center; justify-content: center; min-width: 20px; height: 18px; padding: 0 6px; border-radius: 999px; background: #fff; color: #0e7490; font: 800 10.5px/1 'DM Sans', sans-serif; }
.acm-wait { display: flex; align-items: center; justify-content: center; }
.acm-wait__spin { width: 34px; height: 34px; border-radius: 50%; border: 3px solid rgba(255,255,255,.35); border-top-color: #fff; animation: acmSpin .8s linear infinite; }
@keyframes acmSpin { to { transform: rotate(360deg); } }
.acm-cua-card.is-xwide { width: calc(100vw - 24px) !important; max-width: 1400px; }
.acm-sfseg__trig:disabled { cursor: default; background-color: #f6fafb; }

.acm-lc-trig { width: 100%; display: flex; align-items: center; gap: 8px; min-height: 42px; padding: 0 12px 0 6px; border-radius: 10px; border: 1px solid #dfeaf0; background: #fbfdfe; cursor: pointer; text-align: left; font: inherit; }
.acm-lc-trig.is-open { border-color: #22d3ee; box-shadow: 0 0 0 4px rgba(34,211,238,.14); background: #fff; }
.acm-lc-trig__v { flex: 1; display: flex; align-items: center; gap: 6px; overflow: hidden; min-width: 0; }
.acm-lc-ph { padding-left: 6px; font: 600 12.5px/1 'DM Sans', sans-serif; color: #9fb0bf; }
.acm-lc-chev { color: #0891b2; display: inline-flex; }
.acm-lc-chip { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px 0 3px; border-radius: 999px; background: #ecfeff; border: 1px solid #bfeaf2; color: #0f2b3d; font: 700 11.5px/1 'DM Sans', sans-serif; white-space: nowrap; }
.acm-lc-chip.is-more { padding: 0 10px; background: linear-gradient(135deg, #22d3ee, #0891b2); border-color: transparent; color: #fff; }
.acm-lc-av { flex: 0 0 32px; width: 32px; height: 32px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: linear-gradient(140deg, #22d3ee, #0891b2); color: #fff; font: 800 11px/1 'DM Sans', sans-serif; }
.acm-lc-av.is-sm { flex-basis: 30px; width: 30px; height: 30px; font-size: 10.5px; }
.acm-lc-av.is-xs { flex-basis: 22px; width: 22px; height: 22px; font-size: 9px; }
.acm-lc-code { display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: 5px; background: #ecfeff; border: 1px solid #bfe9f1; color: #0e7490; font: 800 9.5px/1 'DM Sans', sans-serif; white-space: nowrap; }
.acm-lc-code.is-lg { height: 24px; padding: 0 9px; border-radius: 7px; font-size: 10.5px; }
.acm-lc-chipcode { display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 6px; background: #ecfeff; border: 1px solid #bfe9f1; color: #0e7490; font-size: 10.5px; font-weight: 800; }
.acm-lc-pri { display: inline-flex; align-items: center; height: 18px; padding: 0 7px; border-radius: 999px; background: linear-gradient(135deg, #22d3ee, #0891b2); color: #fff; font: 800 9px/1 'DM Sans', sans-serif; letter-spacing: .4px; text-transform: uppercase; }
.acm-lc-used, .acm-lc-same, .acm-lc-linkonly { display: inline-flex; align-items: center; gap: 4px; height: 18px; padding: 0 7px; border-radius: 999px; font: 800 9.5px/1 'DM Sans', sans-serif; white-space: nowrap; }
.acm-lc-used, .acm-lc-linkonly { background: #fffbeb; border: 1px solid #fde68a; color: #b45309; }
.acm-lc-same { background: #ecfeff; border: 1px solid #a5e6f1; color: #0e7490; }
.acm-lc-meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font: 600 10.5px/1.3 'DM Sans', sans-serif; color: #64748b; }
.acm-lc-meta span { display: inline-flex; align-items: center; gap: 4px; }
.acm-lc-meta svg { color: #0891b2; }
.acm-lc-meta i { width: 3px; height: 3px; border-radius: 50%; background: #a7c4cf; }
.acm-lc-st { display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 10px; border-radius: 999px; font: 700 10.5px/1 'DM Sans', sans-serif; white-space: nowrap; background: #ecfdf5; border: 1px solid #a7f3d0; color: #047857; flex-shrink: 0; }
.acm-lc-st i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.acm-lc-st.is-no { background: #fef2f2; border-color: #fecaca; color: #b91c1c; }
.acm-lc-prev { margin-top: 8px; border: 1px dashed #c4ecf4; border-radius: 12px; padding: 8px; background: #fbfeff; }
.acm-lc-empty { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 18px 8px; font: 600 12px 'DM Sans', sans-serif; color: #64748b; }
.acm-lc-empty svg { color: #0891b2; flex: 0 0 auto; }
.acm-lc-prev.is-empty { border: 0; padding: 0; background: none; }
.acm-lc-prev.is-empty .acm-lc-empty { justify-content: flex-start; gap: 10px; padding: 14px 16px; border: 1px dashed #bfeaf2; border-radius: 12px; background: #f5fdfe; color: #6a869c; font: 500 12px/1.4 'DM Sans', sans-serif; }
[data-bs-theme="dark"] .acm-lc-prev.is-empty .acm-lc-empty { background: rgba(34,211,238,.05); border-color: rgba(34,211,238,.2); color: #94a3b8; }
.acm-pop-ft__note { background: #fff; border: 1px solid #dcebf0; border-radius: 999px; padding: 6px 12px; font-size: 10.5px; font-weight: 600; color: #5f7d8b; }
[data-bs-theme="dark"] .acm-pop-ft__note { background: transparent; border-color: rgba(34,211,238,.2); color: #94a3b8; }
.acm-lc-sel__hd { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.acm-lc-sel__hd b { font: 800 11.5px 'DM Sans', sans-serif; color: #0e7490; }
.acm-lc-clr { border: 0; background: transparent; color: #e11d48; font: 700 11.5px 'DM Sans', sans-serif; cursor: pointer; }
.acm-lc-sel { display: flex; flex-direction: column; gap: 8px; max-height: 260px; overflow: auto; }
.acm-lc-row { display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 10px; background: #fff; border: 1px solid #e3f4f7; }
.acm-lc-row__b, .acm-lc-opt__b { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.acm-lc-row__t, .acm-lc-opt__t { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.acm-lc-row__t b, .acm-lc-opt__t b { font: 800 12.5px/1.2 'DM Sans', sans-serif; color: #0c2c3a; }
.acm-lc-rm { width: 24px; height: 24px; border-radius: 7px; border: 0; background: #fff1f2; color: #e11d48; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; flex-shrink: 0; }
.acm-lc-menu { position: fixed; z-index: 10070; display: flex; flex-direction: column; border-radius: 14px; background: #fff; border: 1px solid #c4ecf4; box-shadow: 0 24px 48px -16px rgba(8,80,110,.35); overflow: hidden; font-family: 'DM Sans', sans-serif; }
.acm-lc-msearch { display: flex; align-items: center; gap: 8px; margin: 8px; padding: 0 12px; height: 38px; border-radius: 10px; background: #f4fbfd; border: 1px solid #d4eef4; color: #0891b2; }
.acm-lc-msearch input { flex: 1; min-width: 0; height: 100%; border: 0; outline: 0; background: transparent; font: 500 12.5px 'DM Sans', sans-serif; color: #0f172a; }
.acm-lc-mlist { max-height: var(--lc-lh, 300px); overflow: auto; padding: 0 6px 6px; }
.acm-lc-mlist::-webkit-scrollbar { width: 6px; } .acm-lc-mlist::-webkit-scrollbar-thumb { background: #a5e6f1; border-radius: 99px; } .acm-lc-mlist::-webkit-scrollbar-track { background: #f0fbfd; }
.acm-lc-gh { display: flex; align-items: center; gap: 6px; padding: 6px 8px; font: 800 9.5px/1 'DM Sans', sans-serif; letter-spacing: .7px; text-transform: uppercase; color: #0e7490; }
.acm-lc-gh > span { display: inline-flex; align-items: center; height: 16px; padding: 0 6px; border-radius: 999px; background: #ecfeff; border: 1px solid #bfe9f1; }
.acm-lc-all { margin-left: auto; border: 0; background: transparent; color: #0891b2; font: 800 10.5px 'DM Sans', sans-serif; text-transform: none; letter-spacing: 0; cursor: pointer; }
.acm-lc-opt { width: 100%; display: flex; align-items: center; gap: 10px; padding: 8px; border: 0; border-radius: 10px; background: transparent; cursor: pointer; text-align: left; font: inherit; }
.acm-lc-opt:hover { background: #f3fbfd; }
.acm-lc-opt.is-on { background: #ecfeff; }
.acm-lc-box { width: 18px; height: 18px; flex: 0 0 18px; border-radius: 6px; border: 1.5px solid #a5dfeb; background: #fff; display: inline-flex; align-items: center; justify-content: center; color: transparent; }
.acm-lc-opt.is-on .acm-lc-box { background: linear-gradient(135deg, #22d3ee, #0891b2); border-color: transparent; color: #fff; }
/* customer pick dropdown — prototype cnx menu */
.acm-lc-chev { flex: 0 0 26px; width: 26px; height: 26px; border-radius: 8px; align-items: center; justify-content: center; background: #ecfeff; transition: transform .2s; }
.acm-lc-trig.is-open .acm-lc-chev { transform: rotate(180deg); }
.acm-lc-trig { min-height: 46px; border-radius: 12px; border-color: #d7e7ee; }
.acm-lc-menu .acm-lc-msearch { margin: 10px; height: 40px; border-radius: 10px; border: 1px solid #d7eef4; background: #f5fdfe; }
.acm-lc-menu .acm-lc-mlist { padding: 0 8px 8px; }
.acm-lc-menu .acm-lc-gh { position: sticky; top: 0; z-index: 1; background: #fff; padding: 6px 6px 8px; }
.acm-lc-menu .acm-lc-all { height: 24px; padding: 0 10px; border-radius: 999px; border: 1px solid #bfeaf2; background: #ecfeff; color: #0e7490; font: 700 10.5px/1 'DM Sans', sans-serif; }
.acm-lc-menu .acm-lc-opt { gap: 12px; padding: 11px 14px 11px 12px; margin: 0 0 6px; border: 1px solid #e3f1f5; border-radius: 14px; background: #fff; box-shadow: 0 1px 0 rgba(8,79,99,.04); transition: border-color .15s, box-shadow .15s, background .15s; }
.acm-lc-menu .acm-lc-opt:not(.is-on):hover { background: #f5fdfe; border-color: #cdeef4; }
.acm-lc-menu .acm-lc-opt.is-on { border-color: #67e8f9; background: linear-gradient(100deg, #ecfeff 0%, #f7fdfe 55%, #fff 100%); box-shadow: 0 0 0 3px rgba(34,211,238,.14), 0 12px 24px -18px rgba(8,145,178,.8); }
.acm-lc-menu .acm-lc-box { flex: 0 0 20px; width: 20px; height: 20px; border-radius: 6px; border-color: #a7c4cf; }
.acm-lc-menu .acm-lc-av { flex: 0 0 40px; width: 40px; height: 40px; border-radius: 12px; font: 800 12.5px/1 'DM Sans', sans-serif; background: linear-gradient(145deg, #67e8f9 0%, #22d3ee 35%, #0891b2 75%, #0e7490 100%); box-shadow: 0 8px 16px -8px rgba(8,145,178,.85), inset 0 1px 0 rgba(255,255,255,.35); }
.acm-lc-menu .acm-lc-opt__t { gap: 8px; row-gap: 5px; }
.acm-lc-menu .acm-lc-opt__t b { font: 800 12px/1.3 'DM Sans', sans-serif; color: #0c2c3a; }
.acm-lc-code.is-solid { height: 21px; padding: 0 8px; border-radius: 7px; border: 0; background: linear-gradient(135deg, #0e7490, #0891b2 55%, #22d3ee); color: #fff; font: 800 10px/1 'DM Sans', sans-serif; letter-spacing: .3px; box-shadow: 0 4px 10px -6px rgba(8,145,178,.9), inset 0 1px 0 rgba(255,255,255,.25); }
.acm-lc-otag { display: inline-flex; align-items: center; height: 19px; padding: 0 8px; border-radius: 999px; background: #ecfeff; border: 1px solid #bfeaf2; color: #0e7490; font: 700 9.5px/1 'DM Sans', sans-serif; white-space: nowrap; }
.acm-lc-otag.is-intl { background: #e0f2fe; border-color: #bae6fd; color: #0369a1; }
[data-bs-theme="dark"] .acm-lc-menu .acm-lc-gh { background: #10202a; }
[data-bs-theme="dark"] .acm-lc-menu .acm-lc-opt { background: rgba(34,211,238,.03); border-color: rgba(34,211,238,.16); }
[data-bs-theme="dark"] .acm-lc-menu .acm-lc-opt.is-on { background: rgba(34,211,238,.1); border-color: rgba(34,211,238,.45); }
[data-bs-theme="dark"] :is(.acm-lc-menu .acm-lc-all, .acm-lc-otag, .acm-lc-chev) { background: rgba(34,211,238,.1); border-color: rgba(34,211,238,.25); color: #67e8f9; }
.acm-lc-mempty, .acm-lc-none { padding: 16px; text-align: center; font: 600 12px 'DM Sans', sans-serif; color: #94a3b8; }
.acm-lc-q { display: flex; align-items: center; gap: 8px; width: 320px; max-width: 100%; height: 38px; padding: 0 12px; border-radius: 10px; border: 1px solid #d4eef4; background: #f8fdfe; color: #94a3b8; }
.acm-lc-q input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; font: 500 12.5px 'DM Sans', sans-serif; color: #0f172a; }
.acm-lc-addbox { margin: 8px 8px 0 12px; padding: 8px; border: 1px solid #c4ecf4; border-radius: 12px; background: #f7fdfe; }
.acm-lc-addbox__ft { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
.acm-lc-tbl { min-width: 1180px; }
.acm-lc-tbl th, .acm-lc-tbl td { text-align: center; }
.acm-lc-tbl .is-l { text-align: left; }
.acm-lc-name { display: flex; flex-direction: column; gap: 4px; }
.acm-lc-name b { font: 800 12px/1.3 'DM Sans', sans-serif; color: #0c2c3a; }
.acm-lc-tags { display: flex; gap: 4px; flex-wrap: wrap; }
.acm-lc-seg { display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 8px; border-radius: 7px; background: #ecfeff; border: 1px solid #bfe9f1; color: #0e7490; font: 700 10.5px/1 'DM Sans', sans-serif; max-width: 180px; overflow: hidden; white-space: nowrap; }
.acm-lc-seg b { font-weight: 800; color: #0c2c3a; }
.acm-lc-seg em { font-style: normal; margin-left: 2px; padding: 0 5px; border-radius: 999px; background: #0891b2; color: #fff; }
.acm-lc-flag { display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 10px; border-radius: 999px; font: 700 10.5px/1 'DM Sans', sans-serif; white-space: nowrap; }
.acm-lc-flag.is-gold { background: #fffbeb; border: 1px solid #fde68a; color: #b45309; }
.acm-lc-flag.is-star { background: #ecfeff; border: 1px solid #bfe9f1; color: #0e7490; }
.acm-lc-flag.is-highrisk { background: #fff7ed; border: 1px solid #fed7aa; color: #c2410c; }
.acm-lc-flag.is-blacklisted { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; }
.acm-lc-loc { display: flex; flex-direction: column; gap: 2px; }
.acm-lc-loc b { font: 800 12px/1.3 'DM Sans', sans-serif; color: #0c2c3a; }
.acm-lc-loc small { font: 600 10.5px/1.3 'DM Sans', sans-serif; color: #64748b; }
.acm-lc-same-list { display: flex; flex-direction: column; gap: 8px; }
.acm-lc-same-list > :not(button) { display: flex !important; width: 100%; }
.acm-lc-same-list > :not(button) > .acm-lc-sc { flex: 1; }
.acm-lc-sc { width: 100%; display: flex; align-items: center; gap: 10px; padding: 10px; border-radius: 12px; border: 1.5px solid #e2eef2; background: #fff; cursor: pointer; text-align: left; font: inherit; }
.acm-lc-sc:hover:not(:disabled) { border-color: #a5e6f1; }
.acm-lc-sc.is-on { border-color: #22d3ee; background: linear-gradient(135deg, #ecfeff, #fff); box-shadow: 0 0 0 3px rgba(34,211,238,.15); }
.acm-lc-sc.is-used { opacity: .6; cursor: not-allowed; }
.acm-lc-radio { width: 20px; height: 20px; flex: 0 0 20px; border-radius: 50%; border: 1.5px solid #a7c4cf; display: inline-flex; align-items: center; justify-content: center; background: #fff; color: #94a3b8; }
.acm-lc-sc.is-on .acm-lc-radio { border-color: #0891b2; }
.acm-lc-sc.is-on .acm-lc-radio i { width: 10px; height: 10px; border-radius: 50%; background: linear-gradient(135deg, #22d3ee, #0891b2); }
.acm-lc-usedall { display: flex; gap: 8px; align-items: flex-start; padding: 10px; margin-bottom: 8px; border-radius: 10px; background: #fffbeb; border: 1px solid #fde68a; color: #92400e; font: 600 11.5px/1.45 'DM Sans', sans-serif; }
.acm-lc-will { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; padding: 10px 12px; border-radius: 12px; background: #f7fdfe; border: 1px dashed #c4ecf4; font: 600 11.5px/1.4 'DM Sans', sans-serif; color: #33505f; }
.acm-lc-will b { display: inline-flex; align-items: center; gap: 6px; color: #0e7490; font-weight: 800; }
.acm-lc-will span { display: flex; align-items: center; gap: 8px; }
.acm-lc-will em { font-style: normal; display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 8px; border-radius: 999px; font-weight: 800; font-size: 10px; }
.acm-lc-will em.is-ok { background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }
.acm-lc-will em.is-no { background: #fef2f2; color: #b91c1c; border: 1px solid #fecaca; }
.acm-lc-will__n { color: #64748b; font-weight: 500; }
[data-bs-theme="dark"] :is(.acm-lc-menu, .acm-lc-row, .acm-lc-sc) { background: #10202a; border-color: rgba(34,211,238,.18); }
[data-bs-theme="dark"] :is(.acm-lc-trig, .acm-lc-prev, .acm-lc-q, .acm-lc-msearch, .acm-lc-addbox, .acm-lc-will) { background: rgba(34,211,238,.05); border-color: rgba(34,211,238,.2); }
[data-bs-theme="dark"] :is(.acm-lc-row__t b, .acm-lc-opt__t b, .acm-lc-name b, .acm-lc-loc b) { color: #e5fbff; }
/* ═════ Stage 2 — Standard Documentation (Kryptone_V2 prototype sf-* stage 2) ═════ */
/* Tabs — prototype slm-stab: icon tile + label, 3px teal underline on the active one */
.acm-root .acm-s2tabs { display: flex; flex-wrap: wrap; gap: 22px; margin: 0 0 8px; padding: 0; border-bottom: 1px solid #e2eef3; flex-shrink: 0; }
.acm-root .acm-s2tab { position: relative; display: inline-flex; align-items: center; gap: 8px; height: 42px; padding: 0 2px; background: transparent; border: 0; border-radius: 0; box-shadow: none; font-family: inherit; font-size: 12.5px; font-weight: 700; color: #64748b; cursor: pointer; white-space: nowrap; transition: color .15s; }
.acm-root .acm-s2tab::after { content: ''; position: absolute; left: 0; right: 0; bottom: -1px; height: 3px; border-radius: 3px 3px 0 0; background: transparent; }
.acm-root .acm-s2tab:hover { color: #0e7490; }
.acm-root .acm-s2tab.is-active { color: #0c4a6e; }
.acm-root .acm-s2tab.is-active::after { background: linear-gradient(90deg, #0e7490, #0891b2 50%, #22d3ee); }
.acm-s2tab-ico { width: 22px; height: 22px; border-radius: 7px; display: flex; align-items: center; justify-content: center; background: #f1f5f9; color: #94a3b8; transition: all .15s; }
.acm-s2tab:hover .acm-s2tab-ico { background: #e0f7fb; color: #0891b2; }
.acm-s2tab.is-active .acm-s2tab-ico { background: linear-gradient(135deg, #22d3ee, #0891b2 60%, #0e7490); color: #fff; box-shadow: 0 3px 8px -3px rgba(8,145,178,.6); }
[data-bs-theme="dark"] .acm-root .acm-s2tabs { border-bottom-color: rgba(34,211,238,.18); }
[data-bs-theme="dark"] .acm-root .acm-s2tab { color: #94a3b8; }
[data-bs-theme="dark"] .acm-root .acm-s2tab:hover { color: #67e8f9; }
[data-bs-theme="dark"] .acm-root .acm-s2tab.is-active { color: #e0f7fb; }
[data-bs-theme="dark"] .acm-s2tab-ico { background: rgba(255,255,255,.06); color: #94a3b8; }
[data-bs-theme="dark"] .acm-s2tab:hover .acm-s2tab-ico { background: rgba(34,211,238,.14); color: #67e8f9; }

/* Card — prototype sf-doc-card */
.acm-root .acm-section.acm-s2card { position: relative; background: #fff !important; border: 1px solid #d7eef4 !important; border-radius: 16px !important; box-shadow: 0 6px 18px -14px rgba(8,145,178,.35) !important; overflow: hidden; padding: 0 !important; }
.acm-root .acm-section.acm-s2card::before { background: linear-gradient(#22d3ee, #0891b2 55%, #0e7490) !important; }
.acm-s2head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 10px 14px 10px 18px; border-bottom: 1px solid #eef7fa; }
.acm-s2head-ico { width: 26px; height: 26px; flex-shrink: 0; border-radius: 8px; display: flex; align-items: center; justify-content: center; background: #e0f7fb; border: 1px solid #c4ecf4; color: #0891b2; }
.acm-s2head-t { font-size: 11.5px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: #0e7490; white-space: nowrap; }
.acm-s2head-note { flex: 1; min-width: 0; padding-left: 10px; border-left: 1px solid #d7eef4; font-size: 11px; font-weight: 500; color: #64748b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.acm-s2count { flex-shrink: 0; display: inline-flex; align-items: center; height: 22px; padding: 0 10px; border-radius: 999px; background: linear-gradient(135deg, #22d3ee, #0891b2); color: #fff; font-size: 10px; font-weight: 800; white-space: nowrap; box-shadow: 0 4px 10px -4px rgba(8,145,178,.6); }
.acm-s2add { flex-shrink: 0; display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 13px; border: 0; border-radius: 10px; cursor: pointer; font-family: inherit; font-size: 11.5px; font-weight: 800; color: #fff; background: linear-gradient(135deg, #22d3ee, #0891b2 55%, #0e7490); box-shadow: 0 6px 14px -6px rgba(8,145,178,.7); }
.acm-s2add:hover { transform: translateY(-1px); }
.acm-s2search { position: relative; display: flex; align-items: center; gap: 8px; height: 42px; margin: 10px 14px 10px 18px; padding: 0 12px; border: 1.5px solid #cdeef5; border-radius: 12px; background: #fff; flex-shrink: 0; box-sizing: border-box; }
.acm-s2search:focus-within { border-color: #22d3ee; box-shadow: 0 0 0 3px rgba(34,211,238,.16); }
.acm-s2search > svg { flex-shrink: 0; color: #94a3b8; }
.acm-s2search input { flex: 1; min-width: 0; height: 100%; border: 0 !important; outline: 0; background: transparent !important; box-shadow: none !important; padding: 0 !important; font-family: inherit; font-size: 12.5px; font-weight: 500; color: #0f172a; }
.acm-s2search input::placeholder { color: #94a3b8; }
.acm-s2search input::-webkit-search-cancel-button { display: none; }
.acm-s2search.ui-search-abs:has(> .ui-search-clear) > input { padding-right: 30px !important; }

/* Table — prototype sf-doc-table */
.acm-root .acm-kyc-stage .acm-section-body-table .acm-table-wrap.acm-s2wrap { border: 0 !important; border-top: 1px solid #d7eef4 !important; border-radius: 0 !important; box-shadow: none !important; background: #fff; }
.acm-s2tbl { width: 100%; min-width: 960px; border-collapse: separate; border-spacing: 0; font-family: var(--font-sans); font-size: 12px; }
.acm-s2tbl thead th { position: sticky; top: 0; z-index: 5; padding: 11px 10px; text-align: center; white-space: nowrap; background: linear-gradient(180deg, #f4fcfe, #eaf7fb); color: #0e7490; font-size: 9.5px; font-weight: 800; letter-spacing: .07em; text-transform: uppercase; border-bottom: 1px solid #d5eef4; }
.acm-s2tbl tbody td { padding: 11px 10px; text-align: center; vertical-align: middle; border-bottom: 1px solid #eef5f8; color: #1e293b; background: #fff; font-size: 12px; }
.acm-s2tbl :is(th, td).is-l { text-align: left; }
.acm-s2tbl tbody tr:nth-child(even) td { background: #fbfeff; }
.acm-s2tbl tbody tr:hover td { background: #f0fbfd; }
.acm-s2tbl tbody tr:last-child td { border-bottom: 0; }
.acm-s2tbl .acm-empty-row td { text-align: center; color: #94a3b8; font-style: italic; padding: 26px 14px !important; background: #fff; }
.acm-kyc-stage .acm-table-wrap:has(.acm-empty-row) > .acm-s2tbl { height: 100%; }
.acm-s2sr { display: inline-flex; align-items: center; justify-content: center; width: 26px; min-width: 26px; height: 26px; border-radius: 8px; background: #ecfeff; border: 1px solid #cdeef4; color: #0e7490; font-size: 11px; font-weight: 800; }
.acm-s2code { display: inline-flex; align-items: center; height: 26px; padding: 0 9px; border-radius: 7px; background: #ecfeff; border: 1px solid #bfe9f1; color: #0e7490; font-size: 10.5px; font-weight: 800; letter-spacing: .1px; white-space: nowrap; font-family: "Geist Mono", "JetBrains Mono", ui-monospace, monospace; }
.acm-s2name { display: inline-block; max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; vertical-align: middle; color: #0f172a; font-weight: 700; }
.acm-s2name-sub { display: block; margin-top: 2px; font-size: 10px; font-weight: 600; color: #6a869c; font-family: "JetBrains Mono", ui-monospace, monospace; }
.acm-s2auth { display: inline-block; max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; vertical-align: middle; color: #475569; font-weight: 500; }
.acm-s2auth.is-na { color: #94a3b8; }
.acm-s2auth-one { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; }
.acm-s2auth-more { display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 999px; background: #ecfeff; border: 1px solid #bfe9f1; color: #0e7490; font-size: 10px; font-weight: 800; cursor: default; }
.acm-s2mono { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 11px; font-weight: 600; color: #0f2b3d; }
.acm-s2idate { font-size: 12px; font-weight: 700; color: #0f2b3d; white-space: nowrap; }
.acm-s2idate.is-na { color: #94a3b8; font-weight: 600; }
.acm-s2exp { display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 9px; border-radius: 999px; font-size: 10.5px; font-weight: 700; white-space: nowrap; text-decoration: none; }
.acm-s2exp::before { content: ''; width: 6px; height: 6px; border-radius: 50%; flex: 0 0 6px; }
.acm-s2exp.is-na { background: #f1f5f9; border: 1px solid #e2e8f0; color: #64748b; }
.acm-s2exp.is-na::before { background: #94a3b8; }
.acm-s2exp.is-ok { background: #d1fae5; border: 1px solid #a7f3d0; color: #047857; }
.acm-s2exp.is-ok::before { background: #10b981; box-shadow: 0 0 0 3px rgba(16,185,129,.18); }
.acm-s2exp.is-warn { background: #fef3c7; border: 1px solid #fde68a; color: #b45309; }
.acm-s2exp.is-warn::before { background: #f59e0b; box-shadow: 0 0 0 3px rgba(245,158,11,.18); }
.acm-s2exp.is-bad { background: #fef2f2; border: 1px solid #fecaca; color: #dc2626; }
.acm-s2exp.is-bad::before { background: #ef4444; box-shadow: 0 0 0 3px rgba(239,68,68,.16); }
a.acm-s2proof:hover { border-color: #22d3ee; color: #0e7490; }
/* Requirement — Mandatory | Optional segmented tray, active half filled teal */
.acm-s2req { display: inline-flex; align-items: center; gap: 3px; padding: 3px; border-radius: 11px; background: linear-gradient(#f8fbfc, #eff5f8); border: 1px solid #e3edf1; box-shadow: inset 0 1px 3px rgba(15,58,77,.05); }
.acm-s2req-b { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 11px; border-radius: 8px; font-size: 10.5px; font-weight: 800; color: #5f7d8b; white-space: nowrap; cursor: default; }
.acm-s2req-b.is-on { background: linear-gradient(120deg, #0e7490, #0891b2 55%, #22d3ee); color: #fff; box-shadow: 0 6px 14px -6px rgba(15,58,77,.45), inset 0 1px 0 rgba(255,255,255,.2); }
/* Actions — 40px buttons, upload filled teal */
.acm-s2acts { display: inline-flex; align-items: center; justify-content: center; gap: 5px; }
.acm-s2act { width: 40px; min-width: 40px; height: 40px; padding: 0; border: 0; border-radius: 10px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; text-decoration: none; background: linear-gradient(150deg, #fff 0%, #e6fafd 100%); color: #0e7490; box-shadow: 0 2px 6px -2px rgba(8,145,178,.35), inset 0 1px 0 #fff; transition: transform .15s, box-shadow .15s, background .15s; }
.acm-s2act svg { width: 14px; height: 14px; }
.acm-s2act--up { background: linear-gradient(140deg, #22d3ee 0%, #0891b2 55%, #0e7490 100%); color: #fff; box-shadow: 0 6px 12px -6px rgba(8,145,178,.75), inset 0 1px 0 rgba(255,255,255,.3); }
.acm-s2act:hover { background: linear-gradient(140deg, #22d3ee 0%, #0891b2 55%, #0e7490 100%); color: #fff; transform: translateY(-1px); box-shadow: 0 8px 16px -6px rgba(8,145,178,.7); }
/* View — prototype: filled teal like the upload action; download / replace stay light tiles */
.acm-s2act--view, .acm-s2act--edit { background: linear-gradient(140deg, #22d3ee 0%, #0891b2 55%, #0e7490 100%); color: #fff; box-shadow: 0 6px 12px -6px rgba(8,145,178,.75), inset 0 1px 0 rgba(255,255,255,.3); }
.acm-s2act--view:hover, .acm-s2act--edit:hover { background: linear-gradient(140deg, #0891b2, #0e7490 60%, #0b4f63); }
[data-bs-theme="dark"] .acm-s2act--view, [data-bs-theme="dark"] .acm-s2act--edit { color: #fff; background: linear-gradient(140deg, #22d3ee 0%, #0891b2 55%, #0e7490 100%); }
.acm-s2act--del { color: #dc2626; background: linear-gradient(150deg, #fff 0%, #fef2f2 100%); box-shadow: 0 2px 6px -2px rgba(220,38,38,.3), inset 0 1px 0 #fff; }
.acm-s2act--del:hover { background: linear-gradient(140deg, #f87171, #dc2626); color: #fff; box-shadow: 0 8px 16px -6px rgba(220,38,38,.6); }
a.acm-s2link { display: inline-flex; align-items: center; height: 24px; padding: 0 10px; border-radius: 999px; background: #ecfeff; border: 1px solid #bfe9f1; color: #0e7490; font-size: 10.5px; font-weight: 800; text-decoration: none; }
a.acm-s2link:hover { background: #0891b2; color: #fff; }
/* Pager (only when the rows overflow one page) — teal, no violet band */
.acm-s2 .acm-doc-pag-wrap .wl-pager.wl-pager { margin: 0; border: 0 !important; border-top: 1px solid #d7eef4 !important; border-radius: 0 !important; }
[data-bs-theme="dark"] .acm-root .acm-section.acm-s2card { background: #0f1b24 !important; border-color: rgba(34,211,238,.18) !important; box-shadow: 0 6px 18px -12px rgba(0,0,0,.6) !important; }
[data-bs-theme="dark"] .acm-s2head { border-bottom-color: rgba(34,211,238,.12); }
[data-bs-theme="dark"] .acm-s2head-ico { background: rgba(34,211,238,.12); border-color: rgba(34,211,238,.3); color: #67e8f9; }
[data-bs-theme="dark"] .acm-s2head-t { color: #67e8f9; }
[data-bs-theme="dark"] .acm-s2head-note { color: #94a3b8; border-left-color: rgba(34,211,238,.2); }
[data-bs-theme="dark"] .acm-s2search { background: rgba(255,255,255,.03); border-color: rgba(34,211,238,.22); }
[data-bs-theme="dark"] .acm-s2search input { color: #e2e8f0; }
[data-bs-theme="dark"] .acm-root .acm-kyc-stage .acm-section-body-table .acm-table-wrap.acm-s2wrap { background: #0f1b24; border-top-color: rgba(34,211,238,.18) !important; }
[data-bs-theme="dark"] .acm-s2tbl thead th { background: linear-gradient(180deg, #13262f, #10212a); color: #67e8f9; border-bottom-color: rgba(34,211,238,.18); }
[data-bs-theme="dark"] .acm-s2tbl tbody td { background: #0f1b24; color: #e2e8f0; border-bottom-color: rgba(34,211,238,.08); }
[data-bs-theme="dark"] .acm-s2tbl tbody tr:nth-child(even) td { background: #111f29; }
[data-bs-theme="dark"] .acm-s2tbl tbody tr:hover td { background: rgba(34,211,238,.07); }
[data-bs-theme="dark"] .acm-s2tbl .acm-empty-row td { background: #0f1b24; }
[data-bs-theme="dark"] :is(.acm-s2sr, .acm-s2code, .acm-s2auth-more, a.acm-s2link) { background: rgba(34,211,238,.12); border-color: rgba(34,211,238,.3); color: #67e8f9; }
[data-bs-theme="dark"] .acm-s2name, [data-bs-theme="dark"] .acm-s2idate, [data-bs-theme="dark"] .acm-s2mono { color: #e2e8f0; }
[data-bs-theme="dark"] .acm-s2auth { color: #cbd5e1; }
[data-bs-theme="dark"] .acm-s2name-sub { color: #7fb8c6; }
[data-bs-theme="dark"] .acm-s2idate.is-na, [data-bs-theme="dark"] .acm-s2auth.is-na { color: #64748b; }
[data-bs-theme="dark"] .acm-s2exp.is-na { background: rgba(255,255,255,.05); border-color: rgba(255,255,255,.12); color: #94a3b8; }
[data-bs-theme="dark"] .acm-s2exp.is-ok { background: rgba(16,185,129,.16); border-color: rgba(16,185,129,.4); color: #6ee7b7; }
[data-bs-theme="dark"] .acm-s2exp.is-warn { background: rgba(245,158,11,.16); border-color: rgba(245,158,11,.4); color: #fcd34d; }
[data-bs-theme="dark"] .acm-s2exp.is-bad { background: rgba(239,68,68,.16); border-color: rgba(239,68,68,.4); color: #fca5a5; }
[data-bs-theme="dark"] .acm-s2req { background: rgba(255,255,255,.04); border-color: rgba(34,211,238,.18); box-shadow: none; }
[data-bs-theme="dark"] .acm-s2req-b { color: #94a3b8; }
[data-bs-theme="dark"] .acm-s2req-b.is-on { color: #fff; }
[data-bs-theme="dark"] .acm-s2act { background: rgba(34,211,238,.1); color: #67e8f9; box-shadow: none; }
[data-bs-theme="dark"] .acm-s2act--up, [data-bs-theme="dark"] .acm-s2act:hover { background: linear-gradient(140deg, #22d3ee 0%, #0891b2 55%, #0e7490 100%); color: #fff; }
[data-bs-theme="dark"] .acm-s2act--del { background: rgba(239,68,68,.12); color: #fca5a5; }
[data-bs-theme="dark"] .acm-s2act--del:hover { background: linear-gradient(140deg, #f87171, #dc2626); color: #fff; }
[data-bs-theme="dark"] .acm-s2 .acm-doc-pag-wrap .wl-pager.wl-pager { border-top-color: rgba(34,211,238,.18) !important; }

/* Footer on Stage 2 — prototype note pill + 40px buttons */
.acm-footer--s2 .acm-req-note { padding: 6px 11px; border-radius: 999px; border: 1px solid #dceff4; background: #fff; font-size: 10px; font-weight: 600; line-height: 1.4; color: #6a869c; }
.acm-footer--s2 .acm-req-note .acm-req-star { color: #ef4444; }
.acm-footer--s2 :is(.acm-btn-prev, .acm-btn-next) { height: 40px; padding: 0 22px; border-radius: 13px; font-size: 13px; font-weight: 800; }
.acm-footer--s2 .acm-btn-next { box-shadow: 0 10px 24px -6px rgba(8,145,178,.65), inset 0 1px 0 rgba(255,255,255,.25); }
[data-bs-theme="dark"] .acm-footer--s2 .acm-req-note { background: rgba(255,255,255,.04); border-color: rgba(34,211,238,.2); color: #94a3b8; }

/* Upload / Re-upload document popup — prototype sfDocOpen (cpo-modal + whm-card sections) */
.acm-s2up-ov { position: fixed; inset: 0; z-index: 100000; display: flex; align-items: center; justify-content: center; padding: 20px; background: rgba(15,23,42,.5); -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); font-family: var(--font-sans, "DM Sans", system-ui, sans-serif); }
.acm-s2up-modal { width: 1040px; max-width: calc(100vw - 40px); max-height: 92vh; display: flex; flex-direction: column; background: #fff; border-radius: 24px; overflow: hidden; box-shadow: 0 40px 90px -24px rgba(8,47,73,.6), 0 14px 40px rgba(8,47,73,.18); }
.acm-s2up-hd { display: flex; align-items: flex-start; gap: 14px; padding: 22px 22px 18px; }
.acm-s2up-hd-ico { width: 46px; height: 46px; flex-shrink: 0; border-radius: 15px; display: flex; align-items: center; justify-content: center; color: #fff; background: linear-gradient(140deg, #22d3ee, #0891b2 60%, #0e7490); box-shadow: 0 10px 26px -4px rgba(8,145,178,.55), 0 0 0 6px rgba(8,145,178,.07), inset 0 1px 0 rgba(255,255,255,.45); }
.acm-s2up-hd-mid { flex: 1; min-width: 0; }
.acm-s2up-hd-t { font-size: 18px; font-weight: 800; letter-spacing: -.4px; color: #0c2c3a; }
.acm-s2up-hd-s { margin-top: 3px; font-size: 12px; font-weight: 500; line-height: 1.35; color: #6a869c; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.acm-s2up-x { width: 32px; height: 32px; flex-shrink: 0; border: 0; border-radius: 10px; display: flex; align-items: center; justify-content: center; cursor: pointer; background: #f1f5f8; color: #64829a; transition: background .15s, color .15s; }
.acm-s2up-x:hover { background: #fee2e2; color: #dc2626; }
.acm-s2up-bd { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; padding: 4px 22px 18px; }
.acm-s2up-card { padding: 11px 16px 13px; border-radius: 18px; background: #fff; border: 1px solid #dceff4; box-shadow: 0 6px 18px -14px rgba(8,145,178,.35); }
.acm-s2up-sec { display: flex; align-items: center; gap: 10px; margin: 0 0 10px; padding: 0 0 9px; border-bottom: 1px solid #edf5f8; }
.acm-s2up-sec-ico { width: 32px; height: 32px; flex-shrink: 0; border-radius: 11px; display: flex; align-items: center; justify-content: center; color: #fff; background: linear-gradient(135deg, #22d3ee, #0891b2 60%, #0e7490); box-shadow: 0 4px 10px -4px rgba(8,145,178,.6); }
.acm-s2up-sec b { display: block; font-size: 13px; font-weight: 800; letter-spacing: -.1px; color: #0c2c3a; }
.acm-s2up-sec small { display: block; margin-top: 1px; font-size: 10.5px; color: #6a869c; }
.acm-s2up-g3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.acm-s2up-full { grid-column: 1 / -1; }
.acm-s2up-f { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.acm-s2up-f > label { margin: 0; font-size: 9.5px; font-weight: 800; letter-spacing: .07em; text-transform: uppercase; color: #45707f; }
.acm-s2up-opt { margin-left: 6px; font-size: 9.5px; font-weight: 600; letter-spacing: 0; text-transform: none; color: #94a3b8; }
.acm-s2up-req { font-style: normal; color: #ef4444; }
.acm-s2up-auto { position: relative; }
.acm-s2up-auto input { width: 100%; height: 42px; box-sizing: border-box; padding: 0 58px 0 13px; border: 1.5px solid #e6eef3; border-radius: 11px; background: #f6fafb; font-family: inherit; font-size: 12.5px; font-weight: 600; color: #0f172a; outline: 0; cursor: default; text-overflow: ellipsis; }
.acm-s2up-auto-tag { position: absolute; right: 9px; top: 50%; transform: translateY(-50%); padding: 3px 7px; border-radius: 999px; font-size: 8.5px; font-weight: 800; letter-spacing: .1em; color: #fff; background: linear-gradient(135deg, #22d3ee, #0891b2); box-shadow: 0 3px 8px -2px rgba(8,145,178,.5); }
.acm-s2up-tg { display: flex; align-items: center; gap: 10px; height: 42px; padding: 0 12px; box-sizing: border-box; border-radius: 12px; cursor: pointer; background: #f6fafb; border: 1px dashed #d4e6ec; transition: background .15s, border-color .15s; outline: 0; }
.acm-s2up-tg:hover, .acm-s2up-tg:focus-visible { border-color: #c4e3ec; background: #fff; }
.acm-s2up-tg.is-on { border: 1px solid #bfe9f1; background: linear-gradient(135deg, #ecfeff, #f0fdfa); }
.acm-s2up-sw { position: relative; width: 38px; height: 22px; flex-shrink: 0; border-radius: 999px; background: #cbd5e1; transition: background .2s; }
.acm-s2up-sw > span { position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,.2); transition: transform .2s; }
.acm-s2up-tg.is-on .acm-s2up-sw { background: linear-gradient(135deg, #10b981, #059669); }
.acm-s2up-tg.is-on .acm-s2up-sw > span { transform: translateX(16px); }
.acm-s2up-tg-st { font-size: 12px; font-weight: 700; color: #94a3b8; }
.acm-s2up-tg.is-on .acm-s2up-tg-st { color: #0e7490; font-weight: 800; }
.acm-s2up-f .master-datepicker-toggle { height: 42px; border-radius: 12px; }
.acm-s2up-drop { display: flex; align-items: center; gap: 12px; min-height: 56px; padding: 8px 14px; box-sizing: border-box; border: 1.5px dashed #a5e9f3; border-radius: 12px; background: #f5fdfe; cursor: pointer; outline: 0; transition: background .15s, border-color .15s; }
.acm-s2up-drop:hover, .acm-s2up-drop:focus-visible { background: #ecfeff; border-color: #22d3ee; }
.acm-s2up-drop.has-file { border-style: solid; background: #fff; }
.acm-s2up-drop-ico { width: 36px; height: 36px; flex: 0 0 36px; border-radius: 10px; display: grid; place-items: center; color: #fff; background: linear-gradient(135deg, #22d3ee, #0891b2 60%, #0e7490); }
.acm-s2up-drop-t { max-width: 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; font-weight: 800; color: #0e7490; }
.acm-s2up-drop-s { margin-left: auto; font-size: 10.5px; font-weight: 600; color: #64748b; white-space: nowrap; }
.acm-s2up-cur { display: flex; align-items: center; gap: 10px; padding: 8px 12px; border: 1px solid #d7eef4; border-radius: 12px; background: #f6fbfc; text-decoration: none; }
.acm-s2up-cur-ico { width: 30px; height: 30px; flex-shrink: 0; border-radius: 9px; display: grid; place-items: center; background: #e0f7fb; color: #0891b2; }
.acm-s2up-cur-n { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 700; color: #0f172a; }
.acm-s2up-cur-s { display: inline-flex; align-items: center; gap: 4px; font-size: 10.5px; font-weight: 700; color: #0e7490; white-space: nowrap; }
.acm-s2up-f.is-err .acm-s2up-drop { border-color: #fca5a5; background: #fef2f2; }
.acm-s2up-f.is-err .master-datepicker-toggle { border-color: #fca5a5 !important; }
.acm-s2up-err { font-size: 10.5px; font-weight: 600; color: #dc2626; }
.acm-s2up-ft { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 12px 22px 16px; border-top: 1px solid #eef5f8; background: linear-gradient(180deg, #fbfeff, #f1f9fb); }
.acm-s2up-ft-note { display: inline-flex; align-items: center; gap: 7px; padding: 6px 12px; border-radius: 20px; background: #f5f9fb; border: 1px solid #e8eff3; font-size: 10px; font-weight: 600; color: #8aa0af; }
.acm-s2up-ft-b { display: inline-flex; gap: 8px; margin-left: auto; }
.acm-s2up-btn { display: inline-flex; align-items: center; gap: 7px; height: 42px; padding: 0 22px; border-radius: 13px; cursor: pointer; font-family: inherit; font-size: 13px; font-weight: 800; transition: transform .15s, box-shadow .15s; }
.acm-s2up-btn--g { background: #fff; border: 1.5px solid #e2e8f0; color: #475569; }
.acm-s2up-btn--g:hover { border-color: #cbd5e1; background: #f8fafc; }
.acm-s2up-btn--p { border: 0; color: #fff; background: linear-gradient(180deg, rgba(255,255,255,.2), rgba(255,255,255,0) 50%), linear-gradient(135deg, #0e7490, #0891b2 55%, #06b6d4); box-shadow: 0 8px 20px -4px rgba(8,145,178,.5); }
.acm-s2up-btn--p:hover { transform: translateY(-1px); box-shadow: 0 10px 24px -6px rgba(8,145,178,.65); }
.master-datepicker-popup.acm-s2up-cal { z-index: 100010 !important; }
@media (max-width: 760px) {
  .acm-s2up-g3 { grid-template-columns: 1fr; }
  .acm-s2up-drop-s { display: none; }
  .acm-s2head-note { display: none; }
}
[data-bs-theme="dark"] .acm-s2up-modal { background: #0f1b24; box-shadow: 0 40px 90px -24px rgba(0,0,0,.8); }
[data-bs-theme="dark"] .acm-s2up-hd-t, [data-bs-theme="dark"] .acm-s2up-sec b { color: #e2e8f0; }
[data-bs-theme="dark"] .acm-s2up-hd-s, [data-bs-theme="dark"] .acm-s2up-sec small { color: #7fb8c6; }
[data-bs-theme="dark"] .acm-s2up-x { background: rgba(255,255,255,.06); color: #94a3b8; }
[data-bs-theme="dark"] .acm-s2up-card { background: #111f29; border-color: rgba(34,211,238,.16); box-shadow: none; }
[data-bs-theme="dark"] .acm-s2up-sec { border-bottom-color: rgba(34,211,238,.12); }
[data-bs-theme="dark"] .acm-s2up-f > label { color: #7fb8c6; }
[data-bs-theme="dark"] .acm-s2up-auto input { background: rgba(255,255,255,.04); border-color: rgba(34,211,238,.18); color: #e2e8f0; }
[data-bs-theme="dark"] .acm-s2up-tg { background: rgba(255,255,255,.03); border-color: rgba(34,211,238,.2); }
[data-bs-theme="dark"] .acm-s2up-tg.is-on { background: rgba(34,211,238,.1); border-color: rgba(34,211,238,.35); }
[data-bs-theme="dark"] .acm-s2up-tg.is-on .acm-s2up-tg-st { color: #67e8f9; }
[data-bs-theme="dark"] .acm-s2up-sw { background: #334155; }
[data-bs-theme="dark"] .acm-s2up-drop { background: rgba(34,211,238,.05); border-color: rgba(34,211,238,.35); }
[data-bs-theme="dark"] .acm-s2up-drop.has-file { background: rgba(255,255,255,.03); }
[data-bs-theme="dark"] .acm-s2up-drop-t, [data-bs-theme="dark"] .acm-s2up-cur-s { color: #67e8f9; }
[data-bs-theme="dark"] .acm-s2up-drop-s { color: #94a3b8; }
[data-bs-theme="dark"] .acm-s2up-cur { background: rgba(255,255,255,.03); border-color: rgba(34,211,238,.18); }
[data-bs-theme="dark"] .acm-s2up-cur-ico { background: rgba(34,211,238,.12); color: #67e8f9; }
[data-bs-theme="dark"] .acm-s2up-cur-n { color: #e2e8f0; }
[data-bs-theme="dark"] .acm-s2up-f.is-err .acm-s2up-drop { background: rgba(239,68,68,.08); border-color: rgba(239,68,68,.5); }
[data-bs-theme="dark"] .acm-s2up-ft { background: #0c1820; border-top-color: rgba(34,211,238,.12); }
[data-bs-theme="dark"] .acm-s2up-ft-note { background: rgba(255,255,255,.04); border-color: rgba(34,211,238,.16); color: #94a3b8; }
[data-bs-theme="dark"] .acm-s2up-btn--g { background: transparent; border-color: rgba(255,255,255,.16); color: #cbd5e1; }
/* Frame — same as the service master forms (mp-tealf): rounded, translucent white border + soft white ring.
   Main Add / Edit Customer & Consignee card and its inner pop-ups (address & contact, upload). Phones stay full-screen. */
@media (min-width: 641px) {
  .acm-card, .acm-sub-card, .acm-s2up-modal { border-radius: 26px !important; border: 1px solid rgba(255,255,255,.7) !important; box-shadow: 0 50px 120px -30px rgba(8,47,73,.7), 0 0 0 6px rgba(255,255,255,.12) !important; }
  [data-bs-theme="dark"] :is(.acm-card, .acm-sub-card, .acm-s2up-modal) { border-color: rgba(148,163,184,.22) !important; box-shadow: 0 50px 120px -30px rgba(0,0,0,.8), 0 0 0 6px rgba(255,255,255,.05) !important; }
}
/* Pop-ups (Same as Customer, Linked Customers, address & contact…): header + footer stay put, only the body scrolls. */.acm-cua-card > .acm-pop-hd, .acm-cua-card > .acm-pop-ft { flex-shrink: 0; }.acm-cua-card > .acm-pop-bd { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
`;
