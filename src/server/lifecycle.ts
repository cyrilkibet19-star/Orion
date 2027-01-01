import type { Express, NextFunction, Response } from 'express';
import { and, asc, eq, inArray, isNotNull, lt, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { crmAccounts, opsAuditLogs, opsSlotBookings, users } from '../db/schema.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import { addMonths, dateLabel, lastDayOf, monthOf } from '../shared/billing.ts';
import { APPROVED_ACCOUNT_STATUSES } from '../shared/onboarding.ts';
import { todayInNairobi } from '../shared/slots.ts';
import { accountOf } from './access.ts';
import { idOf, inScope, route, text, type Deps } from './deps.ts';
import { HttpError, type Tx } from './money.ts';
import { lockSlots, notifyFamily, releaseBooking } from './plans.ts';
import { loadBillingRules } from './rules.ts';

type Account = typeof crmAccounts.$inferSelect;

/** What an inactive family may still reach: nothing but the screen that says so. */
const OPEN_WHEN_INACTIVE = ['/activation', '/contact'];
/** In front of every /api/parent route: notes that the family is using the app, and stops inactive accounts. */
export function registerActivityGate(app: Express) {
  app.use('/api/parent', requireAuth, async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const user = (await db.select({ id: users.id }).from(users).where(eq(users.uid, req.user!.uid)))[0];
      const a = user && (await accountOf(db, user.id));
      if (a?.onboardingStatus === 'inactive') {
        if (OPEN_WHEN_INACTIVE.includes(req.path)) return next();
        return res.status(403).json({ error: 'This account is inactive. Ask Orion to activate it.', code: 'ACCOUNT_INACTIVE' });
      }
      if (a) await db.update(crmAccounts).set({ lastSeenAt: sql`now()` }).where(and(eq(crmAccounts.id, a.id), lt(crmAccounts.lastSeenAt, sql`now() - interval '12 hours'`)));
      next();
    } catch (e) {
      console.error('Account check failed:', e);
      res.status(503).json({ error: 'Service temporarily unavailable.' });
    }
  });
}

/** Turns an account off. Its training places go to families who are waiting. Money, forms and history stay. */
async function deactivate(tx: Tx, a: Account) {
  const held = await tx.select().from(opsSlotBookings).where(and(eq(opsSlotBookings.accountId, a.id), inArray(opsSlotBookings.status, ['booked', 'waitlist'])));
  await lockSlots(tx, [...new Set(held.map((b) => b.slotId))]);
  for (const b of held) await releaseBooking(tx, b);
  await tx.update(crmAccounts).set({ onboardingStatus: 'inactive', statusBeforeInactive: a.onboardingStatus, inactiveAt: new Date(), activationRequestedAt: null }).where(eq(crmAccounts.id, a.id));
}

/** The same day some months earlier, or that month's last day. */
function monthsBack(today: string, n: number) {
  const m = addMonths(monthOf(today), -n), day = `${m}${today.slice(7)}`, end = lastDayOf(m);
  return day < end ? day : end;
}
/**
 * Hourly: approved accounts with nothing for some months become inactive. Anything counts as activity:
 * opening the app, a plan, attendance, a booking, a payment or an event.
 */
