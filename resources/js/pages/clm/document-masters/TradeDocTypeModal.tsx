import { useState } from 'react';
import { useToast } from '../../../contexts/ToastContext';
import {
  MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote, MasterFormGrid, MasterField, MasterInput, MasterAutoInput, MasterIcon,
} from '../../../components/master-kit';

export type TdTypeRow = { id: number; code: string; name: string };

const TYPE_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="13" y2="17" />
  </svg>
);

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

export default function TradeDocTypeModal({ existing, code, names, onClose, onSave }: {
  existing: TdTypeRow | null;
  code: string;
  names: TdTypeRow[];
  onClose: () => void;
  onSave: (name: string) => Promise<void>;
}) {
  const toast = useToast();
  const [name, setName] = useState(existing?.name ?? '');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const value = name.trim().replace(/\s+/g, ' ');
    if (!value) { setErr('Enter a trade document type'); return; }
    if (names.some(n => n.id !== existing?.id && n.name.trim().toLowerCase() === value.toLowerCase())) {
      setErr('This trade document type already exists');
      return;
    }
    if (existing && value === existing.name) { toast.info('Nothing changed', 'Update the type to save it'); return; }
    setSaving(true);
    try {
      await onSave(value);
    } catch (e: any) {
      const apiErr = e?.response?.data?.errors?.name?.[0] ?? e?.response?.data?.message;
      if (apiErr) setErr(apiErr);
      else toast.error('Save failed', 'Could not save the trade document type');
    } finally {
      setSaving(false);
    }
  };

  return (
    <MasterPopup size="form" width={760} icon={TYPE_ICON}
      title={existing ? `Edit Trade Document Type · ${code}` : 'Add Trade Document Type'}
      sub="Define a trade document type used when drafting shipment & contract papers"
      busy={saving}
      onClose={onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Fields marked AUTO are generated and locked</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={saving} onClick={() => void save()}>{MasterIcon.check()}{existing ? 'Update Type' : 'Save Type'}</MasterPopupButton>
      </>}>
      <MasterPopupCard icon={TYPE_ICON} title="Trade Document Type Details" sub="ID is generated automatically — name the document type">
        <MasterFormGrid cols={2}>
          <MasterField label="Trade Document Type ID">
            <MasterAutoInput value={code} label="Trade Document Type ID" />
          </MasterField>
          <MasterField label="Type" required error={err}>
            <MasterInput autoFocus maxLength={100} value={name} placeholder="e.g. Commercial Invoice, Bill of Lading"
              onChange={e => { setName(capitalizeFirst(e.target.value)); setErr(''); }}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void save(); } }} />
          </MasterField>
        </MasterFormGrid>
      </MasterPopupCard>
    </MasterPopup>
  );
}
