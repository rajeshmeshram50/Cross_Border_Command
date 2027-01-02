import { useCallback, useEffect, useMemo, useRef, useState, type WheelEvent } from 'react';
import {
  MasterAutoInput, MasterField, MasterFormGrid, MasterIcon, MasterInput, MasterMapCard, MasterPicker, MasterPopup,
  MasterPopupAction, MasterPopupButton, MasterPopupCard, MasterPopupNote,
  MkAction, MkActions, MkClip, MkCodeChip, MkDash, MkEntity, MkId, MkLine, MkLineSep, MkPill, MkSr, MkStack, MkTag,
  type MasterColumn, type MasterPickOption,
} from '../../../../components/master-kit';
import api from '../../../../api';
import Tooltip from '../../../../components/ui/Tooltip';
import { useConfirm } from '../../../../contexts/ConfirmContext';
import { useToast } from '../../../../contexts/ToastContext';
import { formatProductCode } from '../../../../utils/formatProductCode';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import { coldChainPreset } from '../../../p2p/p2p-master-management/product-management/coldChain';
import { HazardPill } from '../../../p2p/p2p-master-management/product-management/HazardPill';
import { LeadTableSkeleton } from '../leadMeta';
import { AMOUNT_MAX, QTY_RATE_MAX } from '../qpiFormModel';
import '../salesOpportunities.css';

export type ProductInfo = {
  id: number;
  product_code: string | null;
  name: string | null;
  generic_name?: string | null;
  status?: string | null;
  haz_type?: string | null;
  haz_class?: { name?: string | null } | null;
  cold_chain?: boolean | number | null;
  cold_chain_temp_min?: number | string | null;
  cold_chain_temp_max?: number | string | null;
  primary_image_url?: string | null;
  primary_image?: string | null;
  segment_id?: number | null;
  segment?: { id?: number; name?: string | null; code?: string | null; regulatory_status?: string | null } | null;
  uom?: { title?: string | null; short_code?: string | null } | null;
  hsn?: { hsn_code?: string | null } | null;
  gst_percentage?: { percentage?: number | string | null } | null;
};

export type LeadProductBase = {
  product_id: number | null;
  product_code: string | null;
  product_name: string | null;
  product_status: string | null;
  product_category: string | null;
  currency: string | null;
  quantity: number | string | null;
  target_price: number | string | null;
};

type DirectoryRow = LeadProductBase & {
  id: number;
  product_id: number;
  currency: string;
  notes: string | null;
  sourcing_status: string | null;
  used_in_documents?: string[] | null;
  has_shared_price?: boolean | null;
};

