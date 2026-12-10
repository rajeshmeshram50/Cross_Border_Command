import { Fragment, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CLM_CSS } from '../../../clm/shared/clmShared';
import api from '../../../../api';
import '../../../../components/ui/DataTable.css';
import DeleteConfirmModal from '../../../../components/ui/DeleteConfirmModal';
import { Shimmer } from '../../../../components/ui/Shimmer';
import { ACM_SHELL_CSS, StepperShimmer, Stage1FormShimmer, acmShell, ICON_ADD_PARTY, ICON_CONSIGNEE } from './AddCustomerModalShimmer';
/* The form's styles, read as text (?inline) and rendered in a <style> tag while the form is open:
   a normal import would leave its body.po-supplier-teal rules on every P2P page after the first open,
   and would move them ahead of sheets they currently override. */
import SCOPED_CSS from './AddCustomerModal.css?inline';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import { useToast } from '../../../../contexts/ToastContext';
/* The evidence-vault stylesheet (kept for the form's attachment pieces) - imported here, so the form
   does not download the whole vault module (and the signing popups it brings) for it. */
import '../../../p2p/p2p-master-management/supplier-management/supplier-evidence-vault.css';
import { useConfirm } from '../../../../contexts/ConfirmContext';
import { useRuledSegments, type SegDocType } from '../../../../hooks/useRuledSegments';
import { useScrollLock } from '../../../../hooks/useScrollLock';
import CustomerOriginPicker from './CustomerOriginPicker';
import { MasterPopupHeader, MasterPopupFooter, MasterPopupNote, MasterRequiredMark, MasterPopupButton } from '../../../../components/master-kit';
import { isDomesticCountry } from '../partyOrigin';
import {
  type Party, type LinkCust, type Origin, type KycSubTab, type MasterLists, type MasterOpt, type StateOpt, type StateCodeOpt,
  type ContactMeta, type ContactRow, DEFAULT_ADDRESS_TYPE, DOMESTIC_COUNTRY, pinError, cleanPinFor, countryHasStates,
  validateUpload, PartyCtx, PartyNameCtx, usePartyWords, apiErrorOf, type PartyFormState, type SetPartyField,
  type ApiContact, type ApiCustomerListRow, type SegDocRow, type SegmentDocs, type KycDocRowApi, type KycOwnerRowApi,
} from './partyFormKit';
import { Stage1Identification, Stage1AddressContacts, LocationSubModal, HistoryStage1, type PartyQuickAdd } from './PartyStage1';
import { GstScrutinyPanel, BankDetailsPanel, gstNumberError, gstErrsOf, bankRowOf, type BankRow, type GstRow, type GstDraft, type GstErrs } from './PartyGstBankPanels';
import { Stage2KYC, KycTabRail, segRefUploadsOf, type SegRefUploadEntry } from './PartyStage2Kyc';
import { DocumentSubModal, OwnerDDSubModal } from './PartyKycDocModals';
import { CustomerPickStep, LinkedCustomersPop, SameAsPop, LC_I, lcIc } from './PartyLinkedCustomers';
import { readCustomerMasterBundle, writeCustomerMasterBundle, bustCustomerMasterBundle } from './customerBundleCache';
import '../../../p2p/p2p-master-management/supplier-management/add-vendor-modal.css';
import '../../../p2p/purchase-management/order/create-po/po-supplier-theme.css';

/* The Stage 1 "+" quick-adds, loaded on the click: the Master page's teal Add form (Category,
   Classification) and the CLM Add Segment popup the Supplier form uses. */
const loadMasterQuickAdd = () => import('../../../p2p/p2p-master-management/product-management/ProductQuickAdd');
const MasterQuickAdd = lazy(loadMasterQuickAdd);
const loadSegmentKit = () => import('../../../clm/compliance/ClmSegmentPage');
const SegmentModal = lazy(() => loadSegmentKit().then(m => ({ default: m.SegmentModal })));
type SegmentForm = import('../../../clm/compliance/ClmSegmentPage').SegmentForm;
/* The master each "+" adds to, and the form field it fills. */
const QUICK_ADD_MASTER = {
  category:       { slug: 'customer_types',           list: 'customerTypes',   field: 'coType' },
  classification: { slug: 'customer_classifications', list: 'classifications', field: 'coClass' },
} as const;
/* Above the form (10000) and its sub pop-ups (10001). */
const QUICK_ADD_Z = 10050;

type Stage = 1 | 2;
type StageTab = 'identification' | 'address-contact';

const contactRowOf = (a: ApiContact, id: string): ContactRow => ({
  id, dbId: typeof a.id === 'number' ? a.id : undefined,
  type: a.type ?? '', line: a.address_line ?? '', country: a.country ?? '', state: a.state ?? '', city: a.city ?? '', pin: a.pin ?? '',
  cpName: a.cp_name ?? '', cpDesignation: a.cp_designation ?? '', cpContact: a.cp_contact ?? '', cpEmail: a.cp_email ?? '',
  cpWhatsapp: a.cp_whatsapp === 'no' ? 'no' : 'yes',
  cardName: a.business_card_name ?? '', cardUrl: resolveFileUrl(a.business_card_url), cardSaved: a.business_card_url ?? undefined,
});
/* contacts[] in the save payload: an existing row sends its id so the server updates it (rows left out are removed). */
const contactOut = (r: ContactRow) => ({
  ...(r.dbId ? { id: r.dbId } : {}),
  type: r.type, address_line: r.line, country: r.country, state: r.state, city: r.city,
  pin: cleanPinFor(r.pin, r.country),
  cp_name: r.cpName, cp_designation: r.cpDesignation, cp_contact: r.cpContact, cp_email: r.cpEmail, cp_whatsapp: r.cpWhatsapp,
});
/* 422 keys of the customer / consignee save -> form fields. contacts.N.* point at row N of the Address &
   Contact Person list (row 1 = the primary fields, the rest = locations). */
