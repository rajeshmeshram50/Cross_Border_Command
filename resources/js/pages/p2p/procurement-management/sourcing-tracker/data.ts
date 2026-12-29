/* Sourcing Target Management: list rows, products and the state derived from them. */

export type SourceType = 'master' | 'manual';

export type SourcingTarget = {
  code: string;
  startDate: string;   // yyyy-mm-dd
  dueDate: string;     // yyyy-mm-dd
  sources: SourceType[];
  createdBy: string;
  assignedTo: string;  // '' when unassigned
  /** Their designation, or the account type when they have none. */
  createdByRole: string;
  assigneeRole: string;
  firstProduct: string;
  totalProducts: number;
  completedProducts: number;
  mappedSuppliers: number;
  overdue: boolean;
  createdById: string | null;
  assigneeId: string | null;
};

/** One row of GET /p2p/sourcing-targets?tab=… */
export type ApiTargetRow = {
  id: string; source?: string; sources?: string[]; start?: string; due?: string; createdBy?: string; assignee?: string;
  products?: number; completed?: number; overdue?: boolean; mappedSuppliers?: number; firstProduct?: string | null;
  createdById?: string | null; assigneeId?: string | null; createdByRole?: string | null; assigneeRole?: string | null;
};

const asSource = (s?: string): SourceType => (s === 'Manual Entry' ? 'manual' : 'master');
const named = (s?: string) => (s && s !== '—' ? s : '');

export const fromApi = (r: ApiTargetRow): SourcingTarget => ({
  code: r.id,
  startDate: r.start ?? '',
  dueDate: r.due ?? '',
  sources: r.sources?.length ? r.sources.map(asSource) : [asSource(r.source)],
  createdBy: named(r.createdBy),
  assignedTo: named(r.assignee),
  createdByRole: r.createdByRole ?? '',
  assigneeRole: r.assigneeRole ?? '',
  firstProduct: r.firstProduct || '',
  totalProducts: r.products ?? 0,
  completedProducts: r.completed ?? 0,
  mappedSuppliers: r.mappedSuppliers ?? 0,
  overdue: !!r.overdue,
  createdById: r.createdById ?? null,
  assigneeId: r.assigneeId ?? null,
});

/** Today in India, yyyy-mm-dd: the same day the server uses (SourcingController::today). en-CA writes dates this way. */
export const todayIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
/** Whole days from one yyyy-mm-dd to another. */
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

export type TatState = 'done' | 'overdue' | 'soon' | 'ontrack';
export const tatLabel = (s: TatState) => ({ done: 'Completed', overdue: 'Overdue', soon: 'Due Soon', ontrack: 'On Track' })[s];
/** Every product sourced = Completed; else overdue (the server's date), due within 7 days, or on track. */
export const tatState = (r: Pick<SourcingTarget, 'totalProducts' | 'completedProducts' | 'overdue' | 'dueDate'>): TatState => {
  if (r.totalProducts > 0 && r.completedProducts >= r.totalProducts) return 'done';
  if (r.overdue) return 'overdue';
  return r.dueDate && daysBetween(todayIso(), r.dueDate) <= 7 ? 'soon' : 'ontrack';
};

/* ── Products ── */
type ClarityType = 'text' | 'link' | 'pdf';
/** A product's attachment. `file`: picked now, uploaded on save. Otherwise `value` is the stored path(s), newline-joined;
    targets saved in Bulk Sourcing may hold a text note or a link instead. */
export type Clarity = { type: ClarityType; value: string; file?: File };
export type ApiClarity = { type: ClarityType; val: string } | null;

/** What the Product Master says about a product; empty for a manual one. */
export type ProductInfo = {
  code: string; name: string; generic: string; segment: string; segmentCode: string; segmentReg: string;
  hsn: string; gst: number | null; uom: string; image: string;
};
/** `suppliers`: how many are mapped to it in the Product Master (shown by RFQ). `status`: "active", "inactive" or "draft". */
export type MasterProduct = ProductInfo & { id: number; suppliers: number; status: string };

/** A product row in the Assign / Edit popup. */
export type DraftProduct = ProductInfo & {
  key: string;
  source: SourceType;
  /** The saved row's id (Edit). */
  id?: number;
  /** Product Master id. */
  productId?: number;
  /** Has suppliers mapped: it cannot be removed from the target. */
  mapped?: boolean;
  /** Plain digits; '' = not set. */
  price: string;
  clarity?: Clarity;
};

/** A product row of the report. */
export type ReportProduct = DraftProduct & { id: number; done: boolean; suppliers: number };

export type ApiProduct = Partial<Omit<ProductInfo, 'image'>> & {
  id: number; productId?: number | null; image?: string | null; type?: SourceType; price?: string | number | null; clarity?: ApiClarity;
  mapped?: boolean; status?: string; supplierCount?: number;
};

export const toInfo = (p: Partial<Omit<ProductInfo, 'image'>> & { image?: string | null }): ProductInfo => ({
  code: p.code ?? '', name: p.name || '—', generic: p.generic ?? '', segment: p.segment ?? '', segmentCode: p.segmentCode ?? '',
  segmentReg: p.segmentReg ?? '', hsn: p.hsn ?? '', gst: p.gst ?? null, uom: p.uom ?? '', image: p.image ?? '',
});
export const toDraft = (p: ApiProduct, source: SourceType): DraftProduct & { id: number } => ({
  ...toInfo(p), key: `s-${p.id}`, source, id: p.id, productId: p.productId ?? undefined, mapped: !!p.mapped,
  // The server keeps the price as typed ("18,500"); the fields hold plain digits.
  price: String(p.price ?? '').replace(/,/g, ''),
  clarity: p.clarity?.val ? { type: p.clarity.type, value: p.clarity.val } : undefined,
});
export const toReport = (p: ApiProduct): ReportProduct => ({
  ...toDraft(p, p.type === 'manual' ? 'manual' : 'master'), done: p.status === 'Completed', suppliers: p.supplierCount ?? 0,
});

/** GET /p2p/team-members */
export type Member = { id: string; name: string; code?: string | null; department?: string | null; designation?: string | null; primaryRole?: string | null;
  /** The designation, or the account type of someone without one (RFQ, Bulk Sourcing). */
  role?: string | null };
