import type { CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import Tooltip from '../../../components/ui/Tooltip';
import {
  MasterTable, MasterIcon, MkSr, MkCode, MkPill,
  MasterFormOverlay, MasterFormBox, MasterFormBody, MasterPopupHeader, MasterPopupFooter, MasterPopupCard,
  MasterPopupNote, MasterPopupButton,
  type MasterColumn,
} from '../../../components/master-kit';
import { useAuth } from '../../../contexts/AuthContext';

export type ClmAuthority = {
  id: number; code: string; name: string; status?: string; description?: string | null;
  created_by?: number | null; creator?: { id: number; name: string } | null; created_by_name?: string | null;
};

export const AUTH_ICO = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="6" /><path d="M15.48 12.89 17 22l-5-3-5 3 1.52-9.11" /></svg>;

export const splitList = (s?: string | null) => String(s ?? '').split(',').map(x => x.trim()).filter(Boolean);

export const findAuth = (list: ClmAuthority[], token: string, name?: string) => {
  const t = token.trim().toLowerCase();
  const n = (name ?? '').trim().toLowerCase();
  return list.find(a => String(a.id) === token.trim())
    ?? list.find(a => a.name.trim().toLowerCase() === t || (!!n && a.name.trim().toLowerCase() === n));
};

const STYLES = `
  .cdm-av { --mk-form-w: 960px; }
  .mk-form.cdm-av > .mk-pop-hd.is-form::after { top: -60px; right: -40px; width: 220px; height: 220px; background: none; border: 26px solid rgba(255, 255, 255, .08); }
  .cdm-av .mk-pop-card { overflow: hidden; }
  .cdm-av .mk-tblwrap { overflow-x: hidden; }
  .cdm-av table { width: 100%; min-width: 0 !important; }
  .cdm-av .cdm-av__n { display: inline-flex; align-items: center; justify-content: center; min-width: 20px; height: 20px; margin-left: 8px; padding: 0 6px; border-radius: 999px; background: linear-gradient(135deg,#22d3ee,#0891b2); color: #fff; font: 800 10.5px/1 var(--mk-font, 'DM Sans', sans-serif); letter-spacing: 0; }
  .cdm-av .cdm-av__name { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
  .cdm-av .cdm-av__name :is(b, small) { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; white-space: normal; overflow-wrap: anywhere; }
  .cdm-av .cdm-av__name b { font: 800 12.5px/1.25 var(--mk-font, 'DM Sans', sans-serif); color: #0c2c3a; }
  .cdm-av .cdm-av__name small { font: 500 11px/1.35 var(--mk-font, 'DM Sans', sans-serif); color: #64748b; white-space: normal; }
  .cdm-av .cdm-av__by { display: flex; align-items: center; gap: 5px; min-width: 0; max-width: 100%; font: 700 11.5px/1.2 var(--mk-font, 'DM Sans', sans-serif); color: #334155; }
  .cdm-av .cdm-av__by > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cdm-av .cdm-av__by svg { flex-shrink: 0; width: 12px; height: 12px; color: #0891b2; }
  .cdm-av .cdm-nil { font: 600 11.5px/1 var(--mk-font, 'DM Sans', sans-serif); color: #94a3b8; }
  [data-bs-theme="dark"] .cdm-av .cdm-av__name b { color: #f1f5f9; }
  [data-bs-theme="dark"] .cdm-av .cdm-av__by { color: #cbd5e1; }
`;

export default function ClmAuthListPopup({ code, docName, noun, tokens, names = [], authorities, zIndex, onClose }: {
  code: string; docName: string; noun: string; tokens: string[]; names?: string[]; authorities: ClmAuthority[]; zIndex?: number; onClose: () => void;
}) {
  const { user: authUser } = useAuth();
  const creatorName = (a: ClmAuthority) => a.creator?.name || a.created_by_name
    || (a.created_by != null && authUser && a.created_by === authUser.id ? authUser.name : '');
  const list: ClmAuthority[] = tokens.map((tok, i) => findAuth(authorities, tok, names[i])
    ?? { id: -(i + 1), code: '—', name: names[i] ?? tok });
  const title = `Issuing Authorities · ${code}`;
  const columns: MasterColumn<ClmAuthority>[] = [
    { key: 'sr', label: 'Sr. No', width: 60, render: (_a, i) => <MkSr n={i + 1} /> },
    { key: 'code', label: 'Authority ID', width: 110, render: a => <MkCode code={a.code} /> },
    { key: 'name', label: 'Authority', width: 300, align: 'left',
      render: a => (
        <Tooltip label={a.description ? `${a.name} — ${a.description}` : a.name} maxWidth={460} disabled={a.name.length <= 70 && (a.description ?? '').length <= 100}>
          <div className="cdm-av__name">
            <b>{a.name}</b>
            {a.description && <small>{a.description}</small>}
          </div>
        </Tooltip>
      ) },
    { key: 'by', label: 'Created By', width: 190, align: 'left',
      render: a => (creatorName(a)
        ? <Tooltip label={creatorName(a)}><span className="cdm-av__by">{MasterIcon.user()}<span>{creatorName(a)}</span></span></Tooltip>
        : <span className="cdm-nil">—</span>) },
    { key: 'st', label: 'Status', width: 100,
      render: a => (a.status === 'inactive' ? <MkPill tone="grey" dot>Inactive</MkPill> : <MkPill tone="green" dot>Active</MkPill>) },
  ];
  return createPortal(
    <MasterFormOverlay style={zIndex ? { '--mk-form-z': zIndex } as CSSProperties : undefined}>
      <MasterFormBox className="cdm-av" aria-label={title}>
        <style>{STYLES}</style>
        <MasterPopupHeader form icon={AUTH_ICO} title={title}
          sub={`${docName} — ${list.length} issuing ${list.length === 1 ? 'authority' : 'authorities'}`} onClose={onClose} />
        <MasterFormBody>
          <MasterPopupCard icon={AUTH_ICO} title={<>Issuing Authorities<span className="cdm-av__n">{list.length}</span></>}>
            <MasterTable columns={columns} rows={list} rowKey={a => a.id} rowClassName={a => (a.status === 'inactive' ? 'is-off' : undefined)} empty="" />
          </MasterPopupCard>
        </MasterFormBody>
        <MasterPopupFooter start={<MasterPopupNote icon={MasterIcon.info()}>Read-only · edit from Edit {noun}</MasterPopupNote>}>
          <MasterPopupButton primary onClick={onClose}>Close</MasterPopupButton>
        </MasterPopupFooter>
      </MasterFormBox>
    </MasterFormOverlay>,
    document.body,
  );
}
