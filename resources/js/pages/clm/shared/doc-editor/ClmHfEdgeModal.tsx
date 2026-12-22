import { useState, type KeyboardEvent } from 'react';
import { MasterPopup, MasterPopupButton, MasterFormGrid, MasterField, MasterInput, MasterIcon } from '../../../../components/master-kit';
import {
  HF_EDGE_BASE_IN, hfFirstPageOn, hfSetFirstPage, type FooterConfig, type HeaderConfig,
} from '../../../hrms/doc-templates/HeaderFooterPanel';

const EDGE_MIN = HF_EDGE_BASE_IN;
const EDGE_MAX = 2;
const EDGE_ERROR = `Enter ${EDGE_MIN} to ${EDGE_MAX}`;

const ICON = (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="4" y="2" width="16" height="20" rx="2" /><line x1="4" y1="7" x2="20" y2="7" /><line x1="4" y1="17" x2="20" y2="17" />
  </svg>
);

const edgeOf = (text: string) => {
  const n = Number(text);
  return text.trim() !== '' && Number.isFinite(n) && n >= EDGE_MIN && n <= EDGE_MAX ? Math.round(n * 100) / 100 : null;
};

export default function ClmHfEdgeModal({ header, footer, zIndex, onClose, onApply }: {
  header: HeaderConfig;
  footer: FooterConfig;
  zIndex: number;
  onClose: () => void;
  onApply: (next: { header: HeaderConfig; footer: FooterConfig }) => void;
}) {
  const [head, setHead] = useState(String(header.edge_in ?? HF_EDGE_BASE_IN));
  const [foot, setFoot] = useState(String(footer.edge_in ?? HF_EDGE_BASE_IN));
  const [firstPage, setFirstPage] = useState(hfFirstPageOn(header, footer));
  const [tried, setTried] = useState(false);

  const headIn = edgeOf(head);
  const footIn = edgeOf(foot);

  const apply = () => {
    setTried(true);
    if (headIn === null || footIn === null) return;
    const next = hfSetFirstPage(header, footer, firstPage);
    onApply({
      header: { ...next.header, edge_in: headIn },
      footer: { ...next.footer, edge_in: footIn },
    });
  };

  const onEnter = (e: KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') { e.preventDefault(); apply(); } };

  return (
    <MasterPopup size="narrow" width={440} zIndex={zIndex} icon={ICON} className="cdhf"
      title="Headers & footers"
      sub="Margins measured from the edge of the page"
      onClose={onClose}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary onClick={apply}>{MasterIcon.check()}Apply</MasterPopupButton>
      </>}>
      <MasterFormGrid cols={2}>
        <MasterField label="Header (inches)" error={tried && headIn === null ? EDGE_ERROR : undefined}>
          <MasterInput type="number" min={EDGE_MIN} max={EDGE_MAX} step={0.1} value={head} autoFocus
            onFocus={e => e.currentTarget.select()} onKeyDown={onEnter} onChange={e => setHead(e.target.value)} />
        </MasterField>
        <MasterField label="Footer (inches)" error={tried && footIn === null ? EDGE_ERROR : undefined}>
          <MasterInput type="number" min={EDGE_MIN} max={EDGE_MAX} step={0.1} value={foot}
            onFocus={e => e.currentTarget.select()} onKeyDown={onEnter} onChange={e => setFoot(e.target.value)} />
        </MasterField>
      </MasterFormGrid>
      <label className="cdhf-cb">
        <input type="checkbox" checked={firstPage} onChange={e => setFirstPage(e.target.checked)} />
        <span>Different first page</span>
        <small>Page 1 gets its own header, set in Header Options</small>
      </label>
    </MasterPopup>
  );
}
