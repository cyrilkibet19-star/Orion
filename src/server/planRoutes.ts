import type { Express } from 'express';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  academyProgrammes, billingInvoices, billingSubscriptions, coreBranches, crmAccounts, crmSwimmers, opsAuditLogs, opsCalendarEvents, opsSlotBookings, opsSlots,
} from '../db/schema.ts';
import { validateBillingRules } from '../shared/billing.ts';
import { orgSettings } from '../db/schema.ts';
import { isPlaced } from '../shared/onboarding.ts';
import { BOOKABLE_ACCOUNT_STATUSES, dayOfWeekOf, findSlotConflicts, isValidDate, swimmerClash, todayInNairobi, validateSlotInput } from '../shared/slots.ts';
import { can, idOf, inScope, route, text, type Deps } from './deps.ts';
import { HttpError, raiseInvoice, voidInvoice } from './money.ts';
import {
  applyPlan, describeSlot, estimatePlan, heldCount, loadBillingRules, lockSlots, notifyFamily, planOptions, planView, programmeOf, quotePlan, readPlanInput, releaseBooking, saveWish, type Actor,
} from './plans.ts';
import type { AuthRequest } from '../middleware/auth.ts';

type Account = typeof crmAccounts.$inferSelect;
const PRE_APPROVAL = ['draft', 'pending_approval', 'info_requested'];

