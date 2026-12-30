import type { Express, Response } from 'express';
import { and, asc, eq, gte, inArray, lte, ne } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  billingInvoices, billingSubscriptions, crmAccounts, crmSwimmers, opsAbsences, opsAttendanceLog, opsAuditLogs, opsCalendarEvents, opsRolloverBookings, opsSlotBookings, opsSlots,
} from '../db/schema.ts';
import { addMonths, lastDayOf, monthLabel, monthOf } from '../shared/billing.ts';
import { activeSessions, dateIsActive, depositOf, monthCover, rolloverCount, type ChargeState } from '../shared/standing.ts';
import { BOOKABLE_ACCOUNT_STATUSES, addDays, isValidDate, slotOccurrences, timeToMinutes, todayInNairobi } from '../shared/slots.ts';
import type { AuthRequest } from '../middleware/auth.ts';
import { idOf, inScope, route, type Deps } from './deps.ts';
import { HttpError, isLive, owedOn, type Tx } from './money.ts';
import { loadBillingRules } from './rules.ts';

type Q = Tx | typeof db;
type Account = typeof crmAccounts.$inferSelect;
type Slot = typeof opsSlots.$inferSelect;
export interface Session { slotId: number; date: string }

/** Everything needed to say whether a swimmer's session is paid for. Regular training only. */
export async function loadStanding(q: Q, swimmerIds: number[]) {
  const today = todayInNairobi();
  const rules = await loadBillingRules(q);
  if (swimmerIds.length === 0) swimmerIds = [0];
  const subs = await q.select().from(billingSubscriptions).where(and(inArray(billingSubscriptions.swimmerId, swimmerIds), eq(billingSubscriptions.status, 'active')));
  const accountIds = (await q.selectDistinct({ id: crmSwimmers.accountId }).from(crmSwimmers).where(inArray(crmSwimmers.id, swimmerIds))).map((x) => x.id);
  const invoices = accountIds.length === 0 ? [] : (await q.select().from(billingInvoices).where(and(inArray(billingInvoices.accountId, accountIds), eq(billingInvoices.category, 'tuition')))).filter((i) => isLive(i) && i.planJson);
  const held = await q.select({ b: opsSlotBookings, s: opsSlots }).from(opsSlotBookings).innerJoin(opsSlots, eq(opsSlots.id, opsSlotBookings.slotId))
    .where(and(inArray(opsSlotBookings.swimmerId, swimmerIds), eq(opsSlotBookings.status, 'booked'), eq(opsSlots.kind, 'regular'), eq(opsSlots.status, 'active')));
  const closures = await q.select().from(opsCalendarEvents).where(and(eq(opsCalendarEvents.kind, 'closure'), eq(opsCalendarEvents.status, 'active')));
  const isClosed = (branchId: number, d: string) => closures.some((c) => (c.branchId === null || c.branchId === branchId) && c.startDate <= d && d <= c.endDate);
  const charges: ChargeState[] = invoices.map((i) => ({ amountKes: i.amountKes, settledKes: i.paidKes + i.waivedKes, dueDate: i.dueDate, charge: i.planJson! }));

  /** A swimmer's sessions inside their plans, in order. */
  const sessions = (swimmerId: number, from: string, to: string): Session[] => {
    const plans = subs.filter((p) => p.swimmerId === swimmerId);
    return held.filter((h) => h.b.swimmerId === swimmerId).flatMap(({ b, s }) => slotOccurrences(s, b.startsOn && b.startsOn > from ? b.startsOn : from, b.endsOn && b.endsOn < to ? b.endsOn : to, 400).filter((o) => !isClosed(s.branchId, o.date)))
      .filter((o) => plans.some((p) => p.startDate <= o.date && o.date <= p.endDate)).sort((x, y) => x.date.localeCompare(y.date) || x.slotId - y.slotId);
  };
  const cover = (swimmerId: number) => monthCover(charges, swimmerId, rules.depositPercent, today);
  /** null when the swimmer may train on this date. Otherwise why not, in words for staff. */
  const problem = (swimmerId: number, date: string): string | null => {
    if (!rules.requirePayment) return null;
    if (!subs.some((p) => p.swimmerId === swimmerId && p.startDate <= date && date <= p.endDate)) return 'No subscription for this date';
    const m = monthOf(date);
    const c = cover(swimmerId).get(m);
    if (dateIsActive(date, sessions(swimmerId, `${m}-01`, lastDayOf(m)).map((x) => x.date), c)) return null;
    return c!.settledKes === 0 ? `Not paid for ${monthLabel(m)}` : 'Paid sessions are used up';
  };
  /** For the family: how far their payments reach. */
  const reach = (swimmerId: number) => {
    const plans = subs.filter((p) => p.swimmerId === swimmerId && p.endDate >= today).sort((a, b) => a.startDate.localeCompare(b.startDate));
    if (plans.length === 0 || !rules.requirePayment) return null;
    const c = cover(swimmerId);
    let until: string | null = null;
    for (let m = monthOf(plans[0]!.startDate); m <= monthOf(plans[plans.length - 1]!.endDate); m = addMonths(m, 1)) {
      const list = sessions(swimmerId, `${m}-01`, lastDayOf(m));
      const n = activeSessions(list.length, c.get(m));
      if (n > 0) until = list[n - 1]!.date;
      if (n < list.length) return { all: false, until };
    }
    return { all: true, until };
  };
  return { rules, today, held, isClosed, sessions, cover, problem, reach };
}

