import { useEffect, useState } from 'react';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import { formatDmy } from '../../../../utils/formatDmy';
import { Shimmer } from '../../../../components/ui/Shimmer';
import { MasterCheck, MasterIcon as I, MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote } from '../../../../components/master-kit';
import { whatsAppIcon } from '../leadMeta';
import '../salesOpportunities.css';

type Status = 'connected' | 'pending' | 'not_connected' | 'opted_out';

type LogRow = { action: string | null; description: string | null; actor: string | null; at: string | null };
const CONFIRMED = /to Connected( · |$)/;

type Props = {
  open: boolean;
  leadId: number | null;
  oppId?: string;
  company?: string;
  currentStatus: Status | null;
  currentReason: string | null;
  currentScreenshot: string | null;
  onClose: () => void;
  onSaved: () => void;
};


export default function WhatsAppStatusModal({ open, leadId, oppId, company, currentStatus, currentReason, currentScreenshot, onClose, onSaved }: Props) {
  const toast = useToast();
  const [ticked, setTicked] = useState(false);
  const [saving, setSaving] = useState(false);
  const done = currentStatus === 'connected';

  const [confirmed, setConfirmed] = useState<{ by: string; on: string } | null | undefined>(undefined);

  useEffect(() => { if (open) setTicked(false); }, [open, leadId]);
  useEffect(() => {
    if (!open || !done || !leadId) return;
    let live = true;
    setConfirmed(undefined);
    api.get<{ data?: LogRow[] }>(`/sales/leads/${leadId}/activity`)
      .then(({ data }) => {
        if (!live) return;
        const last = (data.data ?? []).filter(r => r.action === 'whatsapp_status_changed' && r.at && CONFIRMED.test(r.description ?? ''))
          .sort((a, b) => Date.parse(b.at!) - Date.parse(a.at!))[0];
        setConfirmed(last ? { by: last.actor || 'System', on: formatDmy(last.at) } : null);
      })
      .catch(() => { if (live) setConfirmed(null); });
    return () => { live = false; };
  }, [open, done, leadId]);

  if (!open) return null;

  const save = async (status: 'connected' | 'pending') => {
    if (!leadId) {
      toast.warning('No lead in context', 'Open this opportunity from the Lead Worksheet to enable saving');
      return;
    }
    setSaving(true);
    try {
      await api.post(`/sales/leads/${leadId}/whatsapp`, { whatsapp_status: status });
      toast.success('WhatsApp updated', `${oppId ? `${oppId} · ` : ''}${status === 'connected' ? 'WhatsApp communication confirmed' : 'WhatsApp confirmation removed'}`);
      onSaved();
    } catch (e: any) {
      toast.error('Save failed', e?.response?.data?.message ?? 'Could not save WhatsApp status');
    } finally {
      setSaving(false);
    }
  };

  return (
    <MasterPopup formHeader width={620} busy={saving} onClose={onClose} icon={whatsAppIcon(22)} title="WhatsApp Communication"
      sub={[oppId, company].filter(Boolean).join(' · ') || undefined}
      footerStart={<MasterPopupNote icon={I.info(13)}>{done ? 'Icon is green in the list & journey' : 'Tick the consent to turn the icon green'}</MasterPopupNote>}
      footer={done ? (
        <>
          <MasterPopupButton busy={saving} onClick={() => void save('pending')}>{!saving && I.revert(14)}{saving ? 'Removing…' : 'Undo'}</MasterPopupButton>
          <MasterPopupButton primary onClick={onClose}>{I.check(14, 2.6)}Done</MasterPopupButton>
        </>
      ) : (
        <>
          <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
          <MasterPopupButton primary disabled={!ticked} busy={saving} onClick={() => void save('connected')}>{!saving && I.check(14, 2.6)}{saving ? 'Confirming…' : 'Confirm'}</MasterPopupButton>
        </>
      )}>
      {done ? (
        <div className="so-wa-done">
          <span className="so-wa-tile">{I.check(18, 2.6)}</span>
          <div className="so-min0">
            <div className="so-wa-title">Communicated with the customer on WhatsApp</div>
            {confirmed === undefined && <div className="so-wa-small"><Shimmer width={170} height={10} radius={5} /></div>}
            {confirmed && <div className="so-wa-small so-wa-by">{I.clock(11)}<span>Confirmed by {confirmed.by} on {confirmed.on}</span></div>}
            {currentScreenshot && <div className="so-wa-small"><a className="so-wa-link" href={resolveFileUrl(currentScreenshot)} target="_blank" rel="noreferrer">View uploaded proof</a></div>}
          </div>
        </div>
      ) : (
        <MasterPopupCard icon={whatsAppIcon(13)} title="WhatsApp Communication Consent" sub="Confirm once you have spoken to the customer on WhatsApp">
          <div className={ticked ? 'so-wa-ticked' : 'so-wa-consent'}>
            <MasterCheck checked={ticked} onChange={setTicked}>I confirm that I have communicated with the customer via WhatsApp.</MasterCheck>
          </div>
          {currentStatus === 'not_connected' && currentReason && <div className="so-wa-reason">Reason saved earlier: {currentReason}</div>}
        </MasterPopupCard>
      )}
    </MasterPopup>
  );
}