type CurrencyOpt = { code: string; name: string | null };

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: '$', INR: '₹', EUR: '€', GBP: '£', JPY: '¥', CNY: '¥', AUD: 'A$', SGD: 'S$', CAD: 'C$',
};
export const currencyCode = (raw: string | null | undefined) => (raw ? String(raw).split(/\s*[-–—]\s*/)[0].trim().toUpperCase() : '');
export const moneyText = (value: number | string | null | undefined, currency: string | null | undefined) => {
  if (value == null || value === '' || Number.isNaN(Number(value))) return '';
  const code = currencyCode(currency);
  const symbol = CURRENCY_SYMBOLS[code] ?? (code ? `${code} ` : '');
  return `${symbol}${Number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
export const isActiveStatus = (s: string | null | undefined) => ['active', '1', 'true'].includes(String(s ?? '').toLowerCase().trim());

export const sanitizeDecimal = (raw: string): string => {
  const cleaned = (raw ?? '').replace(/[^0-9.]/g, '');
  const [whole, ...rest] = cleaned.split('.');
  return rest.length ? `${whole}.${rest.join('')}` : whole;
};
export const withinLimit = (next: string, prev: string) => Number(next) <= QTY_RATE_MAX || Number(next) < Number(prev);
export const amountTooBig = (quantity: number | string | null | undefined, price: number | string) => (Number(quantity) || 0) * (Number(price) || 0) > AMOUNT_MAX;
export const AMOUNT_LIMIT_TEXT = `Quantity × price cannot be above ${AMOUNT_MAX.toLocaleString('en-IN')}.`;
export const limitText = (what: string) => `${what} cannot be above ${QTY_RATE_MAX.toLocaleString('en-IN', { maximumFractionDigits: 4 })}.`;
const DECIMAL_RE = /^\d*\.?\d+$/;

export const uomOf = (p?: ProductInfo) => p?.uom?.title || p?.uom?.short_code || '';
const imageOf = (p?: ProductInfo) => p?.primary_image_url || resolveFileUrl(p?.primary_image) || '';
const gstOf = (p?: ProductInfo) => (p?.gst_percentage?.percentage != null ? `${Number(p.gst_percentage.percentage)}%` : '—');
const temp = (v: number | string | null | undefined) => (v == null || v === '' ? '' : `${Number(v)}°C`);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

const STEPPER = {
  type: 'number', min: 0, step: 'any', inputMode: 'decimal' as const, className: 'so-step',
  onWheel: (e: WheelEvent<HTMLInputElement>) => e.currentTarget.blur(),
};

const SEEN_PHOTOS = new Set<string>();
const FAILED_PHOTOS = new Set<string>();
function ProductPhoto({ src }: { src: string }) {
  const [failed, setFailed] = useState(() => FAILED_PHOTOS.has(src));
  const seen = SEEN_PHOTOS.has(src);
  return src && !failed
    ? <img src={src} alt="" loading={seen ? 'eager' : 'lazy'} decoding={seen ? 'sync' : 'async'} className="so-photo" onLoad={() => SEEN_PHOTOS.add(src)} onError={() => { FAILED_PHOTOS.add(src); setFailed(true); }} />
    : MasterIcon.box(16, 2);
}

const PRODUCTS_PER_PAGE = 100;

export function useProductMaster(active: boolean, neededIds: number[]) {
  const [info, setInfo] = useState<Map<number, ProductInfo>>(() => new Map());
  const [list, setList] = useState<ProductInfo[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);
  const asked = useRef(new Set<number>());
  const query = useRef('');
  const page = useRef(1);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const remember = useCallback((items: ProductInfo[]) => setInfo(prev => {
    const next = new Map(prev);
    items.forEach(p => next.set(p.id, p));
    return next;
  }), []);

  const load = useCallback(async (q: string, pageNo: number) => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const { data } = await api.get<{ data?: ProductInfo[]; total?: number } | ProductInfo[]>('/products', {
        params: { per_page: PRODUCTS_PER_PAGE, page: pageNo, ...(q ? { q } : {}) },
      });
      if (mine !== seq.current) return;
      const items = Array.isArray(data) ? data : data.data ?? [];
      query.current = q;
      page.current = pageNo;
      setList(prev => (pageNo > 1 ? [...prev, ...items.filter(p => !prev.some(x => x.id === p.id))] : items));
      setTotal(Array.isArray(data) ? items.length : data.total ?? items.length);
      setFailed(false);
      remember(items);
    } catch {
      if (mine === seq.current) setFailed(true);
    } finally {
      if (mine === seq.current) { setLoading(false); setReady(true); }
    }
  }, [remember]);

  useEffect(() => {
    if (!active) return;
    asked.current.clear();
    setReady(false);
    void load('', 1);
    return () => { seq.current += 1; clearTimeout(timer.current); };
  }, [active, load]);

  const missing = ready ? [...new Set(neededIds)].filter(id => !info.has(id)).join(',') : '';
  useEffect(() => {
    const ids = missing.split(',').filter(Boolean).map(Number).filter(id => !asked.current.has(id));
    if (!ids.length) return;
    ids.forEach(id => asked.current.add(id));
    void Promise.allSettled(ids.map(id => api.get<ProductInfo>(`/products/${id}`))).then(res => {
      remember(res.flatMap(r => (r.status === 'fulfilled' && r.value.data?.id ? [r.value.data] : [])));
    });
  }, [missing, remember]);

  const search = useCallback((raw: string) => {
    clearTimeout(timer.current);
    const q = raw.trim();
    if (q === query.current) return;
    timer.current = setTimeout(() => { void load(q, 1); }, 300);
  }, [load]);
  const more = useCallback(() => { void load(query.current, page.current + 1); }, [load]);

  return { info, list, total, loading, failed, search, more };
}

const uomLine = (uom: string, text = uom) => <MkLine><Tooltip label={uom}><span className="so-uom">{text}</span></Tooltip></MkLine>;

export function leadProductColumns<R extends LeadProductBase>(info: Map<number, ProductInfo>) {
  const of = (r: R) => (r.product_id != null ? info.get(r.product_id) : undefined);
  const priceCell = (value: number | string | null | undefined, r: R) => {
    const text = moneyText(value, r.currency);
    const uom = uomOf(of(r));
    return text ? <MkStack><MkId>{text}</MkId>{uom && uomLine(uom, `per ${uom}`)}</MkStack> : <MkDash />;
  };
  return {
    priceCell,
    product: {
      key: 'product', label: 'Product', width: 270, align: 'left', grow: true, render: r => {
        const p = of(r);
        const code = formatProductCode(r.product_code ?? p?.product_code);
        return (
          <span className="so-prod"><MkEntity icon={<ProductPhoto key={imageOf(p)} src={imageOf(p)} />} title={r.product_name || p?.name || '—'} fit>
            {p?.generic_name && <MkLine teal icon={MasterIcon.tag(11)}><MkClip text={p.generic_name} max={34} /></MkLine>}
            <MkLine kv>
              {code && <MkCodeChip>{code}</MkCodeChip>}
              {p && <><em>HSN</em>{p.hsn?.hsn_code || '—'}<MkLineSep /><em>GST</em>{gstOf(p)}</>}
            </MkLine>
          </MkEntity></span>
        );
      },
    } as MasterColumn<R>,
    segment: {
      key: 'segment', label: 'Segment', width: 126, render: r => {
        const s = of(r)?.segment;
        const name = s?.name || r.product_category;
        if (!name) return <MkDash />;
        const high = /^high/i.test(s?.regulatory_status ?? '');
        return (
          <MkStack>
            <MkTag title={name}>{name}</MkTag>
            {s?.code && <MkId>{s.code}</MkId>}
            {s?.regulatory_status && <MkPill tone={high ? 'red' : 'green'} dot>{high ? 'High' : 'Low'} Regulatory</MkPill>}
          </MkStack>
        );
      },
    } as MasterColumn<R>,
    haz: {
      key: 'haz', label: 'Hazardous Status', width: 132, render: r => {
        const p = of(r);
        if (!p) return <MkDash />;
        return <HazardPill haz={/^haz/i.test(p.haz_type ?? '')} hazClass={p.haz_class?.name} />;
      },
    } as MasterColumn<R>,
    cold: {
      key: 'cold', label: 'Cold Chain', width: 112, render: r => {
        const p = of(r);
        if (!p) return <MkDash />;
        if (!p.cold_chain) return <MkPill tone="grey" dot>Not Required</MkPill>;
        const min = p.cold_chain_temp_min == null ? null : Number(p.cold_chain_temp_min);
        const max = p.cold_chain_temp_max == null ? null : Number(p.cold_chain_temp_max);
        return (
          <MkStack>
            <MkPill tone="cyan" dot>{coldChainPreset(min, max)?.label ?? (min != null && max != null ? 'Custom' : 'Required')}</MkPill>
            {(min != null || max != null) && <MkLine>{[temp(min), temp(max)].filter(Boolean).join(' – ')}</MkLine>}
          </MkStack>
        );
      },
    } as MasterColumn<R>,
    status: {
      key: 'status', label: 'Status', width: 88, render: r => {
        const s = String(r.product_status ?? of(r)?.status ?? '').trim();
        if (!s) return <MkDash />;
        if (isActiveStatus(s)) return <MkPill tone="teal" dot>Active</MkPill>;
        return <MkPill tone={/draft|pending/i.test(s) ? 'amber' : 'red'} dot>{capital(s)}</MkPill>;
      },
    } as MasterColumn<R>,
    quantity: {
      key: 'quantity', label: 'Quantity', width: 80,
      render: r => (r.quantity != null && r.quantity !== '' ? <MkId>{Number(r.quantity).toLocaleString('en-IN')}</MkId> : <MkDash />),
    } as MasterColumn<R>,
    uom: {
      key: 'uom', label: 'UOM', width: 62, render: r => (uomOf(of(r)) ? uomLine(uomOf(of(r))) : <MkDash />),
    } as MasterColumn<R>,
    target: { key: 'target', label: 'Target Price', width: 104, render: r => priceCell(r.target_price, r) } as MasterColumn<R>,
    currency: {
      key: 'currency', label: 'Currency', width: 76, render: r => (r.currency ? <MkCodeChip>{currencyCode(r.currency)}</MkCodeChip> : <MkDash />),
    } as MasterColumn<R>,
  };
}

type Draft = { product_id: number | null; currency: string; quantity: string; target_price: string; notes: string };
const EMPTY_DRAFT: Draft = { product_id: null, currency: '', quantity: '', target_price: '', notes: '' };
type DraftErrors = { product?: string; quantity?: string; target_price?: string; currency?: string };

const decimalError = (raw: string, what: string) => {
  const v = raw.trim();
  if (v && !DECIMAL_RE.test(v)) return `${capital(what)} should only include digits and decimal values.`;
  if (!v || Number(v) <= 0) return `Enter a ${what} greater than 0.`;
  return Number(v) > QTY_RATE_MAX ? limitText(capital(what)) : undefined;
};

const isIndia = (c?: string | null) => ['india', 'in', 'ind'].includes((c ?? '').trim().toLowerCase());

const lockReason = (r: DirectoryRow) => {
  const usedIn = r.used_in_documents ?? [];
  if (usedIn.length) return `Can't unmap — still on ${usedIn.join(', ')}. Remove it there first.`;
  if (r.has_shared_price) return "Can't unmap — a price has already been shared for this product.";
  if (r.sourcing_status) return "Can't unmap — a sourcing decision has been set. Unmapping is only allowed before sourcing.";
  return '';
};

