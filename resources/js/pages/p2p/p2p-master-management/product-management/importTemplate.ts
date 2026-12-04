/* Import Bulk Products — the template's 21 columns (they mirror the Add Product form and the
   server template of GET /products/import/template), used by the Step 1 preview.
   The helpers below (colL / colType / colFormat / saveBlob) work on any import template's columns
   (ImportCol) - the Supplier import uses them too. */

/** One column of an import template. */
export type ImportCol = {
  k: string;
  h: string;
  req: boolean;
  /** Dropdown list shown in the preview. */
  l?: string;
  t?: 'text' | 'code' | 'num' | 'int' | 'url' | 'email';
  /** Column width (characters, as in the Excel template); the preview scales it. */
  w: number;
  s: string;
  n: string;
  /** Allowed format, when the column has its own (e.g. "15 characters, e.g. 27AAAAA0000A1Z5"). */
  fmt?: string;
};

export type ListKey = 'segment' | 'haz' | 'hazClass' | 'uom' | 'condition' | 'packaging' | 'yesno' | 'gst';
export type Lists = Record<ListKey, string[]>;
export type ColType = 'text' | 'code' | 'num' | 'int';
export type Section = 'Core' | 'General' | 'Cold Chain' | 'Inventory' | 'Sales';

export type Col = ImportCol & { l?: ListKey; t?: ColType; s: Section };

export const COLS: Col[] = [
  { k: 'name', h: 'Product Name', req: true, t: 'text', w: 40, s: 'Core', n: 'Unique product name — must not already exist in Product Management.' },
  { k: 'generic', h: 'Generic Name', req: true, t: 'text', w: 24, s: 'Core', n: 'Common / generic name of the product.' },
  { k: 'segment', h: 'Segment', req: true, l: 'segment', w: 16, s: 'Core', n: 'Pick from the list.' },
  { k: 'desc', h: 'Product Printable Description', req: true, t: 'text', w: 46, s: 'Core', n: 'Text printed on documents (PO, invoice).' },
  { k: 'make', h: 'Make / Brand / Specifications', req: true, t: 'text', w: 34, s: 'Core', n: 'Make, brand or key specifications.' },
  { k: 'haz', h: 'Haz / Non Haz', req: true, l: 'haz', w: 16, s: 'General', n: 'Hazardous or Non Hazardous.' },
  { k: 'hazClass', h: 'Haz Class', req: false, l: 'hazClass', w: 30, s: 'General', n: 'Required when Haz / Non Haz = Hazardous; leave blank otherwise.' },
  { k: 'uom', h: 'UOM', req: true, l: 'uom', w: 12, s: 'General', n: 'Unit of measure — pick from the list.' },
  { k: 'hsn', h: 'HSN / SAC Code', req: true, t: 'code', w: 16, s: 'General', n: '4, 6 or 8 digit HSN / SAC code from the HSN master (numbers only).' },
  { k: 'condition', h: 'Condition', req: true, l: 'condition', w: 14, s: 'General', n: 'Pick from the list.' },
  { k: 'packaging', h: 'Packaging Material', req: true, l: 'packaging', w: 18, s: 'General', n: 'Pick from the list.' },
  { k: 'cold', h: 'Cold Chain', req: true, l: 'yesno', w: 12, s: 'Cold Chain', n: 'Yes if the product must be temperature controlled.' },
  { k: 'tmin', h: 'Min Temperature (°C)', req: false, t: 'num', w: 16, s: 'Cold Chain', n: 'Required when Cold Chain = Yes. Between -80 and 60.' },
  { k: 'tmax', h: 'Max Temperature (°C)', req: false, t: 'num', w: 16, s: 'Cold Chain', n: 'Required when Cold Chain = Yes. Must be greater than Min.' },
  { k: 'confidential', h: 'Confidential Info', req: false, t: 'text', w: 30, s: 'General', n: 'Internal notes — not printed.' },
  { k: 'exp', h: 'Expires After (Days)', req: false, t: 'int', w: 16, s: 'Inventory', n: 'Days after stock is received. Optional.' },
  { k: 'best', h: 'Best Before (Days)', req: false, t: 'int', w: 16, s: 'Inventory', n: 'Days before expiry. Must be less than Expires After.' },
  { k: 'remove', h: 'Scrap Alert (Days)', req: false, t: 'int', w: 16, s: 'Inventory', n: 'Days before expiry. Must be less than Expires After.' },
  { k: 'alert', h: 'Send Alert (Days)', req: false, t: 'int', w: 16, s: 'Inventory', n: 'Days before expiry. Must be less than Expires After.' },
  { k: 'price', h: 'Selling Price (Without GST)', req: false, t: 'num', w: 20, s: 'Sales', n: 'Base selling price in ₹, without GST.' },
  { k: 'gst', h: 'GST %', req: true, l: 'gst', w: 10, s: 'Sales', n: 'Pick from the list. GST Amount and Total are calculated on import.' },
];

export const SECTION_NAME: Record<Section, string> = {
  Core: 'Product Core Information',
  General: 'Product General Information',
  'Cold Chain': 'Cold Chain',
  Inventory: 'Inventory Details',
  Sales: 'For Sales Department',
};

/** Column letter: 0 → A, 26 → AA. */
export function colL(i: number): string {
  let s = '';
  let n = i + 1;
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

/** Type badge of a column: label + modifier. */
export function colType(c: ImportCol): [string, 't' | 'l' | 'd' | 'n' | 'c'] {
  if (c.l) return ['List', 'l'];
  if (c.t === 'int') return ['Days', 'd'];
  if (c.t === 'num') return ['Number', 'n'];
  if (c.t === 'code') return ['Code', 'c'];
  if (c.t === 'url') return ['URL', 'c'];
  if (c.t === 'email') return ['Email', 'c'];
  return ['Text', 't'];
}

/** Allowed values / format text for a column (Instructions). */
export function colFormat(c: ImportCol): string {
  if (c.fmt) return c.fmt;
  if (c.t === 'int') return 'Whole number of days (0 – 3650)';
  if (c.t === 'num') return /Temp/.test(c.h) ? 'Number between -80 and 60' : 'Number, 0 or more';
  if (c.t === 'code') return '4, 6 or 8 digits';
  if (c.t === 'url') return 'URL starting with http(s)://';
  if (c.t === 'email') return 'name@company.com';
  return 'Free text';
}

/** Saves a blob as a download. */
export function saveBlob(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 300);
}
