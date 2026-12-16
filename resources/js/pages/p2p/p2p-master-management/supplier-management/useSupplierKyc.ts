/* Supplier form, Stage 2 (Standard Documentation): the five tables, their saves and the Edit fill.
   The screen is the shared Customer pieces (KycTabRail, KycDocCard, BankDetailsPanel, GstScrutinyPanel);
   this hook is the Supplier side of them, on the Supplier APIs. */
import { useEffect, useMemo, useState } from 'react';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import { useConfirm } from '../../../../contexts/ConfirmContext';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import type { DocSubTab, KycSubTab } from '../../../sales/core-masters/customer/partyFormKit';
import { KYC_TAB_META, STAGE2_TAB_LABEL } from '../../../sales/core-masters/customer/PartyStage2Kyc';
import type {
  BankDraft, BankErrs, BankField, BankRow as PartyBankRow, GstDraft, GstErrs, GstRow,
} from '../../../sales/core-masters/customer/PartyGstBankPanels';
import {
  toGstStatus, type BankRow, type DueDiligenceRow, type GstScrutinyRow, type OwnerKycRow, type TradeLicenseRow,
} from './SupplierKycTables';
import { validateVendorUpload } from './SegmentDocUploadPopup';
import { apiFieldErrors } from './supplier-wizard-ui';

export type KycTab = 'company' | 'owner' | 'license' | 'bank' | 'gst';
export const KYC_TAB_ORDER: KycTab[] = ['company', 'owner', 'license', 'bank', 'gst'];
/* Supplier tab keys -> the shared Stage 2 keys (KycTabRail, KycDocCard) and segment document categories. */
export const KYC_SUB: Record<KycTab, KycSubTab> = { company: 'company-dd', owner: 'owner-kyc', license: 'trade-licence', bank: 'bank', gst: 'gst' };
export const KYC_TAB_OF = Object.fromEntries(Object.entries(KYC_SUB).map(([k, v]) => [v, k])) as Record<KycSubTab, KycTab>;
export const KYC_CAT = { company: 'dd', owner: 'kyc', license: 'tl' } as const;

/* GET /vendors/{id}/gst-scrutiny meta: is the latest scrutiny inside the 3-month window? */
type GstScrutinyMeta = { is_fresh?: boolean; freshness_note?: string | null; count?: number };

/* The Stage 2 part of GET /vendors/{id}. */
type ApiFile = { attachment_path?: string | null; attachment_url?: string | null };
type ApiDd = ApiFile & { id: number; code?: string | null; document_name?: string | null; issuing_authority?: string | null; expiry?: string | null; mandatory?: boolean };
type ApiOwner = ApiFile & { id: number; code?: string | null; document_name?: string | null; issuing_authority?: string | null; document_number?: string | null; issue_date?: string | null; expiry?: string | null; status?: string | null };
type ApiTl = ApiFile & { id: number; code?: string | null; license_type_id?: number | null; license_type_name?: string | null; license_number?: string | null; issuing_authority?: string | null; issue_date?: string | null; expiry_date?: string | null };
type ApiBank = { id: number; bank_name?: string | null; branch_name?: string | null; account_number?: string | null; ifsc?: string | null; branch_address?: string | null; cheque_path?: string | null; cheque_url?: string | null };
type ApiGst = { id: number; gst_number?: string | null; status?: string | null; scrutiny_date?: string | null; last_filing_date?: string | null; prev_non_gst_2a_invoice?: string | null; red_flags?: string | null };
export type SupplierKycApi = {
  due_diligence?: ApiDd[];
  owner_kyc?: ApiOwner[];
  trade_licenses?: ApiTl[];
  bank_accounts?: ApiBank[];
  gst_scrutiny?: ApiGst[];
};

/* 422 keys of the bank / GST APIs -> the shared editors' fields. */
const BANK_ERR_KEYS: Record<string, BankField> = {
  bank_name: 'bankName', branch_name: 'branch', account_number: 'account',
  ifsc: 'code', swift_code: 'code', branch_address: 'address', cheque: 'proof',
};
const GST_ERR_KEYS: Record<string, string> = {
  gst_number: 'gstNumber', last_filing_date: 'lastFilingDate', prev_non_gst_2a_invoice: 'prevNonGst2aInvoice', red_flags: 'redFlags',
};

