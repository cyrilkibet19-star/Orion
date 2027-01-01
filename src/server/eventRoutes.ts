import type { Express } from 'express';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { academyProgrammes, billingPaymentSubmissions, coreBranches, crmAccounts, crmSwimmers, eventsDeclines, eventsGalas, eventsRegistrations, opsAuditLogs } from '../db/schema.ts';
import { campDates, campWeeks, dateLabel, quoteCamp, type CampShape } from '../shared/billing.ts';
import { isApprovedAccount } from '../shared/onboarding.ts';
import { isVenueEvent, mpesaCode, validateEvent } from '../shared/config.ts';
import { ageOn, todayInNairobi } from '../shared/slots.ts';
import { idOf, inScope, route, text, type Deps, type StaffCtx } from './deps.ts';
import { HttpError, raiseInvoice, type Tx } from './money.ts';
import { loadBillingRules, notifyFamily } from './plans.ts';

type EventRow = typeof eventsGalas.$inferSelect;
const lastDay = (e: Pick<EventRow, 'eventDate' | 'endDate'>) => e.endDate ?? e.eventDate;
export const eventOver = (e: Pick<EventRow, 'eventDate' | 'endDate'>, today: string) => lastDay(e) < today;
const datesOf = (e: EventRow) => campDates({ eventDate: e.eventDate, endDate: lastDay(e), trainingDays: e.trainingDays.length ? e.trainingDays : [0, 1, 2, 3, 4, 5, 6] });
/** A gala over several days: families say which days they swim. */
const picksDays = (e: Pick<EventRow, 'eventType' | 'eventDate' | 'endDate'>) => e.eventType === 'gala' && lastDay(e) > e.eventDate;
const campOf = (e: EventRow): CampShape => ({ eventDate: e.eventDate, endDate: lastDay(e), trainingDays: e.trainingDays, weeklyFeeKes: e.weeklyFeeKes ?? 0, walkInFeeKes: e.walkInFeeKes ?? 0 });

/** Events with full sessions marked (never how many places are left). */
export async function publicEvents(liveBranches: Set<number>) {
  const today = todayInNairobi();
  const rows = (await db.select().from(eventsGalas).where(eq(eventsGalas.active, true)).orderBy(asc(eventsGalas.eventDate))).filter((e) => (e.branchId === null || liveBranches.has(e.branchId)) && !eventOver(e, today));
  const regs = rows.length ? await db.select({ eventId: eventsRegistrations.eventId, sessionName: eventsRegistrations.sessionName, dates: eventsRegistrations.datesJson }).from(eventsRegistrations) : [];
  return rows.map((e) => {
    const { registeredCount: _n, capacity: _c, payPhone: _p, eligibleSwimmerIds: chosen, ...pub } = e;
    const left = datesOf(e).filter((d) => d >= today);
    return {
      ...pub,
      // Who was selected is for their own family only.
      entry: chosen === null ? 'all' : chosen.length === 0 ? 'choosing' : 'selected',
      days: picksDays(e) ? left : [],
      sessionsJson: e.sessionsJson.map((s) => ({
        name: s.name, startTime: s.startTime, endTime: s.endTime,
        fullDates: left.filter((d) => regs.filter((r) => r.eventId === e.id && r.sessionName === s.name && r.dates.includes(d)).length >= s.capacity),
      })),
      weeks: e.eventType === 'camp' ? campWeeks(campOf(e)).map((w) => ({ monday: w.monday, dates: w.dates.filter((d) => d >= today) })).filter((w) => w.dates.length) : [],
    };
  });
}

/** Galas where staff selected some of these swimmers. */
export async function selectedFor(swimmerIds: number[]) {
  const today = todayInNairobi();
  const rows = (await db.select().from(eventsGalas).where(eq(eventsGalas.active, true))).filter((e) => e.eligibleSwimmerIds && !eventOver(e, today));
  return rows.flatMap((e) => { const mine = swimmerIds.filter((id) => e.eligibleSwimmerIds!.includes(id)); return mine.length ? [{ eventId: e.id, swimmerIds: mine }] : []; });
}
function mustBeSelected(e: EventRow, sw: { id: number; firstName: string }) {
  if (e.eligibleSwimmerIds && !e.eligibleSwimmerIds.includes(sw.id)) throw new HttpError(409, `${sw.firstName} is not selected for this gala. Please contact Orion.`);
}

