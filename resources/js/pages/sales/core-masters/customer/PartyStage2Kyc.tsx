/* Stage 2 document tabs (Company DD, Owner KYC, Trade Licence): segment-required doc tables and upload popup.
   The segment document table (SegmentRefTable / SegmentRefPanel) is shared with the Supplier form. */
import { Suspense, useEffect, useMemo, useState } from 'react';
import './PartyStage2Kyc.css';
import { lazyPage } from '../../../../utils/lazyPage';
import Tooltip from '../../../../components/ui/Tooltip';
import { Shimmer } from '../../../../components/ui/Shimmer';
import { useToast } from '../../../../contexts/ToastContext';
import { downloadFile } from '../../../../utils/downloadFile';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import '../../../p2p/p2p-master-management/supplier-management/supplier-wizard.css';
import {
  type MasterColumn, TableFooter, MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupCount, MasterPopupSearch,
  MasterPopupTable, MasterPopupTableBox, MasterSubTabs, MasterTable, MkClip, MkCodeChip, MkDash, MkSr, MkTwoLine, MasterFormWait, MasterIcon,
} from '../../../../components/master-kit';

/* Reuses the Supplier form's upload popup; its field styles are scoped by its own .svw-upl-pop class.
   It brings the Supplier KYC kit (~65 KB), so it loads on demand and is warmed while Stage 2 is open. */
const loadUploadPopup = () => import('../../../p2p/p2p-master-management/supplier-management/SegmentDocUploadPopup');
const SegmentRefUploadPopup = lazyPage(() => loadUploadPopup().then(m => ({ default: m.SegmentRefUploadPopup })));
import { type KycSubTab, type DocSubTab, S2_I, s2Ic, S2IssueDate, validateUpload, type ApiSegmentUpload, type SegDocRow, isInactiveSegDoc, INACTIVE_DOC_TIP, type SegmentDocs, type KycDocRowApi, type KycOwnerRowApi } from './partyFormKit';

export const STAGE2_TAB_LABEL: Record<KycSubTab, string> = {
  'company-dd': 'Company Due Diligence', 'owner-kyc': 'Owner KYC', 'trade-licence': 'Trade Licence',
  'bank': 'Bank Details', 'gst': 'GST Scrutiny',
};

const KYC_PER_PAGE = 6;
export const KYC_TAB_META: Record<DocSubTab, { title: string; sub: string; nameCol: string; placeholder: string }> = {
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

/* ═════ Stage 2 document tables ═════ */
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

/* Expiry pill: MM/YYYY coloured by month end (expired red, <= 90 days amber, else green);
   "Varies" amber, other master text (e.g. Lifetime) grey, nothing -> N/A. */
const S2_SPAN = /^(\d+)[\s-]*(day|week|month|year|yr)s?$/i;
const s2AfterSpan = (issue: string | null | undefined, span: string): string | null => {
  const n = span.match(S2_SPAN);
  const t = String(issue ?? '').trim();
  const iso = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const dmy = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  const d = iso ? [iso[1], iso[2], iso[3]] : dmy ? [dmy[3], dmy[2], dmy[1]] : null;
  if (!n || !d) return null;
  const at = new Date(Number(d[0]), Number(d[1]) - 1, Number(d[2]));
  const k = Number(n[1]);
  const unit = n[2].toLowerCase();
  if (unit === 'day' || unit === 'week') at.setDate(at.getDate() + k * (unit === 'week' ? 7 : 1));
  else at.setMonth(at.getMonth() + k * (unit === 'month' ? 1 : 12));
  return `${String(at.getMonth() + 1).padStart(2, '0')}/${at.getFullYear()}`;
};

function S2Expiry({ value, fallback, issue }: { value?: string | null; fallback?: string | null; issue?: string | null }) {
  const span = String(fallback ?? '').trim();
  const my = s2MonthYear(value) ?? (value ? null : s2MonthYear(fallback) ?? s2AfterSpan(issue, span));
  if (!my) {
    const f = String((value || fallback) ?? '').trim();
    if (!value && S2_SPAN.test(span)) return <Tooltip label={`Valid for ${span} from the issuing date`}><span className="acm-s2exp is-na">N/A</span></Tooltip>;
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
      <span className={`acm-s2req-b${mandatory ? ' is-on' : ''}`}>{mandatory && MasterIcon.check(10)}Mandatory</span>
      <span className={`acm-s2req-b${!mandatory ? ' is-on' : ''}`}>{!mandatory && MasterIcon.check(10)}Optional</span>
    </span>
  );
}

/* First issuing authority, then a "+N" badge: hover lists all, click opens the Issuing Authorities popup. */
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
        <MasterPopup className="pty-grad mk-std" size="narrow" zIndex={10020} icon={MasterIcon.file(20, 2.2)} title="Issuing Authorities"
          sub={`${doc ? `${doc} — ` : ''}${list.length} issuing authorities`} onClose={() => setOpen(false)}
          footer={<MasterPopupButton primary onClick={() => setOpen(false)}>Close</MasterPopupButton>}>
          <MasterPopupCard icon={MasterIcon.file(14, 2.2)} title="Issuing Authorities" count={list.length}>
            <MasterPopupTable maxRows={5} alignLeft head={['Sr. No', 'Issuing Authority']}
              rows={list.map((a, i) => [<MkSr key="sr" n={i + 1} />, <MkClip key="a" text={a} max={40} />])} />
          </MasterPopupCard>
        </MasterPopup>
      )}
    </span>
  );
}

