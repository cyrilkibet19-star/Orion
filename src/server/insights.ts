import type { Express, Response } from 'express';
import { and, asc, eq, gte, inArray, lte } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  academyProgrammes, billingInvoices, billingSubscriptions, coreBranches, crmAccounts, crmSwimmers, eventsDeclines, eventsGalas, eventsRegistrations, opsAbsences, opsAttendanceLog, opsCalendarEvents, opsSlotBookings, opsSlots, trainingGroups,
} from '../db/schema.ts';
import type { AuthRequest } from '../middleware/auth.ts';
import { addMonths, lastDayOf, monthOf } from '../shared/billing.ts';
import { sessionLines, tally } from '../shared/insights.ts';
import { onboardingStage } from '../shared/onboarding.ts';
import { addDays, ageOn, isValidDate, slotOccurrences, todayInNairobi } from '../shared/slots.ts';
import { idOf, inScope, route, type Deps } from './deps.ts';
import { HttpError, balanceOf, creditFor } from './money.ts';
import { loadStanding } from './training.ts';

const EVENTS_BACK_DAYS = 30;
const nairobiDay = (t: Date) => new Date(t.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);
type Range = { from: string; to: string } | null; // null: each swimmer's own plan

function readRange(req: AuthRequest, today: string): Range {
  const p = req.query['period'] ?? 'plan';
  if (p === 'plan') return null;
  if (p === 'month') return { from: `${monthOf(today)}-01`, to: lastDayOf(monthOf(today)) };
  if (p === 'last_month') { const m = addMonths(monthOf(today), -1); return { from: `${m}-01`, to: lastDayOf(m) }; }
  const { from, to } = req.query;
  if (!isValidDate(from) || !isValidDate(to) || to < from || to > addDays(from, 370)) throw new HttpError(400, 'Choose a first and last day, up to one year apart.');
  return { from, to };
}

