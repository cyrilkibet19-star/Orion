import type { Express } from 'express';
import { and, asc, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { coreBranches, crmAccounts, crmSwimmers, eventsGalas, eventsRegistrations, opsAuditLogs } from '../db/schema.ts';
import { campDates, campWeeks, dateLabel, quoteCamp, type CampShape } from '../shared/billing.ts';
import { isVenueEvent, validateEvent } from '../shared/config.ts';
import { todayInNairobi } from '../shared/slots.ts';
import { idOf, inScope, route, text, type Deps, type StaffCtx } from './deps.ts';
import { HttpError, raiseInvoice, type Tx } from './money.ts';
import { loadBillingRules } from './plans.ts';

type EventRow = typeof eventsGalas.$inferSelect;
const lastDay = (e: Pick<EventRow, 'eventDate' | 'endDate'>) => e.endDate ?? e.eventDate;
export const eventOver = (e: Pick<EventRow, 'eventDate' | 'endDate'>, today: string) => lastDay(e) < today;
const datesOf = (e: EventRow) => campDates({ eventDate: e.eventDate, endDate: lastDay(e), trainingDays: e.trainingDays.length ? e.trainingDays : [0, 1, 2, 3, 4, 5, 6] });
const campOf = (e: EventRow): CampShape => ({ eventDate: e.eventDate, endDate: lastDay(e), trainingDays: e.trainingDays, weeklyFeeKes: e.weeklyFeeKes ?? 0, walkInFeeKes: e.walkInFeeKes ?? 0 });

/** Events with full sessions marked (never how many places are left). */
export async function publicEvents(liveBranches: Set<number>) {
  const today = todayInNairobi();
  const rows = (await db.select().from(eventsGalas).where(eq(eventsGalas.active, true)).orderBy(asc(eventsGalas.eventDate))).filter((e) => (e.branchId === null || liveBranches.has(e.branchId)) && !eventOver(e, today));
  const regs = rows.length ? await db.select({ eventId: eventsRegistrations.eventId, sessionName: eventsRegistrations.sessionName, dates: eventsRegistrations.datesJson }).from(eventsRegistrations) : [];
  return rows.map((e) => {
    const { registeredCount: _n, capacity: _c, ...pub } = e;
    const left = datesOf(e).filter((d) => d >= today);
    return {
      ...pub,
      sessionsJson: e.sessionsJson.map((s) => ({
        name: s.name, startTime: s.startTime, endTime: s.endTime,
        fullDates: left.filter((d) => regs.filter((r) => r.eventId === e.id && r.sessionName === s.name && r.dates.includes(d)).length >= s.capacity),
      })),
      weeks: e.eventType === 'camp' ? campWeeks(campOf(e)).map((w) => ({ monday: w.monday, dates: w.dates.filter((d) => d >= today) })).filter((w) => w.dates.length) : [],
    };
  });
}

export function registerEventRoutes(app: Express, d: Deps) {
  // Galas, trips and other events are for every branch, so only organisation-wide roles manage them.
  const mayManage = (ctx: StaffCtx, branchId: number | null) => branchId === null ? ctx.scopeBranchId === null : inScope(ctx, branchId);
  async function check(ctx: StaffCtx, input: unknown) {
    const v = validateEvent(input);
    if (!v.ok) throw new HttpError(400, v.error);
    if (!mayManage(ctx, v.value.branchId)) throw new HttpError(403, isVenueEvent(v.value.eventType) ? 'You can only add events for your own venue.' : 'Galas, trips and other events are for all branches. A General Manager or Owner adds them.');
    if (v.value.branchId !== null) {
      const b = (await db.select().from(coreBranches).where(eq(coreBranches.id, v.value.branchId)))[0];
      if (!b?.active) throw new HttpError(400, 'Choose an active branch.');
      v.value.venue ||= b.name;
      if (datesOf(v.value as unknown as EventRow).length === 0) throw new HttpError(400, 'None of the training days fall between those dates.');
    }
    return v.value;
  }

  route(app, 'get', '/api/admin/events', 'Failed to load events admin.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'admin:events');
    if (!ctx) return;
    const [events, regs, accounts, rules] = await Promise.all([
      db.select().from(eventsGalas).orderBy(asc(eventsGalas.eventDate)), db.select().from(eventsRegistrations).orderBy(desc(eventsRegistrations.createdAt)),
      db.select({ id: crmAccounts.id, branchId: crmAccounts.branchId }).from(crmAccounts), loadBillingRules(),
    ]);
    const mine = new Set(accounts.filter((a) => inScope(ctx, a.branchId)).map((a) => a.id));
    res.json({
      events: events.filter((e) => e.branchId === null || inScope(ctx, e.branchId)).map((e) => ({ ...e, canEdit: mayManage(ctx, e.branchId) })),
      registrations: regs.filter((r) => mine.has(r.accountId)),
      campDefaults: { weeklyFeeKes: rules.campWeeklyKes, walkInFeeKes: rules.campWalkInKes, trainingDays: rules.campDays },
      orgWide: ctx.scopeBranchId === null, scopeBranchId: ctx.scopeBranchId,
    });
  });
  route(app, 'post', '/api/admin/events', 'Failed to create event.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'admin:events');
    if (!ctx) return;
    const rules = await loadBillingRules();
    const value = await check(ctx, { weeklyFeeKes: rules.campWeeklyKes, walkInFeeKes: rules.campWalkInKes, trainingDays: rules.campDays, ...(req.body as object) });
    const event = (await db.insert(eventsGalas).values(value).returning())[0]!;
    await db.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, 'EVENT_CREATED', 'events_galas', event.id, `"${event.title}" added for ${event.eventDate}`));
    res.status(201).json({ event });
  });
  // Edit any field, or remove/restore (soft: existing registrations and invoices are kept).
  route(app, 'patch', '/api/admin/events/:id', 'Failed to update event.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'admin:events');
    if (!ctx) return;
    const { active, ...fields } = (req.body ?? {}) as Record<string, unknown>;
    const event = await db.transaction(async (tx) => {
      const cur = (await tx.select().from(eventsGalas).where(eq(eventsGalas.id, idOf(req.params['id']))).for('update'))[0];
      if (!cur || (cur.branchId !== null && !inScope(ctx, cur.branchId))) throw new HttpError(404, 'Event not found.');
      if (!mayManage(ctx, cur.branchId)) throw new HttpError(403, 'This event is for all branches. A General Manager or Owner edits it.');
      const patch: Partial<typeof eventsGalas.$inferInsert> = typeof active === 'boolean' ? { active } : {};
      if (Object.keys(fields).length > 0) {
        const value = await check(ctx, { ...cur, ...fields });
        const regs = await tx.select().from(eventsRegistrations).where(eq(eventsRegistrations.eventId, cur.id));
        if (regs.length > 0) {
          if (value.eventType !== cur.eventType || value.branchId !== cur.branchId) throw new HttpError(409, 'Swimmers are already registered, so the type and branch cannot change.');
          const days = new Set(datesOf({ ...cur, ...value } as EventRow));
          if (regs.some((r) => r.datesJson.some((x) => !days.has(x)))) throw new HttpError(409, 'Swimmers are registered on days you are removing.');
          for (const r of regs) if (r.sessionName && !value.sessionsJson.some((s) => s.name === r.sessionName)) throw new HttpError(409, `${r.sessionName} has swimmers registered, so it cannot be removed.`);
          for (const s of value.sessionsJson) for (const x of days) {
            const n = regs.filter((r) => r.sessionName === s.name && r.datesJson.includes(x)).length;
            if (n > s.capacity) throw new HttpError(409, `${s.name} already has ${n} swimmers on ${dateLabel(x)}.`);
          }
        }
        Object.assign(patch, value);
      }
      if (Object.keys(patch).length === 0) throw new HttpError(400, 'Nothing to change.');
      const row = (await tx.update(eventsGalas).set(patch).where(eq(eventsGalas.id, cur.id)).returning())[0]!;
      const verb = active === false ? 'removed' : active === true ? 'restored' : 'updated';
      await tx.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, 'EVENT_' + verb.toUpperCase(), 'events_galas', cur.id, `"${row.title}" ${verb}`));
      return row;
    });
    res.json({ event });
  });

  // ---- Families ----
  async function priceEntry(tx: Tx | typeof db, e: EventRow, b: Record<string, unknown>) {
    const today = todayInNairobi();
    if (!e.active || eventOver(e, today)) throw new HttpError(409, 'This event has finished.');
    const session = e.sessionsJson.length ? e.sessionsJson.find((s) => s.name === text(b['sessionName'], 40)) ?? (e.sessionsJson.length === 1 ? e.sessionsJson[0] : undefined) : undefined;
    if (e.sessionsJson.length && !session) throw new HttpError(400, 'Choose a session.');
    let dates: string[] = [], totalKes = e.feeKes, label = '';
    if (e.eventType === 'camp' && e.sessionsJson.length) {
      const list = (k: string) => (Array.isArray(b[k]) ? (b[k] as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, 100) : []);
      const q = quoteCamp(campOf(e), { weeks: list('weeks'), dates: list('dates') }, today);
      if (!q.ok) throw new HttpError(400, q.error);
      ({ dates, totalKes, label } = q);
    } else if (session) dates = datesOf(e).filter((x) => x >= today);
    if (session) {
      const regs = await tx.select().from(eventsRegistrations).where(and(eq(eventsRegistrations.eventId, e.id), eq(eventsRegistrations.sessionName, session.name)));
      const full = dates.find((x) => regs.filter((r) => r.datesJson.includes(x)).length >= session.capacity);
      if (full) throw new HttpError(409, `${session.name} is full on ${dateLabel(full)}. Choose another session or day.`);
    } else if (e.capacity !== null && e.registeredCount >= e.capacity) throw new HttpError(409, 'This event is full.');
    return { session, dates, totalKes, label };
  }
  route(app, 'post', '/api/parent/events/quote', 'Failed to work out the price.', async (req, res) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const e = (await db.select().from(eventsGalas).where(eq(eventsGalas.id, idOf(b['eventId']))))[0];
    if (!e) throw new HttpError(404, 'Event not found.');
    const { totalKes, label, dates } = await priceEntry(db, e, b);
    res.json({ totalKes, label, dates });
  });
  route(app, 'post', '/api/parent/events/register', 'Failed to register swimmer for event.', async (req, res) => {
    const own = await d.ownAccount(req.user!.uid);
    if (!own) throw new HttpError(400, 'Finish your sign-up first.');
    const { account } = own;
    if (['rejected', 'closed', 'suspended'].includes(account.onboardingStatus)) throw new HttpError(409, 'This account is closed. Please contact Orion.');
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (b['consentSigned'] !== true) throw new HttpError(400, 'Tick the consent for this event.');
    const out = await db.transaction(async (tx) => {
      // The event row is locked, so the last place cannot be sold twice.
      const e = (await tx.select().from(eventsGalas).where(eq(eventsGalas.id, idOf(b['eventId']))).for('update'))[0];
      if (!e || !e.active) throw new HttpError(404, 'Event not found.');
      const sw = (await tx.select().from(crmSwimmers).where(and(eq(crmSwimmers.id, idOf(b['swimmerId'])), eq(crmSwimmers.accountId, account.id))))[0];
      if (!sw) throw new HttpError(404, 'Swimmer not found.');
      const age = Number(e.eventDate.slice(0, 4)) - Number(sw.dob.slice(0, 4));
      if (age < e.minAge || age > e.maxAge) throw new HttpError(400, `${sw.firstName} (age ${age}) is outside the ${e.minAge} to ${e.maxAge} years allowed for this event.`);
      const entry = await priceEntry(tx, e, b);
      if (typeof b['expectedTotalKes'] === 'number' && b['expectedTotalKes'] !== entry.totalKes) throw new HttpError(409, `The price is now KES ${entry.totalKes.toLocaleString()}. Check it and try again.`);
      const before = await tx.select().from(eventsRegistrations).where(and(eq(eventsRegistrations.eventId, e.id), eq(eventsRegistrations.swimmerId, sw.id)));
      if (before.some((r) => entry.dates.length === 0 || r.datesJson.length === 0 || r.datesJson.some((x) => entry.dates.includes(x)))) throw new HttpError(409, `${sw.firstName} is already registered${entry.dates.length > 1 ? ' for some of those days' : ''}.`);
      const today = todayInNairobi();
      const first = entry.dates[0] ?? e.eventDate;
      const invoice = entry.totalKes === 0 ? null : await raiseInvoice(tx, {
        accountId: account.id, branchId: e.branchId ?? account.branchId, category: 'event', amountKes: entry.totalKes, dueDate: first < today ? today : first,
        description: [e.title, `${sw.firstName} ${sw.lastName}`, entry.session?.name, entry.label].filter(Boolean).join(', '),
      });
      const registration = (await tx.insert(eventsRegistrations).values({
        eventId: e.id, accountId: account.id, swimmerId: sw.id, swimmerName: `${sw.firstName} ${sw.lastName}`, consentSigned: true, sessionName: entry.session?.name ?? '', datesJson: entry.dates,
        invoiceId: invoice?.id ?? null, paymentStatus: invoice === null ? 'free' : invoice.status === 'paid' ? 'paid' : 'unpaid',
      }).returning())[0]!;
      await tx.update(eventsGalas).set({ registeredCount: e.registeredCount + 1 }).where(eq(eventsGalas.id, e.id));
      return { registration, invoice };
    });
    res.json(out);
  });
}