/* 40px action button; `up` is the filled teal one. */
function S2ActBtn({ kind, label, icon, onClick, href, disabled }: { kind?: 'up' | 'del' | 'view' | 'edit'; label: string; icon: React.ReactNode; onClick?: (e: React.MouseEvent) => void; href?: string; disabled?: boolean }) {
  const cls = `acm-s2act${kind ? ` acm-s2act--${kind}` : ''}`;
  return (
    <Tooltip label={label}>
      {href
        ? <a href={href} target="_blank" rel="noreferrer" className={cls} aria-label={label} onClick={onClick}>{s2Ic(icon)}</a>
        : <button type="button" className={cls} aria-label={label} onClick={onClick} disabled={disabled}>{s2Ic(icon)}</button>}
    </Tooltip>
  );
}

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


function SegmentRefRowActions({ refKey, docName, docCode, authority, category, uploads, setUploads, persistUpload, locked }: {
  refKey: string;
  locked?: boolean;
  docName: string;
  docCode: string;
  authority?: string | null;
  category: 'kyc' | 'dd' | 'tl';
  uploads: Record<string, SegRefUploadEntry>;
  setUploads: React.Dispatch<React.SetStateAction<Record<string, SegRefUploadEntry>>>;
  persistUpload: (refKey: string, file: File | null, docName: string, opts?: { issueDate?: string; expiryDate?: string }) => Promise<void> | void;
}) {
  const toast = useToast();
  const uploaded = uploads[refKey];
  const [uploadOpen, setUploadOpen] = useState(false);
  /* Resolves once the upload is saved, so the popup's Save keeps its spinner and lock until then. */
  const onPick = async (f: File | undefined, opts?: { issueDate?: string; expiryDate?: string }): Promise<boolean> => {
    if (!f) return false;
    const err = validateUpload(f, 'doc');
    if (err) {
      toast.error('File rejected', err);
      return false;
    }
    setUploads(prev => {
      const existing = prev[refKey];
      if (existing?.url && existing.url.startsWith('blob:')) {
        URL.revokeObjectURL(existing.url);
      }
      return { ...prev, [refKey]: {
        file: f, url: URL.createObjectURL(f), name: f.name,
        issueDate: opts?.issueDate ?? null, expiryDate: opts?.expiryDate ?? null,
      } };
    });
    /* A failed save has already told the user why; the popup stays open. */
    try { await persistUpload(refKey, f, docName, opts); } catch { return false; }
    return true;
  };


  const popup = uploadOpen ? (
    <Suspense fallback={<MasterFormWait />}>
    <SegmentRefUploadPopup
      title={category === 'kyc' ? 'KYC' : category === 'tl' ? 'Trade Licence' : 'Due Diligence'}
      row={{ code: docCode, name: docName, authority: authority ?? null, requirement: 'O' }}
      existing={uploaded ? {
        file: uploaded.file, url: uploaded.file ? uploaded.url : resolveFileUrl(uploaded.url), name: uploaded.name,
        expiry: uploaded.expiryDate ?? undefined, issue: uploaded.issueDate ?? undefined,
      } : undefined}
      onClose={() => setUploadOpen(false)}
      onSubmit={async (f, expiryDate, issueDate) => { if (await onPick(f, { issueDate, expiryDate })) setUploadOpen(false); }}
      /* Only the dates changed: saved without the file (QA #119 - re-sending the stored file failed silently). */
      onKeepFile={async (expiryDate, issueDate) => {
        try { await persistUpload(refKey, null, docName, { issueDate, expiryDate }); } catch { return; }
        setUploadOpen(false);
      }}
    />
    </Suspense>
  ) : null;

  if (!uploaded) {
    return (
      <div className="acm-s2acts">
        {popup}
        <S2ActBtn kind="up" label={locked ? INACTIVE_DOC_TIP : 'Upload'} icon={S2_I.up} disabled={locked} onClick={() => setUploadOpen(true)} />
      </div>
    );
  }
  return (
    <div className="acm-s2acts">
      {popup}
      <S2ActBtn kind="view" label={`View ${uploaded.name}`} icon={S2_I.eye} href={uploaded.url} />
      <S2ActBtn label={`Download ${uploaded.name}`} icon={S2_I.dl} href={uploaded.url} onClick={e => { e.preventDefault(); void downloadFile(uploaded.url, uploaded.name); }} />
      <S2ActBtn label={locked ? INACTIVE_DOC_TIP : 'Re-upload (replace file)'} icon={S2_I.re} disabled={locked} onClick={() => setUploadOpen(true)} />
    </div>
  );
}

