import type { Express } from 'express';
import { and, asc, desc, eq, gte, inArray, isNull } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  billingSubscriptions, billingVenueRates, coreBranches, crmAccounts, crmSwimmers, opsAttendanceLog, opsAuditLogs, opsCalendarEvents, opsSlotBookings, opsSlots, poolFeeLogs,
} from '../db/schema.ts';
import { LOW_POOL_DAYS, poolDays, poolLedger } from '../shared/poolFees.ts';
import { BOOKABLE_ACCOUNT_STATUSES, addDays, dayOfWeekOf, isValidDate, todayInNairobi } from '../shared/slots.ts';
import { idOf, inScope, route, text, type Deps } from './deps.ts';
import { HttpError } from './money.ts';

/**
 * What families paid the pool, matched to the attendance register. Staff only. Pool charges are the
 * venue's money: nothing here reads or changes an Orion balance.
 */
async function venueState(branchId: number) {
  const [logs, swims] = await Promise.all([
    db.select().from(poolFeeLogs).where(and(eq(poolFeeLogs.branchId, branchId), isNull(poolFeeLogs.voidedAt))),
    db.select({ swimmerId: opsAttendanceLog.swimmerId, date: opsAttendanceLog.sessionDate }).from(opsAttendanceLog)
      .where(and(eq(opsAttendanceLog.branchId, branchId), inArray(opsAttendanceLog.status, ['present', 'late']),
        inArray(opsAttendanceLog.swimmerId, db.selectDistinct({ id: poolFeeLogs.swimmerId }).from(poolFeeLogs).where(and(eq(poolFeeLogs.branchId, branchId), eq(poolFeeLogs.kind, 'upfront'), isNull(poolFeeLogs.voidedAt)))))),
  ]);
  return (swimmerId: number) => {
    const mine = logs.filter((l) => l.swimmerId === swimmerId);
    const daily = new Set(mine.filter((l) => l.kind === 'daily').map((l) => l.startDate));
    const upfront = mine.filter((l) => l.kind === 'upfront');
    return { daily, upfront: upfront.length > 0, ...poolLedger(upfront, swims.filter((x) => x.swimmerId === swimmerId && !daily.has(x.date)).map((x) => x.date)) };
  };
}

