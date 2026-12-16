/* Add / Edit Product form: its dropdown lists (Segment, Haz Class, UOM, HSN, Conditions, Packaging, GST).
   Read from the session-cached master bundle, downloaded again unless the list page fetched it a moment ago. */
import { useEffect, useState } from 'react';
import { segmentLabel } from '../../../../components/ui/SegmentBadge';
import { bustAllMasterBundles } from '../../../../utils/bustMasterBundles';
import { readProductMasterBundle, isProductMasterBundleJustFetched } from './productBundleCache';
import { fetchProductBundle } from './productApi';
import type { MasterOpt } from './productFormKit';

/** The form's masters: each is a key of the bundle and a quick-add ("+") slug. */
export type MasterSlug = 'segments' | 'haz_class' | 'uom' | 'hsn_codes' | 'conditions' | 'packaging_material' | 'gst_percentage';
const SLUGS: MasterSlug[] = ['segments', 'haz_class', 'uom', 'hsn_codes', 'conditions', 'packaging_material', 'gst_percentage'];

type MasterRow = Record<string, unknown>;
type Bundle = Partial<Record<MasterSlug, MasterRow[]>>;
type MasterLists = Record<MasterSlug, MasterOpt[]>;

const EMPTY: MasterLists = { segments: [], haz_class: [], uom: [], hsn_codes: [], conditions: [], packaging_material: [], gst_percentage: [] };

/** A master row as a dropdown option: the same label for a bundle row and a row just added with "+". */
function masterOpt(slug: MasterSlug, row: MasterRow): MasterOpt {
  const text = (key: string) => String(row[key] ?? '');
  const value = text('id');
  switch (slug) {
    case 'segments':
      return { value, label: segmentLabel(text('title'), text('regulatory_status')), extra: { name: text('title'), regulatory_status: text('regulatory_status') } };
    case 'haz_class':
      return { value, label: text('name') };
    case 'uom':
      return { value, label: text('title') + (text('short_code') ? ` (${text('short_code')})` : '') };
    case 'hsn_codes':
      return { value, label: text('hsn_code') + (text('description') ? ` — ${text('description').slice(0, 40)}` : '') };
    case 'gst_percentage': {
      const n = parseFloat(text('percentage'));
      return { value, label: `${Number.isFinite(n) ? String(Number(n.toFixed(2))) : text('percentage')}%`, extra: { percentage: row.percentage } };
    }
    default:   // conditions, packaging_material
      return { value, label: text('title') };
  }
}

const toLists = (b: Bundle): MasterLists =>
  Object.fromEntries(SLUGS.map(s => [s, (b[s] ?? []).map(r => masterOpt(s, r))])) as MasterLists;

export function useProductMasters() {
  const [lists, setLists] = useState<MasterLists>(EMPTY);
  const [mastersLoading, setMastersLoading] = useState(true);

  useEffect(() => {
    const cached = readProductMasterBundle<Bundle>();
    if (cached) {
      setLists(toLists(cached));
      setMastersLoading(false);
      // The list fetched it a moment ago: no second download.
      if (isProductMasterBundleJustFetched()) return;
    }
    (async () => {
      try {
        setLists(toLists(await fetchProductBundle<Bundle>()));
      } catch {
      } finally {
        setMastersLoading(false);
      }
    })();
  }, []);

  return {
    optSegments: lists.segments,
    optHazClasses: lists.haz_class,
    optUoms: lists.uom,
    optHsn: lists.hsn_codes,
    optConditions: lists.conditions,
    optPackaging: lists.packaging_material,
    optGst: lists.gst_percentage,
    mastersLoading,
    /** A row saved with "+": appended to its list (every master cache is dropped); returns its id ('' when it has none). */
    addMasterOpt: (slug: MasterSlug, row: MasterRow): string => {
      const opt = masterOpt(slug, row);
      if (!opt.value) return '';
      bustAllMasterBundles();
      setLists(prev => ({ ...prev, [slug]: [...prev[slug], opt] }));
      return opt.value;
    },
    /** A GST rate deleted from the master. */
    removeGstOpt: (id: string) => setLists(prev => ({ ...prev, gst_percentage: prev.gst_percentage.filter(o => o.value !== id) })),
  };
}
