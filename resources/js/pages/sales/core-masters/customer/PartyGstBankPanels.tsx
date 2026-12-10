/* Stage 2 GST Scrutiny and Bank Details tabs of the Customer / Consignee form, with their row
   types and validators. */
import { useRef, useState } from 'react';
import api from '../../../../api';
import DeleteConfirmModal from '../../../../components/ui/DeleteConfirmModal';
import { useToast } from '../../../../contexts/ToastContext';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import {
  MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupAction, MasterPopupCount, MasterPopupNote,
  MasterPopupTableBox, MasterTable, MasterPager, MasterFormGrid, MasterField, MasterInput, MasterSelectField,
  MasterDateField, MkSr, MkClip, MkDash, MkFile, MkTwoLine, MkActions, MkAction,
} from '../../../../components/master-kit';
import { DropBox, IC_INFO, IC_PIN, S2IssueDate, S2_I, s2Ic, usePartyWords, apiErrorOf, type ApiBankAccount } from './partyFormKit';

/* Bank Details — one row of {customers|consignees}/{id}/bank-accounts. proofFile = a newly picked proof
   waiting to be sent; account holder and status are kept as the API has them (not on this form). */
export interface BankRow {
  id: string; bankName: string; branch: string; account: string; code: string; address: string;
  proofName: string; proofUrl: string;
  holder?: string | null; status?: string; proofFile?: File;
}
export const bankRowOf = (b: ApiBankAccount): BankRow => ({
  id: String(b.id), bankName: b.bank_name ?? '', branch: b.branch_name ?? '', account: b.account_number ?? '',
  code: b.ifsc_code || b.swift_code || '', address: b.bank_address ?? '',
  proofName: b.proof_name ?? '', proofUrl: resolveFileUrl(b.proof_url),
  holder: b.account_holder_name ?? null, status: b.status ?? 'Active',
});
/* 422 keys of the bank-accounts API -> Bank Details form fields. */
const BANK_FIELD: Record<string, string> = {
  bank_name: 'bankName', branch_name: 'branch', account_number: 'account', ifsc_code: 'code', swift_code: 'code',
  bank_address: 'address', proof: 'proof',
};

export type GstRow = {
  id: number | string;
  gst_number: string;
  status: string;
  last_filing_date: string | null;
  prev_non_gst_2a_invoice: string | null;
  red_flags: string | null;
  created_at?: string | null;
  _local?: boolean;
};
export type GstDraft = {
  gstNumber: string;
  status: 'Active' | 'Inactive';
  lastFilingDate: string;
  prevNonGst2aInvoice: string;
  redFlags: string;
};

/** Field errors of the Add GST Scrutiny popup (local checks or the server's 422). */
export type GstErrs = Partial<Record<keyof GstDraft, string>>;
/* 422 keys of the gst-scrutiny API -> Add GST Scrutiny fields. */
const GST_FIELD: Record<string, keyof GstDraft> = {
  gst_number: 'gstNumber', status: 'status', last_filing_date: 'lastFilingDate',
  prev_non_gst_2a_invoice: 'prevNonGst2aInvoice', red_flags: 'redFlags',
};
/** The server's 422 `errors` as popup field errors; keys the popup has no field for are left out. */
export function gstErrsOf(apiErrors: unknown): GstErrs {
  const out: GstErrs = {};
  if (!apiErrors || typeof apiErrors !== 'object') return out;
  for (const [k, msgs] of Object.entries(apiErrors as Record<string, unknown>)) {
    const f = GST_FIELD[k];
    if (f) out[f] = Array.isArray(msgs) ? String(msgs[0]) : String(msgs);
  }
  return out;
}

