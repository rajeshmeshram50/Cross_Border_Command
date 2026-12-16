/* Supplier Category chip (vendors.supplier_category): label, tone class and glyph in one place. */

/** The Supplier Category dropdown's options (value = vendors.supplier_category). */
export const SUPPLIER_CATEGORY_OPTS: { value: string; label: string }[] = [
  { value: 'star', label: 'Star Supplier' },
  { value: 'general', label: 'General' },
  { value: 'high_risk', label: 'High Risk' },
  { value: 'blacklisted', label: 'Blacklisted' },
];

export type CatIcon = 'star' | 'medal' | 'warn' | 'ban';

export function supplierCategory(cat?: string | null): { label: string; cls: string; icon: CatIcon } | null {
  switch ((cat || '').trim().toLowerCase()) {
    case 'star':        return { label: 'Star Supplier',        cls: 'sup-flag--star',  icon: 'star'  };
    case 'general':     return { label: 'General Supplier',     cls: 'sup-flag--gold',  icon: 'medal' };
    case 'high_risk':   return { label: 'High Risk Supplier',   cls: 'sup-flag--risk',  icon: 'warn'  };
    case 'blacklisted': return { label: 'Blacklisted Supplier', cls: 'sup-flag--black', icon: 'ban'   };
    default:            return null;
  }
}

export function CatIconSvg({ kind }: { kind: CatIcon }) {
  const common = { width: 11, height: 11, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  if (kind === 'star')  return <svg {...common}><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" /></svg>;
  if (kind === 'medal') return <svg {...common}><circle cx="12" cy="8" r="6" /><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11" /></svg>;
  if (kind === 'warn')  return <svg {...common}><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><path d="M12 9v4M12 17h.01" /></svg>;
  return <svg {...common}><circle cx="12" cy="12" r="10" /><line x1="4.93" y1="4.93" x2="19.07" y2="19.07" /></svg>;
}

/** The chip itself (list column and view header). */
export function CategoryChip({ category }: { category?: string | null }) {
  const flag = supplierCategory(category);
  if (!flag) return null;
  return <span className={`sup-flag ${flag.cls}`}><CatIconSvg kind={flag.icon} />{flag.label}</span>;
}
