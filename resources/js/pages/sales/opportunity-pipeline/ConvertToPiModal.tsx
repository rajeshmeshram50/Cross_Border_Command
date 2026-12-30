import { useEffect, useState, type ReactNode } from 'react';
import api from '../../../api';
import {
  MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote, MasterPopupInfo, MasterPopupInfoItem,
  MasterPrevGroup, MasterPrevCell, MasterCheck, MasterIcon,
} from '../../../components/master-kit';

export const CONVERT_ICON = <><polyline points="17 1 21 5 17 9" /><path d="M3 11V9a4 4 0 0 1 4-4h14" /><polyline points="7 23 3 19 7 15" /><path d="M21 13v2a4 4 0 0 1-4 4H3" /></>;
const ico = (paths: ReactNode, stroke = 2.2) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths}</svg>
);
const two = (value?: string | null, sub?: string | null) => <><span>{value || '—'}</span>{sub && <span className="cv2pi-sub">{sub}</span>}</>;
const ARROW = <><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></>;

export type ConvertParty = { name: string; code?: string | null } | null;

export type ConvertToPiModalProps = {
  open: boolean;
  quotationId?: number | null;
  fromQuotation: string;
  quotationDate?: string;
  newPiCode: string | null;
  piDate: string;
  quotationValue: string;
  opp?: { code: string; date?: string } | null;
  customer?: ConvertParty;
  consignee?: ConvertParty;
  docType?: string | null;
  currency?: string | null;
  converting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

export default function ConvertToPiModal(props: ConvertToPiModalProps) {
  return props.open ? <ConvertPopup {...props} /> : null;
}

function ConvertPopup({
  quotationId, fromQuotation, quotationDate, newPiCode, piDate, quotationValue,
  opp, customer, consignee, docType, currency, converting, onCancel, onConfirm,
}: ConvertToPiModalProps) {
  const [ok, setOk] = useState(false);
  const [lines, setLines] = useState<number | null>(null);

  useEffect(() => {
    if (!quotationId) return;
    let alive = true;
    api.get(`/sales/quotations/${quotationId}`)
      .then(({ data }) => { if (alive) setLines(Array.isArray(data?.data?.items) ? data.data.items.length : null); })
      .catch(() => { if (alive) setLines(null); });
    return () => { alive = false; };
  }, [quotationId]);

  const piCode = newPiCode ?? 'Auto-generated';
  const domestic = String(docType ?? '').trim() === 'Domestic';

  return (
    <MasterPopup
      size="narrow"
      width={900}
      formHeader
      busy={converting}
      icon={ico(CONVERT_ICON)}
      title={`Convert Quotation to PI · ${fromQuotation || '—'}`}
      sub={`Create proforma invoice ${piCode} — customer, products, pricing & terms carry over.`}
      onClose={onCancel}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Converts to <b>{piCode}</b></MasterPopupNote>}
      footer={(
        <>
          <MasterPopupButton onClick={onCancel}>Cancel</MasterPopupButton>
          <MasterPopupButton primary busy={converting} disabled={!ok} onClick={onConfirm}>
            {!converting && ico(CONVERT_ICON, 2.3)}Convert to PI
          </MasterPopupButton>
        </>
      )}
    >
      <div className="mk-pop-form">
        <MasterPopupCard icon={ico(CONVERT_ICON)} title="Conversion Summary" sub="Review the details before converting">
          <div className="cv2pi-sum">
            <div className="cv2pi-flow">
              <div className="cv2pi-doc">
                <small>Quotation</small>
                <b title={fromQuotation}>{fromQuotation || '—'}</b>
                {quotationDate && <span>{quotationDate}</span>}
              </div>
              <span className="cv2pi-arr">{ico(ARROW, 2.4)}</span>
              <div className="cv2pi-doc is-pi">
                <small>Proforma Invoice</small>
                <b title={piCode}>{piCode}</b>
                <span>Draft · {piDate}</span>
              </div>
            </div>
            <MasterPrevGroup>
              <MasterPrevCell label="Opportunity ID" value={opp?.code} node={two(opp?.code, opp ? opp.date : 'Direct quotation')} />
              <MasterPrevCell label="Customer" value={customer?.name} node={two(customer?.name, customer?.code)} />
              <MasterPrevCell label="Consignee" value={consignee?.name} node={two(consignee?.name, consignee?.code)} />
              <MasterPrevCell label="Document Type" value={domestic ? 'Domestic' : 'International'} node={two(domestic ? 'Domestic' : 'International', currency || (domestic ? 'INR' : undefined))} />
              <MasterPrevCell label="Products" value={lines == null ? undefined : String(lines)} node={two(lines == null ? 'Loading…' : String(lines), 'line items')} />
              <MasterPrevCell label="Grand Total" value={quotationValue} node={two(quotationValue, 'carried to PI')} />
            </MasterPrevGroup>
            <div className="cv2pi-ok">
              <MasterCheck checked={ok} disabled={converting} onChange={setOk}>
                <b>I confirm the conversion</b>
                <small>A proforma invoice will be created from {fromQuotation || 'this quotation'} with the same customer, consignee, products, pricing and terms. The quotation can be converted only once.</small>
              </MasterCheck>
            </div>
          </div>
        </MasterPopupCard>
      </div>
      <style>{CONVERT_CSS}</style>
    </MasterPopup>
  );
}

