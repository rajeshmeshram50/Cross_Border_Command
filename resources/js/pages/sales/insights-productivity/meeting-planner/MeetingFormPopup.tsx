/**
 * Add / Edit meeting. Add runs Step 1 (mode) → Step 2 (opportunity link) → the form;
 * Edit opens the form straight away.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  MasterDateField, MasterPicker, MasterPopup, MasterPopupCard, MasterPopupButton, MasterPopupNote,
  MasterFormGrid, MasterField, MasterInput, MasterTextarea, MasterSelectField, MasterIcon, MkCode, MkTwoLine,
} from '../../../../components/master-kit';
import { useToast } from '../../../../contexts/ToastContext';
import { meetingsApi } from '../salesTodoApi';
import { ModeChoice, ModeChoices, TimeField } from './MeetingBits';
import { OPTIONS_FAILED, useMeetingOptions, useMeetingOpportunities, type MeetingOpp } from './meetingOptions';
import {
  AGENDA_MAX, addDays, DAY_END, DAY_START, EMAIL_RE, START_MAX, TIME_STEP, URL_RE,
  agendaError, apiErrors, apiMessage, dmy, fromMin, nextStepNow, phoneError, slot, textError, toMeeting, toMin, toPayload, todayIso,
  type Meeting, type MeetingMode,
} from './meetingModel';

type Step = 'mode' | 'link' | 'form';
type Fields = { name: string; email: string; phone: string; platform: string; link: string; venue: string; date: string; start: string; end: string; agenda: string };
type FieldKey = keyof Fields;
type ErrorKey = FieldKey | 'opp';

/** API field → form field, for 422 errors. */
const API_FIELD: Record<string, ErrorKey> = {
  opp_id: 'opp',
  customer: 'name', person_name: 'name', email: 'email', contact: 'phone', platform: 'platform', link: 'link', venue: 'venue',
  date: 'date', start_time: 'start', end_time: 'end', agenda: 'agenda',
};

const maxHm = (a: string, b: string) => (toMin(a) >= toMin(b) ? a : b);

