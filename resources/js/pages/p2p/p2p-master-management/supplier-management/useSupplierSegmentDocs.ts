/* Supplier Step 2: the documents the supplier's segments require, and the files uploaded against them.
 *
 * - segmentDocs: per category (kyc / dd / tl / td / qc), the documents the DCP rules of the picked segments
 *   ask for (GET /clm/segment-rules/for-segments), merged across segments; Mandatory wins over Optional.
 * - tradeDocRows: the Trade Documents among them that the Supplier party library has (sent with onSubmit).
 * - uploads: the file attached to each document row, keyed "<tab>::<doc code>" (tab = company / owner / license).
 * - persistUpload: saves one file (POST /segment-uploads/supplier/{id}).
 */
import { useEffect, useRef, useState } from 'react';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import type { SegDocType } from '../../../../hooks/useRuledSegments';
import type { SegRefUploadEntry } from '../../../sales/core-masters/customer/PartyStage2Kyc';
import type { SegUploadRef } from './useSupplierEditLoad';
import { isInactiveSegDoc } from '../../../sales/core-masters/customer/partyFormKit';

/** A Trade Document row of the supplier (sent with the form's onSubmit). */
export type TradeDocRow = {
  code: string;
  name: string;
  db_id: number | null;
  sendForSignature: boolean;
  status: 'N/A' | 'Sent' | 'Signed' | 'inprogress' | 'completed' | 'declined' | 'recalled' | 'expired';
  attachment: File | null;
  attachmentName: string;
  signatureRequestId?: number;
  signedUrl?: string;
  certificateUrl?: string;
  cooldownActive?: boolean;
  reminder_count?: number;
  last_reminder_sent_at?: string | null;
};

type DocCategory = 'kyc' | 'dd' | 'tl' | 'td' | 'qc';
/** One required document from a segment's DCP rule. */
export type SegDocRow = {
  id: number; code: string; name: string;
  authority?: string | null; authority_list?: string[] | null; expiry?: string | null; status?: string;
  requirement: 'M' | 'O';
};
export type SegmentDocs = Record<DocCategory, SegDocRow[]>;
const EMPTY_SEG_DOCS: SegmentDocs = { kyc: [], dd: [], tl: [], td: [], qc: [] };

/* Step 2 tab <-> upload category (the API's names). */
const TAB_TO_CATEGORY: Record<string, 'kyc' | 'dd' | 'tl'> = { company: 'dd', owner: 'kyc', license: 'tl' };
const CATEGORY_TO_TAB: Record<string, string> = { dd: 'company', kyc: 'owner', tl: 'license' };

/* Wait this long after the last segment pick before fetching the rules. */
const FETCH_DELAY_MS = 350;
/* The for-segments API takes at most this many ids per call. */
const SEGMENTS_PER_CALL = 50;

const isBlob = (url?: string) => !!url && url.startsWith('blob:');

/** The documents of every picked segment, merged by code; a document Mandatory in any segment stays Mandatory. */
function mergeCategory(perSegment: Partial<SegmentDocs>[], cat: DocCategory): SegDocRow[] {
  const byCode = new Map<string, SegDocRow>();
  for (const rules of perSegment) {
    for (const doc of Array.isArray(rules?.[cat]) ? rules[cat]! : []) {
      const seen = byCode.get(doc.code);
      if (!seen) byCode.set(doc.code, doc);
      else if (seen.requirement !== 'M' && doc.requirement === 'M') byCode.set(doc.code, { ...seen, requirement: 'M' });
    }
  }
  return Array.from(byCode.values());
}