export function registerPoolFeeRoutes(app: Express, d: Deps) {
  route(app, 'get', '/api/admin/pool-fees', 'Failed to load pool charges.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'pool:tracking');
    if (!ctx) return;
    const today = todayInNairobi();
    const date = req.query['date'] === undefined ? today : req.query['date'];
    if (!isValidDate(date)) throw new HttpError(400, 'Choose a valid date.');
    const branches = (await db.select({ id: coreBranches.id, name: coreBranches.name, active: coreBranches.active }).from(coreBranches).orderBy(asc(coreBranches.id))).filter((b) => b.active && inScope(ctx, b.id));
    const branchId = idOf(req.query['branchId']) || (branches[0]?.id ?? 0);
    if (!branches.some((b) => b.id === branchId)) throw new HttpError(404, 'Venue not found.');
    const [state, people, bookings, marks, plans, closures, rates, logs] = await Promise.all([
      venueState(branchId),
      db.select({ sw: crmSwimmers, a: crmAccounts }).from(crmSwimmers).innerJoin(crmAccounts, eq(crmAccounts.id, crmSwimmers.accountId)),
      db.select({ b: opsSlotBookings, s: opsSlots }).from(opsSlotBookings).innerJoin(opsSlots, eq(opsSlots.id, opsSlotBookings.slotId)).where(and(eq(opsSlots.branchId, branchId), eq(opsSlots.status, 'active'), eq(opsSlotBookings.status, 'booked'))),
      db.select().from(opsAttendanceLog).where(and(eq(opsAttendanceLog.branchId, branchId), eq(opsAttendanceLog.sessionDate, date))),
      db.select().from(billingSubscriptions).where(and(eq(billingSubscriptions.status, 'active'), gte(billingSubscriptions.endDate, today))),
      db.select().from(opsCalendarEvents).where(and(eq(opsCalendarEvents.kind, 'closure'), eq(opsCalendarEvents.status, 'active'))),
      db.select().from(billingVenueRates).where(and(eq(billingVenueRates.branchId, branchId), eq(billingVenueRates.active, true))),
      db.select().from(poolFeeLogs).where(eq(poolFeeLogs.branchId, branchId)).orderBy(desc(poolFeeLogs.id)).limit(100),
    ]);
    const isClosed = (x: string) => closures.some((c) => (c.branchId === null || c.branchId === branchId) && c.startDate <= x && x <= c.endDate);
    const who = (id: number) => people.find((p) => p.sw.id === id);
    const name = (id: number) => { const p = who(id); return p ? `${p.sw.firstName} ${p.sw.lastName}` : 'Swimmer'; };
    const due = (b: typeof bookings[number]) => b.s.dayOfWeek === dayOfWeekOf(date) && b.s.effectiveFrom <= date && (!b.s.effectiveTo || b.s.effectiveTo >= date) && (!b.b.startsOn || b.b.startsOn <= date) && (!b.b.endsOn || b.b.endsOn >= date);
    const swam = new Set(marks.filter((m) => m.status === 'present' || m.status === 'late').map((m) => m.swimmerId));
    const expected = isClosed(date) ? [] : bookings.filter(due).map((b) => b.b.swimmerId);
    const marked = new Set(marks.map((m) => m.swimmerId));
    const dayIds = [...new Set([...swam, ...expected.filter((id) => !marked.has(id))])];
    const swimmers = people.filter((p) => BOOKABLE_ACCOUNT_STATUSES.includes(p.a.onboardingStatus) && (p.a.branchId === branchId || bookings.some((b) => b.b.swimmerId === p.sw.id))).map(({ sw, a }) => {
      const s = state(sw.id);
      const held = bookings.filter((b) => b.b.swimmerId === sw.id).map((b) => ({ ...b.s, startsOn: b.b.startsOn, endsOn: b.b.endsOn }));
      const end = plans.filter((p) => p.swimmerId === sw.id).map((p) => p.endDate).sort().pop();
      return { id: sw.id, name: `${sw.firstName} ${sw.lastName}`, accountId: a.id, guardianName: a.guardianName, phone: a.guardianPhone, upfront: s.upfront, paidDays: s.paidDays, usedDays: s.usedDays, left: s.left, planEnd: end ?? null, planDaysLeft: end ? poolDays(held, today, end, isClosed).length : 0 };
    }).sort((x, y) => x.name.localeCompare(y.name));
    res.json({
      today, date, branchId, branches, lowDays: LOW_POOL_DAYS, rates: rates.map((r) => ({ name: r.name, amountKes: r.amountKes, basis: r.basis })),
      day: dayIds.map((id) => {
        const s = state(id);
        const status = s.daily.has(date) ? 'paid_today' : swam.has(id) ? (s.covered.includes(date) ? 'covered' : 'to_pay') : s.left > 0 ? 'expected_covered' : 'expected_to_pay';
        const p = who(id);
        return { swimmerId: id, name: name(id), guardianName: p?.a.guardianName ?? '', phone: p?.a.guardianPhone ?? '', swam: swam.has(id), status, left: s.left, upfront: s.upfront };
      }).sort((x, y) => x.name.localeCompare(y.name)),
      topUps: swimmers.filter((s) => s.upfront && s.left <= LOW_POOL_DAYS && s.planDaysLeft > s.left).map((s) => s.id),
      swimmers,
      logs: logs.map((l) => ({ id: l.id, swimmerId: l.swimmerId, name: name(l.swimmerId), kind: l.kind, days: l.days, startDate: l.startDate, amountKes: l.amountKes, reference: l.reference, note: l.note, by: l.recordedByEmail, at: l.createdAt, voided: l.voidedAt !== null, voidReason: l.voidReason })),
    });
  });

  route(app, 'post', '/api/admin/pool-fees', 'Failed to save the pool payment.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'pool:tracking');
    if (!ctx) return;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const branchId = idOf(b['branchId']);
    const branch = (await db.select().from(coreBranches).where(eq(coreBranches.id, branchId)))[0];
    if (!branch || !inScope(ctx, branchId)) throw new HttpError(404, 'Venue not found.');
    const p = (await db.select({ sw: crmSwimmers, a: crmAccounts }).from(crmSwimmers).innerJoin(crmAccounts, eq(crmAccounts.id, crmSwimmers.accountId)).where(eq(crmSwimmers.id, idOf(b['swimmerId']))))[0];
    // A swimmer from another venue may train here, but only if they hold a place or have swum here.
    const known = p && (p.a.branchId === branchId || (await db.select({ id: opsSlotBookings.id }).from(opsSlotBookings).innerJoin(opsSlots, eq(opsSlots.id, opsSlotBookings.slotId)).where(and(eq(opsSlotBookings.swimmerId, p.sw.id), eq(opsSlots.branchId, branchId))).limit(1))[0]
      || (await db.select({ id: opsAttendanceLog.id }).from(opsAttendanceLog).where(and(eq(opsAttendanceLog.swimmerId, p.sw.id), eq(opsAttendanceLog.branchId, branchId))).limit(1))[0]);
    if (!p || !known) throw new HttpError(404, 'Swimmer not found at this venue.');
    const kind = b['kind'];
    if (kind !== 'upfront' && kind !== 'daily') throw new HttpError(400, 'Choose upfront or daily.');
    const days = kind === 'daily' ? 1 : Number(b['days']);
    if (!Number.isInteger(days) || days < 1 || days > 366) throw new HttpError(400, 'Enter how many pool days were paid for (1 to 366).');
    const today = todayInNairobi();
    const startDate = b['startDate'] || today;
    if (!isValidDate(startDate) || startDate > addDays(today, 60) || startDate < addDays(today, -366) || (kind === 'daily' && startDate > today)) throw new HttpError(400, 'Choose a valid date.');
    const amount = b['amountKes'] === undefined || b['amountKes'] === null || b['amountKes'] === '' ? null : Number(b['amountKes']);
    if (amount !== null && (!Number.isInteger(amount) || amount < 0 || amount > 1_000_000)) throw new HttpError(400, 'Enter a valid amount, or leave it blank.');
    const reference = text(b['reference'], 60);
    if (kind === 'daily' && (await db.select().from(poolFeeLogs).where(and(eq(poolFeeLogs.swimmerId, p.sw.id), eq(poolFeeLogs.branchId, branchId), eq(poolFeeLogs.kind, 'daily'), eq(poolFeeLogs.startDate, startDate), isNull(poolFeeLogs.voidedAt))))[0]) throw new HttpError(409, `${p.sw.firstName} is already marked as paid for that day.`);
    if (kind === 'upfront' && reference && (await db.select().from(poolFeeLogs).where(and(eq(poolFeeLogs.swimmerId, p.sw.id), eq(poolFeeLogs.kind, 'upfront'), isNull(poolFeeLogs.voidedAt)))).some((l) => l.reference.toUpperCase() === reference.toUpperCase())) throw new HttpError(409, `That receipt is already recorded for ${p.sw.firstName}.`);
    const row = (await db.insert(poolFeeLogs).values({ swimmerId: p.sw.id, branchId, kind, days, startDate, amountKes: amount, reference, note: text(b['note'], 300), recordedByEmail: ctx.user.email }).returning())[0]!;
    await db.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, 'POOL_PAYMENT_LOGGED', 'pool_fee_logs', row.id, `${p.a.accountCode} ${p.sw.firstName}: ${kind === 'daily' ? `paid for ${startDate}` : `${days} days from ${startDate}`}`));
    res.status(201).json({ ok: true, id: row.id });
  });

  route(app, 'post', '/api/admin/pool-fees/:id/void', 'Failed to remove the entry.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'pool:tracking');
    if (!ctx) return;
    const row = (await db.select().from(poolFeeLogs).where(eq(poolFeeLogs.id, idOf(req.params['id']))))[0];
    if (!row || !inScope(ctx, row.branchId)) throw new HttpError(404, 'Entry not found.');
    const reason = text((req.body as Record<string, unknown> | undefined)?.['reason'], 300);
    if (reason.length < 3) throw new HttpError(400, 'Give a reason.');
    const done = await db.update(poolFeeLogs).set({ voidedAt: new Date(), voidedByEmail: ctx.user.email, voidReason: reason }).where(and(eq(poolFeeLogs.id, row.id), isNull(poolFeeLogs.voidedAt))).returning();
    if (!done[0]) throw new HttpError(409, 'This entry was already removed.');
    await db.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, 'POOL_PAYMENT_REMOVED', 'pool_fee_logs', row.id, reason));
    res.json({ ok: true });
  });
}
