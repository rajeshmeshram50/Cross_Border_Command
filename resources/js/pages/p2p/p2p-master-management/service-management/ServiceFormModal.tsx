import { Suspense, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  MasterPopupHeader, MasterPopupHeadButton, MasterPopupFooter, MasterPopupNote, MasterRequiredMark, MasterPopupButton,
  MasterPopupCard, MasterFormGrid, MasterField, MasterInput, MasterTextarea, MasterSelectField, MasterDropzone, MasterFileRow, MasterIconButton, MasterStages, MasterPrevSummary, MasterPrevStage, MasterPrevGroup, MasterPrevCell, MasterFormOverlay, MasterFormBox, MasterFormBody, MasterFormWait, MasterIcon,
} from '../../../../components/master-kit';
import { useToast } from '../../../../contexts/ToastContext';
import Tooltip from '../../../../components/ui/Tooltip';
import {
  KIND_SUB, KIND_TITLE, MATERIAL_NAME_PH, OTHER_NAME_PH, OTHER_TYPES,
  type MappedSupplier, type OtherType, type ServiceKind, type ServiceRecord, type ServiceVals, type SavedField,
} from './serviceData';
import {
  fetchServiceSuppliers, loadServiceBundle, loadServiceCategories, loadServiceFile, saveServiceCore,
  saveServiceSuppliersStep, syncServiceSuppliers, unmapServiceSupplier, type CoreImage, type ExistingImage, type Opt, type
  SavedAttachment, type ServiceBundle, type ServiceCategoryRow,
} from './serviceApi';
import { createSegment, loadSegmentCodes, segmentReg } from '../masterDataApi';
import { apiError } from '../../../../utils/apiError';
import { SegmentChangeGate, SupplierMapPanel } from './ServiceSupplierModal';
import ServiceGstModal from './ServiceGstModal';
import { SVC_ICONS } from './serviceIcons';
import type { SegmentForm } from '../../../clm/compliance/ClmSegmentPage';
import { lazyPage } from '../../../../utils/lazyPage';
import { bustAllMasterBundles } from '../../../../utils/bustMasterBundles';
import { ServiceFormSkeleton } from './serviceLoading';
import { Shimmer } from '../../../../components/ui/Shimmer';
import { ImageDrop } from '../product-management/MediaDrop';
import AttachPicker from '../../../../components/attach-picker/AttachPicker';
import './service-form.css';

const MasterQuickAddForm = lazyPage(() => import('../../../master/MasterPage').then(m => ({ default: m.MasterQuickAddForm })));
const loadSegmentKit = () => import('../../../clm/compliance/ClmSegmentPage');
type SegmentModalProps = ComponentProps<typeof import('../../../clm/compliance/ClmSegmentPage').SegmentModal>;
const SegmentQuickAdd = lazyPage(() => loadSegmentKit().then(m => ({
  default: ({ codes, ...p }: Omit<SegmentModalProps, 'nextCode'> & { codes: string[] }) => (
    <m.SegmentModal {...p} nextCode={m.nextSegmentCode(codes.map(code => ({ code })))} />
  ),
})));
const warmQuickAdds = () => { void loadSegmentKit(); void import('../../../master/MasterPage'); };

const SEG_NAME_MAX = 20;

export interface ServiceFormInput {
  kind: ServiceKind;
  record?: ServiceRecord;
  code: string;
  otype?: OtherType;
  images?: ExistingImage[];
  attachments?: SavedAttachment[];
  loading?: boolean;
  instant?: boolean;
}

const DESC_MAX = 10000;
const NOTE_MAX = 2000;
const NAME_MAX = 150;
const BRAND_MAX = 255;
const HAS_LETTER = /\p{L}/u;
const IMG_MAX_MB = 2;
const ATT_MAX_MB = 10;
const IMAGES_MAX = 10;
const IMG_EXT = ['jpg', 'jpeg', 'png', 'webp'];
const ATT_EXT = ['pdf', 'jpg', 'jpeg', 'png'];
const ATT_ACCEPT = '.pdf,.png,.jpg,.jpeg';
const VIEWABLE_EXT = ['pdf', 'jpg', 'jpeg', 'png'];
const extOf = (f: File) => (f.name.split('.').pop() ?? '').toLowerCase();
const overMb = (f: File, mb: number) => f.size > mb * 1024 * 1024;

const API_FIELD: Record<string, keyof ServiceVals> = {
  name: 'name', description: 'desc', provider_brand: 'provider', category_id: 'category', segment_id: 'segment',
  hsn_id: 'hsn', uom_id: 'uom', gst_id: 'gstId', haz_type: 'haz', haz_class_id: 'hazClass', condition_id: 'condition',
  packaging_id: 'packaging', department_id: 'dept', delivery_type: 'delivery', billing_frequency: 'billing',
  remark: 'remark', confidential_info: 'confidential', classification: 'otype',
  images: 'img1', attachment_files: 'att',
};

type ShownImage = { id: number; name: string; src?: string; isPrimary?: boolean };
type MainRef = { saved: number } | { file: File };

type QuickSlug = 'service_categories' | 'segments' | 'hsn_codes' | 'uom' | 'haz_class' | 'conditions' | 'packaging_material';
type AddMaster = (slug: QuickSlug, field: keyof ServiceVals) => void;

type FormOpts = {
  categoriesLoading?: boolean;
  categories: Opt[]; segments: Opt[]; hsn: Opt[]; uom: Opt[]; depts: Opt[]; hazClasses: Opt[];
  conditions: Opt[]; packaging: Opt[]; delivery: string[]; billing: string[]; haz: string[];
};

const buildOpts = (b: ServiceBundle | null, kind: ServiceKind, otype?: OtherType, cats?: ServiceCategoryRow[] | null, segCodes: Record<string, string> = {}): FormOpts => {
  const type = kind === 'soft' ? 'soft_digital' : kind === 'other' ? 'other_operational' : 'self_consumable';
  const isOff = (r: unknown) => String((r as { status?: string | null })?.status ?? '').trim().toLowerCase() === 'inactive';
  const lastOff = (list: Opt[]) => list.sort((x, y) => Number(!!x.disabled) - Number(!!y.disabled));
  const o = <T,>(rows: T[] | undefined, id: (r: T) => number, label: (r: T) => string): Opt[] =>
    lastOff((rows ?? []).map(r => (isOff(r)
      ? { value: String(id(r)), label: label(r), disabled: true, disabledReason: `${label(r)} · Inactive in the master · cannot be selected` }
      : { value: String(id(r)), label: label(r) })));
  return {
    categories: o(
      (cats ?? []).filter(c => c.service_type === type && (type !== 'other_operational' || c.classification === (otype ?? 'professional'))),
      c => c.id, c => c.name,
    ),
    segments: lastOff((b?.segments ?? []).map(r => {
      const reg = segmentReg(r.regulatory_status);
      const code = segCodes[String(r.id)] || undefined;
      const cut = r.name.length > SEG_NAME_MAX;
      return {
        value: String(r.id), label: cut ? `${r.name.slice(0, SEG_NAME_MAX).trimEnd()}…` : r.name, code,
        ...(cut ? { fullLabel: r.name } : {}),
        ...(reg ? { badges: [{ text: reg === 'highly' ? 'High Regulatory' : 'Low Regulatory', pillText: reg === 'highly' ? 'High' : 'Low', tone: reg === 'highly' ? 'red' as const : 'green' as const, listOutline: true }] } : {}),
        ...(isOff(r) ? { disabled: true, disabledReason: `${r.name} · Inactive in the master · cannot be selected` } : {}),
      };
    })),
    hsn: o(b?.hsn_codes, r => r.id, r => (r.description ? `${r.hsn_code} · ${r.description}` : r.hsn_code)),
    uom: o(b?.uom, r => r.id, r => (r.short_code ? `${r.title} (${r.short_code})` : r.title)),
    depts: o(b?.departments, r => r.id, r => r.name),
    hazClasses: o(b?.haz_class, r => r.id, r => r.name),
    conditions: o(b?.conditions, r => r.id, r => r.title),
    packaging: o(b?.packaging_material, r => r.id, r => r.title),
    delivery: b?.delivery_types ?? [],
    billing: b?.billing_frequencies ?? [],
    haz: b?.haz_types ?? ['Non Hazardous', 'Hazardous'],
  };
};