type Props = {
  open: boolean;
  leadId: number | null;
  oppId: string;
  leadType?: string;
  onClose: () => void;
  viewOnly?: string;
  onChanged?: () => void;
  leadStage?: number;
  customerSegments?: string[];
  customerSegmentIds?: number[];
  customerCountry?: string | null;
};

export default function ProductDirectoryModal(props: Props) {
  return props.open ? <ProductDirectory {...props} /> : null;
}

function ProductDirectory({ leadId, oppId, leadType, onClose, onChanged, leadStage, customerSegments, customerSegmentIds, customerCountry, viewOnly }: Props) {
  const toast = useToast();
  const confirm = useConfirm();
  const [rows, setRows] = useState<DirectoryRow[]>([]);
  const [loading, setLoading] = useState(!!leadId);
  const [currencies, setCurrencies] = useState<CurrencyOpt[] | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<DirectoryRow | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [errors, setErrors] = useState<DraftErrors>({});
  const [saving, setSaving] = useState(false);

  const master = useProductMaster(true, rows.map(r => r.product_id));

  useEffect(() => {
    if (!leadId) return;
    let live = true;
    api.get<{ data: DirectoryRow[] }>(`/sales/leads/${leadId}/products`)
      .then(({ data }) => { if (live) setRows([...(data.data ?? [])].reverse()); })
      .catch(() => { if (live) toast.error('Load failed', 'Could not load the linked products'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [leadId, toast]);

  useEffect(() => {
    if (master.failed) toast.error('Load failed', 'Could not load the products master');
  }, [master.failed, toast]);

  const currenciesAsked = useRef(false);
  useEffect(() => {
    if (!formOpen || currenciesAsked.current) return;
    currenciesAsked.current = true;
    type Row = { code?: string | null; name?: string | null; status?: string | number | null };
    api.get<{ data?: Row[] } | Row[]>('/master/currencies')
      .then(({ data }) => {
        const list = (Array.isArray(data) ? data : data.data ?? [])
          .filter(r => ['', 'active', '1', 'true'].includes(String(r.status ?? '').toLowerCase()))
          .map(r => ({ code: String(r.code ?? '').toUpperCase(), name: r.name ?? null }))
          .filter(c => c.code);
        setCurrencies(list);
      })
      .catch(() => {
        currenciesAsked.current = false;
        setCurrencies([]);
        toast.error('Load failed', 'Could not load the currency master');
      });
  }, [formOpen, toast]);

  const lockedCurrency = useMemo(() => {
    const row = rows.find(r => r.currency);
    return row ? String(row.currency).toUpperCase() : null;
  }, [rows]);
  const domestic = isIndia(customerCountry);
  const hasCountry = !!(customerCountry ?? '').trim();
  const allowedCurrencies = useMemo(
    () => (hasCountry ? (currencies ?? []).filter(c => (c.code === 'INR') === domestic) : currencies ?? []),
    [currencies, hasCountry, domestic],
  );
  const onlyProduct = !!editing && rows.length === 1 && !domestic && !editing.used_in_documents?.length;
  const switching = !!editing && (!hasCountry || onlyProduct);
  const canPickCurrency = switching || (!lockedCurrency && !domestic);

  const defaultCurrency = lockedCurrency || (domestic ? 'INR' : allowedCurrencies.find(c => c.code === 'USD')?.code ?? '');

  useEffect(() => {
    if (switching) return;
    const fixed = !!lockedCurrency || domestic;
    if (!fixed && !currencies) return;
    setDraft(p => (p.currency === defaultCurrency || (!fixed && allowedCurrencies.some(c => c.code === p.currency.toUpperCase())) ? p : { ...p, currency: defaultCurrency }));
  }, [formOpen, switching, lockedCurrency, domestic, currencies, allowedCurrencies, defaultCurrency]);

  const blocked = () => {
    if (viewOnly) toast.warning('View only', `${viewOnly} Its products cannot be changed.`);
    return !!viewOnly;
  };
  const openLink = () => {
    if (blocked()) return;
    setEditing(null);
    setErrors({});
    setDraft({ ...EMPTY_DRAFT, currency: defaultCurrency });
    setFormOpen(true);
  };
  const openEdit = (row: DirectoryRow) => {
    if (blocked()) return;
    setEditing(row);
    setErrors({});
    setDraft({
      product_id: row.product_id,
      currency: String(row.currency ?? '').toUpperCase(),
      quantity: row.quantity != null ? String(row.quantity) : '',
      target_price: row.target_price != null ? String(row.target_price) : '',
      notes: row.notes ?? '',
    });
    setFormOpen(true);
  };
  const closeForm = () => { setFormOpen(false); setEditing(null); setErrors({}); };

  const change = (patch: Partial<Draft>, key: keyof DraftErrors) => {
    setDraft(p => ({ ...p, ...patch }));
    setErrors(e => (e[key] ? { ...e, [key]: undefined } : e));
  };

  const changeNumber = (key: 'quantity' | 'target_price', raw: string) => {
    const next = sanitizeDecimal(raw);
    if (withinLimit(next, draft[key])) change({ [key]: next }, key);
    else setErrors(e => ({ ...e, [key]: limitText(key === 'quantity' ? 'Quantity' : 'Target price') }));
  };

  const save = async () => {
    if (!leadId || saving) return;
    const errs: DraftErrors = {
      product: draft.product_id ? undefined : 'Select a product first.',
      quantity: decimalError(draft.quantity, 'quantity'),
      target_price: decimalError(draft.target_price, 'target price') ?? (amountTooBig(draft.quantity, draft.target_price) ? AMOUNT_LIMIT_TEXT : undefined),
      currency: draft.currency ? undefined : currencies && !allowedCurrencies.length ? 'Add a currency in the Currency master first.' : 'Select a currency.',
    };
    setErrors(errs);
    if (Object.values(errs).some(Boolean)) {
      toast.warning('Please check the highlighted fields', 'Fill the required details and keep the values within the limit.');
      return;
    }
    const values = {
      currency: draft.currency,
      quantity: Number(draft.quantity),
      target_price: Number(draft.target_price),
      notes: draft.notes || null,
    };
    setSaving(true);
    try {
      if (editing) {
        const code = draft.currency.toUpperCase();
        const cascade = rows.some(r => r.id !== editing.id && r.currency && String(r.currency).toUpperCase() !== code);
        const relabel = !cascade && !!editing.has_shared_price && !!editing.currency && editing.currency.toUpperCase() !== code;
        if (cascade || relabel) {
          const ok = await confirm({
            title: `Switch to ${code}?`,
            tone: 'warning',
            confirmLabel: 'Yes',
            cancelLabel: 'Cancel',
            message: (
              <>
                Changing the currency applies <strong>{code}</strong> to {relabel ? 'this product' : 'all products'} — only the label changes, amounts aren't converted.
                {(relabel || (leadStage ?? 1) >= 4) && <><br />Already-shared prices will be re-labelled too.</>}
              </>
            ),
          });
          if (!ok) return;
        }
        const { data } = await api.put<{ cascaded_count?: number }>(
          `/sales/leads/${leadId}/products/${editing.id}`,
          { ...values, ...(cascade ? { cascade_currency: true } : {}) },
        );
        setRows(prev => prev.map(r => (r.id === editing.id ? { ...r, ...values } : cascade ? { ...r, currency: values.currency } : r)));
        const n = data?.cascaded_count ?? 0;
        if (cascade && n > 0) toast.success('Opportunity re-priced', `${n + 1} products now in ${code}`);
        else toast.success('Product updated', 'Quantity and target price saved');
      } else {
        const productId = draft.product_id!;
        const { data } = await api.post<{ data: { id: number; product?: { product_code?: string; name?: string; status?: string; segment?: { name: string | null } | null } } }>(
          `/sales/leads/${leadId}/products`,
          { product_id: productId, ...values },
        );
        const created = data.data;
        const p = master.info.get(productId);
        setRows(prev => [...prev, {
          id: created.id,
          product_id: productId,
          product_code: created.product?.product_code ?? p?.product_code ?? null,
          product_name: created.product?.name ?? p?.name ?? null,
          product_status: created.product?.status ?? p?.status ?? null,
          product_category: created.product?.segment?.name ?? p?.segment?.name ?? null,
          ...values,
          sourcing_status: null,
          used_in_documents: [],
        }]);
        toast.success('Product linked', `Added to ${oppId}`);
      }
      closeForm();
      onChanged?.();
    } catch (e: any) {
      const message = e?.response?.data?.message;
      if (e?.response?.status === 403) toast.warning('View-only lead', message ?? 'You can view this lead, but not change its products.');
      else toast.error(editing ? 'Update failed' : 'Save failed', message ?? 'Could not save this product');
    } finally {
      setSaving(false);
    }
  };

  const unmap = (row: DirectoryRow) => {
    if (blocked()) return;
    const reason = lockReason(row);
    if (reason) { toast.warning('Product is locked', reason); return; }
    void confirm({
      title: 'Unmap Product',
      tone: 'danger',
      confirmLabel: 'Unmap',
      cancelLabel: 'Cancel',
      busyLabel: 'Unmapping…',
      message: <>Unmap <strong>{row.product_name ?? 'this product'}</strong>? It will be removed from this opportunity's directory.</>,
      onConfirm: async () => {
        try {
          await api.delete(`/sales/leads/${leadId}/products/${row.id}`);
          setRows(prev => prev.filter(r => r.id !== row.id));
          toast.success('Unmapped', 'Removed from the directory');
          onChanged?.();
        } catch (e: any) {
          toast.error('Remove failed', e?.response?.data?.message ?? 'Could not unmap');
        }
      },
    });
  };

  const columns = (start: number): MasterColumn<DirectoryRow>[] => {
    const c = leadProductColumns<DirectoryRow>(master.info);
    return [
      { key: 'sr', label: 'Sr. No', width: 66, render: (_, i) => <MkSr n={start + i + 1} /> },
      c.product, c.segment, c.haz, c.cold, c.status, c.quantity, c.uom, c.target, c.currency,
      {
        key: 'action', label: 'Action', width: 104, render: r => {
          const closed = viewOnly && `View only — ${viewOnly}`;
          const reason = closed || lockReason(r);
          return (
            <MkActions>
              <MkAction locked={!!viewOnly} icon={MasterIcon.edit(null)} label={closed || 'Edit Product'} onClick={() => openEdit(r)} />
              <MkAction soft locked={!!reason} icon={MasterIcon.trashBin(null)} label={reason || 'Unmap Product'} onClick={() => unmap(r)} />
            </MkActions>
          );
        },
      },
    ];
  };

  const offReason = (p: ProductInfo) => {
    const name = p.segment?.name?.trim() ?? '';
    const segId = p.segment_id ?? p.segment?.id ?? null;
    const names = (customerSegments ?? []).map(s => s.trim()).filter(Boolean);
    const off = customerSegmentIds?.length
      ? segId != null && !customerSegmentIds.includes(Number(segId))
      : names.length > 0 && !!name && !names.some(s => s.toLowerCase() === name.toLowerCase());
    return off ? `Not in the customer's segment (${names.join(', ')}) — this product belongs to “${name}”.` : undefined;
  };
  const toOption = (p: ProductInfo): MasterPickOption => {
    const active = isActiveStatus(p.status);
    return {
      value: String(p.id),
      title: p.name ?? '—',
      icon: <ProductPhoto key={imageOf(p)} src={imageOf(p)} />,
      desc: p.generic_name,
      meta: [
        { icon: <MkCodeChip>{formatProductCode(p.product_code)}</MkCodeChip>, text: 'HSN', value: { text: p.hsn?.hsn_code || '—' } },
        { text: 'GST', value: { text: gstOf(p) } },
        { text: p.segment?.name },
      ],
      end: <MkPill tone={active ? 'green' : 'red'} dot>{active ? 'Active' : 'Inactive'}</MkPill>,
      off: offReason(p),
    };
  };
  const mapped = new Set(rows.map(r => r.product_id));
  const free = master.list.filter(p => !mapped.has(p.id));
  const picked = draft.product_id != null
    ? master.info.get(draft.product_id) ?? (editing ? {
      id: editing.product_id, product_code: editing.product_code, name: editing.product_name, status: editing.product_status,
      segment: { name: editing.product_category },
    } : undefined)
    : undefined;
  const options = (picked && !free.some(p => p.id === picked.id) ? [...free, picked] : free).map(toOption);
  const auto = 'Auto-fills from product';

  return (
    <>
      <MasterPopup formHeader width={1320} icon={MasterIcon.box(22, 2)} title={`Product Directory · ${oppId}`}
        sub={`${leadType ? `${leadType} — products` : 'Products'} linked to this opportunity from the Product Master.`} onClose={onClose}
        footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>{viewOnly ? <><b>View only</b> · {viewOnly}</> : <>Changes apply to <b>{oppId}</b></>}</MasterPopupNote>}
        footer={<>
          <MasterPopupButton onClick={onClose}>{viewOnly ? 'Close' : 'Cancel'}</MasterPopupButton>
          {!viewOnly && <MasterPopupButton primary onClick={onClose}>{MasterIcon.check(14, 2.2)}Save Products</MasterPopupButton>}
        </>}>
        <MasterMapCard icon={MasterIcon.tag(14)} cardTitle="Opportunity Products" cardSub="Products the customer is enquiring for, with quantity & target price"
          action={<MasterPopupAction disabled={loading || !leadId || !!viewOnly} onClick={openLink}>{MasterIcon.plus(13, 2.4)}Link Product to {oppId}</MasterPopupAction>}
          rows={rows} rowKey={r => r.id} columns={columns} loading={loading} skeleton={cols => <LeadTableSkeleton columns={cols} rows={3} />} unit={rows.length === 1 ? 'product' : 'products'}
          emptyClassName="so-blank" emptyTitle="No products linked yet"
          emptyText={viewOnly ? undefined : <>Use <strong>Link Product to {oppId}</strong> to add products from the Product Master with quantity, target price &amp; currency.</>} />
      </MasterPopup>

      {formOpen && (
        <MasterPopup size="form" busy={saving} icon={MasterIcon.box(22, 2)} title={editing ? 'Edit Product' : 'Link Product'}
          sub={editing ? `Update quantity & target price for ${editing.product_name ?? 'this product'}` : `Link a product with quantity & target price to ${oppId}`}
          onClose={closeForm}
          footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>Fields marked <b>AUTO</b> are fetched and locked</MasterPopupNote>}
          footer={<>
            <MasterPopupButton onClick={closeForm}>Cancel</MasterPopupButton>
            <MasterPopupButton primary busy={saving} onClick={() => void save()}>
              {!saving && (editing ? MasterIcon.check(14, 2.2) : MasterIcon.link(14, 2.2))}
              {saving ? 'Saving…' : editing ? 'Update Product' : 'Link Product'}
            </MasterPopupButton>
          </>}>
          <MasterPopupCard icon={MasterIcon.box(14)} title="Product Details" sub="Pick a product — code, segment, HSN / SAC and UOM fill in automatically">
            <MasterFormGrid cols={3}>
              <MasterField label="Product" required error={errors.product} className="mk-span-3">
                <MasterPicker single flat keys fullPick showEnd hideCount noun="product" groupTitle="Products"
                  placeholder="Select Product" searchPlaceholder="Search product name, code, HSN or segment"
                  options={options} selected={draft.product_id != null ? [String(draft.product_id)] : []}
                  onChange={v => change({ product_id: v[0] ? Number(v[0]) : null }, 'product')}
                  onSearch={master.search} onMore={master.more} loading={master.loading} disabled={!!editing}
                  total={master.total == null ? null : master.total - (master.list.length - options.length)} />
              </MasterField>
              <MasterField label="Product Code"><MasterAutoInput label="Product Code" value={picked ? formatProductCode(picked.product_code) || '—' : ''} placeholder={auto} /></MasterField>
              <MasterField label="Segment"><MasterAutoInput label="Segment" value={picked ? picked.segment?.name || '—' : ''} placeholder={auto} /></MasterField>
              <MasterField label="HSN / SAC Code"><MasterAutoInput label="HSN / SAC Code" value={picked ? picked.hsn?.hsn_code || '—' : ''} placeholder={auto} /></MasterField>
            </MasterFormGrid>
          </MasterPopupCard>
          <MasterPopupCard icon={MasterIcon.dollar(14)} title="Quantity & Target Price" sub="Enter the required quantity and the customer's target price per unit">
            <MasterFormGrid cols={3}>
              <MasterField label="Quantity" required error={errors.quantity}>
                <MasterInput {...STEPPER} placeholder="Enter quantity" value={draft.quantity}
                  onChange={e => changeNumber('quantity', e.target.value)} />
              </MasterField>
              <MasterField label="UOM"><MasterAutoInput label="UOM" value={picked ? uomOf(picked) || '—' : ''} placeholder={auto} /></MasterField>
              <MasterField label="Target Price" required error={errors.target_price ?? errors.currency}>
                {canPickCurrency ? (
                  <div className="smd-ov">
                    <div className="smd-ov__cur">
                    <MasterPicker single flat snug softCode codeLead hideCount rowIcon={false} menuStart menuMinWidth={250} rows={6} menuClassName="smd-ov-menu" noun="currency" groupTitle="Currency"
                      placeholder="Currency" searchPlaceholder="Search currency" loading={!currencies}
                      options={(allowedCurrencies.some(c => c.code === draft.currency) || !draft.currency ? allowedCurrencies : [{ code: draft.currency, name: null }, ...allowedCurrencies])
                        .map(c => ({ value: c.code, title: c.name || c.code, code: c.code }))}
                      selected={draft.currency ? [draft.currency] : []}
                      onChange={v => { if (v[0]) change({ currency: v[0] }, 'currency'); }} />
                    </div>
                    <MasterInput {...STEPPER} placeholder="Target price per unit" value={draft.target_price}
                      onChange={e => changeNumber('target_price', e.target.value)} />
                  </div>
                ) : (
                  <MasterInput prefix={draft.currency} {...STEPPER} placeholder="Target price per unit" value={draft.target_price}
                    onChange={e => changeNumber('target_price', e.target.value)} />
                )}
              </MasterField>
            </MasterFormGrid>
          </MasterPopupCard>
        </MasterPopup>
      )}
    </>
  );
}
