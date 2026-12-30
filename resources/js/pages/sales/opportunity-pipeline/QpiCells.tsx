import { useRef, type ReactNode } from 'react';
import { MasterIcon, MkEntity, MkRow, MkTag, MkLine, MkDash, MkAction, MkPill } from '../../../components/master-kit';
import { sv } from '../core-masters/PartyListKit';
import { initials } from '../insights-productivity/meeting-planner/meetingModel';
import { type AnchorRect, QPI_ICO } from './qpiConfig';

const CUR_ICO: Record<string, ReactNode> = {
  USD: sv(<><line x1="12" y1="2" x2="12" y2="22" /><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" /></>, 16),
  INR: sv(<><path d="M6 3h12" /><path d="M6 8h12" /><path d="M6 13l8.5 8" /><path d="M6 13h3" /><path d="M9 13c6.667 0 6.667-10 0-10" /></>, 16),
  EUR: sv(<><path d="M4 10h12" /><path d="M4 14h9" /><path d="M19 6a7.7 7.7 0 0 0-5.2-2A7.9 7.9 0 0 0 6 12c0 4.4 3.5 8 7.8 8 2 0 3.8-.8 5.2-2" /></>, 16),
  GBP: sv(<><path d="M18 7c0-5.333-8-5.333-8 0" /><path d="M10 7v14" /><path d="M6 21h12" /><path d="M6 13h10" /></>, 16),
};
const PIN_ICO = MasterIcon.mapPin(11);
const currencyName = (code: string) => {
  try { return new Intl.DisplayNames(['en'], { type: 'currency' }).of(code) ?? ''; } catch { return ''; }
};

export function QpiParty({ icon, name, code, place }: { icon: ReactNode; name: string; code?: string; place?: string }) {
  if (!name) return <MkDash />;
  return (
    <MkEntity icon={icon} title={name} fit>
      {(code || place) && (
        <MkRow>
          {code && <MkTag>{code}</MkTag>}
          {place && <MkLine teal icon={PIN_ICO} title={place}><span className="qpi-loc">{place}</span></MkLine>}
        </MkRow>
      )}
    </MkEntity>
  );
}

export function QpiGstPill({ code, intra }: { code: string; intra: boolean }) {
  return <MkPill tone={intra ? 'green' : 'sky'} title={`Customer GST state code ${code}`}>GST {code} · {intra ? 'CGST + SGST' : 'IGST'}</MkPill>;
}

export function QpiCurrency({ code }: { code: string }) {
  if (!code) return <MkDash />;
  const name = currencyName(code);
  const sub = name && name !== code ? name : '';
  return (
    <span className="qpi-cur" title={sub ? `${code} · ${sub}` : code}>
      <span className="qpi-cur__ico">{CUR_ICO[code] ?? MasterIcon.dollar(15)}</span>
      <span className="qpi-cur__b"><b>{code}</b>{sub && <span>{sub}</span>}</span>
    </span>
  );
}

export function QpiCreator({ name, sub }: { name?: string; sub: string }) {
  if (!name) return <MkDash />;
  return <MkEntity icon={initials(name)} title={name} fit>{sub && <MkLine>{sub}</MkLine>}</MkEntity>;
}

export function QpiMoreAct({ onOpen }: { onOpen: (rect: AnchorRect) => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  return (
    <span ref={ref}>
      <MkAction soft icon={sv(QPI_ICO.more, 15, 2.6)} label="More Options" onClick={() => {
        const b = ref.current?.querySelector('button')?.getBoundingClientRect();
        if (b) onOpen({ top: b.top, bottom: b.bottom, left: b.left, right: b.right });
      }} />
    </span>
  );
}