const S2_TAB_ICON: Record<KycSubTab, React.ReactNode> = {
  'company-dd':    MasterIcon.file.paths,
  'owner-kyc':     <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="11" r="2.5" /><line x1="14" y1="10" x2="18" y2="10" /><line x1="14" y1="14" x2="18" y2="14" /><path d="M5.5 17a3.5 3.5 0 0 1 7 0" /></>,
  'trade-licence': <><circle cx="12" cy="8" r="6" /><polyline points="8.2 13.9 7 22 12 19 17 22 15.8 13.9" /></>,
  'bank':          <><line x1="3" y1="22" x2="21" y2="22" /><line x1="6" y1="18" x2="6" y2="11" /><line x1="10" y1="18" x2="10" y2="11" /><line x1="14" y1="18" x2="14" y2="11" /><line x1="18" y1="18" x2="18" y2="11" /><polygon points="12 2 20 7 4 7" /></>,
  'gst':           <><path d="M12 2l8 4v6c0 5-3.5 8-8 10-4.5-2-8-5-8-10V6z" /><path d="M9 12l2 2 4-4" /></>,
};
/** The Company DD / Owner KYC / Trade Licence card of the Customer, Consignee and Supplier forms. */
export function KycDocCard({ sub, count, countWord = 'document', children }: { sub: DocSubTab; count: number; countWord?: string; children: React.ReactNode }) {
  const meta = KYC_TAB_META[sub];
  return (
    <MasterPopupCard subInline icon={MasterIcon.file(13, 2.2)} title={meta.title} sub={meta.sub}
      actions={<MasterPopupCount>{count} {countWord}{count === 1 ? '' : 's'}</MasterPopupCount>}>
      {children}
    </MasterPopupCard>
  );
}
export function KycTabRail({ tabs, sub, setSub }: { tabs: KycSubTab[]; sub: KycSubTab; setSub: (s: KycSubTab) => void }) {
  return <MasterSubTabs ariaLabel="Documents" tabs={tabs.map(s => ({ key: s, label: STAGE2_TAB_LABEL[s], icon: s2Ic(S2_TAB_ICON[s], 12) }))} value={sub} onChange={setSub} />;
}
/* ═════ Segment document table (Customer, Consignee, Supplier) ═════ */
/** A segment-rule document as the table shows it. */
export type SegRefDoc = { code: string; name: string; authority: string; expiry: string; status: 'mandatory' | 'optional'; inactive: boolean };
export const segRefDocsOf = (rows: SegDocRow[], uploads: Record<string, SegRefUploadEntry>, tabKey: string): SegRefDoc[] => rows
  .filter(d => !isInactiveSegDoc(d) || !!uploads[`${tabKey}::${d.code}`])
  .map(d => ({
    code: d.code, name: d.name, authority: d.authority ?? '—', expiry: d.expiry ?? 'N/A',
    status: d.requirement === 'M' ? 'mandatory' : 'optional', inactive: isInactiveSegDoc(d),
  }));

