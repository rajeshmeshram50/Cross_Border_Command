import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MasterSelect } from '../../../../components/ui/MasterSelect';
import { useToast } from '../../../../contexts/ToastContext';
import Tooltip from '../../../../components/ui/Tooltip';
import {
  KIND_SUB, KIND_TITLE, MATERIAL_NAME_PH, OTHER_NAME_PH, OTHER_TYPES,
  type MappedSupplier, type OtherType, type ServiceKind, type ServiceRecord, type ServiceVals,
} from './serviceData';
import {
  apiError, fetchServiceSuppliers, loadSegmentCodes, loadServiceBundle, loadServiceCategories, loadServiceFile, saveServiceCore, saveServiceSuppliersStep, segmentReg,
  syncServiceSuppliers,
  type CoreImage, type ExistingImage, type Opt, type SavedAttachment, type ServiceBundle, type ServiceCategoryRow,
} from './serviceApi';
import { SupplierMapPanel } from './ServiceSupplierModal';
import ServiceGstModal from './ServiceGstModal';
import ServiceTdsModal from './ServiceTdsModal';
import { SVC_ICONS } from './serviceIcons';
import { MasterRecordModal } from '../../../master/MasterRecordModal';
import { SegmentModal, type SegmentForm } from '../../../clm/compliance/ClmSegmentPage';
import { CLM_CSS } from '../../../clm/shared/clmShared';
import { bustAllMasterBundles } from '../../../../utils/bustMasterBundles';
import api from '../../../../api';
import { SavingLock, ShimServiceForm } from './serviceLoading';
import { Shimmer } from '../../../../components/ui/Shimmer';
import AttachPicker from '../../procurement-management/sourcing-tracker/AttachPicker';
import '../../../../../css/master.css';
import '../../../inventory-management/warehouse/warehouse-master.css';
import './service-form.css';
import '../../p2p-detail.css';
import { IcoCheck, IcoChevron, IcoHistory } from '../../icons';

