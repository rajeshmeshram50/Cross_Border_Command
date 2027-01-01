import { Suspense, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { fetchGstRates, type GstMasterRow } from '../masterDataApi';
import { useToast } from '../../../../contexts/ToastContext';
import {
  MasterPopup, MasterPopupButton, MasterPopupCard, MasterField, MasterGstPicker, MasterFormWait, MkPill, MkClip, MasterIcon,
} from '../../../../components/master-kit';
import { lazyPage } from '../../../../utils/lazyPage';
import { SVC_ICONS } from './serviceIcons';

const MasterQuickAddForm = lazyPage(() => import('../../../master/MasterPage').then(m => ({ default: m.MasterQuickAddForm })));

interface GstRate { id: string; pct: number; label: string }

const toRate = (r: GstMasterRow): GstRate | null => {
  const n = parseFloat(String(r.percentage ?? ''));
  if (!Number.isFinite(n)) return null;
  const pct = Number(n.toFixed(2));
  return { id: String(r.id), pct, label: `${pct}%` };
};

let rateCache: GstRate[] | null = null;

export default function ServiceGstModal({
  value, serviceName, code, onMap, onClose,
}: {
  value?: string;
  serviceName?: string;
  code?: string;
  onMap: (rate: GstRate) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const [rates, setRates] = useState<GstRate[]>(rateCache ?? []);
  const [loading, setLoading] = useState(!rateCache);
  const [pick, setPick] = useState(value ?? '');
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    let live = true;
    fetchGstRates()
      .then(rows => {
        const list = rows
          .filter(r => !r.status || String(r.status).toLowerCase() === 'active')
          .map(toRate)
          .filter((r): r is GstRate => r !== null);
        rateCache = list;
        if (live) setRates(list);
      })
      .catch(() => { if (live) toast.error('Could not load GST rates', 'Please try again.'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [toast]);

  const sorted = useMemo(() => [...rates].sort((a, b) => a.pct - b.pct), [rates]);

  const mapped = value ? rates.find(r => r.id === value) ?? null : null;

  const rateAdded = (row: Record<string, unknown>) => {
    setAdding(false);
    if (row.status != null && String(row.status).toLowerCase() !== 'active') {
      toast.info('Saved as Inactive', 'Only Active GST rates appear in this dropdown.');
      return;
    }
    const added = toRate(row as GstMasterRow);
    if (!added) return;
    rateCache = [...rates.filter(r => r.id !== added.id), added];
    setRates(rateCache);
    setPick(added.id);
  };

  const mapRate = () => {
    const rate = rates.find(r => r.id === pick);
    if (!rate) return;
    onMap(rate);
    toast.success('GST mapped', `GST ${rate.label} is mapped to this service.`);
    onClose();
  };

  return (
    <>
      <MasterPopup size="form" width={560} icon={SVC_ICONS.pct} title={`Map GST (%)${code ? ` · ${code}` : ''}`}
        sub={serviceName
          ? <><MkClip text={serviceName} max={30} /> — select the GST percentage to map for this service.</>
          : 'Select the GST percentage to map for this service.'}
        onClose={() => { if (!adding) onClose(); }}
        footer={<>
          <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
          <MasterPopupButton primary disabled={!pick} onClick={mapRate}>{MasterIcon.check()}Map GST</MasterPopupButton>
        </>}>
        <MasterPopupCard icon={SVC_ICONS.pct} title="GST Details"
          actions={mapped ? <MkPill tone="teal" dot>Mapped · {mapped.label}</MkPill> : undefined}>
          <MasterField label="GST %" required onAdd={() => setAdding(true)} addTitle="Add a new GST %">
            <MasterGstPicker value={pick} onChange={setPick} rates={sorted} loading={loading} />
          </MasterField>
        </MasterPopupCard>
      </MasterPopup>

      {adding && createPortal((
        <Suspense fallback={<MasterFormWait />}>
          <MasterQuickAddForm slug="gst_percentage" onClose={() => setAdding(false)} onSaved={rateAdded} />
        </Suspense>
      ), document.body)}
    </>
  );
}