/** The file name of a stored path ("…/123__cheque.pdf" -> "cheque.pdf"). */
export const storedFileName = (p?: string | null): string => {
  if (!p) return '';
  const last = String(p).split('/').pop() ?? '';
  const sep = last.indexOf('__');
  return sep >= 0 ? last.slice(sep + 2) : last;
};
const apiMessage = (err: unknown, fallback: string) =>
  (err as { response?: { data?: { message?: string } } })?.response?.data?.message || fallback;

const toBankRow = (b: ApiBank): BankRow => ({
  id: String(b.id),
  bankName: b.bank_name ?? '', branchName: b.branch_name ?? '',
  accountNumber: b.account_number ?? '', ifsc: b.ifsc ?? '',
  branchAddress: b.branch_address ?? '',
  chequeFile: null, chequeFileName: storedFileName(b.cheque_path),
  existingPath: b.cheque_path ?? undefined, existingUrl: b.cheque_url ?? undefined,
});
const toGstRow = (g: ApiGst, fallbackDate = ''): GstScrutinyRow => ({
  id: String(g.id),
  gstNumber: g.gst_number ?? '',
  status: toGstStatus(g.status),
  scrutinyDate: g.scrutiny_date ?? fallbackDate,
  lastFilingDate: g.last_filing_date ?? '',
  prevNonGst2aInvoice: g.prev_non_gst_2a_invoice ?? '',
  redFlags: g.red_flags ?? '',
});
const fileOf = (r: ApiFile) => ({
  file: null, fileName: storedFileName(r.attachment_path),
  existingPath: r.attachment_path ?? undefined, existingUrl: r.attachment_url ?? undefined,
});

/* Remove confirms for the three document tables; the row goes for good on the Stage 2 save. */
const REMOVE_TEXT = {
  dd: ['Remove Due Diligence Document?', 'This due-diligence document will be removed from this supplier. It is deleted for good once you save.'],
  owner: ['Remove Owner KYC Document?', 'This KYC document will be removed from this supplier. It is deleted for good once you save.'],
  license: ['Remove Trade License?', 'This trade license will be removed from this supplier. It is deleted for good once you save.'],
} as const;