export interface ServiceFormInput {
  kind: ServiceKind;
  record?: ServiceRecord;
  code: string;
  otype?: OtherType;
  attachmentIds?: number[];
  hasPrimaryImage?: boolean;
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
const ATT_MAX_COUNT = 1;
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
  const o = <T,>(rows: T[] | undefined, id: (r: T) => number, label: (r: T) => string): Opt[] =>
    (rows ?? []).map(r => ({ value: String(id(r)), label: label(r) }));
  return {
    categories: o(
      (cats ?? []).filter(c => c.service_type === type && (type !== 'other_operational' || c.classification === (otype ?? 'professional'))),
      c => c.id, c => c.name,
    ),
    segments: (b?.segments ?? []).map(r => {
      const reg = segmentReg(r.regulatory_status);
      const code = segCodes[String(r.id)] || undefined;
      return {
        value: String(r.id), label: r.name, code,
        ...(reg ? { badges: [{ text: reg === 'highly' ? 'High Regulatory' : 'Low Regulatory', pillText: reg === 'highly' ? 'High' : 'Low', tone: reg === 'highly' ? 'red' as const : 'green' as const }] } : {}),
      };
    }),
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
  input, onClose, onSubmit,
}: {
  input: ServiceFormInput;
  onClose: () => void;
  onSubmit: (rec: ServiceRecord, isEdit: boolean) => void;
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
  const [tdsOpen, setTdsOpen] = useState(false);
  const [serviceId, setServiceId] = useState<number | undefined>(record?.id);
  const [saving, setSaving] = useState(false);
  const [supBusy, setSupBusy] = useState(false);
  const [quickAdd, setQuickAdd] = useState<{ slug: QuickSlug; field: keyof ServiceVals } | null>(null);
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

  useEffect(() => {
    let live = true;
    const created: string[] = [];
    savedImages.forEach(img => {
      if (imageUrls[img.id]) return;
      loadServiceFile(img.path)
        .then(url => {
          if (!live) { URL.revokeObjectURL(url); return; }
          created.push(url);
          setImageUrls(m => ({ ...m, [img.id]: url }));
        })
        .catch(() => {});
    });
    return () => { live = false; };
  }, [savedImages]);
  useEffect(() => () => { Object.values(imageUrls).forEach(u => URL.revokeObjectURL(u)); }, []);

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
  useEffect(() => { loadSegmentCodes().then(setSegCodes).catch(() => {}); }, []);
  const opts = useMemo(() => buildOpts(bundle, kind, vals.otype, categories, segCodes), [bundle, kind, vals.otype, categories, segCodes]);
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('.apm-mv-backdrop, .supch-ov, .avm-backdrop, .apm-gst-overlay, .clm-modal-bd, .master-modal.show, .svf-imgmodal-backdrop, .cam-layer, .sta-att')) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [onClose]);

  const set = <K extends keyof ServiceVals>(k: K, v: ServiceVals[K]) => {
    const clearHaz = k === 'haz' && v !== 'Hazardous';
    setVals(p => ({ ...p, [k]: v, ...(clearHaz ? { hazClass: '' } : {}) }));
    if (errors[k] || (clearHaz && errors.hazClass)) {
      setErrors(e => ({ ...e, [k]: undefined, ...(clearHaz ? { hazClass: undefined } : {}) }));
    }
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
        bodyRef.current?.querySelector('.svf-field.has-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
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
            bodyRef.current?.querySelector('.svf-field.has-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          });
        }
      }
    } finally {
      setSaving(false);
    }
  };

  const mapSuppliers = async (next: MappedSupplier[]) => {
    if (serviceId == null) { setSuppliers(next); return; }
    const prev = suppliers;
    setSuppliers(next);
    setSupBusy(true);
    try {
      setSuppliers(await syncServiceSuppliers(serviceId, prev, next));
    } catch (e) {
      toast.error('Could not save the supplier change', apiError(e, 'Please try again.'));
      try { setSuppliers(await fetchServiceSuppliers(serviceId)); } catch {  }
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
    <div className={`svf-backdrop${input.instant ? ' is-instant' : ''}`}>
      <div className="svf-modal" role="dialog" aria-modal="true" aria-label={title}>
        {supBusy && !saving && <SavingLock label="Saving suppliers…" />}
        {saving && <SavingLock label={stage === 1 ? (serviceId != null ? 'Saving changes…' : 'Saving…') : (isEdit ? 'Updating service…' : 'Submitting service…')} />}
        <div className="svf-head">
          <div className="svf-head-left">
            <div className="svf-head-icon">{SVC_ICONS.wrench}</div>
            <div>
              <div className="svf-title">
                {title}
                {isEdit && <span className="svf-title-code">· {code}</span>}
              </div>
              <div className="svf-sub">{KIND_SUB[kind]}</div>
            </div>
          </div>
          <div className="svf-head-actions">
            <Tooltip label={gstLocked
              ? `GST is locked — ${domesticCount} domestic supplier${domesticCount === 1 ? ' is' : 's are'} mapped to this service`
              : 'Map / manage GST %'}>
              <button type="button" className={`apm-head-btn${gstLocked ? ' is-locked' : ''}`} disabled={gstLocked}
                onClick={() => { if (!gstLocked) setGstOpen(true); }}>
                {gstLocked ? SVC_ICONS.lock : SVC_ICONS.pct}
                {vals.gstPct != null ? `GST ${vals.gstPct}%` : 'GST (%)'}
              </button>
            </Tooltip>
            <Tooltip label={vals.tdsPct != null
              ? `TDS ${vals.tdsPct}%${vals.tdsSec ? ` · Sec ${vals.tdsSec}` : ''} — click to change`
              : 'Map TDS (optional)'}>
              <button type="button" className={`apm-head-btn svf-tds-btn${vals.tdsPct != null ? ' is-set' : ''}`} onClick={() => setTdsOpen(true)}>
                {SVC_ICONS.tdsDoc}
                {vals.tdsPct != null ? `TDS ${vals.tdsPct}%` : 'TDS (%)'}
              </button>
            </Tooltip>
            <button type="button" className="svf-close" onClick={onClose} aria-label="Close">{SVC_ICONS.x}</button>
          </div>
        </div>

        <div className="svf-stepper">
          <Step n={1} current={stage} title="Service Core Information" sub={stage1Sub} icon={SVC_ICONS[kind]} />
          <div className={`svf-step-connector${stage > 1 ? ' done' : ''}`} />
          <Step n={2} current={stage} title="Map Service Suppliers" sub="Link suppliers with price & GST" icon={SVC_ICONS.mapUser} />
        </div>

        <div className="svf-body" ref={bodyRef}>
          {stage === 1 && formLoading && (
            <ShimServiceForm sections={kind === 'soft' || kind === 'other' ? [9, 2] : [6, 6, 2]} />
          )}
          {stage === 1 && !formLoading && kind === 'soft' && <SoftFields o={fieldOpts} addMaster={addMaster} att={att} vals={vals} set={set} errors={errors} files={files} setImages={setImages} />}
          {stage === 1 && !formLoading && kind === 'other' && <OtherFields o={fieldOpts} addMaster={addMaster} att={att} vals={vals} set={set} setOtype={setOtype} errors={errors} files={files} setImages={setImages} />}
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
            <div className="svs-teal svf-sup-panel">
              <SupplierMapPanel serviceName={vals.name} suppliers={suppliers} onChange={(next) => { void mapSuppliers(next); }} defaultGst={vals.gstPct}
                bucket={{
                  service_type: kind === 'soft' ? 'soft_digital' : kind === 'other' ? 'other_operational' : 'self_consumable',
                  classification: kind === 'soft' ? null : kind === 'other' ? (vals.otype ?? 'professional') : kind,
                }} />
            </div>
          )}
        </div>

        <div className="svf-foot">
          <div className="svf-foot-left">
            <span className="svf-note">
              {SVC_ICONS.info} Fields marked <span className="svf-req">*</span> are required
              <code>{code}</code>
            </span>
          </div>
          <div className="svf-foot-right">
            {stage === 1 ? (
              <>
                <button type="button" className="svf-btn-ghost" onClick={onClose}>Cancel</button>
                <button type="button" className="svf-btn-primary" onClick={() => { void goNext(); }} disabled={saving || formLoading}>
                  {SVC_ICONS.save} {saving ? 'Saving…' : 'Save & Next'} <span className="svf-btn-chev">{SVC_ICONS.chevron}</span>
                </button>
              </>
            ) : (
              <>
                <button type="button" className="svf-btn-outline" onClick={() => setStage(1)} disabled={saving}>
                  <span className="svf-btn-chev is-back">{SVC_ICONS.chevron}</span> Previous
                </button>
                <button type="button" className="svf-btn-primary" onClick={() => { void submit(); }} disabled={saving || supBusy}>
                  {SVC_ICONS.save} {saving ? 'Saving…' : isEdit ? 'Update Service' : 'Submit Service'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {quickAdd?.slug === 'segments' && (
        <>
          <style>{CLM_CSS}</style>
          <SegmentModal
            existing={null}
            nextCode={`S-${String((bundle?.segments.length ?? 0) + 1).padStart(3, '0')}`}
            existingSegments={(bundle?.segments ?? []).map(sg => ({ name: sg.name, regulatory_status: sg.regulatory_status ?? undefined }))}
            onClose={() => setQuickAdd(null)}
            onSave={async (form: SegmentForm) => {
              try {
                const { data } = await api.post('/clm/segments', form);
                const row = (data?.data ?? data) as Record<string, unknown>;
                toast.success('Segment added', String(row?.name ?? form.name ?? ''));
                await masterAdded('segment', row, 'segment');
              } catch (e) {
                toast.error('Save failed', apiError(e, 'Could not save the segment.'));
              }
            }}
          />
        </>
      )}
      {quickAdd && quickAdd.slug !== 'segments' && (
        <MasterRecordModal
          variant="teal"
          slug={quickAdd.slug}
          defaults={quickAdd.slug === 'service_categories'
            ? (kind === 'other'
              ? { service_type: 'other_operational', classification: vals.otype ?? 'professional' }
              : { service_type: 'soft_digital' })
            : undefined}
          onClose={() => setQuickAdd(null)}
          onSaved={(row) => { void masterAdded(quickAdd.field, row, quickAdd.slug === 'service_categories' ? 'category' : 'record'); }}
        />
      )}

      {gstOpen && (
        <ServiceGstModal
          value={gstRateId}
          serviceName={vals.name?.trim() || undefined}
          code={isEdit ? code : undefined}
          onClose={() => setGstOpen(false)}
          onMap={(r) => setVals(p => ({ ...p, gstId: r.id, gstPct: r.pct }))}
          onRemoved={(id) => setVals(p => (p.gstId === id ? { ...p, gstId: undefined, gstPct: undefined } : p))}
        />
      )}
      {tdsOpen && (
        <ServiceTdsModal
          serviceName={vals.name?.trim() || undefined}
          code={isEdit ? code : undefined}
          section={vals.tdsSec}
          pct={vals.tdsPct}
          onClose={() => setTdsOpen(false)}
          onMap={(sec, pct) => setVals(p => ({ ...p, tdsSec: sec, tdsPct: pct }))}
          onClear={() => setVals(p => ({ ...p, tdsSec: undefined, tdsPct: undefined }))}
        />
      )}
    </div>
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
  vals: ServiceVals; set: SetFn; errors: Errors; files: FileMap;
  setImages: (list: File[]) => void;
};

function AttachmentField({ errors, att, span }: Pick<GroupProps, 'errors' | 'att'> & { span?: '2' }) {
  return (
    <Field label="Service Attachment" error={errors.att} span={span}>
      <MultiFilePick att={att} invalid={!!errors.att} />
    </Field>
  );
}

function AttachmentRemarks({ vals, set, errors, att, noteKey, noteLabel, notePh, title, sub, half = false }: GroupProps & {
  noteKey: 'remark' | 'confidential'; noteLabel: string; notePh: string; title: string; sub: string;
  half?: boolean;
}) {
  return (
    <Section icon={SVC_ICONS.clip} title={title} sub={sub}>
      <div className="svf-grid svf-grid-4">
        <AttachmentField errors={errors} att={att} span={half ? '2' : undefined} />
        <Field label={noteLabel} span={half ? '2' : '3'} count={{ len: (vals[noteKey] ?? '').length, max: NOTE_MAX }}>
          <textarea className="svf-input svf-textarea" rows={3} maxLength={NOTE_MAX} placeholder={notePh}
            value={vals[noteKey] ?? ''} onChange={e => set(noteKey, e.target.value)} />
        </Field>
      </div>
    </Section>
  );
}

function SoftFields({ o: opts, addMaster, att, vals, set, errors, files, setImages }: GroupProps) {
  const o = opts!;
  return (
    <>
      <Section icon={SVC_ICONS.soft} title="Service Core Information" sub="Service identity, provider and classification">
        <div className="svf-grid svf-grid-4">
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
            <textarea className="svf-input svf-textarea" rows={3} maxLength={DESC_MAX} placeholder="Describe the scope of this service"
              value={vals.desc} onChange={e => set('desc', e.target.value)} />
          </Field>
        </div>
      </Section>
      <AttachmentRemarks att={att} vals={vals} set={set} errors={errors} files={files} setImages={setImages} noteKey="remark" noteLabel="Remark"
        notePh="Enter any remark about this service" title="Attachment & Remarks" sub="Supporting document and internal notes" half />
    </>
  );
}

function OtherFields({ o: opts, addMaster, att, vals, set, setOtype, errors, files, setImages }: GroupProps & { setOtype: (v: string) => void }) {
  const ot = (vals.otype ?? 'professional') as OtherType;
  const o = { ...opts!, ph: OTHER_NAME_PH[ot] };
  return (
    <>
      <Section icon={SVC_ICONS.other} title="Service Core Information" sub="Service identity, vendor and billing details">
        <div className="svf-grid svf-grid-3">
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
            <textarea className="svf-input svf-textarea" rows={3} maxLength={DESC_MAX} placeholder="Describe the scope of this service"
              value={vals.desc} onChange={e => set('desc', e.target.value)} />
          </Field>
        </div>
      </Section>
      <AttachmentRemarks att={att} vals={vals} set={set} errors={errors} files={files} setImages={setImages} noteKey="remark" noteLabel="Remark"
        notePh="Enter any remark about this service" title="Attachment & Remarks" sub="Supporting document and internal notes" half />
    </>
  );
}

function MaterialFields({ o: opts, addMaster, att, kind, vals, set, errors, files, setImages, savedImages, mainKept, onRemoveSaved, main, onSetMain }: GroupProps & {
  kind: 'trackable' | 'consumable'; savedImages: ShownImage[]; mainKept: boolean; onRemoveSaved: (id: number) => void;
  main: MainRef | null; onSetMain: (r: MainRef) => void;
}) {
  const o = { ...opts!, ph: MATERIAL_NAME_PH[kind] };
  return (
    <>
      <Section icon={SVC_ICONS[kind]} title={`${kind === 'trackable' ? 'Trackable' : 'Consumable'} Material / Goods Core Information`}
        sub="Identity, description and classification">
        <div className="svf-grid svf-grid-3">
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
            <textarea className="svf-input svf-textarea" rows={3} maxLength={DESC_MAX} placeholder="Enter printable description"
              value={vals.desc} onChange={e => set('desc', e.target.value)} />
          </Field>
          <div className="svf-grid svf-grid-2 svf-span-full">
            <Field label="Service Images" required error={errors.img1}>
              <ImageUpload label="Service Images" files={files.img1 ?? []} invalid={!!errors.img1}
                saved={savedImages} mainFromNew={!mainKept} onRemoveSaved={onRemoveSaved} main={main} onSetMain={onSetMain}
                hint="Click to upload — you can add multiple images" onChange={setImages} />
            </Field>
            <AttachmentField errors={errors} att={att} />
          </div>
        </div>
      </Section>

      <Section icon={SVC_ICONS.all} title="General Information" sub="Handling, classification and packaging attributes">
        <div className="svf-grid svf-grid-3">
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
        </div>
      </Section>

      <Section icon={SVC_ICONS.clip} title="Confidential Info" sub="Internal notes visible only to the procurement team">
        <div className="svf-grid svf-grid-4">
          <Field label="Confidential Info" span="full" count={{ len: (vals.confidential ?? '').length, max: NOTE_MAX }}>
            <textarea className="svf-input svf-textarea" rows={3} maxLength={NOTE_MAX} placeholder="Enter confidential information"
              value={vals.confidential ?? ''} onChange={e => set('confidential', e.target.value)} />
          </Field>
        </div>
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
    ['Mapped TDS %', vals.tdsPct != null ? `${vals.tdsPct}%${vals.tdsSec ? ` · Sec ${vals.tdsSec}` : ''}` : ''],
    ['Mapped Suppliers', suppliers.length ? `${suppliers.length} supplier${suppliers.length === 1 ? '' : 's'}` : ''],
    ...(suppliers.length ? [['Supplier Names', suppliers.join(', '), true] as Row] : []),
  ];
  const groups: Array<[string, Row[]]> = [
    ['Service Identity', identity], ['General Information', general],
    [material ? 'Confidential Info' : 'Remarks', notes], ['Attachments & Mapping', mapping],
  ];

  return (
    <div className={`spi-dt-sec svf-prevsum${open ? '' : ' is-collapsed'}`}>
      <div className="spi-dt-sec-head" role="button" tabIndex={0} aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(o => !o); } }}>
        <div className="spi-dt-sec-ico"><IcoHistory /></div>
        <div className="spi-dt-sec-mid">
          <div className="spi-dt-sec-row">
            <span className="spi-dt-sec-lbl">Summary</span>
            <span className="spi-dt-sec-sep" />
            <span className="spi-dt-sec-title">What We Did in the Previous Stages</span>
          </div>
          <div className="spi-dt-sec-sub">Read-only summary of all completed stages so far — 1 stage done.</div>
        </div>
        <span className={`svf-prevsum-chev${open ? '' : ' is-closed'}`}><IcoChevron /></span>
      </div>
      <div className="spi-dt-sec-body">
        <div className="spi-dt-sumstep">
          <div className="spi-dt-sumstep-hd">
            <div className="spi-dt-sumstep-hd-l">
              <span className="spi-dt-sumstep-num">01</span>
              <span className="spi-dt-sumstep-title">Service Core Information</span>
            </div>
            <span className="spi-dt-sumstep-done"><IcoCheck size={11} /> Completed</span>
          </div>
          <div className="spi-dt-sumstep-body">
            {groups.map(([title, rows]) => (
              <div key={title}>
                <div className="spi-dt-rogroup-hd">{title}</div>
                <div className="spi-dt-robox"><div className="spi-dt-rogrid">
                  {rows.map(([k, v, full]) => {
                    const val = v?.trim() ? v : '— Not provided';
                    return (
                      <div key={k} className={`spi-dt-ro${full ? ' spi-dt-ro-full' : ''}`}>
                        <div className="spi-dt-ro-lbl">{k}</div>
                        <div className={`spi-dt-ro-val${v?.trim() ? '' : ' is-muted'}`}>{val}</div>
                      </div>
                    );
                  })}
                </div></div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function Step({ n, current, title, sub, icon }: { n: number; current: number; title: string; sub: string; icon: ReactNode }) {
  const state = current > n ? 'done' : current === n ? 'active' : 'idle';
  return (
    <div className={`svf-step svf-step-${state}`}>
      <div className="svf-step-icon-wrap">
        <span className="svf-step-icon">{state === 'done' ? SVC_ICONS.check : icon}</span>
        <span className="svf-step-num">{state === 'done' ? SVC_ICONS.check : n}</span>
      </div>
      <div className="svf-step-text">
        <div className="svf-step-title">{title}</div>
        <div className="svf-step-sub">{sub}</div>
      </div>
      {state === 'active' && <span className="svf-step-flag">In Progress</span>}
      {state === 'done' && <span className="svf-step-flag svf-step-flag-done">Completed</span>}
    </div>
  );
}

function Section({ icon, title, sub, extra, children }: { icon: ReactNode; title: string; sub: string; extra?: ReactNode; children: ReactNode }) {
  return (
    <div className="svf-section">
      <div className="svf-section-head">
        <div className="svf-section-icon">{icon}</div>
        <div className="svf-section-titles" title={sub}>
          <span className="svf-section-title">{title}{extra}</span>
        </div>
      </div>
      <div className="svf-section-body">{children}</div>
    </div>
  );
}

function Field({ label, required, optional, add, onAdd, error, span, count, children }: {
  label: string; required?: boolean; optional?: boolean; add?: boolean; onAdd?: () => void; error?: string; span?: 'full' | '3' | '2';
  count?: { len: number; max: number };
  children: ReactNode;
}) {
  const toast = useToast();
  const cls = ['svf-field', error ? 'has-error' : '', span === 'full' ? 'svf-span-full' : span === '3' ? 'svf-span-3' : span === '2' ? 'svf-span-2' : ''].filter(Boolean).join(' ');
  return (
    <div className={cls}>
      <span className="svf-label">
        {label} {required && <span className="svf-req">*</span>}
        {optional && <span className="svf-opt">Optional</span>}
        {add && (
          <Tooltip label={`Add new ${label}`}>
            <button type="button" className="svf-plus" tabIndex={-1} aria-label={`Add new ${label}`}
              onClick={(e) => {
                e.preventDefault();
                if (onAdd) { onAdd(); return; }
                toast.info(`Add new ${label}`, 'New options can be added once this list is connected to its master.');
              }}>
              {SVC_ICONS.plus}
            </button>
          </Tooltip>
        )}
        {count && (
          <span className={`svf-charcount${count.len >= count.max ? ' is-full' : ''}`}>
            {count.len.toLocaleString('en-IN')}/{count.max.toLocaleString('en-IN')}
          </span>
        )}
      </span>
      {children}
      {error && <span className="svf-error"><i className="ri-error-warning-line" /> {error}</span>}
    </div>
  );
}

function TextInput({ value, onChange, placeholder, maxLength, invalid }: {
  value?: string; onChange: (v: string) => void; placeholder?: string; maxLength?: number; invalid?: boolean;
}) {
  return <input type="text" className={`svf-input${invalid ? ' is-invalid' : ''}`} value={value ?? ''} placeholder={placeholder}
    maxLength={maxLength} aria-invalid={invalid || undefined} onChange={e => onChange(e.target.value)} />;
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
    <div className="svf-select">
      <MasterSelect value={value ?? ''} options={opts} placeholder={placeholder ?? `Select ${label}`}
        searchable={opts.length > 7 || opts.some(o => o.code)}
        searchPlaceholder={opts.some(o => o.code) ? `Search ${label.toLowerCase()} ID or name` : undefined}
        invalid={invalid} disabled={disabled} onChange={onChange}
        menuClassName="svf-select-menu" />
    </div>
  );
}

const STAR_ICON = (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
  </svg>
);

function ImageUpload({ label, files, hint, invalid, onChange, saved = [], onRemoveSaved, mainFromNew = false, main = null, onSetMain }: {
  label: string; files: File[]; hint: string; invalid?: boolean; onChange: (list: File[]) => void;
  saved?: ShownImage[]; onRemoveSaved?: (id: number) => void;
  main?: MainRef | null; onSetMain?: (r: MainRef) => void;
  mainFromNew?: boolean;
}) {
  const multiple = true;
  const [pickOpen, setPickOpen] = useState(false);
  const dropRef = useRef<HTMLButtonElement>(null);
  const fileUrls = useMemo(() => files.map(f => URL.createObjectURL(f)), [files]);
  useEffect(() => () => fileUrls.forEach(u => URL.revokeObjectURL(u)), [fileUrls]);

  const add = (list: File[]) => {
    const picked = list.filter(f => f.type.startsWith('image/'));
    if (!picked.length) return;
    onChange(multiple ? [...files, ...picked] : [picked[0]]);
  };
  const removeFile = (i: number) => onChange(files.filter((_, k) => k !== i));

  const savedItems = saved.map(s => ({ key: `s-${s.id}`, src: s.src, name: s.name, ref: { saved: s.id } as MainRef, remove: () => onRemoveSaved?.(s.id) }));
  const newItems = files.map((f, i) => ({ key: fileUrls[i] ?? `f-${i}`, src: fileUrls[i], name: f.name, ref: { file: f } as MainRef, remove: () => removeFile(i) }));
  const base = mainFromNew ? [...newItems, ...savedItems] : [...savedItems, ...newItems];
  const isPicked = (r: MainRef) => !!main && (('saved' in main && 'saved' in r && main.saved === r.saved) || ('file' in main && 'file' in r && main.file === r.file));
  const pickedIdx = main ? base.findIndex(it => isPicked(it.ref)) : -1;
  const items = pickedIdx > 0 ? [base[pickedIdx], ...base.filter((_, k) => k !== pickedIdx)] : base;
  const mainIdx = pickedIdx >= 0 || (mainFromNew ? newItems.length > 0 : !!saved[0]?.isPrimary) ? 0 : -1;
  const total = items.length;
  const trackRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(6);
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const measure = () => setFit(Math.max(1, Math.floor((el.clientWidth + 8) / 66)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [total > 0]);
  const overflow = total > fit;
  const visible = overflow ? items.slice(0, Math.max(0, fit - 1)) : items;
  const more = total - visible.length;
  const [showAll, setShowAll] = useState(false);
  useEffect(() => { if (!total) setShowAll(false); }, [total]);
  useEffect(() => {
    if (!showAll) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setShowAll(false); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [showAll]);
  const tile = (it: typeof items[number], i: number, lg = false) => {
    const isMain = i === mainIdx;
    return (
      <span key={it.key} className={`svf-imgth${isMain ? ' is-main' : ''}${lg ? ' svf-imgth--lg' : ''}`}>
        {it.src ? <img src={it.src} alt={it.name} /> : <span className="svf-thumb-load" />}
        {isMain && <em>Main</em>}
        {!isMain && onSetMain && (
          <Tooltip label="Set as main image">
            <button type="button" className="svf-imgth-star" aria-label={`Set ${it.name} as the main image`}
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); onSetMain(it.ref); }}>
              {STAR_ICON}
            </button>
          </Tooltip>
        )}
        <button type="button" className="svf-imgth-x" aria-label={`Remove ${it.name}`}
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); it.remove(); }}>
          {SVC_ICONS.x}
        </button>
      </span>
    );
  };
  const picker = (
    <AttachPicker anchorRef={dropRef} open={pickOpen} onClose={() => setPickOpen(false)} accept="image/png,image/jpeg,image/webp"
      multiple={multiple} onFiles={add}
      camera={{ title: 'Take service image', subject: label, namePrefix: 'service-image' }} />
  );

  if (!total) {
    return (
      <>
        <button type="button" ref={dropRef} className={`svf-drop${invalid ? ' is-invalid' : ''}`} aria-haspopup="menu" aria-expanded={pickOpen}
          onClick={() => setPickOpen(o => !o)}>
          <span className="svf-file-ico">{SVC_ICONS.upload}</span>
          <span className="svf-drop-txt">
            <b>{hint}</b>
            <span>PNG, JPG or WEBP · {IMG_MAX_MB} MB each</span>
          </span>
        </button>
        {picker}
      </>
    );
  }

  return (
    <>
      <div className={`svf-drop svf-drop--imgs${invalid ? ' is-invalid' : ''}`}
        onClick={(e) => { if (e.target === e.currentTarget) setPickOpen(o => !o); }}>
        <div className="svf-imgstrip">
          <div className="svf-imgtrack" ref={trackRef}>
            {visible.map((it, i) => tile(it, i))}
            {overflow && (
              <Tooltip label={`View all ${total} images`}>
                <button type="button" className="svf-imgth svf-imgmore" aria-label={`View all ${total} images`}
                  onClick={(e) => { e.stopPropagation(); setShowAll(true); }}>
                  {items[visible.length]?.src ? <img src={items[visible.length].src} alt="" /> : <span className="svf-thumb-load" />}
                  <span>+{more}</span>
                </button>
              </Tooltip>
            )}
          </div>
          <div className="svf-imgside">
            <Tooltip label="Add more images">
              <button type="button" ref={dropRef} className="svf-imgadd" aria-haspopup="menu" aria-expanded={pickOpen}
                aria-label="Add more images" onClick={() => setPickOpen(o => !o)}>
                {SVC_ICONS.plus}
                <small>Add</small>
              </button>
            </Tooltip>
          </div>
        </div>
      </div>
      {picker}

      {showAll && createPortal((
        <div className="svf-imgmodal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setShowAll(false); }}>
          <div className="svf-imgmodal" role="dialog" aria-modal="true" aria-label={label}>
            <div className="svf-imgmodal-head">
              <span className="svf-imgmodal-ico" aria-hidden>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><polyline points="21 15 16 10 5 21" /></svg>
              </span>
              <div className="svf-imgmodal-titles">
                <div className="svf-imgmodal-title">
                  {label}
                  <span className="svf-imgmodal-count">{total} image{total !== 1 ? 's' : ''}</span>
                </div>
                {mainIdx >= 0 && <div className="svf-imgmodal-sub">The first image is the main service image</div>}
              </div>
              <button type="button" className="svf-imgmodal-close" aria-label="Close" onClick={() => setShowAll(false)}>{SVC_ICONS.x}</button>
            </div>
            <div className="svf-imgmodal-grid">
              {items.map((it, i) => tile(it, i, true))}
            </div>
          </div>
        </div>
      ), document.body)}
    </>
  );
}

