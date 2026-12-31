import { useState } from 'react';
import { MasterPopup, MasterPopupButton, MasterPopupNote, MasterIcon, MkClip } from '../../../components/master-kit';
import Tooltip from '../../../components/ui/Tooltip';
import api from '../../../api';
import { useToast } from '../../../contexts/ToastContext';
import { clmBlobProblem } from '../shared/clmShared';
import { IC, saveBlob, CtcDownloadMenu, type DraftRound } from './ctcListKit';
import type { CtcVersion } from './clmCtcModals';
import './ctc.css';

export type CtcVersionsPopupProps = {
  code: string;
  dbId: number | null;
  versions: CtcVersion[];
  sub?: string;
  zIndex?: number;
  /** Backend draft_rounds: shows the approval round each version was sent in (To Approve). */
  rounds?: DraftRound[];
  /** The versions are still loading: shimmer rows show in their place. */
  loading?: boolean;
  /** Stage 1 of the form only: a Switch button that makes this version the draft (resolves true once done). */
  onSwitch?: (row: { v: number; no: number }) => Promise<boolean>;
  onClose: () => void;
};

export type CtcVersionRow = CtcVersion & { no: number; outcome: string };
type Row = CtcVersionRow;

const DECISIONS = ['approved', 'rejected', 'declined', 'approving', 'sent for signing', 'signed'];

export const rowsOf = (versions: CtcVersion[]): Row[] => {
  const all = [...versions].sort((a, b) => a.v - b.v);
  const drafts = all.filter(v => (v.status || '').toLowerCase() === 'under review');
  return drafts.map((d, i) => {
    const next = drafts[i + 1];
    const between = all.filter(x => x.v > d.v && (!next || x.v < next.v) && DECISIONS.includes((x.status || '').toLowerCase()));
    return { ...d, no: i + 1, outcome: between.length ? between[between.length - 1].status : '' };
  }).reverse();
};