export async function deactivateInactive(today = todayInNairobi()): Promise<number> {
  const { inactiveMonths } = await loadBillingRules();
  if (inactiveMonths === 0) return 0;
  const since = monthsBack(today, inactiveMonths);
  const id = crmAccounts.id;
  const quiet = and(
    inArray(crmAccounts.onboardingStatus, APPROVED_ACCOUNT_STATUSES), sql`greatest(${crmAccounts.lastSeenAt}, ${crmAccounts.submittedAt}, ${crmAccounts.createdAt}) < ${since}::date`,
    sql`not exists (select 1 from billing_subscriptions x where x.account_id = ${id} and x.status = 'active' and x.end_date >= ${since})`,
    sql`not exists (select 1 from ops_attendance_log x join crm_swimmers s on s.id = x.swimmer_id where s.account_id = ${id} and x.session_date >= ${since})`,
    sql`not exists (select 1 from ops_slot_bookings x where x.account_id = ${id} and x.created_at >= ${since}::date)`,
    sql`not exists (select 1 from billing_payment_submissions x where x.account_id = ${id} and x.created_at >= ${since}::date)`,
    sql`not exists (select 1 from events_registrations x join events_galas e on e.id = x.event_id where x.account_id = ${id} and coalesce(e.end_date, e.event_date) >= ${since})`,
  );
  const due = await db.select({ id }).from(crmAccounts).where(quiet);
  for (const x of due) await db.transaction(async (tx) => {
    // Checked again under the lock, so two servers cannot both do it.
    const a = (await tx.select().from(crmAccounts).where(and(eq(id, x.id), quiet)).for('update'))[0];
    if (!a) return;
    await deactivate(tx, a);
    await tx.insert(opsAuditLogs).values({ actorUid: 'system', actorEmail: 'system', action: 'ACCOUNT_INACTIVE', targetType: 'crm_accounts', targetId: String(a.id), details: `${a.accountCode}: no activity since ${dateLabel(since)}` });
  });
  return due.length;
}

export function registerLifecycleRoutes(app: Express, d: Deps) {
  route(app, 'post', '/api/parent/activation', 'Failed to send your request.', async (req, res) => {
    const own = await d.ownAccount(req.user!.uid);
    if (!own || own.account.onboardingStatus !== 'inactive') throw new HttpError(409, 'This account is already active.');
    if (!own.account.activationRequestedAt) {
      await db.update(crmAccounts).set({ activationRequestedAt: new Date() }).where(and(eq(crmAccounts.id, own.account.id), eq(crmAccounts.onboardingStatus, 'inactive')));
      await db.insert(opsAuditLogs).values(d.auditRow(req, own.ctx.user.email, 'ACTIVATION_REQUESTED', 'crm_accounts', own.account.id, own.account.accountCode));
    }
    res.json({ ok: true });
  });

  route(app, 'get', '/api/admin/activation-requests', 'Failed to load activation requests.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'admin:account_approve');
    if (!ctx) return;
    const rows = await db.select().from(crmAccounts).where(and(eq(crmAccounts.onboardingStatus, 'inactive'), isNotNull(crmAccounts.activationRequestedAt))).orderBy(asc(crmAccounts.activationRequestedAt));
    res.json({ requests: rows.filter((a) => inScope(ctx, a.branchId)).map((a) => ({ id: a.id, name: a.guardianName, code: a.accountCode, phone: a.guardianPhone, requestedAt: a.activationRequestedAt })) });
  });

  route(app, 'post', '/api/admin/accounts/:id/active', 'Failed to change the account.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'admin:account_approve');
    if (!ctx) return;
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (typeof b['active'] !== 'boolean') throw new HttpError(400, 'Choose active or inactive.');
    const reason = text(b['reason'], 300);
    await db.transaction(async (tx) => {
      const a = (await tx.select().from(crmAccounts).where(eq(crmAccounts.id, idOf(req.params['id']))).for('update'))[0];
      if (!a || !inScope(ctx, a.branchId)) throw new HttpError(404, 'Client not found.');
      if (b['active']) {
        if (a.onboardingStatus !== 'inactive') throw new HttpError(409, 'This account is already active.');
        await tx.update(crmAccounts).set({ onboardingStatus: a.statusBeforeInactive || 'approved', statusBeforeInactive: '', inactiveAt: null, activationRequestedAt: null, lastSeenAt: sql`now()` }).where(eq(crmAccounts.id, a.id));
        await notifyFamily(tx, a, 'Your account is active again', 'Welcome back. Open Training to pick training days.', ctx.user.email, '/parent/training');
      } else {
        if (!APPROVED_ACCOUNT_STATUSES.includes(a.onboardingStatus)) throw new HttpError(409, 'Only an approved account can be made inactive.');
        await deactivate(tx, a);
      }
      await tx.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, b['active'] ? 'ACCOUNT_ACTIVATED' : 'ACCOUNT_DEACTIVATED', 'crm_accounts', a.id, `${a.accountCode}${reason ? `: ${reason}` : ''}`));
    });
    res.json({ ok: true });
  });
}