const skeletonOf = (kind: ServiceKind): ComponentProps<typeof ServiceFormSkeleton>['cards'] => (kind === 'soft' || kind === 'other'
  ? [
    { icon: kind === 'soft' ? SVC_ICONS.maintenance : SVC_ICONS[kind], title: 'Service Core Information', fields: kind === 'soft' ? 8 : 9, cols: kind === 'soft' ? 4 : 3 },
    { icon: MasterIcon.clip(14, 2.1), title: 'Attachment & Remarks', fields: 2, cols: 2 },
  ]
  : [
    { icon: SVC_ICONS[kind], title: `${kind === 'trackable' ? 'Trackable' : 'Consumable'} Material / Goods Core Information`, fields: 6 },
    { icon: SVC_ICONS.all, title: 'General Information', fields: 6 },
  ]);

type Stage = 1 | 2;
type Errors = Partial<Record<keyof ServiceVals, string>>;

const REQUIRED: Record<ServiceKind, Array<keyof ServiceVals>> = {
  soft: ['name', 'category', 'provider', 'segment', 'delivery', 'hsn', 'uom', 'desc'],
  other: ['name', 'otype', 'category', 'provider', 'segment', 'dept', 'billing', 'hsn', 'uom', 'desc'],
  trackable: ['name', 'make', 'segment', 'desc', 'img1', 'haz', 'uom', 'hsn', 'condition', 'packaging'],
  consumable: ['name', 'make', 'segment', 'desc', 'img1', 'haz', 'uom', 'hsn', 'condition', 'packaging'],
};

const emptyVals = (kind: ServiceKind, otype?: OtherType): ServiceVals => ({
  name: '', desc: '',
  ...(kind === 'other' ? { otype: otype ?? 'professional' } : {}),
});