export const whenOf = (s: string): string => {
  const p = String(s ?? '').trim().split(/\s+/);
  if (p.length < 3) return s || '—';
  const time = p.find(x => /^\d{1,2}:\d{2}/.test(x));
  if (!time) return p.slice(0, 3).join('-');
  const [h, m] = time.split(':').map(Number);
  return `${p.slice(0, 3).join('-')} · ${String(h % 12 || 12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

const SWITCH_IC = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="17 1 21 5 17 9" /><path d="M3 11V9a4 4 0 0 1 4-4h14" /><polyline points="7 23 3 19 7 15" /><path d="M21 13v2a4 4 0 0 1-4 4H3" />
  </svg>
);

export default function CtcVersionsPopup({ code, dbId, versions, sub, zIndex, rounds, loading, onSwitch, onClose }: CtcVersionsPopupProps) {
  const toast = useToast();
  const [busy, setBusy] = useState<{ v: number; kind: 'view' | 'pdf' | 'docx' | 'switch' } | null>(null);
  const [menu, setMenu] = useState<{ row: Row; left: number; top: number } | null>(null);
  const rows = rowsOf(versions);
  const current = rows[0];
  const lastRound = rounds?.length ? rounds[rounds.length - 1].round : 0;
  const sentIn = (r: Row) => {
    const n = (rounds ?? []).filter(x => x.v === r.v).map(x => `Round ${x.round}`);
    return n.length ? `Sent in ${n.join(', ')}` : 'Not sent for approval';
  };

  const fetchFile = async (r: Row, kind: 'view' | 'pdf' | 'docx') => {
    if (busy) return;
    setMenu(null);
    if (!dbId) { toast.error('Not saved', 'Submit the draft for approval first.'); return; }
    setBusy({ v: r.v, kind });
    try {
      const res = await api.get<Blob>(`/clm/ctc-contracts/${dbId}/versions/${r.v}/download`, {
        responseType: 'blob', params: kind === 'docx' ? { format: 'docx' } : undefined,
      });
      if (kind === 'view') {
        const url = URL.createObjectURL(res.data);
        window.open(url, '_blank', 'noopener');
        window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      } else {
        saveBlob(res.data, `${code}-v${r.no}.${kind === 'docx' ? 'docx' : 'pdf'}`);
        toast.success('Download started', `${code} · Contract V${r.no} · ${kind === 'docx' ? 'Word' : 'PDF'}`);
      }
    } catch (e) {
      toast.error(kind === 'view' ? 'Preview failed' : 'Download failed', await clmBlobProblem(e, 'Could not generate this version.'));
    } finally {
      setBusy(null);
    }
  };

  const openMenu = (r: Row, el: HTMLElement) => {
    const b = el.getBoundingClientRect();
    setMenu({ row: r, left: Math.max(8, b.right - 250), top: b.bottom + 6 });
  };

  return (
    <MasterPopup formHeader className="ctc-pop"
      size="medium"
      width={820}
      zIndex={zIndex}
      icon={IC.history}
      title={`Contract Version History · ${code}`}
      sub={<MkClip text={sub || 'A new version is created each time a modified contract is saved'} max={90} />}
      onClose={onClose}
      busy={!!busy}
      footerStart={(
        <MasterPopupNote icon={MasterIcon.info()}>
          {loading ? 'Loading versions…' : rows.length ? `${rows.length} version${rows.length === 1 ? '' : 's'} · current Contract V${current.no}${lastRound ? ` · Round ${lastRound}` : ''}` : 'No saved version yet'}
        </MasterPopupNote>
      )}
      footer={<MasterPopupButton primary onClick={onClose}>Close</MasterPopupButton>}
    >
      <div className="ctv-list">
        {loading && [0, 1, 2].map(i => (
          <div className="ctv-row is-shim" key={`sh-${i}`} aria-hidden="true">
            <i className="shimmer ctc-sh is-no" />
            <div className="ctv-mid"><i className="shimmer ctc-sh is-l" /><i className="shimmer ctc-sh is-m" /></div>
          </div>
        ))}
        {!loading && !rows.length && (
          <div className="ctv-empty">
            <span>{IC.history}</span>
            <b>No versions yet</b>
            <small>A version is saved each time the draft is submitted for approval.</small>
          </div>
        )}
        {!loading && rows.map(r => {
          const isCur = r.no === current.no;
          return (
            <div className={`ctv-row${isCur ? ' is-cur' : ''}`} key={r.v}>
              <span className="ctv-no"><small>Ver</small><b>{r.no}</b></span>
              <div className="ctv-mid">
                <div className="ctv-r1">
                  <b>Contract V{r.no}</b>
                  {isCur && <span className="ctv-cur"><i />Current</span>}
                  <time>{IC.clock}{whenOf(r.date)}</time>
                </div>
                <div className="ctv-meta">
                  <span title={r.by}>{MasterIcon.user()}<em>{r.by || '—'}</em></span>
                  {r.label && <><i /><span title={r.label}><em>{r.label}</em></span></>}
                  {rounds && <><i /><span><em>{sentIn(r)}</em></span></>}
                </div>
              </div>
              <div className="ctv-acts">
                <Tooltip label={`Preview Contract V${r.no}`}>
                  <button type="button" className="ctv-ab is-p" aria-label="Preview" disabled={!!busy} onClick={() => void fetchFile(r, 'view')}>
                    {busy?.v === r.v && busy.kind === 'view' ? <span className="mk-spin" aria-hidden="true" /> : MasterIcon.eye()}
                  </button>
                </Tooltip>
                <Tooltip label={`Download Contract V${r.no}`}>
                  <button type="button" className="ctv-ab" aria-label="Download" disabled={!!busy} onClick={e => openMenu(r, e.currentTarget)}>
                    {busy?.v === r.v && (busy.kind === 'pdf' || busy.kind === 'docx') ? <span className="mk-spin" aria-hidden="true" /> : MasterIcon.download()}
                  </button>
                </Tooltip>
                {onSwitch && (
                  <Tooltip label={isCur ? `Contract V${r.no} is the current version` : `Switch to Contract V${r.no}`}>
                    <button type="button" className="ctv-ab is-p" aria-label="Switch to this version" disabled={!!busy || isCur}
                      onClick={async () => {
                        setMenu(null);
                        setBusy({ v: r.v, kind: 'switch' });
                        try { if (await onSwitch({ v: r.v, no: r.no })) onClose(); } finally { setBusy(null); }
                      }}>
                      {busy?.v === r.v && busy.kind === 'switch' ? <span className="mk-spin" aria-hidden="true" /> : SWITCH_IC}
                    </button>
                  </Tooltip>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {menu && (
        <CtcDownloadMenu heading={`Download Contract V${menu.row.no}`} left={menu.left} top={menu.top} zIndex={zIndex}
          onPdf={() => void fetchFile(menu.row, 'pdf')} onWord={() => void fetchFile(menu.row, 'docx')} onClose={() => setMenu(null)} />
      )}
    </MasterPopup>
  );
}
