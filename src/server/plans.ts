import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  academyPackages, academyProgrammes, billingInvoices, billingPriceOverrides, billingSubscriptions, commsBroadcasts, crmAccounts, crmSwimmers,
  opsAuditLogs, opsCalendarEvents, opsSlotBookings, opsSlots, trainingGroups, type PlanWish,
} from '../db/schema.ts';
import {
  dateLabel, quoteChange, quoteNewPlan, slotLevel,
  type Quote, type QuoteContext, type Tier,
} from '../shared/billing.ts';
import { WEEKS_PER_MONTH } from '../shared/fees.ts';
import { poolDays } from '../shared/poolFees.ts';
import { overrideAppliesTo } from '../shared/onboarding.ts';
import { BOOKABLE_ACCOUNT_STATUSES, DAY_NAMES, addDays, bookingOutcome, isValidDate, swimmerClash, todayInNairobi } from '../shared/slots.ts';
import { HttpError, raiseInvoice, type Tx } from './money.ts';
import { loadBillingRules } from './rules.ts';
import { loadStanding, planDues } from './training.ts';
export { loadBillingRules };

type Account = typeof crmAccounts.$inferSelect;
type Swimmer = typeof crmSwimmers.$inferSelect;
type Slot = typeof opsSlots.$inferSelect;
type Booking = typeof opsSlotBookings.$inferSelect;
export type Actor = { uid: string; email: string; staff: boolean };
type Q = Tx | typeof db;

export const nowInNairobi = () => new Date(Date.now() + 3 * 3_600_000).toISOString().slice(11, 16);

export const describeSlot = (s: Pick<Slot, 'dayOfWeek' | 'startTime' | 'endTime'>) => `${DAY_NAMES[s.dayOfWeek]} ${s.startTime} to ${s.endTime}`;

export async function notifyFamily(q: Q, account: Pick<Account, 'id' | 'branchId' | 'guardianName' | 'accountCode'>, subject: string, message: string, by = 'system') {
  await q.insert(commsBroadcasts).values({
    branchId: account.branchId, targetScope: 'account', targetId: account.id, targetLabel: `${account.guardianName} (${account.accountCode})`,
    channel: 'portal', templateName: 'automatic', subject, message, recipientCount: 1, sentByEmail: by,
  });
}

async function tiersFor(q: Q, programmeId: number): Promise<Tier[]> {
  const rows = await q.select().from(academyPackages).where(and(eq(academyPackages.programmeId, programmeId), eq(academyPackages.active, true)));
  return rows.filter((p) => p.sessionsIncluded % WEEKS_PER_MONTH === 0)
    .map((p) => ({ sessionsPerWeek: p.sessionsIncluded / WEEKS_PER_MONTH, monthlyFeeKes: p.priceKes })).sort((a, b) => a.sessionsPerWeek - b.sessionsPerWeek);
}
async function quoteContext(q: Q, branchId: number, programmeId: number, accountId: number | null): Promise<QuoteContext> {
  // One at a time: inside a transaction these share a single connection.
  const rules = await loadBillingRules(q);
  const tiers = await tiersFor(q, programmeId);
  const closures = await q.select().from(opsCalendarEvents).where(and(eq(opsCalendarEvents.kind, 'closure'), eq(opsCalendarEvents.status, 'active')));
  const discounts = accountId === null ? [] : await q.select().from(billingPriceOverrides).where(and(eq(billingPriceOverrides.accountId, accountId), eq(billingPriceOverrides.status, 'approved')));
  return {
    today: todayInNairobi(), now: nowInNairobi(), rules, tiers,
    isClosed: (d) => closures.some((c) => (c.branchId === null || c.branchId === branchId) && c.startDate <= d && d <= c.endDate),
    discountPercent: (m) => discounts.find((o) => overrideAppliesTo(o, m))?.discountPercent ?? 0,
  };
}

