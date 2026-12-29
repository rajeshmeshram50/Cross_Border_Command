import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useToast } from '../../../../contexts/ToastContext';
import { useAuth } from '../../../../contexts/AuthContext';
import { meetingAccess, meetingsApi, type ApiMeeting, type MeetingStatus } from '../../insights-productivity/salesTodoApi';
import { doneWait } from '../../insights-productivity/meeting-planner/meetingModel';
import MeetingsForLeadModal from './MeetingsForLeadModal';
import DeleteConfirmModal from '../../../../components/ui/DeleteConfirmModal';
import './MeetingsListModal.css';

/* ─────────────────────────────────────────────────────────────────────────
 * Meetings Directory — list of every meeting against the current
 * opportunity, with a header "+ Add Meeting" button that opens the
 * focused Add form. Styled identically to ProductDirectoryModal.
 * ───────────────────────────────────────────────────────────────────────── */

type Meeting = ApiMeeting;

type Props = {
  open:    boolean;
  oppId:   string | undefined;
  oppDate?: string;
  defaultCustomer?: string;
  defaultContact?:  string;
  defaultEmail?:    string;
  onClose: () => void;
};

export default function MeetingsListModal({
  open, oppId, oppDate, defaultCustomer, defaultContact, defaultEmail, onClose,
}: Props) {
  const toast = useToast();
  /* The API's rules: Add needs can_add, Done can_edit, Delete can_delete; branch users change only their own meetings. */
  const { user } = useAuth();
  const access = meetingAccess(user);
  const canAdd = access.canAdd;
  const [rows, setRows]       = useState<Meeting[]>([]);
  const [loading, setLoading] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Meeting | null>(null);
  const [deleting, setDeleting] = useState(false);

  /* Identifies the in-flight load. Bumped by every refresh and by closing the modal, so a response that is
   * no longer the current one is dropped instead of overwriting fresher rows. */
  const reqRef = useRef(0);

  /* Rows show as soon as they arrive. The skeleton is only for the first load (no rows yet); a refresh after
   * adding a meeting keeps the current rows on screen until the new list is in. */
  const refresh = async () => {
    if (!oppId) return;
    const token = ++reqRef.current;
    setLoading(true);
    try {
      // The list API is paged: fetch every page for this opportunity (the search also matches other columns, so keep exact opp_id hits).
      const data = await meetingsApi.all({ scope: 'all', search: oppId });
      if (reqRef.current === token) setRows(data.filter(m => m.opp_id === oppId));
    } catch {
      if (reqRef.current === token) toast.error('Load failed', 'Could not load meetings');
    } finally {
      if (reqRef.current === token) setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) { reqRef.current++; setRows([]); setAddOpen(false); return; }
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, oppId]);

  // Body scroll lock — keep the page behind the modal from scrolling while open.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [open]);

  if (!open) return null;
  const skeleton = loading && rows.length === 0;

  const setStatus = async (m: Meeting, next: MeetingStatus) => {
    try {
      const saved = await meetingsApi.setStatus(m.id, next);
      setRows(prev => prev.map(x => x.id === m.id ? { ...x, ...saved } : x));
      toast.success('Status updated', `Meeting marked ${next}`);
    } catch (e: any) {
      toast.error('Update failed', e?.response?.data?.message ?? 'Could not change status');
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    const m = pendingDelete;
    setDeleting(true);
    try {
      const id = await meetingsApi.destroy(m.id);
      setRows(prev => prev.filter(x => x.id !== id));
      toast.success('Deleted', 'Meeting removed');
      setPendingDelete(null);
    } catch (e: any) {
      toast.error('Delete failed', e?.response?.data?.message ?? 'Could not delete meeting');
    } finally {
      setDeleting(false);
    }
  };

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fmtDate = (s: string) => {
    if (!s) return '—';
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
      const [y, m, d] = s.slice(0, 10).split('-');
      // DD-Mon-YYYY (e.g. 04-Jul-2026)
      return `${d}-${MONTHS[Number(m) - 1] ?? m}-${y}`;
    }
    return s;
  };
  const fmtTime = (s: string | null) => (s ?? '').slice(0, 5);

  const statusPillClass = (st: MeetingStatus) =>
    st === 'Done'        ? 'mlm-status-done'
  : st === 'In Progress' ? 'mlm-status-prog'
  : st === 'Postponed'   ? 'mlm-status-pp'
                         : 'mlm-status-cncl';

  return createPortal((
    <>
      <div className="mlm-backdrop">
        <div className="mlm-modal">
          <div className="mlm-head">
            <div className="mlm-head-left">
              <div className="mlm-head-icon">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                  <polygon points="23 7 16 12 23 17 23 7" />
                  <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                </svg>
              </div>
              <div>
                <div className="mlm-head-title">Meetings</div>
                <div className="mlm-head-sub">
                  {oppId ? `${oppId} · ` : ''}{rows.length} {rows.length === 1 ? 'meeting' : 'meetings'}
                </div>
              </div>
            </div>
            <div className="mlm-head-actions">
              <button className="mlm-add-btn" onClick={() => setAddOpen(true)} disabled={!oppId || !canAdd} title={canAdd ? undefined : 'You do not have permission to add meetings'}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3">
                  <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
                </svg>
                Add Meeting
              </button>
              <button className="mlm-close" onClick={onClose} aria-label="Close">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                  <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
          </div>

          <div className="mlm-body">
            <div className="mlm-table-wrap">
              <table className="mlm-table">
                <thead>
                  <tr>
                    <th style={{ width: 50 }}>#</th>
                    <th style={{ width: 100 }}>TYPE</th>
                    <th>CUSTOMER</th>
                    <th style={{ width: 160 }}>DATE · TIME</th>
                    <th style={{ width: 140 }}>PLATFORM</th>
                    <th style={{ width: 130 }}>STATUS</th>
                    <th style={{ width: 130 }}>ACTION</th>
                  </tr>
                </thead>
                <tbody>
                  {skeleton && (
                    /* Placeholder rows in the real column layout, not a
                       "Loading…" line: the line gave the list no shape and
                       read as an empty table, which is what "there is no
                       shimmer" was describing (QA #21).

                       Count follows the rows already on screen so a refresh
                       after adding a meeting holds the card's height instead
                       of collapsing to one line and springing back. Floor 3
                       on first open (nothing to measure), ceiling 8 so a long
                       list does not become a wall of placeholders. */
                    Array.from({ length: Math.min(Math.max(rows.length, 3), 8) }).map((_, i) => (
                      <tr key={`mlm-sk-${i}`} className="mlm-skel-row">
                        <td><span className="mlm-skel" style={{ width: 22 }} /></td>
                        <td><span className="mlm-skel mlm-skel-pill" style={{ width: 68 }} /></td>
                        <td>
                          <span className="mlm-skel" style={{ width: 130 }} />
                          <span className="mlm-skel mlm-skel-sub" style={{ width: 84 }} />
                        </td>
                        <td>
                          <span className="mlm-skel" style={{ width: 78 }} />
                          <span className="mlm-skel mlm-skel-sub" style={{ width: 92 }} />
                        </td>
                        <td><span className="mlm-skel mlm-skel-pill" style={{ width: 76 }} /></td>
                        <td><span className="mlm-skel mlm-skel-pill" style={{ width: 88 }} /></td>
                        <td>
                          <span className="mlm-skel mlm-skel-btn" style={{ width: 58 }} />
                          <span className="mlm-skel mlm-skel-btn" style={{ width: 30 }} />
                        </td>
                      </tr>
                    ))
                  )}
                  {!loading && rows.length === 0 && (
                    <tr>
                      <td colSpan={7} className="mlm-status">
                        No meetings yet — click <strong>+ Add Meeting</strong> to add the first.
                      </td>
                    </tr>
                  )}
                  {!skeleton && rows.map((m, i) => {
                    // Done and Cancelled are final: no status change, no delete (the API refuses both).
                    const final = m.status === 'Done' || m.status === 'Cancelled';
                    const showDone = !final && !access.denyEdit(m.created_by_user_id, m.can_manage);
                    const doneLater = showDone ? doneWait({ date: (m.date ?? '').slice(0, 10), start: fmtTime(m.start_time) }) : '';
                    const noDelete = final ? 'Done and Cancelled meetings are kept as records and cannot be deleted' : access.denyDelete(m.created_by_user_id, m.can_manage);
                    return (
                    <tr key={m.id}>
                      <td><span className="mlm-num">{i + 1}</span></td>
                      <td>
                        <span className={`mlm-type-pill mlm-type-${m.type}`}>
                          {m.type === 'virtual' ? '💻 Virtual' : '🏢 Physical'}
                        </span>
                      </td>
                      <td>
                        <div className="mlm-cust-cell">
                          <span className="mlm-cust">{m.person_name || m.customer}</span>
                          {m.contact && <span className="mlm-contact">{m.contact}</span>}
                        </div>
                      </td>
                      <td className="mlm-date">
                        <div>{fmtDate(m.date)}</div>
                        <div className="mlm-time">{fmtTime(m.start_time)} – {fmtTime(m.end_time)}</div>
                      </td>
                      <td>{m.platform ? <span className="mlm-plat">{m.platform}</span> : <span className="mlm-muted">—</span>}</td>
                      <td>
                        <span className={`mlm-status-pill ${statusPillClass(m.status)}`}>
                          <span className="mlm-status-dot" /> {m.status}
                        </span>
                      </td>
                      <td>
                        <div className="mlm-act-cell">
                          {showDone && (
                            <button
                              className="mlm-row-btn mlm-row-btn-done"
                              onClick={() => { if (!doneLater) void setStatus(m, 'Done'); }}
                              disabled={!!doneLater}
                              title={doneLater || 'Mark Done'}
                            >
                              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                                <polyline points="20 6 9 17 4 12" />
                              </svg>
                              Done
                            </button>
                          )}
                          <button
                            className="mlm-row-btn mlm-row-btn-del"
                            onClick={() => { if (!noDelete) setPendingDelete(m); }}
                            disabled={!!noDelete}
                            title={noDelete || 'Delete'}
                          >
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                              <polyline points="3 6 5 6 21 6" />
                              <path d="M19 6l-1.5 14a2 2 0 0 1-2 2H8.5a2 2 0 0 1-2-2L5 6" />
                              <path d="M10 11v6M14 11v6" />
                            </svg>
                          </button>
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {/* Child Add Meeting form — refreshes the list on close. */}
      <MeetingsForLeadModal
        open={addOpen}
        oppId={oppId}
        oppDate={oppDate}
        defaultCustomer={defaultCustomer}
        defaultContact={defaultContact}
        defaultEmail={defaultEmail}
        onClose={() => { setAddOpen(false); void refresh(); }}
      />

      {/* Themed delete confirmation */}
      <DeleteConfirmModal
        open={!!pendingDelete}
        title="Delete Meeting"
        itemName={pendingDelete ? pendingDelete.person_name || pendingDelete.customer : ''}
        subMessage="This meeting will be permanently removed from this opportunity."
        loading={deleting}
        onClose={() => { if (!deleting) setPendingDelete(null); }}
        onConfirm={() => void confirmDelete()}
      />
    </>
  ), document.body);
}
