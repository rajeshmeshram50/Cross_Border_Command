/* Add / Edit Product form: the JSX pieces outside the form's own state
   (icons, section heads, the mapped-suppliers columns, loading skeletons, the Previous Stages summary). */
import type { ReactNode } from 'react';
import {
  MasterPopupCard, MasterPopupAction, MasterFieldSkeleton, MasterMapPopup, MasterPrevSummary, MasterPrevStage, MasterPrevGroup, MasterPrevCell,
  MkSr, MkTwoLine, MkClip, MkLine, MkPill, MkDash, MkActions, MkAction, type MasterColumn,
} from '../../../../components/master-kit';
import { SVC_ICONS } from '../service-management/serviceIcons';
import { formatSupplierCode } from '../../../../utils/formatSupplierCode';
import { inr, isIntlEntry, money, type MapRow, type VendorEntry } from './productFormKit';

export const IcoFlag = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" /><line x1="4" y1="22" x2="4" y2="15" />
  </svg>
);
export const IcoGlobe = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" /><line x1="3" y1="12" x2="21" y2="12" /><path d="M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18z" />
  </svg>
);

export const SEG_WARN_ICO = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>
);
const MAP_DEL = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6" /><path d="M14 11v6" /><path d="M9 6V4h6v2" /></svg>
);
/** Core tab section heads: shared by the form and its loading skeleton. */
export const CORE_SEC = {
  title: 'PRODUCT CORE INFORMATION',
  icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" /></svg>,
};
export const GENERAL_SEC = {
  title: 'PRODUCT GENERAL INFORMATION',
  icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /></svg>,
};

/** Mapped-suppliers columns, for the Map popup (edit + unmap) and the segment-change popup (unmap only). */
export function mapColumns(ctx: { busy: boolean; onEdit?: (v: VendorEntry) => void; onUnmap: (v: VendorEntry) => void; withType?: boolean; start?: number }): MasterColumn<MapRow>[] {
  const cols: MasterColumn<MapRow>[] = [
    { key: 'sr', label: 'Sr. No', width: 62, render: (_r, i) => <MkSr n={(ctx.start ?? 0) + i + 1} /> },
    {
      key: 'sup', label: 'Supplier', width: 170, align: 'left',
      render: ({ v }) => <MkTwoLine title={v.vendorName ? <MkClip text={v.vendorName} max={15} /> : '—'}><MkLine teal>{formatSupplierCode(v.vendorCode)}</MkLine></MkTwoLine>,
    },
    ...(ctx.withType ? [{ key: 'type', label: 'Type', width: 110, align: 'left' as const, render: ({ opt }: MapRow) => <MkTwoLine title={opt?.type || '—'} /> }] : []),
    {
      key: 'org', label: 'Supplier Origin', width: 112,
      render: ({ v }) => (isIntlEntry(v)
        ? <MkPill tone="aqua" icon={<IcoGlobe />}>International</MkPill>
        : <MkPill tone="green" icon={<IcoFlag />}>Domestic</MkPill>),
    },
    {
      key: 'loc', label: 'State / Country', width: 124, align: 'left',
      render: ({ v, opt }) => (isIntlEntry(v)
        ? <MkTwoLine title={opt?.country ? <MkClip text={opt.country} max={12} /> : '—'} sub={opt?.city ? <MkClip text={opt.city} max={12} /> : undefined} />
        : <MkTwoLine title={opt?.state ? <MkClip text={opt.state} max={12} /> : '—'} />),
    },
    { key: 'ct', label: 'Contact Person', width: 120, align: 'left', render: ({ v }) => <MkTwoLine title={v.contactPerson ? <MkClip text={v.contactPerson} max={12} /> : '—'} /> },
    {
      key: 'price', label: 'Price', width: 100, align: 'left',
      render: ({ v }) => (isIntlEntry(v)
        ? <MkTwoLine title={`${v.currency ?? ''} ${money(v.purchasePrice)}`} sub={v.exchangeRate ? `@ ₹${v.exchangeRate} / ${v.currency}` : undefined} />
        : <MkTwoLine title={inr(v.purchasePrice)} />),
    },
    {
      key: 'gst', label: 'GST (%)', width: 70, align: 'left',
      render: ({ v }) => (isIntlEntry(v) ? <MkPill tone="grey">No GST</MkPill> : <MkPill tone="amber">{String(Number(v.gstPct.toFixed(2)))}%</MkPill>),
    },
    { key: 'gv', label: 'GST Value', width: 88, align: 'left', render: ({ v }) => (isIntlEntry(v) ? <MkDash /> : <MkTwoLine title={<MkClip text={inr(v.gstAmt)} max={12} />} />) },
    {
      key: 'tot', label: 'Total Cost', width: 104, align: 'left',
      render: ({ v }) => (isIntlEntry(v)
        ? <MkTwoLine title={<span className="apm-map-tot">{v.currency ?? ''} {money(v.totalAmt)}</span>} sub={v.inrAmount ? `≈ ₹${money(v.inrAmount)}` : undefined} />
        : <MkTwoLine title={<span className="apm-map-tot">{inr(v.totalAmt)}</span>} />),
    },
    {
      key: 'act', label: 'Action', width: 100,
      render: ({ v }) => (
        <MkActions>
          {ctx.onEdit && <MkAction icon={SVC_ICONS.edit} label="Edit supplier" disabled={ctx.busy} onClick={() => ctx.onEdit?.(v)} />}
          <MkAction soft icon={MAP_DEL} label="Unmap supplier" disabled={ctx.busy} onClick={() => ctx.onUnmap(v)} />
        </MkActions>
      ),
    },
  ];
  return cols;
}