export async function programmeOf(q: Q, swimmer: Swimmer, account: Account): Promise<number> {
  if (swimmer.programmeId !== null) return swimmer.programmeId;
  if (swimmer.currentGroupId !== null) {
    const g = (await q.select().from(trainingGroups).where(eq(trainingGroups.id, swimmer.currentGroupId)))[0];
    if (g) return g.programmeId;
  }
  if (account.preferredProgrammeId !== null) return account.preferredProgrammeId;
  throw new HttpError(409, `Choose a squad for ${swimmer.firstName} first.`);
}

/** Slots families can pick, with how full they are but never the numbers. */
export async function slotOptions(branchId: number, belowPercent: number) {
  const today = todayInNairobi();
  const slots = (await db.select().from(opsSlots).where(and(eq(opsSlots.branchId, branchId), eq(opsSlots.kind, 'regular'), eq(opsSlots.status, 'active'))).orderBy(asc(opsSlots.dayOfWeek), asc(opsSlots.startTime)))
    .filter((s) => !s.effectiveTo || s.effectiveTo >= today);
  const held = slots.length === 0 ? [] : await db.select({ slotId: opsSlotBookings.slotId, n: sql<number>`count(*)::int` }).from(opsSlotBookings)
    .where(and(inArray(opsSlotBookings.slotId, slots.map((s) => s.id)), eq(opsSlotBookings.status, 'booked'))).groupBy(opsSlotBookings.slotId);
  return slots.map((s) => ({
    id: s.id, branchId: s.branchId, programmeId: s.programmeId, title: s.title, dayOfWeek: s.dayOfWeek, startTime: s.startTime, endTime: s.endTime, coachName: s.coachName,
    effectiveFrom: s.effectiveFrom, level: slotLevel(held.find((h) => h.slotId === s.id)?.n ?? 0, s.capacity, belowPercent),
  }));
}

export async function planOptions(branchId: number) {
  const rules = await loadBillingRules();
  const programmes = await db.select().from(academyProgrammes).where(eq(academyProgrammes.branchId, branchId)).orderBy(asc(academyProgrammes.id));
  return {
    today: todayInNairobi(),
    rules: { sessionRateKes: rules.sessionRateKes, upgradeHalfFromDay: rules.upgradeHalfFromDay, maxMonths: rules.maxMonths, renewalNoticeDays: rules.renewalNoticeDays, requireSlotApproval: rules.requireSlotApproval, depositPercent: rules.depositPercent, balanceDueDays: rules.balanceDueDays },
    slots: await slotOptions(branchId, rules.recommendBelowPercent),
    tiers: Object.fromEntries(await Promise.all(programmes.map(async (p) => [p.id, await tiersFor(db, p.id)] as const))),
    programmes: programmes.map((p) => ({ id: p.id, name: p.name })),
  };
}

const livePeriods = (q: Q, swimmerIds: number[], from: string) => q.select().from(billingSubscriptions)
  .where(and(inArray(billingSubscriptions.swimmerId, swimmerIds), eq(billingSubscriptions.status, 'active'), gte(billingSubscriptions.endDate, from))).orderBy(asc(billingSubscriptions.startDate));

