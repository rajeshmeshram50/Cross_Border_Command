import { Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import JSZip from 'jszip';
import { saveAs } from 'file-saver';
import api from '../../../api';
import { LeadTableSkeleton } from './leadMeta';
import { useToast } from '../../../contexts/ToastContext';
import { downloadFile } from '../../../utils/downloadFile';
import { lazyPage } from '../../../utils/lazyPage';
import { resolveFileUrl } from '../../../utils/resolveFileUrl';
import {
  MasterFormWait, MasterIcon, MasterPopup, MasterPopupAction, MasterPopupButton, MasterPopupCard, MasterPopupEmpty, MasterPopupNote,
  MasterPopupSearch, MasterTabs, MkAction, MkActions, MkClip, MkCode,
} from '../../../components/master-kit';
import { VaultDocSection, vaultStatusPills } from '../../../components/evidence-vault/VaultDocSection';
import { VaultDocTable } from '../../../components/evidence-vault/VaultDocTable';
import { VaultEmpty } from '../../../components/evidence-vault/VaultEmpty';
import type { VaultDoc } from '../../../components/evidence-vault/vaultTypes';
import { vaultUploadUrl, vaultUrl } from '../../../components/evidence-vault/vaultConfig';
import './salesOpportunities.css';

const UploadPopup = lazyPage(() => import('../../p2p/p2p-master-management/supplier-management/SegmentDocUploadPopup').then(m => ({ default: m.SegmentRefUploadPopup })));

export interface LeadVaultTarget {
  ownerType: 'customer' | 'consignee';
  id: string;
  db_id: number;
  company: string;
}

type TabKey = 'dd' | 'kyc' | 'tl';
type StdDocs = { company_dd: VaultDoc[]; owner_kyc: VaultDoc[]; trade_licenses: VaultDoc[]; same_as_customer?: boolean };
type Ref = { label: string; value?: string; chip?: string; relation?: 'same' | 'diff' };

const svg = (body: ReactNode, size = 14) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{body}</svg>
);
const DOC_CHECK = <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><polyline points="9 15 11 17 15 13" /></>;
const LICENSE = <><rect x="3" y="4" width="18" height="16" rx="2" /><line x1="7" y1="9" x2="17" y2="9" /><line x1="7" y1="13" x2="13" y2="13" /></>;
const AWARD = <><circle cx="12" cy="8" r="6" /><path d="M15.477 12.89L17 22l-5-3-5 3 1.523-9.11" /></>;
const BACK = <><line x1="19" y1="12" x2="5" y2="12" /><polyline points="12 19 5 12 12 5" /></>;