export function useSupplierSegmentDocs(opts: {
  /** Fetch the documents (Step 2 on, or any Edit). */
  enabled: boolean;
  segment: string[];
  docType: SegDocType;
  /** The first Supplier Type: picks the Supplier party's trade-document library. */
  vendorType: string;
  /** The saved supplier's id; uploads need one. */
  ownerId: number | null;
  /** After an upload: its "<category>|<doc code>" key, so the segment counts it as having documents. */
  onUploaded: (key: string) => void;
  keepInactive: boolean;
}) {
  const { enabled, segment, docType, vendorType, ownerId, onUploaded, keepInactive } = opts;
  const toast = useToast();
  const [segmentDocs, setSegmentDocs] = useState<SegmentDocs>(EMPTY_SEG_DOCS);
  const [loading, setLoading] = useState(false);
  const [tradeDocRows, setTradeDocRows] = useState<TradeDocRow[]>([]);
  const [uploads, setUploads] = useState<Record<string, SegRefUploadEntry>>({});
  /* Edit: the files the supplier already has, applied once the effects below have run (see the last effect). */
  const [savedUploads, setSavedUploads] = useState<SegUploadRef[] | null>(null);

  /* A segment change drops files picked but not saved yet (blob: links); saved files stay. Skips the first run. */
  const segmentSeen = useRef(false);
  useEffect(() => {
    if (!segmentSeen.current) { segmentSeen.current = true; return; }
    setUploads(prev => {
      const kept: Record<string, SegRefUploadEntry> = {};
      for (const [key, u] of Object.entries(prev)) {
        if (u?.url && !isBlob(u.url)) { kept[key] = u; continue; }
        URL.revokeObjectURL(u.url);
      }
      return kept;
    });
  }, [segment]);

  /* The rules of the picked segments: answers cached per segment (and per party library); a failed one is retried next time. */
  const cache = useRef(new Map<string, Promise<unknown>>());
  useEffect(() => {
    if (!enabled) return;
    const ids = segment.map(Number).filter(n => Number.isFinite(n) && n > 0);
    if (ids.length === 0) { setSegmentDocs(EMPTY_SEG_DOCS); setTradeDocRows([]); setLoading(false); return; }

    let cancelled = false;
    setLoading(true);
    const cached = <T,>(key: string, load: () => Promise<T>): Promise<T> => {
      const hit = cache.current.get(key) as Promise<T> | undefined;
      if (hit) return hit;
      const p = load().catch(err => { cache.current.delete(key); throw err; });
      cache.current.set(key, p);
      return p;
    };
    const rulesKey = (id: number) => `rules:${id}:${docType}`;
    /* One call for the segments not fetched yet (in chunks of SEGMENTS_PER_CALL); each segment's answer cached on its own. */
    const segmentRules = () => {
      const missing = ids.filter(id => !cache.current.has(rulesKey(id)));
      for (let i = 0; i < missing.length; i += SEGMENTS_PER_CALL) {
        const chunk = missing.slice(i, i + SEGMENTS_PER_CALL);
        const batch = api.get<{ data?: Record<string, Partial<SegmentDocs>> }>('/clm/segment-rules/for-segments', {
          params: { segment_ids: chunk.join(','), document_type: docType },
        }).then(r => r.data?.data ?? {});
        chunk.forEach(id => { cached(rulesKey(id), () => batch.then(d => d[String(id)] ?? {})).catch(() => { }); });
      }
      return Promise.all(ids.map(id => cached<Partial<SegmentDocs>>(rulesKey(id), () => Promise.resolve({})).catch((): Partial<SegmentDocs> => ({}))));
    };
    /* The Supplier party's trade-document library: only these trade documents apply to a supplier. */
    const partyLibrary = () => cached(`party:${vendorType}`, () =>
      api.get('/clm/trade-doc-library/for-party/supplier', { params: { view: 'list', ...(vendorType ? { vendor_type: vendorType } : {}) } })
        .then(r => (Array.isArray(r.data?.data) ? r.data.data : []) as Array<{ code: string; id: number }>))
      .catch(() => [] as Array<{ code: string; id: number }>);

    const timer = window.setTimeout(() => Promise.all([segmentRules(), partyLibrary()]).then(([perSegment, library]) => {
      if (cancelled) return;
      const libraryId = new Map(library.map(p => [p.code, p.id]));
      const tradeDocs = mergeCategory(perSegment, 'td').filter(d => libraryId.has(d.code));
      const listed = (cat: DocCategory) => mergeCategory(perSegment, cat).filter(d => keepInactive || !isInactiveSegDoc(d));
      setSegmentDocs({
        kyc: listed('kyc'),
        dd: listed('dd'),
        tl: listed('tl'),
        td: tradeDocs,
        qc: mergeCategory(perSegment, 'qc'),
      });
      setTradeDocRows(tradeDocs.map(d => ({
        code: d.code,
        name: d.name,
        db_id: libraryId.get(d.code) ?? null,
        sendForSignature: d.requirement === 'M',
        status: 'N/A' as const,
        attachment: null,
        attachmentName: '',
      })));
    }).finally(() => { if (!cancelled) setLoading(false); }), FETCH_DELAY_MS);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [enabled, segment, docType, vendorType, keepInactive]);

  /* Edit: show the files the supplier already has. Runs after the segment effect above, so they are not dropped. */
  useEffect(() => {
    if (!savedUploads || savedUploads.length === 0) return;
    const fromServer: Record<string, SegRefUploadEntry> = {};
    for (const x of savedUploads) {
      const tab = CATEGORY_TO_TAB[x.category];
      if (!tab || !x.doc_code) continue;
      fromServer[`${tab}::${x.doc_code}`] = {
        file: null,
        url: x.attachment_url || '',
        name: x.attachment_name || '',
        expiryDate: x.expiry_date || null,
        issueDate: x.issue_date || null,
      };
    }
    if (Object.keys(fromServer).length > 0) setUploads(fromServer);
  }, [savedUploads]);

  /** Drops one upload entry, freeing its blob: preview link. */
  const dropUpload = (refKey: string) => setUploads(prev => {
    if (isBlob(prev[refKey]?.url)) URL.revokeObjectURL(prev[refKey].url);
    const next = { ...prev };
    delete next[refKey];
    return next;
  });

  /** Saves one file against a segment document; on failure the row is cleared and the error re-thrown. */
  const persistUpload = async (refKey: string, file: File, docName: string, dates: { issueDate?: string; expiryDate?: string } = {}) => {
    if (!ownerId) {
      toast.error('Save Step 1 first', 'The supplier has to exist before documents can be attached to it. Save Supplier Legal Identity, then upload.');
      throw new Error('vendor not saved');
    }
    const [tab, docCode] = refKey.split('::');
    const category = TAB_TO_CATEGORY[tab];
    if (!category || !docCode) return;
    const fd = new FormData();
    fd.append('category', category);
    fd.append('doc_code', docCode);
    fd.append('doc_name', docName || docCode);
    if (dates.issueDate) fd.append('issue_date', dates.issueDate);
    if (dates.expiryDate) fd.append('expiry_date', dates.expiryDate);
    fd.append('attachment', file);
    try {
      const { data } = await api.post(`/segment-uploads/supplier/${ownerId}`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      onUploaded(`${category}|${docCode}`);
      const row = data?.data;
      if (row?.attachment_url) {
        setUploads(prev => {
          if (isBlob(prev[refKey]?.url)) URL.revokeObjectURL(prev[refKey].url);
          return {
            ...prev,
            [refKey]: {
              file: null, url: row.attachment_url, name: row.attachment_name || file.name,
              expiryDate: row.expiry_date || dates.expiryDate || null, issueDate: row.issue_date || dates.issueDate || null,
            },
          };
        });
      }
    } catch (err) {
      const res = (err as { response?: { status?: number; data?: { message?: string; errors?: Record<string, string[]> } } })?.response;
      const detail = res?.data?.errors ? Object.values(res.data.errors).flat()[0] : res?.data?.message;
      toast.error(res?.status === 403 ? 'Not allowed' : 'Upload failed', detail || 'The document could not be saved. Please try again.');
      dropUpload(refKey);
      throw err;
    }
  };

  return {
    segmentDocs, loading, tradeDocRows,
    uploads, setUploads, persistUpload,
    /** Edit: the supplier's saved segment files (GET /vendors/{id} segment_uploads). */
    fillFromVendor: setSavedUploads,
  };
}
