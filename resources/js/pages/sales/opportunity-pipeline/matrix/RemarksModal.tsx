import { useEffect, useState } from 'react';
import { formatDmy } from '../../../../utils/formatDmy';
import api from '../../../../api';
import { Shimmer } from '../../../../components/ui/Shimmer';
import {
  MasterField, MasterIcon, MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupEmpty, MasterPopupNote, MasterTextarea,
} from '../../../../components/master-kit';
import { useAuth } from '../../../../contexts/AuthContext';
import { useToast } from '../../../../contexts/ToastContext';
import { apiMessage } from '../../insights-productivity/meeting-planner/meetingModel';
import '../../insights-productivity/meeting-planner/MeetingPlanner.css';
import '../salesOpportunities.css';

type Remark = { id: number; remark: string; created_at: string | null };

const MAX = 500;
const NOTE = (size: number, sw = 2.2) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
);
const PAST = <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 3v5h5" /><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" /><polyline points="12 7 12 12 15 14" /></svg>;
const dateOf = (iso: string | null) => (iso ? formatDmy(new Date(iso)) : '—');
const timeOf = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '');

export default function RemarksModal({ leadId, oppId, stageText, readOnly, onClose, onAdded }: {
  leadId: number;
  oppId: string;
  stageText: string;
  readOnly: boolean;
  onClose: () => void;
  onAdded: () => void;
}) {
  const toast = useToast();
  const { user } = useAuth();
  const [rows, setRows] = useState<Remark[] | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    api.get<{ data?: Remark[] }>(`/sales/leads/${leadId}/remarks`)
      .then(({ data }) => { if (live) setRows(data.data ?? []); })
      .catch(e => { if (live) { setRows([]); toast.error('Load failed', apiMessage(e, 'Could not load the remarks')); } });
    return () => { live = false; };
  }, [leadId]);

  const submit = async () => {
    if (saving) return;
    const text = draft.trim();
    if (!text) { setError('Write a remark to save'); return; }
    setSaving(true);
    try {
      const { data } = await api.post<{ data: Remark }>(`/sales/leads/${leadId}/remarks`, { remark: text });
      setRows(p => [data.data, ...(p ?? []).filter(r => r.id !== data.data.id)]);
      setDraft('');
      toast.success('Remark added', oppId);
      onAdded();
    } catch (e) {
      toast.error('Save failed', apiMessage(e, 'Could not save the remark'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <MasterPopup size="form" width={860} busy={saving} onClose={onClose} icon={NOTE(22, 2)} title={`Remarks · ${oppId}`} sub="Add notes as the lead progresses and review the full remark history"
      footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>Remarks are kept with the lead and shown in Lead Activity Logs</MasterPopupNote>}
      footer={<MasterPopupButton onClick={onClose}>Close</MasterPopupButton>}>
      {!readOnly && (
        <MasterPopupCard icon={MasterIcon.edit(13)} title="Add Remark" sub={`Saved against ${stageText}`}>
          <MasterField label="Remark" required error={error}>
            <MasterTextarea autoFocus rows={3} maxLength={MAX} placeholder="Write a note — call summary, customer feedback, next follow-up…" value={draft}
              onChange={e => { setDraft(e.target.value); setError(''); }}
              onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') void submit(); }} />
          </MasterField>
          <div className="so-rmk-act">
            <span className="so-rmk-me">{MasterIcon.user(11)}{user?.name && <b>{user.name} ·</b>}<span>{draft.length}/{MAX}</span></span>
            <MasterPopupButton primary busy={saving} onClick={() => void submit()}>{!saving && MasterIcon.send(14)}{saving ? 'Saving…' : 'Add Remark'}</MasterPopupButton>
          </div>
        </MasterPopupCard>
      )}
      <MasterPopupCard icon={PAST} title="Remark History" count={rows?.length || undefined} sub="Latest remark on top">
        {!rows ? (
          <div className="mk-mt-hist so-hist so-rmk-list" aria-busy="true">
            {[72, 54].map(w => (
              <div key={w} className="mk-mt-hist__it">
                <Shimmer width={26} height={26} radius={8} className="so-noshrink" />
                <div className="so-rmk-text"><Shimmer height={12} width={`${w}%`} radius={5} /></div>
                <span className="so-rmk-at"><Shimmer height={11} width={78} radius={5} /><Shimmer height={9} width={42} radius={4} /></span>
              </div>
            ))}
          </div>
        ) : !rows.length ? (
          <MasterPopupEmpty className="so-blank" icon={NOTE(20, 2)} title="No remarks yet">Your first remark for {oppId} will appear here with date and time.</MasterPopupEmpty>
        ) : (
          <div className="mk-mt-hist so-hist so-rmk-list mk-scrollbar">
            {rows.map(r => (
              <div key={r.id} className="mk-mt-hist__it">
                <span className="mk-mt-hist__ic">{NOTE(12)}</span>
                <div className="so-rmk-text">{r.remark}</div>
                <span className="so-rmk-at"><b>{dateOf(r.created_at)}</b><small>{timeOf(r.created_at)}</small></span>
              </div>
            ))}
          </div>
        )}
      </MasterPopupCard>
    </MasterPopup>
  );
}