/** Everything about a set of swimmers' sessions, loaded once and indexed by swimmer. */
async function loadSessions(ids: number[], today: string, range: Range) {
  const none = ids.length === 0 ? [0] : ids;
  const plans = await db.select().from(billingSubscriptions).where(and(inArray(billingSubscriptions.swimmerId, none), eq(billingSubscriptions.status, 'active'))).orderBy(asc(billingSubscriptions.startDate));
  const first = range?.from ?? plans.map((p) => p.startDate).sort()[0] ?? today;
  const [held, marks, away, closures] = await Promise.all([
    db.select({ b: opsSlotBookings, s: opsSlots }).from(opsSlotBookings).innerJoin(opsSlots, eq(opsSlots.id, opsSlotBookings.slotId)).where(and(inArray(opsSlotBookings.swimmerId, none), eq(opsSlots.kind, 'regular'), inArray(opsSlotBookings.status, ['booked', 'cancelled']))),
    db.select().from(opsAttendanceLog).where(and(inArray(opsAttendanceLog.swimmerId, none), gte(opsAttendanceLog.sessionDate, first), ...(range ? [lte(opsAttendanceLog.sessionDate, range.to)] : []))),
    db.select().from(opsAbsences).where(and(inArray(opsAbsences.swimmerId, none), eq(opsAbsences.status, 'active'), gte(opsAbsences.sessionDate, first))),
    db.select().from(opsCalendarEvents).where(and(eq(opsCalendarEvents.kind, 'closure'), eq(opsCalendarEvents.status, 'active'))),
  ]);
  const by = <T>(rows: T[], id: (r: T) => number) => { const m = new Map<number, T[]>(); for (const r of rows) m.set(id(r), [...(m.get(id(r)) ?? []), r]); return m; };
  const [P, H, M, A] = [by(plans, (x) => x.swimmerId), by(held, (x) => x.b.swimmerId), by(marks, (x) => x.swimmerId), by(away, (x) => x.swimmerId)];
  const isClosed = (branchId: number, x: string) => closures.some((c) => (c.branchId === null || c.branchId === branchId) && c.startDate <= x && x <= c.endDate);
  return (id: number) => {
    const mine = P.get(id) ?? [];
    // The plan running now, else the next one, else the last one that ended. Renewals that follow on count as one.
    const now = mine.find((p) => p.startDate <= today && today <= p.endDate) ?? mine.find((p) => p.startDate > today) ?? mine[mine.length - 1] ?? null;
    const last = now && mine.filter((p) => p.startDate >= now.startDate).pop()!;
    const span = range ?? (now ? { from: now.startDate, to: last!.endDate } : null);
    const min = (a: string, b: string | null) => (b && b < a ? b : a), max = (a: string, b: string | null) => (b && b > a ? b : a);
    const signed = !span ? [] : (H.get(id) ?? []).flatMap(({ b, s }) => {
      // Days given up later still count until the day they were changed.
      const until = b.status === 'cancelled' ? (b.cancelledAt ? addDays(nairobiDay(b.cancelledAt), -1) : '0000-00-00') : span.to;
      const from = max(span.from, b.startsOn), to = min(min(span.to, until), b.endsOn);
      return from > to || (s.status !== 'active' && b.status === 'booked') ? [] : slotOccurrences(b.status === 'cancelled' ? { ...s, status: 'active' } : s, from, to, 400).filter((o) => !isClosed(s.branchId, o.date) && mine.some((p) => p.startDate <= o.date && o.date <= p.endDate));
    });
    const inSpan = (x: { sessionDate: string }) => !!span && x.sessionDate >= span.from && x.sessionDate <= span.to;
    const lines = sessionLines(signed.map((o) => ({ slotId: o.slotId, date: o.date })), (M.get(id) ?? []).filter(inSpan).map((m) => ({ slotId: m.slotId, date: m.sessionDate, status: m.status })), (A.get(id) ?? []).filter(inSpan).map((m) => ({ slotId: m.slotId, date: m.sessionDate })), today);
    const came = (M.get(id) ?? []).filter((m) => m.status === 'present' || m.status === 'late').map((m) => m.sessionDate).sort();
    return { span, plan: now && { sessionsPerWeek: now.sessionsPerWeek, startDate: now.startDate, endDate: last!.endDate }, lines, lastCame: came[came.length - 1] ?? null, slots: (H.get(id) ?? []).filter((x) => x.b.status === 'booked' && x.s.status !== 'closed') };
  };
}

