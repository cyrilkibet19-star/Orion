// Calendar rules and the merged feed builder (pure). The feed combines three sources so nobody
// has to enter the same thing twice:
//   1. ops_calendar_events  - anything staff add by hand (closures, meetings ...). Galas and competitions are the same thing and are added in Events
//   2. ops_slots            - recurring training, expanded into dated occurrences
//   3. events_galas         - the existing gala / camp / clinic registrations
import { addDays, dayOfWeekOf, isValidDate, isValidTime, slotOccurrences, timeToMinutes, type SlotShape } from './slots';

export const CALENDAR_KINDS = ['training', 'competition', 'assessment', 'camp', 'meeting', 'holiday', 'closure'] as const;
/** What staff may add by hand. Galas and competitions need entries, fees and answers, so they are added in Events. */
export const HAND_KINDS: readonly CalendarKind[] = CALENDAR_KINDS.filter((k) => k !== 'competition');
export type CalendarKind = (typeof CALENDAR_KINDS)[number];

export interface KindStyle {
  label: string;
  // Tailwind classes. Colour is never the only signal: every kind also has an icon name and a label.
  chip: string;
  dot: string;
  icon: 'waves' | 'trophy' | 'clipboard' | 'tent' | 'users' | 'sun' | 'ban';
}

export const KIND_STYLES: Record<CalendarKind, KindStyle> = {
  training: { label: 'Training', chip: 'bg-sky-50 text-sky-800 border-sky-200', dot: 'bg-sky-500', icon: 'waves' },
  competition: { label: 'Gala or competition', chip: 'bg-amber-50 text-amber-900 border-amber-300', dot: 'bg-amber-500', icon: 'trophy' },
  assessment: { label: 'Assessment', chip: 'bg-violet-50 text-violet-800 border-violet-200', dot: 'bg-violet-500', icon: 'clipboard' },
  camp: { label: 'Camp / Clinic', chip: 'bg-emerald-50 text-emerald-800 border-emerald-200', dot: 'bg-emerald-500', icon: 'tent' },
  meeting: { label: 'Meeting', chip: 'bg-slate-100 text-slate-700 border-slate-300', dot: 'bg-slate-500', icon: 'users' },
  holiday: { label: 'Holiday', chip: 'bg-rose-50 text-rose-800 border-rose-200', dot: 'bg-rose-400', icon: 'sun' },
  closure: { label: 'Pool closed', chip: 'bg-red-50 text-red-800 border-red-300', dot: 'bg-red-600', icon: 'ban' },
};

export interface CalendarEventInput {
  kind?: unknown;
  title?: unknown;
  description?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  startTime?: unknown;
  endTime?: unknown;
  venueNote?: unknown;
  audience?: unknown;
}

export interface CalendarEventValue {
  kind: CalendarKind;
  title: string;
  description: string;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  venueNote: string;
  audience: 'everyone' | 'staff';
}

export function validateCalendarEvent(i: CalendarEventInput): { errors: string[]; value?: CalendarEventValue } {
  const errors: string[] = [];
  const kind = i.kind as CalendarKind;
  if (!CALENDAR_KINDS.includes(kind)) errors.push('Choose a valid event type.');
  const title = typeof i.title === 'string' ? i.title.trim() : '';
  if (title.length < 2 || title.length > 100) errors.push('Title must be 2 to 100 characters.');
  const description = typeof i.description === 'string' ? i.description.trim() : '';
  if (description.length > 1000) errors.push('Description must be 1000 characters or fewer.');
  const venueNote = typeof i.venueNote === 'string' ? i.venueNote.trim() : '';
  if (venueNote.length > 120) errors.push('Venue note must be 120 characters or fewer.');
  if (!isValidDate(i.startDate)) errors.push('Start date must be YYYY-MM-DD.');
  const endDate = i.endDate === undefined || i.endDate === null || i.endDate === '' ? i.startDate : i.endDate;
  if (!isValidDate(endDate)) errors.push('End date must be YYYY-MM-DD.');
  if (isValidDate(i.startDate) && isValidDate(endDate)) {
    if (endDate < i.startDate) errors.push('End date cannot be before the start date.');
    if (endDate > addDays(i.startDate, 62)) errors.push('An event can span at most 62 days.');
  }
  const hasStart = i.startTime !== undefined && i.startTime !== null && i.startTime !== '';
  const hasEnd = i.endTime !== undefined && i.endTime !== null && i.endTime !== '';
  if (hasStart !== hasEnd) errors.push('Give both a start and an end time, or neither for an all-day event.');
  if (hasStart && hasEnd) {
    if (!isValidTime(i.startTime) || !isValidTime(i.endTime)) errors.push('Times must be HH:MM (24-hour).');
    else if (i.startDate === endDate && timeToMinutes(i.endTime) <= timeToMinutes(i.startTime)) {
      errors.push('End time must be after start time.');
    }
  }
  const audience = i.audience === 'staff' ? 'staff' : 'everyone';
  if (errors.length > 0) return { errors };
  return {
    errors,
    value: {
      kind,
      title,
      description,
      startDate: i.startDate as string,
      endDate: endDate as string,
      startTime: hasStart ? (i.startTime as string) : null,
      endTime: hasEnd ? (i.endTime as string) : null,
      venueNote,
      audience,
    },
  };
}

