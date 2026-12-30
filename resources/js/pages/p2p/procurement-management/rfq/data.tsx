/* Request for Quotations: the categories and types an RFQ can have, and the shapes the screens use. */
import { MasterIcon, type MasterIconFn as Icon } from '../../../../components/master-kit';
import { tatState, type Clarity, type ProductInfo } from '../sourcing-tracker/data';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';

export type Category = 'international' | 'domestic' | 'inventory' | 'other';
export type Sub = 'shipment' | 'opportunity' | 'resale' | 'self_consumable' | 'soft_digital';
export type RfqType = 'material' | 'other_operational' | 'trackable' | 'consumable' | 'soft_digital';
/** Where an RFQ belongs; `sub` is null for Other RFQs. */
export type RfqPath = { category: Category; sub: Sub | null; type: RfqType };

/** `tab`, `sub`, `icon`: the list's tab. `title`, `desc`, `cardIcon`, `has`: the card in Create RFQ; `more`: how many more it has. */
type CategoryInfo = { key: Category; tab: string; sub: string; icon: Icon; title: string; desc: string; cardIcon: Icon; has: string[]; more?: number };
export const CATEGORIES: CategoryInfo[] = [
  { key: 'international', tab: 'International Shipments', sub: 'Export Sales Transactions', icon: MasterIcon.globeAlt, title: 'International Shipment', desc: 'Export sales — linked to a Shipment ID or Opportunity ID.', cardIcon: MasterIcon.globeAlt, has: ['Material', 'Services'] },
  { key: 'domestic', tab: 'Domestic Shipments', sub: 'India Sales Transactions', icon: MasterIcon.home, title: 'Domestic Shipment', desc: 'India sales — linked to a Shipment ID or Opportunity ID.', cardIcon: MasterIcon.home, has: ['Material', 'Services'] },
  { key: 'inventory', tab: 'Inventory', sub: 'Salable & Non Salable Inventory', icon: MasterIcon.archive, title: 'Inventory', desc: 'Resale, self consumable and soft service inventory.', cardIcon: MasterIcon.archive, has: ['Resale'], more: 2 },
  { key: 'other', tab: 'Other RFQs', sub: 'Operational Support', icon: MasterIcon.briefcase, title: 'Other RFQs', desc: 'Other operational services, not tied to a sale or stock.', cardIcon: MasterIcon.gridPlus, has: ['Professional'], more: 3 },
];

/** `note`: the tab's small pill. `cardIcon`: the card in Create RFQ. */
type SubInfo = { key: Sub; tab: string; note: string; icon: Icon; desc: string; cardIcon: Icon };
const LINKS: SubInfo[] = [
  { key: 'shipment', tab: 'With Shipment ID', note: 'Deal Won', icon: MasterIcon.truck, desc: 'Deal won — link this RFQ to an existing shipment record.', cardIcon: MasterIcon.tag },
  { key: 'opportunity', tab: 'With Opportunity ID', note: 'Deal Not Won', icon: MasterIcon.circleDot, desc: 'Deal not won yet — attach this RFQ to a business opportunity.', cardIcon: MasterIcon.target },
];
export const SUBS: Record<Category, SubInfo[]> = {
  international: LINKS,
  domestic: LINKS,
  inventory: [
    { key: 'resale', tab: 'Resale Inventory', note: 'Salable Goods', icon: MasterIcon.tag, desc: 'Salable goods — stock bought to be sold on to customers.', cardIcon: MasterIcon.cart },
    { key: 'self_consumable', tab: 'Self Consumable Inventory', note: 'Non Salable Goods', icon: MasterIcon.home, desc: 'Non salable goods and services used internally.', cardIcon: MasterIcon.home },
    { key: 'soft_digital', tab: 'Soft / Digital Service Inventory', note: 'Digital Services', icon: MasterIcon.monitor, desc: 'Software, subscriptions and digital services held for use.', cardIcon: MasterIcon.monitorCode },
  ],
  other: [],
};

export const TYPES: Record<RfqType, { tab: string; name: string; title: string; desc: string; icon: Icon }> = {
  material: { tab: 'Material / Goods RFQs', name: 'Material / Goods', title: 'Material / Goods RFQ', desc: 'Products, raw materials and equipment for this shipment.', icon: MasterIcon.box },
  other_operational: { tab: 'Other Operational Service RFQs', name: 'Other Operational Services', title: 'Other Operational Service RFQ', desc: 'Professional, utility, facility, maintenance & outsourcing.', icon: MasterIcon.briefcase },
  trackable: { tab: 'Trackable Services RFQs', name: 'Trackable Services', title: 'Trackable Services RFQ', desc: 'Assets tracked by serial number or asset tag — laptops, devices, equipment.', icon: MasterIcon.barcode },
  consumable: { tab: 'Consumable Services RFQs', name: 'Consumable Services', title: 'Consumable Services RFQ', desc: 'Goods used up internally — stationery, pantry, cleaning and other supplies.', icon: MasterIcon.cup },
  soft_digital: { tab: 'Soft / Digital Service RFQs', name: 'Soft / Digital Service', title: 'Soft / Digital Service RFQ', desc: 'Software, subscriptions and digital services held for use.', icon: MasterIcon.monitor },
};

