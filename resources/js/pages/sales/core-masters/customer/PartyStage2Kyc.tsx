/* Stage 2 document tabs of the Customer / Consignee form (Company DD, Owner KYC, Trade Licence):
   the segment-required document tables, their cells, the reference upload popup and the tab rail. */
import { useContext, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import Tooltip from '../../../../components/ui/Tooltip';
import { Shimmer } from '../../../../components/ui/Shimmer';
import { useToast } from '../../../../contexts/ToastContext';
import { downloadFile } from '../../../../utils/downloadFile';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import { MasterDatePicker } from '../../../master/masterFormKit';
import {
  type MasterColumn, MasterPager, MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupCount, MasterPopupSearch,
  MasterPopupTable, MasterPopupTableBox, MasterSubTabs, MasterTable, MkClip, MkCodeChip, MkDash, MkSr, MkTwoLine,
} from '../../../../components/master-kit';
import { type KycSubTab, type DocSubTab, PartyNameCtx, S2_I, s2Ic, S2IssueDate, DropBox, validateUpload, type ApiSegmentUpload, type SegDocRow, type SegmentDocs, type KycDocRowApi, type KycOwnerRowApi } from './partyFormKit';

const STAGE2_TAB_LABEL: Record<KycSubTab, string> = {
  'company-dd': 'Company Due Diligence', 'owner-kyc': 'Owner KYC', 'trade-licence': 'Trade Licence',
  'bank': 'Bank Details', 'gst': 'GST Scrutiny',
};

const KYC_PER_PAGE = 6;
const KYC_TAB_META: Record<DocSubTab, { title: string; sub: string; nameCol: string; placeholder: string }> = {
  'company-dd':   { title:'COMPANY DUE DILIGENCE', sub:'Licenses, statutory documents, and compliance proofs', nameCol:'DD Document Name',     placeholder:'Search DD document name...' },
  'owner-kyc':    { title:'OWNER KYC DETAILS',     sub:'Owner identity proofs, address proofs, and photographs', nameCol:'KYC Document Name', placeholder:'Search KYC document name...' },
  'trade-licence':{ title:'TRADE LICENCE',         sub:'Trade licence documents and regulatory approvals',     nameCol:'Document Name',         placeholder:'Search trade licence document...' },
};

export type SegRefUploadEntry = {
  file: File | null; url: string; name: string;
  issueDate?: string | null; expiryDate?: string | null;
};

/* The segment-uploads payload ({ data: [...] }) keyed the way the Stage 2 tables read it: "<tab>::<doc code>". */
const SEG_CAT_TO_SUB: Record<string, string> = { dd: 'company-dd', kyc: 'owner-kyc', tl: 'trade-licence' };
export function segRefUploadsOf(payload: unknown): Record<string, SegRefUploadEntry> {
  const out: Record<string, SegRefUploadEntry> = {};
  const list = (payload as { data?: unknown } | null | undefined)?.data;
  for (const ref of (Array.isArray(list) ? list : []) as ApiSegmentUpload[]) {
    const sub = ref.category ? SEG_CAT_TO_SUB[ref.category] : undefined;
    if (!sub || !ref.doc_code) continue;
    out[`${sub}::${ref.doc_code}`] = {
      file: null, url: ref.attachment_url || '', name: ref.attachment_name || '',
      issueDate: ref.issue_date ?? null, expiryDate: ref.expiry_date ?? null,
    };
  }
  return out;
}

/* ═════ Stage 2 document tables — prototype sf-doc-table cells ═════ */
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

/* Issuing authority as plain text — the first one, then a "+N" badge: hover lists them all, click opens
   the Issuing Authorities popup (kit, over the form). */
function S2Authority({ value, doc }: { value?: string | null; doc?: string }) {
  const [open, setOpen] = useState(false);
  const list = String(value ?? '').split(',').map(s => s.trim()).filter(s => s && s !== '—');
  if (!list.length) return <span className="acm-s2auth is-na">—</span>;
  if (list.length === 1) return <span className="acm-s2auth" title={list[0]}>{list[0]}</span>;
  return (
    <span className="acm-s2auth-one">
      <span className="acm-s2auth" title={list[0]}>{list[0]}</span>
      <Tooltip label={`${list.join(', ')} — click to view all`}>
        <button type="button" className="acm-s2auth-more" onClick={() => setOpen(true)} aria-label={`View all ${list.length} issuing authorities`}>+{list.length - 1}</button>
      </Tooltip>
      {open && (
        <MasterPopup size="narrow" zIndex={10020} icon={s2Ic(S2_I.doc, 20)} title="Issuing Authorities"
          sub={`${doc ? `${doc} — ` : ''}${list.length} issuing authorities`} onClose={() => setOpen(false)}
          footer={<MasterPopupButton primary onClick={() => setOpen(false)}>Close</MasterPopupButton>}>
          <MasterPopupCard icon={s2Ic(S2_I.doc, 14)} title="Issuing Authorities" count={list.length}>
            <MasterPopupTable maxRows={5} alignLeft head={['Sr. No', 'Issuing Authority']}
              rows={list.map((a, i) => [<MkSr key="sr" n={i + 1} />, <MkClip key="a" text={a} max={40} />])} />
          </MasterPopupCard>
        </MasterPopup>
      )}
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

/* Longer document names are cut in the popup header; the full name shows in a tooltip. */
const DOC_TITLE_MAX = 25;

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
  const docTitle = doc.name || doc.code;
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
    <div className="acm-s2up-ov">
      <div className="acm-s2up-modal" role="dialog" aria-modal="true">
        <div className="acm-s2up-hd">
          <div className="acm-s2up-hd-ico">{s2Ic(S2_I.up, 22)}</div>
          <div className="acm-s2up-hd-mid">
            <div className="acm-s2up-hd-t">{(reup ? 'Re-upload ' : 'Upload ') + kind + ' Document'}</div>
            <div className="acm-s2up-hd-s">
              {docTitle.length > DOC_TITLE_MAX
                ? <Tooltip label={docTitle}><span>{docTitle.slice(0, DOC_TITLE_MAX).trimEnd()}…</span></Tooltip>
                : docTitle}
              {partyName ? ` — ${partyName}` : ''}
            </div>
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

/* Tab icons: the same as the Supplier wizard's tabs (KYC_TAB_ICON). */
const S2_TAB_ICON: Record<KycSubTab, React.ReactNode> = {
  'company-dd':    <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></>,
  'owner-kyc':     <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="11" r="2.5" /><line x1="14" y1="10" x2="18" y2="10" /><line x1="14" y1="14" x2="18" y2="14" /><path d="M5.5 17a3.5 3.5 0 0 1 7 0" /></>,
  'trade-licence': <><circle cx="12" cy="8" r="6" /><polyline points="8.2 13.9 7 22 12 19 17 22 15.8 13.9" /></>,
  'bank':          <><line x1="3" y1="22" x2="21" y2="22" /><line x1="6" y1="18" x2="6" y2="11" /><line x1="10" y1="18" x2="10" y2="11" /><line x1="14" y1="18" x2="14" y2="11" /><line x1="18" y1="18" x2="18" y2="11" /><polygon points="12 2 20 7 4 7" /></>,
  'gst':           <><path d="M12 2l8 4v6c0 5-3.5 8-8 10-4.5-2-8-5-8-10V6z" /><path d="M9 12l2 2 4-4" /></>,
};
export function KycTabRail({ tabs, sub, setSub }: { tabs: KycSubTab[]; sub: KycSubTab; setSub: (s: KycSubTab) => void }) {
  return <MasterSubTabs ariaLabel="Documents" tabs={tabs.map(s => ({ key: s, label: STAGE2_TAB_LABEL[s], icon: s2Ic(S2_TAB_ICON[s], 12) }))} value={sub} onChange={setSub} />;
}
/* Stage 2 card head (prototype sf-doc-head): icon · TITLE | note · filled "N documents" pill · optional add button. */

export function Stage2KYC({ sub, page, setPage, search, setSearch,  docs, owners, loading,  segmentDocs, segmentRefUploads, setSegmentRefUploads, persistSegmentRefUpload,  onEditDoc, onDeleteDoc, onEditOwner, onDeleteOwner }:
  { sub: DocSubTab;
    page: Record<KycSubTab, number>; setPage: (s: KycSubTab, p: number) => void;
    search: string; setSearch: (s: string) => void;
    loading?: boolean;
    docs: KycDocRowApi[];
    owners: KycOwnerRowApi[];
    segmentDocs: SegmentDocs;
    segmentRefUploads: Record<string, SegRefUploadEntry>;
    setSegmentRefUploads: React.Dispatch<React.SetStateAction<Record<string, SegRefUploadEntry>>>;
    persistSegmentRefUpload: (refKey: string, file: File, docName: string, opts?: { issueDate?: string; expiryDate?: string }) => Promise<void> | void;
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
    const norm = (rows: SegDocRow[]) => rows.map(d => ({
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
  const nameCell = (v: string, sub?: string | null) => (
    <MkTwoLine title={v.length > 32 ? <MkClip text={v} max={32} /> : (v || '—')} sub={sub || undefined} />
  );
  type DocRow = typeof docSlice[number];
  type RefRow = typeof legacySlice[number];
  type OwnerRow = typeof ownerSlice[number];
  const srCol = { key: 'sr', label: 'Sr No', width: 56, render: (_r: unknown, i: number) => <MkSr pad n={start + i + 1} /> };
  const refCols: MasterColumn<RefRow>[] = [
    srCol,
    { key: 'code', label: 'Document Code', width: 110, render: dl => <MkCodeChip>{dl.code}</MkCodeChip> },
    { key: 'name', label: nameCol, width: 244, align: 'left', render: dl => nameCell(dl.name || '') },
    { key: 'auth', label: 'Issuing Authority', width: 200, align: 'left', render: dl => <S2Authority value={dl.authority} doc={dl.name || undefined} /> },
    { key: 'idate', label: 'Issuing Date', width: 96, render: dl => <S2IssueDate value={segmentRefUploads[`${sub}::${dl.code}`]?.issueDate} /> },
    { key: 'exp', label: 'Expiry', width: 100, render: dl => <S2Expiry value={segmentRefUploads[`${sub}::${dl.code}`]?.expiryDate} fallback={dl.expiry} /> },
    { key: 'req', label: 'Requirement', width: 200, render: dl => <S2Requirement mandatory={dl.status === 'mandatory'} /> },
    { key: 'act', label: 'Actions', width: 156, render: dl => (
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
    ) },
  ];
  const docCols: MasterColumn<DocRow>[] = [
    srCol,
    { key: 'code', label: 'Document Code', width: 110, render: (_d, i) => <MkCodeChip>{codeFor(kind.toUpperCase(), start + i + 1)}</MkCodeChip> },
    { key: 'name', label: nameCol, width: 244, align: 'left', render: d => nameCell(d.name || '', d.license_number ? `Licence No · ${d.license_number}` : null) },
    { key: 'auth', label: 'Issuing Authority', width: 200, align: 'left', render: d => <S2Authority value={d.issuing_authority} doc={d.name || undefined} /> },
    { key: 'idate', label: 'Issuing Date', width: 96, render: d => <S2IssueDate value={d.issue_date} /> },
    { key: 'exp', label: 'Expiry', width: 100, render: d => <S2Expiry value={d.expiry_date} /> },
    { key: 'req', label: 'Requirement', width: 200, render: () => <S2Requirement mandatory={null} /> },
    { key: 'act', label: 'Actions', width: 156, render: d => (
      <div className="acm-s2acts">
        <S2ViewBtn url={d.attachment_url} path={d.attachment_path} label={d.attachment_name ? `View ${d.attachment_name}` : 'View attachment'} />
        <S2ActBtn kind="edit" label="Edit" icon={S2_I.edit} onClick={() => onEditDoc(d.id)} />
        <S2ActBtn kind="del" label="Delete" icon={S2_I.del} onClick={() => onDeleteDoc(d.id)} />
      </div>
    ) },
  ];
  const ownerCols: MasterColumn<OwnerRow>[] = [
    srCol,
    { key: 'name', label: 'Owner Name', width: 190, align: 'left', render: o => nameCell(o.owner_name || '') },
    { key: 'desig', label: 'Designation', width: 150, align: 'left', render: o => <span className="acm-s2auth">{o.designation || '—'}</span> },
    { key: 'mail', label: 'Email', width: 202, align: 'left', render: o => o.official_email ? <MkClip text={o.official_email} max={28} /> : <MkDash /> },
    { key: 'ph', label: 'Phone', width: 120, render: o => <span className="acm-s2mono">{o.phone_number || '—'}</span> },
    { key: 'id', label: 'ID Proof', width: 100, render: o => <BustedLink url={o.id_proof_url} path={o.id_proof_path} className="acm-s2link" /> },
    { key: 'addr', label: 'Address Proof', width: 110, render: o => <BustedLink url={o.address_proof_url} path={o.address_proof_path} className="acm-s2link" /> },
    { key: 'photo', label: 'Photograph', width: 100, render: o => <BustedLink url={o.photograph_url} path={o.photograph_path} className="acm-s2link" /> },
    { key: 'act', label: 'Actions', width: 112, render: o => (
      <div className="acm-s2acts">
        <S2ActBtn kind="edit" label="Edit" icon={S2_I.edit} onClick={() => onEditOwner(o.id)} />
        <S2ActBtn kind="del" label="Delete" icon={S2_I.del} onClick={() => onDeleteOwner(o.id)} />
      </div>
    ) },
  ];
  /* While loading: four rows of shimmer bars in the right columns. */
  const shimmerOf = <R,>(cols: MasterColumn<R>[]) => cols.map(c => ({ ...c, render: () => <Shimmer height={12} width="70%" radius={4} /> })) as MasterColumn<number>[];
  const table = loading
    ? <MasterTable<number> rows={[1, 2, 3, 4]} rowKey={r => r} empty="" columns={isOwners ? shimmerOf(ownerCols) : shimmerOf(docCols)} />
    : showSegmentRef
      ? <MasterTable<RefRow> rows={legacySlice} rowKey={dl => dl.code} columns={refCols}
          empty={q ? 'No reference documents match your search.' : 'No standard documents are configured for this segment yet.'} />
      : isOwners
        ? <MasterTable<OwnerRow> rows={ownerSlice} rowKey={o => o.id} columns={ownerCols}
            empty={q ? 'No owners match your search.' : 'No owners captured yet. Click "+ Add Owner KYC Document" to add one.'} />
        : <MasterTable<DocRow> rows={docSlice} rowKey={d => d.id} columns={docCols}
            empty={q ? 'No documents match your search.' : 'No documents in this bucket yet.'} />;
  const countWord = (!showSegmentRef && isOwners) ? 'owner' : 'document';

  return (
    <div className="acm-kyc-stage acm-s2">
      <MasterPopupCard subInline icon={s2Ic(S2_I.doc, 13)} title={meta.title} sub={meta.sub}
        actions={<MasterPopupCount>{totalRows} {countWord}{totalRows === 1 ? '' : 's'}</MasterPopupCount>}>
        <MasterPopupSearch block value={search} onChange={setSearch} placeholder={meta.placeholder} />
        <MasterPopupTableBox>{table}</MasterPopupTableBox>
        {totalRows > KYC_PER_PAGE && (
          <MasterPager plain total={totalRows} page={curPage} pageSize={rpp}
            onPage={(p) => setPage(sub, p)} onPageSize={(n) => { setRpp(n); setPage(sub, 1); }} />
        )}
      </MasterPopupCard>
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
