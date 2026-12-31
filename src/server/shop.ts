import type { Express } from 'express';
import { and, eq, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  billingInvoices, billingPaymentSubmissions, commerceOrders, commerceProducts, coreBranches, crmAccounts, crmSwimmers, opsAuditLogs, type KitWish, type OrderLineItem,
} from '../db/schema.ts';
import { isPhone } from '../shared/onboarding.ts';
import { BOOKABLE_ACCOUNT_STATUSES } from '../shared/slots.ts';
import { can, idOf, inScope, route, text, type Deps, type StaffCtx } from './deps.ts';
import { HttpError, balanceOf, creditFor, newNumber, raiseInvoice, voidInvoice, type Tx } from './money.ts';
import { notifyFamily } from './plans.ts';
import { ORDER_PAY_METHODS } from '../shared/config.ts';

type Account = typeof crmAccounts.$inferSelect;
type Swimmer = typeof crmSwimmers.$inferSelect;
type Order = typeof commerceOrders.$inferSelect;
type Q = Tx | typeof db;

// ---- Joining t-shirt ----
export const joiningTees = (q: Q = db) => q.select().from(commerceProducts).where(and(eq(commerceProducts.active, true), eq(commerceProducts.joiningTee, true)));

/** The chosen t-shirt with its price as shown. null only when the shop has no joining t-shirt to offer. */
export async function readKit(raw: unknown, name: string): Promise<KitWish | null> {
  const tees = await joiningTees();
  if (tees.length === 0) return null;
  const k = (raw ?? {}) as Record<string, unknown>;
  const p = tees.find((t) => t.id === idOf(k['productId']));
  if (!p) throw new HttpError(400, `Choose a joining t-shirt for ${name}.`);
  const size = text(k['size'], 40);
  if (!p.variantsJson.some((v) => v.size === size)) throw new HttpError(400, `Choose a t-shirt size for ${name}.`);
  return { productId: p.id, productName: p.name, size, priceKes: p.priceKes };
}
const joiningOrders = (q: Q, accountId: number) => q.select().from(commerceOrders).where(and(eq(commerceOrders.accountId, accountId), eq(commerceOrders.kind, 'joining'), ne(commerceOrders.fulfilmentStatus, 'cancelled')));

/** Puts the joining t-shirt on the family's balance. One per swimmer, however often this runs. */
export async function orderKit(tx: Tx, account: Account, swimmerId: number): Promise<Order | null> {
  const sw = (await tx.select().from(crmSwimmers).where(eq(crmSwimmers.id, swimmerId)).for('update'))[0];
  if (!sw?.kitWish) return null;
  const kit = sw.kitWish;
  await tx.update(crmSwimmers).set({ kitWish: null }).where(eq(crmSwimmers.id, sw.id));
  if ((await joiningOrders(tx, account.id)).some((o) => o.itemsJson.some((l) => l.swimmerId === sw.id))) return null;
  const orderNumber = newNumber('ORD');
  const invoice = await raiseInvoice(tx, { accountId: account.id, branchId: account.branchId, category: 'merchandise', amountKes: kit.priceKes, description: `${sw.firstName}: joining t-shirt, ${kit.productName} (${kit.size})` });
  return (await tx.insert(commerceOrders).values({
    accountId: account.id, branchId: account.branchId, orderNumber, invoiceId: invoice.id, kind: 'joining', contactPhone: account.guardianPhone, totalKes: kit.priceKes, paymentStatus: invoice.status === 'paid' ? 'paid' : 'unpaid', fulfilmentStatus: 'pending',
    itemsJson: [{ productId: kit.productId, productName: kit.productName, size: kit.size, swimmerId: sw.id, swimmerName: `${sw.firstName} ${sw.lastName}`, qty: 1, unitPriceKes: kit.priceKes }],
  }).returning())[0]!;
}
export async function orderAccountKit(accountId: number) {
  const account = (await db.select().from(crmAccounts).where(eq(crmAccounts.id, accountId)))[0]!;
  for (const sw of await db.select().from(crmSwimmers).where(and(eq(crmSwimmers.accountId, accountId), isNotNull(crmSwimmers.kitWish)))) await db.transaction((tx) => orderKit(tx, account, sw.id));
}
/** Saves a choice. Before approval it waits; afterwards it is ordered straight away. */
export async function saveKit(tx: Tx, account: Account, swimmerId: number, kit: KitWish | null) {
  if (!kit) return;
  await tx.update(crmSwimmers).set({ kitWish: kit }).where(eq(crmSwimmers.id, swimmerId));
  if (BOOKABLE_ACCOUNT_STATUSES.includes(account.onboardingStatus)) await orderKit(tx, account, swimmerId);
}

