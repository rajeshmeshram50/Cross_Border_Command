/* Master data shared by the P2P master screens (Product, Service): CLM segments and the GST (%) master. */
import api from '../../../api';
import type { SegmentForm } from '../../clm/compliance/ClmSegmentPage';

/* ── CLM segments ── */

/** A segment's regulatory level from its stored status ('High' / 'Low' and older spellings). */
export const segmentReg = (v?: string | null): 'highly' | 'less' | null => {
  const s = String(v ?? '').trim().toLowerCase();
  if (s === 'high' || s === 'highly') return 'highly';
  if (s === 'low' || s === 'less') return 'less';
  return null;
};

/* The CLM segment list, shared by the list pages, the filter drawers and the forms (one cached
   request). `lite`: the same rows without the per-segment usage lookups (in_use / used_in),
   which nothing here reads. */
export type SegmentRow = { id: number; name?: string; code?: string; regulatory_status?: string | null };
let segRowsPromise: Promise<SegmentRow[]> | null = null;
export function loadSegmentRows(force = false): Promise<SegmentRow[]> {
  if (!segRowsPromise || force) {
    const p = api.get<{ data?: SegmentRow[] }>('/clm/segments', { params: { lite: 1 } }).then(r => r.data?.data ?? []);
    p.catch(() => { if (segRowsPromise === p) segRowsPromise = null; });
    segRowsPromise = p;
  }
  return segRowsPromise;
}

/** Segment id → code and regulatory level ('highly' | 'less' | null), from /clm/segments (cached). */
export type SegmentInfo = { code: string; reg: 'highly' | 'less' | null };
export function loadSegmentInfo(force = false): Promise<Record<string, SegmentInfo>> {
  return loadSegmentRows(force)
    .then(rows => Object.fromEntries(rows.map(s => [String(s.id), { code: s.code ?? '', reg: segmentReg(s.regulatory_status) }])));
}

/** Segment id → code (cached). */
export function loadSegmentCodes(force = false): Promise<Record<string, string>> {
  return loadSegmentRows(force).then(rows => Object.fromEntries(rows.map(s => [String(s.id), s.code ?? ''])));
}

/** Creates a segment from a form's "+" quick-add; returns the saved row. */
export async function createSegment(form: SegmentForm): Promise<Record<string, unknown>> {
  const { data } = await api.post('/clm/segments', form);
  return (data?.data ?? data) as Record<string, unknown>;
}

/* ── GST (%) master ── */

export type GstMasterRow = { id: number | string; percentage?: number | string | null; status?: string | null };

/** All GST rates (id, percentage, status). */
export async function fetchGstRates(): Promise<GstMasterRow[]> {
  const { data } = await api.get<GstMasterRow[]>('/master/gst_percentage', { params: { fields: 'id,percentage,status' } });
  return Array.isArray(data) ? data : [];
}

/** Adds an active GST rate; returns the saved row. */
export async function createGstRate(percentage: number): Promise<GstMasterRow> {
  const { data } = await api.post<GstMasterRow>('/master/gst_percentage', { percentage, status: 'Active' });
  return data;
}

export async function deleteGstRate(id: string): Promise<void> {
  await api.delete(`/master/gst_percentage/${id}`);
}