/** Everything the "Training days" screen needs, for the family and for staff helping them. */
export async function planView(account: Account) {
  const opts = await planOptions(account.branchId);
  const today = opts.today;
  const swimmers = await db.select().from(crmSwimmers).where(eq(crmSwimmers.accountId, account.id)).orderBy(asc(crmSwimmers.id));
  const ids = swimmers.map((s) => s.id);
  const [bookings, periods, past] = ids.length === 0 ? [[], [], []] : await Promise.all([
    db.select({ b: opsSlotBookings, s: opsSlots }).from(opsSlotBookings).innerJoin(opsSlots, eq(opsSlots.id, opsSlotBookings.slotId))
      .where(and(inArray(opsSlotBookings.swimmerId, ids), inArray(opsSlotBookings.status, ['booked', 'waitlist']), eq(opsSlots.kind, 'regular'), eq(opsSlots.status, 'active'))),
    livePeriods(db, ids, today),
    db.select().from(billingSubscriptions).where(and(inArray(billingSubscriptions.swimmerId, ids), eq(billingSubscriptions.status, 'active'), lt(billingSubscriptions.endDate, today))).orderBy(desc(billingSubscriptions.endDate)),
  ]);
  const active = BOOKABLE_ACCOUNT_STATUSES.includes(account.onboardingStatus);
  const closures = await db.select().from(opsCalendarEvents).where(and(eq(opsCalendarEvents.kind, 'closure'), eq(opsCalendarEvents.status, 'active')));
  const isClosed = (d: string) => closures.some((c) => (c.branchId === null || c.branchId === account.branchId) && c.startDate <= d && d <= c.endDate);
  const st = await loadStanding(db, ids);
  const dues = planDues(await db.select().from(billingInvoices).where(eq(billingInvoices.accountId, account.id)), st.rules.depositPercent);
  const rows = [];
  for (const sw of swimmers) {
    const mine = periods.filter((p) => p.swimmerId === sw.id);
    const plan = mine[0] ?? null;
    const last = mine[mine.length - 1] ?? null;
    const picks = bookings.filter((x) => x.b.swimmerId === sw.id);
    const expired = !plan && past.some((p) => p.swimmerId === sw.id);
    const programmeId = await programmeOf(db, sw, account).catch(() => null);
    rows.push({
      id: sw.id, firstName: sw.firstName, lastName: sw.lastName, programmeId, programmeName: opts.programmes.find((p) => p.id === programmeId)?.name ?? '',
      wish: sw.planWish,
      picks: picks.map(({ b, s }) => ({ bookingId: b.id, slotId: s.id, title: s.title, dayOfWeek: s.dayOfWeek, startTime: s.startTime, endTime: s.endTime, coachName: s.coachName, status: b.status, confirmation: b.confirmation, startsOn: b.startsOn, endsOn: b.endsOn })),
      plan: plan && { sessionsPerWeek: plan.sessionsPerWeek, monthlyFeeKes: plan.monthlyFeeKes, startDate: plan.startDate, endDate: last!.endDate },
      // Pool days still to come, so the family knows how many they could pay the pool for upfront.
      poolDaysLeft: last ? poolDays(picks.filter((x) => x.b.status === 'booked').map(({ b, s }) => ({ ...s, startsOn: b.startsOn, endsOn: b.endsOn })), today, last.endDate, isClosed).length : 0,
      paidUpTo: active && plan ? st.reach(sw.id) : null,
      expiredOn: expired ? past.find((p) => p.swimmerId === sw.id)!.endDate : null,
      canRenew: mine.length === 1 && plan!.endDate <= addDays(today, 31),
      renewalDue: expired || (mine.length === 1 && plan!.endDate <= addDays(today, opts.rules.renewalNoticeDays)),
      needsDays: active ? !plan && !expired : !sw.planWish,
      daysLeftToPick: plan ? Math.max(0, plan.sessionsPerWeek - picks.filter((x) => x.b.status === 'booked' && !x.b.endsOn).length) : 0,
    });
  }
  return { ...opts, active, dues, swimmers: rows };
}

export interface PlanInput { swimmerId: number; slotIds: number[]; months: number; startDate: string; renew: boolean; expectedTotalKes: number | null }
export function readPlanInput(body: unknown): PlanInput {
  const b = (body ?? {}) as Record<string, unknown>;
  const slotIds = Array.isArray(b['slotIds']) ? [...new Set(b['slotIds'].map(Number))] : [];
  if (slotIds.length === 0 || slotIds.length > 7 || slotIds.some((n) => !Number.isInteger(n) || n < 1)) throw new HttpError(400, 'Pick at least one training day.');
  const startDate = b['startDate'] === undefined || b['startDate'] === null || b['startDate'] === '' ? todayInNairobi() : b['startDate'];
  if (!isValidDate(startDate)) throw new HttpError(400, 'Choose a valid start date.');
  const months = b['months'] === undefined ? 1 : Number(b['months']);
  return { swimmerId: Number(b['swimmerId']), slotIds, months, startDate, renew: b['renew'] === true, expectedTotalKes: typeof b['expectedTotalKes'] === 'number' ? b['expectedTotalKes'] : null };
}