export interface FeedItem {
  key: string;
  source: 'event' | 'slot' | 'gala' | 'assessment';
  id: number;
  kind: CalendarKind;
  title: string;
  description: string;
  date: string; // the day this entry shows on (multi-day events are expanded, one entry per day)
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  branchId: number | null;
  venue: string;
  cancelled: boolean;
  mine: boolean; // one of the viewer's swimmers is booked here
  editable: boolean;
}

export interface FeedEventRow {
  id: number;
  branchId: number | null;
  kind: string;
  title: string;
  description: string;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  venueNote: string;
  audience: string;
  status: string;
}
export interface FeedSlotRow extends SlotShape {
  id: number;
  title: string;
  coachName: string;
}
/** A family's booking: which dates it covers and for whom. */
export interface FeedBooking { slotId: number; name: string; from: string | null; to: string | null }
export interface FeedAssessmentRow { id: number; branchId: number; name: string; scheduledFor: string; coachName: string }
export interface FeedGalaRow {
  id: number;
  branchId: number | null;
  endDate?: string | null;
  trainingDays?: number[];
  sessionsJson?: Array<{ startTime: string; endTime: string }>;
  title: string;
  eventType: string;
  eventDate: string;
  venue: string;
}

export interface FeedInput {
  from: string;
  to: string;
  events: FeedEventRow[];
  slots: FeedSlotRow[];
  galas: FeedGalaRow[];
  assessments?: FeedAssessmentRow[];
  branchNames: Record<number, string>;
  viewer: {
    isStaff: boolean;
    branchScope: number | null; // staff: venue they may edit (null = all); ignored for parents
    visibleBranchIds: number[] | null; // parents: venues relevant to them (null = all)
    bookings: FeedBooking[]; // parents: only the sessions their swimmers picked are shown
    registeredEventIds?: Set<number>; // parents: events they signed up for
    canEditAll: boolean;
  };
}

const MAX_RANGE_DAYS = 92;

export function clampRange(from: string, to: string): { from: string; to: string } | null {
  if (!isValidDate(from) || !isValidDate(to) || to < from) return null;
  const maxTo = addDays(from, MAX_RANGE_DAYS);
  return { from, to: to > maxTo ? maxTo : to };
}

