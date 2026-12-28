import { useId, useState, type ReactNode } from 'react';
import { useToast } from '../../../contexts/ToastContext';
import {
  MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote, MasterFormGrid, MasterField, MasterInput, MasterTextarea, MasterAutoInput, MasterIcon,
} from '../../../components/master-kit';
import { ClmCharCount, ClmKitFormStyles } from '../shared/clmKitForm';
import type { DraftKey } from './clmLibraryList';

export type TdTypeRow = { id: number; code: string; name: string; description?: string | null };
export type ClmTypeForm = { name: string; description?: string };

const typeIcon = (strokeWidth: number) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="12" y1="12" x2="12" y2="18" /><line x1="9" y1="15" x2="15" y2="15" />
  </svg>
);
const agreementIcon = (strokeWidth: number) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><path d="M8 13h8" /><path d="M8 17h5" /><path d="M15 17.5l1.2 1.2 2.3-2.4" />
  </svg>
);

const NAME_MAX = 100;
const DESC_MAX = 255;

type TypeKind = {
  noun: string;
  icon: ReactNode;
  cardIcon?: ReactNode;
  addSub: string;
  editSub: string;
  card: string;
  cardSub: string;
  idLabel: string;
  nameLabel: string;
  namePh: string;
  nameMin: number;
  save: string;
  desc: boolean;
};
const TYPE_KINDS: Record<DraftKey, TypeKind> = {
  trade: {
    noun: 'Trade Document Type', icon: typeIcon(2), cardIcon: typeIcon(2.2),
    addSub: 'Define a trade document type used when drafting shipment & contract papers',
    editSub: 'Define a trade document type used when drafting shipment & contract papers',
    card: 'Trade Document Type Details', cardSub: 'ID is generated automatically — name the document type',
    idLabel: 'Trade Document Type ID', nameLabel: 'Type', namePh: 'e.g. Commercial Invoice, Bill of Lading', nameMin: 1,
    save: 'Type', desc: false,
  },
  agreement: {
    noun: 'Agreement Type', icon: agreementIcon(2), cardIcon: agreementIcon(2.2),
    addSub: 'Define an agreement type used when drafting contracts with customers and suppliers',
    editSub: 'Update the agreement type name or description',
    card: 'Agreement Type Details', cardSub: 'Code is generated automatically — name and describe the agreement type',
    idLabel: 'Agreement Type Code', nameLabel: 'Agreement Type', namePh: 'e.g. Sales Agreement, Service Agreement', nameMin: 3,
    save: 'Agreement Type', desc: true,
  },
};

export const capitalizeFirst = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

export const TD_NAMES_URL = '/clm/trade-doc-names';
export const TD_LIBRARY_URL = '/clm/trade-doc-library';

export const nextSeqCode = (codes: string[], prefix: string) => {
  const re = new RegExp(`^${prefix}-(\\d+)$`, 'i');
  const max = codes.reduce((m, c) => { const x = re.exec(c); return x ? Math.max(m, parseInt(x[1], 10)) : m; }, 0);
  return `${prefix}-${String(max + 1).padStart(3, '0')}`;
};

export const nextTypeCode = (names: TdTypeRow[]) => nextSeqCode(names.map(n => n.code), 'TDN');
export const tdShownCode = (code: string) => code.replace(/^TDL-/i, 'TD-');
export const tdStoredSearch = (q: string) => q.replace(/\bTD(?=-\d|\d|-$)/gi, 'TDL');
export const agShownCode = (code: string) => code.replace(/^A-(?=\d)/i, 'AG-');
export const agStoredSearch = (q: string) => q.replace(/\bAG(?=-\d|\d|-$)/gi, 'A');

