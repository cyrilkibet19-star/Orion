import { randomBytes } from 'node:crypto';
import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { billingInvoices, billingPaymentSubmissions, commerceOrders, eventsRegistrations } from '../db/schema.ts';
import { addDays, todayInNairobi } from '../shared/slots.ts';
import { depositOf, type PlanCharge } from '../shared/standing.ts';
import { loadBillingRules } from './rules.ts';

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
type Invoice = typeof billingInvoices.$inferSelect;
export type Allocation = { invoiceId: number; amountKes: number };

export const OPEN_INVOICE = ['issued', 'partially_paid', 'overdue'];
export const owedOn = (i: Pick<Invoice, 'amountKes' | 'paidKes' | 'waivedKes'>) => Math.max(0, i.amountKes - i.paidKes - i.waivedKes);
export const isLive = (i: Pick<Invoice, 'status'>) => i.status !== 'draft' && i.status !== 'void';
/** One consolidated balance: everything issued, less payments, waivers and unused credit. */
export function balanceOf(invoices: Invoice[], creditKes: number): { balanceKes: number; creditKes: number } {
  const owed = invoices.filter(isLive).reduce((s, i) => s + owedOn(i), 0);
  return { balanceKes: Math.max(0, owed - creditKes), creditKes: Math.max(0, creditKes - owed) };
}

/** Random, so two people buying at the same moment never collide. */
export const newNumber = (prefix: string) => `${prefix}-${todayInNairobi().slice(2, 7).replace('-', '')}-${randomBytes(4).toString('hex').toUpperCase()}`;

async function setInvoice(tx: Tx, inv: Invoice, paidKes: number, waivedKes: number) {
  const settled = paidKes + waivedKes >= inv.amountKes;
  await tx.update(billingInvoices).set({ paidKes, waivedKes, status: settled ? 'paid' : paidKes + waivedKes > 0 ? 'partially_paid' : 'issued' }).where(eq(billingInvoices.id, inv.id));
  await tx.update(commerceOrders).set({ paymentStatus: settled ? 'paid' : 'unpaid' }).where(eq(commerceOrders.invoiceId, inv.id));
  await tx.update(eventsRegistrations).set({ paymentStatus: settled ? 'paid' : 'unpaid' }).where(eq(eventsRegistrations.invoiceId, inv.id));
}

/** Spreads money over an account's open invoices: the chosen one first, then the oldest. Locks them. */
export async function allocate(tx: Tx, accountId: number, amountKes: number, as: 'paid' | 'waived', first?: number | null, only = false): Promise<{ allocations: Allocation[]; leftKes: number }> {
  const open = await tx.select().from(billingInvoices)
    .where(and(eq(billingInvoices.accountId, accountId), inArray(billingInvoices.status, OPEN_INVOICE))).orderBy(asc(billingInvoices.id)).for('update');
  let left = amountKes;
  const allocations: Allocation[] = [];
  // Deposits come first, so one payment starts training for every child and not only the eldest charge.
  const deposits = new Map<number, number>();
  if (!only && !first) {
    const { depositPercent } = await loadBillingRules(tx);
    let spare = amountKes;
    for (const i of open) if (i.planJson) {
      const need = Math.min(spare, Math.max(0, depositOf(i.amountKes, depositPercent) - i.paidKes - i.waivedKes));
      deposits.set(i.id, need);
      spare -= need;
    }
    for (const i of open) { const more = Math.min(spare, owedOn(i) - (deposits.get(i.id) ?? 0)); deposits.set(i.id, (deposits.get(i.id) ?? 0) + more); spare -= more; }
  }
  const order = [...open.filter((i) => i.id === first), ...(only ? [] : open.filter((i) => i.id !== first))];
  for (const inv of order) {
    const take = Math.min(left, deposits.get(inv.id) ?? owedOn(inv));
    if (take <= 0) continue;
    await setInvoice(tx, inv, inv.paidKes + (as === 'paid' ? take : 0), inv.waivedKes + (as === 'waived' ? take : 0));
    allocations.push({ invoiceId: inv.id, amountKes: take });
    left -= take;
  }
  return { allocations, leftKes: left };
}

/** Uses up credit left from earlier overpayments. */
export async function applyCredit(tx: Tx, accountId: number) {
  const subs = await tx.select().from(billingPaymentSubmissions)
    .where(and(eq(billingPaymentSubmissions.accountId, accountId), eq(billingPaymentSubmissions.status, 'verified'), gt(billingPaymentSubmissions.creditKes, 0))).orderBy(asc(billingPaymentSubmissions.id)).for('update');
  for (const s of subs) {
    const { allocations, leftKes } = await allocate(tx, accountId, s.creditKes, 'paid');
    if (allocations.length === 0) return;
    await tx.update(billingPaymentSubmissions).set({ creditKes: leftKes, allocationsJson: [...s.allocationsJson, ...allocations] }).where(eq(billingPaymentSubmissions.id, s.id));
  }
}