export function buildFeed(input: FeedInput): FeedItem[] {
  const { from, to, viewer } = input;
  const branchVisible = (branchId: number | null) =>
    branchId === null || viewer.isStaff || viewer.visibleBranchIds === null || viewer.visibleBranchIds.includes(branchId);
  const canEditBranch = (branchId: number | null) =>
    viewer.canEditAll || (branchId !== null && viewer.branchScope === branchId);
  const items: FeedItem[] = [];

  const closures = input.events.filter((e) => e.kind === 'closure' && e.status === 'active');
  const closedOn = (branchId: number, date: string) =>
    closures.some((c) => (c.branchId === null || c.branchId === branchId) && c.startDate <= date && date <= c.endDate);

  for (const e of input.events) {
    if (e.endDate < from || e.startDate > to) continue;
    if (e.audience === 'staff' && !viewer.isStaff) continue;
    if (!branchVisible(e.branchId)) continue;
    const kind = (CALENDAR_KINDS as readonly string[]).includes(e.kind) ? (e.kind as CalendarKind) : 'meeting';
    let day = e.startDate < from ? from : e.startDate;
    const last = e.endDate > to ? to : e.endDate;
    let guard = 0;
    while (day <= last && guard++ < MAX_RANGE_DAYS + 1) {
      items.push({
        key: `event-${e.id}-${day}`,
        source: 'event',
        id: e.id,
        kind,
        title: e.title,
        description: e.description,
        date: day,
        startDate: e.startDate,
        endDate: e.endDate,
        startTime: e.startTime,
        endTime: e.endTime,
        branchId: e.branchId,
        venue: e.venueNote || (e.branchId !== null ? (input.branchNames[e.branchId] ?? '') : 'All venues'),
        cancelled: e.status === 'cancelled',
        mine: false,
        editable: viewer.isStaff && canEditBranch(e.branchId),
      });
      day = addDays(day, 1);
    }
  }

  for (const slot of input.slots) {
    if (!branchVisible(slot.branchId)) continue;
    const booked = viewer.bookings.filter((b) => b.slotId === slot.id);
    if (!viewer.isStaff && booked.length === 0) continue;
    for (const occ of slotOccurrences(slot, from, to)) {
      const names = booked.filter((b) => (!b.from || b.from <= occ.date) && (!b.to || occ.date <= b.to)).map((b) => b.name);
      if (!viewer.isStaff && names.length === 0) continue;
      items.push({
        key: `slot-${slot.id}-${occ.date}`,
        source: 'slot',
        id: slot.id,
        kind: 'training',
        title: slot.title,
        description: [names.join(', '), slot.coachName ? `Coach: ${slot.coachName}` : ''].filter(Boolean).join(' · '),
        date: occ.date,
        startDate: occ.date,
        endDate: occ.date,
        startTime: slot.startTime,
        endTime: slot.endTime,
        branchId: slot.branchId,
        venue: input.branchNames[slot.branchId] ?? '',
        cancelled: closedOn(slot.branchId, occ.date),
        mine: names.length > 0,
        editable: false, // slots are managed on the Slots page
      });
    }
  }

  for (const g of input.galas) {
    const end = g.endDate ?? g.eventDate;
    if (end < from || g.eventDate > to) continue;
    if (!branchVisible(g.branchId)) continue;
    const times = (g.sessionsJson ?? []).map((x) => `${x.startTime} to ${x.endTime}`).join(', ');
    let day = g.eventDate < from ? from : g.eventDate;
    for (let i = 0; day <= end && day <= to && i <= MAX_RANGE_DAYS; i++, day = addDays(day, 1)) {
      if (g.trainingDays?.length && !g.trainingDays.includes(dayOfWeekOf(day))) continue;
      items.push({
        key: `gala-${g.id}-${day}`,
        source: 'gala',
        id: g.id,
        kind: g.eventType === 'gala' ? 'competition' : 'camp',
        title: g.title,
        description: times,
        date: day,
        startDate: g.eventDate,
        endDate: end,
        startTime: null,
        endTime: null,
        branchId: g.branchId,
        venue: g.venue || (g.branchId === null ? 'All branches' : (input.branchNames[g.branchId] ?? '')),
        cancelled: false,
        mine: viewer.registeredEventIds?.has(g.id) ?? false,
        editable: false, // managed on the Events page
      });
    }
  }

  for (const a of input.assessments ?? []) {
    const [date, time] = a.scheduledFor.split(' ');
    if (!isValidDate(date) || date < from || date > to) continue;
    items.push({
      key: `assessment-${a.id}`, source: 'assessment', id: a.id, kind: 'assessment', title: `Assessment: ${a.name}`, description: a.coachName ? `Coach: ${a.coachName}` : '',
      date, startDate: date, endDate: date, startTime: isValidTime(time) ? time : null, endTime: null, branchId: a.branchId, venue: input.branchNames[a.branchId] ?? '',
      cancelled: false, mine: !viewer.isStaff, editable: false,
    });
  }

  items.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    const at = a.startTime ?? '00:00';
    const bt = b.startTime ?? '00:00';
    if (at !== bt) return at < bt ? -1 : 1;
    return a.title.localeCompare(b.title);
  });
  return items;
}