export default function ClmDocTypeModal({ kind: kindKey = 'trade', existing, code, names, onClose, onSave }: {
  kind?: DraftKey;
  existing: TdTypeRow | null;
  code: string;
  names: TdTypeRow[];
  onClose: () => void;
  onSave: (form: ClmTypeForm) => Promise<void>;
}) {
  const toast = useToast();
  const kind = TYPE_KINDS[kindKey];
  const nounLc = kind.noun.toLowerCase();
  const article = /^[aeiou]/i.test(kind.noun) ? 'an' : 'a';
  const [name, setName] = useState(existing?.name ?? '');
  const [desc, setDesc] = useState(existing?.description ?? '');
  const [errs, setErrs] = useState<{ name?: string; desc?: string }>({});
  const [saving, setSaving] = useState(false);
  const descId = useId();

  const save = async () => {
    const value = name.trim().replace(/\s+/g, ' ');
    const text = desc.trim().replace(/\s+/g, ' ');
    const next: { name?: string; desc?: string } = {};
    if (!value) next.name = `Enter ${article} ${nounLc}`;
    // Starts with a letter (numbers may follow): "123" or "2024 Supply" is not a name.
    else if (!/^[A-Za-z]/.test(value)) next.name = `${kind.noun} must start with a letter`;
    else if (value.length < kind.nameMin) next.name = `${kind.noun} must be at least ${kind.nameMin} characters`;
    else if (names.some(n => n.id !== existing?.id && n.name.trim().toLowerCase() === value.toLowerCase())) next.name = `This ${nounLc} already exists`;
    if (kind.desc && !text) next.desc = 'Enter a description';
    setErrs(next);
    if (next.name || next.desc) return;
    if (existing && value === existing.name && (!kind.desc || text === (existing.description ?? '').trim())) {
      toast.info('Nothing changed', `Update a field to save the ${nounLc}`);
      return;
    }
    setSaving(true);
    try {
      await onSave(kind.desc ? { name: value, description: text } : { name: value });
    } catch (e: any) {
      const apiErrs = e?.response?.data?.errors;
      const nameErr = apiErrs?.name?.[0];
      const descErr = apiErrs?.description?.[0];
      if (nameErr || descErr) setErrs({ name: nameErr, desc: descErr });
      else if (e?.response?.data?.message) setErrs({ name: e.response.data.message });
      else toast.error('Save failed', `Could not save the ${nounLc}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <MasterPopup size="form" width={760} icon={kind.icon}
      title={existing ? `Edit ${kind.noun} · ${code}` : `Add ${kind.noun}`}
      sub={existing ? kind.editSub : kind.addSub}
      busy={saving}
      onClose={onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Fields marked AUTO are generated and locked</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={saving} onClick={() => void save()}>{MasterIcon.check(14, 2.6)}{existing ? 'Update' : 'Save'} {kind.save}</MasterPopupButton>
      </>}>
      {kind.desc && <ClmKitFormStyles />}
      <MasterPopupCard icon={kind.cardIcon ?? kind.icon} title={kind.card} sub={kind.cardSub}>
        <MasterFormGrid cols={2}>
          <MasterField label={kind.idLabel}>
            <MasterAutoInput value={code} label={kind.idLabel} />
          </MasterField>
          <MasterField label={kind.nameLabel} required error={errs.name}>
            <MasterInput autoFocus={!existing} maxLength={NAME_MAX} value={name} placeholder={kind.namePh}
              onChange={e => { setName(capitalizeFirst(e.target.value)); setErrs(p => ({ ...p, name: undefined })); }}
              onKeyDown={e => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                if (kind.desc) document.getElementById(descId)?.focus();
                else void save();
              }} />
          </MasterField>
          {kind.desc && (
            <MasterField label="Description" required error={errs.desc} className="mk-span-full"
              extra={<ClmCharCount len={desc.length} max={DESC_MAX} />}>
              <MasterTextarea id={descId} maxLength={DESC_MAX} value={desc} placeholder={`Short description of when this ${nounLc} is used`}
                onChange={e => { setDesc(e.target.value); setErrs(p => ({ ...p, desc: undefined })); }} />
            </MasterField>
          )}
        </MasterFormGrid>
      </MasterPopupCard>
    </MasterPopup>
  );
}
