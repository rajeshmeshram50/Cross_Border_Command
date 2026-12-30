/**
 * Mapped Suppliers of one product: their quotes against the target price. The creator and the assignee can map
 * another, edit, remove, or convert a New Supplier into a Supplier Master one.
 * The server masks contact / mobile / email ("••••") for people who may not see them.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  MasterIcon, MasterListEmptyAction, MasterMapCard, MasterPopup, MasterPopupAction, MasterPopupButton, MasterPopupEmpty, MasterPopupNote,
  MkAction, MkActions, MkDash, MkPill, MkSr, MkTextButton, type MasterColumn,
} from '../../../../components/master-kit';
import { useConfirm } from '../../../../contexts/ConfirmContext';
import { useToast } from '../../../../contexts/ToastContext';
import api from '../../../../api';
import { apiErrorMessage } from './apiError';
import { money } from './currency';
import type { ReportProduct } from './data';
import { dmy } from './format';
import { DEFAULT_GST } from './formMasters';
import type { MapEdit } from './MapSupplierModal';
import { useAbort } from './useAbort';

export type Vs = { percent: number; status: 'below' | 'at' | 'above' };
/** One row of GET /p2p/sourcing-targets/{id}/products/{product}/suppliers. */
export type ApiSup = {
  id: string | number;
  /** Supplier Master id, or a New Supplier's directory id. */
  supplier_id?: number | null;
  code?: string | null; name?: string; segment?: string | null; contact?: string | null; mobile?: string | null; email?: string | null;
  source?: string; origin?: string | null; canConvert?: boolean; converted?: boolean;
  country?: string | null; state?: string | null; state_code?: string | null; city?: string | null;
  postal_code?: string | null; gmaps?: string | null; address?: string | null; card?: string | null;
  /** null: mapped before pricing existed. */
  price?: number | null; currency?: string | null; gstPercentage?: number | null; gstType?: string | null; gstAmount?: number | null; total?: number | null;
  exchangeRate?: number | null; inrAmount?: number | null; validTill?: string | null; vsTarget?: Vs | null;
};

const isNew = (s: ApiSup) => s.source === 'New Supplier';
export const isIntl = (s: ApiSup) => (s.origin ? s.origin === 'international' : !!s.country && s.country !== 'India');
export const curOf = (s: ApiSup) => (s.currency || 'INR').toUpperCase();
/** A masked value ("••••") is not the real one: an Edit form must not save it back. */
const real = (v?: string | null) => (v && !v.includes('•') ? v.trim() : '');

/** What the Edit form opens with: a New Supplier's details and quote, or a Supplier Master one's quote only. */
const editOf = (s: ApiSup): MapEdit => {
  const intl = isIntl(s);
  const base = { mappingId: String(s.id), scope: intl ? 'international' : 'domestic' } as const;
  if (!isNew(s)) {
    return {
      ...base, values: {}, card: '',
      master: {
        supplierId: s.supplier_id != null ? String(s.supplier_id) : '', price: s.price ?? null, gst: s.gstPercentage ?? 0,
        currency: curOf(s), fx: s.exchangeRate ?? null, validTill: s.validTill ?? null,
        supplier: { id: String(s.supplier_id ?? ''), name: s.name, code: s.code, contact: s.contact, country: s.country, state: s.state, stateCode: s.state_code, city: s.city },
      },
    };
  }
  const mobile = real(s.mobile);
  return {
    ...base, card: real(s.card),
    values: {
      coName: s.name ?? '', contact: real(s.contact), segment: s.segment?.trim() ?? '', email: real(s.email), gmaps: real(s.gmaps),
      // A domestic mobile is its 10 digits (the form's own rule); an overseas one stays as typed.
      mobile: intl ? mobile : mobile.replace(/\D/g, '').slice(-10),
      addr: real(s.address), country: intl ? s.country ?? '' : 'India', state: s.state ?? '', stateCode: real(s.state_code), city: real(s.city), postal: real(s.postal_code),
      price: s.price != null ? String(s.price) : '', gst: s.price != null && s.gstPercentage != null ? String(s.gstPercentage) : String(DEFAULT_GST), gstType: s.gstType === 'intra' ? 'intra' : 'inter',
      validTill: s.validTill ?? '',
      ...(intl ? { cur: curOf(s), fx: s.exchangeRate != null ? String(s.exchangeRate) : '' } : {}),
    },
  };
};

export function VsTarget({ vs }: { vs?: Vs | null }) {
  if (!vs) return null;
  const pct = Math.abs(Number(vs.percent));
  if (vs.status === 'at' || pct < 0.005) return <small>At target</small>;
  return <small className={`is-${vs.status}`}>{pct.toFixed(2)}% {vs.status} target</small>;
}