/** What a family must pay on its subscriptions: the part that starts training, and the rest. */
export function planDues(invoices: Array<typeof billingInvoices.$inferSelect>, depositPercent: number) {
  const open = invoices.filter((i) => isLive(i) && i.planJson && owedOn(i) > 0);
  return {
    depositKes: open.reduce((n, i) => n + Math.max(0, depositOf(i.amountKes, depositPercent) - i.paidKes - i.waivedKes), 0),
    owedKes: open.reduce((n, i) => n + owedOn(i), 0),
    dueDate: open.map((i) => i.dueDate).sort()[0] ?? null,
  };
}

/** Swimmers expected at a session on one date because of a rollover, and those who said they cannot come. */
export async function dayChanges(slotId: number, date: string) {
  const [away, extra] = await Promise.all([
    db.select().from(opsAbsences).where(and(eq(opsAbsences.slotId, slotId), eq(opsAbsences.sessionDate, date), eq(opsAbsences.status, 'active'))),
    db.select().from(opsRolloverBookings).where(and(eq(opsRolloverBookings.slotId, slotId), eq(opsRolloverBookings.sessionDate, date), eq(opsRolloverBookings.status, 'active'))),
  ]);
  return { away: new Set(away.map((x) => x.swimmerId)), extra: new Set(extra.map((x) => x.swimmerId)) };
}

/** Sessions carried from last month into this one, less those already booked. Never carried twice. */
async function rollover(q: Q, swimmerId: number, st: Awaited<ReturnType<typeof loadStanding>>) {
  const month = monthOf(st.today), last = addMonths(month, -1);
  const from = `${last}-01`, to = lastDayOf(last);
  const absences = await q.select().from(opsAbsences).where(and(eq(opsAbsences.swimmerId, swimmerId), eq(opsAbsences.status, 'active'), gte(opsAbsences.sessionDate, from), lte(opsAbsences.sessionDate, to))).orderBy(asc(opsAbsences.id));
  const came = await q.select().from(opsAttendanceLog).where(and(eq(opsAttendanceLog.swimmerId, swimmerId), inArray(opsAttendanceLog.status, ['present', 'late']), gte(opsAttendanceLog.sessionDate, from), lte(opsAttendanceLog.sessionDate, to)));
  const missed = absences.filter((a) => !st.isClosed(a.branchId, a.sessionDate) && !came.some((x) => x.slotId === a.slotId && x.sessionDate === a.sessionDate));
  const c = st.cover(swimmerId).get(last);
  const paid = !c || c.settledKes >= c.chargedKes;
  const used = await q.select().from(opsRolloverBookings).where(and(eq(opsRolloverBookings.swimmerId, swimmerId), eq(opsRolloverBookings.fromMonth, last), eq(opsRolloverBookings.status, 'active')));
  const earned = paid ? rolloverCount(missed.length, absences[absences.length - 1]?.monthSessions ?? 0, st.rules.rolloverMinPercent) : 0;
  return { fromMonth: last, month, earned, left: Math.max(0, earned - used.length), used };
}

