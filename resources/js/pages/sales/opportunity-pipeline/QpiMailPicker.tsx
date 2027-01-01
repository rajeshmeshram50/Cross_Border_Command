import { useEffect, useRef } from 'react';
import CtcSignatoryPicker, { type CtcSignContact } from '../../clm/operations/CtcSignatoryPicker';
import { useSignerContacts } from '../../clm/operations/CtcESignRequest';
import type { SalesDocKind } from './salesDocActions';
import './salesOpportunities.css';

export type QpiMailTarget = { kind: SalesDocKind; id: number; code: string; label: string; customer: string; customerCode?: string };

export default function QpiMailPicker({ target, busy, onClose, onSend }: {
  target: QpiMailTarget;
  busy: boolean;
  onClose: () => void;
  onSend: (to?: string) => void;
}) {
  const { lists, ready } = useSignerContacts([{ key: 'buyer', sourceType: 'customer', sourceId: target.customerCode || undefined }]);
  const contacts: CtcSignContact[] = (lists.buyer ?? []).filter(c => c.name || c.email).map(c => ({
    name: String(c.name || c.email || ''),
    title: c.designation || undefined,
    email: c.email ? String(c.email) : undefined,
    phone: c.phone ? String(c.phone) : undefined,
    primary: !!c.is_primary,
  }));
  const fellBack = useRef(false);

  useEffect(() => {
    if (ready && !contacts.length && !fellBack.current) { fellBack.current = true; onSend(); }
  }, [ready, contacts.length, onSend]);

  if (!ready || !contacts.length) return null;
  const main = contacts.findIndex(c => c.primary && c.email);
  const at = main >= 0 ? main : contacts.findIndex(c => c.email);
  const doc = target.kind === 'pi' ? 'proforma invoice' : 'quotation';

  return (
    <CtcSignatoryPicker email code={target.label} title={target.customer}
      parties={[{ key: 'buyer', name: target.customer, role: 'Customer', code: target.customerCode || undefined, contacts }]}
      initial={at >= 0 ? { buyer: at } : undefined}
      copy={{
        sub: `Choose the customer contact who should receive the ${doc} PDF via email`,
        section: 'Customer Contact',
        sectionSub: `${contacts.length} contact person${contacts.length === 1 ? '' : 's'} · select one to receive the ${doc} PDF`,
        note: 'Fields marked * are required',
        empty: 'Select a contact person to see their details here.',
        tag: target.kind === 'pi' ? 'PI PDF' : 'Quotation PDF',
        menuClass: 'so-mail-menu', cardClass: 'so-mail-card',
      }}
      busy={busy} onClose={() => { if (!busy) onClose(); }} onSend={picked => onSend(picked.buyer?.email)} />
  );
}