function noClash(slots: Slot[], name: string) {
  for (let i = 0; i < slots.length; i++) for (let j = i + 1; j < slots.length; j++) {
    if (swimmerClash(slots[i]!, slots[j]!)) throw new HttpError(409, `${name} cannot be in two sessions at once: ${describeSlot(slots[i]!)} and ${describeSlot(slots[j]!)}.`);
  }
}

/** Price only, before there is an account (the sign-up wizard). */
export async function estimatePlan(branchId: number, programmeId: number, i: PlanInput, accountId: number | null = null): Promise<Quote> {
  const slots = await db.select().from(opsSlots).where(inArray(opsSlots.id, i.slotIds));
  if (slots.length !== i.slotIds.length || slots.some((s) => s.branchId !== branchId || s.programmeId !== programmeId || s.kind !== 'regular' || s.status !== 'active')) {
    throw new HttpError(400, 'One of those training times is no longer offered. Pick again.');
  }
  noClash(slots, 'Your swimmer');
  const ctx = await quoteContext(db, branchId, programmeId, accountId);
  const start = i.startDate < ctx.today ? ctx.today : i.startDate;
  if (start > addDays(ctx.today, 31)) throw new HttpError(400, 'Choose a start date within the next month.');
  const q = quoteNewPlan(slots, i.months, start, ctx);
  if (!q.ok) throw new HttpError(400, q.error);
  return q.quote;
}

async function prepare(q: Q, account: Account, swimmer: Swimmer, i: PlanInput, actor: Actor) {
  const programmeId = await programmeOf(q, swimmer, account);
  const ctx = await quoteContext(q, account.branchId, programmeId, account.id);
  const today = ctx.today;
  const slots = await q.select().from(opsSlots).where(inArray(opsSlots.id, i.slotIds));
  const held = await q.select({ b: opsSlotBookings, s: opsSlots }).from(opsSlotBookings).innerJoin(opsSlots, eq(opsSlots.id, opsSlotBookings.slotId))
    .where(and(eq(opsSlotBookings.swimmerId, swimmer.id), inArray(opsSlotBookings.status, ['booked', 'waitlist'])));
  const regular = held.filter((x) => x.s.kind === 'regular');
  const have = new Set(regular.filter((x) => x.b.status === 'booked').map((x) => x.s.id));
  const added = slots.filter((s) => !have.has(s.id));
  if (slots.length !== i.slotIds.length || slots.some((s) => s.branchId !== account.branchId || s.kind !== 'regular' || s.status !== 'active' || (s.effectiveTo !== null && s.effectiveTo < today))) {
    throw new HttpError(409, 'One of those training times is no longer offered. Pick again.');
  }
  // Families pick from their swimmer's own squad. Staff may place a swimmer in any session at the venue.
  if (!actor.staff && added.some((s) => s.programmeId !== programmeId)) throw new HttpError(400, `Pick sessions for ${swimmer.firstName}'s squad.`);
  noClash([...slots, ...held.filter((x) => x.s.kind !== 'regular').map((x) => x.s)], swimmer.firstName);

  const periods = await livePeriods(q, [swimmer.id], today);
  let from: string;
  let result;
  if (i.renew && periods.length > 0) {
    if (periods.length > 1) throw new HttpError(409, `${swimmer.firstName}'s plan is already renewed to ${dateLabel(periods[1]!.endDate)}.`);
    if (periods[0]!.endDate > addDays(today, 31)) throw new HttpError(409, `You can renew from a month before the plan ends on ${dateLabel(periods[0]!.endDate)}.`);
    from = addDays(periods[0]!.endDate, 1);
    result = quoteNewPlan(slots, i.months, from, ctx, 'renewal');
  } else if (periods.length > 0) {
    from = periods[0]!.startDate > today ? periods[0]!.startDate : today;
    result = quoteChange(periods, slots, added, ctx);
  } else {
    from = i.startDate < today ? today : i.startDate;
    if (from > addDays(today, 31)) throw new HttpError(400, 'Choose a start date within the next month.');
    result = quoteNewPlan(slots, i.months, from, ctx, i.renew ? 'renewal' : 'new');
  }
  if (!result.ok) throw new HttpError(400, result.error);
  return { quote: result.quote, slots, added, regular, periods, from, ctx };
}