export function useSupplierKyc(opts: {
  vendorId: number | null;
  kycTab: KycTab;
  gstApplicable: string;
  gstNumber: string;
  /** The form's busy flag (Stage 2 save, bank / GST delete). */
  setSaving: (busy: boolean) => void;
  /** Clears the form's field errors after a good save. */
  clearErrors: () => void;
}) {
  const { vendorId, kycTab, gstApplicable, gstNumber, setSaving } = opts;
  const toast = useToast();
  const confirm = useConfirm();

  const [ddRows, setDdRows] = useState<DueDiligenceRow[]>([]);
  const [ownerRows, setOwnerRows] = useState<OwnerKycRow[]>([]);
  const [licenseRows, setLicenseRows] = useState<TradeLicenseRow[]>([]);
  const [bankRows, setBankRows] = useState<BankRow[]>([]);
  const [gstRows, setGstRows] = useState<GstScrutinyRow[]>([]);

  /* The same rows in the shape of the Customer Bank / GST panels. */
  const bankPanelRows = useMemo<PartyBankRow[]>(() => bankRows.map(r => ({
    id: r.id, bankName: r.bankName, branch: r.branchName, account: r.accountNumber, code: r.ifsc, address: r.branchAddress,
    proofName: r.chequeFileName, proofUrl: r.existingUrl || resolveFileUrl(r.existingPath),
  })), [bankRows]);
  const gstPanelRows = useMemo<GstRow[]>(() => gstRows.map(r => ({
    id: r.id, gst_number: r.gstNumber, status: r.status, created_at: r.scrutinyDate, last_filing_date: r.lastFilingDate || null,
    prev_non_gst_2a_invoice: r.prevNonGst2aInvoice || null, red_flags: r.redFlags || null,
  })), [gstRows]);

  /* The server's view of the scrutiny (is the latest one inside 3 months?), read on the GST tab and
     again after each add / delete. */
  const [gstMeta, setGstMeta] = useState<GstScrutinyMeta | null>(null);
  const [gstTick, setGstTick] = useState(0);
  useEffect(() => {
    if (!vendorId || kycTab !== 'gst' || gstApplicable !== 'Yes') return;
    let live = true;
    api.get<{ meta?: GstScrutinyMeta }>(`/vendors/${vendorId}/gst-scrutiny`)
      .then(r => { if (live) setGstMeta(r.data?.meta ?? null); })
      .catch(() => { if (live) setGstMeta(null); });
    return () => { live = false; };
  }, [vendorId, kycTab, gstApplicable, gstTick]);

  /** Edit: fills the five tables from GET /vendors/{id}. */
  const fillFromVendor = (v: SupplierKycApi) => {
    setDdRows((v.due_diligence ?? []).map(r => ({
      id: String(r.id), code: r.code ?? '', documentName: r.document_name ?? '',
      issuingAuthority: r.issuing_authority ?? '', expiry: r.expiry ?? '', mandatory: !!r.mandatory, ...fileOf(r),
    })));
    setOwnerRows((v.owner_kyc ?? []).map(r => ({
      id: String(r.id), code: r.code ?? '', documentName: r.document_name ?? '',
      issuingAuthority: r.issuing_authority ?? '', documentNumber: r.document_number ?? '',
      issueDate: r.issue_date ?? '', expiry: r.expiry ?? '',
      status: (r.status === 'Inactive' ? 'Inactive' : 'Active'), ...fileOf(r),
    })));
    setLicenseRows((v.trade_licenses ?? []).map(r => ({
      id: String(r.id), code: r.code ?? '',
      licenseType: r.license_type_id != null ? String(r.license_type_id) : (r.license_type_name ?? ''),
      licenseNumber: r.license_number ?? '', issuingAuthority: r.issuing_authority ?? '',
      issueDate: r.issue_date ?? '', expiryDate: r.expiry_date ?? '', ...fileOf(r),
    })));
    setBankRows((v.bank_accounts ?? []).map(toBankRow));
    setGstRows((v.gst_scrutiny ?? []).map(g => toGstRow(g)).reverse());
  };

  /** Saves the three document tables in one call (POST /vendors/{id}/step/kyc). */
  const saveKyc = async (o?: { silentToast?: boolean }): Promise<boolean> => {
    if (!vendorId) { toast.error('Step blocked', 'Save Identity information first.'); return false; }
    const missingDd = ddRows.filter(r => r.mandatory && !r.fileName);
    if (missingDd.length) {
      toast.error('Upload required documents', `Missing file on: ${missingDd.map(r => r.code).join(', ')}`);
      return false;
    }

    const fd = new FormData();
    ddRows.forEach((r, i) => {
      fd.append(`due_diligence[${i}][code]`, r.code);
      fd.append(`due_diligence[${i}][document_name]`, r.documentName);
      fd.append(`due_diligence[${i}][issuing_authority]`, r.issuingAuthority || '');
      fd.append(`due_diligence[${i}][expiry]`, r.expiry || '');
      fd.append(`due_diligence[${i}][mandatory]`, r.mandatory ? '1' : '0');
      if (r.file) fd.append(`dd_files[${i}]`, r.file);
      else if (r.existingPath) fd.append(`due_diligence[${i}][existing_path]`, r.existingPath);
    });
    ownerRows.forEach((r, i) => {
      fd.append(`owner_kyc[${i}][code]`, r.code);
      fd.append(`owner_kyc[${i}][document_name]`, r.documentName);
      fd.append(`owner_kyc[${i}][issuing_authority]`, r.issuingAuthority || '');
      fd.append(`owner_kyc[${i}][document_number]`, r.documentNumber || '');
      if (r.issueDate) fd.append(`owner_kyc[${i}][issue_date]`, r.issueDate);
      fd.append(`owner_kyc[${i}][expiry]`, r.expiry || '');
      fd.append(`owner_kyc[${i}][status]`, r.status);
      if (r.file) fd.append(`owner_files[${i}]`, r.file);
      else if (r.existingPath) fd.append(`owner_kyc[${i}][existing_path]`, r.existingPath);
    });
    licenseRows.forEach((r, i) => {
      fd.append(`trade_licenses[${i}][code]`, r.code);
      const ltId = Number(r.licenseType);
      if (Number.isInteger(ltId) && ltId > 0) {
        fd.append(`trade_licenses[${i}][license_type_id]`, String(ltId));
      }
      fd.append(`trade_licenses[${i}][license_number]`, r.licenseNumber || '');
      fd.append(`trade_licenses[${i}][issuing_authority]`, r.issuingAuthority || '');
      if (r.issueDate)  fd.append(`trade_licenses[${i}][issue_date]`, r.issueDate);
      if (r.expiryDate) fd.append(`trade_licenses[${i}][expiry_date]`, r.expiryDate);
      if (r.file) fd.append(`tl_files[${i}]`, r.file);
      else if (r.existingPath) fd.append(`trade_licenses[${i}][existing_path]`, r.existingPath);
    });

    setSaving(true);
    try {
      await api.post(`/vendors/${vendorId}/step/kyc`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      opts.clearErrors();
      if (!o?.silentToast) {
        toast.success(
          `${STAGE2_TAB_LABEL[KYC_SUB[kycTab]]} saved`,
          KYC_TAB_META[KYC_SUB[kycTab] as DocSubTab]?.sub ?? 'Details captured',
        );
      }
      return true;
    } catch (err: unknown) {
      toast.error('Save failed', apiMessage(err, 'Could not save KYC'));
      return false;
    } finally {
      setSaving(false);
    }
  };

  /** A file picked on a DD / licence row (checked first; uploaded with the Stage 2 save). */
  const attachFile = (table: 'dd' | 'license', id: string, file: File) => {
    const err = validateVendorUpload(file);
    if (err) { toast.error(err.title, err.body); return; }
    const put = <T extends { id: string }>(rows: T[]) => rows.map(r => r.id === id ? { ...r, file, fileName: file.name } : r);
    if (table === 'dd') setDdRows(put); else setLicenseRows(put);
  };
  const clearFile = (table: 'dd' | 'license', id: string) => {
    const put = <T extends { id: string }>(rows: T[]) => rows.map(r => r.id === id ? { ...r, file: null, fileName: '', existingPath: undefined } : r);
    if (table === 'dd') setDdRows(put); else setLicenseRows(put);
  };
  /** Takes a document row out after the confirm; it is deleted for good on the Stage 2 save. */
  const removeDocRow = async (table: 'dd' | 'owner' | 'license', id: string) => {
    const [title, message] = REMOVE_TEXT[table];
    const ok = await confirm({ title, message, confirmLabel: 'Delete', cancelLabel: 'Cancel', tone: 'danger', icon: 'delete-bin-line' });
    if (!ok) return;
    const drop = <T extends { id: string }>(rows: T[]) => rows.filter(r => r.id !== id);
    if (table === 'dd') setDdRows(drop);
    else if (table === 'owner') setOwnerRows(drop);
    else setLicenseRows(drop);
  };

  /** Adds (POST /vendors/{id}/bank-accounts) or updates a bank account; field errors go back to the panel. */
  const saveBank = async (d: BankDraft, id: string | null): Promise<boolean | BankErrs> => {
    if (!vendorId) { toast.error('Step blocked', 'Save Identity information first.'); return false; }
    const fd = new FormData();
    fd.append('bank_name', d.bankName);
    fd.append('branch_name', d.branch);
    fd.append('account_number', d.account.trim());
    fd.append('ifsc', d.code.trim().toUpperCase());
    fd.append('branch_address', d.address || '');
    if (d.proofFile) fd.append('cheque', d.proofFile);
    if (id) fd.append('_method', 'PUT');
    try {
      const { data } = await api.post<{ data: ApiBank }>(`/vendors/${vendorId}/bank-accounts${id ? `/${id}` : ''}`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      const b = data.data;
      const saved = toBankRow(b);
      setBankRows(prev => id ? prev.map(r => r.id === id ? saved : r) : [...prev, saved]);
      toast.success(id ? 'Bank updated' : 'Bank saved', `${b.bank_name} (${b.branch_name})`);
      return true;
    } catch (err: unknown) {
      toast.error('Save failed', apiMessage(err, 'Could not save bank'));
      return apiFieldErrors(err, BANK_ERR_KEYS);
    }
  };
  /** Removes a bank account (after the Supplier confirm); a row not saved yet just leaves the list. */
  const removeBankRow = async (id: string): Promise<boolean> => {
    if (!vendorId || !/^\d+$/.test(id)) { setBankRows(prev => prev.filter(r => r.id !== id)); return true; }
    setSaving(true);
    try {
      await api.delete(`/vendors/${vendorId}/bank-accounts/${id}`);
      setBankRows(prev => prev.filter(r => r.id !== id));
      toast.success('Bank deleted', 'Bank account removed');
      return true;
    } catch (err: unknown) {
      toast.error('Delete failed', apiMessage(err, 'Could not delete bank'));
      return false;
    } finally {
      setSaving(false);
    }
  };

  /** Add GST Scrutiny opens only with GST applicable and the Stage 1 GST Number filled in. */
  const canAddGst = () => {
    if (gstApplicable === 'Yes' && gstNumber.trim()) return true;
    toast.error('GST Number missing', 'Set GST Applicable to “Yes” and enter the GST Number on Supplier Identification (Stage 1) first.');
    return false;
  };
  /** Adds a GST scrutiny record; records are added, never edited (a new check is a new row). */
  const saveGstDraft = async (gstDraft: GstDraft): Promise<boolean | GstErrs> => {
    if (!vendorId) { toast.error('Step blocked', 'Save Identity information first.'); return false; }
    try {
      const body = {
        gst_number: gstDraft.gstNumber,
        status: gstDraft.status,
        last_filing_date: gstDraft.lastFilingDate || null,
        prev_non_gst_2a_invoice: gstDraft.prevNonGst2aInvoice || null,
        red_flags: gstDraft.redFlags || null,
      };
      const { data } = await api.post<{ data: ApiGst }>(`/vendors/${vendorId}/gst-scrutiny`, body);
      const g = data.data;
      const saved = toGstRow(g, new Date().toISOString().slice(0, 10));
      setGstRows(prev => [saved, ...prev].map(r => ({ ...r, gstNumber: saved.gstNumber })));
      setGstTick(n => n + 1);
      toast.success('GST scrutiny saved', g.gst_number ?? '');
      return true;
    } catch (err: unknown) {
      toast.error('Save failed', apiMessage(err, 'Could not save GST scrutiny'));
      return apiFieldErrors(err, GST_ERR_KEYS) as GstErrs;
    }
  };
  /** Removes a GST scrutiny record (DELETE /vendors/{id}/gst-scrutiny/{gst}); a row not saved yet just leaves the list. */
  const removeGstRow = async (id: string): Promise<boolean> => {
    if (!vendorId || !/^\d+$/.test(id)) { setGstRows(prev => prev.filter(r => r.id !== id)); return true; }
    setSaving(true);
    try {
      await api.delete(`/vendors/${vendorId}/gst-scrutiny/${id}`);
      setGstRows(prev => prev.filter(r => r.id !== id));
      setGstTick(n => n + 1);
      toast.success('GST scrutiny deleted', 'GST scrutiny record removed');
      return true;
    } catch (err: unknown) {
      toast.error('Delete failed', apiMessage(err, 'Could not delete GST scrutiny'));
      return false;
    } finally {
      setSaving(false);
    }
  };

  return {
    ddRows, ownerRows, licenseRows, bankRows, gstRows, bankPanelRows, gstPanelRows, gstMeta,
    fillFromVendor, saveKyc, attachFile, clearFile, removeDocRow,
    saveBank, removeBankRow, canAddGst, saveGstDraft, removeGstRow,
  };
}
