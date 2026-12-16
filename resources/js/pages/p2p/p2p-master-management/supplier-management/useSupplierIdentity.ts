/* Supplier Identity: the form's field errors, the Identity / Address checks, the Supplier Segment
 * add / remove rules (checkSegmentChange), and the Identity save (POST /vendors/step/identity).
 * The form's values stay in AddVendorModal and come in as one object. */
import { useState } from 'react';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import type { SegDocType } from '../../../../hooks/useRuledSegments';
import { validateGstin, validateTin, validateWebsite } from '../../../../utils/fieldValidators';
import { squashType } from './supplier-map-kit';
import { apiFieldErrors, type FieldErrs } from './supplier-wizard-ui';

/** The Identity and Address fields, as the form holds them. */
export type IdentityForm = {
  companyName: string; legalName: string; website: string;
  gstApplicable: string; gstNumber: string;
  vendorType: string; pickedTypes: string[]; riskLevel: string; vendorBehaviour: string;
  segment: string[]; supplierCategory: string;
  registeredOffice: string; country: string; state: string; stateCode: string;
  city: string; pincode: string; googleLocation: string;
};

/** What the checks need besides the fields. */
export type IdentityCheckCtx = {
  docType: SegDocType;
  segRulesLoaded: boolean;
  segTypesById: Map<string, Set<SegDocType>>;
  segText: (id: string) => string;
  stateName: string;
  mapsLinkOk: boolean;
  pinError: (raw: string) => string;
};

/* API field -> form field. */
const IDENTITY_ERR_KEYS: Record<string, string> = {
  company_name: 'companyName', legal_name: 'legalName', website: 'website',
  vendor_type: 'vendorType', vendor_type_id: 'vendorType', vendor_type_ids: 'vendorType',
  segment_id: 'segment', segment_ids: 'segment', risk_level_id: 'riskLevel',
  vendor_behaviour: 'vendorBehaviour', vendor_behaviour_id: 'vendorBehaviour',
  gst_number: 'gstNumber', 'address.state_code': 'gstNumber', 'address.address_line': 'registeredOffice',
  'address.country_id': 'country', 'address.state_id': 'state', 'address.city': 'city', 'address.pincode': 'pincode', 'address.google_location': 'googleLocation',
  'primary_address.pincode': 'pincode',
};