export async function quotePlan(account: Account, swimmer: Swimmer, i: PlanInput, actor: Actor): Promise<Quote> {
  return (await prepare(db, account, swimmer, i, actor)).quote;
}

/** Cancels a booking and gives the place to the next swimmer waiting. */
export async function releaseBooking(tx: Tx, b: Booking): Promise<number | null> {
  await tx.update(opsSlotBookings).set({ status: 'cancelled', cancelledAt: new Date() }).where(eq(opsSlotBookings.id, b.id));
  if (b.status !== 'booked') return null;
  const next = (await tx.select().from(opsSlotBookings).where(and(eq(opsSlotBookings.slotId, b.slotId), eq(opsSlotBookings.status, 'waitlist'))).orderBy(asc(opsSlotBookings.id)).limit(1))[0];
  if (!next) return null;
  await tx.update(opsSlotBookings).set({ status: 'booked' }).where(eq(opsSlotBookings.id, next.id));
  return next.swimmerId;
}
/** Locks slots in one fixed order so two people can never deadlock or overfill a session. */
export async function lockSlots(tx: Tx, ids: number[]): Promise<Slot[]> {
  return ids.length === 0 ? [] : tx.select().from(opsSlots).where(inArray(opsSlots.id, ids)).orderBy(asc(opsSlots.id)).for('update');
}
export async function heldCount(tx: Tx, slotId: number): Promise<number> {
  return (await tx.select({ n: sql<number>`count(*)::int` }).from(opsSlotBookings).where(and(eq(opsSlotBookings.slotId, slotId), eq(opsSlotBookings.status, 'booked'))))[0]!.n;
}

/** The charge split by month, discounts taken off. Payments settle these in order. */
export function byMonth(quote: Quote) {
  const m = new Map<string, number>();
  for (const l of quote.lines) m.set(l.month, (m.get(l.month) ?? 0) + l.amountKes);
  return [...m].map(([month, amountKes]) => ({ month, amountKes: Math.max(0, amountKes) })).sort((a, b) => a.month.localeCompare(b.month));
}

