import { useEffect, useState } from 'react';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import { MasterCheck, MasterIcon as I, MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote } from '../../../../components/master-kit';
import { whatsAppIcon } from '../leadMeta';
import '../salesOpportunities.css';

type Status = 'connected' | 'pending' | 'not_connected' | 'opted_out';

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

  useEffect(() => { if (open) setTicked(false); }, [open, leadId]);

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