export async function raiseInvoice(tx: Tx, v: { accountId: number; branchId: number; category: string; description: string; amountKes: number; dueDate?: string; billingMonth?: string; prefix?: string; invoiceNumber?: string; plan?: PlanCharge }): Promise<Invoice> {
  const today = todayInNairobi();
  const row = (await tx.insert(billingInvoices).values({
    accountId: v.accountId, branchId: v.branchId, invoiceNumber: v.invoiceNumber ?? newNumber(v.prefix ?? 'INV'), billingMonth: v.billingMonth ?? today.slice(0, 7),
    category: v.category, description: v.description, amountKes: v.amountKes, status: v.amountKes === 0 ? 'paid' : 'issued', dueDate: v.dueDate ?? addDays(today, 7), planJson: v.plan ?? null,
  }).returning())[0]!;
  await applyCredit(tx, v.accountId);
  return (await tx.select().from(billingInvoices).where(eq(billingInvoices.id, row.id)))[0]!;
}

/** Marks a submission verified and applies the money. Anything over what is owed stays as credit. */
export async function applyPayment(tx: Tx, sub: typeof billingPaymentSubmissions.$inferSelect, invoiceId: number | null, by: { uid: string; email: string }) {
  const { allocations, leftKes } = await allocate(tx, sub.accountId, sub.amountKes, 'paid', invoiceId);
  await tx.update(billingPaymentSubmissions).set({
    status: 'verified', verifiedByUid: by.uid, verifiedByEmail: by.email, allocatedInvoiceId: invoiceId ?? allocations[0]?.invoiceId ?? null, allocationsJson: allocations, creditKes: leftKes,
  }).where(eq(billingPaymentSubmissions.id, sub.id));
  return { allocations, creditKes: leftKes };
}

export async function undoPayment(tx: Tx, sub: typeof billingPaymentSubmissions.$inferSelect) {
  // A payment verified before allocations were kept went to one invoice in full.
  const list = sub.allocationsJson.length || !sub.allocatedInvoiceId || sub.creditKes > 0 ? sub.allocationsJson : [{ invoiceId: sub.allocatedInvoiceId, amountKes: sub.amountKes }];
  for (const a of list) {
    const inv = (await tx.select().from(billingInvoices).where(eq(billingInvoices.id, a.invoiceId)).for('update'))[0];
    if (inv) await setInvoice(tx, inv, Math.max(0, inv.paidKes - a.amountKes), inv.waivedKes);
  }
}

/** Cancels a charge. Money already paid on it goes back to the family as credit and is used on other charges. */
export async function voidInvoice(tx: Tx, invoiceId: number) {
  const found = (await tx.select().from(billingInvoices).where(eq(billingInvoices.id, invoiceId)))[0];
  if (!found || found.status === 'void') return;
  const subs = await tx.select().from(billingPaymentSubmissions).where(and(eq(billingPaymentSubmissions.accountId, found.accountId), eq(billingPaymentSubmissions.status, 'verified'))).orderBy(asc(billingPaymentSubmissions.id)).for('update');
  for (const s of subs) {
    const back = s.allocationsJson.filter((a) => a.invoiceId === invoiceId).reduce((n, a) => n + a.amountKes, 0);
    if (back > 0) await tx.update(billingPaymentSubmissions).set({ creditKes: s.creditKes + back, allocationsJson: s.allocationsJson.filter((a) => a.invoiceId !== invoiceId) }).where(eq(billingPaymentSubmissions.id, s.id));
  }
  await tx.update(billingInvoices).set({ status: 'void', paidKes: 0, waivedKes: 0 }).where(eq(billingInvoices.id, invoiceId));
  await applyCredit(tx, found.accountId);
}

export async function creditFor(accountIds: number[]): Promise<Map<number, number>> {
  if (accountIds.length === 0) return new Map();
  const rows = await db.select({ accountId: billingPaymentSubmissions.accountId, credit: sql<number>`sum(${billingPaymentSubmissions.creditKes})::int` })
    .from(billingPaymentSubmissions).where(and(inArray(billingPaymentSubmissions.accountId, accountIds), eq(billingPaymentSubmissions.status, 'verified'))).groupBy(billingPaymentSubmissions.accountId);
  return new Map(rows.map((r) => [r.accountId, r.credit]));
}