/** Saves the days, the plan and the charge together, or nothing at all. */
export async function applyPlan(tx: Tx, account: Account, swimmerId: number, i: PlanInput, actor: Actor) {
  const swimmer = (await tx.select().from(crmSwimmers).where(eq(crmSwimmers.id, swimmerId)).for('update'))[0]!;
  const before = await tx.select({ slotId: opsSlotBookings.slotId }).from(opsSlotBookings).where(and(eq(opsSlotBookings.swimmerId, swimmerId), eq(opsSlotBookings.status, 'booked')));
  await lockSlots(tx, [...new Set([...i.slotIds, ...before.map((x) => x.slotId)])]);
  const { quote, slots, added, regular, periods, from, ctx } = await prepare(tx, account, swimmer, i, actor);
  if (i.expectedTotalKes !== null && i.expectedTotalKes !== quote.totalKes) {
    throw new HttpError(409, `The price is now KES ${quote.totalKes.toLocaleString()}. Check it and confirm again.`);
  }
  for (const s of added) {
    if (bookingOutcome(await heldCount(tx, s.id), s.capacity) !== 'booked') throw new HttpError(409, `${describeSlot(s)} is now full. Pick another time.`);
  }
  const later = from > ctx.today ? from : null;
  for (const { b, s } of regular) {
    if (i.slotIds.includes(s.id)) {
      if (b.status === 'booked' && b.endsOn !== null) await tx.update(opsSlotBookings).set({ endsOn: null }).where(eq(opsSlotBookings.id, b.id));
    } else if (later && quote.kind === 'renewal') await tx.update(opsSlotBookings).set({ endsOn: addDays(later, -1) }).where(eq(opsSlotBookings.id, b.id));
    else await releaseBooking(tx, b);
  }
  const confirmation = ctx.rules.requireSlotApproval && !actor.staff ? 'awaiting' : 'confirmed';
  for (const s of added) {
    const waiting = regular.find((x) => x.s.id === s.id);
    if (waiting) await tx.update(opsSlotBookings).set({ status: 'booked', confirmation, startsOn: later }).where(eq(opsSlotBookings.id, waiting.b.id));
    else await tx.insert(opsSlotBookings).values({ slotId: s.id, swimmerId, accountId: account.id, status: 'booked', confirmation, startsOn: later, createdByEmail: actor.email });
  }
  if (quote.kind === 'new' || quote.kind === 'renewal') {
    await tx.insert(billingSubscriptions).values({ accountId: account.id, swimmerId, sessionsPerWeek: quote.sessionsPerWeek, monthlyFeeKes: quote.monthlyFeeKes, startDate: quote.startDate, endDate: quote.endDate, createdByEmail: actor.email });
  } else if (quote.kind === 'upgrade') {
    for (const p of periods.filter((x) => x.sessionsPerWeek < quote.sessionsPerWeek)) {
      await tx.update(billingSubscriptions).set({ sessionsPerWeek: quote.sessionsPerWeek, monthlyFeeKes: Math.max(p.monthlyFeeKes, quote.monthlyFeeKes) }).where(eq(billingSubscriptions.id, p.id));
    }
  }
  if (swimmer.planWish) await tx.update(crmSwimmers).set({ planWish: null }).where(eq(crmSwimmers.id, swimmerId));

  let invoice = null;
  const detail = quote.lines.map((l) => `${l.label} = ${l.amountKes.toLocaleString()}`).join('; ');
  if (quote.totalKes > 0) {
    const what = quote.kind === 'upgrade' ? `upgrade to ${quote.sessionsPerWeek} sessions a week` : `${quote.sessionsPerWeek} session${quote.sessionsPerWeek === 1 ? '' : 's'} a week, ${dateLabel(quote.startDate)} to ${dateLabel(quote.endDate)}`;
    invoice = await raiseInvoice(tx, { accountId: account.id, branchId: account.branchId, category: 'tuition', description: `${swimmer.firstName}: ${what}. ${detail}`, amountKes: quote.totalKes,
      dueDate: addDays(ctx.today, ctx.rules.balanceDueDays), plan: { swimmerId, months: byMonth(quote) } });
  }
  const action = { new: 'PLAN_STARTED', renewal: 'PLAN_RENEWED', upgrade: 'PLAN_UPGRADED', change: 'PLAN_DAYS_CHANGED' }[quote.kind];
  await tx.insert(opsAuditLogs).values({
    actorUid: actor.uid, actorEmail: actor.email, action, targetType: 'crm_swimmers', targetId: String(swimmerId),
    details: `${account.accountCode} ${swimmer.firstName}: ${slots.map(describeSlot).join(', ')}. KES ${quote.totalKes}${actor.staff ? ' (by staff)' : ''}`,
  });
  return { quote, invoice, confirmation };
}

/** Before approval the picks are kept as a wish: nothing is booked or charged yet. */
export async function saveWish(q: Q, account: Account, swimmer: Swimmer, i: PlanInput) {
  const quote = await estimatePlan(account.branchId, await programmeOf(q, swimmer, account), i, account.id);
  const wish: PlanWish = { slotIds: i.slotIds, months: i.months, startDate: i.startDate };
  await q.update(crmSwimmers).set({ planWish: wish }).where(eq(crmSwimmers.id, swimmer.id));
  return quote;
}