/** A family's entries, with where to pay once a gala fee is posted. The title is there because finished galas leave the catalogue. */
export async function withGalaPay(regs: Array<typeof eventsRegistrations.$inferSelect>) {
  const ids = [...new Set(regs.filter((r) => r.feeKes !== null).map((r) => r.eventId))];
  const galas = ids.length ? await db.select({ id: eventsGalas.id, title: eventsGalas.title, payPhone: eventsGalas.payPhone }).from(eventsGalas).where(inArray(eventsGalas.id, ids)) : [];
  return regs.map((r) => { const g = r.feeKes === null ? undefined : galas.find((x) => x.id === r.eventId); return { ...r, eventTitle: g?.title ?? '', payPhone: g?.payPhone ?? '' }; });
}

/** Families answer until entries close. After that Orion makes any change. */
function checkOpen(e: EventRow) {
  if (e.entriesClose && e.entriesClose < todayInNairobi()) throw new HttpError(409, `Entries closed on ${dateLabel(e.entriesClose)}. Please contact Orion.`);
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
    const [declines, names] = [await db.select().from(eventsDeclines), await db.select({ id: crmSwimmers.id, accountId: crmSwimmers.accountId, f: crmSwimmers.firstName, l: crmSwimmers.lastName }).from(crmSwimmers)];
    const mine = new Set(accounts.filter((a) => inScope(ctx, a.branchId)).map((a) => a.id));
    // The same M-Pesa code for another family, another gala or Orion fees is worth a second look.
    const used = new Set((await db.select({ ref: billingPaymentSubmissions.mpesaRef }).from(billingPaymentSubmissions)).map((x) => x.ref));
    const codes = regs.map((r) => ({ code: mpesaCode(r.paymentMessage), accountId: r.accountId, eventId: r.eventId })).filter((x) => x.code);
    const manages = new Set(events.filter((e) => mayManage(ctx, e.branchId)).map((e) => e.id));
    res.json({
      events: events.filter((e) => e.branchId === null || inScope(ctx, e.branchId)).map((e) => ({ ...e, canEdit: mayManage(ctx, e.branchId) })),
      registrations: regs.filter((r) => mine.has(r.accountId)).map((r) => {
        const code = mpesaCode(r.paymentMessage);
        return { ...r, paymentMessage: manages.has(r.eventId) ? r.paymentMessage : '', codeReused: !!code && (used.has(code) || codes.some((x) => x.code === code && (x.accountId !== r.accountId || x.eventId !== r.eventId))) };
      }),
      declines: declines.flatMap((x) => { const s = names.find((n) => n.id === x.swimmerId); return s && mine.has(s.accountId) ? [{ id: x.id, eventId: x.eventId, swimmerName: `${s.f} ${s.l}`, note: x.note }] : []; }),
      campDefaults: { weeklyFeeKes: rules.campWeeklyKes, walkInFeeKes: rules.campWalkInKes, trainingDays: rules.campDays },
      orgWide: ctx.scopeBranchId === null, scopeBranchId: ctx.scopeBranchId,
    });
  });
  route(app, 'post', '/api/admin/events', 'Failed to create event.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'admin:events');
    if (!ctx) return;
    const rules = await loadBillingRules();
    const value = await check(ctx, { weeklyFeeKes: rules.campWeeklyKes, walkInFeeKes: rules.campWalkInKes, trainingDays: rules.campDays, ...(req.body as object) });
    const pick = value.eventType === 'gala' && (req.body as { selectSwimmers?: unknown }).selectSwimmers === true;
    const event = (await db.insert(eventsGalas).values({ ...value, eligibleSwimmerIds: pick ? [] : null }).returning())[0]!;
    await db.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, 'EVENT_CREATED', 'events_galas', event.id, `"${event.title}" added for ${event.eventDate}`));
    res.status(201).json({ event });
  });
  // Edit any field, or remove/restore (soft: existing registrations and invoices are kept).
  route(app, 'patch', '/api/admin/events/:id', 'Failed to update event.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'admin:events');
    if (!ctx) return;
    const { active, selectSwimmers, ...fields } = (req.body ?? {}) as Record<string, unknown>;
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
      if (typeof selectSwimmers === 'boolean' && (patch.eventType ?? cur.eventType) === 'gala') {
        // Switching to selected swimmers keeps those who already confirmed.
        if (!selectSwimmers) patch.eligibleSwimmerIds = null;
        else if (!cur.eligibleSwimmerIds) patch.eligibleSwimmerIds = [...new Set((await tx.select().from(eventsRegistrations).where(eq(eventsRegistrations.eventId, cur.id))).map((r) => r.swimmerId))];
      }
      if (Object.keys(patch).length === 0) throw new HttpError(400, 'Nothing to change.');
      const row = (await tx.update(eventsGalas).set(patch).where(eq(eventsGalas.id, cur.id)).returning())[0]!;
      const verb = active === false ? 'removed' : active === true ? 'restored' : 'updated';
      // Families who are coming must hear that it is off, back on, or at another time or place.
      const moved = ['eventDate', 'endDate', 'venue'].some((k) => row[k as 'venue'] !== cur[k as 'venue']);
      if (!eventOver(row, todayInNairobi()) && (row.active !== cur.active || (row.active && moved))) {
        const ids = [...new Set((await tx.select().from(eventsRegistrations).where(eq(eventsRegistrations.eventId, cur.id))).map((r) => r.accountId))];
        const when = `${dateLabel(row.eventDate)}${row.endDate ? ` to ${dateLabel(row.endDate)}` : ''}${row.venue ? `, ${row.venue}` : ''}`;
        for (const a of ids.length ? await tx.select().from(crmAccounts).where(inArray(crmAccounts.id, ids)) : [])
          await notifyFamily(tx, a, !row.active ? `Cancelled: ${row.title}` : moved ? `Changed: ${row.title}` : `Back on: ${row.title}`, !row.active ? `${row.title} on ${when} is cancelled.` : `${row.title}: ${when}.`, ctx.user.email, '/parent/events');
      }
      await tx.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, 'EVENT_' + verb.toUpperCase(), 'events_galas', cur.id, `"${row.title}" ${verb}${row.payPhone !== cur.payPhone ? `, pay number ${cur.payPhone || 'none'} to ${row.payPhone || 'none'}` : ''}`));
      return row;
    });
    res.json({ event });
  });

  /** Swimmers who could go: approved families, inside the gala's ages on its first day. */
  route(app, 'get', '/api/admin/events/:id/swimmers', 'Failed to load swimmers.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'admin:events');
    if (!ctx) return;
    const e = (await db.select().from(eventsGalas).where(eq(eventsGalas.id, idOf(req.params['id']))))[0];
    if (!e || e.eventType !== 'gala' || !mayManage(ctx, e.branchId)) throw new HttpError(404, 'Gala not found.');
    const [people, squads, branches] = [await db.select({ s: crmSwimmers, a: crmAccounts }).from(crmSwimmers).innerJoin(crmAccounts, eq(crmAccounts.id, crmSwimmers.accountId)), await db.select().from(academyProgrammes), await db.select().from(coreBranches)];
    const chosen = new Set(e.eligibleSwimmerIds ?? []);
    res.json({
      swimmers: people.map(({ s, a }) => ({
        id: s.id, name: `${s.firstName} ${s.lastName}`, age: ageOn(s.dob, e.eventDate), selected: chosen.has(s.id), approved: isApprovedAccount(a.onboardingStatus),
        squad: squads.find((p) => p.id === (s.programmeId ?? a.preferredProgrammeId))?.name ?? '', venue: branches.find((b) => b.id === a.branchId)?.name ?? '',
      })).filter((x) => x.selected || (x.approved && x.age >= e.minAge && x.age <= e.maxAge)).sort((x, y) => x.name.localeCompare(y.name)),
    });
  });
  /** Saves who is selected and tells the families of anyone added or taken off. */
  route(app, 'put', '/api/admin/events/:id/swimmers', 'Failed to save the swimmers.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'admin:events');
    if (!ctx) return;
    const raw = (req.body as { swimmerIds?: unknown } | undefined)?.swimmerIds;
    if (!Array.isArray(raw) || raw.length > 2000) throw new HttpError(400, 'Choose the swimmers.');
    const ids = [...new Set(raw.map(idOf))];
    const count = await db.transaction(async (tx) => {
      const e = (await tx.select().from(eventsGalas).where(eq(eventsGalas.id, idOf(req.params['id']))).for('update'))[0];
      if (!e || e.eventType !== 'gala' || !mayManage(ctx, e.branchId)) throw new HttpError(404, 'Gala not found.');
      if (!e.active || eventOver(e, todayInNairobi())) throw new HttpError(409, 'This gala has finished or was removed.');
      if (!e.eligibleSwimmerIds) throw new HttpError(409, 'This gala is open to every swimmer in the age range. Edit it first.');
      const before = new Set(e.eligibleSwimmerIds);
      const changed = [...ids.filter((id) => !before.has(id)), ...[...before].filter((id) => !ids.includes(id))];
      if (changed.length === 0) return ids.length;
      const people = await tx.select({ s: crmSwimmers, a: crmAccounts }).from(crmSwimmers).innerJoin(crmAccounts, eq(crmAccounts.id, crmSwimmers.accountId)).where(inArray(crmSwimmers.id, changed));
      const regs = await tx.select().from(eventsRegistrations).where(eq(eventsRegistrations.eventId, e.id));
      const families = new Map<number, { a: (typeof people)[number]['a']; on: string[]; off: string[] }>();
      for (const id of changed) {
        const p = people.find((x) => x.s.id === id);
        if (!p) { if (ids.includes(id)) throw new HttpError(400, 'One of those swimmers does not exist.'); continue; }
        const f = families.get(p.a.id) ?? { a: p.a, on: [], off: [] };
        families.set(p.a.id, f);
        if (ids.includes(id)) {
          const age = ageOn(p.s.dob, e.eventDate);
          if (!isApprovedAccount(p.a.onboardingStatus) || age < e.minAge || age > e.maxAge) throw new HttpError(400, `${p.s.firstName} (age ${age}) cannot be selected for this gala.`);
          f.on.push(p.s.firstName);
        } else {
          if (regs.some((r) => r.swimmerId === id)) throw new HttpError(409, `${p.s.firstName} has already confirmed, so cannot be taken off.`);
          f.off.push(p.s.firstName);
        }
      }
      await tx.update(eventsGalas).set({ eligibleSwimmerIds: ids }).where(eq(eventsGalas.id, e.id));
      for (const { a, on, off } of families.values()) {
        if (on.length) await notifyFamily(tx, a, `${on.join(' and ')} selected: ${e.title}`, `${on.join(' and ')} ${on.length === 1 ? 'is' : 'are'} selected for ${e.title} on ${dateLabel(e.eventDate)}. Open the gala card to confirm or decline${e.entriesClose ? ` by ${dateLabel(e.entriesClose)}` : ''}.`, ctx.user.email, '/parent/events');
        if (off.length) await notifyFamily(tx, a, `Changed: ${e.title}`, `${off.join(' and ')} ${off.length === 1 ? 'is' : 'are'} no longer on the list for ${e.title}.`, ctx.user.email, '/parent/events');
      }
      await tx.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, 'EVENT_SWIMMERS_SELECTED', 'events_galas', e.id, `"${e.title}": ${ids.length} selected (${changed.length} changed)`));
      return ids.length;
    });
    res.json({ ok: true, count });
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
    } else if (picksDays(e)) {
      const open = datesOf(e).filter((x) => x >= today);
      const want = Array.isArray(b['dates']) ? [...new Set(b['dates'])].filter((x): x is string => typeof x === 'string').sort() : [];
      if (want.length === 0) throw new HttpError(400, 'Choose the days your swimmer will take part.');
      if (want.some((x) => !open.includes(x))) throw new HttpError(400, 'Choose days of this gala that are still to come.');
      dates = want;
      label = want.length === open.length ? 'all days' : want.map(dateLabel).join(', ');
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
    if (['rejected', 'closed', 'suspended', 'inactive'].includes(account.onboardingStatus)) throw new HttpError(409, 'This account is closed. Please contact Orion.');
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (b['consentSigned'] !== true) throw new HttpError(400, 'Tick the consent for this event.');
    const out = await db.transaction(async (tx) => {
      // The event row is locked, so the last place cannot be sold twice.
      const e = (await tx.select().from(eventsGalas).where(eq(eventsGalas.id, idOf(b['eventId']))).for('update'))[0];
      if (!e || !e.active) throw new HttpError(404, 'Event not found.');
      checkOpen(e);
      const sw = (await tx.select().from(crmSwimmers).where(and(eq(crmSwimmers.id, idOf(b['swimmerId'])), eq(crmSwimmers.accountId, account.id))))[0];
      if (!sw) throw new HttpError(404, 'Swimmer not found.');
      mustBeSelected(e, sw);
      const age = ageOn(sw.dob, e.eventDate);
      if (age < e.minAge || age > e.maxAge) throw new HttpError(400, `${sw.firstName} (age ${age}) is outside the ${e.minAge} to ${e.maxAge} years allowed for this event.`);
      const entry = await priceEntry(tx, e, b);
      if (typeof b['expectedTotalKes'] === 'number' && b['expectedTotalKes'] !== entry.totalKes) throw new HttpError(409, `The price is now KES ${entry.totalKes.toLocaleString()}. Check it and try again.`);
      const before = await tx.select().from(eventsRegistrations).where(and(eq(eventsRegistrations.eventId, e.id), eq(eventsRegistrations.swimmerId, sw.id)));
      if (before.some((r) => e.eventType !== 'camp' || entry.dates.length === 0 || r.datesJson.length === 0 || r.datesJson.some((x) => entry.dates.includes(x)))) throw new HttpError(409, `${sw.firstName} is already registered${entry.dates.length > 1 ? ' for some of those days' : ''}.`);
      const today = todayInNairobi();
      const first = entry.dates[0] ?? e.eventDate;
      const invoice = entry.totalKes === 0 ? null : await raiseInvoice(tx, {
        accountId: account.id, branchId: e.branchId ?? account.branchId, category: 'event', amountKes: entry.totalKes, dueDate: first < today ? today : first,
        description: [e.title, `${sw.firstName} ${sw.lastName}`, entry.session?.name, entry.label].filter(Boolean).join(', '),
      });
      const registration = (await tx.insert(eventsRegistrations).values({
        eventId: e.id, accountId: account.id, swimmerId: sw.id, swimmerName: `${sw.firstName} ${sw.lastName}`, consentSigned: true, sessionName: entry.session?.name ?? '', datesJson: entry.dates,
        note: text(b['note'], 500), invoiceId: invoice?.id ?? null, paymentStatus: e.feeLater ? 'fee_later' : invoice === null ? 'free' : invoice.status === 'paid' ? 'paid' : 'unpaid',
      }).returning())[0]!;
      await tx.update(eventsGalas).set({ registeredCount: e.registeredCount + 1 }).where(eq(eventsGalas.id, e.id));
      await tx.delete(eventsDeclines).where(and(eq(eventsDeclines.eventId, e.id), eq(eventsDeclines.swimmerId, sw.id)));
      return { registration, invoice };
    });
    res.json(out);
  });

  /** Changing the days or the note, until entry fees are set. */
  route(app, 'patch', '/api/parent/events/registrations/:id', 'Failed to save the change.', async (req, res) => {
    const own = await d.ownAccount(req.user!.uid);
    if (!own) throw new HttpError(404, 'Registration not found.');
    const b = (req.body ?? {}) as Record<string, unknown>;
    await db.transaction(async (tx) => {
      const r = (await tx.select().from(eventsRegistrations).where(and(eq(eventsRegistrations.id, idOf(req.params['id'])), eq(eventsRegistrations.accountId, own.account.id))).for('update'))[0];
      const e = r && (await tx.select().from(eventsGalas).where(eq(eventsGalas.id, r.eventId)))[0];
      if (!r || !e) throw new HttpError(404, 'Registration not found.');
      if (r.paymentStatus !== 'fee_later') throw new HttpError(409, 'Entries for this gala are done. Please contact Orion to change anything.');
      checkOpen(e);
      const { dates } = await priceEntry(tx, { ...e, capacity: null }, b); // they already hold a place
      await tx.update(eventsRegistrations).set({ datesJson: dates, note: text(b['note'], 500) }).where(eq(eventsRegistrations.id, r.id));
    });
    res.json({ ok: true });
  });
  route(app, 'post', '/api/parent/events/decline', 'Failed to save your answer.', async (req, res) => {
    const own = await d.ownAccount(req.user!.uid);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const sw = own && (await db.select().from(crmSwimmers).where(and(eq(crmSwimmers.id, idOf(b['swimmerId'])), eq(crmSwimmers.accountId, own.account.id))))[0];
    const e = (await db.select().from(eventsGalas).where(eq(eventsGalas.id, idOf(b['eventId']))))[0];
    if (!sw || !e || !e.active) throw new HttpError(404, 'Event not found.');
    if (eventOver(e, todayInNairobi())) throw new HttpError(409, 'This event has finished.');
    checkOpen(e);
    mustBeSelected(e, sw);
    if ((await db.select({ id: eventsRegistrations.id }).from(eventsRegistrations).where(and(eq(eventsRegistrations.eventId, e.id), eq(eventsRegistrations.swimmerId, sw.id))))[0]) throw new HttpError(409, `${sw.firstName} is already confirmed. Please contact Orion to change this.`);
    const note = text(b['note'], 500);
    await db.insert(eventsDeclines).values({ eventId: e.id, swimmerId: sw.id, note }).onConflictDoUpdate({ target: [eventsDeclines.eventId, eventsDeclines.swimmerId], set: { note } });
    res.json({ ok: true });
  });

  /** The family pays outside the app and pastes the payment message. One message covers everything they still owe for this gala. */
  route(app, 'post', '/api/parent/events/:id/payment', 'Failed to send your payment message.', async (req, res) => {
    const own = await d.ownAccount(req.user!.uid);
    if (!own) throw new HttpError(404, 'Event not found.');
    const message = text((req.body as Record<string, unknown> | undefined)?.['message'], 1000);
    if (message.length < 10) throw new HttpError(400, 'Paste the whole payment message.');
    await db.transaction(async (tx) => {
      await tx.select({ id: eventsGalas.id }).from(eventsGalas).where(eq(eventsGalas.id, idOf(req.params['id']))).for('update');
      const regs = (await tx.select().from(eventsRegistrations).where(and(eq(eventsRegistrations.eventId, idOf(req.params['id'])), eq(eventsRegistrations.accountId, own.account.id)))).filter((r) => r.feeKes);
      const owing = regs.filter((r) => r.paymentStatus === 'unpaid');
      const target = owing.length ? owing : regs.filter((r) => r.paymentStatus === 'sent'); // nothing owing: they are correcting the message
      if (target.length === 0) throw new HttpError(409, 'There is nothing to pay for this gala.');
      await tx.update(eventsRegistrations).set({ paymentStatus: 'sent', paymentMessage: message }).where(inArray(eventsRegistrations.id, target.map((r) => r.id)));
    });
    res.json({ ok: true });
  });

  /** Entries are done: the total for each swimmer's races shows in the family's gala card. Never an invoice. Can be corrected until they pay. */
  route(app, 'post', '/api/admin/events/:id/entry-fees', 'Failed to post the fees.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'admin:events');
    if (!ctx) return;
    const list = (req.body as { fees?: unknown } | undefined)?.fees;
    if (!Array.isArray(list) || list.length === 0 || list.length > 500) throw new HttpError(400, 'Enter at least one fee.');
    const fees = new Map<number, number>();
    for (const x of list as Array<Record<string, unknown>>) {
      const id = idOf(x?.['registrationId']), amount = x?.['amountKes'];
      if (!id || fees.has(id) || typeof amount !== 'number' || !Number.isInteger(amount) || amount < 0 || amount > 1_000_000) throw new HttpError(400, 'Each fee must be a whole number of KES.');
      fees.set(id, amount);
    }
    const count = await db.transaction(async (tx) => {
      const e = (await tx.select().from(eventsGalas).where(eq(eventsGalas.id, idOf(req.params['id']))).for('update'))[0];
      if (!e || (e.branchId !== null && !inScope(ctx, e.branchId))) throw new HttpError(404, 'Event not found.');
      if (!mayManage(ctx, e.branchId)) throw new HttpError(403, 'This event is for all branches. A General Manager or Owner sets its fees.');
      const regs = (await tx.select().from(eventsRegistrations).where(eq(eventsRegistrations.eventId, e.id))).filter((r) => fees.has(r.id));
      if (regs.length !== fees.size) throw new HttpError(400, 'One of those swimmers is not in this event.');
      if (e.eventType !== 'gala') throw new HttpError(400, 'Only galas are charged per race.');
      if (regs.some((r) => r.invoiceId !== null || !['fee_later', 'unpaid', 'free'].includes(r.paymentStatus))) throw new HttpError(409, 'One of those swimmers has already paid or sent a payment message. Refresh and try again.');
      if (!e.payPhone && [...fees.values()].some((x) => x > 0)) throw new HttpError(400, 'Edit the gala and add the phone number clients pay to first.');
      const today = todayInNairobi();
      const dueDate = e.eventDate < today ? today : e.eventDate;
      const families = new Map<number, string[]>();
      for (const r of regs) {
        const amountKes = fees.get(r.id)!;
        await tx.update(eventsRegistrations).set({ feeKes: amountKes, paymentStatus: amountKes === 0 ? 'free' : 'unpaid' }).where(eq(eventsRegistrations.id, r.id));
        families.set(r.accountId, [...(families.get(r.accountId) ?? []), `${r.swimmerName}: ${amountKes === 0 ? 'no fee' : `KES ${amountKes.toLocaleString()}`}`]);
      }
      for (const [id, lines] of families) await notifyFamily(tx, (await tx.select().from(crmAccounts).where(eq(crmAccounts.id, id)))[0]!, `Fees for your entries: ${e.title}`, `${lines.join('\n')}\nOpen the gala card to see where to pay and to paste your payment message. Please pay by ${dateLabel(dueDate)}.`, ctx.user.email, '/parent/events');
      await tx.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, 'EVENT_FEES_SENT', 'events_galas', e.id, `"${e.title}": fees for the entries of ${regs.length} swimmers`));
      return regs.length;
    });
    res.json({ ok: true, count });
  });

  /** Staff checked the phone: the money came in, or it did not. */
  route(app, 'post', '/api/admin/events/:id/entry-payment', 'Failed to save the payment.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'admin:events');
    if (!ctx) return;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const ids = Array.isArray(b['registrationIds']) ? [...new Set(b['registrationIds'].map(idOf))].slice(0, 50) : [];
    const received = b['received'];
    if (ids.length === 0 || typeof received !== 'boolean') throw new HttpError(400, 'Choose the payment.');
    await db.transaction(async (tx) => {
      const e = (await tx.select().from(eventsGalas).where(eq(eventsGalas.id, idOf(req.params['id']))).for('update'))[0];
      if (!e || (e.branchId !== null && !inScope(ctx, e.branchId))) throw new HttpError(404, 'Event not found.');
      if (!mayManage(ctx, e.branchId)) throw new HttpError(403, 'This event is for all branches. A General Manager or Owner checks its payments.');
      const regs = await tx.select().from(eventsRegistrations).where(and(eq(eventsRegistrations.eventId, e.id), inArray(eventsRegistrations.id, ids)));
      if (regs.length !== ids.length || new Set(regs.map((r) => r.accountId)).size !== 1) throw new HttpError(400, 'Choose swimmers from one family in this event.');
      if (regs.some((r) => !r.feeKes || !(received ? ['unpaid', 'sent'] : ['sent', 'paid']).includes(r.paymentStatus))) throw new HttpError(409, 'That payment has changed. Refresh and try again.');
      await tx.update(eventsRegistrations).set(received ? { paymentStatus: 'paid' } : { paymentStatus: 'unpaid', paymentMessage: '' }).where(inArray(eventsRegistrations.id, ids));
      const who = regs.map((r) => r.swimmerName).join(', '), total = `KES ${regs.reduce((n, r) => n + r.feeKes!, 0).toLocaleString()}`;
      const account = (await tx.select().from(crmAccounts).where(eq(crmAccounts.id, regs[0]!.accountId)))[0]!;
      await notifyFamily(tx, account, received ? `Payment received: ${e.title}` : `Payment not found: ${e.title}`, received ? `We received ${total} for ${who}. Thank you.` : `We could not find your payment of ${total} for ${who}. Please check it and paste the payment message in the gala card again, or contact Orion.`, ctx.user.email, '/parent/events');
      await tx.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, received ? 'EVENT_FEE_RECEIVED' : 'EVENT_FEE_NOT_RECEIVED', 'events_galas', e.id, `"${e.title}": ${total} for ${who}${regs[0]!.paymentMessage ? `, code ${mpesaCode(regs[0]!.paymentMessage) || 'none'}` : ''}`));
    });
    res.json({ ok: true });
  });
}
