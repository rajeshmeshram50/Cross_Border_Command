import { useEffect, useMemo, useRef, useState } from 'react';
import {
  MasterFormOverlay, MasterFormBox, MasterFormBody, MasterPopupHeader, MasterPopupFooter, MasterPopupCard, MasterPopupNote,
  MasterPopupButton, MasterFormGrid, MasterField, MasterFieldNote, MasterSelectField, MasterTextarea, MasterPicker, MasterStages, MasterIcon, MkPill,
  MasterPrevSummary, MasterPrevStage, MasterPrevGroup, MasterPrevCell,
  type MasterPickOption, type MasterStageItem,
} from '../../../components/master-kit';
import { ClmKitFormStyles, ClmAutoCode } from '../shared/clmKitForm';
import api from '../../../api';
import { useToast } from '../../../contexts/ToastContext';
import { useSelectionLock } from '../../../hooks/useSelectionLock';
import { useScrollLock } from '../../../hooks/useScrollLock';
import { SegmentModal, nextSegmentCode, type SegmentForm, type SaveResult } from '../compliance/ClmSegmentPage';
import '../shared/clm-wizard.css';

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

const isNoteDocName = (name: string) => /\b(debit|credit)\s+note\b/i.test(name);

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

  const [quickAddSegmentOpen, setQuickAddSegmentOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStep(1);
    setErrors({});
    setSaving(false);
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
                      menuClassName="clm-tick-menu tnw-sel-menu"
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
                      menuClassName="tnw-pick-menu"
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
                        menuClassName="clm-tick-menu tnw-sel-menu"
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
                        menuClassName="tnw-pick-menu"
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
          {step === 1 && <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>}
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
.tnw-kit .mk-f__label { height: 18px; flex-wrap: nowrap; }
.tnw-kit .mk-pick__trig { min-height: 42px; border-width: 1.5px; }
:root:not([data-bs-theme="dark"]) .tnw-kit .mk-pick__trig:not(.is-open):not(:hover):not(:disabled) { border-color: #dfeaf0; background: #fbfdfe; box-shadow: inset 0 1px 2px rgba(15, 23, 42, .04); }
.tnw-kit :is(.mk-pick__one > b, .mk-auto__in, .mk-select .master-select-value-text) { font-weight: 600; }
.tnw-kit .mk-pick__one > b { color: var(--vz-heading-color, var(--vz-body-color)); }
.tnw-pick-menu .mk-pick__t > b { font-weight: 600; }
.master-select-menu.mk-select-menu.tnw-sel-menu .master-select-item.master-select-item { font-size: 12px !important; font-weight: 600; color: #0c2c3a !important; }
[data-bs-theme="dark"] .master-select-menu.mk-select-menu.tnw-sel-menu .master-select-item.master-select-item { color: #e2e8f0 !important; }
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

const TNW_CSS = `
.tnw-err { font-size: 11px; color: #ef4444; font-weight: 600; }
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
.tnw-importing__t { font-size: 13px; font-weight: 800; letter-spacing: -.2px; color: #0e7490; }
.tnw-importing__s { font-size: 11px; font-weight: 500; color: #64748b; }
[data-bs-theme="dark"] .tnw-importing { background: rgba(7, 30, 50, .86); }
[data-bs-theme="dark"] .tnw-importing__t { color: #67e8f9; }
[data-bs-theme="dark"] .tnw-importing__s { color: #94a3b8; }
@keyframes tnwSpin { to { transform: rotate(360deg); } }
`;