/** A form section: the kit card, with the fields stacked 8px apart. */
export function SectionCard({ icon, title, badge, children }: { icon: ReactNode; title: string; badge?: ReactNode; children: ReactNode }) {
  return (
    <MasterPopupCard icon={icon} title={<>{title}{badge}</>}>
      <div className="apm-section-body">{children}</div>
    </MasterPopupCard>
  );
}

/** The Map popup's columns, only counted by its loading shimmer. */
const SKELETON_COLS = mapColumns({ busy: true, onUnmap: () => {} });
/** Supplier-only mode, while the product loads: the Map Product Suppliers popup with shimmer rows. */
export function SupplierSkeleton({ onClose, zIndex }: { onClose: () => void; zIndex?: number }) {
  return (
    <MasterMapPopup loading zIndex={zIndex} icon={SVC_ICONS.mapUser} title="Map Product Suppliers" sub="Link suppliers with price & GST."
      onClose={onClose} cardTitle="Mapped Product Suppliers" cardSub="Suppliers who can supply this product, with price & GST"
      action={<MasterPopupAction disabled>{SVC_ICONS.plus}Map Supplier</MasterPopupAction>}
      rows={[] as MapRow[]} rowKey={r => r.v.id} columns={SKELETON_COLS} unit="suppliers" emptyTitle="" />
  );
}

/** The Core tab while it loads: its real section cards with shimmer fields in the same layout. */
export function FormSkeleton() {
  const F = MasterFieldSkeleton;
  return (
    <>
      <SectionCard {...CORE_SEC}>
        <F label={18} height={42} />
        <div className="apm-grid-2"><F label={30} height={42} /><F label={22} height={42} /></div>
        <div className="apm-grid-2"><F label={34} height={80} /><F label={20} height={80} /></div>
        <div className="apm-grid-2"><F label={28} height={80} /><F label={32} height={80} /></div>
      </SectionCard>
      <SectionCard {...GENERAL_SEC}>
        <div className="apm-grid-3">{[44, 36, 30, 52, 40, 56].map((w, i) => <F key={i} label={w} height={42} />)}</div>
      </SectionCard>
    </>
  );
}

export type PrevStage = {
  name: string;
  fields: { group?: string; label: string; value: string; node?: ReactNode; full?: boolean }[];
};

/** Summary strip: each stage's fields grouped by consecutive group name. */
export function PreviousStages({ open, onToggle, completed, stages }: { open: boolean; onToggle: () => void; completed: number; stages: PrevStage[] }) {
  return (
    <MasterPrevSummary open={open} onToggle={onToggle} done={completed}>
      {stages.map((s, si) => {
        const groups: Array<{ name: string; fields: PrevStage['fields'] }> = [];
        for (const f of s.fields) {
          const g = f.group ?? '';
          if (!groups.length || groups[groups.length - 1].name !== g) groups.push({ name: g, fields: [] });
          groups[groups.length - 1].fields.push(f);
        }
        return (
          <MasterPrevStage key={s.name} num={si + 1} title={s.name}>
            {groups.map(g => (
              <MasterPrevGroup key={g.name} title={g.name}>
                {g.fields.map(f => <MasterPrevCell key={f.label} label={f.label} value={f.value} node={f.node} full={f.full} />)}
              </MasterPrevGroup>
            ))}
          </MasterPrevStage>
        );
      })}
    </MasterPrevSummary>
  );
}