const CONVERT_CSS = `
.cv2pi-sum { display: flex; flex-direction: column; gap: var(--mk-gap); }
.cv2pi-flow { display: flex; align-items: center; gap: 14px; }
.cv2pi-doc { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 6px; padding: 12px 16px; border: 1px solid var(--mk-line-soft); border-radius: 14px; background: var(--mk-grad-panel); }
.cv2pi-doc.is-pi { border-color: transparent; background: linear-gradient(135deg, #0e7490 0%, #0891b2 60%, #22d3ee 100%) border-box; box-shadow: 0 10px 22px -12px rgba(var(--mk-teal-rgb), .6); }
.cv2pi-doc small { font-size: 10px; font-weight: 700; line-height: 1; letter-spacing: .8px; text-transform: uppercase; color: var(--mk-teal-700); }
.cv2pi-doc b { overflow: hidden; font-size: 14px; font-weight: 800; line-height: 1.2; white-space: nowrap; text-overflow: ellipsis; color: var(--mk-ink); }
.cv2pi-doc span { font-size: 10.5px; font-weight: 500; line-height: 1.2; color: var(--mk-muted); }
.cv2pi-doc.is-pi :is(small, span) { color: rgba(255,255,255,.85); }
.cv2pi-doc.is-pi b { color: #fff; }
.cv2pi-arr { flex: 0 0 38px; width: 38px; height: 38px; border: 1px solid var(--mk-line); border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; color: var(--mk-teal-600); background: var(--mk-surface); box-shadow: 0 4px 12px -4px rgba(var(--mk-teal-rgb), .4); }
.cv2pi-arr svg { width: 16px; height: 16px; }
:is(.cv2pi-ok .mk-check, .cv2pi-ok .mk-check.is-on) { align-items: flex-start; padding: 12px 14px; border: 1px dashed #9fe1ee; border-radius: 14px; background: linear-gradient(135deg, #f0fdff, #e3f7fb); }
@media (min-width: 901px) { .cv2pi-sum .mk-prev-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
.cv2pi-sum .mk-prev-cell__v > span { display: block; overflow: hidden; text-overflow: ellipsis; }
.cv2pi-sum .cv2pi-sub { margin-top: 2px; font-size: 10.5px; font-weight: 500; color: #64748b; }
.cv2pi-ok .mk-check > span:last-child { display: flex; flex-direction: column; gap: 6px; }
.cv2pi-ok b { font-size: 11.5px; font-weight: 700; line-height: 1.2; color: var(--mk-ink); }
.cv2pi-ok small { font-size: 10.5px; font-weight: 500; line-height: 1.4; color: var(--mk-muted); }
[data-bs-theme="dark"] .cv2pi-arr { border-color: rgba(34,211,238,.3); color: #67e8f9; }
[data-bs-theme="dark"] .cv2pi-sum .cv2pi-sub { color: #94a8bb; }
[data-bs-theme="dark"] .cv2pi-doc small { color: var(--mk-label); }
[data-bs-theme="dark"] :is(.cv2pi-ok .mk-check, .cv2pi-ok .mk-check.is-on) { border-color: rgba(34,211,238,.35); background: var(--mk-grad-soft); }
`;

export type ConversionBlockedModalProps = {
  open: boolean;
  fromQuotation: string;
  existingPiCode: string;
  existingPiDate?: string | null;
  existingPiFromQuotation?: string | null;
  onClose: () => void;
  onViewExistingPi: () => void;
};

export function ConversionBlockedModal({
  open, fromQuotation, existingPiCode, existingPiDate, existingPiFromQuotation, onClose, onViewExistingPi,
}: ConversionBlockedModalProps) {
  if (!open) return null;
  return (
    <MasterPopup
      size="narrow"
      icon={MasterIcon.warning(22, 2.2)}
      title="Conversion Not Allowed"
      sub="Only one PI is permitted per lead"
      onClose={onClose}
      footer={(
        <>
          <MasterPopupButton onClick={onClose}>Close</MasterPopupButton>
          <MasterPopupButton primary onClick={onViewExistingPi}>View Existing PI{ico(ARROW, 2.4)}</MasterPopupButton>
        </>
      )}
    >
      <MasterPopupInfo
        icon={MasterIcon.warning(13, 2.4)}
        title="A Proforma Invoice already exists for this lead"
        note={<>To create a new PI from <b>{fromQuotation}</b>, edit the existing PI from the Proforma Invoice tab.</>}
      >
        <MasterPopupInfoItem tone="no" label={existingPiCode}>
          {existingPiDate ? <>Created on <b>{existingPiDate}</b></> : 'Already created'}
          {existingPiFromQuotation ? <> from quotation <b>{existingPiFromQuotation}</b></> : null}
        </MasterPopupInfoItem>
      </MasterPopupInfo>
    </MasterPopup>
  );
}
