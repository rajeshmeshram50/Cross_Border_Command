import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  MasterFormOverlay, MasterFormBox, MasterFormBody, MasterPopupHeader, MasterPopupFooter, MasterPopupCard, MasterPopupNote,
  MasterPopupButton, MasterFormGrid, MasterField, MasterFieldNote, MasterSelectField, MasterTextarea, MasterPicker, MasterStages, MasterIcon, MkPill,
  MasterPrevSummary, MasterPrevStage, MasterPrevGroup, MasterPrevCell,
  type MasterPickOption, type MasterStageItem,
} from '../../../components/master-kit';
import { ClmKitFormStyles, ClmAutoCode } from '../shared/clmKitForm';
import { useEditor, EditorContent, Editor } from '@tiptap/react';
import { Extension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import TextAlign from '@tiptap/extension-text-align';
import api from '../../../api';
import { useToast } from '../../../contexts/ToastContext';
import { useSelectionLock } from '../../../hooks/useSelectionLock';
import { useScrollLock } from '../../../hooks/useScrollLock';
import { MasterSelect } from '../../../components/ui/MasterSelect';
import { MasterMultiSelect } from '../../../components/ui/MasterMultiSelect';
import { SegmentModal, nextSegmentCode, type SegmentForm, type SaveResult } from '../compliance/ClmSegmentPage';
import Tooltip from '../../../components/ui/Tooltip';
import { SimpleNameModal } from '../shared/clmCommon';
import { deriveShortCode } from './ClmTncPage';
import ClmClauseInsertPanel from './ClmClauseInsertPanel';
import '../shared/clm-wizard.css';
import { ctcExtensions, CtcToolbar, CTC_EDITOR_CSS, TNC_FONT_FAMILIES, contentTextLength, htmlTextLength } from '../operations/CtcRichEditor';

const TNC_MAX_CHARS = 1000000;

const INDENT_MAX = 8;
const INDENT_EM = 2.5;

const BlockIndent = Extension.create({
  name: 'blockIndent',
  addOptions() {
    return { types: ['paragraph', 'heading'] };
  },
  addGlobalAttributes() {
    return [{
      types: this.options.types as string[],
      attributes: {
        indent: {
          default: 0,
          parseHTML: (element: HTMLElement) => {
            const ml = parseFloat(element.style.marginLeft || '0');
            return ml ? Math.min(INDENT_MAX, Math.round(ml / INDENT_EM)) : 0;
          },
          renderHTML: (attributes: { indent?: number }) => {
            if (!attributes.indent) return {};
            return { style: `margin-left: ${attributes.indent * INDENT_EM}em;` };
          },
        },
      },
    }];
  },
  addCommands() {
    const shift = (delta: number) => ({ state, tr, dispatch }: any) => {
      const { from, to } = state.selection;
      const types = this.options.types as string[];
      let changed = false;
      state.doc.nodesBetween(from, to, (node: any, pos: number) => {
        if (!types.includes(node.type.name)) return;
        const cur = node.attrs.indent || 0;
        const next = Math.min(INDENT_MAX, Math.max(0, cur + delta));
        if (next !== cur) {
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: next });
          changed = true;
        }
      });
      if (changed && dispatch) dispatch(tr);
      return changed;
    };
    return {
      indentBlock:  () => shift(1),
      outdentBlock: () => shift(-1),
    } as any;
  },
});

export type Cat = { id: number; code: string; name: string };
export type Lib = {
  id: number;
  code: string;
  segment: string;
  regulatory?: 'highly' | 'less' | null;
  category: string;
  content?: string | null;
  /** The list no longer sends the terms; this says whether the row has any. */
  has_content?: boolean;
};
export type SegOpt = { name: string; regulatory_status: 'highly' | 'less'; code?: string; buyer_consignee?: string | null; status?: string | null };
type Reg = 'highly' | 'less';

const NOTE_DOC_NAMES = new Set(['debit note', 'credit note']);
const isNoteDocName = (name: string) => NOTE_DOC_NAMES.has(name.trim().toLowerCase());

const STEPS = [
  { key: 1, label: 'Terms and Conditions Basic Details', sub: 'Segment & category' },
  { key: 2, label: 'Terms and Conditions Content',       sub: 'Rich text editor & clauses' },
];

interface Props {
  open: boolean;
  existing: Lib | null;
  cats: Cat[];
  segments: SegOpt[];
  nextCode: string;
  scope?: 'segment' | 'global';
  /** Every Terms and Conditions row already on file, so the Segment picker can
   *  leave out the segments that already have this document's T&C. */
  library?: Lib[];
  onClose: () => void;
  onSaved: () => void;
}