export const GSTIN_RE =/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export function gstNumberError(v: string, stateCode?: string): string | undefined {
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

const EMPTY_GST_DRAFT: GstDraft = { gstNumber: '', status: 'Active', lastFilingDate: '', prevNonGst2aInvoice: '', redFlags: '' };
const GST_STATUS_OPTS = [{ value: 'Active', label: 'Active' }, { value: 'Inactive', label: 'Inactive' }];



const IC_GST  = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>;
const IC_DOC  = <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><circle cx="11.5" cy="14.5" r="2.5"/><line x1="13.3" y1="16.3" x2="15" y2="18"/></svg>;
const IC_FLAG = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>;
const IC_BANK = (w = 14) => <svg width={w} height={w} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M3 21h18M5 21V10M19 21V10M9 21v-6h6v6M12 3l9 5H3z"/></svg>;

/* Stage 2 › GST Scrutiny (domestic only) — GST number, status, and filing history. */
export function GstScrutinyPanel({ rows, onAdd, onDelete, defaultGstNumber, customerName }: {
  rows: GstRow[];
  /** true = saved; field errors = the server refused it (shown on the fields); false = failed (toast shown). */
  onAdd: (draft: GstDraft) => Promise<boolean | GstErrs>;
  onDelete: (row: GstRow) => Promise<boolean>;
  defaultGstNumber?: string;
  customerName: string;
}) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<GstDraft>(EMPTY_GST_DRAFT);
  const [errs, setErrs] = useState<GstErrs>({});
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
    let res: boolean | GstErrs = false;
    try { res = await onAdd(draft); } finally { busyRef.current = false; setBusy(false); }
    if (res === true) { setAdding(false); setPage(1); }
    else if (res) setErrs(res);
  };
  const today = new Date().toISOString().slice(0, 10);
  return (
    <>
    <MasterPopupCard subInline icon={IC_GST} title="GST Scrutiny" sub="GST number, status, and filing history"
      actions={<>
        <MasterPopupCount>{rows.length} record{rows.length === 1 ? '' : 's'}</MasterPopupCount>
        <MasterPopupAction onClick={open}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>Add GST Scrutiny</MasterPopupAction>
      </>}>
      <MasterPopupTableBox>
        {/* Scrutiny Date = when the row was recorded (created_at); rows without it show "—". */}
        <MasterTable<GstRow> rows={pageRows} rowKey={r => r.id} empty='No GST scrutiny records. Click "Add GST Scrutiny" to begin.' columns={[
          { key: 'sr', label: 'Sr No', width: 56, render: (_r, i) => <MkSr pad n={(safePage - 1) * PER + i + 1} /> },
          { key: 'sd', label: 'Scrutiny Date', width: 120, render: r => <S2IssueDate value={r.created_at?.slice(0, 10)} /> },
          { key: 'gst', label: 'GST Number', width: 170, render: r => <span className="acm-s2mono">{r.gst_number}</span> },
          { key: 'st', label: 'GST Status', width: 120, render: r => <span className={`acm-gst-status acm-gst-status-${String(r.status).toLowerCase()}`}>{r.status}</span> },
          { key: 'lf', label: 'Last Filing', width: 120, render: r => <S2IssueDate value={r.last_filing_date} /> },
          { key: 'inv', label: 'Invoice Ref', width: 220, align: 'left', render: r => r.prev_non_gst_2a_invoice ? <MkClip text={r.prev_non_gst_2a_invoice} max={28} /> : <MkDash /> },
          { key: 'rf', label: 'Red Flags', width: 260, align: 'left', render: r => r.red_flags ? <MkClip text={r.red_flags} max={34} /> : <MkDash /> },
          { key: 'act', label: 'Actions', width: 90, render: r => (
            <MkActions><MkAction soft label="Remove" icon={s2Ic(S2_I.del)} onClick={() => setDel(r)} /></MkActions>
          ) },
        ]} />
      </MasterPopupTableBox>
      {rows.length > PER && <MasterPager plain total={rows.length} page={safePage} pageSize={PER} onPage={setPage} />}
    </MasterPopupCard>

      {adding && (
        <MasterPopup size="form" zIndex={10001} busy={busy} icon={IC_DOC} title="Add GST Scrutiny" sub={`Record the GST check for ${customerName}`}
          onClose={() => setAdding(false)}
          footerStart={<MasterPopupNote icon={IC_INFO}>Fields marked * are required</MasterPopupNote>}
          footer={<>
            <MasterPopupButton onClick={() => setAdding(false)} disabled={busy}>Cancel</MasterPopupButton>
            <MasterPopupButton primary onClick={save} disabled={busy}>{busy ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" className="acm-loading-spinner"><path d="M21 12a9 9 0 1 1-6.219-8.56" /></svg> : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>}{busy ? 'Saving…' : 'Save GST Scrutiny'}</MasterPopupButton>
          </>}>
          <MasterPopupCard icon={IC_GST} title="GST Scrutiny Details" sub="GSTIN, current status and the last return filing date">
            <MasterFormGrid cols={3}>
              <MasterField label="GST Number" required error={errs.gstNumber}>
                <MasterInput readOnlyLook value={draft.gstNumber} title="Comes from the customer's GST Number — change it on the customer form" placeholder="—" />
              </MasterField>
              <MasterField label="GST Status" required error={errs.status}>
                <MasterSelectField value={draft.status} options={GST_STATUS_OPTS} placeholder="Select GST status" onChange={v => { setD('status', v as GstDraft['status']); setErrs(p => ({ ...p, status: undefined })); }} />
              </MasterField>
              <MasterField label="GST Last Filing Date" required error={errs.lastFilingDate}>
                <MasterDateField value={draft.lastFilingDate} onChange={v => { setD('lastFilingDate', v); setErrs(p => ({ ...p, lastFilingDate: undefined })); }} placeholder="dd/mm/yyyy" maxDate={today} popupClassName="acm-gst-cal" />
              </MasterField>
            </MasterFormGrid>
          </MasterPopupCard>
          <MasterPopupCard icon={IC_FLAG} title="Remarks & Red Flags" sub="Invoice mismatches and anything that needs attention">
            <MasterFormGrid cols={2}>
              <MasterField label="Previous Non-GST 2A Reflected Invoice" error={errs.prevNonGst2aInvoice}>
                <MasterInput value={draft.prevNonGst2aInvoice} maxLength={50} onChange={e => { setD('prevNonGst2aInvoice', e.target.value); setErrs(p => ({ ...p, prevNonGst2aInvoice: undefined })); }} placeholder="Enter invoice reference" />
              </MasterField>
              <MasterField label="Red Flags" error={errs.redFlags}>
                <MasterInput value={draft.redFlags} maxLength={300} onChange={e => { setD('redFlags', e.target.value); setErrs(p => ({ ...p, redFlags: undefined })); }} placeholder="Enter red flags" />
              </MasterField>
            </MasterFormGrid>
          </MasterPopupCard>
        </MasterPopup>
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
    </>
  );
}

const EMPTY_BANK: Omit<BankRow, 'id'> = { bankName: '', branch: '', account: '', code: '', address: '', proofName: '', proofUrl: '' };

/* Stage 2 › Bank Details — accounts used for receipts from this customer / consignee. Every add, edit and
   delete goes straight to {customers|consignees}/{id}/bank-accounts (multipart; the proof is required, a new
   file replaces it). Domestic uses IFSC, international SWIFT / BIC. */
export function BankDetailsPanel({ domestic, customerName, rows, setRows, endpoint }: {
  domestic: boolean; customerName: string; rows: BankRow[]; setRows: React.Dispatch<React.SetStateAction<BankRow[]>>;
  /** The record's bank-accounts URL; null until the record is saved. */
  endpoint: string | null;
}) {
  const W = usePartyWords();
  const toast = useToast();
  const [edit, setEdit] = useState<{ id: string | null; d: Omit<BankRow, 'id'> } | null>(null);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [del, setDel] = useState<BankRow | null>(null);
  const [busy, setBusy] = useState(false);
  const intl = !domestic;
  const proofLabel = intl ? 'Bank Letter / Account Confirmation' : 'Cancelled Cheque';
  const rule = (k: string, d: Omit<BankRow, 'id'>): string | null => {
    switch (k) {
      case 'bankName': return d.bankName.trim() ? null : 'Enter bank name';
      case 'branch':   return d.branch.trim() ? null : 'Enter branch';
      case 'address':  return d.address.trim() ? null : 'Enter branch address';
      case 'account':
        if (!d.account.trim()) return intl ? 'Enter account no / IBAN' : 'Enter account number';
        return intl
          ? (/^[A-Z0-9 ]{5,34}$/.test(d.account) ? null : 'Account No / IBAN may contain only letters, digits and spaces (5–34)')
          : (/^[0-9]{9,18}$/.test(d.account) ? null : 'Account Number must be 9–18 digits');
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
    if (f.size > 2 * 1024 * 1024) { toast.error('File too large', 'Proof must not exceed 2 MB.'); return; }
    setEdit(prev => prev ? { ...prev, d: { ...prev.d, proofName: f.name, proofUrl: URL.createObjectURL(f), proofFile: f } } : prev);
    setErrs(e => { const n = { ...e }; delete n.proof; return n; });
  };
  const save = async () => {
    if (!edit || busy) return;
    const next: Record<string, string> = {};
    for (const k of ['bankName', 'branch', 'account', 'code', 'address', 'proof']) { const m = rule(k, edit.d); if (m) next[k] = m; }
    setErrs(next);
    if (Object.keys(next).length) return;
    if (!endpoint) { toast.warning('Save the details first', `Bank accounts are added once the ${W.noun} is saved.`); return; }
    const d = edit.d;
    const fd = new FormData();
    fd.append('bank_name', d.bankName.trim());
    fd.append('branch_name', d.branch.trim());
    if (d.holder) fd.append('account_holder_name', d.holder);
    fd.append('account_number', d.account.trim());
    fd.append(intl ? 'swift_code' : 'ifsc_code', d.code.trim());
    fd.append('bank_address', d.address.trim());
    fd.append('status', d.status || 'Active');
    if (d.proofFile) fd.append('proof', d.proofFile);
    setBusy(true);
    try {
      const { data } = await api.post(edit.id ? `${endpoint}/${edit.id}` : endpoint, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      const saved = bankRowOf(data?.data ?? {});
      if (d.proofUrl.startsWith('blob:')) { try { URL.revokeObjectURL(d.proofUrl); } catch { /* already gone */ } }
      setRows(prev => edit.id ? prev.map(r => r.id === edit.id ? saved : r) : [...prev, saved]);
      toast.success(edit.id ? 'Bank details updated' : 'Bank details added', `${saved.bankName} · ${saved.account}`);
      setEdit(null);
    } catch (err) {
      const apiErrors = apiErrorOf(err).data?.errors;
      if (apiErrors && typeof apiErrors === 'object') {
        const fieldErrs: Record<string, string> = {};
        for (const [k, msgs] of Object.entries(apiErrors)) fieldErrs[BANK_FIELD[k] ?? k] = Array.isArray(msgs) ? String(msgs[0]) : String(msgs);
        setErrs(fieldErrs);
        if (!Object.keys(fieldErrs).some(k => Object.values(BANK_FIELD).includes(k))) toast.error('Could not save bank details', apiErrorOf(err).data?.message ?? 'Please try again.');
      } else toast.error('Could not save bank details', apiErrorOf(err).data?.message ?? 'Please try again.');
    } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!del || busy) return;
    setBusy(true);
    try {
      if (endpoint) await api.delete(`${endpoint}/${del.id}`);
      setRows(prev => prev.filter(r => r.id !== del.id));
      setDel(null);
    } catch (err) {
      toast.error('Could not delete bank details', apiErrorOf(err).data?.message ?? 'Please try again.');
    } finally { setBusy(false); }
  };
  return (
    <>
    <MasterPopupCard subInline icon={IC_BANK()} title={`${W.Noun} Bank Details`}
      sub={intl ? 'Account / IBAN, SWIFT / BIC and bank letter proof' : 'Account, IFSC, and cancelled cheque proof'}
      actions={<>
        <MasterPopupCount>{rows.length} account{rows.length === 1 ? '' : 's'}</MasterPopupCount>
        <MasterPopupAction onClick={() => { setErrs({}); setEdit({ id: null, d: { ...EMPTY_BANK } }); }}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>Add More Bank</MasterPopupAction>
      </>}>
      <MasterPopupTableBox>
        <MasterTable<BankRow> rows={rows} rowKey={b => b.id} empty="No bank records added yet." columns={[
          { key: 'sr', label: 'Sr No', width: 56, render: (_b, i) => <MkSr pad n={i + 1} /> },
          { key: 'bank', label: 'Bank Name', width: 180, align: 'left', render: b => <MkTwoLine title={<MkClip text={b.bankName} max={24} />} /> },
          { key: 'br', label: 'Branch', width: 160, align: 'left', render: b => b.branch ? <MkClip text={b.branch} max={22} /> : <MkDash /> },
          { key: 'acc', label: intl ? 'Account No / IBAN' : 'Account No', width: 170, render: b => <span className="acm-s2mono">{b.account}</span> },
          { key: 'code', label: intl ? 'SWIFT / BIC' : 'IFSC Code', width: 130, render: b => <span className="acm-s2mono">{b.code}</span> },
          { key: 'addr', label: 'Branch Address', width: 220, align: 'left', render: b => b.address ? <MkClip text={b.address} max={30} /> : <MkDash /> },
          { key: 'proof', label: 'Proof', width: 236, render: b => <MkFile name={b.proofName} url={b.proofUrl} /> },
          { key: 'act', label: 'Actions', width: 110, render: b => (
            <MkActions>
              <MkAction label="Edit" icon={s2Ic(S2_I.edit)} onClick={() => { setErrs({}); setEdit({ id: b.id, d: { ...b } }); }} />
              <MkAction soft label="Remove" icon={s2Ic(S2_I.del)} onClick={() => setDel(b)} />
            </MkActions>
          ) },
        ]} />
      </MasterPopupTableBox>
    </MasterPopupCard>

      {edit && (
        <MasterPopup size="wide" width={980} zIndex={10001} busy={busy} icon={IC_BANK(20)} title={edit.id ? 'Edit Bank Details' : 'Add Bank Details'}
          sub={`Bank account used for receipts from ${customerName} · ${intl ? 'international (SWIFT)' : 'domestic (IFSC)'}`}
          onClose={() => { if (!busy) setEdit(null); }}
          footerStart={<MasterPopupNote icon={IC_INFO}>Fields marked * are required</MasterPopupNote>}
          footer={<>
            <MasterPopupButton onClick={() => setEdit(null)} disabled={busy}>Cancel</MasterPopupButton>
            <MasterPopupButton primary onClick={save} disabled={busy}>{busy ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" className="acm-loading-spinner"><path d="M21 12a9 9 0 1 1-6.219-8.56" /></svg> : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>}{busy ? 'Saving…' : edit.id ? 'Update Bank Details' : 'Save Bank Details'}</MasterPopupButton>
          </>}>
          <MasterPopupCard icon={IC_BANK()} title="Bank Account Details" sub={intl ? 'Bank, branch, account number / IBAN and SWIFT / BIC' : 'Bank, branch, account number and IFSC'}>
            <MasterFormGrid cols={4}>
              <MasterField label="Bank Name" required error={errs.bankName}><MasterInput value={edit.d.bankName} maxLength={128} onChange={e => set('bankName', e.target.value)} placeholder="Enter bank name" /></MasterField>
              <MasterField label="Branch" required error={errs.branch}><MasterInput value={edit.d.branch} maxLength={128} onChange={e => set('branch', e.target.value)} placeholder="Enter branch" /></MasterField>
              {intl
                ? <MasterField label="Account No / IBAN" required error={errs.account}><MasterInput value={edit.d.account} maxLength={34} onChange={e => set('account', e.target.value.toUpperCase().replace(/[^A-Z0-9 ]/g, ''))} placeholder="e.g. AE07 0331 2345 6789 0123 456" /></MasterField>
                : <MasterField label="Account Number" required error={errs.account}><MasterInput value={edit.d.account} inputMode="numeric" maxLength={18} onChange={e => set('account', e.target.value.replace(/[^0-9]/g, ''))} placeholder="Enter account number" /></MasterField>}
              {intl
                ? <MasterField label="SWIFT / BIC Code" required error={errs.code}><MasterInput value={edit.d.code} maxLength={11} onChange={e => set('code', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="e.g. EBILAEAD" /></MasterField>
                : <MasterField label="IFSC Code" required error={errs.code}><MasterInput value={edit.d.code} maxLength={11} onChange={e => set('code', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="e.g. HDFC0001234" /></MasterField>}
            </MasterFormGrid>
          </MasterPopupCard>
          <MasterPopupCard icon={IC_PIN} title="Branch Address & Proof" sub={intl ? 'Branch address and a bank letter / account confirmation as proof' : 'Branch address and a cancelled cheque as proof of account'}>
            <MasterFormGrid cols={2}>
              <MasterField label="Branch Address" required error={errs.address}>
                <MasterInput value={edit.d.address} maxLength={500} onChange={e => set('address', e.target.value)} placeholder="Enter branch address" />
              </MasterField>
              <MasterField label={proofLabel} required error={errs.proof}>
                <DropBox
                  name={edit.d.proofName}
                  url={edit.d.proofUrl}
                  camera={{ title: intl ? 'Take bank letter photo' : 'Take cancelled cheque photo', subject: intl ? 'Bank letter' : 'Cancelled cheque', namePrefix: intl ? 'bank-letter' : 'cancelled-cheque' }}
                  onClear={() => setEdit(prev => prev ? { ...prev, d: { ...prev.d, proofName: '', proofUrl: '', proofFile: undefined } } : prev)}
                  hint="PDF, JPG or PNG"
                  placeholder={intl ? 'Upload bank letter' : 'Upload cancelled cheque'}
                  accept=".pdf,.jpg,.jpeg,.png"
                  invalid={!!errs.proof}
                  onPick={pickProof}
                />
              </MasterField>
            </MasterFormGrid>
          </MasterPopupCard>
        </MasterPopup>
      )}

      <DeleteConfirmModal
        open={!!del}
        title="Delete Bank Details"
        itemName={del ? `${del.bankName} · ${del.account}` : undefined}
        subMessage={`This removes the bank account and its proof from this ${W.noun}.`}
        loading={busy}
        onClose={() => { if (!busy) setDel(null); }}
        onConfirm={remove}
      />
    </>
  );
}
