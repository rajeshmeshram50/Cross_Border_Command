import { useRef, type ReactNode } from 'react';
import { MasterIcon, MasterFormGrid, MasterFieldSkeleton, MasterField, MasterTextarea, MkPill } from '../../../components/master-kit';
import { Shimmer } from '../../../components/ui/Shimmer';
import { useToast } from '../../../contexts/ToastContext';
import { TERMS_MAX_LEN, TERMS_LIMIT_MSG } from './qpiFormModel';

export function QpiSection({ id, icon, kicker, title, sub, end, open, onToggle, children }: {
  id: string; icon: ReactNode; kicker: string; title: string; sub: string; end?: ReactNode;
  open: boolean; onToggle: () => void; children: ReactNode;
}) {
  return (
    <section className={`qpi-box${open ? '' : ' is-collapsed'}`} data-field={id}>
      <div className="qpi-box__hd" role="button" tabIndex={0} aria-expanded={open} onClick={onToggle}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } }}>
        <span className="qpi-box__ico">{icon}</span>
        <span className="qpi-box__mid">
          <span className="qpi-box__row">
            <span className="qpi-box__kick">{kicker}</span><span className="qpi-box__sep" /><span className="qpi-box__title" title={title}>{title}</span>
          </span>
          <span className="qpi-box__sub" title={sub}>{sub}</span>
        </span>
        <span className="qpi-box__end">
          {end}
          <span className="qpi-box__tg">{MasterIcon.chevronDown(10, 2.8)}</span>
        </span>
      </div>
      <div className="qpi-box__bd">{children}</div>
    </section>
  );
}

export function QpiGstRef({ code, intra }: { code?: string; intra: boolean }) {
  return (
    <div className="qpi-gref">
      <span className="qpi-gref__ico">{MasterIcon.mapPin(14, 2.3)}</span>
      <span className="qpi-gref__txt">
        <span className="qpi-gref__l">GST State Code</span>
        <span className="qpi-gref__v">
          {code ? <>
            <b>{code}</b>
            <MkPill tone={intra ? 'green' : 'sky'}>{intra ? 'CGST + SGST · Intra-state' : 'IGST · Inter-state'}</MkPill>
          </> : <span className="qpi-gref__na">Select customer</span>}
        </span>
      </span>
    </div>
  );
}

export function QpiHeadRef({ icon, label, value, sub, loading }: { icon: ReactNode; label: string; value: string; sub?: string; loading?: boolean }) {
  return (
    <div className="qpi-hd-ref">
      <span className="qpi-hd-ref__ic">{icon}</span>
      <div>
        <small>{label}</small>
        {loading
          ? <><Shimmer width={96} height={12} radius={4} /><Shimmer width={60} height={9} radius={4} /></>
          : <><b title={value}>{value}</b>{sub && <em title={sub}>{sub}</em>}</>}
      </div>
    </div>
  );
}

const PSKEL_COLS = ['60%', '100%', '70%', '55%', '70%', '55%', '70%', '70%'];

export function QpiProductsSkeleton() {
  return (
    <div className="qpi-pskel" aria-hidden="true">
      <Shimmer width="48%" height={12} radius={4} />
      <div className="qpi-pskel__tbl">
        <Shimmer height={52} radius={0} />
        {Array.from({ length: 3 }).map((_, r) => (
          <div key={r} className="qpi-pskel__row">
            {PSKEL_COLS.map((w, c) => <Shimmer key={c} width={w} height={c === 1 ? 30 : 14} radius={c === 1 ? 8 : 4} />)}
          </div>
        ))}
      </div>
      <div className="qpi-sum">
        <div className="qpi-sum__chg">
          <MasterFormGrid cols={3}>{[0, 1, 2].map(i => <MasterFieldSkeleton key={i} height={42} />)}</MasterFormGrid>
          <Shimmer height={40} radius={10} />
        </div>
        <div className="qpi-pskel__tot">{[0, 1, 2, 3].map(i => <Shimmer key={i} height={i === 3 ? 48 : 36} radius={10} />)}</div>
      </div>
    </div>
  );
}

export function QpiTerms({ noun, terms, setTerms }: { noun: string; terms: string; setTerms: (s: string) => void }) {
  const toast = useToast();
  const toastAt = useRef(0);
  const onChange = (next: string) => {
    if (next.length > TERMS_MAX_LEN) {
      setTerms(next.slice(0, TERMS_MAX_LEN));
      const now = performance.now();
      if (now - toastAt.current > 3000) {
        toastAt.current = now;
        toast.error('Character limit reached', TERMS_LIMIT_MSG);
      }
      return;
    }
    setTerms(next);
  };
  return (
    <MasterField label="Terms & Condition">
      <MasterTextarea rows={10} className="qpi-terms-ta" aria-label="Terms & Condition" placeholder={`Enter ${noun} terms & conditions…`} value={terms} onChange={(e) => onChange(e.target.value)} />
    </MasterField>
  );
}

export function BasicFormSkeleton() {
  return (
    <MasterFormGrid cols={4}>
      {Array.from({ length: 9 }).map((_, i) => <MasterFieldSkeleton key={i} />)}
    </MasterFormGrid>
  );
}
