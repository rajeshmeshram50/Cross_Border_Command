import { dmy, fromMin, hm12, istNow, toMin } from '../../insights-productivity/meeting-planner/meetingModel';

export type Reminder = {
  id: number;
  code?: string | null;
  subject: string;
  set_date: string;
  due_time?: string | null;
  early_alert_minutes?: number | null;
  tat?: string | null;
  remark?: string | null;
  notes?: string | null;
  opp_id?: string | null;
  display_name?: string | null;
  status: 'In Progress' | 'Done';
  attachment_url?: string | null;
  attachment_original_name?: string | null;
  created_by_user_id?: number | null;
  created_at?: string;
  creator?: { name: string } | null;
  done_at?: string | null;
  done_note?: string | null;
  times_rescheduled?: number;
  reschedules?: ReminderMove[];
  alert?: { phase: 'live' | 'due' | 'overdue' | null; count: number; last_alert_at: string | null; read_at: string | null } | null;
};
export type ReminderMove = {
  id: number; from_date: string; from_time: string; to_date: string; to_time: string; note: string | null; created_at: string; creator?: { name: string } | null;
};
export type ReminderState = 'Upcoming' | 'Due Today' | 'Overdue' | 'Done';

export const DEFAULT_TIME = '09:00';
export const DEFAULT_TAT = '24 Hours';
export const REMINDERS_CHANGED = 'cbc:reminders-changed';
export const remindersChanged = () => window.dispatchEvent(new Event(REMINDERS_CHANGED));

export const EARLY_OPTIONS = [
  { value: '', label: 'No early alert' }, { value: '5', label: '5 minutes before' }, { value: '10', label: '10 minutes before' },
  { value: '15', label: '15 minutes before' }, { value: '30', label: '30 minutes before' }, { value: '60', label: '1 hour before' },
  { value: '120', label: '2 hours before' }, { value: '1440', label: '1 day before' },
];
export const earlyText = (min?: number | null) => EARLY_OPTIONS.find(o => o.value === String(min || ''))?.label ?? `${min} minutes before`;

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function toIsoDate(input?: string | null): string {
  const s = (input ?? '').trim();
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const named = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(s);
  const month = named ? MONTH_NAMES.indexOf(named[2].toLowerCase()) + 1 : 0;
  if (named && month) return `${named[3]}-${String(month).padStart(2, '0')}-${named[1].padStart(2, '0')}`;
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
}

export const notesOf = (r: Reminder) => r.notes || r.remark || '';
export const movesOf = (r: Reminder) => r.times_rescheduled ?? r.reschedules?.length ?? 0;

export const timeOf = (r: Reminder) => (r.due_time ?? '').slice(0, 5);
export const dayText = (r: Reminder) => dmy(toIsoDate(r.set_date));
export const timeText = (r: Reminder) => hm12(timeOf(r));
export const dueMs = (date: string, time: string) => Date.parse(`${date}T${time || DEFAULT_TIME}:00+05:30`);
export const dueOf = (r: Reminder) => dueMs(toIsoDate(r.set_date), timeOf(r));

export type AlertKind = 'early' | 'due';
export const ALERT_DAY = 864e5;
const SEEN_KEY = 'cbc_reminder_alerts';
export const readSeen = (): Record<string, number> => {
  try { return JSON.parse(localStorage.getItem(SEEN_KEY) || '{}') || {}; } catch { return {}; }
};
export const writeSeen = (seen: Record<string, number>) => {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch { return; }
};
export const alertKey = (userId: number, r: Reminder, kind: AlertKind) => `${userId}:${r.id}:${kind}:${dueOf(r)}`;

export const alertsSent = (r: Reminder, userId: number): { kind: AlertKind; at: string }[] => {
  const due = dueOf(r);
  if (Number.isNaN(due)) return [];
  const { phase, count = 0, read_at } = r.alert ?? {};
  const early = r.early_alert_minutes ? due - r.early_alert_minutes * 60000 : NaN;
  const read = phase && !count ? NaN : Date.parse(read_at ?? '');
  const seen = readSeen();
  const late = phase === 'due' || phase === 'overdue';
  const sent: { kind: AlertKind; at: number }[] = [];
  if (early && ((phase === 'live' && count > 0) || (late && count > 1) || (read >= early && read < due) || seen[alertKey(userId, r, 'early')])) sent.push({ kind: 'early', at: early });
  if ((late && count > 0) || read >= due || seen[alertKey(userId, r, 'due')]) sent.push({ kind: 'due', at: due });
  return sent.map(a => ({ kind: a.kind, at: new Date(a.at + 330 * 60000).toISOString().slice(0, 10) }));
};

export const stateOf = (r: Reminder): ReminderState => {
  if (r.status === 'Done') return 'Done';
  if (dueOf(r) <= Date.now()) return 'Overdue';
  return toIsoDate(r.set_date) === istNow().date ? 'Due Today' : 'Upcoming';
};

const SLOTS = Array.from({ length: 96 }, (_, i) => fromMin(i * 15));
export const timeOptions = (date: string, current: string) => {
  const now = istNow();
  const list = current && !SLOTS.includes(current) ? [...SLOTS, current].sort() : SLOTS;
  return list.map(t => {
    const off = date === now.date && toMin(t) <= toMin(now.time);
    return { value: t, label: hm12(t), disabled: off, disabledReason: off ? 'This time has passed' : undefined };
  });
};

export const newSchedule = () => {
  const now = istNow();
  const min = Math.ceil((toMin(now.time) + 30) / 15) * 15;
  if (min < 1440) return { date: now.date, time: fromMin(min) };
  const next = new Date(`${now.date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return { date: next.toISOString().slice(0, 10), time: '10:00' };
};

export const scheduleErrors = (date: string, time: string) => ({
  date: !date ? 'Select a reminder date' : date < istNow().date ? 'Pick today or a later date' : undefined,
  time: !time ? 'Select a reminder time' : date === istNow().date && dueMs(date, time) <= Date.now() ? 'Pick a time later than now' : undefined,
});