export const isLinked = (c: Category) => c === 'international' || c === 'domestic';
export const typesOf = (category: Category, sub: Sub | null): RfqType[] =>
  (isLinked(category) ? ['material', 'other_operational']
    : sub === 'resale' ? ['material']
      : sub === 'self_consumable' ? ['trackable', 'consumable']
        : sub === 'soft_digital' ? ['soft_digital'] : ['other_operational']);
/** The first tab of a category, or of one of its subs. */
export const pathOf = (category: Category, sub: Sub | null = SUBS[category][0]?.key ?? null): RfqPath => ({ category, sub, type: typesOf(category, sub)[0] });
export const categoryOf = (c: Category) => CATEGORIES.find(x => x.key === c)!;
export const subOf = (p: Pick<RfqPath, 'category' | 'sub'>) => SUBS[p.category].find(s => s.key === p.sub);

/** Words of an RFQ's items: products are taxed by HSN, services by SAC. */
export const wordsOf = (type: RfqType) => (type === 'material'
  ? { one: 'product', One: 'Product', tax: 'HSN' as const, icon: MasterIcon.box as Icon }
  : { one: 'service', One: 'Service', tax: 'SAC' as const, icon: MasterIcon.briefcase });
/** "Professional" → "Professional Services". */
export const kindName = (label?: string | null) => (label && !/service/i.test(label) ? `${label} Services` : label ?? '');
export const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export type DocRef = { id: number; code: string; date: string };
export type RfqRow = RfqPath & {
  id: number; code: string; createdDate: string; dueDate: string; overdue: boolean;
  shipment: DocRef | null; opportunity: DocRef | null;
  createdBy: string; assigneeId: string | null; assignedTo: string;
  firstItem: string; itemCategory: string | null;
  totalItems: number; completedItems: number; mappedSuppliers: number;
  /** The creator, the assignee or a super admin: may edit it and map its suppliers. */
  canEdit: boolean;
};
export const tatOf = (r: RfqRow) => tatState({ totalProducts: r.totalItems, completedProducts: r.completedItems, overdue: r.overdue, dueDate: r.dueDate });

/** A product or service as its master describes it; a service's category is its `generic`. */
export type ItemInfo = ProductInfo & {
  itemId: number;
  /** A service's kind, e.g. "Facility Services". */
  kind?: string;
};
const KIND_ICONS: [RegExp, Icon][] = [[/^professional/i, MasterIcon.users], [/^utility/i, MasterIcon.zap], [/^facility/i, MasterIcon.officeVisit], [/^maintenance/i, MasterIcon.wrench], [/^outsourc/i, MasterIcon.swap]];
/** Why the buttons are off for anyone else. */
export const NO_EDIT = 'Only the creator or the assignee can change this RFQ';
/** The item's photo, or the icon of its kind of service, or of its type. */
export const itemIcon = (p: ItemInfo, type: RfqType) => (p.image
  ? <img src={resolveFileUrl(p.image)} alt="" loading="lazy" decoding="async" />
  : (KIND_ICONS.find(([re]) => re.test(p.kind ?? ''))?.[1] ?? TYPES[type].icon)(null));
/** The kit's MkItem for an RFQ item. `form`: a service shows its kind, and that kind's icon, instead of the tag. */
export const itemProps = ({ kind, ...p }: ItemInfo, type: RfqType, form = false) => (
  { icon: itemIcon(form ? { ...p, kind } : p, type), name: p.name, generic: p.generic, genericIcon: form && type !== 'material' ? undefined : MasterIcon.tag(10), genericMax: 60, kind: form ? kind : undefined, code: p.code, taxLabel: wordsOf(type).tax, tax: p.hsn, gst: p.gst });
export type RfqItem = ItemInfo & {
  /** The RFQ item's own id. */
  id: number;
  quantity: number; targetPrice: number | null; currency: string; clarity?: Clarity; supplierCount: number;
};
export type RfqDetail = RfqRow & {
  customer: string; currency: string;
  /** The items came from the deal's PI, so they cannot be added or removed. */
  linkedItems: boolean;
  items: RfqItem[];
};
/** A shipment or opportunity an RFQ can be linked to. */
export type Deal = {
  id: number; code: string; date: string; opportunityCode: string; customer: string; country: string; currency: string; piNumber: string;
};

/** An item row in the Create / Edit form; quantity and price as typed. */
export type Line = ItemInfo & {
  key: string;
  /** The saved item's id (Edit). */
  id?: number;
  qty: string; price: string; currency: string; clarity?: Clarity; suppliers: number;
  /** Create: the RFQ of the same deal that already asks for this product, so it is shown but left out. */
  takenBy?: string;
};

export const CURRENCIES: Record<string, string> = {
  INR: 'Indian Rupee', USD: 'US Dollar', EUR: 'Euro', GBP: 'British Pound', AED: 'UAE Dirham', SGD: 'Singapore Dollar', SAR: 'Saudi Riyal',
  OMR: 'Omani Rial', JPY: 'Japanese Yen', CNY: 'Chinese Yuan', KRW: 'South Korean Won', MYR: 'Malaysian Ringgit',
};

/** A cell that starts like a formula is kept as text, or the spreadsheet would run it. */
export const csvCell = (v: string | number) => (typeof v === 'string' && /^[=+\-@]/.test(v) ? `'${v}` : v);