type SegRefTableProps = {
  /** Uploads are keyed "<tabKey>::<doc code>". */
  tabKey: string;
  category: 'kyc' | 'dd' | 'tl';
  nameCol: string;
  uploads: Record<string, SegRefUploadEntry>;
  setUploads: React.Dispatch<React.SetStateAction<Record<string, SegRefUploadEntry>>>;
  persistUpload: (refKey: string, file: File | null, docName: string, opts?: { issueDate?: string; expiryDate?: string }) => Promise<void> | void;
};

const SR_COL_W = 56;
const segRefColumns = ({ tabKey, category, nameCol, uploads, setUploads, persistUpload }: SegRefTableProps, start: number): MasterColumn<SegRefDoc>[] => [
  { key: 'sr', label: 'Sr No', width: SR_COL_W, render: (_r, i) => <MkSr pad n={start + i + 1} /> },
  { key: 'code', label: 'Document Code', width: 110, render: dl => <MkCodeChip>{dl.code}</MkCodeChip> },
  { key: 'name', label: nameCol, width: 244, align: 'left', render: dl => <MkTwoLine title={dl.name.length > 32 ? <MkClip text={dl.name} max={32} /> : (dl.name || '—')} sub={dl.inactive ? 'Inactive in CLM master' : undefined} /> },
  { key: 'auth', label: 'Issuing Authority', width: 200, align: 'left', render: dl => <S2Authority value={dl.authority} doc={dl.name || undefined} /> },
  { key: 'idate', label: 'Issuing Date', width: 96, render: dl => <S2IssueDate value={uploads[`${tabKey}::${dl.code}`]?.issueDate} /> },
  { key: 'exp', label: 'Expiry', width: 100, render: dl => <S2Expiry value={uploads[`${tabKey}::${dl.code}`]?.expiryDate} fallback={dl.expiry} issue={uploads[`${tabKey}::${dl.code}`]?.issueDate} /> },
  { key: 'req', label: 'Requirement', width: 200, render: dl => <S2Requirement mandatory={dl.status === 'mandatory'} /> },
  { key: 'act', label: 'Actions', width: 156, render: dl => (
    <SegmentRefRowActions refKey={`${tabKey}::${dl.code}`} docName={dl.name} docCode={dl.code} authority={dl.authority}
      category={category} uploads={uploads} setUploads={setUploads} persistUpload={persistUpload} locked={dl.inactive} />
  ) },
];

/** One page of segment documents; `start` is the first row's index (for Sr No). */
export function SegmentRefTable({ rows, start, empty, scrolls, ...props }: SegRefTableProps & { rows: SegRefDoc[]; start: number; empty: string; scrolls?: boolean }) {
  return <MasterTable<SegRefDoc> rows={rows} rowKey={dl => dl.code} rowClassName={dl => (dl.inactive ? 'acm-s2row-off' : undefined)} columns={segRefColumns(props, start)} empty={empty} scrolls={scrolls} />;
}