const scrollToFirstError = () => setTimeout(() => {
  document.querySelector('.mk-f.has-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}, 50);

/** The form's field errors: set, clear one, and flag a batch with a toast that names the fields. */
export function useSupplierFieldErrors(isInternational: boolean) {
  const toast = useToast();
  const [fieldErrors, setFieldErrors] = useState<FieldErrs>({});
  const labels: Record<string, string> = {
    companyName: 'Company Name', legalName: 'Legal Name', website: 'Company Website',
    gstNumber: isInternational ? 'Tax Identification Number (TIN)' : 'GST Number',
    gstApplicable: 'GST Applicable',
    vendorType: 'Supplier Type', riskLevel: 'Risk Level', vendorBehaviour: 'Supplier Behaviour',
    segment: 'Supplier Segment', complianceBehaviour: 'Compliance Behaviour',
    registeredOffice: 'Registered Office Address', country: 'Country', state: 'State',
    stateCode: 'State Code', city: 'City', contactName: 'Contact Person Name',
    designation: 'Designation', contactNo: 'Contact No', email: 'Email', pincode: 'PIN / ZIP Code',
    googleLocation: 'Google Location',
  };

  const clearFieldError = (k: string) => {
    setFieldErrors(prev => {
      if (!prev[k]) return prev;
      const next = { ...prev };
      delete next[k];
      return next;
    });
  };

  const flagErrors = (errs: FieldErrs) => {
    setFieldErrors(prev => ({ ...prev, ...errs }));
    const keys = Object.keys(errs);
    const isRequiredMsg = (m: string) => /\bis required$/i.test((m ?? '').trim());
    if (keys.length > 0 && keys.every(k => isRequiredMsg(errs[k]))) {
      toast.error('Missing required fields', `Please check: ${keys.map(k => labels[k] ?? k).join(', ')}`);
    } else {
      const lines = keys.map(k => {
        const label = labels[k] ?? k;
        const msg = (errs[k] ?? '').trim() || `${label} is invalid`;
        return msg.toLowerCase().startsWith(label.toLowerCase()) ? msg : `${label}: ${msg}`;
      });
      toast.error(keys.length === 1 ? 'Invalid value' : 'Please fix these fields', lines.join(' · '));
    }
    scrollToFirstError();
  };

  /** A server's field errors: on their fields, no toast of their own. */
  const showServerErrors = (errs: FieldErrs) => {
    if (!Object.keys(errs).length) return;
    setFieldErrors(prev => ({ ...prev, ...errs }));
    scrollToFirstError();
  };

  return { fieldErrors, setFieldErrors, clearFieldError, flagErrors, showServerErrors };
}

/** The Address tab's own checks (also part of the Identity save). */
export function validateAddress(f: IdentityForm, ctx: IdentityCheckCtx): FieldErrs {
  const errs: FieldErrs = {};
  if (!f.registeredOffice.trim()) errs.registeredOffice = 'Registered Office Address is required';
  if (!f.country) errs.country = 'Country is required';
  if (f.googleLocation.trim() && !ctx.mapsLinkOk) errs.googleLocation = 'Enter a full link starting with https://';
  if (!f.state) errs.state = 'State is required';
  // The GST state code comes from the State (it is not shown); a State without one cannot be saved.
  if (ctx.docType === 'domestic' && f.state && !/^\d{1,2}$/.test(f.stateCode.trim())) {
    errs.state = 'This State has no GST state code set up — pick another State or ask an admin to add it';
  }
  if (!f.city.trim()) errs.city = 'City is required';
  const pin = ctx.pinError(f.pincode);
  if (pin) errs.pincode = pin;
  return errs;
}

function validateIdentity(f: IdentityForm, ctx: IdentityCheckCtx): FieldErrs {
  const errs: FieldErrs = {};
  const isInternational = ctx.docType === 'international';
  if (!f.companyName.trim()) errs.companyName = 'Company Name is required';
  if (!f.legalName.trim()) errs.legalName = 'Company Legal Name is required';
  if (!f.vendorType) errs.vendorType = 'Supplier Type is required';
  if (!f.riskLevel) errs.riskLevel = 'Risk Level is required';
  if (!f.vendorBehaviour) errs.vendorBehaviour = 'Supplier Behaviour is required';
  if (!Array.isArray(f.segment) || f.segment.length === 0) {
    errs.segment = 'Select at least one supplier segment';
  } else if (ctx.segRulesLoaded && f.country) {
    const label = isInternational ? 'International' : 'Domestic';
    const mismatched = f.segment.filter(id => {
      const t = ctx.segTypesById.get(String(id));
      return t && t.size > 0 && !t.has(ctx.docType);
    });
    if (mismatched.length) {
      errs.segment = `${mismatched.map(ctx.segText).join(', ')} ${mismatched.length > 1 ? 'have' : 'has'} no ${label} rule — this is a ${label} supplier, so the segment's document type must match.`;
    }
  }
  if (f.website) { const e = validateWebsite(f.website); if (e) errs.website = e; }
  if (isInternational) {
    if (!f.gstNumber.trim()) errs.gstNumber = 'Tax Identification Number (TIN) is required';
    else { const e = validateTin(f.gstNumber); if (e) errs.gstNumber = e; }
  }
  if (f.gstApplicable === 'Yes') {
    if (!f.gstNumber.trim()) errs.gstNumber = 'GST Number is required';
    else { const e = validateGstin(f.gstNumber); if (e) errs.gstNumber = e; }
    if (!errs.gstNumber && f.gstNumber.trim() && f.stateCode.trim()) {
      const expected = f.stateCode.trim().padStart(2, '0');
      if (f.gstNumber.trim().slice(0, 2) !== expected) {
        errs.gstNumber = ctx.stateName
          ? `GST Number must start with ${expected}, the state code of ${ctx.stateName}.`
          : `GST Number must start with the state code ${expected}.`;
      }
    }
  }
  return { ...errs, ...validateAddress(f, ctx) };
}

/** What the Supplier Segment picker may add or remove (from the DCP rules and the supplier's Edit locks). */
export type SegmentRules = {
  /** No country yet = no Domestic / International check. */
  country: string;
  docType: SegDocType;
  segTypesById: Map<string, Set<SegDocType>>;
  segText: (id: string) => string;
  /** Segments used on a deal; reasons: 'spi' (Supplier Invoice), 'product' (mapped product), else a Purchase Order. */
  lockedSegments: string[];
  lockedSegmentReasons: Record<string, string>;
  /** Segment id -> its required document keys, and the keys this supplier has uploaded. */
  segReqKeys: Record<string, string[]>;
  uploadedKeys: string[];
};

/**
 * The picker's new value, checked: a segment without a rule for this supplier's origin is not added, and a
 * segment in use (deal or uploaded document) is not removed. Returns the allowed value and why the rest
 * were refused (one message per reason, for a toast each).
 */
export function checkSegmentChange(current: string[], next: string[], r: SegmentRules): { value: string[]; refused: { title: string; text: string }[] } {
  const refused: { title: string; text: string }[] = [];
  let value = next;

  const added = value.filter(s => !current.includes(s));
  const wrongOrigin = r.country ? added.filter(s => {
    const t = r.segTypesById.get(String(s));
    return t && t.size > 0 && !t.has(r.docType);
  }) : [];
  if (wrongOrigin.length) {
    const label = r.docType === 'domestic' ? 'Domestic' : 'International';
    refused.push({
      title: 'Segment not allowed',
      text: `${wrongOrigin.map(r.segText).join(', ')} has no ${label} rule — this is a ${label} supplier. Add the ${label} rule in the Document Control Panel first.`,
    });
    value = value.filter(s => !wrongOrigin.includes(s));
  }

  const removed = current.filter(s => !value.includes(s));
  if (removed.length) {
    const onDeal = removed.filter(s => r.lockedSegments.includes(s));
    const uploaded = new Set(r.uploadedKeys);
    const hasDocs = removed.filter(s => !onDeal.includes(s) && (r.segReqKeys[String(s)] ?? []).some(k => uploaded.has(k)));
    const reasonOf = (s: string) => r.lockedSegmentReasons[String(s)] ?? '';
    const onPo = onDeal.filter(s => !['spi', 'product'].includes(reasonOf(s))).map(r.segText);
    const onSpi = onDeal.filter(s => reasonOf(s) === 'spi').map(r.segText);
    const onProduct = onDeal.filter(s => reasonOf(s) === 'product').map(r.segText);
    if (onPo.length) refused.push({ title: 'Cannot remove segment', text: `${onPo.join(', ')} — used on a Purchase Order.` });
    if (onSpi.length) refused.push({ title: 'Cannot remove segment', text: `${onSpi.join(', ')} — used on a Supplier Invoice.` });
    if (onProduct.length) refused.push({ title: 'Cannot remove segment', text: `${onProduct.join(', ')} — has a mapped product. Unmap it first.` });
    if (hasDocs.length) refused.push({ title: 'Cannot remove segment', text: `${hasDocs.map(r.segText).join(', ')} — has uploaded documents. Delete them in KYC / Due Diligence first.` });
    const kept = [...onDeal, ...hasDocs];
    if (kept.length) value = [...value, ...kept.filter(s => !value.includes(s))];
  }
  return { value, refused };
}

const supplierTypeId = (name: string, opts: { value: string; label: string }[]) => {
  const hit = opts.find(o => o.label === name) ?? opts.find(o => squashType(o.label) === squashType(name));
  const id = hit ? Number(hit.value) : NaN;
  return Number.isFinite(id) && id > 0 ? id : null;
};

function identityPayload(f: IdentityForm, vendorId: number | null, isInternational: boolean, typeOpts: { value: string; label: string }[]) {
  /* Every picked type as vendor_type_ids[]; the first also as vendor_type_id (the API's primary type). */
  const typeIds = f.pickedTypes.map(t => supplierTypeId(t, typeOpts)).filter((id): id is number => id !== null);
  return {
    id: vendorId,
    company_name: f.companyName,
    legal_name: f.legalName || null,
    website: f.website || null,
    gst_applicable: f.gstApplicable,
    gst_number: (isInternational || f.gstApplicable === 'Yes') ? (f.gstNumber.trim() || null) : null,
    ...(typeIds.length
      ? { vendor_type_ids: typeIds, vendor_type_id: typeIds[0], vendor_type: null }
      : { vendor_type: f.vendorType || null }),
    risk_level_id: f.riskLevel ? Number(f.riskLevel) : null,
    vendor_behaviour: f.vendorBehaviour || null,
    segment_id: f.segment[0] ? Number(f.segment[0]) : null,
    segment_ids: f.segment.map(Number),
    supplier_category: f.supplierCategory || 'general',
    address: {
      address_line: f.registeredOffice || null,
      country_id: f.country ? Number(f.country) : null,
      state_id: f.state ? Number(f.state) : null,
      state_code: f.stateCode || null,
      city: f.city || null,
      pincode: f.pincode || null,
      google_location: f.googleLocation.trim() || null,
    },
  };
}

/** A failed Identity save: the server message, field errors and the 409 removed-segment details. */
type IdentityApiError = {
  response?: {
    status?: number;
    data?: {
      message?: string;
      requires_doc_confirmation?: boolean;
      orphan_documents?: Array<{ name: string; category?: string }>;
    };
  };
};

export function useSupplierIdentity(opts: {
  form: IdentityForm;
  ctx: IdentityCheckCtx;
  vendorId: number | null;
  vendorTypeOpts: { value: string; label: string }[];
  setSaving: (v: boolean) => void;
  errors: Pick<ReturnType<typeof useSupplierFieldErrors>, 'setFieldErrors' | 'flagErrors' | 'showServerErrors'>;
  /** After a save: the supplier's id and code (a new supplier gets both). */
  onSaved: (id: number | null, code: string | null) => void;
  /** The server refused to drop a segment that has documents: put the segments back. */
  onSegmentRefused: () => void;
}) {
  const { form, ctx, vendorId, vendorTypeOpts, setSaving, errors, onSaved, onSegmentRefused } = opts;
  const toast = useToast();

  const saveIdentity = async (): Promise<boolean> => {
    const errs = validateIdentity(form, ctx);
    if (Object.keys(errs).length) { errors.flagErrors(errs); return false; }

    setSaving(true);
    try {
      const res = await api.post<{ data: { id: number; vendor_code?: unknown } }>(
        '/vendors/step/identity',
        identityPayload(form, vendorId, ctx.docType === 'international', vendorTypeOpts),
      );
      const code = res.data?.data?.vendor_code;
      onSaved(res.data?.data?.id ?? vendorId, typeof code === 'string' && code ? code : null);
      errors.setFieldErrors({});
      toast.success('Identity saved', 'Supplier identity details captured');
      return true;
    } catch (err: unknown) {
      const d = (err as IdentityApiError)?.response?.data;
      if ((err as IdentityApiError)?.response?.status === 409 && d?.requires_doc_confirmation) {
        const docs = d.orphan_documents ?? [];
        const list = docs.map(x => `${x.name}${x.category ? ` (${x.category})` : ''}`).join(', ');
        const many = docs.length > 1;
        toast.error(
          'Cannot remove segment',
          `${many ? 'Documents are' : 'A document is'} uploaded against ${many ? 'segments' : 'a segment'} you removed${list ? `: ${list}` : ''}. Delete ${many ? 'them' : 'it'} in KYC / Due Diligence first, then remove the segment.`,
        );
        onSegmentRefused();
        return false;
      }
      /* Each server error goes on its field; the toast carries the message too. */
      errors.showServerErrors(apiFieldErrors(err, IDENTITY_ERR_KEYS));
      toast.error('Save failed', d?.message || 'Could not save supplier identity');
      return false;
    } finally {
      setSaving(false);
    }
  };

  return { saveIdentity };
}
