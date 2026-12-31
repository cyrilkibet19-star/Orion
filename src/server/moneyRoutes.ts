import type { Express } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { billingInvoices, billingWaivers, crmAccounts, opsAuditLogs } from '../db/schema.ts';
import { isValidDate } from '../shared/slots.ts';
import { can, idOf, inScope, route, text, type Deps, type StaffCtx } from './deps.ts';
import { HttpError, OPEN_INVOICE, allocate, balanceOf, creditFor, owedOn, raiseInvoice, voidInvoice } from './money.ts';
import { notifyFamily } from './plans.ts';

/** Charges staff add by hand. Only these can be cancelled here; plan, shop and event charges have their own flows. */
const HAND_CHARGES = ['private_coaching', 'other_charge'];

export function registerMoneyRoutes(app: Express, d: Deps) {
  async function accountFor(ctx: StaffCtx, id: unknown) {
    const a = (await db.select().from(crmAccounts).where(eq(crmAccounts.id, idOf(id))))[0];
    if (!a || !inScope(ctx, a.branchId)) throw new HttpError(404, 'Client not found.');
    return a;
  }

  route(app, 'post', '/api/admin/accounts/:id/charges', 'Failed to add the charge.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'finance:add_charge');
    if (!ctx) return;
    const account = await accountFor(ctx, req.params['id']);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const category = b['kind'] === 'private_coaching' ? 'private_coaching' : 'other_charge';
    const amount = Number(b['amountKes']);
    const description = text(b['description'], 200);
    if (!Number.isInteger(amount) || amount < 1 || amount > 1_000_000) throw new HttpError(400, 'Enter the amount in whole shillings.');
    if (description.length < 3) throw new HttpError(400, 'Say what the charge is for. The family sees this.');
    if (b['dueDate'] && !isValidDate(b['dueDate'])) throw new HttpError(400, 'Choose a valid due date.');
    const invoice = await db.transaction(async (tx) => {
      const inv = await raiseInvoice(tx, { accountId: account.id, branchId: account.branchId, category, description, amountKes: amount, dueDate: (b['dueDate'] as string) || undefined });
      await notifyFamily(tx, account, 'New charge on your account', `${description}: KES ${amount.toLocaleString()}.`, ctx.user.email, '/parent/payments');
      await tx.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, 'CHARGE_ADDED', 'billing_invoices', inv.id, `${account.accountCode}: ${category} KES ${amount}. ${description}`));
      return inv;
    });
    res.status(201).json({ invoice });
  });
  route(app, 'post', '/api/admin/invoices/:id/cancel', 'Failed to cancel the charge.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'finance:add_charge');
    if (!ctx) return;
    const reason = text((req.body as { reason?: unknown })?.reason, 300);
    if (reason.length < 4) throw new HttpError(400, 'Give a short reason.');
    const inv = (await db.select().from(billingInvoices).where(eq(billingInvoices.id, idOf(req.params['id']))))[0];
    if (!inv || inv.status === 'void') throw new HttpError(404, 'Charge not found.');
    const account = await accountFor(ctx, inv.accountId);
    if (account.ownerUserId === ctx.user.id && !d.allowSelfApproval(ctx.active)) throw new HttpError(403, 'This is your own family account. Someone else must do this.');
    if (!HAND_CHARGES.includes(inv.category)) throw new HttpError(409, 'Only charges added by hand can be cancelled here. Use a waiver for this one.');
    await db.transaction(async (tx) => {
      await voidInvoice(tx, inv.id);
      await tx.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, 'CHARGE_CANCELLED', 'billing_invoices', inv.id, `${account.accountCode}: ${inv.invoiceNumber} KES ${inv.amountKes}. ${reason}`));
    });
    res.json({ ok: true });
  });

  // ---- Waivers: one person proposes, another approves ----
  route(app, 'post', '/api/admin/accounts/:id/waivers', 'Failed to propose the waiver.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'finance:waiver_propose');
    if (!ctx) return;
    const account = await accountFor(ctx, req.params['id']);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const amount = Number(b['amountKes']);
    const reason = text(b['reason'], 500);
    const invoiceId = idOf(b['invoiceId']) || null;
    if (reason.length < 5) throw new HttpError(400, 'Give a reason (at least 5 characters). The family does not see it.');
    const invoices = await db.select().from(billingInvoices).where(eq(billingInvoices.accountId, account.id));
    const inv = invoiceId ? invoices.find((i) => i.id === invoiceId && OPEN_INVOICE.includes(i.status)) : undefined;
    if (invoiceId && !inv) throw new HttpError(400, 'That invoice has nothing left to pay.');
    const owed = inv ? owedOn(inv) : balanceOf(invoices, (await creditFor([account.id])).get(account.id) ?? 0).balanceKes;
    if (!Number.isInteger(amount) || amount < 1) throw new HttpError(400, 'Enter the amount to waive in whole shillings.');
    if (amount > owed) throw new HttpError(400, `Only KES ${owed.toLocaleString()} is owed.`);
    const waiver = await db.transaction(async (tx) => {
      await tx.select({ id: crmAccounts.id }).from(crmAccounts).where(eq(crmAccounts.id, account.id)).for('update');
      if ((await tx.select().from(billingWaivers).where(and(eq(billingWaivers.accountId, account.id), eq(billingWaivers.status, 'proposed'))))[0]) throw new HttpError(409, 'A waiver for this client is already waiting for approval.');
      const row = (await tx.insert(billingWaivers).values({ accountId: account.id, invoiceId, amountKes: amount, reason, proposedByUid: req.user!.uid, proposedByEmail: ctx.user.email }).returning())[0]!;
      await tx.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, 'WAIVER_PROPOSED', 'billing_waivers', row.id, `${account.accountCode}: KES ${amount}. ${reason}`));
      return row;
    });
    res.status(201).json({ waiver });
  });
  route(app, 'get', '/api/admin/finance/waivers', 'Failed to load waivers.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res);
    if (!ctx) return;
    const canApprove = can(ctx.active, 'finance:waiver_approve');
    if (!canApprove && !can(ctx.active, 'finance:waiver_propose')) throw new HttpError(403, 'Your role does not have permission for this action.');
    const rows = await db.select({ w: billingWaivers, a: { id: crmAccounts.id, guardianName: crmAccounts.guardianName, accountCode: crmAccounts.accountCode, branchId: crmAccounts.branchId } })
      .from(billingWaivers).innerJoin(crmAccounts, eq(crmAccounts.id, billingWaivers.accountId)).orderBy(desc(billingWaivers.id)).limit(300);
    res.json({
      canApprove, allowSelfApproval: d.allowSelfApproval(ctx.active),
      waivers: rows.filter((r) => inScope(ctx, r.a.branchId)).map(({ w, a }) => ({ id: w.id, accountId: a.id, guardianName: a.guardianName, accountCode: a.accountCode, amountKes: w.amountKes, reason: w.reason, status: w.status, proposedByEmail: w.proposedByEmail, decidedByEmail: w.decidedByEmail, createdAt: w.createdAt, mine: w.proposedByUid === req.user!.uid })),
    });
  });
  route(app, 'post', '/api/admin/finance/waivers/:id/decide', 'Failed to decide the waiver.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'finance:waiver_approve');
    if (!ctx) return;
    const approve = (req.body as { approve?: unknown })?.approve === true;
    await db.transaction(async (tx) => {
      const w = (await tx.select().from(billingWaivers).where(eq(billingWaivers.id, idOf(req.params['id']))).for('update'))[0];
      if (!w) throw new HttpError(404, 'Waiver not found.');
      const account = await accountFor(ctx, w.accountId);
      if (w.status !== 'proposed') throw new HttpError(409, `This waiver was already ${w.status}.`);
      const self = w.proposedByUid === req.user!.uid;
      if (approve && account.ownerUserId === ctx.user.id && !d.allowSelfApproval(ctx.active)) throw new HttpError(403, 'This is your own family account. Someone else must approve it.');
      if (approve && self && !d.allowSelfApproval(ctx.active)) throw new HttpError(403, 'Someone else must approve this waiver. You proposed it.');
      let allocations = w.allocationsJson;
      if (approve) {
        const r = await allocate(tx, w.accountId, w.amountKes, 'waived', w.invoiceId, w.invoiceId !== null);
        if (r.leftKes > 0) throw new HttpError(409, `The balance has changed. Only KES ${(w.amountKes - r.leftKes).toLocaleString()} is left to waive. Decline this and propose a new amount.`);
        allocations = r.allocations;
        await notifyFamily(tx, account, 'Part of your balance has been waived', `KES ${w.amountKes.toLocaleString()} has been taken off your balance.`, ctx.user.email, '/parent/payments');
      }
      await tx.update(billingWaivers).set({ status: approve ? 'approved' : 'rejected', decidedByEmail: ctx.user.email, decidedAt: sql`now()`, allocationsJson: allocations }).where(eq(billingWaivers.id, w.id));
      await tx.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, approve ? (self ? 'WAIVER_SELF_APPROVED' : 'WAIVER_APPROVED') : 'WAIVER_REJECTED', 'billing_waivers', w.id, `${account.accountCode}: KES ${w.amountKes}`));
    });
    res.json({ ok: true });
  });
}