const API_FIELD: Record<string, string> = {
  company_name: 'coName', legal_name: 'coLegal', type: 'coType', segment: 'coSeg', segment_ids: 'coSeg',
  classification: 'coClass', risk_level: 'coRisk', website: 'coWeb', gst_number: 'coGstNumber', tin: 'coTin', primary_email: 'cpEmail',
  'primary_address.type': 'addrType', 'primary_address.address_line': 'addr',
  'primary_address.country': 'country', 'primary_address.state': 'state',
  'primary_address.city': 'city', 'primary_address.pin': 'pin',
  'primary_address.cp_name': 'cpName', 'primary_address.cp_designation': 'cpDesig',
  'primary_address.cp_contact': 'cpTel', 'primary_address.cp_email': 'cpEmail',
  'primary_address.cp_whatsapp': 'cpWa',
};
const CONTACT_FIELD: Record<string, string> = {
  type: 'addrType', address_line: 'addr', country: 'country', state: 'state', city: 'city', pin: 'pin',
  cp_name: 'cpName', cp_designation: 'cpDesig', cp_contact: 'cpTel', cp_email: 'cpEmail', cp_whatsapp: 'cpWa',
};
const formErrorsOf = (apiErrors: Record<string, unknown>, hasPrimary: boolean): Record<string, string> => {
  const next: Record<string, string> = {};
  for (const [key, msgs] of Object.entries(apiErrors)) {
    const msg = Array.isArray(msgs) ? String(msgs[0]) : String(msgs);
    const c = /^contacts\.(\d+)\.(\w+)/.exec(key);
    if (c) {
      const n = Number(c[1]);
      if (hasPrimary && n === 0) next[CONTACT_FIELD[c[2]] ?? 'addresses'] = msg;
      else next[`locations.${hasPrimary ? n - 1 : n}.${c[2]}`] = msg;
    } else if (key === 'contacts') next.addresses = msg;
    else next[API_FIELD[key] ?? API_FIELD[key.replace(/\.\d+$/, '')] ?? key] = msg;
  }
  return next;
};
const PRIMARY_ID = '__primary__';

/* Stage 2 tab order (prototype): DD → Owner KYC → Trade Licence → Bank Details → GST Scrutiny (domestic only). */
const stage2Tabs = (domestic: boolean): KycSubTab[] =>
  ['company-dd', 'owner-kyc', 'trade-licence', 'bank', ...(domestic ? ['gst' as const] : [])];


const TIN_RE = /^[A-Za-z0-9][A-Za-z0-9 \/-]{2,31}$/;

const EMPTY_MASTERS: MasterLists = {
  customerTypes: [], segments: [], classifications: [], riskLevels: [],
  addressTypes: [], countries: [], states: [], stateCodes: [], designations: [], documentTypes: [],
};


const newId = (prefix: string) => prefix + '_' + Math.random().toString(36).slice(2, 9);

type StageMemoryEntry = { stage: Stage; maxStage: Stage; tab: StageTab; kycSub: KycSubTab };
const stageMemory = new Map<string, StageMemoryEntry>();


/** The consignee being edited (consignee mode). */
export interface EditConsigneeLite {
  id: string; db_id?: number; company?: string; customerId?: string; customer_db_id?: number; same_as_customer?: boolean; country?: string;
}

export interface EditCustomer {
  id: string; db_id?: number; company: string; type: string; segment: string; segment_ids?: number[];
  country: string; contact: string; phone: string; email: string;
  whatsapp: 'Yes' | 'No';
  gstApplicable?: 'Yes' | 'No';
  gstNumber?: string;
  tin?: string | null;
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

