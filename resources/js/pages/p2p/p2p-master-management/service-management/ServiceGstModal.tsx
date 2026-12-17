import { useEffect, useMemo, useState } from 'react';
import { createGstRate, deleteGstRate, fetchGstRates, type GstMasterRow } from '../masterDataApi';
import { useToast } from '../../../../contexts/ToastContext';
import {
  MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupAction, MasterPopupTable, MasterPopupEmpty,
  MasterField, MasterInput, MasterGstPicker, MkSr, MkPill, MkActions, MkAction, MkClip, MasterIcon,
} from '../../../../components/master-kit';
import { SVC_ICONS } from './serviceIcons';

export interface GstRate { id: string; pct: number; label: string }

const toRate = (r: GstMasterRow): GstRate | null => {
  const n = parseFloat(String(r.percentage ?? ''));
  if (!Number.isFinite(n)) return null;
  const pct = Number(n.toFixed(2));
  return { id: String(r.id), pct, label: `${pct}%` };
};

let rateCache: GstRate[] | null = null;

const errMsg = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message || fallback;

export default function ServiceGstModal({
  value, serviceName, code, onMap, onRemoved, onClose,
}: {
  value?: string;
  /** Shown in the subtitle ("<name> — select the GST percentage …"). */
  serviceName?: string;
  /** Service code, shown after the title when editing (e.g. "Map GST (%) · SVC-067"). */
  code?: string;
  onMap: (rate: GstRate) => void;
  onRemoved: (id: string) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const [rates, setRates] = useState<GstRate[]>(rateCache ?? []);
  const [loading, setLoading] = useState(!rateCache);
  const [pick, setPick] = useState(value ?? '');
  const [masterOpen, setMasterOpen] = useState(false);
  const [newRate, setNewRate] = useState('');
  const [busy, setBusy] = useState<false | string>(false);   // 'add', or the id of the rate being removed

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

  const sync = (next: GstRate[]) => { rateCache = next; setRates(next); };

  const addRate = async () => {
    const raw = newRate.trim();
    const num = Number(raw);
    if (!raw || isNaN(num) || num < 0 || num > 100) {
      toast.error('Invalid rate', 'Enter a GST % between 0 and 100');
      return;
    }
    if (rates.some(r => r.pct === Number(num.toFixed(2)))) {
      toast.error('Duplicate rate', `${num}% already exists`);
      return;
    }
    setBusy('add');
    try {
      const added = toRate(await createGstRate(num));
      if (added) {
        sync([...rates, added]);
        setPick(added.id);
      }
      setNewRate('');
      toast.success('Rate added', `${num}% added to the GST master`);
    } catch (e: unknown) {
      toast.error('Failed', errMsg(e, 'Could not add the GST rate.'));
    } finally {
      setBusy(false);
    }
  };

  const removeRate = async (id: string) => {
    setBusy(id);
    try {
      await deleteGstRate(id);
      sync(rates.filter(r => r.id !== id));
      if (pick === id) setPick('');
      onRemoved(id);
      toast.success('Rate removed', 'GST rate removed from the master');
    } catch (e: unknown) {
      toast.error('Failed', errMsg(e, 'Could not remove the GST rate.'));
    } finally {
      setBusy(false);
    }
  };

  const mapRate = () => {
    const rate = rates.find(r => r.id === pick);
    if (!rate) return;
    onMap(rate);
    toast.success('GST mapped', `GST ${rate.label} is mapped to this service.`);
    onClose();
  };

  /* Map GST with the GST (%) Master over it; Escape closes the top one only. */
  return (
    <>
      <MasterPopup size="form" width={560} icon={SVC_ICONS.pct} title={`Map GST (%)${code ? ` · ${code}` : ''}`}
        sub={serviceName
          ? <><MkClip text={serviceName} max={30} /> — select the GST percentage to map for this service.</>
          : 'Select the GST percentage to map for this service.'}
        onClose={() => { if (!masterOpen) onClose(); }}
        footer={<>
          <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
          <MasterPopupButton primary disabled={!pick} onClick={mapRate}>{MasterIcon.check()}Map GST</MasterPopupButton>
        </>}>
        <MasterPopupCard icon={SVC_ICONS.pct} title="GST Details"
          actions={mapped ? <MkPill tone="teal" dot>Mapped · {mapped.label}</MkPill> : undefined}>
          <MasterField label="GST %" required onAdd={() => setMasterOpen(true)}>
            <MasterGstPicker value={pick} onChange={setPick} rates={sorted} loading={loading} />
          </MasterField>
        </MasterPopupCard>
      </MasterPopup>

      {masterOpen && (
        <MasterPopup size="form" width={560} zIndex={1120} icon={SVC_ICONS.pct} title="GST (%) Master" busy={!!busy}
          sub="Manage the GST percentage values available across products and services"
          onClose={() => setMasterOpen(false)}
          footer={<MasterPopupButton primary onClick={() => setMasterOpen(false)} disabled={!!busy}><span className="svf-btn-chev is-back">{MasterIcon.chevronDown(10, 2.8)}</span>Back to Map GST</MasterPopupButton>}>
          <MasterPopupCard icon={SVC_ICONS.pct} title="GST Rates" count={rates.length}
            actions={<>
              <MasterInput className="svm-gst-new" type="number" min="0" max="100" step="0.5" placeholder="e.g. 18"
                value={newRate} onChange={e => setNewRate(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void addRate(); }} />
              <MasterPopupAction busy={busy === 'add'} disabled={!!busy} onClick={() => { void addRate(); }}>{MasterIcon.plus(13, 2.6)}Add Rate</MasterPopupAction>
            </>}>
            {loading ? (
              <MasterPopupEmpty>Loading GST rates…</MasterPopupEmpty>
            ) : rates.length === 0 ? (
              <MasterPopupEmpty>No GST rates yet. Add one above.</MasterPopupEmpty>
            ) : (
              <MasterPopupTable maxRows={6}
                head={['Sr. No', 'GST Rate', 'Action']}
                rows={sorted.map((r, i) => [
                  <MkSr key="sr" n={i + 1} pad />,
                  <MkPill key="rate" tone="teal">{r.label}</MkPill>,
                  <MkActions key="act">
                    <MkAction soft icon={MasterIcon.trash()} label="Remove rate" busy={busy === r.id} disabled={!!busy} onClick={() => { void removeRate(r.id); }} />
                  </MkActions>,
                ])} />
            )}
          </MasterPopupCard>
        </MasterPopup>
      )}
    </>
  );
}