/** Families see their orders without the names of the staff who handled them. */
export const familyOrder = ({ fulfilledBy: _f, calledByEmail: _c, paidByEmail: _p, ...o }: Order) => o;

export function registerShopRoutes(app: Express, d: Deps) {
  /** Shop orders are paid on their own, never through the training balance. Orion calls to arrange payment. */
  route(app, 'post', '/api/parent/shop/checkout', 'Failed to place the order.', async (req, res) => {
    const own = await d.ownAccount(req.user!.uid);
    if (!own) throw new HttpError(400, 'Finish your sign-up first.');
    if (own.account.onboardingStatus === 'closed') throw new HttpError(409, 'This account is closed. Please contact Orion.');
    const b = (req.body ?? {}) as Record<string, unknown>;
    const items = b['items'];
    if (!Array.isArray(items) || items.length === 0 || items.length > 40) throw new HttpError(400, 'Add between 1 and 40 items.');
    const branch = (await db.select().from(coreBranches).where(eq(coreBranches.id, idOf(b['branchId']))))[0];
    if (!branch?.active) throw new HttpError(400, 'Choose where to collect.');
    const contactPhone = text(b['contactPhone'], 30) || own.account.guardianPhone;
    if (!isPhone(contactPhone)) throw new HttpError(400, 'Enter the phone number Orion should call.');
    const [products, swimmers] = await Promise.all([
      db.select().from(commerceProducts).where(eq(commerceProducts.active, true)),
      db.select().from(crmSwimmers).where(eq(crmSwimmers.accountId, own.account.id)),
    ]);
    const lines: OrderLineItem[] = items.map((raw) => {
      const i = (raw ?? {}) as Record<string, unknown>;
      const qty = Number(i['qty']);
      if (!Number.isInteger(qty) || qty < 1 || qty > 50) throw new HttpError(400, 'Quantity must be a whole number between 1 and 50.');
      const p = products.find((x) => x.id === Number(i['productId']));
      if (!p) throw new HttpError(400, 'One of those items is no longer in the shop. Remove it and try again.');
      const size = text(i['size'], 40);
      if (!p.variantsJson.some((v) => v.size === size)) throw new HttpError(400, `Choose a size for ${p.name}.`);
      let swimmerId: number | null = null;
      let swimmerName: string;
      if (i['swimmerId'] === null || i['swimmerId'] === undefined) {
        swimmerName = text(i['adultName'], 80) || own.account.guardianName;
        if (swimmerName.length < 2) throw new HttpError(400, `Enter the name of the adult ${p.name} is for.`);
      } else {
        const sw = swimmers.find((x) => x.id === Number(i['swimmerId']));
        if (!sw) throw new HttpError(400, `Choose who ${p.name} is for.`);
        swimmerId = sw.id;
        swimmerName = `${sw.firstName} ${sw.lastName}`;
      }
      return { productId: p.id, productName: p.name, size, swimmerId, swimmerName, qty, unitPriceKes: p.priceKes };
    });
    const order = (await db.insert(commerceOrders).values({
      accountId: own.account.id, branchId: branch.id, orderNumber: newNumber('ORD'), itemsJson: lines, contactPhone,
      totalKes: lines.reduce((n, l) => n + l.qty * l.unitPriceKes, 0), paymentStatus: 'unpaid', fulfilmentStatus: 'pending',
    }).returning())[0]!;
    res.json({ order: familyOrder(order) });
  });

  route(app, 'put', '/api/parent/swimmers/:id/kit', 'Failed to save the t-shirt.', async (req, res) => {
    const own = await d.ownAccount(req.user!.uid);
    if (!own) throw new HttpError(404, 'Finish your sign-up first.');
    await chooseKit(own.account, idOf(req.params['id']), req.body);
    res.json({ ok: true });
  });
  route(app, 'put', '/api/admin/accounts/:id/swimmers/:swimmerId/kit', 'Failed to save the t-shirt.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'admin:assisted_onboard');
    if (!ctx) return;
    const account = (await db.select().from(crmAccounts).where(eq(crmAccounts.id, idOf(req.params['id']))))[0];
    if (!account || !inScope(ctx, account.branchId)) throw new HttpError(404, 'Client not found.');
    const sw = await chooseKit(account, idOf(req.params['swimmerId']), req.body);
    await db.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, 'JOINING_TSHIRT_CHOSEN', 'crm_swimmers', sw.id, `${account.accountCode} ${sw.firstName}`));
    res.json({ ok: true });
  });
  async function chooseKit(account: Account, swimmerId: number, body: unknown): Promise<Swimmer> {
    if (['closed', 'rejected'].includes(account.onboardingStatus)) throw new HttpError(409, 'This account is closed.');
    const sw = (await db.select().from(crmSwimmers).where(eq(crmSwimmers.id, swimmerId)))[0];
    if (!sw || sw.accountId !== account.id) throw new HttpError(404, 'Swimmer not found.');
    const kit = await readKit(body, sw.firstName);
    if (!kit) throw new HttpError(409, 'There is no joining t-shirt in the shop.');
    if ((await joiningOrders(db, account.id)).some((o) => o.itemsJson.some((l) => l.swimmerId === sw.id))) throw new HttpError(409, `${sw.firstName}'s joining t-shirt is already ordered.`);
    await db.transaction((tx) => saveKit(tx, account, sw.id, kit));
    return sw;
  }

  // ---- Orders, for staff ----
  route(app, 'get', '/api/admin/shop/to-call', 'Failed to load new orders.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'admin:shop');
    if (!ctx) return;
    const rows = await db.select({ b: crmAccounts.branchId }).from(commerceOrders).innerJoin(crmAccounts, eq(crmAccounts.id, commerceOrders.accountId))
      .where(and(eq(commerceOrders.kind, 'shop'), isNull(commerceOrders.invoiceId), isNull(commerceOrders.calledAt), eq(commerceOrders.paymentStatus, 'unpaid'), ne(commerceOrders.fulfilmentStatus, 'cancelled')));
    res.json({ toCall: rows.filter((r) => inScope(ctx, r.b)).length });
  });
  route(app, 'get', '/api/admin/shop', 'Failed to load the shop.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'admin:shop');
    if (!ctx) return;
    const [products, rows, branches] = await Promise.all([
      db.select().from(commerceProducts).orderBy(commerceProducts.id),
      db.select({ o: commerceOrders, a: crmAccounts }).from(commerceOrders).innerJoin(crmAccounts, eq(crmAccounts.id, commerceOrders.accountId)).orderBy(sql`${commerceOrders.id} desc`),
      db.select({ id: coreBranches.id, name: coreBranches.name }).from(coreBranches),
    ]);
    const mine = rows.filter((r) => inScope(ctx, r.a.branchId));
    const owing = await balances([...new Set(mine.filter((r) => r.o.kind === 'joining' && r.o.fulfilmentStatus !== 'completed' && r.o.fulfilmentStatus !== 'cancelled').map((r) => r.a.id))]);
    res.json({
      products, canTakePayment: can(ctx.active, 'shop:take_payment'),
      orders: mine.map(({ o, a }) => ({ ...o, accountCode: a.accountCode, guardianName: a.guardianName, contactPhone: o.contactPhone || a.guardianPhone, branchName: branches.find((x) => x.id === o.branchId)?.name ?? '', owingKes: owing.get(a.id) ?? 0 })),
    });
  });
  async function balances(ids: number[], q: Q = db): Promise<Map<number, number>> {
    const credit = await creditFor(ids);
    const out = new Map<number, number>();
    for (const id of ids) out.set(id, balanceOf(await q.select().from(billingInvoices).where(eq(billingInvoices.accountId, id)), credit.get(id) ?? 0).balanceKes);
    return out;
  }

  type Act = (tx: Tx, o: Order, a: Account, ctx: StaffCtx, body: Record<string, unknown>) => Promise<{ set: Partial<Order>; action: string; details: string; tell?: [string, string] }>;
  function orderAction(name: string, capability: string, act: Act) {
    route(app, 'post', `/api/admin/shop/orders/:id/${name}`, 'Failed to update the order.', async (req, res) => {
      const ctx = await d.requireAdmin(req, res, capability);
      if (!ctx) return;
      const order = await db.transaction(async (tx) => {
        const o = (await tx.select().from(commerceOrders).where(eq(commerceOrders.id, idOf(req.params['id']))).for('update'))[0];
        const a = o && (await tx.select().from(crmAccounts).where(eq(crmAccounts.id, o.accountId)))[0];
        if (!o || !a || !inScope(ctx, a.branchId)) throw new HttpError(404, 'Order not found.');
        if (o.fulfilmentStatus === 'cancelled') throw new HttpError(409, 'This order was cancelled.');
        const r = await act(tx, o, a, ctx, (req.body ?? {}) as Record<string, unknown>);
        const saved = (await tx.update(commerceOrders).set(r.set).where(eq(commerceOrders.id, o.id)).returning())[0]!;
        await tx.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, r.action, 'commerce_orders', o.id, `${o.orderNumber} (${a.accountCode}). ${r.details}`));
        if (r.tell) await notifyFamily(tx, a, r.tell[0], r.tell[1], ctx.user.email, '/parent/shop');
        return saved;
      });
      res.json({ order });
    });
  }
  const separate = (o: Order) => { if (o.invoiceId !== null) throw new HttpError(409, 'This order is on the family balance. It is marked paid when the balance payment is verified.'); };

  orderAction('called', 'admin:shop', async (_tx, _o, _a, ctx) => ({ set: { calledAt: new Date(), calledByEmail: ctx.user.email }, action: 'SHOP_ORDER_CALLED', details: 'Customer called' }));

  orderAction('pay', 'shop:take_payment', async (tx, o, a, ctx, b) => {
    separate(o);
    if (o.paymentStatus === 'paid') throw new HttpError(409, 'This order is already paid.');
    if (a.ownerUserId === ctx.user.id && !d.allowSelfApproval(ctx.active)) throw new HttpError(403, 'This is your own family order, so another admin must record its payment.');
    const method = text(b['method'], 20);
    if (!(method in ORDER_PAY_METHODS)) throw new HttpError(400, 'Choose how it was paid.');
    const ref = text(b['reference'], 40).toUpperCase();
    if (method !== 'cash' && ref.length < 4) throw new HttpError(400, 'Enter the payment reference.');
    if (ref) {
      // The same M-Pesa message must never pay for two things.
      const used = (await tx.select({ n: commerceOrders.orderNumber }).from(commerceOrders).where(and(sql`upper(${commerceOrders.paidRef}) = ${ref}`, ne(commerceOrders.id, o.id))))[0]?.n
        ?? ((await tx.select().from(billingPaymentSubmissions).where(and(eq(billingPaymentSubmissions.mpesaRef, ref), ne(billingPaymentSubmissions.status, 'rejected'))))[0] ? 'a training payment' : null);
      if (used) throw new HttpError(409, `That reference is already used for ${used}.`);
    }
    return {
      set: { paymentStatus: 'paid', paidMethod: method, paidRef: ref, paidAt: new Date(), paidByEmail: ctx.user.email, calledAt: o.calledAt ?? new Date(), calledByEmail: o.calledByEmail || ctx.user.email },
      action: 'SHOP_ORDER_PAID', details: `KES ${o.totalKes} by ${method}${ref ? ` (${ref})` : ''}`,
      tell: ['We received your shop payment', `Order ${o.orderNumber} is paid (KES ${o.totalKes.toLocaleString()}). We will tell you when it is ready to collect.`],
    };
  });
  orderAction('unpay', 'shop:take_payment', async (_tx, o, _a, _ctx, b) => {
    separate(o);
    const reason = text(b['reason'], 300);
    if (o.paymentStatus !== 'paid' || o.fulfilmentStatus === 'completed') throw new HttpError(409, 'Only a paid order that has not been handed over can be changed back.');
    if (reason.length < 3) throw new HttpError(400, 'Give a reason.');
    return { set: { paymentStatus: 'unpaid', paidMethod: '', paidRef: '', paidAt: null, paidByEmail: '' }, action: 'SHOP_ORDER_PAYMENT_REMOVED', details: `Was ${o.paidMethod} ${o.paidRef}. ${reason}` };
  });

  orderAction('fulfil', 'admin:shop', async (tx, o, a, ctx, b) => {
    const status = b['status'];
    if (status !== 'ready_for_collection' && status !== 'completed') throw new HttpError(400, 'Choose ready or handed over.');
    if (o.fulfilmentStatus === 'completed') throw new HttpError(409, 'This order was already handed over.');
    if (status === 'completed') {
      if (o.paymentStatus !== 'paid') throw new HttpError(400, 'Nothing is handed over before it is paid for.');
      if (o.fulfilmentStatus !== 'ready_for_collection') throw new HttpError(400, 'Mark it ready to collect first.');
      if (o.kind === 'joining') {
        const owed = (await balances([a.id], tx)).get(a.id) ?? 0;
        if (owed > 0) throw new HttpError(400, `The joining t-shirt is handed over once fees are cleared. This family still owes KES ${owed.toLocaleString()}.`);
      }
    }
    const ready = status === 'ready_for_collection';
    return {
      set: { fulfilmentStatus: status, fulfilledBy: ctx.user.email }, action: ready ? 'SHOP_ORDER_READY' : 'SHOP_ORDER_HANDED_OVER', details: ready ? 'Ready to collect' : 'Handed over',
      ...(ready ? { tell: ['Your order is ready', o.paymentStatus === 'paid' ? `Order ${o.orderNumber} is ready to collect.` : `Order ${o.orderNumber} is ready. You can collect it once it is paid for.`] as [string, string] } : {}),
    };
  });

  orderAction('cancel', 'admin:shop', async (tx, o, _a, _ctx, b) => {
    const reason = text(b['reason'], 300);
    if (reason.length < 3) throw new HttpError(400, 'Give a reason. The family will see it.');
    if (o.fulfilmentStatus === 'completed') throw new HttpError(409, 'This order was already handed over.');
    if (o.invoiceId === null && o.paymentStatus === 'paid') throw new HttpError(409, 'This order is paid. Refund the customer and remove the payment first.');
    if (o.invoiceId !== null) await voidInvoice(tx, o.invoiceId);
    return { set: { fulfilmentStatus: 'cancelled', paymentStatus: 'unpaid' }, action: 'SHOP_ORDER_CANCELLED', details: reason, tell: ['Your order was cancelled', `Order ${o.orderNumber} was cancelled. ${reason}`] };
  });

}