export default function ClmTncWizardModal({ open, existing, cats: initialCats, segments, nextCode, scope = 'segment', library = [], onClose, onSaved }: Props) {
  const isGlobal = scope === 'global';
  const toast = useToast();
  useSelectionLock(open);
  useScrollLock(open, '.tnw-kit');
  const editingId = existing?.id ?? null;

  const [step, setStep] = useState<1 | 2>(1);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const [cats, setCats] = useState<Cat[]>(initialCats);

  const [regulatory, setRegulatory] = useState<Reg>('highly');
  const [segment, setSegment]       = useState('');
  const [segmentsMulti, setSegmentsMulti] = useState<Set<string>>(new Set());
  const [localSegs, setLocalSegs] = useState<{ name: string; tier: Reg }[]>([]);
  const [category, setCategory] = useState('');
  const [docType, setDocType] = useState<DocType | ''>('');
  const [prevOpen, setPrevOpen] = useState(false);
  const changeDocType = (next: DocType) => {
    setDocType(next);
    if (category && docTypeOfCat(category) !== next) setCategory('');
    setErrors(p => ({ ...p, docType: '', category: '' }));
  };

  const [content, setContent] = useState('');
  const [text, setText] = useState('');
  const initialText = useRef('');
  const [clauseOpen, setClauseOpen] = useState(false);
  const [editorFs, setEditorFs] = useState(false);
  const [signatureOpen, setSignatureOpen] = useState(false);
  const [drawSigOpen, setDrawSigOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);


  const [quickAddCatOpen,     setQuickAddCatOpen]     = useState(false);
  const [quickAddSegmentOpen, setQuickAddSegmentOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStep(1);
    setErrors({});
    setSaving(false);
    setImporting(false);
    setLocalSegs([]);
    if (existing) {
      const reg: Reg = existing.regulatory === 'less' ? 'less' : 'highly';
      const segList = (existing.segment ?? '').split(',').map(s => s.trim()).filter(Boolean);
      setRegulatory(reg);
      setSegment(reg === 'highly' ? (segList[0] ?? '') : '');
      setSegmentsMulti(reg === 'less' ? new Set(segList) : new Set());
      setCategory(existing.category ?? '');
      setDocType(existing.category ? docTypeOfCat(existing.category) : '');
      setContent(existing.content ?? '');
    } else {
      setRegulatory('highly');
      setSegment('');
      setSegmentsMulti(new Set());
      setCategory('');
      setDocType('');
      setContent('');
    }
    setPrevOpen(false);
    const plain = tncHtmlToText(existing?.content);
    initialText.current = plain;
    setText(plain);
  }, [open, existing]);

  useEffect(() => { setCats(initialCats); }, [initialCats]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !saving) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, saving, onClose]);

  const headerCode = useMemo(() => {
    if (existing?.code) return existing.code;
    return nextCode;
  }, [existing, nextCode]);

  const tierSegmentNames = useMemo(() => {
    const set = new Set<string>();
    segments.forEach(s => { if (s.regulatory_status === regulatory) set.add(s.name); });
    localSegs.forEach(s => { if (s.tier === regulatory) set.add(s.name); });
    if (regulatory === 'highly') { if (segment) set.add(segment); }
    else segmentsMulti.forEach(s => set.add(s));
    return Array.from(set).filter(Boolean);
  }, [segments, localSegs, regulatory, segment, segmentsMulti]);

  /* Segments that already have a Terms and Conditions for this document name
     and regulatory type - the same rule the server enforces on save
     (ClmTncController::findDuplicate: same category, same regulatory, any
     shared segment, another row). They are left out of the picker instead of
     being offered and then refused (QA #46). Lower-cased, as the server
     compares. The row being edited does not count against itself. */
  const takenSegs = useMemo(() => {
    const set = new Set<string>();
    const cat = category.trim().toLowerCase();
    if (!cat || isGlobal || isNoteDocName(category)) return set;
    library.forEach(r => {
      if (r.id === editingId) return;
      if ((r.category ?? '').trim().toLowerCase() !== cat) return;
      if ((r.regulatory ?? '') !== regulatory) return;
      (r.segment ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean).forEach(s => set.add(s));
    });
    return set;
  }, [library, category, regulatory, editingId, isGlobal]);

  /* A segment already picked stays listed even if it is taken (say the
     document name was changed after picking it) so it can be seen and removed;
     validateStep1 names it under Segment. */
  const picked = useMemo(
    () => new Set((regulatory === 'highly' ? [segment] : Array.from(segmentsMulti)).filter(Boolean)),
    [regulatory, segment, segmentsMulti],
  );
  const segmentOptions = useMemo(
    () => tierSegmentNames
      .filter(s => picked.has(s) || !takenSegs.has(s.toLowerCase()))
      .map(s => ({ value: s, label: s })),
    [tierSegmentNames, takenSegs, picked],
  );
  const hiddenTaken = useMemo(
    () => tierSegmentNames.filter(s => !picked.has(s) && takenSegs.has(s.toLowerCase())).length,
    [tierSegmentNames, takenSegs, picked],
  );

  const changeRegulatory = (next: Reg) => {
    setRegulatory(next);
    setSegment('');
    setSegmentsMulti(new Set());
    setErrors(p => ({ ...p, segment: '' }));
  };

  const isNoteDoc = useMemo(() => isNoteDocName(category), [category]);

  const validateStep1 = () => {
    const next: Record<string, string> = {};
    if (!docType) next.docType = 'Select the document type';
    if (!category.trim()) {
      next.category = 'Select the document category';
      setErrors(next);
      return false;
    }
    if (!isNoteDoc && !isGlobal) {
      if (regulatory === 'highly') {
        if (!segment.trim()) next.segment = 'Select a segment';
      } else {
        if (segmentsMulti.size === 0) next.segment = 'Select a segment';
      }
      if (!next.segment) {
        const clash = Array.from(picked).filter(s => takenSegs.has(s.toLowerCase()));
        if (clash.length) {
          next.segment = `${clash.length === 1 ? `"${clash[0]}" already has` : `${clash.map(s => `"${s}"`).join(', ')} already have`} a "${category.trim()}" Terms and Conditions - remove ${clash.length === 1 ? 'it' : 'them'} to continue`;
        }
      }
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const goNext = () => { if (validateStep1()) setStep(2); };
  const goBack = () => setStep(1);

  const handleSave = async () => {
    if (!validateStep1()) {
      setStep(1);
      return;
    }
    const plainContent = text.trim();
    if (!plainContent && !keepSaved) {
      setErrors(p => ({ ...p, content: 'Terms and Conditions content is required' }));
      toast.error('Content required', 'Enter the Terms and Conditions content before saving.');
      return;
    }
    setSaving(true);
    
    const segmentCsv = (isNoteDoc || isGlobal)
      ? ''
      : (regulatory === 'highly' ? segment.trim() : Array.from(segmentsMulti).join(','));
    const payload: { segment: string; regulatory: Reg | ''; category: string; content?: string | null } = {
      segment: segmentCsv,
      regulatory: ((isNoteDoc || isGlobal) ? '' : regulatory) as Reg | '',
      category: category.trim(),
    };
    if (plainContent || !keepSaved) payload.content = text === initialText.current && content?.trim() ? content : tncTextToHtml(text);
    try {
      if (isGlobal) {
        await api.put('/clm/tnc-global', { category: payload.category, content: payload.content });
        toast.success(editingId ? 'Updated' : 'Added', payload.category);
        onSaved();
        return;
      }
      if (editingId) {
        await api.put(`/clm/tnc-library/${editingId}`, payload);
        toast.success('Updated', payload.category);
      } else {
        await api.post('/clm/tnc-library', payload);
        toast.success('Added', payload.category);
      }
      onSaved();
    } catch (e: any) {
      const fieldErrs = e?.response?.data?.errors as Record<string, string[]> | undefined;
      if (fieldErrs) {
        const mapped: Record<string, string> = Object.fromEntries(Object.entries(fieldErrs).map(([k, v]) => [k, v[0]]));
        /* The server files its duplicate-segment refusal under `category`
           ("This segment already has a ... entry."), which put it under the
           Document Name field. It is about the segment, so it goes there, and
           the wizard goes back to the step that shows it (QA #46). */
        if (mapped.category && /segment already has/i.test(mapped.category)) {
          mapped.segment = mapped.category;
          delete mapped.category;
          setStep(1);
        } else if (mapped.category || mapped.segment || mapped.regulatory) {
          setStep(1);
        }
        setErrors(mapped);
      }
      toast.error('Save failed', e?.response?.data?.message ?? 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const onAddNewCategory = async (newName: string) => {
    try {
      const r = await api.post<{ status: boolean; data: Cat }>(
        '/clm/tnc-categories',
        { name: newName, short_code: deriveShortCode(newName) },
      );
      const created = r.data.data;
      setCats(prev => [...prev, created]);
      setCategory(created.name);
      setQuickAddCatOpen(false);
      toast.success('Added', created.name);
    } catch (e: any) {
      toast.error('Save failed', e?.response?.data?.message ?? 'Could not save');
    }
  };

  const onCreateSegment = async (form: SegmentForm): Promise<SaveResult> => {
    try {
      const r = await api.post<{ status: boolean; data: { name: string; regulatory_status: Reg } }>('/clm/segments', form);
      const created = r.data.data;
      const tier: Reg = created.regulatory_status === 'less' ? 'less' : 'highly';
      setLocalSegs(prev => prev.some(s => s.name === created.name && s.tier === tier) ? prev : [...prev, { name: created.name, tier }]);
      if (tier === regulatory) {
        if (regulatory === 'highly') setSegment(created.name);
        else setSegmentsMulti(prev => new Set(prev).add(created.name));
        setErrors(p => ({ ...p, segment: '' }));
        toast.success('Segment added', `"${created.name}" added & selected`);
      } else {
        toast.info('Segment added', `"${created.name}" is ${tier === 'highly' ? 'highly' : 'less'}-regulated — switch Regulatory Type to use it`);
      }
      setQuickAddSegmentOpen(false);
      return { ok: true };
    } catch (e: any) {
      const status = e?.response?.status as number | undefined;
      const err = e?.response?.data?.errors as Record<string, string[]> | undefined;
      const first = err ? Object.values(err)[0]?.[0] : undefined;
      const message = first ?? e?.response?.data?.message ?? 'Could not save';
      toast.error('Save failed', message);
      if (status === 409 && /already exists/i.test(message)) return { ok: false, fieldErrors: { name: message } };
      if (err?.name?.[0]) return { ok: false, fieldErrors: { name: err.name[0] } };
      return { ok: false };
    }
  };

  if (!open) return null;

  const categoryLocked = isGlobal && !!existing;
  /* Segment wise rows arrive without their terms. With nothing typed, the save leaves the stored terms as they are. */
  const keepSaved = !isGlobal && !!existing && existing.content == null && !!existing.has_content;
  const isEdit = isGlobal ? !!existing : !!editingId;
  const typedCats = docType ? cats.filter(c => docTypeOfCat(c.name) === docType) : [];
  const catOptions: { value: string; label: string; code?: string }[] = [
    ...typedCats.map(c => ({ value: c.name, label: c.name, code: c.code })),
    ...(category && !typedCats.find(c => c.name === category) ? [{ value: category, label: category }] : []),
  ];
  const catPickOptions: MasterPickOption[] = catOptions
    .map(o => ({ o, kind: catKindOf(o.value) }))
    .sort((a, b) => CAT_KINDS.indexOf(a.kind) - CAT_KINDS.indexOf(b.kind))
    .map(({ o, kind }) => {
      const icon = kind === 'Purchase Order' ? TNW_IC.cart : TNW_IC.doc;
      return { value: o.value, title: o.label, code: o.code, icon, group: kind, groupIcon: icon, meta: [{ text: `${kind} · ${docTypeOfCat(o.value)}` }] };
    });
  const tncCount = (name: string) => {
    const key = name.trim().toLowerCase();
    return library.filter(row => (row.segment ?? '').split(',').some(x => x.trim().toLowerCase() === key)).length;
  };
  const segPickOptions: MasterPickOption[] = segmentOptions.map(o => {
    const seg = segments.find(x => x.name === o.value);
    const n = tncCount(o.value);
    return {
      value: o.value,
      title: o.label,
      code: seg?.code,
      icon: TNW_IC.grid,
      end: regulatory === 'highly' ? <MkPill tone="red" dot>High Regulatory</MkPill> : <MkPill tone="green" dot>Low Regulatory</MkPill>,
      meta: [
        { text: seg ? `Customer ≠ Consignee: ${seg.buyer_consignee === 'allowed' ? 'Allowed' : 'Not Allowed'}` : null },
        { text: n ? `${n} T&C record${n > 1 ? 's' : ''}` : 'No T&C record yet' },
      ],
    };
  });
  const noun = isGlobal ? 'Global T&C' : 'Segment wise T&C';
  const title = isEdit ? `Edit ${noun}${headerCode ? ` · ${headerCode}` : ''}` : `Add ${noun}`;
  const step1Sub = isGlobal ? 'T&C ID, document type & category' : 'Document type, category, regulatory status & segment';
  const step2Sub = isGlobal ? 'Write the global terms & conditions' : 'Write the terms & conditions for this segment';
  const stages: MasterStageItem[] = [
    { title: isGlobal ? 'Document Details' : 'Segment & Regulatory', sub: step1Sub, icon: TNW_IC.grid },
    { title: 'Terms & Conditions', sub: 'Full T&C text — up to 1,50,000 characters', icon: TNW_IC.list },
  ];

  return (
    <MasterFormOverlay>
      <MasterFormBox className="tnw-kit" aria-label={title}>
        <style>{TNW_CSS}</style>
        <style>{TNW_KIT_CSS}</style>
        <ClmKitFormStyles />
        {saving && (
          <div className="tnw-importing" role="status" aria-live="polite">
            <span className="tnw-importing__ring" />
            <span className="tnw-importing__t">Saving Terms and Conditions…</span>
            <span className="tnw-importing__s">
              {isGlobal ? 'Storing the global terms for this document type' : 'Storing the terms and their content'}
            </span>
          </div>
        )}

        <MasterPopupHeader form
          icon={TNW_IC.list}
          title={title}
          sub={`Step ${step} of 2 · ${step === 1 ? step1Sub : step2Sub}`}
          onClose={onClose}
          busy={saving}
        />
        <MasterStages className="clm-stages" steps={stages} current={step} reached={2} onGoto={(n) => { if (n === 1) goBack(); else goNext(); }} />

        <MasterFormBody inert={saving || undefined}>
          {step === 1 ? (
            <>
              <MasterPopupCard icon={TNW_IC.doc} title="Document Details" sub="T&C ID is generated automatically — choose the document type and category">
                <MasterFormGrid cols={3}>
                  <MasterField label="T&C ID">
                    <ClmAutoCode label="T&C ID" value={headerCode || 'Generated on save'} />
                  </MasterField>
                  <MasterField label="Document Type" required fieldKey="docType" error={errors.docType}>
                    <MasterSelectField
                      value={docType}
                      invalid={!!errors.docType}
                      disabled={categoryLocked}
                      placeholder="Select document type"
                      searchable={false}
                      menuClassName="clm-tick-menu"
                      options={[{ value: 'Domestic', label: 'Domestic' }, { value: 'International', label: 'International' }]}
                      onChange={(v) => changeDocType(v as DocType)}
                    />
                  </MasterField>
                  <MasterField label="Document Category" required fieldKey="category" error={errors.category}
                    badge={docType ? `${catOptions.length} available` : undefined}>
                    <MasterPicker
                      key={`tnw-cat-${cats.length}-${docType}`}
                      options={catPickOptions}
                      selected={category ? [category] : []}
                      onChange={(v) => { setCategory(v[0] ?? ''); setErrors(p => ({ ...p, category: '' })); }}
                      single
                      disabled={categoryLocked || !docType}
                      placeholder={docType ? `Select ${docType.toLowerCase()} document category` : 'Select document type first'}
                      groupTitle={`${docType || 'Document'} document categories · Document Categories Master`}
                      groupIcon={TNW_IC.home}
                      menuMinWidth={460}
                      softCode
                      pageSize={50}
                      flat
                      hideCount
                      searchPlaceholder="Search category name or code"
                      noun="category"
                    />
                  </MasterField>
                </MasterFormGrid>
                {categoryLocked && <MasterFieldNote>The document category identifies this entry, so it cannot be changed here.</MasterFieldNote>}
              </MasterPopupCard>

              {!isGlobal && (isNoteDoc ? (
                <MasterPopupCard icon={TNW_IC.shield} title="Regulatory & Segment" sub="Not needed for this document">
                  <MasterFieldNote>
                    <strong>{category}</strong> needs no segment setup — click <strong>Save &amp; Next</strong> to write its Terms &amp; Conditions content.
                  </MasterFieldNote>
                </MasterPopupCard>
              ) : (
                <MasterPopupCard icon={TNW_IC.shield} title="Regulatory & Segment" sub="Segments are filtered by the selected regulatory status">
                  <MasterFormGrid cols={2}>
                    <MasterField label="Regulatory Status" required fieldKey="regulatory" error={errors.regulatory}>
                      <MasterSelectField
                        value={regulatory}
                        placeholder="Select regulatory status"
                        searchable={false}
                        menuClassName="clm-tick-menu"
                        options={[{ value: 'highly', label: 'High Regulatory' }, { value: 'less', label: 'Low Regulatory' }]}
                        onChange={(v) => { if (v === 'highly' || v === 'less') { changeRegulatory(v); setErrors(p => (p.regulatory ? { ...p, regulatory: '' } : p)); } }}
                      />
                    </MasterField>
                    <MasterField label="Segment" required fieldKey="segment" error={errors.segment}
                      badge={`${segPickOptions.length} available`}
                      onAdd={() => setQuickAddSegmentOpen(true)} addTitle="Add a new segment">
                      <MasterPicker
                        key={`tnw-seg-${regulatory}`}
                        options={segPickOptions}
                        selected={regulatory === 'highly' ? (segment ? [segment] : []) : Array.from(segmentsMulti)}
                        onChange={(v) => {
                          if (regulatory === 'highly') setSegment(v[0] ?? '');
                          else setSegmentsMulti(new Set(v));
                          setErrors(p => ({ ...p, segment: '' }));
                        }}
                        single
                        placeholder={regulatory === 'highly' ? 'Select high regulatory segment' : 'Select low regulatory segment'}
                        groupTitle={regulatory === 'highly' ? 'High Regulatory segments · Segment Master' : 'Low Regulatory segments · Segment Master'}
                        menuMinWidth={560}
                        softCode
                        pageSize={50}
                        flat
                        hideCount
                        groupIcon={TNW_IC.shield}
                        searchPlaceholder="Search segment name or code"
                        chipIcon={TNW_IC.grid}
                        noun="segment"
                      />
                    </MasterField>
                  </MasterFormGrid>
                  <MasterFieldNote>
                    {regulatory === 'highly' ? 'One segment for a High Regulatory T&C.' : 'Pick one or more segments this T&C applies to.'}
                    {hiddenTaken > 0 && <> {hiddenTaken} already {hiddenTaken === 1 ? 'has' : 'have'} a "{category.trim()}" T&amp;C and {hiddenTaken === 1 ? 'is' : 'are'} not listed.</>}
                  </MasterFieldNote>
                </MasterPopupCard>
              ))}
            </>
          ) : (
            <>
            <MasterPrevSummary open={prevOpen} onToggle={() => setPrevOpen(o => !o)} done={1}>
              <MasterPrevStage num={1} title={isGlobal ? 'Document Details' : 'Segment & Regulatory'}>
                <MasterPrevGroup title={isGlobal ? 'Document Details' : 'Segment & Regulatory Details'}>
                  {isGlobal && <MasterPrevCell label="T&C ID" value={headerCode} />}
                  <MasterPrevCell label="Document Type" value={docType} />
                  <MasterPrevCell label="Document Category" value={category} />
                  {!isGlobal && !isNoteDoc && (() => {
                    const names = regulatory === 'highly' ? (segment ? [segment] : []) : Array.from(segmentsMulti);
                    const first = segments.find(x => x.name === names[0]);
                    return (
                      <>
                        <MasterPrevCell label="Regulatory Status" value={regulatory === 'highly' ? 'High Regulatory' : 'Low Regulatory'} />
                        <MasterPrevCell label={names.length > 1 ? 'Segment Names' : 'Segment Name'} value={names.join(', ')} />
                        <MasterPrevCell label="Segment Code" value={names.map(n => segments.find(x => x.name === n)?.code).filter(Boolean).join(', ')} />
                        <MasterPrevCell label="Customer ≠ Consignee" value={first ? (first.buyer_consignee === 'allowed' ? 'Allowed' : 'Not Allowed') : ''} />
                        <MasterPrevCell label="Segment Status" value={first ? (first.status === 'inactive' ? 'Inactive' : 'Active') : ''} />
                      </>
                    );
                  })()}
                  {isGlobal
                    ? <MasterPrevCell label="Scope" value="Global — all segments" />
                    : <MasterPrevCell label="T&C Reference" value={isEdit && headerCode ? headerCode : `New ${noun}`} />}
                </MasterPrevGroup>
              </MasterPrevStage>
            </MasterPrevSummary>
            <MasterPopupCard icon={TNW_IC.list} title="Terms & Conditions"
              sub="Paste or type the complete T&C — numbering and line breaks are kept as entered"
              actions={<>
                <span className="tnw-kit__cnt"><i /><b>{tncWords(text).toLocaleString('en-IN')}</b> words</span>
                <span className={`tnw-kit__cnt${text.length > TNC_PLAIN_MAX * 0.9 ? ' is-near' : ''}`}><i /><b>{text.length.toLocaleString('en-IN')}</b> / {TNC_PLAIN_MAX.toLocaleString('en-IN')} characters</span>
              </>}>
              <MasterTextarea
                className={`tnw-kit__ta${errors.content ? ' is-err' : ''}`}
                value={text}
                maxLength={TNC_PLAIN_MAX}
                autoFocus
                placeholder={'e.g.\n1. Definitions — In this agreement, the following terms shall have the meanings set out below…\n2. Payment Terms — Payment shall be made within 30 days from the date of invoice…\n3. Governing Law — These terms shall be governed by the laws of India…'}
                onChange={e => { setText(e.target.value); if (e.target.value.trim()) setErrors(p => (p.content ? { ...p, content: '' } : p)); }}
              />
              {errors.content && <div className="tnw-err" style={{ marginTop: 8 }}>{errors.content}</div>}
              {keepSaved && <MasterFieldNote>The saved terms of this entry are not loaded here. Leave the box empty to keep them as they are, or type the full terms to replace them.</MasterFieldNote>}
            </MasterPopupCard>
            </>
          )}
        </MasterFormBody>


        <MasterPopupFooter busy={saving} start={<MasterPopupNote icon={MasterIcon.info()}>{step === 1 ? 'T&C ID is generated automatically' : 'Up to 1,50,000 characters · line breaks are kept'}</MasterPopupNote>}>
          {step === 2 && <MasterPopupButton onClick={goBack}>{MasterIcon.chevronLeft(13, 2.4)}Previous</MasterPopupButton>}
          <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
          {step === 1 ? (
            <MasterPopupButton primary onClick={goNext}>Save &amp; Next{MasterIcon.chevronRight(13, 2.4)}</MasterPopupButton>
          ) : (
            <MasterPopupButton primary busy={saving} onClick={() => void handleSave()}>
              {!saving && MasterIcon.check(14, 2.6)}
              {saving ? (isEdit ? 'Updating…' : 'Saving…') : (isEdit ? `Update ${noun}` : `Submit ${noun}`)}
            </MasterPopupButton>
          )}
        </MasterPopupFooter>
      </MasterFormBox>

      {quickAddCatOpen && (
        <SimpleNameModal
          title="Add New Document Category"
          placeholder="e.g. International – Proforma Invoice"
          code={`DC-${String(cats.length + 1).padStart(3, '0')}`}
          isEdit={false}
          initial=""
          onClose={() => setQuickAddCatOpen(false)}
          onSave={(newName) => onAddNewCategory(newName)}
        />
      )}
      {quickAddSegmentOpen && (
        <SegmentModal
          existing={null}
          nextCode={nextSegmentCode(segments.map(s => ({ code: s.code ?? '' })))}
          existingSegments={[...segments, ...localSegs.map(s => ({ name: s.name, regulatory_status: s.tier }))]}
          onClose={() => setQuickAddSegmentOpen(false)}
          onSave={onCreateSegment}
        />
      )}
    </MasterFormOverlay>
  );
}

const TNC_PLAIN_MAX = 150000;
const tncWords = (t: string) => (t.trim() ? t.trim().split(/\s+/).length : 0);
function tncHtmlToText(html: string | null | undefined): string {
  const src = String(html ?? '');
  if (!src.trim()) return '';
  if (!/<[a-z!/]/i.test(src)) return src;
  const el = document.createElement('div');
  el.innerHTML = src;
  el.querySelectorAll('ol').forEach(ol => Array.from(ol.children).forEach((li, i) => { if (li.tagName === 'LI') li.insertAdjacentText('afterbegin', `${i + 1}. `); }));
  el.querySelectorAll('ul > li').forEach(li => li.insertAdjacentText('afterbegin', '• '));
  el.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
  el.querySelectorAll('p, div, li, h1, h2, h3, h4, h5, h6, tr, blockquote').forEach(b => b.append('\n'));
  return (el.textContent ?? '').replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
function tncTextToHtml(text: string): string | null {
  const t = text.replace(/\r\n?/g, '\n').trim();
  if (!t) return null;
  const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return t.split('\n').map(line => (line.trim() ? `<p>${esc(line)}</p>` : '<p></p>')).join('');
}
type DocType = 'Domestic' | 'International';
const docTypeOfCat = (name: string): DocType => (/^\s*international\b/i.test(name) ? 'International' : 'Domestic');
const CAT_KINDS = ['Proforma Invoice', 'Purchase Order', 'Debit / Credit Note', 'Invoice', 'Other Documents'];
const catKindOf = (name: string): string => (/proforma/i.test(name) ? 'Proforma Invoice'
  : /\bPO\b|purchase order/i.test(name) ? 'Purchase Order'
  : /\bnote\b/i.test(name) ? 'Debit / Credit Note'
  : /invoice/i.test(name) ? 'Invoice' : 'Other Documents');
const tnwIco = (children: React.ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const TNW_IC = {
  list: tnwIco(<><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></>),
  grid: tnwIco(<><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></>),
  doc: tnwIco(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /></>),
  home: tnwIco(<><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" /></>),
  cart: tnwIco(<><circle cx="9" cy="21" r="1" /><circle cx="20" cy="21" r="1" /><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" /></>),
  shield: tnwIco(<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />),
};
const TNW_KIT_CSS = `
.tnw-kit { --mk-form-w: 1160px; position: relative; }
.tnw-kit .tnw-kit__ta { display: block; width: 100%; box-sizing: border-box; height: max(300px, calc(100vh - 454px)); min-height: 220px; padding: 14px 16px; resize: vertical; font: 500 13px/1.7 var(--mk-font, 'DM Sans', sans-serif); color: #1e293b; white-space: pre-wrap; overflow-y: auto; scrollbar-width: thin; scrollbar-color: #67d8ea #eef8fb; }
.tnw-kit .tnw-kit__ta::placeholder { white-space: pre-wrap; }
.tnw-kit .tnw-kit__ta::-webkit-scrollbar { width: 8px; }
.tnw-kit .tnw-kit__ta::-webkit-scrollbar-track { background: #eef8fb; border-radius: 8px; }
.tnw-kit .tnw-kit__ta::-webkit-scrollbar-thumb { background: linear-gradient(180deg, #22d3ee, #0891b2); border-radius: 8px; }
.tnw-kit .tnw-kit__ta.is-err { border-color: #fca5a5; }
[data-bs-theme="dark"] .tnw-kit .tnw-kit__ta { color: #e2e8f0; scrollbar-color: #0891b2 rgba(255,255,255,.06); }
[data-bs-theme="dark"] .tnw-kit .tnw-kit__ta::-webkit-scrollbar-track { background: rgba(255,255,255,.06); }
.tnw-kit .tnw-kit__cnt { display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 10px 0 9px; border: 1px solid #a5e6f1; border-radius: 999px; background: #ecfeff; font: 600 11px/1 var(--mk-font, 'DM Sans', sans-serif); color: #0e7490; white-space: nowrap; }
.tnw-kit .tnw-kit__cnt i { width: 6px; height: 6px; border-radius: 50%; background: #06b6d4; box-shadow: 0 0 0 3px rgba(6,182,212,.18); }
.tnw-kit .tnw-kit__cnt b { font-weight: 800; }
.tnw-kit .tnw-kit__cnt.is-near { border-color: #fde68a; background: #fffbeb; color: #b45309; }
.tnw-kit .tnw-kit__cnt.is-near i { background: #f59e0b; box-shadow: 0 0 0 3px rgba(245,158,11,.18); }
[data-bs-theme="dark"] .tnw-kit .tnw-kit__cnt.is-near { background: rgba(245,158,11,.12); border-color: rgba(245,158,11,.35); color: #fcd34d; }
[data-bs-theme="dark"] .tnw-kit .tnw-kit__cnt { background: rgba(34,211,238,.1); border-color: rgba(34,211,238,.3); color: #67e8f9; }
.mk-form.tnw-kit > .mk-pop-hd.is-form::after { top: -60px; right: -40px; width: 220px; height: 220px; background: none; border: 26px solid rgba(255, 255, 255, .08); }
`;

function TncEditor({
  editor,
  onUploadWord,
  onOpenClauseLibrary,
  onCloseClauseLibrary,
  clauseOpen,
  onInsertPlaceholder,
  onOpenSignature,
  onCloseSignature,
  signatureOpen,
  onOpenDrawSignature,
  fullScreen,
  onToggleFullScreen,
}: {
  editor: Editor | null;
  fullScreen: boolean;
  onToggleFullScreen: () => void;
  onUploadWord: () => void;
  onOpenClauseLibrary: () => void;
  onCloseClauseLibrary: () => void;
  clauseOpen: boolean;
  onInsertPlaceholder: () => void;
  onOpenSignature: () => void;
  onCloseSignature: () => void;
  signatureOpen: boolean;
  onOpenDrawSignature: () => void;
}) {
  if (!editor) return <div className="tnw-editor-shell" style={{ padding: 24, textAlign: 'center', color: '#94a3b8' }}>Loading editor…</div>;

  const isActive = (name: string, attrs?: Record<string, any>) => {
    try { return editor.isActive(name, attrs); } catch { return false; }
  };

  const onLink = () => {
    const url = window.prompt('Enter URL', 'https://');
    if (!url) return;
    editor.chain().focus().insertContent(` ${url} `).run();
  };

  return (
    <div className="tnw-editor-shell">
      <div className="tnw-editor-head">
        <div className="tnw-editor-title">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
          Terms and Conditions CONTENT
        </div>
        <div className="tnw-editor-actions">
          <Tooltip label="Upload a Word document and import its content">
            <button type="button" className="tnw-editor-btn" onClick={onUploadWord}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></svg>
              Upload Word
            </button>
          </Tooltip>
          <Tooltip label={fullScreen ? 'Exit full screen' : 'Expand the editor to fill the screen'}>
            <button type="button" className="tnw-editor-btn" onClick={onToggleFullScreen}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                {fullScreen
                  ? <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" />
                  : <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />}
              </svg>
              {fullScreen ? 'Exit Full Screen' : 'Full Screen'}
            </button>
          </Tooltip>
          <Tooltip label="Browse reusable clauses">
            <button type="button" className="tnw-editor-btn" onClick={onOpenClauseLibrary}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></svg>
              Clause Library
            </button>
          </Tooltip>
        </div>
      </div>

      <style>{CTC_EDITOR_CSS}</style>
      <CtcToolbar editor={editor} hidePageBreak fonts={TNC_FONT_FAMILIES} />

      <div className="tnw-editor-area">
        <EditorContent editor={editor} className="tnw-editor" />
        {clauseOpen && (
          <ClmClauseInsertPanel
            onClose={onCloseClauseLibrary}
            onInsert={(html) => { editor.chain().focus().insertContent(html).run(); onCloseClauseLibrary(); }}
          />
        )}
        {signatureOpen && (
          <div className="tnw-clause-panel">
            <div className="tnw-clause-panel-head">
              <span>Insert a signature block</span>
              <button type="button" className="tnw-clause-close" onClick={onCloseSignature} aria-label="Close signature panel">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
            </div>
            <div className="tnw-clause-panel-body">
              <button type="button" className="tnw-sig-draw-cta" onClick={onOpenDrawSignature}>
                <span className="tnw-sig-draw-ico" aria-hidden>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>
                </span>
                <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
                  <span style={{ fontSize: 13, fontWeight: 800 }}>Draw Signature</span>
                  <span style={{ fontSize: 11, opacity: .85 }}>Sign with your mouse or touch — inserts as image</span>
                </span>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ marginLeft: 'auto', flexShrink: 0 }}><polyline points="9 18 15 12 9 6"/></svg>
              </button>
              <div className="tnw-sig-divider"><span>or pick a template</span></div>
              {SIGNATURE_PRESETS.map((s, i) => (
                <button
                  key={i}
                  type="button"
                  className="tnw-clause-item tnw-sig-item"
                  onClick={() => { editor.chain().focus().insertContent(s.html).run(); onCloseSignature(); }}
                >
                  <span className="tnw-clause-item-title">
                    <span className="tnw-sig-ico" aria-hidden>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 17c2-2 4-3 6-3s3 1 5 2 4 1 7-2"/><path d="M14 6l4 4"/><path d="M3 21h18"/></svg>
                    </span>
                    {s.title}
                  </span>
                  <span className="tnw-clause-item-sub">{s.sub}</span>
                  <span className="tnw-sig-preview" aria-hidden dangerouslySetInnerHTML={{ __html: s.preview }} />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="tnw-editor-foot">
        <span className="tnw-editor-foot-hint">ℹ Terms and Conditions Content — write the actual rules / terms text using the rich editor above</span>
      </div>
    </div>
  );
}

function SignaturePad({
  onClose,
  onInsert,
}: {
  onClose: () => void;
  onInsert: (dataUrl: string, signerName: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef    = useRef<CanvasRenderingContext2D | null>(null);
  const strokesRef = useRef<Array<Array<{ x: number; y: number }>>>([]);
  const currentRef = useRef<Array<{ x: number; y: number }> | null>(null);
  const [color, setColor]   = useState('#0c4a6e');
  const [width, setWidth]   = useState(2.5);
  const [hasInk, setHasInk] = useState(false);
  const [signerName, setSignerName] = useState('');

  const sizeCanvas = () => {
    const cvs = canvasRef.current;
    if (!cvs) return;
    const rect = cvs.getBoundingClientRect();
    const dpr  = window.devicePixelRatio || 1;
    cvs.width  = Math.max(1, Math.round(rect.width  * dpr));
    cvs.height = Math.max(1, Math.round(rect.height * dpr));
    const ctx  = cvs.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap  = 'round';
    ctx.lineJoin = 'round';
    ctxRef.current = ctx;
    redraw();
  };

  useEffect(() => {
    sizeCanvas();
    const onResize = () => sizeCanvas();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const redraw = () => {
    const ctx = ctxRef.current;
    const cvs = canvasRef.current;
    if (!ctx || !cvs) return;
    const rect = cvs.getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);
    ctx.strokeStyle = color;
    ctx.lineWidth   = width;
    for (const stroke of strokesRef.current) {
      if (stroke.length < 2) {
        if (stroke.length === 1) {
          ctx.beginPath();
          ctx.arc(stroke[0].x, stroke[0].y, width / 2, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
        }
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(stroke[0].x, stroke[0].y);
      for (let i = 1; i < stroke.length - 1; i++) {
        const midX = (stroke[i].x + stroke[i + 1].x) / 2;
        const midY = (stroke[i].y + stroke[i + 1].y) / 2;
        ctx.quadraticCurveTo(stroke[i].x, stroke[i].y, midX, midY);
      }
      const last = stroke[stroke.length - 1];
      ctx.lineTo(last.x, last.y);
      ctx.stroke();
    }
  };

  useEffect(() => { redraw(); }, [color, width]); // eslint-disable-line react-hooks/exhaustive-deps

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cvs = canvasRef.current!;
    const rect = cvs.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const onPointerDown: React.PointerEventHandler<HTMLCanvasElement> = (e) => {
    (e.target as Element).setPointerCapture(e.pointerId);
    const pt = getPoint(e);
    currentRef.current = [pt];
    strokesRef.current.push(currentRef.current);
    setHasInk(true);
    redraw();
  };

  const onPointerMove: React.PointerEventHandler<HTMLCanvasElement> = (e) => {
    if (!currentRef.current) return;
    const pt = getPoint(e);
    const last = currentRef.current[currentRef.current.length - 1];
    if (!last || Math.abs(pt.x - last.x) > 0.6 || Math.abs(pt.y - last.y) > 0.6) {
      currentRef.current.push(pt);
      redraw();
    }
  };

  const onPointerUp: React.PointerEventHandler<HTMLCanvasElement> = (e) => {
    try { (e.target as Element).releasePointerCapture(e.pointerId); } catch {}
    currentRef.current = null;
  };

  const clear = () => {
    strokesRef.current = [];
    setHasInk(false);
    redraw();
  };

  const undo = () => {
    strokesRef.current.pop();
    setHasInk(strokesRef.current.length > 0);
    redraw();
  };

  const insert = () => {
    const cvs = canvasRef.current;
    if (!cvs || !hasInk) return;
    const ctx = cvs.getContext('2d');
    if (!ctx) return;
    const dpr  = window.devicePixelRatio || 1;
    const w    = cvs.width;
    const h    = cvs.height;
    const data = ctx.getImageData(0, 0, w, h).data;
    let minX = w, minY = h, maxX = 0, maxY = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] > 0) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) return;
    const pad = Math.round(8 * dpr);
    minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
    maxX = Math.min(w - 1, maxX + pad); maxY = Math.min(h - 1, maxY + pad);
    const cw = maxX - minX + 1;
    const ch = maxY - minY + 1;
    const tmp = document.createElement('canvas');
    tmp.width = cw; tmp.height = ch;
    const tctx = tmp.getContext('2d');
    if (!tctx) return;
    tctx.drawImage(cvs, minX, minY, cw, ch, 0, 0, cw, ch);
    onInsert(tmp.toDataURL('image/png'), signerName);
  };

  return createPortal(
    <div className="tnw-sigpad-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} role="dialog" aria-modal="true">
      <div className="tnw-sigpad-shell" onMouseDown={e => e.stopPropagation()}>
        <div className="tnw-sigpad-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="tnw-sigpad-head-ico">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 17c2-2 4-3 6-3s3 1 5 2 4 1 7-2"/><path d="M14 6l4 4"/><path d="M3 21h18"/></svg>
            </span>
            <div>
              <div className="tnw-sigpad-title">Draw your signature</div>
              <div className="tnw-sigpad-sub">Use your mouse, finger, or stylus to sign below</div>
            </div>
          </div>
          <button type="button" className="tnw-sigpad-close" onClick={onClose} aria-label="Close">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>

        <div className="tnw-sigpad-body">
          <div className="tnw-sigpad-canvas-wrap">
            <canvas
              ref={canvasRef}
              className="tnw-sigpad-canvas"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onPointerLeave={(e) => { if (currentRef.current) onPointerUp(e); }}
            />
            {!hasInk && <div className="tnw-sigpad-hint">✎ Sign here</div>}
          </div>

          <div className="tnw-sigpad-controls">
            <div className="tnw-sigpad-ctrl-row">
              <span className="tnw-sigpad-ctrl-label">Ink</span>
              <div className="tnw-sigpad-swatches">
                {['#0c4a6e', '#000000', '#1d4ed8', '#b91c1c'].map(c => (
                  <button
                    key={c}
                    type="button"
                    className={`tnw-sigpad-swatch ${color === c ? 'is-on' : ''}`}
                    style={{ background: c }}
                    onClick={() => setColor(c)}
                    aria-label={`Ink color ${c}`}
                  />
                ))}
              </div>
            </div>
            <div className="tnw-sigpad-ctrl-row">
              <span className="tnw-sigpad-ctrl-label">Stroke</span>
              <input
                type="range"
                min={1}
                max={6}
                step={0.5}
                value={width}
                onChange={(e) => setWidth(Number(e.target.value))}
                className="tnw-sigpad-range"
              />
              <span className="tnw-sigpad-stroke-val">{width.toFixed(1)}</span>
            </div>
            <div className="tnw-sigpad-ctrl-row">
              <span className="tnw-sigpad-ctrl-label">Name</span>
              <input
                type="text"
                value={signerName}
                onChange={(e) => setSignerName(e.target.value)}
                placeholder="Optional — displayed under signature"
                className="tnw-sigpad-name"
              />
            </div>
          </div>
        </div>

        <div className="tnw-sigpad-foot">
          <div className="tnw-sigpad-foot-left">
            <button type="button" className="tnw-btn tnw-btn-cancel" onClick={undo} disabled={!hasInk}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 7v6h6"/><path d="M3.51 13a9 9 0 1 0 2.13-9.36L3 6"/></svg>
              Undo
            </button>
            <button type="button" className="tnw-btn tnw-btn-cancel" onClick={clear} disabled={!hasInk}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
              Clear
            </button>
          </div>
          <div className="tnw-sigpad-foot-right">
            <button type="button" className="tnw-btn tnw-btn-cancel" onClick={onClose}>Cancel</button>
            <button type="button" className="tnw-btn tnw-btn-primary" onClick={insert} disabled={!hasInk}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><polyline points="20 6 9 17 4 12"/></svg>
              Insert Signature
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

const SIG_LINE = '<hr style="border:0;border-top:1px solid #94a3b8;margin:36px 0 6px;width:240px"/>';
const SIGNATURE_PRESETS = [
  {
    title: 'Single Signatory',
    sub: 'One signature line · authorised signatory',
    html:
      '<p>&nbsp;</p>' +
      '<p><strong>Authorised Signatory</strong></p>' +
      SIG_LINE +
      '<p style="margin:0;font-size:12.5px">Name: {{SignatoryName}}</p>' +
      '<p style="margin:0;font-size:12.5px">Designation: {{SignatoryDesignation}}</p>' +
      '<p style="margin:0;font-size:12.5px">Date: {{SignatoryDate}}</p>',
    preview:
      '<div style="font-size:10.5px;color:#475569;line-height:1.45;margin-top:6px"><div style="font-weight:700;color:#0c4a6e">Authorised Signatory</div><div style="border-top:1px solid #94a3b8;margin:14px 0 4px"></div><div>Name · Designation · Date</div></div>',
  },
  {
    title: 'Customer & Supplier',
    sub: 'Side-by-side dual signature block',
    html:
      '<p>&nbsp;</p>' +
      '<table style="width:100%;border-collapse:collapse;margin-top:8px"><tbody><tr>' +
      '<td style="width:50%;vertical-align:top;padding-right:24px">' +
        '<p style="margin:0"><strong>For Customer</strong></p>' + SIG_LINE +
        '<p style="margin:0;font-size:12.5px">Name: {{BuyerSignatoryName}}</p>' +
        '<p style="margin:0;font-size:12.5px">Designation: {{BuyerSignatoryDesignation}}</p>' +
        '<p style="margin:0;font-size:12.5px">Date: {{BuyerSignatoryDate}}</p>' +
      '</td>' +
      '<td style="width:50%;vertical-align:top;padding-left:24px">' +
        '<p style="margin:0"><strong>For Supplier</strong></p>' + SIG_LINE +
        '<p style="margin:0;font-size:12.5px">Name: {{SupplierSignatoryName}}</p>' +
        '<p style="margin:0;font-size:12.5px">Designation: {{SupplierSignatoryDesignation}}</p>' +
        '<p style="margin:0;font-size:12.5px">Date: {{SupplierSignatoryDate}}</p>' +
      '</td>' +
      '</tr></tbody></table>',
    preview:
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;font-size:10.5px;color:#475569;line-height:1.4;margin-top:6px">' +
        '<div><div style="font-weight:700;color:#0c4a6e">For Customer</div><div style="border-top:1px solid #94a3b8;margin:12px 0 3px"></div><div>Name · Date</div></div>' +
        '<div><div style="font-weight:700;color:#0c4a6e">For Supplier</div><div style="border-top:1px solid #94a3b8;margin:12px 0 3px"></div><div>Name · Date</div></div>' +
      '</div>',
  },
  {
    title: 'With Witness',
    sub: 'Signatory + witness lines',
    html:
      '<p>&nbsp;</p>' +
      '<p><strong>Signed by</strong></p>' + SIG_LINE +
      '<p style="margin:0;font-size:12.5px">Name: {{SignatoryName}}</p>' +
      '<p style="margin:0;font-size:12.5px">Date: {{SignatoryDate}}</p>' +
      '<p style="margin-top:18px"><strong>In the presence of (Witness)</strong></p>' + SIG_LINE +
      '<p style="margin:0;font-size:12.5px">Name: {{WitnessName}}</p>' +
      '<p style="margin:0;font-size:12.5px">Date: {{WitnessDate}}</p>',
    preview:
      '<div style="font-size:10.5px;color:#475569;line-height:1.45;margin-top:6px">' +
        '<div style="font-weight:700;color:#0c4a6e">Signed by</div><div style="border-top:1px solid #94a3b8;margin:12px 0 4px"></div>' +
        '<div style="font-weight:700;color:#0c4a6e;margin-top:10px">Witness</div><div style="border-top:1px solid #94a3b8;margin:12px 0 4px"></div>' +
      '</div>',
  },
  {
    title: 'Date Only',
    sub: 'Inline date placeholder',
    html: '<p>Dated this <strong>{{Day}}</strong> day of <strong>{{Month}}</strong>, <strong>{{Year}}</strong>.</p>',
    preview:
      '<div style="font-size:11px;color:#475569;margin-top:6px;font-style:italic">Dated this <b>DD</b> day of <b>Month</b>, <b>YYYY</b>.</div>',
  },
];

const TNW_CSS = `
.tnw-overlay {
  position: fixed; inset: 0; z-index: 200000;
  background: rgba(7,30,50,.65);
  backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
  display: flex; align-items: center; justify-content: center;
  padding: 24px;
  overflow-y: auto;
  animation: tnwFade .18s ease both;
  font-family: var(--font-sans);
}
@keyframes tnwFade { from { opacity: 0; } to { opacity: 1; } }
.tnw-shell {
  width: 100%; max-width: 1100px; max-height: calc(100vh - 48px);
  display: flex; flex-direction: column;
  position: relative;
  border-radius: 18px; overflow: hidden;
  background: #fff;
  margin: auto;
  box-shadow:
    0 28px 70px rgba(15,23,42,.45),
    0 12px 32px rgba(6,182,212,.22),
    0 0 0 1px rgba(255,255,255,.06);
  border: 1px solid rgba(6,182,212,.20);
  animation: tnwSlideUp .24s cubic-bezier(.22,1,.36,1) both;
}
@keyframes tnwSlideUp { from { opacity: 0; transform: translateY(20px) scale(.97) } to { opacity: 1; transform: none } }

.tnw-head {
  display: flex; align-items: center; justify-content: space-between;
  gap: 16px;
  padding: 18px 22px;
  background: linear-gradient(110deg, #0c6680 0%, #0e7490 35%, #0891b2 75%, #06b6d4 100%);
  color: #fff;
  position: relative; overflow: hidden;
  flex-shrink: 0;
}
.tnw-head::after {
  content: ''; position: absolute; top: 0; left: 0; right: 0; height: 50%;
  background: linear-gradient(180deg, rgba(255,255,255,.10), transparent);
  pointer-events: none;
}
.tnw-head > * { position: relative; z-index: 1; }
.tnw-head-left { display: flex; align-items: center; gap: 14px; min-width: 0; }
.tnw-head-ico {
  width: 44px; height: 44px; border-radius: 12px; flex-shrink: 0;
  background: rgba(255,255,255,.18);
  border: 1.5px solid rgba(255,255,255,.28);
  display: inline-flex; align-items: center; justify-content: center;
  color: #fff;
  box-shadow: 0 4px 12px rgba(0,0,0,.15);
}
.tnw-head-text { min-width: 0; }
.tnw-head-eyebrow { font-size: 10px; font-weight: 800; letter-spacing: .14em; color: rgba(255,255,255,.78); text-transform: uppercase; }
.tnw-head-title { font-size: 19px; font-weight: 800; line-height: 1.2; letter-spacing: -.01em; margin-top: 2px; }
.tnw-head-sub { font-size: 12.5px; color: rgba(255,255,255,.86); margin-top: 4px; }
.tnw-head-right { display: inline-flex; align-items: center; gap: 10px; flex-shrink: 0; }
.tnw-id-chip {
  background: rgba(255,255,255,.12);
  border: 1px solid rgba(255,255,255,.24);
  border-radius: 10px;
  padding: 8px 16px;
  text-align: right;
  -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px);
}
.tnw-id-chip-label { font-size: 9.5px; font-weight: 700; letter-spacing: .12em; color: rgba(255,255,255,.74); text-transform: uppercase; }
.tnw-id-chip-val { font-size: 18px; font-weight: 800; color: #fff; margin-top: 2px;
  font-family: 'Geist Mono', ui-monospace, monospace; }
.tnw-close {
  width: 36px; height: 36px; border-radius: 10px;
  background: rgba(255,255,255,.14);
  border: 1px solid rgba(255,255,255,.22);
  color: #fff; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
  transition: background .15s ease, transform .15s ease;
}
.tnw-close:hover { background: rgba(255,255,255,.26); transform: rotate(90deg); }
.tnw-close:disabled { opacity: .5; cursor: not-allowed; }

.tnw-stepper {
  display: flex; align-items: center; justify-content: space-between;
  background: #f8feff;
  border-bottom: 1px solid rgba(6,182,212,.18);
  padding: 16px 22px;
  gap: 22px; flex-wrap: wrap;
  flex-shrink: 0;
}
.tnw-stepper-row { display: inline-flex; align-items: center; gap: 0; flex: 1; min-width: 0; flex-wrap: wrap; }
.tnw-step {
  display: inline-flex; align-items: center; gap: 12px;
  padding: 10px 14px; border-radius: 12px;
  position: relative;
  transition: background .18s ease, box-shadow .22s ease;
}
.tnw-step.is-active {
  background: linear-gradient(135deg, #0891b2, #0e7490);
  box-shadow: 0 4px 14px rgba(8,145,178,.40);
}
.tnw-step.is-active .tnw-step-label,
.tnw-step.is-active .tnw-step-sub { color: #fff; }
.tnw-step.is-active .tnw-step-num { background: rgba(255,255,255,.20); border-color: rgba(255,255,255,.45); color: #fff; }
.tnw-step.is-complete .tnw-step-num { background: #22c55e; border-color: #16a34a; color: #fff; }
.tnw-step-num {
  width: 36px; height: 36px; border-radius: 10px; flex-shrink: 0;
  border: 1.5px solid rgba(6,182,212,.32);
  background: #f0fdff;
  color: #0e7490;
  font-size: 14px; font-weight: 800;
  display: inline-flex; align-items: center; justify-content: center;
}
.tnw-step-text { min-width: 0; }
.tnw-step-label { font-size: 13px; font-weight: 800; color: #0c4a6e; letter-spacing: -.01em; line-height: 1.2; }
.tnw-step-sub { font-size: 11px; color: #0e7490; opacity: .8; margin-top: 2px; }
.tnw-step-line {
  width: 70px; height: 2px; flex-shrink: 0;
  background: #e2e8f0; margin: 0 6px;
  border-radius: 1px;
  transition: background .22s ease;
}
.tnw-step-line.is-complete { background: linear-gradient(90deg, #22c55e, #16a34a); }
.tnw-stepper-progress { display: inline-flex; flex-direction: column; gap: 6px; flex-shrink: 0; align-items: flex-end; }
.tnw-stepper-bars { display: inline-flex; gap: 4px; }
.tnw-stepper-bar { width: 50px; height: 4px; border-radius: 999px; background: #e2e8f0; transition: background .22s ease; }
.tnw-stepper-bar.on { background: linear-gradient(90deg, #22c55e, #06b6d4); }
.tnw-stepper-label {
  font-size: 10.5px; font-weight: 700; color: #0e7490;
  background: #f0fdff; border: 1px solid rgba(6,182,212,.22);
  padding: 4px 10px; border-radius: 999px;
}

.tnw-body {
  flex: 1; min-height: 0;
  overflow-y: auto;
  background: linear-gradient(160deg, #f0fdff 0%, #e8f9fd 50%, #f0f9ff 100%);
  /* 16, as the Agreement wizard — both ran 22, half again as loose as the
     14px 16px the CLM modal body uses. */
  padding: 10px;
}
.tnw-body.is-editor { overflow-y: auto; display: flex; flex-direction: column; }
.tnw-body.is-editor > .tnw-step-body { flex: 1; min-height: 0; }
/* 14 between blocks and between columns, 3 from a label to its control — the
   CLM measures, and the same ones the Agreement wizard now uses. These were
   18 and 6: not uneven here, just looser than every dialog around them, and
   6 against 18 is close enough that a label does not group with its input. */
/* 10 / 12 — .clm-modal-body's padding and field gap. These wizards ran
   16 / 14; .clm-modal-body came down from 14 to 12 itself, so they had
   been a size looser than every other CLM modal. */
.tnw-step-body { display: flex; flex-direction: column; gap: 12px; }
.tnw-grid-2 { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap: 12px; }
.tnw-field { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.tnw-label {
  font-size: 10.5px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase;
  color: #0e7490;
  /* The row carries the label, the 12px required mark and sometimes a hint
     chip; without this each adds its own leading under the text and the 3px
     gap above behaves like 5 or 6. */
  line-height: 1;
}
.tnw-req { color: #ef4444; font-size: 12px; line-height: 1; }
.tnw-input {
  width: 100%; box-sizing: border-box;
  border: 1.5px solid rgba(6,182,212,.25); border-radius: 9px;
  padding: 10px 13px;
  font-family: inherit; font-size: 13px; color: #0c4a6e;
  background: #fff; outline: none;
  transition: border-color .15s ease, box-shadow .15s ease;
}
.tnw-input:hover { border-color: rgba(6,182,212,.40); }
.tnw-input:focus { border-color: #0891b2; box-shadow: 0 0 0 3px rgba(8,145,178,.14); }
.tnw-input.is-err { border-color: #ef4444; }
.tnw-input::placeholder { color: #94a3b8; }
.tnw-step-body .master-select-toggle {
  background: #fff; border: 1.5px solid rgba(6,182,212,.25); border-radius: 9px;
}
.tnw-step-body .master-select-toggle:hover:not(:disabled) { border-color: rgba(6,182,212,.40); box-shadow: none; }
.tnw-step-body .master-select-wrap.show .master-select-toggle {
  border-color: #0891b2 !important; box-shadow: 0 0 0 3px rgba(8,145,178,.14) !important;
}
.tnw-hint { font-size: 11px; color: #0891b2; opacity: .8; }
.tnw-err { font-size: 11px; color: #ef4444; font-weight: 600; }
.tnw-note-banner { display: flex; align-items: flex-start; gap: 10px; padding: 14px 16px; border-radius: 12px; background: #ecfeff; border: 1px solid #a5f3fc; color: #155e75; font-size: 13px; line-height: 1.55; }
.tnw-note-banner-ico { flex-shrink: 0; color: #0891b2; margin-top: 1px; }
.tnw-note-banner strong { font-weight: 800; }
[data-bs-theme="dark"] .tnw-note-banner { background: rgba(8,145,178,.12); border-color: rgba(103,232,249,.35); color: #a5f3fc; }
[data-bs-theme="dark"] .tnw-note-banner-ico { color: #67e8f9; }
.tnw-label-tag {
  margin-left: 8px; text-transform: none; letter-spacing: 0;
  font-size: 9.5px; font-weight: 700; color: #64748b;
  background: #f1f5f9; border: 1px solid #e2e8f0;
  padding: 1px 7px; border-radius: 999px;
}

.tnw-reg-grid { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap: 12px; }
.tnw-reg-card {
  display: flex; align-items: center; gap: 11px;
  text-align: left; cursor: pointer; font-family: inherit;
  padding: 12px 14px; border-radius: 11px;
  border: 1.5px solid #e2e8f0; background: #fff;
  transition: border-color .15s ease, background .15s ease, box-shadow .15s ease;
}
.tnw-reg-radio {
  width: 16px; height: 16px; border-radius: 50%; flex-shrink: 0;
  border: 2px solid #cbd5e1; position: relative;
  transition: border-color .15s ease;
}
.tnw-reg-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.tnw-reg-title { font-size: 13px; font-weight: 800; color: #334155; }
.tnw-reg-sub   { font-size: 11px; color: #64748b; line-height: 1.35; }
.tnw-reg-high.is-on  { border-color: #f87171; background: #fef2f2; }
.tnw-reg-high.is-on .tnw-reg-radio { border-color: #ef4444; }
.tnw-reg-high.is-on .tnw-reg-radio::after {
  content: ''; position: absolute; inset: 2px; border-radius: 50%; background: #ef4444;
}
.tnw-reg-high.is-on .tnw-reg-title { color: #b91c1c; }
.tnw-reg-less.is-on  { border-color: #6ee7b7; background: #ecfdf5; }
.tnw-reg-less.is-on .tnw-reg-radio { border-color: #10b981; }
.tnw-reg-less.is-on .tnw-reg-radio::after {
  content: ''; position: absolute; inset: 2px; border-radius: 50%; background: #10b981;
}
.tnw-reg-less.is-on .tnw-reg-title { color: #047857; }

.tnw-seg-multi {
  display: flex; flex-wrap: wrap; gap: 8px; align-items: center;
  min-height: 40px; padding: 7px;
  border: 1.5px solid rgba(6,182,212,.25); border-radius: 9px; background: #fff;
}
.tnw-seg-multi.is-invalid { border-color: #ef4444; }
.tnw-seg-multi-empty { font-size: 11.5px; color: #94a3b8; padding: 2px 4px; }
.tnw-seg-add-chip {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 6px 11px; border-radius: 999px; cursor: pointer; font-family: inherit;
  font-size: 12px; font-weight: 700; color: #0891b2;
  background: #ecfeff; border: 1.5px dashed rgba(6,182,212,.45);
  transition: background .15s ease, border-color .15s ease;
}
.tnw-seg-add-chip:hover { background: #cffafe; border-color: #0891b2; }

.tnw-inline-add { display: flex; gap: 8px; align-items: stretch; }
.tnw-add-mini {
  width: 38px; height: 38px; border-radius: 9px; flex-shrink: 0;
  border: none; cursor: pointer;
  background: linear-gradient(135deg, #0891b2, #0e7490);
  color: #fff; display: inline-flex; align-items: center; justify-content: center;
  box-shadow: 0 3px 10px rgba(8,145,178,.35);
  transition: transform .15s ease, box-shadow .22s ease;
}
.tnw-add-mini:hover { transform: translateY(-1px); box-shadow: 0 6px 16px rgba(8,145,178,.50); }

.tnw-importing {
  position: absolute; inset: 0; z-index: 60;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 9px;
  border-radius: inherit;
  background: rgba(240, 253, 255, .86);
  backdrop-filter: blur(2px); -webkit-backdrop-filter: blur(2px);
  cursor: progress;
}
.tnw-importing__ring {
  width: 34px; height: 34px; border-radius: 50%;
  border: 3px solid rgba(8,145,178,.20); border-top-color: #0891b2;
  animation: tnwSpin 800ms linear infinite;
}
@keyframes tnwSpin { to { transform: rotate(360deg); } }
.tnw-importing__t { font-size: 13px; font-weight: 800; letter-spacing: -.2px; color: #0e7490; }
.tnw-importing__s { font-size: 11px; font-weight: 500; color: #64748b; }
[data-bs-theme="dark"] .tnw-importing { background: rgba(7, 30, 50, .86); }
[data-bs-theme="dark"] .tnw-importing__t { color: #67e8f9; }
[data-bs-theme="dark"] .tnw-importing__s { color: #94a3b8; }

.tnw-shell.is-editor { height: calc(100vh - 48px); }
.tnw-shell.is-fullscreen {
  width: calc(100vw - 24px);
  max-width: calc(100vw - 24px);
  height: calc(100vh - 24px);
  max-height: calc(100vh - 24px);
}
.tnw-shell.is-fullscreen .tnw-stepper { display: none; }
.tnw-editor-shell {
  border: 1px solid rgba(6,182,212,.20);
  border-radius: 14px;
  overflow: hidden;
  background: #fff;
  display: flex; flex-direction: column;
  flex: 1 0 auto;
}
.tnw-editor-head, .tnw-editor-foot, .tnw-editor-shell .ctcte-toolbar { flex-shrink: 0; }
.tnw-editor-head {
  display: flex; align-items: center; justify-content: space-between;
  gap: 12px; flex-wrap: wrap;
  background: linear-gradient(110deg, #0891b2, #0e7490);
  padding: 12px 18px;
  color: #fff;
}
.tnw-editor-title {
  display: inline-flex; align-items: center; gap: 8px;
  font-size: 12px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase;
}
.tnw-editor-actions { display: inline-flex; gap: 8px; flex-wrap: wrap; }
.tnw-editor-btn {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 7px 12px; border-radius: 8px;
  background: rgba(255,255,255,.16); border: 1px solid rgba(255,255,255,.24);
  color: #fff;
  font-size: 12px; font-weight: 700;
  cursor: pointer;
  transition: background .15s ease;
}
.tnw-editor-btn:hover { background: rgba(255,255,255,.26); }
.tnw-toolbar {
  display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
  padding: 8px 14px;
  background: #f8fafc;
  border-bottom: 1px solid #e2e8f0;
}
.tnw-toolbar-sel, .tnw-toolbar-btn {
  height: 30px; min-width: 30px; padding: 0 8px;
  border: 1px solid #e2e8f0; border-radius: 6px;
  background: #fff; color: #475569;
  font-size: 12px; font-weight: 600; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
  transition: background .15s ease, border-color .15s ease, color .15s ease;
}
.tnw-toolbar-btn:hover { background: #f0fdff; border-color: #67e8f9; color: #0891b2; }
.tnw-toolbar-btn.is-on { background: #cffafe; border-color: #0891b2; color: #0c4a6e; box-shadow: inset 0 1px 2px rgba(8,145,178,.18); }
.tnw-toolbar-btn:disabled { opacity: .4; cursor: not-allowed; }
.tnw-toolbar-sep { width: 1px; height: 20px; background: #cbd5e1; }

.tnw-editor-area { position: relative; flex: 1 1 0; min-height: 0; overflow-y: auto; }
.tnw-editor-area { scrollbar-gutter: stable; scrollbar-width: auto; scrollbar-color: #0891b2 #e2f5fa; }
.tnw-editor-area::-webkit-scrollbar { width: 12px; }
.tnw-editor-area::-webkit-scrollbar-track { background: #e2f5fa; border-left: 1px solid rgba(8,145,178,.18); }
.tnw-editor-area::-webkit-scrollbar-thumb { background: #38bdd8; border-radius: 8px; border: 3px solid #e2f5fa; background-clip: content-box; min-height: 40px; }
.tnw-editor-area::-webkit-scrollbar-thumb:hover { background: #0891b2; background-clip: content-box; }
.tnw-editor, .tnw-editor .ProseMirror {
  min-height: 240px;
  padding: 18px 22px;
  background: #fff;
  outline: none;
  font-size: 13.5px; line-height: 1.6; color: #0c4a6e;
}
.tnw-editor .ProseMirror { padding: 0; min-height: 240px; }
.tnw-editor .ProseMirror:focus { outline: none; }
.tnw-editor .ProseMirror p { margin: 0 0 .6em 0; }
.tnw-editor .ProseMirror td, .tnw-editor .ProseMirror th { padding: 6px 8px; vertical-align: top; }
.tnw-editor .ProseMirror p:last-child { margin-bottom: 0; }
.tnw-editor .ProseMirror td > p:last-of-type,
.tnw-editor .ProseMirror th > p:last-of-type { margin-bottom: 0; }
.tnw-editor .ProseMirror h1, .tnw-editor .ProseMirror h2, .tnw-editor .ProseMirror h3 { color: #0c4a6e; font-weight: 800; margin: .4em 0 .4em; line-height: 1.25; }
.tnw-editor .ProseMirror h1 { font-size: 22px; }
.tnw-editor .ProseMirror h2 { font-size: 18px; }
.tnw-editor .ProseMirror h3 { font-size: 15.5px; }
.tnw-editor .ProseMirror ul, .tnw-editor .ProseMirror ol { padding-left: 26px; margin: 0 0 .6em 0; list-style-position: outside; }
.tnw-editor .ProseMirror ul { list-style-type: disc; }
.tnw-editor .ProseMirror ol { list-style-type: decimal; }
.tnw-editor .ProseMirror ul ul { list-style-type: circle; }
.tnw-editor .ProseMirror ol ol { list-style-type: lower-alpha; }
.tnw-editor .ProseMirror li { margin: .15em 0; }
.tnw-editor .ProseMirror li > p { margin: 0; }
.tnw-editor .ProseMirror blockquote { border-left: 3px solid #67e8f9; padding-left: 12px; margin: .4em 0; color: #475569; font-style: italic; }
.tnw-editor .ProseMirror code { background: #f0fdff; padding: 1px 5px; border-radius: 4px; font-family: 'Geist Mono', ui-monospace, monospace; font-size: 12.5px; color: #0e7490; }
.tnw-editor .ProseMirror hr { border: 0; border-top: 1px dashed #94a3b8; margin: 14px 0; }
.tnw-editor .ProseMirror p.is-editor-empty:first-child::before {
  content: attr(data-placeholder);
  color: #94a3b8; pointer-events: none; float: left; height: 0;
}

.tnw-clause-panel {
  position: absolute; top: 0; right: 0; bottom: 0;
  width: min(320px, 70%);
  background: #ffffff;
  border-left: 1px solid rgba(6,182,212,.22);
  box-shadow: -8px 0 24px rgba(15,23,42,.10);
  display: flex; flex-direction: column;
  animation: tnwClauseSlide .22s ease both;
  z-index: 5;
}
@keyframes tnwClauseSlide { from { transform: translateX(12px); opacity: 0 } to { transform: none; opacity: 1 } }
.tnw-clause-panel-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 10px 14px;
  background: linear-gradient(110deg, #0891b2, #0e7490);
  color: #fff;
  font-size: 12px; font-weight: 800; letter-spacing: .04em; text-transform: uppercase;
}
.tnw-clause-close {
  width: 24px; height: 24px; border-radius: 6px; cursor: pointer;
  background: rgba(255,255,255,.16); border: 1px solid rgba(255,255,255,.24); color: #fff;
  display: inline-flex; align-items: center; justify-content: center;
  transition: background .15s ease;
}
.tnw-clause-close:hover { background: rgba(255,255,255,.30); }
.tnw-clause-panel-body { flex: 1; overflow-y: auto; padding: 10px; display: flex; flex-direction: column; gap: 8px; }
.tnw-clause-item {
  display: flex; flex-direction: column; gap: 2px; text-align: left;
  padding: 10px 12px; border-radius: 10px;
  border: 1px solid rgba(6,182,212,.18); background: #f8feff;
  cursor: pointer;
  transition: border-color .15s ease, background .15s ease, transform .15s ease;
}
.tnw-clause-item:hover { border-color: #0891b2; background: #ecfeff; transform: translateY(-1px); }
.tnw-clause-item-title { font-size: 13px; font-weight: 800; color: #0c4a6e; display: inline-flex; align-items: center; gap: 6px; }
.tnw-clause-item-sub { font-size: 11px; color: #0e7490; opacity: .85; }
.tnw-sig-ico {
  width: 22px; height: 22px; border-radius: 6px;
  background: rgba(8,145,178,.10); color: #0891b2;
  display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
}
.tnw-sig-preview {
  margin-top: 8px; padding: 8px 10px;
  background: #ffffff; border: 1px dashed #cbd5e1; border-radius: 8px;
  display: block;
}

.tnw-sig-draw-cta {
  display: flex; align-items: center; gap: 12px;
  padding: 12px 14px; border-radius: 12px;
  background: linear-gradient(110deg, #0891b2 0%, #0e7490 100%);
  color: #fff; border: 0; cursor: pointer; text-align: left;
  box-shadow: 0 6px 18px rgba(8,145,178,.30), inset 0 1px 0 rgba(255,255,255,.15);
  transition: transform .18s ease, box-shadow .22s ease;
}
.tnw-sig-draw-cta:hover { transform: translateY(-1px); box-shadow: 0 10px 24px rgba(8,145,178,.42), inset 0 1px 0 rgba(255,255,255,.22); }
.tnw-sig-draw-ico {
  width: 32px; height: 32px; border-radius: 8px; flex-shrink: 0;
  background: rgba(255,255,255,.18); border: 1px solid rgba(255,255,255,.28);
  display: inline-flex; align-items: center; justify-content: center; color: #fff;
}
.tnw-sig-divider {
  display: flex; align-items: center; gap: 8px;
  margin: 8px 2px 4px;
  font-size: 10.5px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase;
  color: #94a3b8;
}
.tnw-sig-divider::before, .tnw-sig-divider::after { content: ''; flex: 1; height: 1px; background: #e2e8f0; }

.tnw-sigpad-overlay {
  position: fixed; inset: 0; z-index: 300000;
  background: rgba(7,30,50,.72);
  -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px);
  display: flex; align-items: center; justify-content: center; padding: 20px;
  animation: tnwFade .18s ease both;
}
.tnw-sigpad-shell {
  width: 100%; max-width: 640px;
  background: #fff; border-radius: 16px; overflow: hidden;
  border: 1px solid rgba(6,182,212,.22);
  box-shadow: 0 28px 70px rgba(15,23,42,.55), 0 12px 32px rgba(6,182,212,.20);
  display: flex; flex-direction: column;
  animation: tnwSlideUp .22s cubic-bezier(.22,1,.36,1) both;
}
.tnw-sigpad-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 16px 20px;
  background: linear-gradient(110deg, #0c6680 0%, #0891b2 100%);
  color: #fff;
}
.tnw-sigpad-head-ico {
  width: 36px; height: 36px; border-radius: 10px;
  background: rgba(255,255,255,.18); border: 1px solid rgba(255,255,255,.28);
  display: inline-flex; align-items: center; justify-content: center; color: #fff;
}
.tnw-sigpad-title { font-size: 15.5px; font-weight: 800; line-height: 1.2; }
.tnw-sigpad-sub   { font-size: 11.5px; color: rgba(255,255,255,.85); margin-top: 2px; }
.tnw-sigpad-close {
  width: 32px; height: 32px; border-radius: 8px;
  background: rgba(255,255,255,.14); border: 1px solid rgba(255,255,255,.24);
  color: #fff; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
  transition: background .15s ease, transform .15s ease;
}
.tnw-sigpad-close:hover { background: rgba(255,255,255,.28); transform: rotate(90deg); }

.tnw-sigpad-body { padding: 18px 20px; display: flex; flex-direction: column; gap: 14px; background: linear-gradient(180deg, #f0fdff 0%, #ecfeff 100%); }
.tnw-sigpad-canvas-wrap {
  position: relative;
  width: 100%; height: 220px;
  border: 2px dashed rgba(6,182,212,.40);
  border-radius: 12px;
  background:
    linear-gradient(#ffffff, #ffffff) padding-box,
    repeating-linear-gradient(0deg, transparent 0 30px, rgba(15,23,42,.04) 30px 31px);
  overflow: hidden;
}
.tnw-sigpad-canvas {
  width: 100%; height: 100%; display: block;
  touch-action: none; cursor: crosshair;
}
.tnw-sigpad-hint {
  position: absolute; inset: 0;
  display: flex; align-items: center; justify-content: center;
  pointer-events: none;
  color: #94a3b8; font-size: 14px; font-weight: 700; letter-spacing: .04em;
}

.tnw-sigpad-controls {
  display: flex; flex-direction: column; gap: 10px;
  padding: 12px 14px;
  background: #ffffff; border: 1px solid rgba(6,182,212,.20); border-radius: 10px;
}
.tnw-sigpad-ctrl-row { display: flex; align-items: center; gap: 12px; }
.tnw-sigpad-ctrl-label { font-size: 10.5px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: #0e7490; width: 58px; flex-shrink: 0; }
.tnw-sigpad-swatches { display: inline-flex; gap: 6px; }
.tnw-sigpad-swatch {
  width: 22px; height: 22px; border-radius: 50%;
  border: 2px solid #e2e8f0; cursor: pointer; padding: 0;
  transition: border-color .15s ease, transform .15s ease;
}
.tnw-sigpad-swatch:hover { transform: scale(1.08); }
.tnw-sigpad-swatch.is-on { border-color: #0891b2; box-shadow: 0 0 0 2px rgba(8,145,178,.20); }
.tnw-sigpad-range { flex: 1; accent-color: #0891b2; }
.tnw-sigpad-stroke-val { font-family: 'Geist Mono', ui-monospace, monospace; font-size: 12px; color: #0e7490; width: 28px; text-align: right; }
.tnw-sigpad-name {
  flex: 1; padding: 8px 12px;
  border: 1.5px solid rgba(6,182,212,.25); border-radius: 8px;
  font-family: inherit; font-size: 13px; color: #0c4a6e; background: #fff; outline: none;
  transition: border-color .15s ease, box-shadow .15s ease;
}
.tnw-sigpad-name:focus { border-color: #0891b2; box-shadow: 0 0 0 3px rgba(8,145,178,.14); }

.tnw-sigpad-foot {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 14px 20px;
  background: #fff; border-top: 1px solid rgba(6,182,212,.18);
  flex-wrap: wrap;
}
.tnw-sigpad-foot-left, .tnw-sigpad-foot-right { display: inline-flex; gap: 8px; }

[data-bs-theme="dark"] .tnw-sigpad-shell { background: #0f172a; border-color: rgba(6,182,212,.30); }
[data-bs-theme="dark"] .tnw-sigpad-body  { background: linear-gradient(180deg, rgba(8,145,178,.10) 0%, rgba(8,145,178,.04) 100%); }
[data-bs-theme="dark"] .tnw-sigpad-canvas-wrap {
  background:
    linear-gradient(#0b1726, #0b1726) padding-box,
    repeating-linear-gradient(0deg, transparent 0 30px, rgba(255,255,255,.04) 30px 31px);
  border-color: rgba(103,232,249,.45);
}
[data-bs-theme="dark"] .tnw-sigpad-hint { color: #64748b; }
[data-bs-theme="dark"] .tnw-sigpad-controls { background: #0b1726; border-color: rgba(6,182,212,.30); }
[data-bs-theme="dark"] .tnw-sigpad-ctrl-label { color: #67e8f9; }
[data-bs-theme="dark"] .tnw-sigpad-name { background: #1e293b; border-color: rgba(6,182,212,.30); color: #e2e8f0; }
[data-bs-theme="dark"] .tnw-sigpad-name::placeholder { color: #64748b; }
[data-bs-theme="dark"] .tnw-sigpad-stroke-val { color: #67e8f9; }
[data-bs-theme="dark"] .tnw-sigpad-foot { background: #0f172a; border-top-color: rgba(6,182,212,.30); }
[data-bs-theme="dark"] .tnw-sig-divider { color: #64748b; }
[data-bs-theme="dark"] .tnw-sig-divider::before, [data-bs-theme="dark"] .tnw-sig-divider::after { background: rgba(255,255,255,.08); }

.tnw-editor-foot {
  display: flex; align-items: center; justify-content: space-between;
  padding: 10px 18px;
  background: #f0fdff; border-top: 1px solid #e2e8f0;
  font-size: 11.5px;
  gap: 12px; flex-wrap: wrap;
}
.tnw-editor-foot-hint { color: #0e7490; opacity: .85; }

@media (max-height: 840px) {
  .tnw-head { padding: 12px 22px; }
  .tnw-body { padding: 14px 18px; }
  .tnw-step-body { gap: 12px; }
  .tnw-editor-head { padding: 8px 14px; }
  .tnw-editor-foot { padding: 6px 14px; }
  .tnw-foot { padding: 12px 18px; }
  .tnw-editor-area { min-height: 180px; }
}
.tnw-editor-foot-tag {
  background: #fff; border: 1px solid #67e8f9;
  padding: 3px 9px; border-radius: 6px;
  color: #0891b2; font-weight: 700;
  font-family: 'Geist Mono', ui-monospace, monospace; font-size: 11px;
  cursor: pointer;
  transition: background .15s ease, color .15s ease, transform .15s ease;
}
.tnw-editor-foot-tag:hover { background: #cffafe; color: #0c4a6e; transform: translateY(-1px); }

.tnw-foot {
  display: flex; align-items: center; justify-content: space-between;
  background: #fff;
  border-top: 1px solid rgba(6,182,212,.18);
  padding: 14px 22px;
  flex-shrink: 0;
}
.tnw-foot-left, .tnw-foot-right { display: inline-flex; align-items: center; gap: 10px; }
/* 40px / 0 18px / radius 10 / 12.5px-700 — the CLM button spec, shared with
   .clm-btn-save, .clm-add-btn and the Agreement wizard's .agw-btn. */
.tnw-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 7px;
  height: 40px; box-sizing: border-box;
  padding: 0 18px; border-radius: 10px;
  font-family: inherit; font-size: 12.5px; font-weight: 700;
  cursor: pointer;
  transition: transform .18s ease, box-shadow .22s ease, background .18s ease, color .18s ease, border-color .18s ease;
}
.tnw-btn-back, .tnw-btn-cancel {
  background: #fff; color: #475569;
  border: 1px solid #e2e8f0;
}
.tnw-btn-back:hover, .tnw-btn-cancel:hover { border-color: #0891b2; color: #0891b2; background: #f0fdff; transform: translateY(-1px); box-shadow: 0 4px 12px rgba(8,145,178,.16); }
.tnw-btn-primary {
  background: linear-gradient(135deg, #06b6d4 0%, #0891b2 55%, #0e7490 100%);
  color: #fff; border: none;
  box-shadow: 0 4px 14px rgba(8,145,178,.40), inset 0 1px 0 rgba(255,255,255,.18);
}
.tnw-btn-primary:hover:not(:disabled) {
  transform: translateY(-2px);
  box-shadow: 0 10px 26px rgba(8,145,178,.55), inset 0 1px 0 rgba(255,255,255,.22);
}
.tnw-btn:disabled { opacity: .55; cursor: not-allowed; transform: none; box-shadow: none; }

[data-bs-theme="dark"] .tnw-shell { background: #0f172a; border-color: rgba(6,182,212,.22); }
[data-bs-theme="dark"] .tnw-stepper { background: rgba(8,145,178,.06); border-bottom-color: rgba(6,182,212,.22); }
[data-bs-theme="dark"] .tnw-step-num { background: rgba(8,145,178,.16); border-color: rgba(6,182,212,.35); color: #67e8f9; }
[data-bs-theme="dark"] .tnw-step-label { color: #cffafe; }
[data-bs-theme="dark"] .tnw-step-sub { color: #67e8f9; }
[data-bs-theme="dark"] .tnw-step.is-active .tnw-step-label,
[data-bs-theme="dark"] .tnw-step.is-active .tnw-step-sub { color: #fff; }
[data-bs-theme="dark"] .tnw-step-line { background: rgba(255,255,255,.10); }
[data-bs-theme="dark"] .tnw-stepper-bar { background: rgba(255,255,255,.08); }
[data-bs-theme="dark"] .tnw-stepper-label { background: rgba(8,145,178,.16); color: #67e8f9; border-color: rgba(6,182,212,.35); }
[data-bs-theme="dark"] .tnw-body { background: linear-gradient(160deg, rgba(8,145,178,.06) 0%, rgba(8,145,178,.03) 50%, #0f172a 100%); }
[data-bs-theme="dark"] .tnw-label { color: #67e8f9; }
[data-bs-theme="dark"] .tnw-input { background-color: #1e293b; border-color: rgba(6,182,212,.30); color: #e2e8f0; }
[data-bs-theme="dark"] .tnw-step-body .master-select-toggle { background: #1e293b; border-color: rgba(6,182,212,.30); }
[data-bs-theme="dark"] .tnw-input::placeholder { color: #94a3b8; }
[data-bs-theme="dark"] .tnw-hint { color: #67e8f9; }
[data-bs-theme="dark"] .tnw-label-tag { background: #1e293b; border-color: rgba(148,163,184,.25); color: #94a3b8; }
[data-bs-theme="dark"] .tnw-reg-card { background: #1e293b; border-color: rgba(148,163,184,.22); }
[data-bs-theme="dark"] .tnw-reg-title { color: #e2e8f0; }
[data-bs-theme="dark"] .tnw-reg-sub { color: #94a3b8; }
[data-bs-theme="dark"] .tnw-reg-high.is-on { background: rgba(239,68,68,.14); border-color: rgba(248,113,113,.55); }
[data-bs-theme="dark"] .tnw-reg-high.is-on .tnw-reg-title { color: #fca5a5; }
[data-bs-theme="dark"] .tnw-reg-less.is-on { background: rgba(16,185,129,.14); border-color: rgba(110,231,183,.55); }
[data-bs-theme="dark"] .tnw-reg-less.is-on .tnw-reg-title { color: #6ee7b7; }
[data-bs-theme="dark"] .tnw-seg-multi { background: #1e293b; border-color: rgba(6,182,212,.30); }
[data-bs-theme="dark"] .tnw-seg-multi-empty { color: #94a3b8; }
[data-bs-theme="dark"] .tnw-seg-add-chip { background: rgba(8,145,178,.18); border-color: rgba(103,232,249,.45); color: #67e8f9; }
[data-bs-theme="dark"] .tnw-editor-shell { background: #0f172a; border-color: rgba(6,182,212,.22); }
[data-bs-theme="dark"] .tnw-toolbar { background: rgba(8,145,178,.06); border-bottom-color: rgba(6,182,212,.22); }
[data-bs-theme="dark"] .tnw-toolbar-sel, [data-bs-theme="dark"] .tnw-toolbar-btn { background: #1e293b; border-color: rgba(6,182,212,.22); color: #cbd5e1; }
[data-bs-theme="dark"] .tnw-toolbar-sel { color-scheme: dark; }
[data-bs-theme="dark"] .tnw-toolbar-sel option { background: #1e293b; color: #cbd5e1; }
[data-bs-theme="dark"] .tnw-toolbar-btn:hover { background: rgba(8,145,178,.14); color: #67e8f9; border-color: rgba(103,232,249,.45); }
[data-bs-theme="dark"] .tnw-toolbar-sep { background: rgba(255,255,255,.10); }
[data-bs-theme="dark"] .tnw-editor, [data-bs-theme="dark"] .tnw-editor .ProseMirror { background: #0f172a; color: #e2e8f0; }
[data-bs-theme="dark"] .tnw-editor-area { scrollbar-color: #22d3ee rgba(8,145,178,.16); }
[data-bs-theme="dark"] .tnw-editor-area::-webkit-scrollbar-track { background: rgba(8,145,178,.16); border-left-color: rgba(34,211,238,.24); }
[data-bs-theme="dark"] .tnw-editor-area::-webkit-scrollbar-thumb { background: #22d3ee; border-color: transparent; }
[data-bs-theme="dark"] .tnw-editor-area::-webkit-scrollbar-thumb:hover { background: #67e8f9; }
[data-bs-theme="dark"] .tnw-editor .ProseMirror h1, [data-bs-theme="dark"] .tnw-editor .ProseMirror h2, [data-bs-theme="dark"] .tnw-editor .ProseMirror h3 { color: #cffafe; }
[data-bs-theme="dark"] .tnw-editor .ProseMirror blockquote { border-left-color: rgba(103,232,249,.55); color: #cbd5e1; }
[data-bs-theme="dark"] .tnw-editor .ProseMirror code { background: rgba(8,145,178,.20); color: #cffafe; }
[data-bs-theme="dark"] .tnw-editor .ProseMirror p.is-editor-empty:first-child::before { color: #64748b; }
[data-bs-theme="dark"] .tnw-toolbar-btn.is-on { background: rgba(8,145,178,.30); border-color: rgba(103,232,249,.55); color: #cffafe; box-shadow: inset 0 1px 2px rgba(0,0,0,.25); }
[data-bs-theme="dark"] .tnw-clause-panel { background: #0f172a; border-left-color: rgba(6,182,212,.30); box-shadow: -8px 0 24px rgba(0,0,0,.45); }
[data-bs-theme="dark"] .tnw-clause-item { background: rgba(8,145,178,.08); border-color: rgba(6,182,212,.22); }
[data-bs-theme="dark"] .tnw-clause-item:hover { background: rgba(8,145,178,.18); border-color: #67e8f9; }
[data-bs-theme="dark"] .tnw-clause-item-title { color: #cffafe; }
[data-bs-theme="dark"] .tnw-clause-item-sub { color: #67e8f9; }
[data-bs-theme="dark"] .tnw-sig-ico { background: rgba(8,145,178,.22); color: #67e8f9; }
[data-bs-theme="dark"] .tnw-sig-preview { background: rgba(15,23,42,.55); border-color: rgba(148,163,184,.30); }
[data-bs-theme="dark"] .tnw-editor-foot { background: rgba(8,145,178,.10); border-top-color: rgba(6,182,212,.22); }
[data-bs-theme="dark"] .tnw-editor-foot-hint { color: #67e8f9; }
[data-bs-theme="dark"] .tnw-editor-foot-tag { background: rgba(8,145,178,.18); color: #cffafe; border-color: rgba(6,182,212,.35); }
[data-bs-theme="dark"] .tnw-editor-foot-tag:hover { background: rgba(8,145,178,.32); color: #f0fdff; }
[data-bs-theme="dark"] .tnw-foot { background: #0f172a; border-top-color: rgba(6,182,212,.22); }
[data-bs-theme="dark"] .tnw-btn-back, [data-bs-theme="dark"] .tnw-btn-cancel { background: rgba(255,255,255,.04); color: #cbd5e1; border-color: rgba(6,182,212,.22); }
[data-bs-theme="dark"] .tnw-btn-back:hover, [data-bs-theme="dark"] .tnw-btn-cancel:hover { background: rgba(8,145,178,.14); color: #67e8f9; border-color: rgba(103,232,249,.45); }

.master-select-menu.dropdown-menu { z-index: 250000 !important; }

@media (max-width: 900px) {
  .tnw-overlay { padding: 16px; }
  .tnw-shell { max-height: calc(100vh - 32px); }
  .tnw-head { flex-direction: column; align-items: stretch; }
  .tnw-head-right { align-self: flex-start; }
  .tnw-stepper-row { width: 100%; }
  .tnw-step-line { display: none; }
  .tnw-grid-2 { grid-template-columns: minmax(0,1fr); }
}
@media (max-width: 640px) {
  .tnw-overlay { padding: 8px; }
  .tnw-step { padding: 8px 10px; gap: 8px; }
  .tnw-step-num { width: 30px; height: 30px; font-size: 12px; }
  .tnw-step-label { font-size: 12px; }
  .tnw-step-sub { font-size: 10.5px; }
  .tnw-body, .tnw-foot, .tnw-stepper, .tnw-head { padding: 14px 16px; }
  .tnw-foot { flex-direction: column-reverse; align-items: stretch; gap: 8px; }
  .tnw-foot-left, .tnw-foot-right { width: 100%; justify-content: stretch; }
  .tnw-btn { flex: 1; justify-content: center; }
  /* The regulatory pair kept its two columns down to the smallest screen —
     measured 164px each at 390px, which is a heading plus two lines of
     explanation in a box narrower than a thumb. */
  .tnw-reg-grid { grid-template-columns: minmax(0,1fr); }
}
`;
