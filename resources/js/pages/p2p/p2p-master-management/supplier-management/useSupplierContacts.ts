/* Supplier contact persons: the table rows, the add / edit popup and their saves.
 * The API keeps the first contact on the supplier's address (saved by the Address tab's save, passed in
 * as saveWithAddress) and every other contact under /vendors/{id}/contacts. On screen they are all alike. */
import { useRef, useState } from 'react';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import { useConfirm } from '../../../../contexts/ConfirmContext';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import type { ContactRow as PartyContactRow } from '../../../sales/core-masters/customer/partyFormKit';
import { apiFieldErrors, type FieldErrs } from './supplier-wizard-ui';
import type { PrimaryContactInput } from './supplier-wizard-fields';
import { storedFileName } from './useSupplierKyc';

/** A contact as the vendor API sends it (the address contact and each extra contact). */
export type ApiContact = {
  id?: number; contact_name?: string | null; designation?: string | null;
  contact_no?: string | null; email?: string | null; whatsapp_enabled?: boolean;
  attachment_path?: string | null; attachment_url?: string | null;
};

type ContactCore = { name: string; designation: string; phone: string; email: string; whatsapp: boolean; attachmentName: string };
type FirstContact = ContactCore & { attachmentHref: string };
type ExtraContact = ContactCore & { id: number; attachmentPath?: string; attachmentUrl?: string; attachmentFile?: File | null };

/* 422 keys of the contact APIs -> the shared contact popup's fields. */
const CONTACT_ERR_KEYS: Record<string, string> = {
  contact_name: 'cpName', designation: 'cpDesignation', contact_no: 'cpContact', email: 'cpEmail',
  'primary_address.contact_name': 'cpName', 'primary_address.designation': 'cpDesignation',
  'primary_address.contact_no': 'cpContact', 'primary_address.email': 'cpEmail',
};
const DELETE_CONFIRM = {
  title: 'Delete Contact Person?', confirmLabel: 'Delete', cancelLabel: 'Cancel', tone: 'danger', icon: 'delete-bin-line',
} as const;
const MULTIPART = { headers: { 'Content-Type': 'multipart/form-data' } };
const apiMessage = (err: unknown, fallback: string) =>
  (err as { response?: { data?: { message?: string } } })?.response?.data?.message || fallback;

const fileHref = (url?: string | null, path?: string | null) => url || (path ? resolveFileUrl(path) : '');

/** A supplier contact in the shape of the shared contact table / popup (contact only, no address). */
const toPartyContact = (id: string, c: ContactCore, cardUrl: string, domestic: boolean, cardFile?: File | null): PartyContactRow => ({
  id, type: '', line: '', country: domestic ? 'India' : '', state: '', city: '', pin: '',
  cpName: c.name, cpDesignation: c.designation, cpContact: c.phone, cpEmail: c.email, cpWhatsapp: c.whatsapp ? 'yes' : 'no',
  cardName: c.attachmentName, cardUrl, cardFile: cardFile ?? undefined,
});

const toExtra = (c: ApiContact & { id: number }): ExtraContact => ({
  id: c.id,
  name: c.contact_name ?? '',
  designation: c.designation ?? '',
  phone: c.contact_no ?? '',
  email: c.email ?? '',
  whatsapp: c.whatsapp_enabled ?? true,
  attachmentName: storedFileName(c.attachment_path),
  attachmentPath: c.attachment_path ?? undefined,
  attachmentUrl: c.attachment_url ?? undefined,
});

/** The contact's fields as the contacts API takes them. */
const contactForm = (c: Omit<ContactCore, 'attachmentName'>) => {
  const fd = new FormData();
  fd.append('contact_name', c.name);
  fd.append('designation', c.designation || '');
  fd.append('contact_no', c.phone || '');
  fd.append('email', c.email);
  fd.append('whatsapp_enabled', c.whatsapp ? '1' : '0');
  return fd;
};