const match = (s: ApiSup, q: string) =>
  [s.name, s.code, s.contact, s.state, s.country, s.origin, isNew(s) ? 'New Supplier' : 'Supplier Master'].some(v => v?.toLowerCase().includes(q));

type Props = {
  targetCode: string;
  product: Pick<ReportProduct, 'id' | 'code' | 'name'>;
  /** What the suppliers are mapped to; default a sourcing target's product. */
  noun?: string;
  /** Reads and removes the mappings; default the sourcing target's. */
  io?: SupplierIo;
  /** The RFQ look: an Edit button in each row, the GST state code under the state and the origins counted in the heading. */
  rowEdit?: boolean;
  canMap: boolean;
  /** Changes after a mapping is saved: the list loads again. */
  version: number;
  onClose: () => void;
  /** Opens Map Supplier, or its Edit. */
  onMap: (edit?: MapEdit) => void;
  onChanged: () => void;
  onConvert?: (supplierId: number, name: string) => void;
};

export type SupplierIo = { list: (signal: AbortSignal) => Promise<ApiSup[]>; remove: (id: ApiSup['id']) => Promise<unknown> };

export default function MappedSuppliers({ targetCode, product, noun = 'product', io, rowEdit, canMap, version, onClose, onMap, onChanged, onConvert }: Props) {
  const toast = useToast();
  const confirm = useConfirm();
  const url = `/p2p/sourcing-targets/${encodeURIComponent(targetCode)}/products/${product.id}/suppliers`;
  const source = useMemo<SupplierIo>(() => io ?? {
    list: signal => api.get<{ data: ApiSup[] }>(url, { signal }).then(r => r.data.data ?? []),
    remove: id => api.delete(`${url}/${id}`),
  }, [io, url]);
  const [rows, setRows] = useState<ApiSup[] | null>(null);
  const [failed, setFailed] = useState(false);
  const next = useAbort();
  const load = useCallback(() => {
    const signal = next();
    setFailed(false);
    source.list(signal)
      .then(list => { if (!signal.aborted) setRows(list); })
      .catch(() => { if (!signal.aborted) setFailed(true); });
  }, [source, next]);
  useEffect(() => { load(); }, [load, version]);

  const remove = useCallback((s: ApiSup) => confirm({
    title: 'Remove this supplier?', tone: 'danger', confirmLabel: 'Remove',
    message: `${s.name} and its price will be removed from ${product.name}.`,
    onConfirm: async () => {
      try {
        await source.remove(s.id);
        setRows(l => l && l.filter(x => x.id !== s.id));
        toast.success('Supplier removed', `${s.name} is no longer mapped to ${product.name}.`);
        onChanged();
      } catch (e) {
        toast.error('Supplier not removed', apiErrorMessage(e, 'Please try again.'));
      }
    },
  }), [confirm, product.name, source, toast, onChanged]);

  const isIntlWide = !!rows?.some(isIntl);   // "International" needs a little more room
  /* Clicking a supplier's name opens its Edit form. */
  const columns = useCallback((start: number): MasterColumn<ApiSup>[] => [
    { key: 'sr', label: 'Sr. No', width: 55, render: (_s, i) => <MkSr n={start + i + 1} /> },
    { key: 'name', label: 'Supplier', width: 155, grow: true, align: 'left', render: s => (
      <div className="mk-stm-two">
        {canMap ? <MkTextButton tone="ink" title={isNew(s) ? 'Edit supplier & price' : 'Edit price'} onClick={() => onMap(editOf(s))}>{s.name || '—'}</MkTextButton> : <b title={s.name}>{s.name || '—'}</b>}
        <small className="is-teal">{[isNew(s) ? 'S-NEW' : s.code, isNew(s) ? 'New Supplier' : 'Supplier Master'].filter(Boolean).join(' · ')}</small>
      </div>
    ) },
    { key: 'origin', label: 'Supplier Origin', width: isIntlWide ? 126 : 113, align: 'left', render: s => (isIntl(s)
      ? <MkPill tone="cyan" icon={MasterIcon.globe(11)}>International</MkPill> : <MkPill tone="green" icon={MasterIcon.flag(11)}>Domestic</MkPill>) },
    { key: 'place', label: 'State / Country', width: 111, align: 'left', render: s => <div className="mk-stm-two"><b>{(isIntl(s) ? s.country : s.state) || '—'}</b>{rowEdit && !isIntl(s) && s.state_code && <small>GST code {s.state_code}</small>}</div> },
    { key: 'contact', label: 'Contact Person', width: 113, align: 'left', render: s => (s.contact ? <div className="mk-stm-two"><b title={s.contact}>{s.contact}</b>{s.mobile && <small>{s.mobile}</small>}</div> : <MkDash />) },
    { key: 'price', label: 'Price', width: 90, align: 'left', render: s => (s.price == null ? <MkDash />
      : <div className="mk-stm-two"><b title={[money(curOf(s), s.price), s.validTill && `valid till ${dmy(s.validTill)}`].filter(Boolean).join(' · ')}>{money(curOf(s), s.price)}</b></div>) },
    { key: 'gst', label: 'GST (%)', width: 68, align: 'left', render: s => (s.price == null || isIntl(s) ? <MkDash />
      : <span className="mk-stm-gst" title={s.gstType === 'intra' ? 'CGST + SGST' : 'IGST'}>{s.gstPercentage ?? 0}%</span>) },
    { key: 'gstv', label: 'GST Value', width: 84, align: 'left', render: s => (s.price == null || isIntl(s) ? <MkDash /> : <div className="mk-stm-two"><b>{money('INR', s.gstAmount ?? 0)}</b></div>) },
    { key: 'total', label: 'Total Cost', width: 122, align: 'left', render: s => (s.price == null ? <MkDash /> : (
      <div className="mk-stm-two is-total" title={isIntl(s) && s.exchangeRate ? `In ₹ at ${s.exchangeRate} per ${curOf(s)}` : undefined}>
        <b>{money('INR', (isIntl(s) ? s.inrAmount : s.total) ?? 0)}</b><VsTarget vs={s.vsTarget} />
      </div>
    )) },
    ...(canMap ? [{ key: 'act', label: 'Action', width: rowEdit ? 118 : 106, render: (s: ApiSup) => (
      <MkActions>
        {rowEdit && <MkAction icon={MasterIcon.edit(15)} label="Edit supplier" onClick={() => onMap(editOf(s))} />}
        {onConvert && s.canConvert && s.supplier_id != null && (
          <MkAction icon={MasterIcon.userCheck(15)} label="Convert to Supplier Master" onClick={() => onConvert(s.supplier_id!, s.name ?? '')} />
        )}
        <MkAction soft icon={MasterIcon.trash(15)} label="Remove supplier" onClick={() => { void remove(s); }} />
      </MkActions>
    ) }] : []),
  ], [canMap, rowEdit, isIntlWide, onMap, onConvert, remove]);

  const intlCount = rows?.filter(isIntl).length ?? 0;
  const mapButton = canMap && <MasterPopupAction onClick={() => onMap()}>{MasterIcon.plus(13, 2.6)}Map Supplier</MasterPopupAction>;

  return (
    <MasterPopup formHeader width={1100} className={`mk-mt-pop mk-stm mk-stm-mapped${rowEdit ? ' mk-tight' : ''}`} icon={MasterIcon.userPlus(null)} title={`Mapped Suppliers · ${product.code || targetCode}`}
      sub={`${product.name} — ${rowEdit ? 'domestic & international suppliers mapped with price.' : 'suppliers mapped with price & GST.'}`}
      onClose={onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Changes apply to <b>{product.code || targetCode}</b></MasterPopupNote>}
      footer={<MasterPopupButton primary onClick={onClose}>{MasterIcon.check(14, 2.6)}Done</MasterPopupButton>}>
      <div className="mk-mt-form">
        {failed && !rows ? (
          <MasterPopupEmpty icon={MasterIcon.userPlus(null)} title="Suppliers could not be loaded">
            Check your connection and <MasterListEmptyAction onClick={load}>try again</MasterListEmptyAction>.
          </MasterPopupEmpty>
        ) : (
          <MasterMapCard icon={MasterIcon.userPlus(null)} cardTitle="Mapped Suppliers" cardSub={rowEdit && rows?.length ? `${rows.length - intlCount} domestic · ${intlCount} international — suppliers who can supply this ${noun}` : `Suppliers who can supply this ${noun}, with price & GST`} action={mapButton}
            rows={rows ?? []} rowKey={s => s.id} columns={columns} loading={!rows} unit="suppliers" hideNavWhenSinglePage={!rowEdit} match={match} searchPlaceholder={`Search supplier, code, state${rowEdit ? ', country' : ''} or contact…`}
            emptyTitle="No suppliers mapped yet" emptyText={canMap ? 'Use Map Supplier to link one from the Supplier Master or add a new one.' : 'The creator or the assignee maps suppliers here.'} />
        )}
      </div>
    </MasterPopup>
  );
}