export function registerPlanRoutes(app: Express, d: Deps) {
  // ---- Before sign-up is finished ----
  route(app, 'get', '/api/parent/plan/options', 'Failed to load training times.', async (req, res) => {
    const branchId = idOf(req.query['branchId']);
    const branch = (await db.select().from(coreBranches).where(eq(coreBranches.id, branchId)))[0];
    if (!branch?.active) throw new HttpError(400, 'Choose a branch.');
    res.json(await planOptions(branchId));
  });
  route(app, 'post', '/api/parent/plan/estimate', 'Failed to work out the price.', async (req, res) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    res.json({ quote: await estimatePlan(idOf(b['branchId']), idOf(b['programmeId']), readPlanInput(b)) });
  });

  // ---- The same plan screen for families and for staff helping them ----
  type Who = { account: Account; actor: Actor } | null;
  function planApi(base: string, who: (req: AuthRequest, res: Parameters<Parameters<typeof route>[4]>[1]) => Promise<Who>) {
    const swimmerOf = async (account: Account, id: unknown) => {
      const sw = (await db.select().from(crmSwimmers).where(eq(crmSwimmers.id, idOf(id))))[0];
      if (!sw || sw.accountId !== account.id) throw new HttpError(404, 'Swimmer not found.');
      return sw;
    };
    const open = (a: Account) => {
      if (BOOKABLE_ACCOUNT_STATUSES.includes(a.onboardingStatus)) return true;
      if (PRE_APPROVAL.includes(a.onboardingStatus)) return false;
      throw new HttpError(409, 'This account is closed. Please contact Orion.');
    };
    route(app, 'get', `${base}/plan`, 'Failed to load training days.', async (req, res) => {
      const w = await who(req, res);
      if (w) res.json(await planView(w.account));
    });
    route(app, 'post', `${base}/plan/quote`, 'Failed to work out the price.', async (req, res) => {
      const w = await who(req, res);
      if (!w) return;
      const i = readPlanInput(req.body);
      const sw = await swimmerOf(w.account, i.swimmerId);
      res.json({ quote: open(w.account) ? await quotePlan(w.account, sw, i, w.actor) : await estimatePlan(w.account.branchId, await programmeOf(db, sw, w.account), i, w.account.id) });
    });
    route(app, 'post', `${base}/plan/confirm`, 'Failed to save the training days.', async (req, res) => {
      const w = await who(req, res);
      if (!w) return;
      const i = readPlanInput(req.body);
      const sw = await swimmerOf(w.account, i.swimmerId);
      if (!open(w.account)) return res.json({ saved: 'wish', quote: await saveWish(db, w.account, sw, i) });
      const out = await db.transaction((tx) => applyPlan(tx, w.account, sw.id, i, w.actor));
      if (w.actor.staff) await notifyFamily(db, w.account, `${sw.firstName}'s training days`, `Orion updated ${sw.firstName}'s training days. Open Training days to see them.`, w.actor.email, '/parent/training');
      res.json({ saved: 'plan', ...out });
    });
    route(app, 'put', `${base}/plan/squad`, 'Failed to change the squad.', async (req, res) => {
      const w = await who(req, res);
      if (!w) return;
      const b = (req.body ?? {}) as Record<string, unknown>;
      const sw = await swimmerOf(w.account, b['swimmerId']);
      const p = (await db.select().from(academyProgrammes).where(eq(academyProgrammes.id, idOf(b['programmeId']))))[0];
      if (!p || p.branchId !== w.account.branchId) throw new HttpError(400, 'Choose a squad at your branch.');
      if (!w.actor.staff && (isPlaced(sw.enrolmentStatus) || (await db.select().from(billingSubscriptions).where(eq(billingSubscriptions.swimmerId, sw.id)))[0])) {
        throw new HttpError(409, `${sw.firstName}'s squad is set by the coaches. Ask Orion to change it.`);
      }
      await db.update(crmSwimmers).set({ programmeId: p.id, planWish: p.id === sw.programmeId ? sw.planWish : null }).where(eq(crmSwimmers.id, sw.id));
      await db.insert(opsAuditLogs).values(d.auditRow(req, w.actor.email, 'SWIMMER_SQUAD_SET', 'crm_swimmers', sw.id, `${w.account.accountCode} ${sw.firstName}: ${p.name}`));
      res.json({ ok: true });
    });
  }
  planApi('/api/parent', async (req) => {
    const own = await d.ownAccount(req.user!.uid);
    if (!own) throw new HttpError(404, 'Finish your sign-up first.');
    return { account: own.account, actor: { uid: req.user!.uid, email: own.ctx.user.email, staff: false } };
  });
  planApi('/api/admin/accounts/:id', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'ops:slots_manage');
    if (!ctx) return null;
    const account = (await db.select().from(crmAccounts).where(eq(crmAccounts.id, idOf(req.params['id']))))[0];
    if (!account || !inScope(ctx, account.branchId)) throw new HttpError(404, 'Account not found.');
    return { account, actor: { uid: req.user!.uid, email: ctx.user.email, staff: true } };
  });

  // ---- Slot picks: confirm, move or decline ----
  route(app, 'get', '/api/staff/slot-picks', 'Failed to load slot picks.', async (req, res) => {
    const ctx = await d.requireStaff(req, res, 'ops:slots_manage');
    if (!ctx) return;
    const today = todayInNairobi();
    const slots = (await db.select().from(opsSlots).where(and(eq(opsSlots.kind, 'regular'), eq(opsSlots.status, 'active'))).orderBy(asc(opsSlots.dayOfWeek), asc(opsSlots.startTime))).filter((s) => inScope(ctx, s.branchId));
    const ids = slots.map((s) => s.id);
    const [rows, plans, branches] = await Promise.all([
      ids.length === 0 ? [] : db.select({ b: opsSlotBookings, sw: crmSwimmers, a: crmAccounts }).from(opsSlotBookings)
        .innerJoin(crmSwimmers, eq(crmSwimmers.id, opsSlotBookings.swimmerId)).innerJoin(crmAccounts, eq(crmAccounts.id, opsSlotBookings.accountId))
        .where(and(inArray(opsSlotBookings.slotId, ids), eq(opsSlotBookings.status, 'booked'))).orderBy(asc(opsSlotBookings.id)),
      db.select().from(billingSubscriptions).where(eq(billingSubscriptions.status, 'active')),
      db.select({ id: coreBranches.id, name: coreBranches.name }).from(coreBranches),
    ]);
    const bySwimmer = new Map<number, typeof rows>();
    for (const r of rows) bySwimmer.set(r.sw.id, [...(bySwimmer.get(r.sw.id) ?? []), r]);
    const issues: Array<{ accountId: number; swimmerName: string; issue: string }> = [];
    for (const [sid, list] of bySwimmer) {
      const { sw, a } = list[0]!;
      const mine = plans.filter((p) => p.swimmerId === sid);
      const now = mine.filter((p) => p.endDate >= today);
      const days = list.filter((r) => !r.b.endsOn).length;
      const add = (issue: string) => issues.push({ accountId: a.id, swimmerName: `${sw.firstName} ${sw.lastName}`, issue });
      if (now.length === 0) add(mine.length ? `Plan ended ${mine.map((p) => p.endDate).sort().pop()}, still holding ${days} place${days === 1 ? '' : 's'}` : `Holds ${days} place${days === 1 ? '' : 's'} with no paid plan`);
      else if (days > Math.max(...now.map((p) => p.sessionsPerWeek))) add(`Has ${days} days but the plan covers ${Math.max(...now.map((p) => p.sessionsPerWeek))}`);
      const wrong = sw.programmeId === null ? undefined : list.find((r) => slots.find((s) => s.id === r.b.slotId)!.programmeId !== sw.programmeId);
      if (wrong) add(`Booked in another squad's session (${describeSlot(slots.find((s) => s.id === wrong.b.slotId)!)})`);
    }
    res.json({
      slots: slots.map((s) => {
        const held = rows.filter((r) => r.b.slotId === s.id).length;
        return { id: s.id, branchId: s.branchId, branchName: branches.find((b) => b.id === s.branchId)?.name ?? '', programmeId: s.programmeId, title: s.title, dayOfWeek: s.dayOfWeek, startTime: s.startTime, endTime: s.endTime, coachName: s.coachName, capacity: s.capacity, held, percent: Math.round((held / s.capacity) * 100) };
      }),
      picks: rows.map(({ b, sw, a }) => ({ bookingId: b.id, slotId: b.slotId, awaiting: b.confirmation === 'awaiting', swimmerId: sw.id, swimmerName: `${sw.firstName} ${sw.lastName}`, accountId: a.id, guardianName: a.guardianName, startsOn: b.startsOn, createdAt: b.createdAt })),
      issues,
    });
  });
  route(app, 'post', '/api/staff/slot-picks', 'Failed to update slot picks.', async (req, res) => {
    const ctx = await d.requireStaff(req, res, 'ops:slots_manage');
    if (!ctx) return;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const action = b['action'];
    const ids = Array.isArray(b['bookingIds']) ? [...new Set(b['bookingIds'].map(idOf))].filter(Boolean).slice(0, 200) : [];
    if (ids.length === 0) throw new HttpError(400, 'Choose at least one swimmer.');
    if (action !== 'confirm' && action !== 'decline' && action !== 'move') throw new HttpError(400, 'Choose confirm, move or decline.');
    const note = text(b['note'], 300);
    const toId = action === 'move' ? idOf(b['toSlotId']) : 0;
    const changed = await db.transaction(async (tx) => {
      const pre = await tx.select().from(opsSlotBookings).where(inArray(opsSlotBookings.id, ids));
      const slots = await lockSlots(tx, [...new Set([...pre.map((x) => x.slotId), ...(toId ? [toId] : [])])]);
      const rows = await tx.select().from(opsSlotBookings).where(and(inArray(opsSlotBookings.id, ids), eq(opsSlotBookings.status, 'booked'))).orderBy(asc(opsSlotBookings.id));
      const slotOf = (id: number) => slots.find((s) => s.id === id);
      if (rows.length === 0 || rows.some((r) => !slotOf(r.slotId) || !inScope(ctx, slotOf(r.slotId)!.branchId) || slotOf(r.slotId)!.kind !== 'regular')) throw new HttpError(404, 'Those picks have changed. Refresh and try again.');
      const to = toId ? slotOf(toId) : undefined;
      if (action === 'move' && (!to || to.status !== 'active' || to.kind !== 'regular')) throw new HttpError(400, 'Choose the session to move them to.');
      if (to && rows.some((r) => slotOf(r.slotId)!.branchId !== to.branchId)) throw new HttpError(400, 'Move swimmers within their own venue.');
      if (to && (await heldCount(tx, to.id)) + rows.length > to.capacity) throw new HttpError(409, `${describeSlot(to)} does not have ${rows.length} free place${rows.length === 1 ? '' : 's'}.`);
      for (const r of rows) {
        const from = slotOf(r.slotId)!;
        const account = (await tx.select().from(crmAccounts).where(eq(crmAccounts.id, r.accountId)))[0]!;
        const sw = (await tx.select().from(crmSwimmers).where(eq(crmSwimmers.id, r.swimmerId)))[0]!;
        if (action === 'confirm') {
          if (r.confirmation === 'confirmed') continue;
          await tx.update(opsSlotBookings).set({ confirmation: 'confirmed' }).where(eq(opsSlotBookings.id, r.id));
          await notifyFamily(tx, account, `${sw.firstName}'s training time is confirmed`, `${describeSlot(from)} is confirmed. See you at the pool.`, ctx.user.email, '/parent/training');
        } else if (action === 'decline') {
          await releaseBooking(tx, r);
          await notifyFamily(tx, account, `Pick another time for ${sw.firstName}`, `${describeSlot(from)} is not available for ${sw.firstName}.${note ? ` ${note}` : ''} Open Training days to pick another time. It is already paid for in the plan.`, ctx.user.email, '/parent/training');
        } else {
          const others = await tx.select({ s: opsSlots }).from(opsSlotBookings).innerJoin(opsSlots, eq(opsSlots.id, opsSlotBookings.slotId))
            .where(and(eq(opsSlotBookings.swimmerId, r.swimmerId), inArray(opsSlotBookings.status, ['booked', 'waitlist'])));
          if (others.some((o) => o.s.id === to!.id)) throw new HttpError(409, `${sw.firstName} is already in ${describeSlot(to!)}.`);
          if (others.some((o) => o.s.id !== from.id && swimmerClash(o.s, to!))) throw new HttpError(409, `${sw.firstName} has another session at that time.`);
          await releaseBooking(tx, r);
          await tx.insert(opsSlotBookings).values({ slotId: to!.id, swimmerId: r.swimmerId, accountId: r.accountId, status: 'booked', confirmation: 'confirmed', startsOn: r.startsOn ?? new Date(r.createdAt.getTime() + 3 * 3_600_000).toISOString().slice(0, 10), endsOn: r.endsOn, createdByEmail: ctx.user.email });
          await notifyFamily(tx, account, `${sw.firstName}'s training time has changed`, `${sw.firstName} now trains on ${describeSlot(to!)} instead of ${describeSlot(from)}.${note ? ` ${note}` : ''}`, ctx.user.email, '/parent/training');
        }
        await tx.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, `SLOT_PICK_${{ confirm: 'CONFIRMED', decline: 'DECLINED', move: 'MOVED' }[action]}`, 'ops_slot_bookings', r.id, `${account.accountCode} ${sw.firstName}: ${describeSlot(from)}${to ? ` -> ${describeSlot(to)}` : ''}${note ? ` (${note})` : ''}`));
      }
      return rows.length;
    });
    res.json({ ok: true, changed });
  });

  // ---- Special and private sessions ----
  route(app, 'get', '/api/staff/special-sessions', 'Failed to load special sessions.', async (req, res) => {
    const ctx = await d.requireStaff(req, res, 'ops:special_sessions');
    if (!ctx) return;
    const [slots, bookings, swimmers, branches, programmes, rules] = await Promise.all([
      db.select().from(opsSlots).where(and(inArray(opsSlots.kind, ['special', 'private']), eq(opsSlots.status, 'active'))).orderBy(asc(opsSlots.effectiveFrom), asc(opsSlots.startTime)),
      db.select({ slotId: opsSlotBookings.slotId, swimmerId: opsSlotBookings.swimmerId }).from(opsSlotBookings).where(eq(opsSlotBookings.status, 'booked')),
      db.select({ id: crmSwimmers.id, firstName: crmSwimmers.firstName, lastName: crmSwimmers.lastName, branchId: crmAccounts.branchId, status: crmAccounts.onboardingStatus }).from(crmSwimmers).innerJoin(crmAccounts, eq(crmAccounts.id, crmSwimmers.accountId)),
      db.select().from(coreBranches).where(eq(coreBranches.active, true)), db.select().from(academyProgrammes).orderBy(asc(academyProgrammes.id)), loadBillingRules(),
    ]);
    const name = (id: number) => { const s = swimmers.find((x) => x.id === id); return s ? `${s.firstName} ${s.lastName}` : ''; };
    const today = todayInNairobi();
    res.json({
      today,
      rates: { special: rules.specialRateKes, private: rules.privateRateKes },
      canSetPrice: can(ctx.active, 'finance:add_charge'),
      branches: branches.filter((b) => inScope(ctx, b.id)).map((b) => ({ id: b.id, name: b.name })),
      programmes: programmes.filter((p) => inScope(ctx, p.branchId)).map((p) => ({ id: p.id, branchId: p.branchId, name: p.name })),
      swimmers: swimmers.filter((s) => inScope(ctx, s.branchId) && BOOKABLE_ACCOUNT_STATUSES.includes(s.status)).map((s) => ({ id: s.id, branchId: s.branchId, name: `${s.firstName} ${s.lastName}` })),
      sessions: slots.filter((s) => inScope(ctx, s.branchId) && s.effectiveFrom >= today).map((s) => ({
        id: s.id, kind: s.kind, title: s.title, date: s.effectiveFrom, startTime: s.startTime, endTime: s.endTime, branchName: branches.find((b) => b.id === s.branchId)?.name ?? '', coachName: s.coachName,
        swimmers: bookings.filter((b) => b.slotId === s.id).map((b) => name(b.swimmerId)),
      })),
    });
  });
  route(app, 'post', '/api/staff/special-sessions', 'Failed to schedule the session.', async (req, res) => {
    const ctx = await d.requireStaff(req, res, 'ops:special_sessions');
    if (!ctx) return;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const kind = b['kind'] === 'private' ? 'private' : 'special';
    const programme = (await db.select().from(academyProgrammes).where(eq(academyProgrammes.id, idOf(b['programmeId']))))[0];
    if (!programme || !inScope(ctx, programme.branchId)) throw new HttpError(400, 'Choose a venue and squad.');
    const branchId = programme.branchId;
    const today = todayInNairobi();
    const dates = Array.isArray(b['dates']) ? [...new Set(b['dates'] as unknown[])].filter(isValidDate).sort() : [];
    if (dates.length === 0 || dates.length > 31 || dates.some((x) => x < today)) throw new HttpError(400, 'Choose between 1 and 31 dates, from today on.');
    const swimmerIds = Array.isArray(b['swimmerIds']) ? [...new Set(b['swimmerIds'].map(idOf))].filter(Boolean) : [];
    if (swimmerIds.length === 0 || swimmerIds.length > 60) throw new HttpError(400, 'Choose the swimmers.');
    const rules = await loadBillingRules();
    const set = kind === 'private' ? rules.privateRateKes : rules.specialRateKes;
    let rate = set;
    if (b['rateKes'] !== undefined && b['rateKes'] !== null && b['rateKes'] !== set) {
      if (!can(ctx.active, 'finance:add_charge')) throw new HttpError(403, 'You can only use the price in Settings.');
      rate = Number(b['rateKes']);
      if (!Number.isInteger(rate) || rate < 0 || rate > 1_000_000) throw new HttpError(400, 'Enter the price per session in whole shillings.');
    } else if (set === 0 && !(b['rateKes'] === 0 && can(ctx.active, 'finance:add_charge'))) throw new HttpError(409, 'No price is set for this kind of session. An admin can set it in Settings, Billing rules.');
    const base = {
      branchId, title: text(b['title'], 80) || (kind === 'private' ? 'Private coaching' : 'Special session'),
      startTime: b['startTime'] as string, endTime: b['endTime'] as string, laneFrom: Number(b['laneFrom'] ?? 1), laneTo: Number(b['laneTo'] ?? b['laneFrom'] ?? 1), capacity: Math.max(swimmerIds.length, 1), status: 'active',
    };
    const errors = validateSlotInput({ ...base, dayOfWeek: 0, effectiveFrom: dates[0]!, effectiveTo: dates[0]! });
    if (errors.length) throw new HttpError(400, errors.join(' '));
    const closures = await db.select().from(opsCalendarEvents).where(and(eq(opsCalendarEvents.kind, 'closure'), eq(opsCalendarEvents.status, 'active')));
    const shut = dates.find((x) => closures.some((c) => (c.branchId === null || c.branchId === branchId) && c.startDate <= x && x <= c.endDate));
    if (shut) throw new HttpError(409, `The pool is closed on ${shut}.`);

    const out = await db.transaction(async (tx) => {
      const people = await tx.select({ sw: crmSwimmers, a: crmAccounts }).from(crmSwimmers).innerJoin(crmAccounts, eq(crmAccounts.id, crmSwimmers.accountId)).where(inArray(crmSwimmers.id, swimmerIds)).orderBy(asc(crmSwimmers.id)).for('update', { of: crmSwimmers });
      if (people.length !== swimmerIds.length || people.some((p) => p.a.branchId !== branchId || !BOOKABLE_ACCOUNT_STATUSES.includes(p.a.onboardingStatus))) throw new HttpError(400, 'Choose approved swimmers at this venue.');
      const existing = (await tx.select().from(opsSlots).where(eq(opsSlots.branchId, branchId))).filter((s) => s.status !== 'closed');
      const held = await tx.select({ swimmerId: opsSlotBookings.swimmerId, s: opsSlots }).from(opsSlotBookings).innerJoin(opsSlots, eq(opsSlots.id, opsSlotBookings.slotId)).where(and(inArray(opsSlotBookings.swimmerId, swimmerIds), eq(opsSlotBookings.status, 'booked')));
      let total = 0;
      for (const date of dates) {
        const slot = { ...base, dayOfWeek: dayOfWeekOf(date), effectiveFrom: date, effectiveTo: date };
        const lane = findSlotConflicts(slot, existing)[0];
        if (lane) throw new HttpError(409, `${date}: lanes ${lane.laneFrom} to ${lane.laneTo} are used by "${lane.title}" (${lane.startTime} to ${lane.endTime}).`);
        const busy = held.find((h) => swimmerClash(h.s, slot));
        if (busy) throw new HttpError(409, `${people.find((p) => p.sw.id === busy.swimmerId)!.sw.firstName} already has "${busy.s.title}" at that time on ${date}.`);
        const row = (await tx.insert(opsSlots).values({ ...slot, programmeId: programme.id, kind, coachName: text(b['coachName'], 80) || ctx.user.displayName, coachEmail: ctx.active.role === 'coach' ? ctx.user.email : '', createdByEmail: ctx.user.email }).returning())[0]!;
        await tx.insert(opsSlotBookings).values(people.map((p) => ({ slotId: row.id, swimmerId: p.sw.id, accountId: p.a.id, status: 'booked', createdByEmail: ctx.user.email })));
        for (const a of new Map(people.map((p) => [p.a.id, p.a])).values()) {
          const kids = people.filter((p) => p.a.id === a.id);
          if (rate > 0) await raiseInvoice(tx, { accountId: a.id, branchId, category: kind === 'private' ? 'private_coaching' : 'special_session', amountKes: rate * kids.length, invoiceNumber: `SES-${row.id}-${a.id}`,
            description: `${row.title}, ${date} ${row.startTime}: ${kids.map((k) => k.sw.firstName).join(', ')} × ${rate.toLocaleString()}`, dueDate: date });
          total += rate * kids.length;
        }
      }
      for (const a of new Map(people.map((p) => [p.a.id, p.a])).values()) {
        await notifyFamily(tx, a, base.title, `${people.filter((p) => p.a.id === a.id).map((p) => p.sw.firstName).join(', ')}: ${dates.join(', ')}, ${base.startTime} to ${base.endTime}. It is on your calendar${rate > 0 ? ' and your balance' : ''}.`, ctx.user.email, '/parent/training');
      }
      await tx.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, 'SPECIAL_SESSION_CREATED', 'ops_slots', dates[0]!, `${kind}: ${base.title}, ${dates.length} date(s), ${people.length} swimmer(s), KES ${rate} each${rate !== set ? ' (price set by hand)' : ''}`));
      return { sessions: dates.length, totalKes: total };
    });
    res.status(201).json(out);
  });
  route(app, 'delete', '/api/staff/special-sessions/:id', 'Failed to cancel the session.', async (req, res) => {
    const ctx = await d.requireStaff(req, res, 'ops:special_sessions');
    if (!ctx) return;
    await db.transaction(async (tx) => {
      const slot = (await lockSlots(tx, [idOf(req.params['id'])]))[0];
      if (!slot || slot.kind === 'regular' || slot.status !== 'active' || !inScope(ctx, slot.branchId)) throw new HttpError(404, 'Session not found.');
      if (slot.effectiveFrom < todayInNairobi()) throw new HttpError(409, 'This session has already taken place.');
      const bookings = await tx.select().from(opsSlotBookings).where(and(eq(opsSlotBookings.slotId, slot.id), eq(opsSlotBookings.status, 'booked')));
      await tx.update(opsSlots).set({ status: 'closed' }).where(eq(opsSlots.id, slot.id));
      await tx.update(opsSlotBookings).set({ status: 'cancelled', cancelledAt: new Date() }).where(eq(opsSlotBookings.slotId, slot.id));
      for (const accountId of [...new Set(bookings.map((x) => x.accountId))].sort((a, z) => a - z)) {
        const inv = (await tx.select().from(billingInvoices).where(eq(billingInvoices.invoiceNumber, `SES-${slot.id}-${accountId}`)))[0];
        if (inv) await voidInvoice(tx, inv.id);
        const account = (await tx.select().from(crmAccounts).where(eq(crmAccounts.id, accountId)))[0]!;
        await notifyFamily(tx, account, `${slot.title} cancelled`, `The session on ${slot.effectiveFrom} at ${slot.startTime} is cancelled and its charge has been removed.`, ctx.user.email, '/parent/training');
      }
      await tx.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, 'SPECIAL_SESSION_CANCELLED', 'ops_slots', slot.id, `${slot.title} ${slot.effectiveFrom}; charges removed`));
    });
    res.json({ ok: true });
  });

  route(app, 'put', '/api/admin/config/billing-rules', 'Unable to save billing rules.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'config:pricing');
    if (!ctx) return;
    const before = await loadBillingRules();
    const v = validateBillingRules({ ...before, ...(req.body as object) });
    if (!v.ok) throw new HttpError(400, v.error);
    const changed = (Object.keys(v.value) as Array<keyof typeof before>).filter((k) => JSON.stringify(v.value[k]) !== JSON.stringify(before[k]));
    await db.insert(orgSettings).values({ key: 'billing', value: v.value, updatedByEmail: ctx.user.email })
      .onConflictDoUpdate({ target: orgSettings.key, set: { value: v.value, updatedByEmail: ctx.user.email, updatedAt: sql`now()` } });
    await db.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, 'BILLING_RULES_UPDATED', 'org_settings', 'billing', changed.map((k) => `${k}: ${JSON.stringify(before[k])} -> ${JSON.stringify(v.value[k])}`).join('; ') || 'No change'));
    res.json({ ok: true, billing: v.value });
  });
}