export default function MeetingFormPopup({ preset, editing, preDate, opp, onClose, onSaved }: {
  /** Mode chosen before opening (the tab's empty-state / calendar button): skips Step 1. */
  preset?: MeetingMode;
  editing?: Meeting | null;
  /** Calendar day the meeting was added from. */
  preDate?: string;
  opp?: MeetingOpp;
  onClose: () => void;
  onSaved: (m: Meeting, created: boolean) => void;
}) {
  const toast = useToast();
  const today = todayIso();
  /* After the last start slot (START_MAX) today has no times left, so a new meeting starts on tomorrow. */
  const firstFreeDay = toMin(nextStepNow()) > toMin(START_MAX) ? addDays(today, 1) : today;
  const [step, setStep] = useState<Step>(editing ? 'form' : preset ? 'link' : 'mode');
  const [mode, setMode] = useState<MeetingMode | null>(editing?.mode ?? preset ?? null);
  const [link, setLink] = useState<'with' | 'without' | null>(opp ? 'with' : null);
  const [pickedOpp, setPickedOpp] = useState<MeetingOpp | null>(null);
  const [oppSearch, setOppSearch] = useState('');
  const opps = useMeetingOpportunities(!editing && !opp && link === 'with', oppSearch);

  const [f, setF] = useState<Fields>(() => editing
    ? { name: editing.personName, email: (editing.email || '').toLowerCase(), phone: editing.phone, platform: editing.platform, link: editing.link, venue: editing.venue, date: editing.date, start: editing.start, end: editing.end, agenda: editing.agenda }
    : { name: opp?.person ?? '', email: (opp?.email ?? '').toLowerCase(), phone: opp?.phone ?? '', platform: '', link: '', venue: '', date: preDate && preDate >= today ? preDate : firstFreeDay, start: '', end: '', agenda: '' });
  const [err, setErr] = useState<Partial<Record<ErrorKey, string>>>({});
  const [saving, setSaving] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  const set = (k: FieldKey, v: string) => { setF(p => ({ ...p, [k]: v })); setErr(p => (p[k] ? { ...p, [k]: '' } : p)); };

  const virt = mode === 'virtual';
  const newOpp = link === 'with' ? opp ?? pickedOpp : null;
  const linkedOpp = editing?.oppId ? { id: editing.oppId, date: editing.oppDate, customer: editing.customerName || editing.personName } : newOpp;
  const withOpp = editing ? !!editing.oppId : link === 'with';
  const pickable = !editing && !opp && link === 'with';
  /* Add and Edit share one rule (prototype mtfForm): no past date, and on today no start slot that has passed.
     Editing does not exempt the saved date or slot: a past one has to be moved to a time still ahead. */
  const minDate = today;
  const startMin = f.date === today ? maxHm(DAY_START, nextStepNow()) : DAY_START;
  const endMin = f.start ? fromMin(Math.min(toMin(f.start) + TIME_STEP, toMin(DAY_END))) : startMin;

  const lists = useMeetingOptions();
  const allowed = useMemo(() => (virt ? lists.options?.platforms : lists.options?.meeting_types) ?? [], [virt, lists.options]);
  const options = useMemo(() => allowed.map(v => ({ value: v, label: v })), [allowed]);
  /* A meeting saved with a platform / type the API no longer accepts: clear it and ask for a current one,
     instead of letting the save fail on the server. */
  useEffect(() => {
    if (!editing?.platform || !allowed.length || allowed.includes(editing.platform)) return;
    setF(p => (p.platform === editing.platform ? { ...p, platform: '' } : p));
    setErr(p => ({ ...p, platform: `“${editing.platform}” is no longer offered. Select a current ${virt ? 'platform' : 'meeting type'}` }));
  }, [editing, allowed, virt]);

  const oppOptions = useMemo(() => {
    const list = pickedOpp && !oppSearch && !opps.items.some(o => o.id === pickedOpp.id) ? [...opps.items, pickedOpp] : opps.items;
    return list.map(o => ({
      value: o.id, title: o.customer || o.id, code: o.id, sub: o.date ? dmy(o.date) : null,
      meta: [{ icon: MasterIcon.user(11), text: o.person !== o.customer ? o.person : '' }, { icon: MasterIcon.phone(11), text: o.phone }, { icon: MasterIcon.mail(11), text: o.email }],
    }));
  }, [opps.items, pickedOpp, oppSearch]);

  const applyOpp = (next: MeetingOpp | null) => {
    const swap = (now: string, before = '', after = '') => (after || (now === before ? '' : now));
    setF(p => ({ ...p, name: swap(p.name, pickedOpp?.person, next?.person), email: swap(p.email, pickedOpp?.email, next?.email), phone: swap(p.phone, pickedOpp?.phone, next?.phone) }));
    setErr(p => ({ ...p, opp: '', name: '', email: '', phone: '' }));
    setPickedOpp(next);
  };

  const pickOpp = (id?: string) => {
    const next = opps.items.find(o => o.id === id);
    if (next && next.id !== pickedOpp?.id) applyOpp(next);
  };

  const onStart = (v: string) => {
    setF(p => {
      const next = { ...p, start: v };
      if (v && (!p.end || toMin(p.end) <= toMin(v))) next.end = fromMin(Math.min(toMin(v) + 60, toMin(DAY_END)));
      return next;
    });
    setErr(p => ({ ...p, start: '', end: '' }));
  };

  const validate = () => {
    const e: Partial<Record<ErrorKey, string>> = {};
    if (pickable && !pickedOpp) e.opp = 'Select an opportunity';
    e.name = textError(f.name, 'Person name', 3, 255);
    if (!f.email.trim()) e.email = 'Email is required';
    else if (!EMAIL_RE.test(f.email.trim())) e.email = 'Enter a valid email';
    e.phone = phoneError(f.phone);
    if (virt) {
      if (!f.platform) e.platform = err.platform || 'Select a platform';
      if (!f.link.trim()) e.link = 'Meeting link is required';
      else if (!URL_RE.test(f.link.trim())) e.link = 'Enter a valid link (https://…)';
    } else {
      if (!f.platform) e.platform = err.platform || 'Select a meeting type';
      e.venue = textError(f.venue, 'Venue', 3, 1000);
    }
    if (!f.date) e.date = 'Pick a meeting date';
    else if (f.date < minDate) e.date = 'Pick today or a later date';
    if (!f.start) e.start = 'Select a start time';
    else if (f.date === today && toMin(f.start) < toMin(nextStepNow()) - TIME_STEP) e.start = 'This start time has already passed';
    if (!f.end) e.end = 'Select an end time';
    else if (f.start && toMin(f.end) <= toMin(f.start)) e.end = 'End time must be after start time';
    e.agenda = agendaError(f.agenda);
    const clean = Object.fromEntries(Object.entries(e).filter(([, v]) => v)) as Partial<Record<ErrorKey, string>>;
    setErr(clean);
    return clean;
  };

  const focusFirst = (keys: string[]) => window.requestAnimationFrame(() => {
    const el = keys.map(k => bodyRef.current?.querySelector(`[data-field="${k}"]`)).find(Boolean) as HTMLElement | undefined;
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });

  const save = async () => {
    if (saving || !mode) return;
    const bad = validate();
    if (Object.keys(bad).length) {
      toast.warning('Fill the highlighted fields', `${Object.keys(bad).length} field${Object.keys(bad).length > 1 ? 's need' : ' needs'} attention before the meeting can be ${editing ? 'updated' : 'scheduled'}.`);
      focusFirst(Object.keys(bad));
      return;
    }
    const values = {
      personName: f.name.trim(), email: f.email.trim(), phone: f.phone.trim(), platform: f.platform,
      link: virt ? f.link.trim() : '', venue: virt ? '' : f.venue.trim(), date: f.date, start: f.start, end: f.end, agenda: f.agenda.trim(),
    };
    setSaving(true);
    try {
      const row = editing
        ? await meetingsApi.update(editing.id, toPayload(editing, values))
        : await meetingsApi.create({
            type: mode, customer: newOpp && !textError(newOpp.customer, 'Customer', 3, 255) ? newOpp.customer.trim() : values.personName,
            ...(newOpp ? { opp_id: newOpp.id, opp_date: newOpp.date || undefined } : {}), person_name: values.personName, email: values.email, contact: values.phone, platform: values.platform,
            date: values.date, start_time: values.start, end_time: values.end, agenda: values.agenda,
            ...(virt ? { link: values.link } : { venue: values.venue }),
          });
      const m = toMeeting(row);
      toast.success(`Meeting ${m.code} ${editing ? 'updated' : 'scheduled'}`, `${dmy(m.date)} · ${slot(m)}`);
      onSaved(m, !editing);
    } catch (e) {
      const byField = apiErrors(e);
      const mapped = Object.fromEntries(Object.entries(byField).filter(([k]) => API_FIELD[k]).map(([k, v]) => [API_FIELD[k], v]));
      if (Object.keys(mapped).length) { setErr(p => ({ ...p, ...mapped })); focusFirst(Object.keys(mapped)); }
      toast.error(editing ? `Could not update ${editing.code}` : 'Could not schedule the meeting', apiMessage(e, 'Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  /* ── Step 1: mode ── */
  if (step === 'mode') {
    return (
      <MasterPopup size="medium" formHeader width={860} className="mk-mt-fade" icon={MasterIcon.calendar(null)} title="Add Meeting" sub="Step 1 of 2 · Choose the meeting mode" onClose={onClose}
        footerStart={<MasterPopupNote icon={MasterIcon.info()}>Select a meeting mode to continue</MasterPopupNote>}
        footer={<>
          <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
          <MasterPopupButton primary disabled={!mode} onClick={() => setStep(opp ? 'form' : 'link')}>Continue{MasterIcon.chevronRight(14, 2.4)}</MasterPopupButton>
        </>}>
        <MasterPopupCard icon={MasterIcon.calendar(null)} title="Meeting Mode" sub="How will this meeting take place?">
          <ModeChoices>
            <ModeChoice icon={MasterIcon.video(null)} title="Virtual Meeting" desc="Online call on Google Meet, Teams, Zoom or another platform" selected={mode === 'virtual'} onSelect={() => setMode('virtual')} />
            <ModeChoice icon={MasterIcon.mapPin(null)} title="Physical Meeting" desc="In-person meeting, client visit or site visit at a venue" selected={mode === 'physical'} onSelect={() => setMode('physical')} />
          </ModeChoices>
        </MasterPopupCard>
      </MasterPopup>
    );
  }

  /* ── Step 2: opportunity link ── */
  if (step === 'link') {
    return (
      <MasterPopup size="medium" formHeader width={860} className="mk-mt-fade" icon={virt ? MasterIcon.video(null) : MasterIcon.mapPin(null)} title={`Add ${virt ? 'Virtual' : 'Physical'} Meeting`} sub="Step 2 of 2 · Link the meeting to an opportunity" onClose={onClose}
        footerStart={<MasterPopupNote icon={MasterIcon.info()}>Select an option to open the meeting form</MasterPopupNote>}
        footer={<>
          <MasterPopupButton onClick={() => setStep('mode')}>{MasterIcon.chevronLeft(14, 2.4)}Back</MasterPopupButton>
          <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
          <MasterPopupButton primary disabled={!link} onClick={() => setStep('form')}>Continue{MasterIcon.chevronRight(14, 2.4)}</MasterPopupButton>
        </>}>
        <MasterPopupCard icon={MasterIcon.target(null)} title="Opportunity Link" sub="Schedule this meeting against a sales opportunity or as a general meeting">
          <ModeChoices>
            <ModeChoice icon={MasterIcon.target(null)} title="With Opportunity ID" desc="Linked to a lead — contact details are fetched from the opportunity" selected={link === 'with'} onSelect={() => setLink('with')} />
            <ModeChoice icon={MasterIcon.ban(null)} title="Without Opportunity ID" desc="A general meeting not tied to any lead" selected={link === 'without'} onSelect={() => { setLink('without'); if (pickedOpp) applyOpp(null); }} />
          </ModeChoices>
        </MasterPopupCard>
      </MasterPopup>
    );
  }

  /* ── Form ── */
  const title = editing
    ? `Edit ${virt ? 'Virtual' : 'Physical'} Meeting · ${editing.code}`
    : `Add ${virt ? 'Virtual' : 'Physical'} Meeting · ${withOpp ? 'With' : 'Without'} Opportunity ID`;
  return (
    <MasterPopup size="form" width={860} className="mk-mt-fade" icon={virt ? MasterIcon.video(null) : MasterIcon.mapPin(null)} title={title}
      sub={virt ? 'Schedule an online meeting and share the meeting link' : 'Schedule an in-person meeting at a venue'}
      busy={saving} onClose={onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Fields marked * are required</MasterPopupNote>}
      footer={<>
        {!editing && <MasterPopupButton onClick={() => setStep(opp ? 'mode' : 'link')}>{MasterIcon.chevronLeft(14, 2.4)}Back</MasterPopupButton>}
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={saving} onClick={() => void save()}>
          {!saving && MasterIcon.check(14, 2.6)}
          {saving ? (editing ? 'Updating…' : 'Scheduling…') : (editing ? 'Update Meeting' : 'Schedule Meeting')}
        </MasterPopupButton>
      </>}>
      <div ref={bodyRef} className="mk-mt-form">
        <MasterPopupCard icon={MasterIcon.user(null)} title={withOpp ? 'Opportunity & Attendee' : 'Attendee Details'}
          sub={withOpp ? `${pickable ? 'Pick the opportunity — contact' : 'Contact'} details fill in automatically and stay editable` : 'Who you are meeting with'}>
          <MasterFormGrid cols={withOpp ? 2 : 3}>
            {pickable && (
              <MasterField label="Opportunity ID" required fieldKey="opp" error={err.opp} className="mk-mt-oppf">
                <MasterPicker single flat softCode codeLead hideCount rowIcon={false} noun="opportunity" groupTitle="Opportunities" placeholder="Select an opportunity"
                  searchPlaceholder="Search by opportunity ID, customer or contact…" emptyHint={opps.failed ? OPTIONS_FAILED : undefined}
                  options={oppOptions} selected={pickedOpp ? [pickedOpp.id] : []} loading={opps.loading} total={opps.total}
                  onSearch={setOppSearch} onMore={opps.more} onChange={([id]) => pickOpp(id)} />
              </MasterField>
            )}
            {!pickable && linkedOpp && (
              <MasterField label="Opportunity ID" required>
                <div className="mk-input mk-input--ro mk-mt-opp" title={linkedOpp.customer}>
                  <MkCode code={linkedOpp.id} />
                  <MkTwoLine title={linkedOpp.customer || '—'} sub={linkedOpp.date ? dmy(linkedOpp.date) : undefined} />
                </div>
              </MasterField>
            )}
            <MasterField label="Person Name" required fieldKey="name" error={err.name}>
              <MasterInput placeholder="Enter person name" maxLength={255} value={f.name} tone={err.name ? 'error' : undefined} autoFocus={!editing && !pickable}
                onChange={e => set('name', e.target.value)} />
            </MasterField>
            <MasterField label="Person Email" required fieldKey="email" error={err.email}>
              {/* Emails are lowercase: capitals typed or pasted turn lowercase as they go in. type="text" + inputMode="email"
                  (not type="email") so the caret can be put back where it was: email inputs give no selection range. */}
              <MasterInput type="text" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false}
                placeholder="name@company.com" maxLength={191} value={f.email} tone={err.email ? 'error' : undefined}
                onChange={e => {
                  const el = e.target, low = el.value.toLowerCase();
                  if (low !== el.value) { const a = el.selectionStart, b = el.selectionEnd; el.value = low; el.setSelectionRange(a, b); }
                  set('email', low);
                }} />
            </MasterField>
            <MasterField label="Contact No." required fieldKey="phone" error={err.phone}>
              <MasterInput type="tel" inputMode="tel" placeholder="Enter contact number" maxLength={20} value={f.phone} tone={err.phone ? 'error' : undefined}
                onChange={e => set('phone', e.target.value.replace(/[^\d\s+-]/g, ''))} />
            </MasterField>
          </MasterFormGrid>
        </MasterPopupCard>

        <MasterPopupCard icon={virt ? MasterIcon.video(null) : MasterIcon.mapPin(null)} title="Meeting Details"
          sub={virt ? 'Platform, link, schedule and agenda' : 'Format, venue, schedule and agenda'}>
          <MasterFormGrid cols={3}>
            <MasterField label={virt ? 'Platform' : 'Meeting Type / Format'} required fieldKey="platform" error={err.platform}>
              <MasterSelectField value={f.platform} options={options} placeholder={virt ? 'Select platform' : 'Select meeting type'}
                loading={lists.loading} emptyText={lists.failed ? OPTIONS_FAILED : undefined}
                invalid={!!err.platform} onChange={v => set('platform', v)} />
            </MasterField>
            {virt ? (
              <MasterField label="Meeting Link" required fieldKey="link" error={err.link} className="mk-span-2">
                <MasterInput type="url" placeholder="https://meet.google.com/…" maxLength={2048} value={f.link} tone={err.link ? 'error' : undefined}
                  onChange={e => set('link', e.target.value)} />
              </MasterField>
            ) : (
              <MasterField label="Place / Venue" required fieldKey="venue" error={err.venue} className="mk-span-2">
                <MasterInput placeholder="Enter address, office or venue" maxLength={1000} value={f.venue} tone={err.venue ? 'error' : undefined}
                  onChange={e => set('venue', e.target.value)} />
              </MasterField>
            )}
            <MasterField label="Meeting Date" required fieldKey="date" error={err.date}>
              <MasterDateField placeholder="Select date" value={f.date} minDate={minDate} invalid={!!err.date}
                onChange={v => { set('date', v); setErr(p => ({ ...p, start: '' })); }} />
            </MasterField>
            <MasterField label="Start Time" required fieldKey="start" error={err.start}>
              <TimeField value={f.start} onChange={onStart} minTime={startMin} maxTime={START_MAX} invalid={!!err.start} placeholder="Select start time" />
            </MasterField>
            <MasterField label="End Time" required fieldKey="end" error={err.end}>
              <TimeField value={f.end} onChange={v => set('end', v)} minTime={endMin} invalid={!!err.end} placeholder="Select end time" />
            </MasterField>
            <MasterField label="Meeting Agenda" required fieldKey="agenda" error={err.agenda} className="mk-span-full" count={{ len: f.agenda.length, max: AGENDA_MAX }}>
              <MasterTextarea rows={3} maxLength={AGENDA_MAX} placeholder="Topics to discuss, expected outcome, documents to share" value={f.agenda}
                onChange={e => set('agenda', e.target.value)} />
            </MasterField>
          </MasterFormGrid>
        </MasterPopupCard>
      </div>
    </MasterPopup>
  );
}
