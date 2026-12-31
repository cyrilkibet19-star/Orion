// Slot rules (pure, no I/O) shared by server and UI.
// A slot is a recurring weekly block of pool time at a venue (branch) for one programme.
// Venue conflicts are lane-based: two active slots at the same venue conflict when their days match,
// their times overlap, their lane ranges overlap and their effective date ranges overlap.

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
export const ATTENDANCE_STATUSES = ['present', 'late', 'absent', 'excused'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface SlotShape {
  id?: number;
  branchId: number;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  laneFrom: number;
  laneTo: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  status?: string;
  capacity?: number;
}

export function isValidDate(s: unknown): s is string {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function isValidTime(s: unknown): s is string {
  return typeof s === 'string' && TIME_RE.test(s);
}

export function timeToMinutes(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function dayOfWeekOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Today's date in Nairobi (UTC+3, no daylight saving). */
/** Age in full years on a date. Meets count age on their first day. */
export function ageOn(dob: string, date: string): number {
  return Number(date.slice(0, 4)) - Number(dob.slice(0, 4)) - (date.slice(5) < dob.slice(5) ? 1 : 0);
}
export function todayInNairobi(now: Date = new Date()): string {
  return new Date(now.getTime() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function validateSlotInput(s: Partial<SlotShape> & { capacity?: unknown; title?: unknown }): string[] {
  const errors: string[] = [];
  if (typeof s.title !== 'string' || s.title.trim().length < 2 || s.title.trim().length > 80) {
    errors.push('Title must be 2 to 80 characters.');
  }
  if (!Number.isInteger(s.dayOfWeek) || (s.dayOfWeek as number) < 0 || (s.dayOfWeek as number) > 6) {
    errors.push('Day of week must be 0 (Sunday) to 6 (Saturday).');
  }
  if (!isValidTime(s.startTime) || !isValidTime(s.endTime)) {
    errors.push('Start and end time must be HH:MM (24-hour).');
  } else if (timeToMinutes(s.endTime) <= timeToMinutes(s.startTime)) {
    errors.push('End time must be after start time.');
  } else if (timeToMinutes(s.endTime) - timeToMinutes(s.startTime) > 240) {
    errors.push('A slot cannot be longer than 4 hours.');
  }
  if (!Number.isInteger(s.laneFrom) || !Number.isInteger(s.laneTo) || (s.laneFrom as number) < 1 || (s.laneTo as number) < (s.laneFrom as number) || (s.laneTo as number) > 12) {
    errors.push('Lanes must be whole numbers from 1 to 12 with the first lane not after the last.');
  }
  if (!Number.isInteger(s.capacity) || (s.capacity as number) < 1 || (s.capacity as number) > 60) {
    errors.push('Capacity must be a whole number from 1 to 60.');
  }
  if (!isValidDate(s.effectiveFrom)) errors.push('Start date must be YYYY-MM-DD.');
  if (s.effectiveTo !== null && s.effectiveTo !== undefined && !isValidDate(s.effectiveTo)) {
    errors.push('End date must be YYYY-MM-DD or empty.');
  }
  if (isValidDate(s.effectiveFrom) && s.effectiveTo && isValidDate(s.effectiveTo) && s.effectiveTo < s.effectiveFrom) {
    errors.push('End date cannot be before the start date.');
  }
  return errors;
}

function dateRangesOverlap(aFrom: string, aTo: string | null, bFrom: string, bTo: string | null): boolean {
  const aEnd = aTo ?? '9999-12-31';
  const bEnd = bTo ?? '9999-12-31';
  return aFrom <= bEnd && bFrom <= aEnd;
}

export function slotsConflict(a: SlotShape, b: SlotShape): boolean {
  if (a.branchId !== b.branchId) return false;
  if (a.status === 'closed' || b.status === 'closed') return false;
  if (a.dayOfWeek !== b.dayOfWeek) return false;
  const timesOverlap =
    timeToMinutes(a.startTime) < timeToMinutes(b.endTime) && timeToMinutes(b.startTime) < timeToMinutes(a.endTime);
  if (!timesOverlap) return false;
  const lanesOverlap = a.laneFrom <= b.laneTo && b.laneFrom <= a.laneTo;
  if (!lanesOverlap) return false;
  return dateRangesOverlap(a.effectiveFrom, a.effectiveTo, b.effectiveFrom, b.effectiveTo);
}

export function findSlotConflicts<T extends SlotShape>(candidate: SlotShape, existing: T[]): T[] {
  return existing.filter((e) => e.id !== candidate.id && slotsConflict(candidate, e));
}

/** Decide where a new booking lands. */
export function bookingOutcome(bookedCount: number, capacity: number): 'booked' | 'waitlist' {
  return bookedCount < capacity ? 'booked' : 'waitlist';
}

export interface Occurrence {
  slotId: number;
  date: string;
}

/** Dates (inclusive) on which a slot runs between `from` and `to`. */
export function slotOccurrences(slot: SlotShape & { id: number }, from: string, to: string, maxDays = 190): Occurrence[] {
  if (slot.status === 'closed' || slot.status === 'paused') return [];
  const out: Occurrence[] = [];
  let cursor = from < slot.effectiveFrom ? slot.effectiveFrom : from;
  const last = slot.effectiveTo && slot.effectiveTo < to ? slot.effectiveTo : to;
  let guard = 0;
  while (cursor <= last && guard++ < maxDays) {
    if (dayOfWeekOf(cursor) === slot.dayOfWeek) out.push({ slotId: slot.id, date: cursor });
    cursor = addDays(cursor, 1);
  }
  return out;
}

export interface AttendanceWindowInput {
  role: string; // active role of the person recording
  sessionDate: string;
  today: string;
  hasExisting: boolean;
}

/**
 * Coaches may record for today and the previous 7 days, and may not alter an existing entry once the
 * day has passed. Admins (attendance:edit) may record or correct any date up to today, with a reason
 * when changing an existing entry. Nobody records for the future.
 */
export function attendanceWindowError(i: AttendanceWindowInput, canEditAny: boolean): string | null {
  if (!isValidDate(i.sessionDate)) return 'Session date must be YYYY-MM-DD.';
  if (i.sessionDate > i.today) return 'Attendance cannot be recorded for a future date.';
  if (canEditAny) return null;
  if (i.sessionDate < addDays(i.today, -7)) return 'Coaches can record attendance for the last 7 days only. Ask an admin to correct older sessions.';
  if (i.hasExisting && i.sessionDate < i.today) return 'This register is closed. Ask an admin to correct a previous day.';
  return null;
}

/** A swimmer cannot be in two pools at once: same day, overlapping times, overlapping dates (lanes/venue irrelevant). */
export function swimmerClash(a: SlotShape, b: SlotShape): boolean {
  if (a.status === 'closed' || b.status === 'closed') return false;
  if (a.dayOfWeek !== b.dayOfWeek) return false;
  const timesOverlap =
    timeToMinutes(a.startTime) < timeToMinutes(b.endTime) && timeToMinutes(b.startTime) < timeToMinutes(a.endTime);
  return timesOverlap && dateRangesOverlap(a.effectiveFrom, a.effectiveTo, b.effectiveFrom, b.effectiveTo);
}

/** Account states in which a swimmer may hold a slot booking. */
export const BOOKABLE_ACCOUNT_STATUSES = ['approved', 'assessment_booked', 'placed', 'active'];
