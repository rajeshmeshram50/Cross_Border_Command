import './evidence-vault.css';

const repeat = (n: number, cls: string) => Array.from({ length: n }, (_, i) => <div key={i} className={`${cls} evv-sk`} />);

export function VaultSkeleton() {
  return (
    <div className="evv-skel" aria-busy="true">
      <div className="evv-skel__groups">{repeat(2, 'evv-skel__group')}</div>
      <div className="evv-skel__kpis">{repeat(6, 'evv-skel__kpi')}</div>
      <div className="evv-skel__tabs">{repeat(3, 'evv-skel__tab')}</div>
      <div className="evv-skel__section evv-sk" />
      <div className="evv-skel__table">
        <div className="evv-skel__thead evv-sk" />
        {repeat(6, 'evv-skel__row')}
      </div>
    </div>
  );
}