export function useSupplierContacts(opts: {
  vendorId: number | null;
  domestic: boolean;
  setSaving: (v: boolean) => void;
  /** Saves the address with this as its contact (the Address tab's save, without its own spinner). */
  saveWithAddress: (p: PrimaryContactInput, onError?: (err: unknown) => void) => Promise<boolean>;
}) {
  const { vendorId, domestic, setSaving, saveWithAddress } = opts;
  const toast = useToast();
  const confirm = useConfirm();

  /* The address contact: its values (re-sent by Save & Next), the table row once saved, and its stored card. */
  const [contactName, setContactName] = useState('');
  const [designation, setDesignation] = useState('');
  const [contactNo, setContactNo] = useState('');
  const [email, setEmail] = useState('');
  const [whatsappEnabled, setWhatsappEnabled] = useState(true);
  const [firstSaved, setFirstSaved] = useState<FirstContact | null>(null);
  const [firstCardPath, setFirstCardPath] = useState('');
  const [firstCardUrl, setFirstCardUrl] = useState('');
  const [extraContacts, setExtraContacts] = useState<ExtraContact[]>([]);

  /* The popup: open, which contact it edits (null = a new one), and that contact's stored card. */
  const [popupOpen, setPopupOpen] = useState(false);
  const [editing, setEditing] = useState<PartyContactRow | null>(null);
  const [editingFirst, setEditingFirst] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const cardPath = useRef<string | undefined>(undefined);
  const savingRef = useRef(false);

  const setFirstValues = (c: Omit<ContactCore, 'attachmentName'>) => {
    setContactName(c.name); setDesignation(c.designation); setContactNo(c.phone); setEmail(c.email); setWhatsappEnabled(c.whatsapp);
  };

  /** Edit: the address contact and the extra contacts from the vendor record. */
  const fillFromVendor = (pa: ApiContact | null | undefined, extras: (ApiContact & { id: number })[] | undefined) => {
    if (pa) {
      const first = {
        name: pa.contact_name ?? '', designation: pa.designation ?? '', phone: pa.contact_no ?? '',
        email: pa.email ?? '', whatsapp: pa.whatsapp_enabled ?? true,
      };
      setFirstValues(first);
      setFirstCardPath(pa.attachment_path ?? '');
      setFirstCardUrl(pa.attachment_url ?? '');
      if (first.name.trim() || first.email.trim() || first.phone.trim()) {
        setFirstSaved({ ...first, attachmentName: storedFileName(pa.attachment_path), attachmentHref: fileHref(pa.attachment_url, pa.attachment_path) });
      }
    }
    setExtraContacts((extras ?? []).map(toExtra));
  };

  /** Add from a sourcing prefill: the address contact's name, phone and email. */
  const prefill = (p: { name: string; phone: string; email: string }) => {
    if (p.name) setContactName(p.name);
    if (p.phone) setContactNo(p.phone);
    if (p.email) setEmail(p.email);
  };

  /** The address contact as the Address tab's save sends it when nothing new is passed. */
  const firstInput = (): PrimaryContactInput => ({
    name: contactName, designation, phone: contactNo, email, whatsapp: whatsappEnabled,
    file: null, attachmentPath: firstCardPath,
  });

  /** After the address saved: keep its contact in step and show it as the first row. */
  const markFirstSaved = (p: PrimaryContactInput, saved?: { attachment_path?: string; attachment_url?: string }) => {
    setFirstCardPath(saved?.attachment_path ?? '');
    setFirstCardUrl(saved?.attachment_url ?? '');
    setFirstSaved({
      name: p.name, designation: p.designation, phone: p.phone, email: p.email, whatsapp: p.whatsapp,
      attachmentName: p.file?.name ?? storedFileName(saved?.attachment_path),
      attachmentHref: fileHref(saved?.attachment_url, saved?.attachment_path),
    });
    setFirstValues(p);
  };

  const openAdd = () => {
    setEditingId(null);
    setEditingFirst(!firstSaved);
    setEditing(null);
    cardPath.current = undefined;
    setPopupOpen(true);
  };
  const openEdit = (rowId: string) => {
    if (rowId === 'first') {
      setEditingId(null);
      setEditingFirst(true);
      cardPath.current = firstCardPath || undefined;
      setEditing(toPartyContact('first', {
        name: contactName, designation, phone: contactNo, email, whatsapp: whatsappEnabled,
        attachmentName: firstSaved?.attachmentName || '',
      }, fileHref(firstCardUrl, firstCardPath), domestic));
      setPopupOpen(true);
      return;
    }
    const c = extraContacts.find(x => x.id === Number(rowId));
    if (!c) return;
    setEditingId(c.id);
    setEditingFirst(false);
    cardPath.current = c.attachmentPath;
    setEditing(toPartyContact(String(c.id), c, fileHref(c.attachmentUrl, c.attachmentPath), domestic, c.attachmentFile));
    setPopupOpen(true);
  };

  /* The popup has checked the fields and the email clash; this saves on the server. */
  const saveOnce = async (rec: Omit<PartyContactRow, 'id'>): Promise<FieldErrs | void> => {
    if (!vendorId) { toast.error('Step blocked', 'Save Identity information first.'); return; }
    const c = {
      name: rec.cpName.trim(), designation: rec.cpDesignation.trim(), phone: rec.cpContact,
      email: rec.cpEmail.trim().toLowerCase(), whatsapp: rec.cpWhatsapp === 'yes',
    };
    const file = rec.cardFile ?? null;
    const keptPath = !file && rec.cardName ? cardPath.current : undefined;

    if (editingFirst) {
      let errs: FieldErrs = {};
      const ok = await saveWithAddress({ ...c, file, attachmentPath: keptPath }, e => { errs = apiFieldErrors(e, CONTACT_ERR_KEYS); });
      if (ok) { setPopupOpen(false); setEditingFirst(false); }
      return ok ? undefined : errs;
    }

    const fd = contactForm(c);
    if (file) fd.append('attachment', file);
    else if (keptPath) fd.append('attachment_path', keptPath);
    else fd.append('remove_attachment', '1');
    try {
      if (editingId !== null) {
        fd.append('_method', 'PUT');
        const { data } = await api.post<{ data: ApiContact & { id: number } }>(`/vendors/${vendorId}/contacts/${editingId}`, fd, MULTIPART);
        const saved = toExtra(data.data);
        setExtraContacts(prev => prev.map(x => x.id === editingId ? saved : x));
        toast.success('Contact updated', `${saved.name} updated`);
      } else {
        const { data } = await api.post<{ data: ApiContact & { id: number } }>(`/vendors/${vendorId}/contacts`, fd, MULTIPART);
        const saved = toExtra(data.data);
        setExtraContacts(prev => [...prev, saved]);
        toast.success('Contact saved', `${saved.name} added`);
      }
      setPopupOpen(false);
      setEditingId(null);
    } catch (err: unknown) {
      toast.error('Save failed', apiMessage(err, 'Could not save contact'));
      return apiFieldErrors(err, CONTACT_ERR_KEYS);
    }
  };
  // Ignore repeat clicks while a contact save is in flight (prevents duplicate contacts).
  const save = async (rec: Omit<PartyContactRow, 'id'>): Promise<FieldErrs | void> => {
    if (savingRef.current) return;
    savingRef.current = true;
    try { return await saveOnce(rec); }
    finally { savingRef.current = false; }
  };

  const removeExtra = async (id: number) => {
    const ok = await confirm({ ...DELETE_CONFIRM, message: 'This contact person will be permanently deleted from this supplier. This action cannot be undone.' });
    if (!ok) return;
    if (!vendorId) { setExtraContacts(prev => prev.filter(c => c.id !== id)); return; }
    setSaving(true);
    try {
      await api.delete(`/vendors/${vendorId}/contacts/${id}`);
      setExtraContacts(prev => prev.filter(c => c.id !== id));
      toast.success('Contact deleted', 'Contact person removed');
    } catch (err: unknown) {
      toast.error('Delete failed', apiMessage(err, 'Could not delete contact'));
    } finally {
      setSaving(false);
    }
  };

  /* Deleting the address contact promotes the next one: copy its card, delete its row (frees the email), save it. */
  const removeFirst = async () => {
    const next = extraContacts[0];
    if (!next || !vendorId) return;
    const ok = await confirm({ ...DELETE_CONFIRM, message: `This contact person will be permanently deleted from this supplier. ${next.name} becomes the first contact. This action cannot be undone.` });
    if (!ok) return;
    setSaving(true);
    try {
      let card: File | null = next.attachmentFile ?? null;
      const cardHref = fileHref(next.attachmentUrl, next.attachmentPath);
      if (!card && cardHref) {
        try {
          const res = await fetch(cardHref);
          if (!res.ok) throw new Error(String(res.status));
          const blob = await res.blob();
          card = new File([blob], next.attachmentName || 'business-card', { type: blob.type });
        } catch {
          toast.error('Delete failed', `Could not copy ${next.name}’s business card, so nothing was changed. Please try again.`);
          return;
        }
      }
      await api.delete(`/vendors/${vendorId}/contacts/${next.id}`);
      const moved = await saveWithAddress({ name: next.name, designation: next.designation, phone: next.phone, email: next.email, whatsapp: next.whatsapp, file: card });
      if (moved) {
        setExtraContacts(prev => prev.filter(c => c.id !== next.id));
        return;
      }
      // Put the contact back as it was (new id; same details and card).
      const fd = contactForm(next);
      if (card) fd.append('attachment', card);
      const { data } = await api.post<{ data: ApiContact & { id: number } }>(`/vendors/${vendorId}/contacts`, fd, MULTIPART);
      const restored = toExtra(data.data);
      setExtraContacts(prev => prev.map(c => c.id === next.id ? restored : c));
    } catch (err: unknown) {
      toast.error('Delete failed', apiMessage(err, 'Could not delete contact'));
    } finally {
      setSaving(false);
    }
  };

  /* The table rows: the address contact first, then the extra contacts. */
  const rows: PartyContactRow[] = [
    ...(firstSaved ? [toPartyContact('first', firstSaved, firstSaved.attachmentHref, domestic)] : []),
    ...extraContacts.map(c => toPartyContact(String(c.id), c, fileHref(c.attachmentUrl, c.attachmentPath), domestic)),
  ];
  /* Emails the popup must refuse: every other contact's (each contact needs its own email). */
  const emailsInUse = [
    ...(editingFirst ? [] : [email]),
    ...extraContacts.filter(c => c.id !== editingId).map(c => c.email),
  ].map(e => (e ?? '').trim().toLowerCase()).filter(Boolean);

  return {
    /* The address contact's values (summary, Save & Next, onSubmit). */
    contactName, designation, contactNo, email, whatsappEnabled,
    contactNames: [contactName, ...extraContacts.map(c => c.name)].map(n => (n ?? '').trim()).filter(Boolean),
    fillFromVendor, prefill, firstInput, markFirstSaved,
    /* Props for Stage1AddressContacts. */
    table: {
      rows,
      onAdd: openAdd,
      onEdit: openEdit,
      onDel: (rowId: string) => { void (rowId === 'first' ? removeFirst() : removeExtra(Number(rowId))); },
    },
    /* Props for LocationSubModal, while it is open. */
    popupOpen,
    popup: { editing, existingEmails: emailsInUse, onClose: () => setPopupOpen(false), onSave: save },
  };
}