  const confirmOrphanDocs = async (err: unknown): Promise<boolean> => {
    const { status, data } = apiErrorOf(err);
    if (status !== 409 || !data?.requires_doc_confirmation) return false;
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
  const [historyOpen, setHistoryOpen] = useState(false);
  /* The body has scrolled: only then does the sticky summary / tab strip need its own background. */
  const [bodyScrolled, setBodyScrolled] = useState(false);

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

  const [form, setForm] = useState<PartyFormState>({
    coName:'', coLegal:'', coType:'', coWeb:'', coSeg:[], coClass:'', coRisk:'',
    coGstApplicable:'Yes',
    coGstNumber:'', coTin:'',
    addrType: DEFAULT_ADDRESS_TYPE, addr:'', country:'', state:'', stateCode:'', city:'', pin:'',
    cpName:'', cpDesig:'', cpTel:'', cpEmail:'', cpWa:'yes',
    cpCardName:'', cpCardUrl:'',
  });
  /* Domestic / International — picked before the form opens (prototype "Choose the customer's origin");
     an existing customer's origin follows its country and cannot change. */
  const [originPick, setOriginPick] = useState<Origin | null>(null);
  /* initialOrigin counts from the very first render, so a form opened with a known origin never
     flashes the Domestic / International chooser first. */
  const origin: Origin | null = originPick
    ?? (isEdit ? (isDomesticCountry(form.country || rec?.country) ? 'domestic' : 'international') : (initialOrigin ?? null));
  const domesticOrigin = origin === 'domestic';
  const hasPrimary = !!(form.addr || '').trim() || !!(form.cpName || '').trim();
  const [banks, setBanks] = useState<BankRow[]>([]);

  /* ── Consignee mode: linked customers (first = primary), Same as Customer ── */
  const [linkCusts, setLinkCusts] = useState<LinkCust[]>([]);
  const [linkCustsLoading, setLinkCustsLoading] = useState(false);
  const [primaryCustId, setPrimaryCustId] = useState<number | null>(null);
  const [extraCustIds, setExtraCustIds] = useState<number[]>([]);
  const [sameAs, setSameAs] = useState(false);
  const [sameAsOwn, setSameAsOwn] = useState<number | null>(null); // the source saved on the server (on open, or by a save)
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
        const rows: ApiCustomerListRow[] = Array.isArray(r.data?.data) ? r.data.data : [];
        setLinkCusts(rows.filter((c): c is ApiCustomerListRow & { db_id: number } => typeof c.db_id === 'number').map(c => ({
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
  const setF: SetPartyField = (k, v) => setForm(prev => ({ ...prev, [k]: v }));

  const [locations, setLocations] = useState<ContactRow[]>([]);
  /* Row 1 (the primary fields in form): its server contact id and business card. */
  const [primaryMeta, setPrimaryMeta] = useState<ContactMeta>({});

  const [errors, setErrors] = useState<Record<string, string>>({});

  /* Stage 1 "+" quick-adds. Segment first reads every segment (its next SG code and the duplicate-name
     check need all of them, not just the ones in this form's list). */
  const [quickAdd, setQuickAdd] = useState<PartyQuickAdd | null>(null);
  const [quickAddLoading, setQuickAddLoading] = useState<PartyQuickAdd | null>(null);
  const [segAdd, setSegAdd] = useState<{ nextCode: string; segments: { name: string; regulatory_status?: string }[] } | null>(null);
  const openQuickAdd = async (k: PartyQuickAdd) => {
    if (quickAddLoading) return;
    setQuickAddLoading(k);
    if (k !== 'segment') {
      try { await loadMasterQuickAdd(); setQuickAdd(k); }
      catch { toast.error('Could not open', 'Try again.'); }
      finally { setQuickAddLoading(null); }
      return;
    }
    try {
      const [{ data }, kit] = await Promise.all([
        api.get<{ data: { code: string; name: string; regulatory_status?: string }[] }>('/clm/segments', { params: { lite: 1 } }),
        loadSegmentKit(),
      ]);
      const rows = data.data ?? [];
      setSegAdd({ nextCode: kit.nextSegmentCode(rows), segments: rows });
    } catch {
      toast.error('Could not open', 'The segment list did not load. Try again.');
    } finally {
      setQuickAddLoading(null);
    }
  };
  const saveSegment = async (f: SegmentForm) => {
    try {
      const { data } = await api.post<{ data: { id: number; name?: string; code?: string } }>('/clm/segments', f);
      const created = data?.data;
      if (created?.id) {
        setMasters(m => ({ ...m, segments: [...m.segments, { id: Number(created.id), name: String(created.name ?? f.name), code: created.code ?? segAdd?.nextCode, regulatory_status: f.regulatory_status }] }));
        toast.info('Segment created', `${created.name ?? f.name} can't be selected until a rule is defined for it in the Document Control Panel.`);
      }
      bustCustomerMasterBundle();
      setSegAdd(null);
      return { ok: true } as const;
    } catch (err) {
      toast.error('Save failed', (err as { response?: { data?: { message?: string } } })?.response?.data?.message ?? 'Could not save segment');
      return { ok: false } as const;
    }
  };
  const masterAdded = (row: Record<string, unknown>) => {
    const k = quickAdd;
    setQuickAdd(null);
    if (k !== 'category' && k !== 'classification') return;
    const name = String(row.name ?? '').trim();
    if (!name || !row.id) return;
    bustCustomerMasterBundle();
    if (row.status && String(row.status).toLowerCase() !== 'active') {
      toast.info('Saved as Inactive', 'Only Active records appear in this dropdown. Set it to Active to select it here.');
      return;
    }
    const { list, field } = QUICK_ADD_MASTER[k];
    setMasters(m => ({ ...m, [list]: [...m[list], { id: Number(row.id), name }] }));
    setF(field, name);
    setErrors(e => { if (!e[field]) return e; const n = { ...e }; delete n[field]; return n; });
  };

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

  /* GST Scrutiny: customers and consignees each have their own endpoint (BASE). Before the record
     exists the rows wait in the form and are sent right after it is created (flushLocalGst). */
  const addGstRow = async (draft: GstDraft): Promise<boolean | GstErrs> => {
    const id = rec?.db_id ?? savedDbId;
    const row = {
      gst_number: draft.gstNumber,
      status: draft.status,
      last_filing_date: draft.lastFilingDate || null,
      prev_non_gst_2a_invoice: draft.prevNonGst2aInvoice || null,
      red_flags: draft.redFlags || null,
    };
    if (id) {
      try {
        const { data } = await api.post(`${BASE}/${id}/gst-scrutiny`, gstBody(row));
        setGstRows(prev => [data.data, ...prev]);
        toast.success('GST scrutiny saved', row.gst_number);
      } catch (err) {
        const fieldErrs = gstErrsOf(apiErrorOf(err).data?.errors);
        if (Object.keys(fieldErrs).length) return fieldErrs;   // shown on the popup's fields
        toast.error('Could not save GST scrutiny', apiErrorOf(err).data?.message ?? 'Please try again.');
        return false;
      }
    } else {
      setGstRows(prev => [{ id: `local-${prev.length}-${draft.gstNumber}`, _local: true, ...row } as GstRow, ...prev]);
    }
    return true;
  };

  const deleteGstRow = async (row: GstRow): Promise<boolean> => {
    const id = rec?.db_id ?? savedDbId;
    if (row._local || !id) { setGstRows(prev => prev.filter(r => r.id !== row.id)); return true; }
    try {
      await api.delete(`${BASE}/${id}/gst-scrutiny/${row.id}`);
      setGstRows(prev => prev.filter(r => r.id !== row.id));
      return true;
    } catch (err) {
      toast.error('Could not delete GST scrutiny', apiErrorOf(err).data?.message ?? 'Please try again.');
      return false;
    }
  };

  const flushLocalGst = async (newId: number) => {
    const locals = gstRowsRef.current.filter(r => r._local);
    if (!locals.length) return;
    let failed = 0;
    for (const r of locals) {
      try { await api.post(`${BASE}/${newId}/gst-scrutiny`, gstBody(r)); } catch { failed++; }
    }
    if (failed) toast.warning('GST scrutiny not saved', `${failed} GST scrutiny ${failed === 1 ? 'entry was' : 'entries were'} not saved. Edit the ${W.noun} to add ${failed === 1 ? 'it' : 'them'} again.`);
    try {
      const { data } = await api.get(`${BASE}/${newId}/gst-scrutiny`);
      setGstRows(data.data ?? []);
    } catch {  }
  };

  const inFlightRef = useRef(false);

  const dirtySavedRef = useRef(false);

  const gstGateRef = useRef<{ status: string; takenBy: string | null }>({ status: 'idle', takenBy: null });
  const reportGstGate = useCallback((g: { status: string; takenBy: string | null }) => {
    gstGateRef.current = g;
  }, []);

  const EMPTY_SEG_DOCS: SegmentDocs = { kyc:[], dd:[], tl:[], td:[], qc:[] };
  const [segmentDocs, setSegmentDocs] = useState<SegmentDocs>(EMPTY_SEG_DOCS);
  const [segmentDocsLoading, setSegmentDocsLoading] = useState(false);


  type SegRefUpload = SegRefUploadEntry;
  const [segmentRefUploads, setSegmentRefUploads] = useState<Record<string, SegRefUpload>>({});

  /* A Same-as consignee's documents are its linked customer's (the server serves them and refuses uploads).
     Load them when Stage 2 opens, so a consignee just saved with Same as Customer shows them too. */
  useEffect(() => {
    if (!C || !sameAs || stage !== 2 || !savedDbId) return;
    let cancelled = false;
    api.get(`/segment-uploads/consignee/${savedDbId}`)
      .then(r => { if (!cancelled) setSegmentRefUploads(segRefUploadsOf(r.data)); })
      .catch(() => { /* the tables keep their current state */ });
    return () => { cancelled = true; };
  }, [C, sameAs, stage, savedDbId]);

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
    } catch (err) {
      toast.error('Upload failed', apiErrorOf(err).data?.message ?? 'Could not save the attachment.');
    }
  };

  const [locModal, setLocModal] = useState<{ open:boolean; editing:string|null }>({ open:false, editing:null });

  const [delModal, setDelModal] = useState<{ open:boolean; id:string|null }>({ open:false, id:null });
  const [delLocBusy, setDelLocBusy] = useState(false);

  const [docModal, setDocModal] = useState<{ open:boolean; sub:KycSubTab }>({ open:false, sub:'company-dd' });

  const [kycDocs,   setKycDocs]   = useState<KycDocRowApi[]>([]);
  const [kycOwners, setKycOwners] = useState<KycOwnerRowApi[]>([]);

  const [kycDelModal, setKycDelModal] = useState<{ open: boolean; kind: 'doc' | 'owner'; id: number | null; label?: string }>({ open: false, kind: 'doc', id: null });
  const [kycDeleting, setKycDeleting] = useState(false);

  const [editDocId,   setEditDocId]   = useState<number | null>(null);
  const [editOwnerId, setEditOwnerId] = useState<number | null>(null);

  const [saving, setSaving] = useState(false);

  const [hydrating, setHydrating] = useState(false);
  const showShimmer = hydrating || mastersLoading;

  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const memKey = memKeyOf(rec?.db_id);
    const remembered = memKey ? stageMemory.get(memKey) : null;
    const landing = Math.min(2, (isEdit && initialStage) ? initialStage : 1) as Stage;
    setStage   (landing);
    setMaxStage(Math.min(2, Math.max(remembered?.maxStage ?? 1, landing)) as Stage);
    setTab     ('identification');
    setKycSub  (remembered?.kycSub   ?? 'company-dd');
    setKycPage({ 'company-dd':1, 'owner-kyc':1, 'trade-licence':1, 'bank':1, 'gst':1 });
    setKycSearch('');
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
      coGstNumber: (customer?.gstNumber as string|undefined) ?? '', coTin: customer?.tin ?? '',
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
    setLocations([]); setPrimaryMeta({}); setBanks([]); setOriginPick(rec ? null : (initialOrigin ?? null));
    /* Map Consignee passes the customer's db id: it is the primary straight away (no wait for the list). */
    setPrimaryCustId(C && !rec && preselectedCustomerDbId ? preselectedCustomerDbId : null);
    setExtraCustIds([]); setSameAs(false); setSameAsOwn(null); setConsPop(null);
    setKycDocs([]);
    setKycOwners([]);
    setGstRows([]);
    setMapLeadLocked(false);
    setLockedSegments([]);
    setSegReqKeys({});
    setUploadedKeys([]);
    setErrors({});
    setSavedDbId(rec?.db_id ?? null);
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
    stageMemory.set(memKey, { stage, maxStage, tab, kycSub });
  }, [open, rec?.db_id, stage, maxStage, tab, kycSub]);

  useEffect(() => {
    if (!open || !rec?.db_id) return;
    let cancelled = false;
    setHydrating(true);

    api.get(`${BASE}/${rec!.db_id}`)
      .then(r => {
        if (cancelled) return;
        const d = r.data?.data ?? r.data ?? {};
        /* contacts[] is the flat list, oldest first: row 1 fills the primary fields. Older payloads: primary_address + locations. */
        const contacts: ApiContact[] = Array.isArray(d.contacts) ? d.contacts : [];
        const pa: ApiContact = contacts[0] ?? d.primary_address ?? {};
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
          coGstNumber: (d.gstNumber as string|undefined) ?? '', coTin: (d.tin as string|undefined) ?? '',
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
          cpWa:     (pa.cp_whatsapp === 'no' || d.whatsapp === 'No') ? 'no' : 'yes',
          cpCardName: pa.business_card_name ?? '', cpCardUrl: resolveFileUrl(pa.business_card_url),
        });
        setPrimaryMeta({ dbId: typeof pa.id === 'number' ? pa.id : undefined, cardSaved: pa.business_card_url ?? undefined });
        const extra: ApiContact[] = contacts.length ? contacts.slice(1) : (Array.isArray(d.locations) ? d.locations : []);
        setLocations(extra.map(a => contactRowOf(a, 'loc_' + String(a.id))));

        const root = r.data ?? {};
        setKycDocs(Array.isArray(root.documents) ? root.documents : []);
        setKycOwners(Array.isArray(root.owners) ? root.owners : []);
        setGstRows(Array.isArray(root.gst_scrutiny) ? root.gst_scrutiny : []);
        setBanks(Array.isArray(root.bank_accounts) ? root.bank_accounts.map(bankRowOf) : []);

        const hydrated = segRefUploadsOf(root.segment_uploads);
        if (Object.keys(hydrated).length > 0) setSegmentRefUploads(hydrated);
      })
      .catch(err => {
        if (!cancelled) toast.error(`Could not load the ${W.noun}`, apiErrorOf(err).data?.message ?? 'Some details are missing. Close and reopen the form before saving.');
      })
      .finally(() => { if (!cancelled) setHydrating(false); });

    return () => { cancelled = true; };
  }, [open, rec?.db_id]);

  /* The segment document rules load once Stage 2 is reached (or on edit) - a boolean, so moving between
     Stage 1 and Stage 2 afterwards does not reload them. */
  const reachedStage2 = isEdit || stage >= 2 || maxStage >= 2;
  useEffect(() => {
    if (!open || !reachedStage2) return;

    const picked = (form.coSeg ?? []).filter(Boolean);
    if (picked.length === 0) { setSegmentDocs(EMPTY_SEG_DOCS); setSegmentDocsLoading(false); return; }
    const segRows = picked
      .map(v => masters.segments.find(s => String(s.id) === v))
      .filter((r): r is { id:number; name:string } => !!r);
    if (segRows.length === 0) { setSegmentDocs(EMPTY_SEG_DOCS); setSegmentDocsLoading(false); return; }

    let cancelled = false;
    let rulesFailed = false;
    setSegmentDocsLoading(true);
    const custDocType: SegDocType = isDomesticCountry(form.country) ? 'domestic' : 'international';
    Promise.all(
      segRows.map(s =>
        api.get(`/clm/segment-rules/for-segment/${s.id}`, { params: { document_type: custDocType } })
          .then(r => r.data?.data ?? {})
          .catch(() => { rulesFailed = true; return {}; })
      )
    ).then(results => {
      if (cancelled) return;
      if (rulesFailed) toast.error('Required documents not loaded', 'Could not load the document rules for the selected segments, so the required document list may be incomplete. Reopen the form to try again.');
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
    }).finally(() => { if (!cancelled) setSegmentDocsLoading(false); });

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reachedStage2, form.coSeg, form.country, masters.segments]);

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
      // A kit popup on top (Bank / GST / …) closes itself on Escape; the form stays open.
      if (document.querySelector('.mk-pop-ov')) return;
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
        // Required for a customer (server: CustomerForm); optional for a consignee (ConsigneeForm).
        return !C && !f.coType ? 'Select a customer category' : null;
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
        return !C && !f.coClass ? 'Select a classification' : null;   // same split as coType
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
        // Required for every international customer / consignee, in Add and Edit — except a
        // Same-as-Customer consignee, which takes its customer's TIN on the server.
        const t = (f.coTin ?? '').trim();
        if (!t) return (C && sameAs) ? null : 'Tax Identification Number (TIN) is required';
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
        /* Required only when the States master has states for the country (163 of 249 have none, e.g.
           Antarctica or Bahamas); otherwise there is nothing to pick, so it is left empty. */
        if (!f.state && countryHasStates(masters, f.country)) return 'Select a state';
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
      if (msg) return `Address row 1 — ${msg}. Edit it to fix.`;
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
          : `This GST Number is already registered to another ${C ? 'consignee' : 'customer'}. Enter a different one.`;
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
      (segmentDocs[cat] || []).forEach(d => {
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

  const validateField = (k: string, nextForm: PartyFormState) => {
    const msg = stage1FieldRule(k, nextForm);
    setErrors(prev => {
      if (!(k in prev)) return prev;
      const next = { ...prev };
      if (msg) next[k] = msg;
      else delete next[k];
      return next;
    });
  };

  const buildPayload = () => C ? buildConsigneePayload() : buildCustomerPayload();
  /* Consignee API: linked customers + Same-as flag; segment is derived from the customers server-side. */
  const buildConsigneePayload = () => {
    const base = buildCustomerPayload();
    return {
      customer_id:      linkedIds[0] ?? null,
      customer_ids:     linkedIds,
      company_name:     base.company_name,
      legal_name:       base.legal_name || null,
      type:             base.type || null,
      segment:          base.segment || null,
      classification:   base.classification || null,
      risk_level:       base.risk_level || null,
      website:          base.website || null,
      same_as_customer: sameAs,
      gst_number:       base.gst_number,
      tin:              base.tin,
      contacts:         base.contacts,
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
    tin:            domesticOrigin ? null : ((form.coTin ?? '').trim().toUpperCase() || null),
    website:        form.coWeb,
    /* No status: the server sets Active on create and keeps the saved status on edit. */
    /* One flat list, in the order of the Address & Contact Person table (row 1 = the main contact). */
    contacts:       addressRows.map(contactOut),
  });

  /* After a save: give each row its server contact id (by id, else the same email, else the same phone),
     then upload newly picked business cards and remove cleared ones (the card has its own endpoint).
     A Same-as-Customer consignee's cards come from its customer, so they are not sent. */
  const syncContacts = async (dbId: number, saved: unknown) => {
    if (!Array.isArray(saved)) return;
    const key = (s?: string | null) => (s ?? '').trim().toLowerCase();
    const used = new Set<number | undefined>();
    const list = saved as ApiContact[];
    const pick = (r: ContactRow): ApiContact | undefined => {
      const hit = list.find(c => r.dbId && c.id === r.dbId)
        ?? list.find(c => !used.has(c.id) && key(r.cpEmail) && key(c.cp_email) === key(r.cpEmail))
        ?? list.find(c => !used.has(c.id) && key(r.cpContact) && key(c.cp_contact) === key(r.cpContact));
      if (hit) used.add(hit.id);
      return hit;
    };
    const rows = addressRows.map(r => ({ r, c: pick(r) }));
    let cardFailed = false;
    const synced = await Promise.all(rows.map(async ({ r, c }) => {
      if (!c) return r;
      let card = { name: c.business_card_name ?? '', url: c.business_card_url ?? '' };
      if (!(C && sameAs)) {
        const url = `${BASE}/${dbId}/contacts/${c.id}/business-card`;
        try {
          if (r.cardFile) {
            const fd = new FormData(); fd.append('file', r.cardFile);
            const { data } = await api.post(url, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
            card = { name: data?.data?.business_card_name ?? r.cardName ?? '', url: data?.data?.business_card_url ?? '' };
          } else if (r.cardSaved && !r.cardUrl) {
            await api.delete(url);
            card = { name: '', url: '' };
          }
        } catch { cardFailed = true; }
      }
      if (r.cardUrl?.startsWith('blob:') && card.url) { try { URL.revokeObjectURL(r.cardUrl); } catch { /* already gone */ } }
      return { ...r, dbId: c.id as number, cardFile: undefined, cardName: card.name, cardUrl: resolveFileUrl(card.url), cardSaved: card.url || undefined };
    }));
    if (cardFailed) toast.warning('Business card not saved', 'The details were saved, but a business card upload failed. Edit the contact to try again.');
    const [first, ...rest] = hasPrimary ? synced : [undefined, ...synced];
    if (first) {
      setPrimaryMeta({ dbId: first.dbId, cardSaved: first.cardSaved });
      setForm(prev => ({ ...prev, cpCardName: first.cardName ?? '', cpCardUrl: first.cardUrl ?? '' }));
    }
    setLocations(prev => prev.map(l => rest.find(x => x?.id === l.id) ?? l));
  };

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
      if (ADDRESS_TAB_KEYS.has(k)) { if (!addrMsg) addrMsg = `Address row 1 — ${v}`; }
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
            const r = await api.put(`${BASE}/${persistedDbId}`, payload);
            await syncContacts(persistedDbId, r.data?.data?.contacts);
            markSameAsSaved();
          } else {
            const r = await api.post(BASE, payload);
            const newId = r.data?.data?.db_id ?? null;
            finalDbId = newId;
            if (newId) { setSavedDbId(newId); await flushLocalGst(newId); await syncContacts(newId, r.data?.data?.contacts); markSameAsSaved(); }
          }
        } catch (e) {
          if (!confirmDocRemoval && await confirmOrphanDocs(e)) return attempt(true);
          throw e;
        }
      };
      await attempt(false);
      if (persistedDbId) stageMemory.delete(memKeyOf(persistedDbId)!);
      dirtySavedRef.current = false;
      onSaved?.(finalDbId);
      onClose();
    } catch (err) {
      showSaveError(err);
    } finally {
      setSaving(false);
      inFlightRef.current = false;
    }
  };

  /* A failed save: 422 field errors go onto the fields (Stage 1); anything else is a toast. */
  const showSaveError = (err: unknown) => {
    const apiErrors = apiErrorOf(err).data?.errors ?? null;
    if (apiErrors && typeof apiErrors === 'object') {
      const next = formErrorsOf(apiErrors, hasPrimary);
      showStage1Errors(next);
      const known = new Set(['coName', 'coLegal', 'coType', 'coSeg', 'coClass', 'coRisk', 'coWeb', 'coGstNumber', 'coTin', ...ADDRESS_TAB_KEYS]);
      if (!Object.keys(next).some(k => known.has(k) || k.startsWith('locations.') || k === 'addresses')) {
        toast.error('Save failed', apiErrorOf(err).data?.message ?? 'Please try again.');
      }
    } else {
      toast.error('Save failed', apiErrorOf(err).data?.message ?? 'Please try again.');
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
            const r = await api.put(`${BASE}/${persistedDbId}`, payload);
            await syncContacts(persistedDbId, r.data?.data?.contacts);
            markSameAsSaved();
            dirtySavedRef.current = true;
            return persistedDbId;
          }
          const r = await api.post(BASE, payload);
          const newId = r.data?.data?.db_id ?? null;
          if (newId) { setSavedDbId(newId); await flushLocalGst(newId); await syncContacts(newId, r.data?.data?.contacts); markSameAsSaved(); }
          dirtySavedRef.current = true;
          return newId;
        } catch (e) {
          if (!confirmDocRemoval && await confirmOrphanDocs(e)) return attempt(true);
          throw e;
        }
      };
      return await attempt(false);
    } catch (err) {
      showSaveError(err);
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
      /* First arrival on Stage 2: show the table skeleton from the very first frame (the rules effect
         only starts after this render), so an empty table never flashes before it. */
      if (!reachedStage2 && (form.coSeg ?? []).some(Boolean)) setSegmentDocsLoading(true);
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
     document tab, and it saves straight away (submitCustomer) instead of stepping to the next tab;
     the tabs are switched from the tab strip. */
  const updateNow = isEdit && stage === 2;
  const nextLabel = updateNow
    ? `Update ${W.Noun}`
    : onFinalTab
      ? `Submit ${W.Noun}`
      : isEdit ? 'Update & Next' : 'Save & Next';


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
  if (C && !isEdit && !primaryCustId && preselectedCustomerId && !preselectedCustomerDbId) {
    return createPortal((<><style>{SCOPED_CSS}</style><div className="acm-och-ov acm-wait"><span className="acm-wait__spin" /></div></>), document.body);
  }
  /* Consignee — step 1: choose the customers this consignee is mapped to (not when Map Consignee named the customer). */
  if (C && !isEdit && !primaryCustId && !preselectedCustomerDbId) {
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

  /* Once a save has stored Same as Customer, the server holds its source: the header button locks. */
  const markSameAsSaved = () => { if (C && sameAs) setSameAsOwn(primaryCustId ?? null); };
  const sameAsLocked = C && sameAs && sameAsOwn != null;

  /* Same as Customer — copy the chosen linked customer's details, segments, addresses and contacts. Documents and
     cards are not copied: the server serves the customer's own files for a Same-as consignee. */
  const applySameAs = async (custId: number) => {
    setSameAsBusy(true);
    try {
      const r = await api.get(`/customers/${custId}`);
      const d = r.data?.data ?? {};
      const contacts: ApiContact[] = Array.isArray(d.contacts) ? d.contacts : [];
      const pa: ApiContact = contacts[0] ?? d.primary_address ?? {};
      setForm(prev => ({
        ...prev,
        coName: d.company ?? '', coLegal: d.legalName ?? d.company ?? '', coWeb: d.website ?? '', coType: d.type ?? '',
        coSeg: Array.isArray(d.segment_ids) ? d.segment_ids.map(String) : prev.coSeg,
        coClass: d.classification ?? '', coRisk: d.riskLevel ?? '',
        coGstNumber: domesticOrigin ? (d.gstNumber ?? '') : '', coTin: domesticOrigin ? '' : (d.tin ?? prev.coTin),
        addrType: pa.type || DEFAULT_ADDRESS_TYPE, addr: pa.address_line ?? '', country: pa.country ?? prev.country, state: pa.state ?? '',
        stateCode: pa.state_code ?? '', city: pa.city ?? '', pin: pa.pin ?? '',
        cpName: pa.cp_name ?? '', cpDesig: pa.cp_designation ?? '', cpTel: pa.cp_contact ?? '', cpEmail: pa.cp_email ?? '',
        cpWa: pa.cp_whatsapp === 'no' ? 'no' : 'yes',
        cpCardName: pa.business_card_name ?? '', cpCardUrl: resolveFileUrl(pa.business_card_url),
      }));
      /* The customer's contacts become new rows of this consignee: no ids. Their cards are shown read-only
         (not saved by this form: the server copies them on save), so cardSaved stays unset. */
      const extra: ApiContact[] = contacts.length ? contacts.slice(1) : (Array.isArray(d.locations) ? d.locations : []);
      setPrimaryMeta({});
      setLocations(extra.map(a => ({ ...contactRowOf(a, newId('loc')), dbId: undefined, cardSaved: undefined })));
      // the source becomes the primary customer (the server keys the Same-as rule on it)
      const others = linkedIds.filter(x => x !== custId);
      setPrimaryCustId(custId); setExtraCustIds(others);
      setSameAs(true); setErrors({}); setStage(1); setConsPop(null);
      toast.success('Consignee filled with customer details', d.company ?? '');
    } catch (err) {
      toast.error('Could not load the customer', apiErrorOf(err).data?.message ?? 'Please try again.');
    } finally { setSameAsBusy(false); }
  };

  /* Address & Contact Person list — row 1 is the primary address (the first entry of contacts[]). */
  const primaryRow: ContactRow = {
    id: PRIMARY_ID, type: form.addrType, line: form.addr, country: form.country, state: form.state, city: form.city, pin: form.pin,
    cpName: form.cpName, cpDesignation: form.cpDesig, cpContact: form.cpTel, cpEmail: form.cpEmail, cpWhatsapp: form.cpWa,
    cardName: form.cpCardName, cardUrl: form.cpCardUrl, ...primaryMeta,
  };
  const addressRows: ContactRow[] = hasPrimary ? [primaryRow, ...locations] : [...locations];
  const writePrimary = (rec: Omit<ContactRow, 'id'>) => {
    setPrimaryMeta({ dbId: rec.dbId, cardFile: rec.cardFile, cardSaved: rec.cardSaved });
    setForm(prev => ({
      ...prev,
      addrType: rec.type, addr: rec.line, country: rec.country, state: rec.state,
      stateCode: isDomesticCountry(rec.country) ? (masters.stateCodes.find(sc => sc.stateName === rec.state)?.code ?? '') : '',
      city: rec.city, pin: rec.pin,
      cpName: rec.cpName, cpDesig: rec.cpDesignation, cpTel: rec.cpContact, cpEmail: rec.cpEmail, cpWa: rec.cpWhatsapp,
      cpCardName: rec.cardName ?? '', cpCardUrl: rec.cardUrl ?? '',
    }));
  };
  const clearAddrError = () => setErrors(e => { if (!e.addresses) return e; const n = { ...e }; delete n.addresses; return n; });

  return createPortal((
    <PartyNameCtx.Provider value={form.coName || rec?.company || ''}>
    <div className={`acm-root${settled ? ' acm-root--settled' : ''}`}>
      <style>{ACM_SHELL_CSS}</style>
      <style>{SCOPED_CSS}</style>
      <style>{CLM_CSS}</style>
      <div className={`acm-card${stage === 1 ? ' is-fit' : ''}`} ref={cardRef}>

        <MasterPopupHeader form icon={C ? ICON_CONSIGNEE : ICON_ADD_PARTY} onClose={handleClose}
          title={isEdit ? `Edit ${W.Noun} — ${rec!.id || rec!.company}` : `Add ${W.Noun}`}
          sub={isEdit
            ? (C ? 'Review, update, and modify this consignee profile, delivery addresses, contacts, linked customers and compliance details.'
              : 'Review, update, and modify this customer profile, addresses, contacts, and compliance details.')
            : C ? 'Capture, verify, and onboard consignees with complete compliance and delivery readiness.' : 'Capture, verify, and onboard customers with complete compliance and sales readiness.'}
          actions={C ? (<>
            <button type="button" className={`acm-hd-btn${sameAs ? ' is-on' : ''}`} disabled={sameAsLocked} onClick={() => setConsPop('same')}
              title={sameAsLocked ? 'Same as Customer is saved for this consignee and cannot be changed' : "Copy a linked customer's details into this consignee"}>
              {lcIc(sameAsLocked ? LC_I.lock : LC_I.copy, 14)}<span>Same as Customer</span>
            </button>
            <button type="button" className="acm-hd-btn" onClick={() => setConsPop('linked')} title="View and manage customers linked to this consignee">
              {lcIc(LC_I.users, 14)}<span>Linked Customers</span><b className="acm-hd-cnt">{linkedIds.length}</b>
            </button>
          </>) : undefined} />

        {showShimmer && <div className="acm-top-progress" role="progressbar" aria-label="Loading"><span /></div>}

        {showShimmer
          ? <StepperShimmer />
          : <Stepper stage={stage} maxStage={maxStage} onGoto={gotoStage} complete={stageComplete} />}


        <div className={`acm-body${bodyScrolled ? ' is-scrolled' : ''}${stage === 2 && historyOpen ? ' is-hist' : ''}`} onScroll={e => setBodyScrolled(e.currentTarget.scrollTop > 0)}>
          {/* Inside the scrolling body, so opening it pushes the KYC tabs and table down
              (scroll to reach them) instead of squeezing them into the space left below it.
              Summary bar + Stage 2 tabs share one sticky block, so both stay in view while the form scrolls. */}
          <div className={`acm-pin${stage === 2 && !showShimmer && !historyOpen ? ' is-pinned' : ''}`}>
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
          {stage === 2 && !showShimmer && <KycTabRail tabs={kycTabs} sub={effSub} setSub={(s) => { setKycSub(s); setKycSearch(''); }} />}
          </div>
          {stage === 1 && showShimmer && <Stage1FormShimmer />}
          {stage === 1 && !showShimmer && (<>
            <Stage1Identification domestic={domesticOrigin} isEdit={isEdit} onQuickAdd={openQuickAdd} quickAddLoading={quickAddLoading} form={form} setF={setF} masters={masters} errors={errors} currentCustomerId={savedDbId ?? rec?.db_id ?? null} mirror={C && sameAs} unruledSegments={segRulesLoaded ? masters.segments.filter(s => !ruledSegCodes.has(s.code ?? '')).map(s => String(s.id)) : []} clearErr={(k) => setErrors(e => { if (!e[k]) return e; const n = { ...e }; delete n[k]; return n; })} validateField={validateField} segTypesById={segTypesById} onGstGate={reportGstGate} guardSegmentRemove={(prev, vs) => {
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
              {effSub === 'bank'
                ? <BankDetailsPanel domestic={domesticOrigin} customerName={form.coName || `this ${W.noun}`} rows={banks} setRows={setBanks}
                    endpoint={(rec?.db_id ?? savedDbId) ? `${BASE}/${rec?.db_id ?? savedDbId}/bank-accounts` : null} />
                : <GstScrutinyPanel rows={gstRows} onAdd={addGstRow} onDelete={deleteGstRow} defaultGstNumber={form.coGstNumber} customerName={form.coName || `this ${W.noun}`} />}
            </div>
          )}
          {stage === 2 && !showShimmer && effSub !== 'bank' && effSub !== 'gst' && (
            <Stage2KYC
              sub={effSub}
              page={kycPage} setPage={(s, p) => setKycPage(prev => ({ ...prev, [s]: p }))}
              search={kycSearch} setSearch={setKycSearch}
              docs={kycDocs}
              owners={kycOwners}
              loading={segmentDocsLoading}
              segmentDocs={segmentDocs}
              segmentRefUploads={segmentRefUploads}
              setSegmentRefUploads={setSegmentRefUploads}
              persistSegmentRefUpload={persistSegmentRefUpload}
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

        <MasterPopupFooter start={<MasterPopupNote>Fields marked with <MasterRequiredMark /> are required</MasterPopupNote>}>
          {!atStart && (
            <MasterPopupButton onClick={goPrev}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
              Previous
            </MasterPopupButton>
          )}
            <MasterPopupButton primary onClick={updateNow ? submitCustomer : goNext} disabled={saving}
              style={saving ? { cursor: 'wait' } : undefined}>
              {saving ? (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" className="acm-cust-spin">
                  <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v13a2 2 0 0 1-2 2z" />
                  <polyline points="17 21 17 13 7 13 7 21" />
                  <polyline points="7 3 7 8 15 8" />
                </svg>
              )}
              {saving ? 'Saving…' : nextLabel}
              {!saving && /next/i.test(nextLabel) && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6"/></svg>}
            </MasterPopupButton>
        </MasterPopupFooter>

        {saving && (
          <div className="acm-save-lock" aria-busy="true" />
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
            cardReadOnly={C && sameAs}
            /* Consignee main contact: its email must be unique (the same rules as the save), so it is
               checked when the popup saves instead of only on Save & Next. Same-as copies are exempt. */
            checkEmail={C && !sameAs && isPrimary ? async (email) => {
              const r = await api.get<{ data?: { available?: boolean; message?: string | null } }>('/consignees/email-available', {
                params: { email, ...((rec?.db_id ?? savedDbId) ? { ignore_id: rec?.db_id ?? savedDbId } : {}) },
              });
              return r.data?.data?.available === false ? (r.data.data.message || 'This email is already in use.') : null;
            } : undefined}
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
          ? 'This removes the first address and its contact person; the next address in the list moves up to row 1.'
          : 'This will remove the address and its contact person from this customer. The action cannot be undone.'}
        loading={delLocBusy}
        onClose={() => { if (!delLocBusy) setDelModal({ open:false, id:null }); }}
        onConfirm={() => {
          if (delLocBusy) return;
          const id = delModal.id;
          if (id === PRIMARY_ID && mapLeadLocked) {
            setDelModal({ open:false, id:null });
            toast.warning('Address row 1 is locked', 'This customer is already mapped to a lead, so its first address cannot be removed — edit it instead.');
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
          } catch (err) {
            toast.error('Delete failed', apiErrorOf(err).data?.message ?? 'Please try again.');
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
          onTurnOff={() => {
            setSameAs(false); setConsPop(null);
            /* Cards shown only because they were the customer's (never saved on this consignee) go away. */
            if (!primaryMeta.cardSaved) setForm(prev => ({ ...prev, cpCardName: '', cpCardUrl: '' }));
            setLocations(prev => prev.map(l => (l.cardSaved ? l : { ...l, cardName: '', cardUrl: '' })));
            toast.info('Same as Customer turned off', 'The copied details stay in the form and can be edited.'); }}
          onManage={() => setConsPop('linked')}
          onClose={() => setConsPop(null)}
        />
      )}
      {segAdd && (
        <Suspense fallback={null}>
          <SegmentModal existing={null} nextCode={segAdd.nextCode} existingSegments={segAdd.segments}
            onClose={() => setSegAdd(null)} onSave={saveSegment} />
        </Suspense>
      )}
      {quickAdd && quickAdd !== 'segment' && (
        <Suspense fallback={null}>
          <MasterQuickAdd slug={QUICK_ADD_MASTER[quickAdd].slug} zIndex={QUICK_ADD_Z} className="acm-qadd" onClose={() => setQuickAdd(null)} onSaved={masterAdded} />
        </Suspense>
      )}
    </div>
    </PartyNameCtx.Provider>
  ), document.body);
}


function Stepper({ stage, maxStage, onGoto, complete }: { stage: Stage; maxStage: Stage; onGoto: (s: Stage) => void; complete: [boolean, boolean, boolean] }) {
  const W = usePartyWords();
  const steps = [
    /* Figma: a building for the legal identity stage. */
    { n:1 as Stage, title:`${W.Noun} Legal Identity`, sub:'Company, GST, PAN & contact',
      icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="2" width="16" height="20" rx="2"/><line x1="9" y1="6" x2="9.01" y2="6"/><line x1="15" y1="6" x2="15.01" y2="6"/><line x1="9" y1="10" x2="9.01" y2="10"/><line x1="15" y1="10" x2="15.01" y2="10"/><line x1="9" y1="14" x2="9.01" y2="14"/><line x1="15" y1="14" x2="15.01" y2="14"/><path d="M10 22v-4h4v4"/></svg> },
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