export function registerInsightRoutes(app: Express, d: Deps) {
  const gate = (req: AuthRequest, res: Response) => d.requireAdmin(req, res, 'admin:insights');

  route(app, 'get', '/api/admin/swimmers', 'Failed to load swimmers.', async (req, res) => {
    const ctx = await gate(req, res);
    if (!ctx) return;
    const today = todayInNairobi();
    const range = readRange(req, today);
    const [people, branches, programmes, groups] = await Promise.all([
      db.select({ s: crmSwimmers, a: crmAccounts }).from(crmSwimmers).innerJoin(crmAccounts, eq(crmAccounts.id, crmSwimmers.accountId)),
      db.select().from(coreBranches), db.select().from(academyProgrammes), db.select().from(trainingGroups),
    ]);
    const mine = people.filter((p) => inScope(ctx, p.a.branchId) && !['closed', 'rejected'].includes(p.a.onboardingStatus));
    const ids = mine.map((p) => p.s.id), accountIds = [...new Set(mine.map((p) => p.a.id))];
    const [sessions, st, invoices, credit, events, regs, declines] = await Promise.all([
      loadSessions(ids, today, range), loadStanding(db, ids),
      accountIds.length ? db.select().from(billingInvoices).where(inArray(billingInvoices.accountId, accountIds)) : [], creditFor(accountIds),
      db.select().from(eventsGalas).where(eq(eventsGalas.active, true)).orderBy(asc(eventsGalas.eventDate)),
      ids.length ? db.select().from(eventsRegistrations).where(inArray(eventsRegistrations.swimmerId, ids)) : [], ids.length ? db.select().from(eventsDeclines).where(inArray(eventsDeclines.swimmerId, ids)) : [],
    ]);
    const shown = events.filter((e) => (e.endDate ?? e.eventDate) >= addDays(today, -EVENTS_BACK_DAYS) && (e.branchId === null || inScope(ctx, e.branchId)));
    const money = new Map(accountIds.map((id) => [id, balanceOf(invoices.filter((i) => i.accountId === id), credit.get(id) ?? 0).balanceKes]));
    res.json({
      today, range,
      venues: branches.filter((b) => inScope(ctx, b.id)).map((b) => ({ id: b.id, name: b.name })),
      events: shown.map((e) => ({ id: e.id, title: e.title, eventType: e.eventType, eventDate: e.eventDate, endDate: e.endDate })),
      swimmers: mine.map(({ s, a }) => {
        const x = sessions(s.id);
        const programmeId = s.programmeId ?? a.preferredProgrammeId;
        return {
          id: s.id, name: `${s.firstName} ${s.lastName}`, dob: s.dob, accountId: a.id, family: a.guardianName, accountCode: a.accountCode, phone: a.guardianPhone,
          stage: onboardingStage(a.onboardingStatus, people.filter((p) => p.a.id === a.id).map((p) => p.s)), enrolment: s.enrolmentStatus,
          venueId: a.branchId, squad: programmes.find((p) => p.id === programmeId)?.name ?? '', group: groups.find((g) => g.id === s.currentGroupId)?.name ?? '',
          slots: x.slots.map(({ b, s: k }) => ({ id: k.id, title: k.title, dayOfWeek: k.dayOfWeek, startTime: k.startTime, endTime: k.endTime, branchId: k.branchId, toConfirm: b.confirmation === 'awaiting' })),
          plan: x.plan, period: x.span, ...tally(x.lines), lastCame: x.lastCame,
          paid: st.reach(s.id), familyBalanceKes: money.get(a.id) ?? 0,
          events: shown.flatMap((e) => {
            const r = regs.filter((y) => y.eventId === e.id && y.swimmerId === s.id), no = declines.find((y) => y.eventId === e.id && y.swimmerId === s.id);
            const age = ageOn(s.dob, e.eventDate);
            if (r.length === 0 && !no && e.eligibleSwimmerIds && !e.eligibleSwimmerIds.includes(s.id)) return []; // not selected
            if (r.length === 0 && !no && (age < e.minAge || age > e.maxAge || (e.branchId !== null && e.branchId !== a.branchId))) return []; // not for them
            return [{ id: e.id, reply: r.length ? 'going' : no ? 'declined' : 'none', dates: r.flatMap((y) => y.datesJson).sort(), note: r.map((y) => y.note).filter(Boolean).join(' / ') || no?.note || '', payment: r[0]?.paymentStatus ?? '' }];
          }),
        };
      }).sort((p, q) => p.name.localeCompare(q.name)),
    });
  });

  /** Every session in the period, one by one, to answer a family's question. */
  route(app, 'get', '/api/admin/swimmers/:id/sessions', 'Failed to load the sessions.', async (req, res) => {
    const ctx = await gate(req, res);
    if (!ctx) return;
    const p = (await db.select({ s: crmSwimmers, a: crmAccounts }).from(crmSwimmers).innerJoin(crmAccounts, eq(crmAccounts.id, crmSwimmers.accountId)).where(eq(crmSwimmers.id, idOf(req.params['id']))))[0];
    if (!p || !inScope(ctx, p.a.branchId)) throw new HttpError(404, 'Swimmer not found.');
    const today = todayInNairobi();
    const x = (await loadSessions([p.s.id], today, readRange(req, today)))(p.s.id);
    const slotIds = [...new Set(x.lines.map((l) => l.slotId))];
    const slots = slotIds.length ? await db.select().from(opsSlots).where(inArray(opsSlots.id, slotIds)) : [];
    res.json({ sessions: x.lines.map((l) => { const s = slots.find((k) => k.id === l.slotId); return { ...l, title: s?.title ?? '', startTime: s?.startTime ?? '' }; }) });
  });
}