export function registerTrainingRoutes(app: Express, d: Deps) {
  type Who = { account: Account; email: string; staff: boolean } | null;
  function api(base: string, who: (req: AuthRequest, res: Response) => Promise<Who>) {
    const own = async (q: Q, account: Account, id: unknown) => {
      const sw = (await q.select().from(crmSwimmers).where(eq(crmSwimmers.id, idOf(id))).for('update'))[0];
      if (!sw || sw.accountId !== account.id) throw new HttpError(404, 'Swimmer not found.');
      return sw;
    };
    const audit = (tx: Tx, req: AuthRequest, w: NonNullable<Who>, action: string, id: number, details: string) => tx.insert(opsAuditLogs).values(d.auditRow(req, w.email, action, 'crm_swimmers', id, `${w.account.accountCode} ${details}`));
    const notToday = (date: string, today: string) => { if (date <= today) throw new HttpError(409, 'This must be done at least one day before the session.'); };

    route(app, 'get', `${base}/absences`, 'Failed to load sessions.', async (req, res) => {
      const w = await who(req, res);
      if (!w) return;
      const swimmers = await db.select().from(crmSwimmers).where(eq(crmSwimmers.accountId, w.account.id)).orderBy(asc(crmSwimmers.id));
      const ids = swimmers.map((s) => s.id);
      const st = await loadStanding(db, ids);
      const slots = await db.select().from(opsSlots).where(eq(opsSlots.branchId, w.account.branchId));
      const view = (x: Session) => { const s = slots.find((y) => y.id === x.slotId); return { slotId: x.slotId, date: x.date, title: s?.title ?? '', startTime: s?.startTime ?? '', endTime: s?.endTime ?? '' }; };
      const away = ids.length === 0 ? [] : await db.select().from(opsAbsences).where(and(inArray(opsAbsences.swimmerId, ids), eq(opsAbsences.status, 'active'), gte(opsAbsences.sessionDate, `${monthOf(st.today)}-01`)));
      const out = [];
      for (const sw of swimmers) {
        const m = monthOf(st.today);
        const month = st.sessions(sw.id, `${m}-01`, lastDayOf(m));
        const mine = away.filter((a) => a.swimmerId === sw.id);
        const r = await rollover(db, sw.id, st);
        const options = r.left > 0 ? await openDates(db, w.account, sw.id, st) : [];
        out.push({
          id: sw.id, firstName: sw.firstName, monthSessions: month.length, reported: mine.filter((a) => monthOf(a.sessionDate) === m).length,
          upcoming: st.sessions(sw.id, addDays(st.today, 1), addDays(st.today, 35)).map((x) => ({ ...view(x), absenceId: mine.find((a) => a.slotId === x.slotId && a.sessionDate === x.date)?.id ?? null })),
          rollover: { earned: r.earned, left: r.left, booked: r.used.sort((a, b) => a.sessionDate.localeCompare(b.sessionDate)).map((u) => ({ id: u.id, ...view({ slotId: u.slotId, date: u.sessionDate }), canCancel: u.sessionDate > st.today })), options: options.map(view) },
        });
      }
      res.json({ today: st.today, minPercent: st.rules.rolloverMinPercent, swimmers: out });
    });

    route(app, 'post', `${base}/absences`, 'Failed to save the absence.', async (req, res) => {
      const w = await who(req, res);
      if (!w) return;
      const b = (req.body ?? {}) as Record<string, unknown>;
      const date = b['date'], slotId = idOf(b['slotId']);
      if (!isValidDate(date)) throw new HttpError(400, 'Choose a session.');
      await db.transaction(async (tx) => {
        const sw = await own(tx, w.account, b['swimmerId']);
        const st = await loadStanding(tx, [sw.id]);
        notToday(date, st.today);
        if (date > addDays(st.today, 100) || !st.sessions(sw.id, date, date).some((x) => x.slotId === slotId)) throw new HttpError(400, `${sw.firstName} has no session then.`);
        if ((await tx.select().from(opsAbsences).where(and(eq(opsAbsences.swimmerId, sw.id), eq(opsAbsences.slotId, slotId), eq(opsAbsences.sessionDate, date), eq(opsAbsences.status, 'active'))))[0]) throw new HttpError(409, 'You already told us about this one.');
        const m = monthOf(date);
        await tx.insert(opsAbsences).values({ swimmerId: sw.id, slotId, branchId: w.account.branchId, sessionDate: date, monthSessions: st.sessions(sw.id, `${m}-01`, lastDayOf(m)).length, byStaff: w.staff, createdByEmail: w.email });
        await audit(tx, req, w, 'ABSENCE_REPORTED', sw.id, `${sw.firstName}: away on ${date}`);
      });
      res.status(201).json({ ok: true });
    });
    route(app, 'delete', `${base}/absences/:absenceId`, 'Failed to change the absence.', async (req, res) => {
      const w = await who(req, res);
      if (!w) return;
      await db.transaction(async (tx) => {
        const row = (await tx.select().from(opsAbsences).where(eq(opsAbsences.id, idOf(req.params['absenceId']))))[0];
        const sw = await own(tx, w.account, row?.swimmerId);
        notToday(row!.sessionDate, todayInNairobi());
        // The place may have gone to someone using a rolled-over session.
        const slot = (await tx.select().from(opsSlots).where(eq(opsSlots.id, row!.slotId)).for('update'))[0]!;
        if (row!.status === 'active' && (await placesLeft(tx, slot, row!.sessionDate)) < 1) throw new HttpError(409, 'That place has been given to another swimmer.');
        await tx.update(opsAbsences).set({ status: 'withdrawn' }).where(eq(opsAbsences.id, row!.id));
        await audit(tx, req, w, 'ABSENCE_WITHDRAWN', sw.id, `${sw.firstName}: coming on ${row!.sessionDate}`);
      });
      res.json({ ok: true });
    });

    route(app, 'post', `${base}/rollovers`, 'Failed to book the session.', async (req, res) => {
      const w = await who(req, res);
      if (!w) return;
      const b = (req.body ?? {}) as Record<string, unknown>;
      const date = b['date'], slotId = idOf(b['slotId']);
      if (!isValidDate(date)) throw new HttpError(400, 'Choose a session.');
      await db.transaction(async (tx) => {
        const sw = await own(tx, w.account, b['swimmerId']);
        await tx.select({ id: opsSlots.id }).from(opsSlots).where(eq(opsSlots.id, slotId)).for('update');
        const st = await loadStanding(tx, [sw.id]);
        const r = await rollover(tx, sw.id, st);
        if (r.left < 1) throw new HttpError(409, `${sw.firstName} has no rolled-over sessions left.`);
        if (!(await openDates(tx, w.account, sw.id, st)).some((x) => x.slotId === slotId && x.date === date)) throw new HttpError(409, 'That session is no longer free. Pick another one.');
        await tx.insert(opsRolloverBookings).values({ swimmerId: sw.id, slotId, sessionDate: date, fromMonth: r.fromMonth, createdByEmail: w.email });
        await audit(tx, req, w, 'ROLLOVER_BOOKED', sw.id, `${sw.firstName}: ${date}, from ${r.fromMonth}`);
      });
      res.status(201).json({ ok: true });
    });
    route(app, 'delete', `${base}/rollovers/:rolloverId`, 'Failed to cancel the session.', async (req, res) => {
      const w = await who(req, res);
      if (!w) return;
      await db.transaction(async (tx) => {
        const row = (await tx.select().from(opsRolloverBookings).where(eq(opsRolloverBookings.id, idOf(req.params['rolloverId']))))[0];
        const sw = await own(tx, w.account, row?.swimmerId);
        notToday(row!.sessionDate, todayInNairobi());
        await tx.update(opsRolloverBookings).set({ status: 'cancelled' }).where(eq(opsRolloverBookings.id, row!.id));
        await audit(tx, req, w, 'ROLLOVER_CANCELLED', sw.id, `${sw.firstName}: ${row!.sessionDate}`);
      });
      res.json({ ok: true });
    });
  }

  /** Free places in a session on one date: places held, less those away, plus rolled-over swimmers. */
  async function placesLeft(q: Q, slot: Slot, date: string): Promise<number> {
    const held = (await q.select().from(opsSlotBookings).where(and(eq(opsSlotBookings.slotId, slot.id), eq(opsSlotBookings.status, 'booked')))).filter((b) => (!b.startsOn || b.startsOn <= date) && (!b.endsOn || b.endsOn >= date));
    const away = new Set((await q.select().from(opsAbsences).where(and(eq(opsAbsences.slotId, slot.id), eq(opsAbsences.sessionDate, date), eq(opsAbsences.status, 'active')))).map((a) => a.swimmerId));
    const extra = await q.select().from(opsRolloverBookings).where(and(eq(opsRolloverBookings.slotId, slot.id), eq(opsRolloverBookings.sessionDate, date), eq(opsRolloverBookings.status, 'active')));
    return slot.capacity - held.filter((b) => !away.has(b.swimmerId)).length - extra.length;
  }
  /** Sessions this month where a rolled-over swimmer fits: own squad, free place, no clash. */
  async function openDates(q: Q, account: Account, swimmerId: number, st: Awaited<ReturnType<typeof loadStanding>>): Promise<Session[]> {
    const sw = (await q.select().from(crmSwimmers).where(eq(crmSwimmers.id, swimmerId)))[0]!;
    const programmeId = sw.programmeId ?? account.preferredProgrammeId;
    const slots = (await q.select().from(opsSlots).where(and(eq(opsSlots.branchId, account.branchId), eq(opsSlots.kind, 'regular'), eq(opsSlots.status, 'active')))).filter((s) => s.programmeId === programmeId);
    const from = addDays(st.today, 1), to = lastDayOf(monthOf(st.today));
    const mine = await q.select({ b: opsSlotBookings, s: opsSlots }).from(opsSlotBookings).innerJoin(opsSlots, eq(opsSlots.id, opsSlotBookings.slotId)).where(and(eq(opsSlotBookings.swimmerId, swimmerId), eq(opsSlotBookings.status, 'booked'), ne(opsSlots.status, 'closed')));
    const booked = await q.select({ r: opsRolloverBookings, s: opsSlots }).from(opsRolloverBookings).innerJoin(opsSlots, eq(opsSlots.id, opsRolloverBookings.slotId)).where(and(eq(opsRolloverBookings.swimmerId, swimmerId), eq(opsRolloverBookings.status, 'active')));
    const overlap = (a: Slot, b: Slot) => timeToMinutes(a.startTime) < timeToMinutes(b.endTime) && timeToMinutes(b.startTime) < timeToMinutes(a.endTime);
    const out: Session[] = [];
    for (const s of slots) for (const o of from > to ? [] : slotOccurrences(s, from, to)) {
      if (st.isClosed(s.branchId, o.date)) continue;
      if (mine.some((x) => x.s.dayOfWeek === s.dayOfWeek && overlap(x.s, s) && (!x.b.startsOn || x.b.startsOn <= o.date) && (!x.b.endsOn || x.b.endsOn >= o.date))) continue;
      if (booked.some((x) => x.r.sessionDate === o.date && overlap(x.s, s))) continue;
      if ((await placesLeft(q, s, o.date)) > 0) out.push(o);
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }

  api('/api/parent', async (req) => {
    const own = await d.ownAccount(req.user!.uid);
    if (!own || !BOOKABLE_ACCOUNT_STATUSES.includes(own.account.onboardingStatus)) throw new HttpError(409, 'This opens once Orion approves your account.');
    return { account: own.account, email: own.ctx.user.email, staff: false };
  });
  api('/api/admin/accounts/:id', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'ops:slots_manage');
    if (!ctx) return null;
    const account = (await db.select().from(crmAccounts).where(eq(crmAccounts.id, idOf(req.params['id']))))[0];
    if (!account || !inScope(ctx, account.branchId)) throw new HttpError(404, 'Client not found.');
    return { account, email: ctx.user.email, staff: true };
  });
}
