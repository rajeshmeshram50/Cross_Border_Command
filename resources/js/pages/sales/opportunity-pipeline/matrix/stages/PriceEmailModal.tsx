import { useState } from 'react';
import api from '../../../../../api';
import {
  MasterField, MasterFormGrid, MasterIcon, MasterInput, MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote, MasterTextarea, MkFile,
} from '../../../../../components/master-kit';
import { useToast } from '../../../../../contexts/ToastContext';
import CtcSignatoryPicker, { type CtcSignContact } from '../../../../clm/operations/CtcSignatoryPicker';
import { apiMessage, EMAIL_RE } from '../../../insights-productivity/meeting-planner/meetingModel';
import '../../salesOpportunities.css';

export type PriceEmailDraft = {
  id: number; code: string; version: string; product: string; productCode: string; party: string; partyCode?: string; contacts: CtcSignContact[];
  to: string; toName: string; subject: string; message: (name: string) => string;
};

const mailIcon = (size: number) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m22 7-10 6L2 7" /></svg>
);
const BAD_EMAIL = 'Enter a valid email address';
const emails = (text: string) => text.split(',').map(x => x.trim()).filter(Boolean);
const allValid = (list: string[]) => list.every(x => EMAIL_RE.test(x));

type Field = 'to' | 'cc' | 'subject' | 'message';

export default function PriceEmailModal({ draft, pdfBusy, onView, onDownload, onClose }: {
  draft: PriceEmailDraft; pdfBusy: 'view' | 'download' | null; onView: () => void; onDownload: () => void; onClose: () => void;
}) {
  const toast = useToast();
  const [form, setForm] = useState<Record<Field, string>>({ to: draft.to, cc: '', subject: draft.subject, message: draft.message(draft.toName) });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [sending, setSending] = useState(false);

  const set = (key: Field, value: string) => {
    setForm(prev => ({ ...prev, [key]: value }));
    setErrors(prev => ({ ...prev, [key]: undefined }));
  };

  const post = async (body: { to: string[]; cc: string[]; subject: string; message: string }, who: string) => {
    setSending(true);
    try {
      await api.post(`/sales/shared-prices/${draft.id}/email`, body);
      toast.success('Email sent', `${draft.version} quotation PDF emailed to ${who}`);
      onClose();
    } catch (e: any) {
      const missing = [404, 405].includes(e?.response?.status);
      toast.error('Email not sent', missing ? 'Emailing a shared price is not available on the server yet.' : apiMessage(e, 'Could not send the email — please try again.'));
      setSending(false);
    }
  };

  const send = () => {
    if (sending) return;
    const to = emails(form.to);
    const cc = emails(form.cc);
    const next: Partial<Record<Field, string>> = {};
    if (!to.length || !allValid(to)) next.to = BAD_EMAIL;
    if (!allValid(cc)) next.cc = BAD_EMAIL;
    if (!form.subject.trim()) next.subject = 'This field is required';
    if (!form.message.trim()) next.message = 'This field is required';
    setErrors(next);
    if (Object.keys(next).length) return;
    void post({ to, cc, subject: form.subject.trim(), message: form.message.trim() }, `${to[0]}${to.length > 1 ? ` +${to.length - 1}` : ''}`);
  };

  if (draft.contacts.some(c => c.email)) {
    const total = draft.contacts.length;
    return (
      <CtcSignatoryPicker email code={draft.productCode || draft.code} title={draft.product} busy={sending} onClose={onClose}
        parties={[{ key: 'customer', name: draft.party, role: 'Customer', code: draft.partyCode, contacts: draft.contacts }]}
        copy={{
          sub: `Choose the customer contact who should receive the ${draft.version} quotation PDF via email`,
          section: 'Customer Contact',
          sectionSub: `${total} contact person${total === 1 ? '' : 's'} · select one to receive the quotation PDF`,
          note: 'Fields marked * are required',
          empty: 'Select a contact person to see their details here.',
          tag: `${draft.version} PDF`,
          menuClass: 'so-mail-menu', cardClass: 'so-mail-card',
        }}
        onSend={({ customer: c }) => void post({ to: [c.email ?? ''], cc: [], subject: draft.subject, message: draft.message(c.name) }, `${c.name} (${c.email})`)} />
    );
  }

  return (
    <MasterPopup size="form" width={860} busy={sending} onClose={onClose} icon={mailIcon(22)} title="Send Product Quotation via Email"
      sub={[draft.code, draft.product, draft.version].filter(Boolean).join(' · ')}
      footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>The quotation PDF is attached automatically</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose} disabled={sending}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={sending} onClick={send}>{!sending && MasterIcon.send(14)}{sending ? 'Sending…' : 'Send Email'}</MasterPopupButton>
      </>}>
      <MasterPopupCard icon={mailIcon(13)} title="Email Details" sub="Recipient is pre-filled from the Purchase Decision Maker · separate multiple emails with commas">
        <MasterFormGrid cols={2}>
          <MasterField label="To" required error={errors.to}>
            <MasterInput placeholder="customer@company.com" value={form.to} disabled={sending} onChange={e => set('to', e.target.value)} />
          </MasterField>
          <MasterField label="CC" error={errors.cc}>
            <MasterInput placeholder="Optional" value={form.cc} disabled={sending} onChange={e => set('cc', e.target.value)} />
          </MasterField>
          <MasterField label="Subject" required className="mk-span-full" error={errors.subject}>
            <MasterInput placeholder="Subject" maxLength={200} value={form.subject} disabled={sending} onChange={e => set('subject', e.target.value)} />
          </MasterField>
          <MasterField label="Message" required className="mk-span-full" error={errors.message}>
            <MasterTextarea rows={9} value={form.message} disabled={sending} onChange={e => set('message', e.target.value)} />
          </MasterField>
          <MasterField label="Attachment" className="mk-span-full">
            <span className="so-s4-pdf"><MkFile name={`quotation_${String(draft.id).padStart(5, '0')}.pdf`} busy={pdfBusy} disabled={pdfBusy !== null} onView={onView} onDownload={onDownload} /></span>
          </MasterField>
        </MasterFormGrid>
      </MasterPopupCard>
    </MasterPopup>
  );
}
