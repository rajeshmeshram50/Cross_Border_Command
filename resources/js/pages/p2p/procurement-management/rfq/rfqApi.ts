/* Every RFQ request goes through `rfqApi`: the /p2p/rfqs routes, with their answers turned into the screens' shapes. */
import api, { activeBranchParam } from '../../../../api';
import { toInfo } from '../sourcing-tracker/data';
import type { ApiSup } from '../sourcing-tracker/MappedSuppliers';
import { uploadP2pFile } from '../sourcing-tracker/upload';
import { kindName, type Category, type Deal, type ItemInfo, type Line, type RfqDetail, type RfqItem, type RfqPath, type RfqRow, type Sub } from './data';

export type ListQuery = RfqPath & { page: number; per_page: number; q?: string };
export type ListPage = { rows: RfqRow[]; total: number; page: number };
export type DealQuery = { category: Category; sub: Sub; q: string; page: number; per_page: number };
/** `dealId`: the linked shipment or opportunity; the server asks for it on an update too. */
export type SaveRfq = { path: RfqPath; dealId: number | null; dueDate: string; assigneeId: string; currency: string; lines: Line[] };
/** One row of the RFQ to Supplier Mapping; `itemId`: the RFQ item it belongs to. */
export type ItemSupplier = ApiSup & { itemId: number };
type Quote = Record<string, unknown>;
type Saved = { id: number; code: string };
/** `takenBy`: the RFQ of the same opportunity that already has the product (a product goes in one RFQ per opportunity). */
type DealItem = ItemInfo & { quantity: number; takenBy?: string };
type ApiTaken = { rfq: { id: number; code: string } | null };

const URL = '/p2p/rfqs';
type ApiInfo = Parameters<typeof toInfo>[0] & { itemId: number; category?: string | null; classificationLabel?: string | null };
type ApiItem = ApiInfo & Pick<RfqItem, 'id' | 'quantity' | 'targetPrice' | 'currency' | 'supplierCount'> & { attachment: string | null };
type ApiDetail = Omit<RfqDetail, 'items'> & { items: ApiItem[] };
/** Names the server sends as null when there is none (a deal without a customer, a deleted user). */
type Nullable<T, K extends keyof T> = Omit<T, K> & { [P in K]: T[P] | null };
type ApiRow = Nullable<RfqRow, 'createdBy' | 'assignedTo' | 'firstItem'>;
type ApiDeal = Nullable<Deal, 'code' | 'opportunityCode' | 'customer' | 'country' | 'piNumber'>;

const data = <T>(p: Promise<{ data: { data: T } }>) => p.then(r => r.data.data);
const infoOf = (p: ApiInfo): ItemInfo => ({ ...toInfo(p), generic: p.generic || p.category || '', kind: kindName(p.classificationLabel), itemId: p.itemId });
const rowOf = <T extends ApiRow>(r: T) => ({ ...r, createdBy: r.createdBy ?? '', assignedTo: r.assignedTo ?? '', firstItem: r.firstItem ?? '' });
/** The search as the server reads it: at most 100 characters, and a date with spaces ("15 Mar 2026") where the screens show dashes. */
const searchOf = (q = '') => q.trim().slice(0, 100).replace(/^(\d{1,2})-([a-z]{3})(?:-(\d{1,4}))?$/i, (_, d, m, y) => [d, m, y].filter(Boolean).join(' '));
/** A company login writes to the branch it has selected; the interceptor adds the branch to reads only. */
const write = () => ({ params: activeBranchParam() });
/** A PI can list a product on several lines, but an RFQ takes it once: their quantities are added up. In different units
    they cannot be, so the quantity is left to type. */
const mergeSame = (items: DealItem[]) => {
  const byId = new Map<number, DealItem>();
  for (const i of items) {
    const had = byId.get(i.itemId);
    byId.set(i.itemId, had ? { ...had, quantity: had.uom === i.uom ? had.quantity + i.quantity : 0 } : i);
  }
  return [...byId.values()];
};
const itemUrl = (id: number, itemId: number) => `${URL}/${id}/items/${itemId}/suppliers`;