/** On approval: turns each swimmer's wish into bookings, a plan and a charge. A full slot never blocks approval. */
export async function activateWishes(accountId: number, by: { uid: string; email: string }) {
  const account = (await db.select().from(crmAccounts).where(eq(crmAccounts.id, accountId)))[0]!;
  const swimmers = await db.select().from(crmSwimmers).where(and(eq(crmSwimmers.accountId, accountId), isNotNull(crmSwimmers.planWish))).orderBy(asc(crmSwimmers.id));
  const out: Array<{ name: string; ok: boolean; message: string }> = [];
  for (const sw of swimmers) {
    const w = sw.planWish!;
    try {
      const r = await db.transaction((tx) => applyPlan(tx, account, sw.id, { swimmerId: sw.id, slotIds: w.slotIds, months: w.months, startDate: w.startDate, renew: false, expectedTotalKes: null }, { ...by, staff: false }));
      out.push({ name: sw.firstName, ok: true, message: `KES ${r.quote.totalKes.toLocaleString()}` });
    } catch (e) {
      if (!(e instanceof HttpError)) console.error('Plan activation failed:', e);
      const message = e instanceof HttpError ? e.message : 'Please pick the training days again.';
      await db.update(crmSwimmers).set({ planWish: null }).where(eq(crmSwimmers.id, sw.id));
      await notifyFamily(db, account, `Pick ${sw.firstName}'s training days`, `Your account is approved, but we could not book the days you chose. ${message} Open Training days to pick again.`);
      out.push({ name: sw.firstName, ok: false, message });
    }
  }
  return out;
}

/** Swimmers whose training for a month is already paid through a plan, so billing runs skip them. */
export async function coveredSwimmers(q: Q, month: string): Promise<Set<number>> {
  const rows = await q.select({ id: billingSubscriptions.swimmerId }).from(billingSubscriptions)
    .where(and(eq(billingSubscriptions.status, 'active'), lte(billingSubscriptions.startDate, `${month}-31`), gte(billingSubscriptions.endDate, `${month}-01`)));
  return new Set(rows.map((r) => r.id));
}

/** Hourly: free places given up at renewal, and send renewal requests. Safe to run on several servers. */
export async function housekeeping() {
  const today = todayInNairobi();
  const ended = await db.select().from(opsSlotBookings).where(and(inArray(opsSlotBookings.status, ['booked', 'waitlist']), isNotNull(opsSlotBookings.endsOn), lt(opsSlotBookings.endsOn, today)));
  for (const b of ended) await db.transaction(async (tx) => {
    await lockSlots(tx, [b.slotId]);
    const cur = (await tx.select().from(opsSlotBookings).where(eq(opsSlotBookings.id, b.id)))[0];
    if (cur && cur.status !== 'cancelled' && cur.endsOn && cur.endsOn < today) await releaseBooking(tx, cur);
  });
  const rules = await loadBillingRules();
  const due = await db.select().from(billingSubscriptions).where(and(eq(billingSubscriptions.status, 'active'), isNull(billingSubscriptions.renewalNotifiedAt), lte(billingSubscriptions.endDate, addDays(today, rules.renewalNoticeDays))));
  for (const p of due) {
    const renewed = (await db.select().from(billingSubscriptions).where(and(eq(billingSubscriptions.swimmerId, p.swimmerId), eq(billingSubscriptions.status, 'active'), sql`${billingSubscriptions.startDate} > ${p.endDate}`)))[0];
    await db.transaction(async (tx) => {
      const mine = await tx.update(billingSubscriptions).set({ renewalNotifiedAt: new Date() }).where(and(eq(billingSubscriptions.id, p.id), isNull(billingSubscriptions.renewalNotifiedAt))).returning();
      if (!mine[0] || renewed) return;
      const account = (await tx.select().from(crmAccounts).where(eq(crmAccounts.id, p.accountId)))[0]!;
      const sw = (await tx.select().from(crmSwimmers).where(eq(crmSwimmers.id, p.swimmerId)))[0]!;
      if (account.onboardingStatus === 'closed') return;
      await notifyFamily(tx, account, `Renew ${sw.firstName}'s training`, `${sw.firstName}'s plan ends on ${dateLabel(p.endDate)}. Open Training days to renew for 1 to ${rules.maxMonths} months and keep the same times.`);
    });
  }
}
