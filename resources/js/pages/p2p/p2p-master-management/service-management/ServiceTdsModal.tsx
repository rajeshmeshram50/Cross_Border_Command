import { useMemo, useState } from 'react';
import { useToast } from '../../../../contexts/ToastContext';
import {
  MasterPopup, MasterPopupButton, MasterPopupCard, MasterFormGrid, MasterField, MasterSelectField, MasterFieldNote, MkPill,
} from '../../../../components/master-kit';
import { SVC_ICONS } from './serviceIcons';

export const TDS_SECTIONS: { sec: string; name: string; rates: number[]; note: string }[] = [
  { sec: '194C', name: 'Payment to Contractors', rates: [1, 2], note: '1% Individual / HUF · 2% Others' },
  { sec: '194J', name: 'Fees for Professional / Technical Services', rates: [2, 10], note: '2% Technical services · 10% Professional fees' },
  { sec: '194I', name: 'Rent', rates: [2, 10], note: '2% Plant & machinery · 10% Land, building & furniture' },
  { sec: '194H', name: 'Commission or Brokerage', rates: [2], note: '2%' },
  { sec: '194Q', name: 'Purchase of Goods', rates: [0.1], note: '0.1% above ₹50 lakh' },
  { sec: '195', name: 'Payment to Non-Residents', rates: [10, 20], note: 'As per DTAA / Income Tax Act' },
];
const ALL_RATES = [0.1, 1, 2, 5, 10, 20];

export default function ServiceTdsModal({
  serviceName, code, section, pct, onMap, onClear, onClose,
}: {
  serviceName?: string;
  code?: string;
  section?: string;
  pct?: number;
  onMap: (section: string | undefined, pct: number) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const [sec, setSec] = useState(section ?? '');
  const [rate, setRate] = useState(pct != null ? String(pct) : '');
  const [rateErr, setRateErr] = useState(false);
  const mapped = pct != null;
  const def = TDS_SECTIONS.find(t => t.sec === sec);

  const secOptions = useMemo(() => TDS_SECTIONS.map(t => ({ value: t.sec, label: t.name, code: `Sec ${t.sec}` })), []);
  const rateOptions = useMemo(() => {
    const list = def ? [...def.rates] : [...ALL_RATES];
    const cur = rate === '' ? NaN : Number(rate);
    if (Number.isFinite(cur) && !list.includes(cur)) list.push(cur);
    return list.sort((a, b) => a - b).map(r => ({ value: String(r), label: `${r}%` }));
  }, [def, rate]);

  const pickSection = (v: string) => {
    setSec(v);
    const d = TDS_SECTIONS.find(t => t.sec === v);
    setRate(d ? (d.rates.length === 1 ? String(d.rates[0]) : (d.rates.includes(Number(rate)) ? rate : '')) : rate);
    setRateErr(false);
  };

  const map = () => {
    if (rate === '') { setRateErr(true); return; }
    const n = Number(rate);
    onMap(sec || undefined, n);
    toast.success('TDS mapped', `TDS ${n}%${sec ? ` (Sec ${sec})` : ''} mapped to this service.`);
    onClose();
  };
  const clear = () => {
    onClear();
    toast.success('TDS removed', 'TDS removed from this service.');
    onClose();
  };

  /* Kit form popup (Escape, scroll lock, header, footer from MasterPopup). */
  return (
    <MasterPopup size="form" width={640} icon={SVC_ICONS.tdsDoc} title={`Map TDS (%)${code ? ` · ${code}` : ''}`}
      sub={`${serviceName ? `${serviceName} — map` : 'Map'} the TDS to deduct on payments for this service. Optional.`}
      onClose={onClose}
      footerStart={mapped ? (
        <MasterPopupButton onClick={clear}>{SVC_ICONS.trash}Remove TDS</MasterPopupButton>
      ) : undefined}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary onClick={map}>{SVC_ICONS.check}Map TDS</MasterPopupButton>
      </>}>
      <MasterPopupCard icon={SVC_ICONS.tdsDoc} title="TDS Mapping"
        actions={mapped ? <MkPill tone="teal" dot>Mapped · {section ? `Sec ${section} · ` : ''}{pct}%</MkPill> : undefined}>
        <MasterFormGrid cols={2}>
          <MasterField label="TDS Section" hint="Optional">
            <MasterSelectField value={sec} onChange={pickSection} options={secOptions} allowDeselect
              placeholder="Select TDS Section" searchPlaceholder="Search section or name" />
          </MasterField>
          <MasterField label="TDS %" required error={rateErr ? 'Select a TDS %' : undefined}>
            <MasterSelectField value={rate} onChange={v => { setRate(v); setRateErr(false); }} options={rateOptions}
              placeholder="Select TDS %" invalid={rateErr} searchable={false} />
          </MasterField>
        </MasterFormGrid>
        <MasterFieldNote>
          {def ? <><b>Sec {def.sec}</b>&nbsp;· {def.note}</> : 'TDS is optional. Pick a section to see its standard rates, or choose a TDS % directly.'}
        </MasterFieldNote>
      </MasterPopupCard>
    </MasterPopup>
  );
}