export default function ServiceFormModal({
  input, onClose, onSubmit, onChanged,
}: {
  input: ServiceFormInput;
  onClose: () => void;
  onSubmit: (rec: ServiceRecord, isEdit: boolean) => void;
  onChanged?: () => void;
}) {
  const toast = useToast();
  const { kind, record, code } = input;
  const isEdit = !!record;

  const [stage, setStage] = useState<Stage>(1);
  const [vals, setVals] = useState<ServiceVals>(() => record ? { ...record.vals } : emptyVals(kind, input.otype));
  const [suppliers, setSuppliers] = useState<MappedSupplier[]>(() => record?.suppliers ?? []);
  const domesticCount = suppliers.filter(s => s.origin !== 'international').length;
  const gstLocked = domesticCount > 0 && vals.gstPct != null;
  const [errors, setErrors] = useState<Errors>({});
  const [files, setFiles] = useState<FileMap>({});
  const [gstOpen, setGstOpen] = useState(false);
  const [serviceId, setServiceId] = useState<number | undefined>(record?.id);
  const [saving, setSaving] = useState(false);
  const [supBusy, setSupBusy] = useState(false);
  const [quickAdd, setQuickAdd] = useState<{ slug: QuickSlug; field: keyof ServiceVals } | null>(null);
  const [segPending, setSegPending] = useState<string | null>(null);
  const addMaster: AddMaster = (slug, field) => setQuickAdd({ slug, field });
  const [bundle, setBundle] = useState<ServiceBundle | null>(null);
  const catType = kind === 'soft' ? 'soft_digital' : kind === 'other' ? 'other_operational' : null;
  const catClass = kind === 'other' ? (vals.otype ?? 'professional') : undefined;
  const [categories, setCategories] = useState<ServiceCategoryRow[] | null>(catType ? null : []);
  const [catLoading, setCatLoading] = useState(false);
  useEffect(() => {
    if (!catType) return;
    let live = true;
    setCatLoading(true);
    loadServiceCategories(catType, catClass)
      .then(rows => { if (live) { setCategories(rows); setCatLoading(false); } })
      .catch(e => {
        if (!live) return;
        setCategories([]);
        setCatLoading(false);
        toast.error('Could not load service categories', apiError(e, 'Close the form and try again.'));
      });
    return () => { live = false; };
  }, [catType, catClass, toast]);
  const [savedImages, setSavedImages] = useState<ExistingImage[]>(input.images ?? []);
  const [removedImageIds, setRemovedImageIds] = useState<number[]>([]);
  const [savedAtts, setSavedAtts] = useState<SavedAttachment[]>(input.attachments ?? []);
  const [removedAttIds, setRemovedAttIds] = useState<number[]>([]);
  const [imageUrls, setImageUrls] = useState<Record<number, string>>({});

  const imageAskRef = useRef(new Set<number>());
  const imageUrlsRef = useRef<Record<number, string>>({});
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      Object.values(imageUrlsRef.current).forEach(u => URL.revokeObjectURL(u));
    };
  }, []);
  useEffect(() => {
    savedImages.forEach(img => {
      if (imageAskRef.current.has(img.id)) return;
      imageAskRef.current.add(img.id);
      loadServiceFile(img.path)
        .then(url => {
          if (!mountedRef.current) { URL.revokeObjectURL(url); return; }
          imageUrlsRef.current[img.id] = url;
          setImageUrls(m => ({ ...m, [img.id]: url }));
        })
        .catch(() => { imageAskRef.current.delete(img.id); });
    });
  }, [savedImages]);

  const keptImages = savedImages.filter(i => !removedImageIds.includes(i.id));
  const mainKept = keptImages.some(i => i.isPrimary);
  const savedShown: ShownImage[] = [...keptImages.filter(i => i.isPrimary), ...keptImages.filter(i => !i.isPrimary)]
    .map(i => ({ id: i.id, name: i.name, src: imageUrls[i.id], isPrimary: i.isPrimary }));
  const keptAtts = savedAtts.filter(x => !removedAttIds.includes(x.id));
  const removeSavedImage = (id: number) => setRemovedImageIds(ids => (ids.includes(id) ? ids : [...ids, id]));
  const [mainPick, setMainPick] = useState<MainRef | null>(null);
  const mainRef: MainRef | null = mainPick && (('saved' in mainPick && keptImages.some(i => i.id === mainPick.saved))
    || ('file' in mainPick && (files.img1 ?? []).includes(mainPick.file))) ? mainPick : null;
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    loadServiceBundle()
      .then(b => { if (live) setBundle(b); })
      .catch(e => { if (live) toast.error('Could not load form options', apiError(e, 'Please close the form and try again.')); });
    return () => { live = false; };
  }, [toast]);

  const [segCodes, setSegCodes] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!bundle) return;
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(warmQuickAdds, { timeout: 3000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = window.setTimeout(warmQuickAdds, 1000);
    return () => window.clearTimeout(t);
  }, [bundle]);
  useEffect(() => { loadSegmentCodes().then(setSegCodes).catch(() => {}); }, []);
  const opts = useMemo(() => {
    const o = buildOpts(bundle, kind, vals.otype, categories, segCodes);
    const saved = record?.savedLabels;
    if (!saved) return o;
    const keep = <T extends { value: string; label: string }>(list: T[], f: SavedField, field: keyof ServiceVals): T[] => {
      const v = String(record?.vals[field] ?? ''), label = saved[f];
      return v && label && vals[field] === v && !list.some(x => x.value === v) ? [...list, { value: v, label, disabled: true, disabledReason: `${label} · Inactive in the master · cannot be selected` } as unknown as T] : list;
    };
    return {
      ...o,
      categories: keep(o.categories, 'category', 'category'), segments: keep(o.segments, 'segment', 'segment'),
      hsn: keep(o.hsn, 'hsn', 'hsn'), uom: keep(o.uom, 'uom', 'uom'), depts: keep(o.depts, 'dept', 'dept'),
      hazClasses: keep(o.hazClasses, 'hazClass', 'hazClass'), conditions: keep(o.conditions, 'condition', 'condition'),
      packaging: keep(o.packaging, 'packaging', 'packaging'),
    };
  }, [bundle, kind, vals.otype, vals.category, vals.segment, vals.hsn, vals.uom, vals.dept, vals.hazClass, vals.condition, vals.packaging, categories, segCodes, record]); // eslint-disable-line react-hooks/exhaustive-deps
  const segNameOf = (v?: string) => { const o = opts.segments.find(x => x.value === v); return o?.fullLabel ?? o?.label ?? 'this segment'; };
  const formLoading = !!input.loading || !bundle || categories === null;
  const fieldOpts = useMemo(() => ({ ...opts, categoriesLoading: catLoading }), [opts, catLoading]);
  const gstRateId = useMemo(() => {
    if (vals.gstId) return vals.gstId;
    if (vals.gstPct == null) return undefined;
    const hit = (bundle?.gst_percentage ?? []).find(g => Number(g.percentage) === vals.gstPct);
    return hit ? String(hit.id) : undefined;
  }, [vals.gstId, vals.gstPct, bundle]);

  const addAtts = (picked: File[]) => {
    const rejected: string[] = [];
    const ok = picked.filter(x => {
      if (!ATT_EXT.includes(extOf(x))) { rejected.push(`${x.name} is not a PDF, PNG or JPG file`); return false; }
      if (overMb(x, ATT_MAX_MB)) { rejected.push(`${x.name} is over ${ATT_MAX_MB} MB`); return false; }
      return true;
    });
    if (ok.length > 1) rejected.push('only one attachment can be added');
    if (rejected.length) {
      setErrors(e => ({ ...e, att: `One PDF, PNG or JPG file, up to ${ATT_MAX_MB} MB` }));
      toast.warning(ok.length ? 'Only the first file was added' : 'File not added', rejected.join(' · '));
    } else if (errors.att) setErrors(e => ({ ...e, att: undefined }));
    if (ok.length) {
      setFiles(p => ({ ...p, atts: [ok[0]] }));
      if (keptAtts.length) setRemovedAttIds(ids => [...new Set([...ids, ...keptAtts.map(a => a.id)])]);
    }
  };
  const removeNewAtt = (i: number) => setFiles(p => ({ ...p, atts: (p.atts ?? []).filter((_, k) => k !== i) }));
  const removeSavedAtt = (id: number) => setRemovedAttIds(ids => (ids.includes(id) ? ids : [...ids, id]));
  const att: AttProps = { files: files.atts ?? [], saved: keptAtts, add: addAtts, removeNew: removeNewAtt, removeSaved: removeSavedAtt };

  const setImages = (picked: File[]) => {
    const prev = files.img1 ?? [];
    const added = picked.slice(prev.length);
    const rejected: string[] = [];
    let ok = added.filter(x => {
      if (!IMG_EXT.includes(extOf(x))) { rejected.push(`${x.name} is not a PNG, JPG or WEBP image`); return false; }
      if (overMb(x, IMG_MAX_MB)) { rejected.push(`${x.name} is over ${IMG_MAX_MB} MB`); return false; }
      return true;
    });
    const cap = Math.max(0, IMAGES_MAX - keptImages.length);
    const keepPrev = picked.slice(0, prev.length);
    if (keepPrev.length + ok.length > cap) {
      rejected.push(`a service can have up to ${IMAGES_MAX} images`);
      ok = ok.slice(0, Math.max(0, cap - keepPrev.length));
    }
    if (rejected.length) {
      setErrors(e => ({ ...e, img1: `Images must be PNG, JPG or WEBP, ${IMG_MAX_MB} MB max` }));
      toast.warning('Some images were not added', rejected.join(' · '));
    } else if (errors.img1) setErrors(e => ({ ...e, img1: undefined }));
    const list = [...keepPrev, ...ok];
    setFiles(p => ({ ...p, img1: list }));
    setVals(p => ({ ...p, img1: list.length === 0 ? '' : `${list.length} images` }));
  };

  const locked = saving || supBusy;
  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || lockedRef.current) return;
      if (document.querySelector('.mk-pop-ov, .supch-ov, .avm-backdrop, .clm-modal-bd, .master-modal.show, .cam-layer, .sta-att')) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [onClose]);

  const set = <K extends keyof ServiceVals>(k: K, v: ServiceVals[K]) => {
    if (k === 'segment' && vals.segment && v !== vals.segment && suppliers.length) {
      setSegPending(String(v ?? ''));
      return;
    }
    const clearHaz = k === 'haz' && v !== 'Hazardous';
    setVals(p => ({ ...p, [k]: v, ...(clearHaz ? { hazClass: '' } : {}) }));
    if (errors[k] || (clearHaz && errors.hazClass)) {
      setErrors(e => ({ ...e, [k]: undefined, ...(clearHaz ? { hazClass: undefined } : {}) }));
    }
  };

  const unmapForSegment = async (s: MappedSupplier) => {
    if (serviceId == null || s.mapId == null) return;
    try {
      await unmapServiceSupplier(serviceId, s.mapId);
    } catch (e) {
      toast.error('Could not unmap the supplier', apiError(e, 'Please try again.'));
      return;
    }
    onChanged?.();
    const left = suppliers.filter(x => x.mapId !== s.mapId);
    setSuppliers(left);
    if (left.length || !segPending) {
      toast.success('Supplier unmapped', `${s.name} removed from ${code}`);
      return;
    }
    setVals(p => ({ ...p, segment: segPending }));
    setErrors(e => ({ ...e, segment: undefined }));
    setSegPending(null);
    toast.success('Supplier unmapped, segment changed', 'Click Save & Next to save the new segment.');
  };

  const setOtype = (v: string) => {
    setVals(p => ({ ...p, otype: v as OtherType, category: '' }));
    setErrors(e => ({ ...e, otype: undefined }));
  };

  const validate = (): boolean => {
    const next: Errors = {};
    REQUIRED[kind].forEach(k => {
      if (k === 'img1') {
        if (files.img1?.length || mainKept || mainRef) return;
        next.img1 = keptImages.length ? 'The main image was removed — add an image to use as the main one' : 'Add at least one service image';
        return;
      }
      const v = vals[k];
      if (v == null || String(v).trim() === '') next[k] = 'This field is required';
    });
    const brandKey = kind === 'trackable' || kind === 'consumable' ? 'make' : 'provider';
    if (!next.name && vals.name.trim().length > NAME_MAX) next.name = `Service name must be at most ${NAME_MAX} characters`;
    if (!next.name && !HAS_LETTER.test(vals.name)) next.name = 'Service name must contain letters, not only numbers or special characters';
    else if (!next.name && vals.name.trim().length < 2) next.name = 'Service name must be at least 2 characters';
    if (!next[brandKey] && (vals[brandKey] ?? '').trim().length > BRAND_MAX) next[brandKey] = `Must be at most ${BRAND_MAX} characters`;
    if (REQUIRED[kind].includes('haz') && vals.haz === 'Hazardous' && !vals.hazClass) {
      next.hazClass = 'Haz Class is required when Hazardous';
    }
    setErrors(next);
    const n = Object.keys(next).length;
    if (n) {
      toast.warning(`${n} field${n === 1 ? '' : 's'} need${n === 1 ? 's' : ''} attention`, 'Fix the highlighted fields to continue.');
      requestAnimationFrame(() => {
        bodyRef.current?.querySelector('.mk-f.has-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
    return n === 0;
  };

  const goNext = async () => {
    if (saving || !validate()) return;
    if (!gstRateId) {
      toast.error('GST is mandatory', 'Map a GST % to this service before continuing.');
      setGstOpen(true);
      return;
    }
    setSaving(true);
    onChanged?.();
    try {
      const ordered: CoreImage[] = [
        ...savedShown.map(i => ({ id: i.id })),
        ...(files.img1 ?? []).map(file => ({ file })),
      ];
      const pickAt = mainRef ? ordered.findIndex(it => ('saved' in mainRef ? 'id' in it && it.id === mainRef.saved : 'file' in it && it.file === mainRef.file)) : -1;
      const images = pickAt > 0 ? [ordered[pickAt], ...ordered.filter((_, i) => i !== pickAt)] : ordered;
      const saved = await saveServiceCore({
        id: serviceId, kind, vals: { ...vals, gstId: gstRateId },
        files: { atts: files.atts, ...(REQUIRED[kind].includes('img1') ? { images } : {}) },
        removeAttachmentIds: removedAttIds,
      });
      setMainPick(null);
      setServiceId(saved.id);
      setSavedImages(saved.images);
      setRemovedImageIds([]);
      setSavedAtts(saved.attachments);
      setRemovedAttIds([]);
      setFiles({});
      setStage(2);
      bodyRef.current?.scrollTo({ top: 0 });
    } catch (e) {
      toast.error('Could not save the service', apiError(e, 'Please check the fields and try again.'));
      const apiErrors = (e as { response?: { data?: { errors?: Record<string, string[]> } } })?.response?.data?.errors;
      if (apiErrors) {
        const brandKey = kind === 'trackable' || kind === 'consumable' ? 'make' : 'provider';
        const next: Errors = {};
        Object.entries(apiErrors).forEach(([k, msgs]) => {
          const base = API_FIELD[k.split('.')[0]];
          const field = base === 'provider' ? brandKey : base;
          if (field && msgs?.[0]) next[field] = msgs[0];
        });
        if (Object.keys(next).length) {
          setErrors(cur => ({ ...cur, ...next }));
          requestAnimationFrame(() => {
            bodyRef.current?.querySelector('.mk-f.has-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          });
        }
      }
    } finally {
      setSaving(false);
    }
  };

  const mapSuppliers = async (next: MappedSupplier[]) => {
    if (serviceId == null) return;
    const prev = suppliers;
    setSuppliers(next);
    setSupBusy(true);
    onChanged?.();
    try {
      setSuppliers(await syncServiceSuppliers(serviceId, prev, next));
    } catch (e) {
      toast.error('Could not save the supplier change', apiError(e, 'Please try again.'));
      try { setSuppliers(await fetchServiceSuppliers(serviceId)); } catch {}
    } finally {
      setSupBusy(false);
    }
  };

  const masterAdded = async (field: keyof ServiceVals, row: Record<string, unknown>, label: string) => {
    const id = row?.id != null ? String(row.id) : '';
    setQuickAdd(null);
    bustAllMasterBundles();
    if (row?.status != null && String(row.status).toLowerCase() !== 'active') {
      toast.info('Saved as Inactive', `Only Active records appear in this dropdown. Set the ${label} to Active to select it here.`);
    }
    try {
      setBundle(await loadServiceBundle(true));
      if (field === 'category' && catType) setCategories(await loadServiceCategories(catType, catClass, true));
      if (field === 'segment') setSegCodes(await loadSegmentCodes(true));
      if (id && (row?.status == null || String(row.status).toLowerCase() === 'active')) set(field, id as never);
    } catch (e) {
      toast.error('Could not refresh the list', apiError(e, 'Close and reopen the form to see the new record.'));
    }
  };

  const submit = async () => {
    if (saving || serviceId == null) return;
    setSaving(true);
    onChanged?.();
    try {
      await saveServiceSuppliersStep(serviceId, suppliers);
      const rec: ServiceRecord = {
        id: serviceId,
        code,
        kind,
        created: record?.created ?? new Date().toISOString(),
        vals: { ...vals, name: vals.name.trim(), desc: vals.desc.trim() },
        suppliers,
        active: true,
        status: 'active',
      };
      onSubmit(rec, isEdit);
    } catch (e) {
      toast.error('Could not save the suppliers', apiError(e, 'Please check the mapped suppliers and try again.'));
    } finally {
      setSaving(false);
    }
  };

  const title = `${isEdit ? 'Edit' : 'Add'} ${KIND_TITLE[kind]}`;
  const stage1Sub = kind === 'soft' ? 'Identity, category & delivery details'
    : kind === 'other' ? 'Identity, type & billing details'
      : 'Identity, classification & general info';

  return createPortal((
    <MasterFormOverlay instant={input.instant}>
      <MasterFormBox className="svf-modal" aria-label={title}>
        <MasterPopupHeader form icon={SVC_ICONS.wrench} onClose={onClose} busy={locked}
          title={isEdit ? `${title} · ${code}` : title}
          sub={KIND_SUB[kind]}
          actions={<>
            <Tooltip label={gstLocked
              ? `GST is locked — ${domesticCount} domestic supplier${domesticCount === 1 ? ' is' : 's are'} mapped to this service`
              : 'Map / manage GST %'}>
              <MasterPopupHeadButton on={vals.gstPct != null} disabled={gstLocked} onClick={() => { if (!gstLocked) setGstOpen(true); }}>
                {gstLocked ? SVC_ICONS.lock : SVC_ICONS.pct}
                {vals.gstPct != null ? `GST ${vals.gstPct}%` : 'GST (%)'}
              </MasterPopupHeadButton>
            </Tooltip>
            <Tooltip label="TDS mapping — coming soon">
              <MasterPopupHeadButton aria-disabled="true" onClick={() => toast.info('Coming soon', 'TDS mapping will be available soon.')}>
                {SVC_ICONS.tdsDoc}
                TDS (%)
              </MasterPopupHeadButton>
            </Tooltip>
          </>} />

        <MasterStages current={stage} steps={[
          { title: 'Service Core Information', sub: stage1Sub, icon: SVC_ICONS[kind] },
          { title: 'Map Service Suppliers', sub: 'Link suppliers with price & GST', icon: MasterIcon.userPlus() },
        ]} />

        <MasterFormBody className="svf-body" ref={bodyRef} inert={locked || undefined}>
          {stage === 1 && formLoading && (
            <ServiceFormSkeleton cards={skeletonOf(kind)} />
          )}
          {stage === 1 && !formLoading && kind === 'soft' && <SoftFields o={fieldOpts} addMaster={addMaster} att={att} vals={vals} set={set} errors={errors} />}
          {stage === 1 && !formLoading && kind === 'other' && <OtherFields o={fieldOpts} addMaster={addMaster} att={att} vals={vals} set={set} setOtype={setOtype} errors={errors} />}
          {stage === 1 && !formLoading && (kind === 'trackable' || kind === 'consumable') && (
            <MaterialFields o={opts} addMaster={addMaster} att={att} kind={kind} vals={vals} set={set} errors={errors} files={files} setImages={setImages}
              savedImages={savedShown} mainKept={mainKept} onRemoveSaved={removeSavedImage} main={mainRef} onSetMain={setMainPick} />
          )}

          {stage === 2 && (
            <PrevStageSummary kind={kind} vals={vals} opts={opts} editRef={isEdit ? code : 'New Service'}
              images={savedImages.length} attachment={savedAtts[0]?.name}
              suppliers={suppliers.map(s => s.name).filter(Boolean)} />
          )}
          {stage === 2 && (
            <SupplierMapPanel searchable={false} serviceName={vals.name} suppliers={suppliers} onChange={(next) => { void mapSuppliers(next); }} defaultGst={vals.gstPct}
                bucket={{
                  service_type: kind === 'soft' ? 'soft_digital' : kind === 'other' ? 'other_operational' : 'self_consumable',
                  classification: kind === 'soft' ? null : kind === 'other' ? (vals.otype ?? 'professional') : kind,
                  segment_id: Number(vals.segment) || null,
                }} />
          )}
        </MasterFormBody>

        <MasterPopupFooter busy={locked} start={<MasterPopupNote icon={MasterIcon.info()}>Fields marked with <MasterRequiredMark /> are required <b>{code}</b></MasterPopupNote>}>
          {stage === 1 ? (
            <>
              <MasterPopupButton onClick={onClose} disabled={locked}>Cancel</MasterPopupButton>
              <MasterPopupButton primary onClick={() => { void goNext(); }} busy={saving} disabled={formLoading}>
                {MasterIcon.save()}{saving ? 'Saving…' : 'Save & Next'}{!saving && MasterIcon.chevronRight(10, 2.8)}
              </MasterPopupButton>
            </>
          ) : (
            <>
              <MasterPopupButton onClick={() => setStage(1)} disabled={locked}>
                {MasterIcon.chevronLeft(10, 2.8)}Previous
              </MasterPopupButton>
              <MasterPopupButton primary onClick={() => { void submit(); }} busy={locked}>
                {MasterIcon.save()}{saving ? 'Saving…' : supBusy ? 'Saving suppliers…' : isEdit ? 'Update Service' : 'Submit Service'}
              </MasterPopupButton>
            </>
          )}
        </MasterPopupFooter>
      </MasterFormBox>

      {quickAdd?.slug === 'segments' && (
        <Suspense fallback={<MasterFormWait />}>
          <SegmentQuickAdd
            existing={null}
            codes={Object.values(segCodes)}
            existingSegments={(bundle?.segments ?? []).map(sg => ({ name: sg.name, regulatory_status: sg.regulatory_status ?? undefined }))}
            onClose={() => setQuickAdd(null)}
            onSave={async (form: SegmentForm) => {
              try {
                const row = await createSegment(form);
                toast.success('Segment added', String(row?.name ?? form.name ?? ''));
                await masterAdded('segment', row, 'segment');
                return { ok: true as const };
              } catch (e) {
                const message = apiError(e, 'Could not save the segment.');
                toast.error('Save failed', message);
                const res = (e as { response?: { status?: number; data?: { errors?: Record<string, string[]> } } })?.response;
                const name = res?.data?.errors?.name?.[0] ?? (res?.status === 409 && /already exists/i.test(message) ? message : undefined);
                return { ok: false as const, fieldErrors: name ? { name } : undefined };
              }
            }}
          />
        </Suspense>
      )}
      {quickAdd && quickAdd.slug !== 'segments' && (
        <Suspense fallback={<MasterFormWait />}>
        <MasterQuickAddForm
          slug={quickAdd.slug}
          defaults={quickAdd.slug === 'service_categories'
            ? (kind === 'other'
              ? { service_type: 'other_operational', classification: vals.otype ?? 'professional' }
              : { service_type: 'soft_digital' })
            : undefined}
          onClose={() => setQuickAdd(null)}
          onSaved={(row) => { void masterAdded(quickAdd.field, row, quickAdd.slug === 'service_categories' ? 'category' : 'record'); }}
        />
        </Suspense>
      )}

      {segPending && (
        <SegmentChangeGate
          from={segNameOf(vals.segment)} to={segNameOf(segPending)}
          suppliers={suppliers} onUnmap={unmapForSegment} onClose={() => setSegPending(null)} />
      )}

      {gstOpen && (
        <ServiceGstModal
          value={gstRateId}
          serviceName={vals.name?.trim() || undefined}
          code={isEdit ? code : undefined}
          onClose={() => setGstOpen(false)}
          onMap={(r) => setVals(p => ({ ...p, gstId: r.id, gstPct: r.pct }))}
        />
      )}
    </MasterFormOverlay>
  ), document.body);
}

type SetFn = <K extends keyof ServiceVals>(k: K, v: ServiceVals[K]) => void;
type FileMap = { atts?: File[]; img1?: File[] };
type AttProps = {
  files: File[]; saved: SavedAttachment[];
  add: (list: File[]) => void; removeNew: (i: number) => void; removeSaved: (id: number) => void;
};
type GroupProps = {
  o?: FormOpts;
  addMaster?: AddMaster;
  att: AttProps;
  vals: ServiceVals; set: SetFn; errors: Errors;
};

function AttachmentField({ errors, att, span }: Pick<GroupProps, 'errors' | 'att'> & { span?: '2' }) {
  return (
    <Field label="Service Attachment" error={errors.att} span={span}>
      <MultiFilePick att={att} />
    </Field>
  );
}

function AttachmentRemarks({ vals, set, errors, att }: GroupProps) {
  return (
    <Section icon={MasterIcon.clip(14, 2.1)} title="Attachment & Remarks" sub="Supporting document and internal notes">
      <MasterFormGrid cols={4}>
        <AttachmentField errors={errors} att={att} span="2" />
        <Field label="Remark" span="2" count={{ len: (vals.remark ?? '').length, max: NOTE_MAX }}>
          <MasterTextarea rows={3} maxLength={NOTE_MAX} placeholder="Enter any remark about this service"
            value={vals.remark ?? ''} onChange={e => set('remark', e.target.value)} />
        </Field>
      </MasterFormGrid>
    </Section>
  );
}

function SoftFields({ o: opts, addMaster, att, vals, set, errors }: GroupProps) {
  const o = opts!;
  return (
    <>
      <Section icon={SVC_ICONS.maintenance} title="Service Core Information" sub="Service identity, provider and classification">
        <MasterFormGrid cols={4}>
          <Field label="Service Name" required error={errors.name} count={{ len: vals.name.length, max: NAME_MAX }}>
            <TextInput value={vals.name} maxLength={NAME_MAX} invalid={!!errors.name} onChange={v => set('name', v)} placeholder="e.g. Microsoft 365 Business" />
          </Field>
          <Field label="Service Category" required add onAdd={() => addMaster?.('service_categories', 'category')} error={errors.category}>
            <Select value={vals.category} options={o.categories} label="Service Category" onChange={v => set('category', v)} invalid={!!errors.category} />
          </Field>
          <Field label="Service Provider / Brand" required error={errors.provider} count={{ len: (vals.provider ?? '').length, max: BRAND_MAX }}>
            <TextInput value={vals.provider} maxLength={BRAND_MAX} invalid={!!errors.provider} onChange={v => set('provider', v)} placeholder="e.g. Microsoft, AWS, Anthropic" />
          </Field>
          <Field label="Service Delivery Type" required error={errors.delivery}>
            <Select value={vals.delivery} options={o.delivery} label="Service Delivery Type" onChange={v => set('delivery', v)} invalid={!!errors.delivery} />
          </Field>
          <Field label="Service Segment" required add onAdd={() => addMaster?.('segments', 'segment')} error={errors.segment} span="2">
            <Select value={vals.segment} options={o.segments} label="Service Segment" onChange={v => set('segment', v)} invalid={!!errors.segment} />
          </Field>
          <Field label="HSN / SAC Code" required add onAdd={() => addMaster?.('hsn_codes', 'hsn')} error={errors.hsn}>
            <Select value={vals.hsn} options={o.hsn} label="HSN / SAC Code" onChange={v => set('hsn', v)} invalid={!!errors.hsn} />
          </Field>
          <Field label="Unit of Measurement" required add onAdd={() => addMaster?.('uom', 'uom')} error={errors.uom}>
            <Select value={vals.uom} options={o.uom} label="Unit of Measurement" onChange={v => set('uom', v)} invalid={!!errors.uom} />
          </Field>
          <Field label="Service Description" required error={errors.desc} span="full" count={{ len: vals.desc.length, max: DESC_MAX }}>
            <MasterTextarea rows={3} maxLength={DESC_MAX} placeholder="Describe the scope of this service"
              value={vals.desc} onChange={e => set('desc', e.target.value)} />
          </Field>
        </MasterFormGrid>
      </Section>
      <AttachmentRemarks att={att} vals={vals} set={set} errors={errors} />
    </>
  );
}

function OtherFields({ o: opts, addMaster, att, vals, set, setOtype, errors }: GroupProps & { setOtype: (v: string) => void }) {
  const ot = (vals.otype ?? 'professional') as OtherType;
  const o = { ...opts!, ph: OTHER_NAME_PH[ot] };
  return (
    <>
      <Section icon={SVC_ICONS.other} title="Service Core Information" sub="Service identity, vendor and billing details">
        <MasterFormGrid cols={3}>
          <Field label="Service Name" required error={errors.name} count={{ len: vals.name.length, max: NAME_MAX }}>
            <TextInput value={vals.name} maxLength={NAME_MAX} invalid={!!errors.name} onChange={v => set('name', v)} placeholder={o.ph} />
          </Field>
          <Field label="Service Type" required error={errors.otype}>
            <Select value={vals.otype} options={OTHER_TYPES} label="Service Type" onChange={setOtype} invalid={!!errors.otype} />
          </Field>
          <Field label="Service Category" required add onAdd={() => addMaster?.('service_categories', 'category')} error={errors.category}>
            {o.categoriesLoading
              ? <Shimmer height={42} radius={12} />
              : <Select key={`cat-${ot}`} value={vals.category} options={o.categories} label="Service Category" onChange={v => set('category', v)} invalid={!!errors.category} />}
          </Field>
          <Field label="Service Provider / Vendor" required error={errors.provider} count={{ len: (vals.provider ?? '').length, max: BRAND_MAX }}>
            <TextInput value={vals.provider} maxLength={BRAND_MAX} invalid={!!errors.provider} onChange={v => set('provider', v)} placeholder="e.g. Sharma & Associates" />
          </Field>
          <Field label="Service Segment" required add onAdd={() => addMaster?.('segments', 'segment')} error={errors.segment}>
            <Select value={vals.segment} options={o.segments} label="Service Segment" onChange={v => set('segment', v)} invalid={!!errors.segment} />
          </Field>
          <Field label="Department / Cost Centre" required error={errors.dept}>
            <Select value={vals.dept} options={o.depts} label="Department / Cost Centre" onChange={v => set('dept', v)} invalid={!!errors.dept} />
          </Field>
          <Field label="Billing Frequency" required error={errors.billing}>
            <Select value={vals.billing} options={o.billing} label="Billing Frequency" onChange={v => set('billing', v)} invalid={!!errors.billing} />
          </Field>
          <Field label="HSN / SAC Code" required add onAdd={() => addMaster?.('hsn_codes', 'hsn')} error={errors.hsn}>
            <Select value={vals.hsn} options={o.hsn} label="HSN / SAC Code" onChange={v => set('hsn', v)} invalid={!!errors.hsn} />
          </Field>
          <Field label="Unit of Measurement" required add onAdd={() => addMaster?.('uom', 'uom')} error={errors.uom}>
            <Select value={vals.uom} options={o.uom} label="Unit of Measurement" onChange={v => set('uom', v)} invalid={!!errors.uom} />
          </Field>
          <Field label="Service Description" required error={errors.desc} span="full" count={{ len: vals.desc.length, max: DESC_MAX }}>
            <MasterTextarea rows={3} maxLength={DESC_MAX} placeholder="Describe the scope of this service"
              value={vals.desc} onChange={e => set('desc', e.target.value)} />
          </Field>
        </MasterFormGrid>
      </Section>
      <AttachmentRemarks att={att} vals={vals} set={set} errors={errors} />
    </>
  );
}

function MaterialFields({ o: opts, addMaster, att, kind, vals, set, errors, files, setImages, savedImages, mainKept, onRemoveSaved, main, onSetMain }: GroupProps & {
  files: FileMap; setImages: (list: File[]) => void;
  kind: 'trackable' | 'consumable'; savedImages: ShownImage[]; mainKept: boolean; onRemoveSaved: (id: number) => void;
  main: MainRef | null; onSetMain: (r: MainRef) => void;
}) {
  const o = { ...opts!, ph: MATERIAL_NAME_PH[kind] };
  return (
    <>
      <Section icon={SVC_ICONS[kind]} title={`${kind === 'trackable' ? 'Trackable' : 'Consumable'} Material / Goods Core Information`}
        sub="Identity, description and classification">
        <MasterFormGrid cols={3}>
          <Field label="Service Name" required error={errors.name} count={{ len: vals.name.length, max: NAME_MAX }}>
            <TextInput value={vals.name} maxLength={NAME_MAX} invalid={!!errors.name} onChange={v => set('name', v)} placeholder={o.ph} />
          </Field>
          <Field label="Make / Brand / Specifications" required error={errors.make} count={{ len: (vals.make ?? '').length, max: BRAND_MAX }}>
            <TextInput value={vals.make} maxLength={BRAND_MAX} invalid={!!errors.make} onChange={v => set('make', v)} placeholder="e.g. Dell · Latitude 5440" />
          </Field>
          <Field label="Segment" required add onAdd={() => addMaster?.('segments', 'segment')} error={errors.segment}>
            <Select value={vals.segment} options={o.segments} label="Segment" onChange={v => set('segment', v)} invalid={!!errors.segment} />
          </Field>
          <Field label="Printable Description" required error={errors.desc} span="full" count={{ len: vals.desc.length, max: DESC_MAX }}>
            <MasterTextarea rows={3} maxLength={DESC_MAX} placeholder="Enter printable description"
              value={vals.desc} onChange={e => set('desc', e.target.value)} />
          </Field>
          <MasterFormGrid cols={2} className="mk-span-full">
            <Field label="Service Images" required error={errors.img1}>
              <ImageUpload label="Service Images" files={files.img1 ?? []}
                saved={savedImages} mainFromNew={!mainKept} onRemoveSaved={onRemoveSaved} main={main} onSetMain={onSetMain}
                hint="Click to upload — you can add multiple images" onChange={setImages} />
            </Field>
            <AttachmentField errors={errors} att={att} />
          </MasterFormGrid>
        </MasterFormGrid>
      </Section>

      <Section icon={SVC_ICONS.all} title="General Information" sub="Handling, classification and packaging attributes">
        <MasterFormGrid cols={3}>
          <Field label="Haz / Non Haz" required error={errors.haz}>
            <Select value={vals.haz} options={o.haz} label="Haz / Non Haz" invalid={!!errors.haz}
              onChange={v => set('haz', v)} />
          </Field>
          <Field label="Haz Class" required={vals.haz === 'Hazardous'} add={vals.haz === 'Hazardous'} onAdd={() => addMaster?.('haz_class', 'hazClass')} error={errors.hazClass}>
            <Select value={vals.hazClass} options={o.hazClasses} label="Haz Class" onChange={v => set('hazClass', v)}
              invalid={!!errors.hazClass} disabled={vals.haz !== 'Hazardous'}
              placeholder={vals.haz === 'Hazardous' ? undefined : 'Choose Haz first'} />
          </Field>
          <Field label="UOM" required add onAdd={() => addMaster?.('uom', 'uom')} error={errors.uom}>
            <Select value={vals.uom} options={o.uom} label="UOM" onChange={v => set('uom', v)} invalid={!!errors.uom} />
          </Field>
          <Field label="HSN / SAC Code" required add onAdd={() => addMaster?.('hsn_codes', 'hsn')} error={errors.hsn}>
            <Select value={vals.hsn} options={o.hsn} label="HSN / SAC Code" onChange={v => set('hsn', v)} invalid={!!errors.hsn} />
          </Field>
          <Field label="Condition" required add onAdd={() => addMaster?.('conditions', 'condition')} error={errors.condition}>
            <Select value={vals.condition} options={o.conditions} label="Condition" onChange={v => set('condition', v)} invalid={!!errors.condition} />
          </Field>
          <Field label="Packaging Material" required add onAdd={() => addMaster?.('packaging_material', 'packaging')} error={errors.packaging}>
            <Select value={vals.packaging} options={o.packaging} label="Packaging Material" onChange={v => set('packaging', v)} invalid={!!errors.packaging} />
          </Field>
        </MasterFormGrid>
      </Section>

      <Section icon={MasterIcon.clip(14, 2.1)} title="Confidential Info" sub="Internal notes visible only to the procurement team">
        <MasterFormGrid cols={4}>
          <Field label="Confidential Info" span="full" count={{ len: (vals.confidential ?? '').length, max: NOTE_MAX }}>
            <MasterTextarea rows={3} maxLength={NOTE_MAX} placeholder="Enter confidential information"
              value={vals.confidential ?? ''} onChange={e => set('confidential', e.target.value)} />
          </Field>
        </MasterFormGrid>
      </Section>
    </>
  );
}

function PrevStageSummary({ kind, vals, opts, editRef, images, attachment, suppliers }: {
  kind: ServiceKind; vals: ServiceVals; opts: FormOpts;
  editRef: string; images: number; attachment?: string; suppliers: string[];
}) {
  const [open, setOpen] = useState(false);
  const lbl = (list: Opt[] | undefined, v?: string) => (v ? list?.find(x => x.value === v)?.label ?? v : '');
  type Row = [string, string | undefined, boolean?];
  const material = kind === 'trackable' || kind === 'consumable';
  const identity: Row[] = material
    ? [['Service Name', vals.name], ['Make / Brand / Specifications', vals.make], ['Segment', lbl(opts.segments, vals.segment)],
      ['Edit Reference', editRef], ['Printable Description', vals.desc, true]]
    : kind === 'soft'
      ? [['Service Name', vals.name], ['Service Category', lbl(opts.categories, vals.category)], ['Provider / Brand', vals.provider],
        ['Service Segment', lbl(opts.segments, vals.segment)], ['Delivery Type', vals.delivery], ['Edit Reference', editRef],
        ['Printable Description', vals.desc, true]]
      : [['Service Type', OTHER_TYPES.find(t => t.value === vals.otype)?.label], ['Service Name', vals.name],
        ['Service Category', lbl(opts.categories, vals.category)], ['Provider / Vendor', vals.provider],
        ['Service Segment', lbl(opts.segments, vals.segment)], ['Department', lbl(opts.depts, vals.dept)], ['Billing Frequency', vals.billing], ['Edit Reference', editRef],
        ['Printable Description', vals.desc, true]];
  const general: Row[] = material
    ? [['Haz / Non Haz', vals.haz], ['Haz Class', vals.haz === 'Hazardous' ? lbl(opts.hazClasses, vals.hazClass) : 'N/A'],
      ['UOM', lbl(opts.uom, vals.uom)], ['HSN / SAC Code', lbl(opts.hsn, vals.hsn)],
      ['Condition', lbl(opts.conditions, vals.condition)], ['Packaging Material', lbl(opts.packaging, vals.packaging)]]
    : [['UOM', lbl(opts.uom, vals.uom)], ['HSN / SAC Code', lbl(opts.hsn, vals.hsn)]];
  const notes: Row[] = material
    ? [['Confidential Info', vals.confidential, true]]
    : [['Remark', vals.remark, true]];
  const mapping: Row[] = [
    ...(material ? [['Service Images', images ? `${images} image${images === 1 ? '' : 's'} uploaded` : ''] as Row] : []),
    ['Service Attachment', attachment],
    ['Mapped GST %', vals.gstPct != null ? `${vals.gstPct}%` : ''],
    ['Mapped TDS %', ''],
    ['Mapped Suppliers', suppliers.length ? `${suppliers.length} supplier${suppliers.length === 1 ? '' : 's'}` : ''],
    ...(suppliers.length ? [['Supplier Names', suppliers.join(', '), true] as Row] : []),
  ];
  const groups: Array<[string, Row[]]> = [
    ['Service Identity', identity], ['General Information', general],
    [material ? 'Confidential Info' : 'Remarks', notes], ['Attachments & Mapping', mapping],
  ];

  return (
    <MasterPrevSummary open={open} onToggle={() => setOpen(o => !o)} done={1}>
      <MasterPrevStage num={1} title="Service Core Information">
        {groups.map(([title, rows]) => (
          <MasterPrevGroup key={title} title={title}>
            {rows.map(([k, v, full]) => <MasterPrevCell key={k} label={k} value={v} full={full} />)}
          </MasterPrevGroup>
        ))}
      </MasterPrevStage>
    </MasterPrevSummary>
  );
}

function Section({ icon, title, sub, children }: { icon: ReactNode; title: string; sub?: string; children: ReactNode }) {
  return <MasterPopupCard icon={icon} title={title} sub={sub} subInline>{children}</MasterPopupCard>;
}

const SPAN = { full: 'mk-span-full', '2': 'mk-span-2' } as const;

function Field({ label, required, add, onAdd, error, span, count, children }: {
  label: string; required?: boolean; add?: boolean; onAdd?: () => void; error?: string; span?: 'full' | '2';
  count?: { len: number; max: number };
  children: ReactNode;
}) {
  return (
    <MasterField label={label} required={required} onAdd={add ? onAdd : undefined}
      error={error} count={count} countAbove className={span ? SPAN[span] : undefined}>
      {children}
    </MasterField>
  );
}

function TextInput({ value, onChange, placeholder, maxLength, invalid }: {
  value?: string; onChange: (v: string) => void; placeholder?: string; maxLength?: number; invalid?: boolean;
}) {
  return <MasterInput type="text" value={value ?? ''} placeholder={placeholder} maxLength={maxLength} tone={invalid ? 'error' : undefined}
    aria-invalid={invalid || undefined} onChange={e => onChange(e.target.value)} />;
}

function Select({ value, options, label, onChange, invalid, disabled, placeholder }: {
  value?: string;
  options: Array<string | Opt>;
  label: string;
  onChange: (v: string) => void;
  invalid?: boolean;
  disabled?: boolean;
  placeholder?: string;
}) {
  const opts = useMemo(() => options.map(o => (typeof o === 'string' ? { value: o, label: o } : o)), [options]);
  return (
    <MasterSelectField value={value ?? ''} options={opts} placeholder={placeholder ?? `Select ${label}`}
      searchable={opts.length > 7 || opts.some(o => o.code)} fitWidth
      searchPlaceholder={opts.some(o => o.code) ? `Search ${label.toLowerCase()} ID or name` : undefined}
      invalid={invalid} disabled={disabled} onChange={onChange} />
  );
}

function ImageUpload({ label, files, hint, onChange, saved = [], onRemoveSaved, mainFromNew = false, main = null, onSetMain }: {
  label: string; files: File[]; hint: string; onChange: (list: File[]) => void;
  saved?: ShownImage[]; onRemoveSaved?: (id: number) => void;
  main?: MainRef | null; onSetMain?: (r: MainRef) => void;
  mainFromNew?: boolean;
}) {
  const fileUrls = useMemo(() => files.map(f => URL.createObjectURL(f)), [files]);
  useEffect(() => () => fileUrls.forEach(u => URL.revokeObjectURL(u)), [fileUrls]);

  const add = (list: File[]) => {
    const picked = list.filter(f => f.type.startsWith('image/'));
    if (picked.length) onChange([...files, ...picked]);
  };
  const removeFile = (i: number) => onChange(files.filter((_, k) => k !== i));

  const savedItems = saved.map(s => ({ key: `s-${s.id}`, src: s.src, name: s.name, ref: { saved: s.id } as MainRef, remove: () => onRemoveSaved?.(s.id) }));
  const newItems = files.map((f, i) => ({ key: fileUrls[i] ?? `f-${i}`, src: fileUrls[i], name: f.name, ref: { file: f } as MainRef, remove: () => removeFile(i) }));
  const base = mainFromNew ? [...newItems, ...savedItems] : [...savedItems, ...newItems];
  const isPicked = (r: MainRef) => !!main && (('saved' in main && 'saved' in r && main.saved === r.saved) || ('file' in main && 'file' in r && main.file === r.file));
  const pickedIdx = main ? base.findIndex(it => isPicked(it.ref)) : -1;
  const items = pickedIdx > 0 ? [base[pickedIdx], ...base.filter((_, k) => k !== pickedIdx)] : base;
  const mainIdx = pickedIdx >= 0 || (mainFromNew ? newItems.length > 0 : !!saved[0]?.isPrimary) ? 0 : -1;

  const dropRef = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const sub = `PNG, JPG or WEBP · ${IMG_MAX_MB} MB each`;
  const accept = 'image/png,image/jpeg,image/webp';
  const camera = { title: 'Take service image', subject: label, namePrefix: 'service-image' };

  if (!items.length) {
    return (
      <>
        <MasterDropzone browse="plain" title={hint} sub={sub} onFiles={list => add(Array.from(list))}
          menu={{ ref: dropRef, open: menuOpen, onToggle: () => setMenuOpen(o => !o) }} />
        <AttachPicker anchorRef={dropRef} open={menuOpen} onClose={() => setMenuOpen(false)} accept={accept} multiple onFiles={add} camera={camera} />
      </>
    );
  }
  return (
    <ImageDrop label={label} items={items} mainIndex={mainIdx} mainSub="The first image is the main service image"
      hint={hint} sub={sub} accept={accept} camera={camera}
      onPick={add} onRemove={i => items[i]?.remove()} onMakeMain={onSetMain ? i => onSetMain(items[i].ref) : undefined} />
  );
}

const fileSize = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

function MultiFilePick({ att }: { att: AttProps }) {
  const toast = useToast();
  const [busy, setBusy] = useState<'view' | 'download' | null>(null);
  const rows = [
    ...att.saved.map(s => ({ name: s.name, size: s.size, file: undefined as File | undefined, remote: s as SavedAttachment | undefined, remove: () => att.removeSaved(s.id) })),
    ...att.files.map((x, k) => ({ name: x.name, size: x.size as number | undefined, file: x as File | undefined, remote: undefined as SavedAttachment | undefined, remove: () => att.removeNew(k) })),
  ];
  const cur = rows[0];

  const withUrl = (mode: 'view' | 'download') => {
    const run = (url: string) => {
      if (mode === 'view') window.open(url, '_blank', 'noopener');
      else {
        const el = document.createElement('a');
        el.href = url; el.download = cur.name;
        document.body.appendChild(el); el.click(); el.remove();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    };
    if (busy || !cur) return;
    if (cur.file) {
      setBusy(mode);
      run(URL.createObjectURL(cur.file));
      setTimeout(() => setBusy(null), 700);
      return;
    }
    if (!cur.remote) return;
    setBusy(mode);
    loadServiceFile(cur.remote.path)
      .then(run)
      .catch(() => toast.error('Could not open the attachment', 'Please try again.'))
      .finally(() => setBusy(null));
  };

  const dropRef = useRef<HTMLButtonElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const toggleMenu = () => setMenuOpen(o => !o);

  const meta = cur && [cur.size != null ? fileSize(cur.size) : '', cur.remote ? 'Saved' : 'Ready to upload', rows.length > 1 ? `+${rows.length - 1} more` : '']
    .filter(Boolean).join(' · ');
  return (
    <>
      {cur ? (
        <div ref={rowRef} tabIndex={-1}>
          <MasterFileRow name={cur.name} meta={meta} actions={<>
            {VIEWABLE_EXT.includes(extOf({ name: cur.name } as File)) && (
              <MasterIconButton size="md" icon={MasterIcon.eye(14)} label="View file" busy={busy === 'view'} disabled={!!busy} onClick={() => withUrl('view')} />
            )}
            <MasterIconButton size="md" icon={MasterIcon.download(14)} label="Download file" busy={busy === 'download'} disabled={!!busy} onClick={() => withUrl('download')} />
            <MasterIconButton size="md" icon={MasterIcon.replace(14)} label="Replace file" aria-haspopup="menu" aria-expanded={menuOpen} onClick={toggleMenu} />
            <MasterIconButton size="md" red icon={MasterIcon.trash(14)} label="Remove file" onClick={() => cur.remove()} />
          </>} />
        </div>
      ) : (
        <MasterDropzone browse="plain" multiple={false} title="Click to upload or drag & drop" sub={`One PDF, PNG or JPG file · up to ${ATT_MAX_MB} MB`}
          menu={{ ref: dropRef, open: menuOpen, onToggle: toggleMenu }} onFiles={list => att.add(Array.from(list))} />
      )}
      <AttachPicker anchorRef={cur ? rowRef : dropRef} open={menuOpen} onClose={() => setMenuOpen(false)} accept={ATT_ACCEPT} onFiles={att.add}
        camera={{ title: 'Take attachment photo', subject: 'Attachment', namePrefix: 'attachment' }} />
    </>
  );
}