export const rfqApi = {
  /** A page past the end comes back empty; `page` is then the last one, for the list to go to. */
  list: ({ q, ...rest }: ListQuery): Promise<ListPage> => data(api.get<{ data: { rows: ApiRow[]; pagination: { page: number; last_page: number; total: number } } }>(URL, { params: { ...rest, q: searchOf(q) || undefined } }))
    .then(({ rows, pagination: p }) => ({ rows: rows.map(rowOf), total: p.total, page: Math.min(p.page, p.last_page) })),
  nextCode: () => data(api.get<{ data: { code: string } }>(`${URL}/next-code`)).then(d => d.code),
  get: (id: number): Promise<RfqDetail> => data(api.get<{ data: ApiDetail }>(`${URL}/${id}`)).then(d => ({
    ...rowOf(d), customer: d.customer ?? '',
    items: d.items.map(({ attachment, ...p }) => ({
      ...infoOf(p), id: p.id, quantity: p.quantity, targetPrice: p.targetPrice, currency: p.currency, supplierCount: p.supplierCount,
      clarity: attachment ? { type: 'pdf', value: attachment } : undefined,
    })),
  })),
  /** Creates an RFQ, or updates RFQ `id`. New attachments are uploaded first. */
  save: async ({ path, dealId, dueDate, assigneeId, currency, lines }: SaveRfq, id?: number) => {
    const files = await Promise.all(lines.map(l => (l.clarity?.file ? uploadP2pFile(l.clarity.file, 'clarity') : l.clarity?.value || null)));
    const body = {
      ...path, deal_id: dealId, due_date: dueDate, assignee_id: Number(assigneeId),
      items: lines.map((l, i) => ({
        ...(l.id ? { id: l.id } : {}), item_id: l.itemId, quantity: Number(l.qty), uom: l.uom || null, target_price: Number(l.price) || null, currency, attachment: files[i],
      })),
    };
    return data(id ? api.put<{ data: Saved }>(`${URL}/${id}`, body, write()) : api.post<{ data: Saved }>(URL, body, write()));
  },
  deals: ({ q, ...rest }: DealQuery) => data(api.get<{ data: { rows: ApiDeal[]; pagination: { total: number } } }>(`${URL}/deals`, { params: { ...rest, q: searchOf(q) || undefined } })).then(({ rows, pagination }) => ({
    rows: rows.map((d): Deal => ({ ...d, code: d.code ?? '', opportunityCode: d.opportunityCode ?? '', customer: d.customer ?? '', country: d.country ?? '', piNumber: d.piNumber ?? '' })), total: pagination.total,
  })),
  /** The products of the deal's PI, with their quantity; empty when it has none. */
  dealItems: (sub: Sub, dealId: number) => data(api.get<{ data: { items: (ApiInfo & ApiTaken & { quantity: number })[] } }>(`${URL}/deals/${sub}/${dealId}/items`))
    .then(d => mergeSame(d.items.map(p => ({ ...infoOf(p), quantity: p.quantity, takenBy: p.rfq?.code })))),
  /** An opportunity's own products, each with its currency and the RFQ that already has it. */
  opportunityProducts: (leadId: number) => data(api.get<{ data: (ApiTaken & { productId: number; currency: string | null })[] }>(`${URL}/opportunities/${leadId}/products`)),
  /** The deal's products marked Sourcing Required that no RFQ has yet, by id. */
  sourcingProducts: (sub: Sub, dealId: number) => data(api.get<{ data: { items: { itemId: number }[] } }>(`${URL}/deals/${sub}/${dealId}/sourcing-products`)).then(d => d.items.map(i => i.itemId)),
  /** The RFQ of each of an opportunity's products, by product id. */
  opportunityRfqs: (leadId: number): Promise<Map<number, Saved>> => rfqApi.opportunityProducts(leadId)
    .then(l => new Map(l.flatMap(p => (p.rfq ? [[p.productId, p.rfq] as const] : [])))),
  /** Mapped suppliers of every item. */
  allSuppliers: (id: number) => data(api.get<{ data: ItemSupplier[] }>(`${URL}/${id}/suppliers`)),
  suppliers: (id: number, itemId: number) => data(api.get<{ data: ApiSup[] }>(itemUrl(id, itemId))),
  mapSupplier: (id: number, itemId: number, quote: Quote) => api.post(itemUrl(id, itemId), quote, write()),
  reprice: (id: number, itemId: number, mapId: ApiSup['id'], quote: Quote) => api.patch(`${itemUrl(id, itemId)}/${mapId}/price`, quote, write()),
  removeSupplier: (id: number, itemId: number, mapId: ApiSup['id']) => api.delete(`${itemUrl(id, itemId)}/${mapId}`, write()),
  /** Removes every mapped supplier of these items: the server keeps an item that still has one. */
  clearSuppliers: async (id: number, itemIds: number[]) => {
    const mapped = (await rfqApi.allSuppliers(id)).filter(s => itemIds.includes(s.itemId));
    await Promise.all(mapped.map(s => rfqApi.removeSupplier(id, s.itemId, s.id)));
  },
};
