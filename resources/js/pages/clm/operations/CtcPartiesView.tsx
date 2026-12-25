import { useEffect, useState, type ReactNode } from 'react';
import { MasterPopup, MasterPopupButton, MasterPopupNote, MasterIcon, MasterHeaderButton, MkRow, MkPill, MkClip, MkDash } from '../../../components/master-kit';
import Tooltip from '../../../components/ui/Tooltip';
import api from '../../../api';
import './ctc.css';

export type CtcPartyRow = {
  name: string; initials: string; country: string; phone: string; email: string;
  badge: string; referred: string; sourceType?: string; sourceId?: string | number;
};

type CommonProps = {
  parties: CtcPartyRow[];
  locked?: boolean;
  onRemove?: (index: number) => void;
};

const svg = (d: ReactNode, w = 2) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const I = {
  plus: svg(<><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></>, 2.6),
  lock: svg(<><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>, 2.4),
  trash: svg(<><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6" /><path d="M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /></>),
  edit: svg(<><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" /></>),
  eye: svg(<><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></>),
  tag: svg(<><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></>),
  phone: svg(<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />),
  mail: svg(<><rect x="2" y="4" width="20" height="16" rx="2" /><polyline points="22 6 12 13 2 6" /></>),
  pin: svg(<><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></>),
  user: svg(<><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>),
  users: svg(<><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>),
};

const PAGE = 5;
const has = (v?: string) => !!v && v !== '—';
const kindOf = (p: CtcPartyRow): string => {
  const k = (p.sourceType || p.badge || '').toLowerCase();
  return k === 'buyer' || k === 'customer' ? 'Customer' : k === 'supplier' || k === 'vendor' ? 'Supplier' : k === 'consignee' ? 'Consignee' : (p.badge || 'Party');
};

const contactKey = (p: CtcPartyRow): string => `${(p.sourceType || p.badge || '').toLowerCase()}:${p.sourceId ?? ''}`;

function useContacts(parties: CtcPartyRow[]): Record<string, string> {
  const [map, setMap] = useState<Record<string, string>>({});
  const keys = parties.map(contactKey).join('|');
  useEffect(() => {
    let alive = true;
    parties.forEach(p => {
      const k = contactKey(p);
      if (p.sourceId == null || p.sourceId === '' || k in map) return;
      api.get<{ data?: { name?: string; is_primary?: boolean }[] }>('/clm/ctc-contracts/contact-persons', { params: { type: (p.sourceType || p.badge || '').toLowerCase(), id: p.sourceId } })
        .then(({ data }) => {
          const list = data?.data ?? [];
          const name = (list.find(c => c.is_primary) ?? list[0])?.name ?? '';
          if (alive) setMap(m => ({ ...m, [k]: String(name || '') }));
        })
        .catch(() => { if (alive) setMap(m => ({ ...m, [k]: '' })); });
    });
    return () => { alive = false; };
  }, [keys]); // eslint-disable-line react-hooks/exhaustive-deps
  return map;
}

function PartyCard({ p, index, contact, onRemove }: { p: CtcPartyRow; index: number; contact?: string; onRemove?: () => void }) {
  const tile = (icon: ReactNode, label: string, value: string | undefined) => (
    <div className="cpc-tile">
      <span className="cpc-tile__ic">{icon}</span>
      <span className="cpc-tile__t"><small>{label}</small><b className={has(value) ? '' : 'is-nil'} title={has(value) ? value : undefined}>{has(value) ? value : 'Not available'}</b></span>
    </div>
  );
  return (
    <div className="cpc-card">
      <div className="cpc-hero">
        <span className="cpc-hero__no">#{index + 1}</span>
        <span className="cpc-hero__av">{p.initials}</span>
        <div className="cpc-hero__b">
          <b title={p.name}>{p.name}</b>
          <div className="cpc-hero__chips">
            {p.sourceId != null && <span className="cpc-code">{p.sourceId}</span>}
            <span className="cpc-type">{kindOf(p)}</span>
          </div>
        </div>
        {onRemove && (
          <Tooltip label="Remove counterparty">
            <button type="button" className="cpc-hero__rm" aria-label={`Remove ${p.name}`} onClick={onRemove}>{I.trash}</button>
          </Tooltip>
        )}
      </div>
      <div className="cpc-ref"><span>{I.tag}Referred as</span><b title={p.referred}>{p.referred || '—'}</b></div>
      <div className="cpc-grid">
        {tile(I.user, 'Contact Person', contact)}
        {tile(I.phone, 'Phone', p.phone)}
        {tile(I.mail, 'Email', p.email)}
        {tile(I.pin, 'Location', p.country)}
      </div>
    </div>
  );
}

export function CtcPartyCards({ parties, locked, canAdd = true, onAdd, onRemove }: CommonProps & { canAdd?: boolean; onAdd?: () => void }) {
  const contacts = useContacts(parties);
  return (
    <div className="cpc">
      <div className="cpc-hd">
        <span className="cpc-hd__t"><b>Counterparties</b><i>{parties.length}</i></span>
        {locked
          ? <span className="cpc-hd__lk" title="Counterparties are locked once the contract is sent for internal approval">{I.lock}Locked</span>
          : canAdd && onAdd && <MasterHeaderButton onClick={onAdd}>{I.plus}Add Counterparty</MasterHeaderButton>}
      </div>
      {parties.map((p, i) => (
        <PartyCard key={`${p.sourceType}-${p.sourceId}-${i}`} p={p} index={i} contact={contacts[contactKey(p)]} onRemove={!locked && onRemove ? () => onRemove(i) : undefined} />
      ))}
    </div>
  );
}

export function CtcPartyTable({ parties, locked, zIndex, onEdit, onRemove }: CommonProps & { zIndex?: number; onEdit?: (index: number) => void }) {
  const [page, setPage] = useState(1);
  const [viewIdx, setViewIdx] = useState<number | null>(null);
  const pages = Math.max(1, Math.ceil(parties.length / PAGE));
  const safe = Math.min(page, pages);
  const start = (safe - 1) * PAGE;
  const rows = parties.slice(start, start + PAGE);
  const viewing = viewIdx != null ? parties[viewIdx] : null;
  const contacts = useContacts(parties);
  return (
    <div className="cpt-wrap">
      <table className="cpt">
        <colgroup><col className="cpt-c1" /><col /><col className="cpt-c3" /><col className="cpt-c4" /><col className="cpt-c5" /></colgroup>
        <thead>
          <tr><th className="c">Sr. No</th><th>Counterparty</th><th className="c">Referred As</th><th className="c">Contact Person</th><th className="c">Action</th></tr>
        </thead>
        <tbody>
          {rows.map((p, k) => {
            const i = start + k;
            return (
              <tr key={`${p.sourceType}-${p.sourceId}-${i}`}>
                <td className="c"><span className="cpt-sr">{i + 1}</span></td>
                <td>
                  <div className="cpt-p">
                    <span className="cpt-av">{p.initials}</span>
                    <div className="cpt-b">
                      <b title={p.name}>{p.name}</b>
                      <MkRow>
                        {p.sourceId != null && <MkPill tone="teal" icon={I.tag}>{p.sourceId}</MkPill>}
                        <MkPill tone="teal" dot>{kindOf(p)}</MkPill>
                      </MkRow>
                    </div>
                  </div>
                </td>
                <td className="c">{p.referred ? <MkPill tone="teal" dot title={p.referred}><MkClip text={p.referred} max={22} /></MkPill> : <MkDash />}</td>
                <td className="c">
                  <div className="cpt-ct">
                    <b title={contacts[contactKey(p)] || undefined}>{contacts[contactKey(p)] || '—'}</b>
                    <small title={has(p.email) ? p.email : has(p.phone) ? p.phone : undefined}>{has(p.email) ? p.email : has(p.phone) ? p.phone : ''}</small>
                  </div>
                </td>
                <td className="c">
                  <div className="cpt-acts">
                    {!locked && onEdit && (
                      <Tooltip label="Edit counterparty">
                        <button type="button" className="cpt-act is-main" aria-label={`Edit ${p.name}`} onClick={() => onEdit(i)}>{I.edit}</button>
                      </Tooltip>
                    )}
                    <Tooltip label="View counterparty">
                      <button type="button" className="cpt-act" aria-label={`View ${p.name}`} onClick={() => setViewIdx(i)}>{I.eye}</button>
                    </Tooltip>
                    {!locked && onRemove && (
                      <Tooltip label="Remove counterparty">
                        <button type="button" className="cpt-act" aria-label={`Remove ${p.name}`} onClick={() => onRemove(i)}>{I.trash}</button>
                      </Tooltip>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="cpt-ft">
        <span>Showing <b>{parties.length ? start + 1 : 0}–{Math.min(start + PAGE, parties.length)}</b> of <b>{parties.length}</b> {parties.length === 1 ? 'entry' : 'entries'}</span>
        <div className="cpt-pg">
          <button type="button" disabled={safe <= 1} onClick={() => setPage(safe - 1)}>Prev</button>
          {Array.from({ length: pages }, (_, n) => (
            <button type="button" key={n} className={n + 1 === safe ? 'is-on' : ''} onClick={() => setPage(n + 1)}>{n + 1}</button>
          ))}
          <button type="button" disabled={safe >= pages} onClick={() => setPage(safe + 1)}>Next</button>
        </div>
      </div>
      {viewing && viewIdx != null && (
        <MasterPopup className="ctc-pop" size="medium" width={520} zIndex={zIndex} icon={I.users}
          title={`Counterparty · ${viewing.sourceId ?? ''}`} sub={`${kindOf(viewing)} on this contract`}
          onClose={() => setViewIdx(null)}
          footerStart={<MasterPopupNote icon={MasterIcon.info()}>Read-only · details come from the {kindOf(viewing).toLowerCase()} master</MasterPopupNote>}
          footer={<MasterPopupButton primary onClick={() => setViewIdx(null)}>Close</MasterPopupButton>}>
          <PartyCard p={viewing} index={viewIdx} contact={contacts[contactKey(viewing)]} />
        </MasterPopup>
      )}
    </div>
  );
}
