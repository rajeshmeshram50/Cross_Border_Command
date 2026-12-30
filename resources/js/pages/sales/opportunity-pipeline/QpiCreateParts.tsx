import { useId, useRef, type ReactNode } from 'react';
import { MasterIcon, MasterFormGrid, MasterFieldSkeleton } from '../../../components/master-kit';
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

export function QpiAutoField({ value, sub, placeholder }: { value?: string; sub?: string; placeholder?: string }) {
  return (
    <div className="qpi-frozen">
      <span className="qpi-frozen__val">
        {value ? <span className="qpi-frozen__t" title={value}>{value}</span> : <span className="qpi-frozen__none">{placeholder}</span>}
        {value && sub && <span className="qpi-frozen__sub">{sub}</span>}
      </span>
      <span className="qpi-frozen__tag">{MasterIcon.lock(10, 2.6)} AUTO</span>
    </div>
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
            <span className={`qpi-gsttag${intra ? '' : ' is-igst'}`}>{intra ? 'CGST + SGST · Intra-state' : 'IGST · Inter-state'}</span>
          </> : <span className="qpi-gref__na">Select customer</span>}
        </span>
      </span>
    </div>
  );
}

export function QpiHeadRef({ icon, label, value, sub }: { icon: ReactNode; label: string; value: string; sub?: string }) {
  return (
    <div className="qpi-hd-ref">
      <span className="qpi-hd-ref__ic">{icon}</span>
      <div><small>{label}</small><b title={value}>{value}</b>{sub && <em title={sub}>{sub}</em>}</div>
    </div>
  );
}

export function QpiTerms({ noun, terms, setTerms }: { noun: string; terms: string; setTerms: (s: string) => void }) {
  const id = useId();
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
    <div className="qpi-terms">
      <label className="qpi-terms__lbl" htmlFor={id}>Terms &amp; Condition</label>
      <textarea id={id} className="qpi-terms__ta" placeholder={`Enter ${noun} terms & conditions…`} value={terms} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

export function BasicFormSkeleton() {
  return (
    <MasterFormGrid cols={4}>
      {Array.from({ length: 9 }).map((_, i) => <MasterFieldSkeleton key={i} />)}
    </MasterFormGrid>
  );
}