const fileSize = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

function MultiFilePick({ att, invalid }: { att: AttProps; invalid?: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [pickOpen, setPickOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const rows = [
    ...att.saved.map(s => ({ key: `s-${s.id}`, name: s.name, size: s.size, file: undefined as File | undefined, remote: s as SavedAttachment | undefined, remove: () => att.removeSaved(s.id) })),
    ...att.files.map((x, k) => ({ key: `f-${k}-${x.name}`, name: x.name, size: x.size as number | undefined, file: x as File | undefined, remote: undefined as SavedAttachment | undefined, remove: () => att.removeNew(k) })),
  ];
  const total = rows.length;
  const cur = rows[0];
  const ext = cur ? extOf({ name: cur.name } as File) : '';

  const withUrl = (row: typeof rows[number], mode: 'view' | 'download') => {
    const run = (url: string) => {
      if (mode === 'view') window.open(url, '_blank', 'noopener');
      else {
        const el = document.createElement('a');
        el.href = url; el.download = row.name;
        document.body.appendChild(el); el.click(); el.remove();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    };
    if (busy) return;
    if (row.file) {
      setBusy(`${row.key}:${mode}`);
      run(URL.createObjectURL(row.file));
      setTimeout(() => setBusy(null), 700);
      return;
    }
    if (!row.remote) return;
    setBusy(`${row.key}:${mode}`);
    loadServiceFile(row.remote.path)
      .then(run)
      .catch(() => toast.error('Could not open the attachment', 'Please try again.'))
      .finally(() => setBusy(null));
  };

  const picker = (
    <AttachPicker anchorRef={btnRef} open={pickOpen} onClose={() => setPickOpen(false)} accept={ATT_ACCEPT}
      multiple={false} onFiles={att.add}
      camera={{ title: 'Take attachment photo', subject: 'Attachment', namePrefix: 'attachment' }} />
  );

  if (!cur) {
    return (
      <div className={`svf-mfile${invalid ? ' is-invalid' : ''}`}>
        <button type="button" ref={btnRef} className="svf-file-btn svf-mfile-add" aria-haspopup="menu" aria-expanded={pickOpen}
          onClick={() => setPickOpen(o => !o)}>
          <span className="svf-file-ico">{SVC_ICONS.upload}</span>
          <span className="svf-file-txt">
            <b>Click to upload</b>
            <span>One PDF, PNG or JPG file · up to {ATT_MAX_MB} MB</span>
          </span>
        </button>
        {picker}
      </div>
    );
  }

  const viewable = VIEWABLE_EXT.includes(ext);
  return (
    <div className={`svf-drop svf-drop--file${invalid ? ' is-invalid' : ''}`}>
      <span className="svf-attth" aria-hidden="true">
        {SVC_ICONS.clip}
      </span>
      <span className="svf-attinfo">
        <b title={cur.name}>{cur.name}</b>
        <span>{cur.size != null ? fileSize(cur.size) : ''}{cur.size != null ? ' · ' : ''}{cur.remote ? 'Saved' : 'Ready to upload'}{total > 1 ? ` · +${total - 1} more` : ''}</span>
      </span>
      <span className="svf-attacts">
        {viewable && (
          <Tooltip label="View file">
            <button type="button" className="svf-attact" aria-label={`View ${cur.name}`} disabled={!!busy} onClick={() => withUrl(cur, 'view')}>
              {busy === `${cur.key}:view` ? <i className="ri-loader-4-line ri-spin svf-file-spin" aria-hidden="true" /> : SVC_ICONS.eye}
            </button>
          </Tooltip>
        )}
        <Tooltip label="Download file">
          <button type="button" className="svf-attact" aria-label={`Download ${cur.name}`} disabled={!!busy} onClick={() => withUrl(cur, 'download')}>
            {busy === `${cur.key}:download` ? <i className="ri-loader-4-line ri-spin svf-file-spin" aria-hidden="true" /> : SVC_ICONS.download}
          </button>
        </Tooltip>
        <Tooltip label="Replace file">
          <button type="button" ref={btnRef} className="svf-attact" aria-label="Replace file" aria-haspopup="menu" aria-expanded={pickOpen}
            onClick={() => setPickOpen(o => !o)}>
            {SVC_ICONS.replace}
          </button>
        </Tooltip>
        <Tooltip label="Remove file">
          <button type="button" className="svf-attact svf-attact--del" aria-label={`Remove ${cur.name}`} onClick={cur.remove}>{SVC_ICONS.trash}</button>
        </Tooltip>
      </span>
      {picker}
    </div>
  );
}
