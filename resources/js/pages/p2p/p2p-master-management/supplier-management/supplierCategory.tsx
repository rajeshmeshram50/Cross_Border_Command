/* Supplier Category chip (vendors.supplier_category): label, tone class and glyph in one place. */
import { MasterIcon, type MkTone } from '../../../../components/master-kit';

/** The Supplier Category dropdown's options (value = vendors.supplier_category). */
export const SUPPLIER_CATEGORY_OPTS: { value: string; label: string }[] = [
  { value: 'star', label: 'Star Supplier' },
  { value: 'general', label: 'General' },
  { value: 'high_risk', label: 'High Risk' },
  { value: 'blacklisted', label: 'Blacklisted' },
];

export type CatIcon = 'star' | 'medal' | 'warn' | 'ban';

export function supplierCategory(cat?: string | null): { label: string; cls: string; icon: CatIcon; tone: MkTone } | null {
  switch ((cat || '').trim().toLowerCase()) {
    case 'star':        return { label: 'Star Supplier',        cls: 'sup-flag--star',  icon: 'star',  tone: 'cyan'  };
    case 'general':     return { label: 'General Supplier',     cls: 'sup-flag--gold',  icon: 'medal', tone: 'gold'  };
    case 'high_risk':   return { label: 'High Risk Supplier',   cls: 'sup-flag--risk',  icon: 'warn',  tone: 'amber' };
    case 'blacklisted': return { label: 'Blacklisted Supplier', cls: 'sup-flag--black', icon: 'ban',   tone: 'red'   };
    default:            return null;
  }
}

export function CatIconSvg({ kind }: { kind: CatIcon }) {
  const common = { width: 11, height: 11, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  if (kind === 'star')  return MasterIcon.star(11, 2.2);
  if (kind === 'medal') return <svg {...common}><circle cx="12" cy="8" r="6" /><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11" /></svg>;
  if (kind === 'warn')  return <svg {...common}><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><path d="M12 9v4M12 17h.01" /></svg>;
  return MasterIcon.ban(11, 2.2);
}

/** The chip itself (list column and view header). */
export function CategoryChip({ category }: { category?: string | null }) {
  const flag = supplierCategory(category);
  if (!flag) return null;
  return <span className={`sup-flag ${flag.cls}`}><CatIconSvg kind={flag.icon} />{flag.label}</span>;
}