/** Search, table and pager for a form that has no Stage 2 card of its own around the table (the Supplier form). */
export function SegmentRefPanel({ docs, placeholder, loading, ...props }: SegRefTableProps & { docs: SegRefDoc[]; placeholder: string; loading?: boolean }) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [rpp, setRpp] = useState(KYC_PER_PAGE);
  const q = search.toLowerCase().trim();
  const filtered = useMemo(() => (q
    ? docs.filter(d => d.code.toLowerCase().includes(q) || d.name.toLowerCase().includes(q) || d.authority.toLowerCase().includes(q))
    : docs), [docs, q]);
  const curPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / rpp)));
  const start = (curPage - 1) * rpp;
  return (
    <>
      <MasterPopupSearch block value={search} onChange={setSearch} placeholder={placeholder} />
      <MasterPopupTableBox>
        {loading
          ? <MasterTable<number> rows={[1, 2, 3, 4]} rowKey={r => r} empty="" columns={segRefColumns(props, 0).map(c => ({ ...c, render: () => <Shimmer height={12} width="70%" radius={4} /> })) as MasterColumn<number>[]} />
          : <SegmentRefTable {...props} rows={filtered.slice(start, start + rpp)} start={start}
              empty={q ? 'No reference documents match your search.' : 'No standard documents are configured for this segment yet.'} />}
      </MasterPopupTableBox>
      {!loading && filtered.length > KYC_PER_PAGE && (
        <TableFooter plain total={filtered.length} page={curPage} pageSize={rpp}
          onPage={setPage} onPageSize={(n) => { setRpp(n); setPage(1); }} />
      )}
    </>
  );
}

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
    persistSegmentRefUpload: (refKey: string, file: File | null, docName: string, opts?: { issueDate?: string; expiryDate?: string }) => Promise<void> | void;
    onEditDoc:     (id:number) => void;
    onDeleteDoc:   (id:number) => void;
    onEditOwner:   (id:number) => void;
    onDeleteOwner: (id:number) => void;
  }) {
  const meta = KYC_TAB_META[sub];
  /* Warm the upload popup in idle time while Stage 2 is open, so the first "Upload" opens at once. */
  useEffect(() => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    const warm = () => { void loadUploadPopup(); };
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(warm, { timeout: 3000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = window.setTimeout(warm, 1000);
    return () => window.clearTimeout(t);
  }, []);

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
    if (sub === 'company-dd')   return segRefDocsOf(segmentDocs.dd || [], segmentRefUploads, sub);
    if (sub === 'owner-kyc')    return segRefDocsOf(segmentDocs.kyc || [], segmentRefUploads, sub);
    if (sub === 'trade-licence') return segRefDocsOf(segmentDocs.tl || [], segmentRefUploads, sub);
    return [];
  }, [sub, segmentDocs, segmentRefUploads]);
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
  type OwnerRow = typeof ownerSlice[number];
  const srCol = { key: 'sr', label: 'Sr No', width: SR_COL_W, render: (_r: unknown, i: number) => <MkSr pad n={start + i + 1} /> };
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
    ? <MasterTable<number> scrolls rows={[1, 2, 3, 4]} rowKey={r => r} empty="" columns={isOwners ? shimmerOf(ownerCols) : shimmerOf(docCols)} />
    : showSegmentRef
      ? <SegmentRefTable scrolls rows={legacySlice} start={start} tabKey={sub} nameCol={nameCol}
          category={sub === 'owner-kyc' ? 'kyc' : sub === 'trade-licence' ? 'tl' : 'dd'}
          uploads={segmentRefUploads} setUploads={setSegmentRefUploads} persistUpload={persistSegmentRefUpload}
          empty={q ? 'No reference documents match your search.' : 'No standard documents are configured for this segment yet.'} />
      : isOwners
        ? <MasterTable<OwnerRow> scrolls rows={ownerSlice} rowKey={o => o.id} columns={ownerCols}
            empty={q ? 'No owners match your search.' : 'No owners captured yet. Click "+ Add Owner KYC Document" to add one.'} />
        : <MasterTable<DocRow> scrolls rows={docSlice} rowKey={d => d.id} columns={docCols}
            empty={q ? 'No documents match your search.' : 'No documents in this bucket yet.'} />;
  const countWord = (!showSegmentRef && isOwners) ? 'owner' : 'document';

  return (
    <div className="acm-kyc-stage acm-s2">
      <KycDocCard sub={sub} count={totalRows} countWord={countWord}>
        <MasterPopupSearch block value={search} onChange={setSearch} placeholder={meta.placeholder} />
        <MasterPopupTableBox>{table}</MasterPopupTableBox>
        {totalRows > KYC_PER_PAGE && (
          <TableFooter plain total={totalRows} page={curPage} pageSize={rpp}
            onPage={(p) => setPage(sub, p)} onPageSize={(n) => { setRpp(n); setPage(sub, 1); }} />
        )}
      </KycDocCard>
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
