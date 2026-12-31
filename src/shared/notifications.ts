/** Automatic notifications: what is sent and when. Pure, shared by the server and the settings page. */
export const REMINDERS = [
  { key: 'training', label: 'Training tomorrow', when: 'evening' },
  { key: 'event', label: 'Gala, competition, camp or trip tomorrow', when: 'evening' },
  { key: 'assessment', label: 'Assessment tomorrow', when: 'evening' },
  { key: 'payment', label: 'Payment due', when: 'morning' },
  { key: 'deposit', label: 'Deposit due', when: 'morning' },
  { key: 'renewal', label: 'Renewal', when: 'morning' },
] as const;
export type ReminderKey = (typeof REMINDERS)[number]['key'];
export interface NotifySettings { morning: string; evening: string; paymentDaysBefore: number; off: ReminderKey[] }
export const DEFAULT_NOTIFY: NotifySettings = { morning: '09:00', evening: '18:00', paymentDaysBefore: 3, off: [] };
/** Nothing automatic is sent from this time until the next morning. */
export const LAST_SEND = '21:00';

export function validateNotify(input: unknown): { ok: true; value: NotifySettings } | { ok: false; error: string } {
  const b = { ...DEFAULT_NOTIFY, ...((input ?? {}) as Partial<NotifySettings>) };
  const time = (v: unknown) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) && v >= '06:00' && v <= '20:30';
  if (!time(b.morning) || !time(b.evening)) return { ok: false, error: 'Choose times between 6:00 AM and 8:30 PM.' };
  if (!Number.isInteger(b.paymentDaysBefore) || b.paymentDaysBefore < 1 || b.paymentDaysBefore > 14) return { ok: false, error: 'Remind 1 to 14 days before a payment is due.' };
  const off = Array.isArray(b.off) ? REMINDERS.map((r) => r.key).filter((k) => (b.off as unknown[]).includes(k)) : [];
  return { ok: true, value: { morning: b.morning, evening: b.evening, paymentDaysBefore: b.paymentDaysBefore, off } };
}
/** Is it time for this one? Catches up later the same day if the server was asleep. */
export const isTime = (s: NotifySettings, key: ReminderKey, now: string) =>
  !s.off.includes(key) && now < LAST_SEND && now >= (REMINDERS.find((r) => r.key === key)!.when === 'morning' ? s.morning : s.evening);

/** The phone makers' own alert services. The server never posts anywhere else. */
export function isPushEndpoint(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > 1000) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && u.port === '' && !u.username && (u.hostname === 'fcm.googleapis.com' || ['.push.apple.com', '.push.services.mozilla.com', '.notify.windows.com'].some((h) => u.hostname.endsWith(h)));
  } catch { return false; }
}