const TABS: { key: TabKey; label: string; sub: string; icon: ReactNode; rows: keyof Omit<StdDocs, 'same_as_customer'>; upload: string }[] = [
  { key: 'dd', label: 'Company Due Diligence', sub: 'Business registration, tax, compliance & identity documents', icon: MasterIcon.home(14, 2.2), rows: 'company_dd', upload: 'Due Diligence' },
  { key: 'kyc', label: 'Owner KYC Details', sub: 'Owner & director identity verification documents', icon: MasterIcon.user(14, 2.2), rows: 'owner_kyc', upload: 'KYC' },
  { key: 'tl', label: 'Trade Licenses', sub: 'Export / import licenses & regulatory permits', icon: svg(LICENSE), rows: 'trade_licenses', upload: 'Trade Licence' },
];

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const isoOf = (v?: string | null) => {
  const s = (v ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  const mon = m ? MONTHS.indexOf(m[2].toLowerCase()) + 1 : 0;
  return m && mon ? `${m[3]}-${String(mon).padStart(2, '0')}-${m[1].padStart(2, '0')}` : undefined;
};
const errorOf = (e: unknown, fallback: string) => {
  const d = (e as { response?: { data?: { message?: string; errors?: Record<string, string[]> } } })?.response?.data;
  return d?.errors?.attachment?.[0] || d?.message || fallback;
};
const sameOrigin = (url: string) => {
  try { return resolveFileUrl(new URL(url, window.location.origin).pathname); } catch { return resolveFileUrl(url) || url; }
};

export const docRefs = (refs: Ref[]) => (
  <div className="mk-stm-refs so-refs">
    {refs.map(r => (
      <div key={r.label} className="mk-stm-ref">
        <small>{r.label}</small>
        <span>{r.relation
          ? <em className={`so-ref-rel is-${r.relation}`}>Customer {r.relation === 'same' ? '=' : '≠'} Consignee</em>
          : <><MkClip text={r.value || '—'} max={refs.length > 3 ? 21 : 26} />{r.chip && <em>{r.chip}</em>}</>}</span>
      </div>
    ))}
  </div>
);

export default function LeadEvidenceVaultModal({ target, oppId, refs, scopeCustomerId, onOpenCustomer, onBack, backLabel, onClose }: {
  target: LeadVaultTarget;
  oppId: string;
  refs: Ref[];
  scopeCustomerId?: number | null;
  onOpenCustomer?: () => void;
  onBack?: () => void;
  backLabel?: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const { ownerType, db_id: ownerId, id: code, company } = target;
  const noun = ownerType === 'consignee' ? 'Consignee' : 'Customer';
  const [data, setData] = useState<StdDocs | null>(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<TabKey>('dd');
  const [q, setQ] = useState('');
  const [upload, setUpload] = useState<VaultDoc | null>(null);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    const params = { docs: 1, ...(ownerType === 'consignee' && scopeCustomerId ? { scope_customer_id: scopeCustomerId } : {}) };
    const r = await api.get<{ data?: Partial<StdDocs> | null }>(vaultUrl(ownerType, ownerId), { params });
    const d = r.data?.data ?? {};
    return { company_dd: d.company_dd ?? [], owner_kyc: d.owner_kyc ?? [], trade_licenses: d.trade_licenses ?? [], same_as_customer: !!d.same_as_customer } as StdDocs;
  }, [ownerType, ownerId, scopeCustomerId]);

  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setData(null);
    setFailed(false);
    load().then(d => { if (live) setData(d); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [load, tick]);

  const meta = TABS.find(t => t.key === tab)!;
  const mirrored = ownerType === 'consignee' && !!data?.same_as_customer;
  const all = useMemo(() => data?.[meta.rows] ?? [], [data, meta.rows]);
  const needle = q.trim().toLowerCase();
  const rows = useMemo(() => (needle
    ? all.filter(d => [d.name, d.reference, d.doc_code, d.authority, d.status, d.requirement === 'M' ? 'mandatory' : 'optional', d.attachment].join(' ').toLowerCase().includes(needle))
    : all), [all, needle]);

  const save = async (file: File | null, expiry?: string, issue?: string) => {
    if (!upload?.doc_code || saving) return;
    setSaving(true);
    try {
      const fd = new FormData();
      fd.append('category', tab);
      fd.append('doc_code', upload.doc_code);
      fd.append('doc_name', upload.name || upload.doc_code);
      if (file) fd.append('attachment', file);
      if (issue) fd.append('issue_date', issue);
      if (expiry) fd.append('expiry_date', expiry);
      await api.post(vaultUploadUrl(ownerType, ownerId), fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setUpload(null);
      toast.success(file ? 'Document uploaded' : 'Dates updated', file ? `${file.name} has been attached.` : `${upload.name} has been updated.`);
      setData(await load().catch(() => data));
    } catch (e) {
      toast.error('Upload failed', errorOf(e, 'The file could not be uploaded. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  const exportAll = async () => {
    if (!data) return;
    setExporting(true);
    try {
      const zip = new JSZip();
      let added = 0, failedFiles = 0;
      for (const t of TABS) {
        const dir = zip.folder(t.label)!;
        for (const d of data[t.rows]) {
          if (!d.attachment_url) continue;
          try {
            const res = await fetch(sameOrigin(d.attachment_url));
            if (!res.ok) throw new Error(String(res.status));
            added++;
            dir.file(`${String(added).padStart(2, '0')}_${(d.attachment || `${d.name}.pdf`).replace(/[\\/:*?"<>|]+/g, '_')}`, await res.blob());
          } catch { failedFiles++; }
        }
      }
      if (!added) {
        toast.warning('Nothing to export', failedFiles ? `${failedFiles} file(s) could not be downloaded.` : 'No documents have been uploaded yet.');
        return;
      }
      saveAs(await zip.generateAsync({ type: 'blob' }), `StandardDocuments_${code.replace(/[^\w-]/g, '_')}.zip`);
      toast.success('Exported', `${added} file(s) saved in one ZIP${failedFiles ? ` · ${failedFiles} skipped` : ''}.`);
    } catch {
      toast.error('Export failed', 'Could not build the ZIP file.');
    } finally {
      setExporting(false);
    }
  };

  const actions = (d: VaultDoc) => (
    <MkActions>
      {d.attachment_url && <MkAction icon={MasterIcon.eyeWide(null)} label={`View ${d.name}`} onClick={() => window.open(d.attachment_url!, '_blank', 'noopener')} />}
      <MkAction soft={!!d.attachment_url} icon={d.attachment_url ? MasterIcon.revert(null) : MasterIcon.upload(null)}
        label={d.doc_code ? `${d.attachment_url ? 'Re-upload' : 'Upload'} ${d.name}` : 'This document has no code to upload against'} disabled={!d.doc_code} onClick={() => setUpload(d)} />
      {d.certificate_url && <MkAction soft icon={svg(AWARD)} label="Certificate of Completion" onClick={() => window.open(d.certificate_url!, '_blank', 'noopener')} />}
    </MkActions>
  );

  return (
    <>
      <MasterPopup formHeader width={1320} icon={svg(DOC_CHECK, 22)} title={`${noun} Standard Documents · ${oppId}`} sub={`KYC, due diligence & trade licences of ${code}`} onClose={onClose}
        headerActions={docRefs(refs)}
        footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>Documents of <MkCode code={code} /> · managed in the {noun} Master</MasterPopupNote>}
        footer={<>
          {onBack && <MasterPopupButton onClick={onBack}>{svg(BACK)}{backLabel}</MasterPopupButton>}
          {!mirrored && <MasterPopupButton busy={exporting} disabled={!data} onClick={() => void exportAll()}>{!exporting && MasterIcon.download(14, 2.2)}{exporting ? 'Exporting…' : 'Export All'}</MasterPopupButton>}
          <MasterPopupButton primary onClick={onClose}>{MasterIcon.check(14, 2.6)}Done</MasterPopupButton>
        </>}>
        {mirrored ? (
          <MasterPopupCard icon={svg(DOC_CHECK)} title="Standard Documents" sub={company}
            actions={onOpenCustomer && <MasterPopupAction onClick={onOpenCustomer}>{MasterIcon.user(13, 2.2)}Open Customer Documents</MasterPopupAction>}>
            <MasterPopupEmpty className="so-blank" icon={MasterIcon.info(20)} title="Same as Customer">
              This consignee is the same company as its customer, so its documents are kept in the customer documents.
            </MasterPopupEmpty>
          </MasterPopupCard>
        ) : <>
          <div className="so-std-bar">
            <MasterTabs<TabKey> ariaLabel="Document type" value={tab} onChange={setTab}
              tabs={TABS.map(t => ({ key: t.key, label: t.label, icon: t.icon, count: data?.[t.rows].length }))} />
            <MasterPopupSearch value={q} onChange={setQ} placeholder="Search document name, number, authority or status…" />
          </div>
          <VaultDocSection icon={meta.icon} title={meta.label} sub={`${meta.sub} · ${company}`} pills={vaultStatusPills(all)} count={data ? all.length : undefined}>
            {failed ? (
              <MasterPopupEmpty className="so-blank" icon={MasterIcon.warning(20)} title="Could not load the documents">
                <MasterPopupAction onClick={() => setTick(t => t + 1)}>{MasterIcon.revert(13, 2.2)}Try Again</MasterPopupAction>
              </MasterPopupEmpty>
            ) : !data ? (
              <VaultDocTable rows={[]} authorityLabel="Issuing Authority" renderActions={actions} skeleton={cols => <LeadTableSkeleton columns={cols.map(c => (c.key === 'name' ? { ...c, key: 'doc' } : c))} rows={5} />} />
            ) : (
              <VaultDocTable alwaysFooter key={`${tab}:${needle}`} rows={rows} authorityLabel="Issuing Authority" renderActions={actions}
                onDownload={d => void downloadFile(d.attachment_url, d.attachment || undefined)}
                empty={<VaultEmpty title={needle ? `No documents match “${q.trim()}”` : 'No documents in this category yet'} />} />
            )}
          </VaultDocSection>
        </>}
      </MasterPopup>
      {upload && (
        <Suspense fallback={<MasterFormWait />}>
          <UploadPopup
            title={meta.upload}
            subtitle={<><MkClip text={upload.name} max={40} /> — <MkClip text={company} max={40} /></>}
            row={{ code: upload.reference || upload.doc_code || '', name: upload.name, authority: upload.authority && upload.authority !== '—' ? upload.authority : null, requirement: upload.requirement === 'M' ? 'M' : 'O' }}
            existing={upload.attachment_url ? {
              file: null, url: resolveFileUrl(upload.attachment_url), name: upload.attachment || 'Attachment',
              expiry: isoOf(upload.expiry_date), issue: isoOf(upload.issue_date),
            } : undefined}
            onClose={() => { if (!saving) setUpload(null); }}
            onSubmit={(f, expiry, issue) => save(f, expiry, issue)}
            onKeepFile={(expiry, issue) => save(null, expiry, issue)}
          />
        </Suspense>
      )}
    </>
  );
}
