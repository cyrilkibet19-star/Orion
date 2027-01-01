import type { Express } from 'express';
import { and, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import webpush from 'web-push';
import { db } from '../db/index.ts';
import {
  academyAssessments, academyProgrammes, billingInvoices, billingPaymentSubmissions, billingSubscriptions, commsBroadcasts, commsPushDevices, commsRemindersSent, coreBranches, crmAccounts, crmSwimmers,
  eventsGalas, eventsRegistrations, opsAbsences, opsAuditLogs, opsCalendarEvents, opsRolloverBookings, opsSlotBookings, opsSlots, orgSettings,
} from '../db/schema.ts';
import { dateLabel } from '../shared/billing.ts';
import { DEFAULT_NOTIFY, isPushEndpoint, isTime, validateNotify, type NotifySettings } from '../shared/notifications.ts';
import { broadcastReaches, type BroadcastFamily } from '../shared/onboarding.ts';
import { addDays, slotOccurrences, todayInNairobi } from '../shared/slots.ts';
import { depositOf } from '../shared/standing.ts';
import { can, route, text, type Deps } from './deps.ts';
import { HttpError, balanceOf, creditFor, isLive, owedOn, type Tx } from './money.ts';
import { notifyFamily, nowInNairobi } from './plans.ts';
import { loadBillingRules } from './rules.ts';
import { loadStanding } from './training.ts';

type Q = Tx | typeof db;
type Account = typeof crmAccounts.$inferSelect;
type Closure = Pick<typeof opsCalendarEvents.$inferSelect, 'id' | 'kind' | 'status' | 'branchId' | 'startDate' | 'endDate' | 'title'>;
const kes = (n: number) => `KES ${n.toLocaleString()}`;
/** 16:30 -> 4:30 PM, as families see it in the app. */
const clock = (t: string) => `${Number(t.slice(0, 2)) % 12 || 12}:${t.slice(3)} ${t < '12:00' ? 'AM' : 'PM'}`;
const OPEN_ACCOUNT = (a: Account) => !['closed', 'rejected', 'suspended', 'inactive'].includes(a.onboardingStatus);

export async function loadNotify(): Promise<NotifySettings> {
  const v = validateNotify((await db.select().from(orgSettings).where(eq(orgSettings.key, 'notifications')))[0]?.value);
  return v.ok ? v.value : DEFAULT_NOTIFY;
}

// ---------------------------------------------------------------- who is expected at training
/** Every confirmed place between two dates, closures ignored. Swimmers who said they cannot come are left out. */
async function expected(q: Q, from: string, to: string) {
  const held = await q.select({ b: opsSlotBookings, s: opsSlots, sw: crmSwimmers }).from(opsSlotBookings)
    .innerJoin(opsSlots, eq(opsSlots.id, opsSlotBookings.slotId)).innerJoin(crmSwimmers, eq(crmSwimmers.id, opsSlotBookings.swimmerId))
    .where(and(eq(opsSlotBookings.status, 'booked'), eq(opsSlotBookings.confirmation, 'confirmed'), eq(opsSlots.status, 'active')));
  const plans = await q.select().from(billingSubscriptions).where(and(eq(billingSubscriptions.status, 'active'), lte(billingSubscriptions.startDate, to), gte(billingSubscriptions.endDate, from)));
  const away = await q.select().from(opsAbsences).where(and(eq(opsAbsences.status, 'active'), gte(opsAbsences.sessionDate, from), lte(opsAbsences.sessionDate, to)));
  const extra = await q.select({ r: opsRolloverBookings, s: opsSlots, sw: crmSwimmers }).from(opsRolloverBookings)
    .innerJoin(opsSlots, eq(opsSlots.id, opsRolloverBookings.slotId)).innerJoin(crmSwimmers, eq(crmSwimmers.id, opsRolloverBookings.swimmerId))
    .where(and(eq(opsRolloverBookings.status, 'active'), eq(opsSlots.status, 'active'), gte(opsRolloverBookings.sessionDate, from), lte(opsRolloverBookings.sessionDate, to)));
  return [
    ...held.flatMap(({ b, s, sw }) => slotOccurrences(s, b.startsOn && b.startsOn > from ? b.startsOn : from, b.endsOn && b.endsOn < to ? b.endsOn : to)
      .filter((o) => s.kind !== 'regular' || plans.some((p) => p.swimmerId === sw.id && p.startDate <= o.date && o.date <= p.endDate))
      .filter((o) => !away.some((a) => a.swimmerId === sw.id && a.slotId === s.id && a.sessionDate === o.date))
      .map((o) => ({ accountId: sw.accountId, swimmerId: sw.id, name: sw.firstName, slot: s, date: o.date, planned: s.kind === 'regular' }))),
    ...extra.map(({ r, s, sw }) => ({ accountId: sw.accountId, swimmerId: sw.id, name: sw.firstName, slot: s, date: r.sessionDate, planned: false })),
  ].sort((x, y) => x.date.localeCompare(y.date) || x.slot.startTime.localeCompare(y.slot.startTime));
}
const covers = (c: Closure, branchId: number, date: string) => c.kind === 'closure' && c.status === 'active' && (c.branchId === null || c.branchId === branchId) && c.startDate <= date && date <= c.endDate;
const group = <T,>(list: T[], by: (x: T) => number) => { const m = new Map<number, T[]>(); for (const x of list) m.set(by(x), [...(m.get(by(x)) ?? []), x]); return m; };

/** Pool closed, reopened or moved to other days: the families with training then hear straight away. */
export async function tellClosure(tx: Tx, before: Closure | null, after: Closure, by: string) {
  const today = todayInNairobi(), now = nowInNairobi();
  const spans = [before, after].filter((c): c is Closure => c !== null && c.kind === 'closure' && c.endDate >= today);
  if (spans.length === 0) return;
  const from = spans.map((c) => c.startDate).sort()[0]!, to = spans.map((c) => c.endDate).sort().pop()!;
  const others = (await tx.select().from(opsCalendarEvents).where(and(eq(opsCalendarEvents.kind, 'closure'), eq(opsCalendarEvents.status, 'active')))).filter((c) => c.id !== after.id);
  const all = (await expected(tx, from < today ? today : from, to)).filter((x) => (x.date > today || x.slot.startTime > now) && !others.some((c) => covers(c, x.slot.branchId, x.date)));
  const is = (c: Closure | null, x: (typeof all)[number]) => c !== null && covers(c, x.slot.branchId, x.date);
  for (const [list, subject, end] of [
    [all.filter((x) => is(after, x) && !is(before, x)), 'Training cancelled', `Reason: ${after.title}.`],
    [all.filter((x) => is(before, x) && !is(after, x)), 'Training is back on', 'See you at the pool.'],
  ] as const) {
    for (const [accountId, mine] of group([...list], (x) => x.accountId)) {
      const a = (await tx.select().from(crmAccounts).where(eq(crmAccounts.id, accountId)))[0]!;
      if (OPEN_ACCOUNT(a)) await notifyFamily(tx, a, subject, `${mine.map((x) => `${x.name}: ${dateLabel(x.date)}, ${clock(x.slot.startTime)} to ${clock(x.slot.endTime)}`).join('\n')}\n${end}`, by, '/parent/calendar');
    }
  }
}

// ---------------------------------------------------------------- scheduled reminders
/** Sends a reminder unless every key was already used. Two servers can run this at once: the keys decide. */
async function once(a: Account, keys: string[], make: (fresh: Set<string>) => [subject: string, message: string, link: string]) {
  return db.transaction(async (tx) => {
    const fresh = await tx.insert(commsRemindersSent).values(keys.map((key) => ({ key }))).onConflictDoNothing().returning();
    if (fresh.length === 0) return 0;
    const [subject, message, link] = make(new Set(fresh.map((x) => x.key)));
    await notifyFamily(tx, a, subject, message, 'system', link);
    return 1;
  });
}

/** Runs every few minutes. Each reminder goes out once, at its time, or later the same day if the server was down. */
export async function runReminders(now = nowInNairobi()): Promise<number> {
  const s = await loadNotify();
  const today = todayInNairobi(), tomorrow = addDays(today, 1);
  const accounts = new Map((await db.select().from(crmAccounts)).filter(OPEN_ACCOUNT).map((a) => [a.id, a]));
  const venues = new Map((await db.select().from(coreBranches)).map((b) => [b.id, b.name]));
  let sent = 0;

  if (isTime(s, 'training', now)) {
    const closures = await db.select().from(opsCalendarEvents).where(and(eq(opsCalendarEvents.kind, 'closure'), eq(opsCalendarEvents.status, 'active')));
    const list = (await expected(db, tomorrow, tomorrow)).filter((x) => accounts.has(x.accountId) && !closures.some((c) => covers(c, x.slot.branchId, x.date)));
    const st = await loadStanding(db, [...new Set(list.map((x) => x.swimmerId))]);
    // A session that is not paid for is not active yet. The payment reminders deal with that.
    for (const [id, mine] of group(list.filter((x) => !x.planned || st.problem(x.swimmerId, x.date) === null), (x) => x.accountId)) {
      sent += await once(accounts.get(id)!, [`training:${tomorrow}:${id}`], () => ['Training tomorrow', `${mine.map((x) => `${x.name}: ${clock(x.slot.startTime)} to ${clock(x.slot.endTime)}, ${venues.get(x.slot.branchId) ?? ''}`).join('\n')}\nCan't come? Tell us in the app today.`, '/parent/training']);
    }
  }
  if (isTime(s, 'event', now)) {
    const rows = await db.select({ r: eventsRegistrations, e: eventsGalas }).from(eventsRegistrations).innerJoin(eventsGalas, eq(eventsGalas.id, eventsRegistrations.eventId)).where(and(eq(eventsGalas.active, true), lte(eventsGalas.eventDate, tomorrow)));
    // Once for each run of days, so a five-day camp is not announced five times.
    const starts = rows.filter(({ r, e }) => accounts.has(r.accountId) && (r.datesJson.length ? r.datesJson.includes(tomorrow) && !r.datesJson.includes(today) : e.eventDate === tomorrow));
    for (const [eventId, regs] of group(starts, (x) => x.e.id)) for (const [id, mine] of group(regs, (x) => x.r.accountId)) {
      const e = mine[0]!.e;
      const time = mine.map(({ r }) => e.sessionsJson.find((x) => x.name === r.sessionName)).find(Boolean);
      sent += await once(accounts.get(id)!, [`event:${eventId}:${tomorrow}:${id}`], () => [`Tomorrow: ${e.title}`, `${mine.map((x) => x.r.swimmerName).join(', ')}${time ? `, ${clock(time.startTime)} to ${clock(time.endTime)}` : ''}.${e.venue ? `\nVenue: ${e.venue}.` : ''}${e.transportNotes ? `\nTransport: ${e.transportNotes}` : ''}\nOpen the app for all the details.`, '/parent/events']);
    }
  }
  if (isTime(s, 'assessment', now)) {
    const rows = await db.select({ t: academyAssessments, sw: crmSwimmers }).from(academyAssessments).innerJoin(crmSwimmers, eq(crmSwimmers.id, academyAssessments.swimmerId)).where(eq(academyAssessments.status, 'scheduled'));
    for (const { t, sw } of rows) if (t.scheduledFor.startsWith(tomorrow) && accounts.has(sw.accountId)) {
      sent += await once(accounts.get(sw.accountId)!, [`assessment:${t.id}:${t.scheduledFor}`], () => [`${sw.firstName}'s assessment is tomorrow`, `${clock(t.scheduledFor.slice(11))} at ${venues.get(t.branchId) ?? ''}.`, '/parent/calendar']);
    }
  }

  const [payment, deposit] = [isTime(s, 'payment', now), isTime(s, 'deposit', now)];
  const rules = await loadBillingRules();
  if (payment || deposit) {
    const invoices = (await db.select().from(billingInvoices)).filter((i) => isLive(i) && owedOn(i) > 0 && accounts.has(i.accountId));
    const credit = await creditFor([...new Set(invoices.map((i) => i.accountId))]);
    // A payment Orion has not checked yet: the family has done their part.
    const checking = new Set((await db.select({ id: billingPaymentSubmissions.accountId }).from(billingPaymentSubmissions).where(eq(billingPaymentSubmissions.status, 'pending'))).map((x) => x.id));
    for (const [id, mine] of group(invoices, (i) => i.accountId)) {
      const { balanceKes } = balanceOf(mine, credit.get(id) ?? 0);
      if (balanceKes === 0 || checking.has(id)) continue;
      const a = accounts.get(id)!;
      const short = (i: (typeof mine)[number]) => i.planJson ? Math.max(0, depositOf(i.amountKes, rules.depositPercent) - i.paidKes - i.waivedKes) : 0;
      if (deposit) {
        // The day after subscribing, and once more two days later.
        const due = mine.flatMap((i) => { const d = todayInNairobi(i.createdAt); return short(i) > 0 && i.dueDate >= today && d < today ? [{ i, key: `deposit:${i.id}:${addDays(d, 3) <= today ? 2 : 1}` }] : []; });
        if (due.length) sent += await once(a, due.map((x) => x.key), () => ['Deposit due', `Your deposit of ${kes(Math.min(balanceKes, due.reduce((n, x) => n + short(x.i), 0)))} is due. The rest is due by ${dateLabel(due.map((x) => x.i.dueDate).sort()[0]!)}.`, '/parent/payments']);
      }
      if (payment) {
        const now0 = mine.filter((i) => i.dueDate === today), soon = mine.filter((i) => i.dueDate > today && i.dueDate <= addDays(today, s.paymentDaysBefore));
        for (const [list, stage] of [[now0, 'today'], [soon, 'soon']] as const) if (list.length) {
          const amount = kes(Math.min(balanceKes, list.reduce((n, i) => n + owedOn(i), 0)));
          sent += await once(a, list.map((i) => `payment:${i.id}:${i.dueDate}:${stage}`), () => [stage === 'today' ? 'Payment due today' : 'Payment due soon', `${amount} is due ${stage === 'today' ? 'today' : `by ${dateLabel(list.map((i) => i.dueDate).sort()[0]!)}`}. Open Payments to pay.`, '/parent/payments']);
        }
      }
    }
  }
  if (payment) {
    // Race fees are paid outside Orion fees, so they get their own reminder.
    const rows = await db.select({ r: eventsRegistrations, e: eventsGalas }).from(eventsRegistrations).innerJoin(eventsGalas, eq(eventsGalas.id, eventsRegistrations.eventId))
      .where(and(eq(eventsGalas.active, true), eq(eventsRegistrations.paymentStatus, 'unpaid'), isNull(eventsRegistrations.invoiceId), gte(eventsGalas.eventDate, today), lte(eventsGalas.eventDate, addDays(today, s.paymentDaysBefore))));
    for (const [eventId, regs] of group(rows.filter((x) => x.r.feeKes && accounts.has(x.r.accountId)), (x) => x.e.id)) for (const [id, mine] of group(regs, (x) => x.r.accountId)) {
      sent += await once(accounts.get(id)!, [`racefees:${eventId}:${id}`], () => [`Race fees due: ${mine[0]!.e.title}`, `${kes(mine.reduce((n, x) => n + x.r.feeKes!, 0))} is due by ${dateLabel(mine[0]!.e.eventDate)}. Open the card to see where to pay and to paste your payment message.`, '/parent/events']);
    }
  }
  if (isTime(s, 'renewal', now)) {
    const subs = await db.select({ p: billingSubscriptions, sw: crmSwimmers }).from(billingSubscriptions).innerJoin(crmSwimmers, eq(crmSwimmers.id, billingSubscriptions.swimmerId)).where(and(eq(billingSubscriptions.status, 'active'), gte(billingSubscriptions.endDate, today)));
    for (const { p, sw } of subs) {
      if (p.endDate > addDays(today, rules.renewalNoticeDays) || !accounts.has(p.accountId) || subs.some((x) => x.p.swimmerId === p.swimmerId && x.p.startDate > p.endDate)) continue;
      const last = p.endDate === today;
      if (!last && p.renewalNotifiedAt) continue;
      sent += await once(accounts.get(p.accountId)!, [`renewal:${p.id}:${last ? 'last' : 'soon'}`], () => [last ? `${sw.firstName}'s plan ends today` : `Renew ${sw.firstName}'s training`, `${last ? 'Renew today' : `${sw.firstName}'s plan ends on ${dateLabel(p.endDate)}. Renew for 1 to ${rules.maxMonths} months`} to keep the same training times.`, '/parent/training']);
      if (!last) await db.update(billingSubscriptions).set({ renewalNotifiedAt: sql`now()` }).where(eq(billingSubscriptions.id, p.id));
    }
  }
  return sent;
}

// ---------------------------------------------------------------- phone alerts
/** Keys for phone alerts. Without them the inbox in the app still works. */
export const pushKey = () => (process.env['VAPID_PUBLIC_KEY'] && process.env['VAPID_PRIVATE_KEY'] ? process.env['VAPID_PUBLIC_KEY'] : null);
type Send = (device: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => Promise<unknown>;
const realSend: Send = (device, payload) => webpush.sendNotification(device, payload, {
  TTL: 12 * 3600, urgency: 'high', timeout: 10_000,
  vapidDetails: { subject: process.env['VAPID_SUBJECT'] || process.env['CLIENT_URL'] || 'mailto:admin@example.com', publicKey: process.env['VAPID_PUBLIC_KEY']!, privateKey: process.env['VAPID_PRIVATE_KEY']! },
});

async function familiesOf(accounts: Account[]): Promise<Map<number, BroadcastFamily>> {
  if (accounts.length === 0) return new Map();
  const swimmers = await db.select({ a: crmSwimmers.accountId, g: crmSwimmers.currentGroupId }).from(crmSwimmers).where(inArray(crmSwimmers.accountId, accounts.map((a) => a.id)));
  const programmes = await db.select().from(academyProgrammes);
  return new Map(accounts.map((a) => [a.id, { accountId: a.id, branchId: a.branchId, programmeName: programmes.find((p) => p.id === a.preferredProgrammeId)?.name ?? '', groupIds: swimmers.filter((x) => x.a === a.id && x.g !== null).map((x) => x.g!) }]));
}

/** Sends every new notice, automatic or written by staff, to the phones of the families it is for. Each notice is claimed first, so it is never sent twice. */
export async function pushNotices(send: Send = realSend): Promise<number> {
  const notices = await db.update(commsBroadcasts).set({ pushedAt: sql`now()` })
    .where(inArray(commsBroadcasts.id, sql`(select id from comms_broadcasts where pushed_at is null and created_at > now() - interval '2 hours' order by id limit 100 for update skip locked)`)).returning();
  if (notices.length === 0) return 0;
  // Both parents' phones.
  const devices = await db.select({ d: commsPushDevices, a: crmAccounts }).from(commsPushDevices).innerJoin(crmAccounts, sql`${crmAccounts.ownerUserId} = ${commsPushDevices.userId} or ${crmAccounts.id} = (select account_id from crm_account_guardians where user_id = ${commsPushDevices.userId})`);
  const families = await familiesOf([...new Map(devices.map((x) => [x.a.id, x.a])).values()]);
  const jobs = notices.sort((x, y) => x.id - y.id).flatMap((n) => devices.filter((x) => OPEN_ACCOUNT(x.a) && broadcastReaches(n, families.get(x.a.id)!)).map((x) => ({ n, d: x.d })));
  let ok = 0;
  for (let i = 0; i < jobs.length; i += 20) await Promise.all(jobs.slice(i, i + 20).map(async ({ n, d }) => {
    const body = n.message.length > 300 ? `${n.message.slice(0, 297)}...` : n.message;
    try {
      await send({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, JSON.stringify({ title: n.subject, body, tag: `notice-${n.id}`, url: n.link || '/parent/notifications' }));
      ok++;
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) await db.delete(commsPushDevices).where(eq(commsPushDevices.id, d.id)); // alerts were turned off on that phone
      else console.error('Phone alert failed:', status ?? (e as Error).message);
    }
  }));
  return ok;
}

export function startNotifications() {
  const loop = (name: string, run: () => Promise<unknown>, everyMs: number) => {
    let busy = false;
    const go = async () => { if (busy) return; busy = true; try { await run(); } catch (e) { console.error(`${name} failed:`, e); } finally { busy = false; } };
    void go();
    setInterval(() => void go(), everyMs).unref();
  };
  loop('Reminders', () => runReminders(), 10 * 60_000);
  if (pushKey()) loop('Phone alerts', () => pushNotices(), 20_000);
  else console.log('Phone alerts are off: set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY.');
}

export function registerNotificationRoutes(app: Express, d: Deps) {
  route(app, 'get', '/api/parent/notifications', 'Failed to load notifications.', async (req, res) => {
    const own = await d.ownAccount(req.user!.uid);
    if (!own) return res.json({ items: [], unread: 0, pushKey: null });
    const family = (await familiesOf([own.account])).get(own.account.id)!;
    const rows = await db.select().from(commsBroadcasts)
      .where(and(sql`${commsBroadcasts.createdAt} > now() - interval '60 days'`, or(ne(commsBroadcasts.targetScope, 'account'), eq(commsBroadcasts.targetId, own.account.id)))).orderBy(desc(commsBroadcasts.id)).limit(500);
    const items = rows.filter((b) => broadcastReaches(b, family)).slice(0, 100).map((b) => ({ id: b.id, subject: b.subject, message: b.message, link: b.link, createdAt: b.createdAt, unread: b.createdAt > own.account.noticesSeenAt }));
    res.json({ items, unread: items.filter((x) => x.unread).length, pushKey: pushKey() });
  });
  route(app, 'post', '/api/parent/notifications/seen', 'Failed to save.', async (req, res) => {
    const own = await d.ownAccount(req.user!.uid);
    if (own) await db.update(crmAccounts).set({ noticesSeenAt: sql`now()` }).where(eq(crmAccounts.id, own.account.id));
    res.json({ ok: true });
  });
  route(app, 'post', '/api/parent/push', 'Failed to turn on phone alerts.', async (req, res) => {
    const own = await d.ownAccount(req.user!.uid);
    if (!own) throw new HttpError(400, 'Finish your sign-up first.');
    const b = (req.body ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
    const [p256dh, auth] = [text(b.keys?.p256dh, 200), text(b.keys?.auth, 100)];
    if (!isPushEndpoint(b.endpoint) || Buffer.from(p256dh, 'base64url').length !== 65 || Buffer.from(auth, 'base64url').length !== 16) throw new HttpError(400, 'This phone cannot receive alerts.');
    const userId = own.ctx.user.id;
    // A shared phone belongs to whoever signed in last.
    await db.insert(commsPushDevices).values({ userId, endpoint: b.endpoint, p256dh, auth }).onConflictDoUpdate({ target: commsPushDevices.endpoint, set: { userId, p256dh, auth } });
    await db.delete(commsPushDevices).where(and(eq(commsPushDevices.userId, userId), sql`${commsPushDevices.id} not in (select id from comms_push_devices where user_id = ${userId} order by id desc limit 10)`));
    res.json({ ok: true });
  });
  route(app, 'post', '/api/parent/push/off', 'Failed to turn off phone alerts.', async (req, res) => {
    const own = await d.ownAccount(req.user!.uid);
    if (own) await db.delete(commsPushDevices).where(and(eq(commsPushDevices.userId, own.ctx.user.id), eq(commsPushDevices.endpoint, text((req.body as { endpoint?: unknown } | undefined)?.endpoint, 1000))));
    res.json({ ok: true });
  });

  route(app, 'get', '/api/admin/config/notifications', 'Failed to load notification settings.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res);
    if (!ctx) return;
    const [settings, rules, recent, devices] = await Promise.all([
      loadNotify(), loadBillingRules(),
      db.select().from(commsBroadcasts).where(eq(commsBroadcasts.sentByEmail, 'system')).orderBy(desc(commsBroadcasts.id)).limit(200),
      db.select({ n: sql<number>`count(distinct ${commsPushDevices.userId})::int` }).from(commsPushDevices),
    ]);
    res.json({
      settings, renewalDays: rules.renewalNoticeDays, canEdit: can(ctx.active, 'config:notifications'), pushReady: pushKey() !== null, phones: devices[0]!.n,
      recent: recent.filter((b) => ctx.scopeBranchId === null || b.branchId === ctx.scopeBranchId).slice(0, 20).map((b) => ({ id: b.id, to: b.targetLabel, subject: b.subject, createdAt: b.createdAt })),
    });
  });
  route(app, 'put', '/api/admin/config/notifications', 'Failed to save notification settings.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'config:notifications');
    if (!ctx) return;
    const v = validateNotify(req.body);
    if (!v.ok) throw new HttpError(400, v.error);
    await db.insert(orgSettings).values({ key: 'notifications', value: v.value, updatedByEmail: ctx.user.email })
      .onConflictDoUpdate({ target: orgSettings.key, set: { value: v.value, updatedByEmail: ctx.user.email, updatedAt: sql`now()` } });
    await db.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, 'NOTIFICATIONS_UPDATED', 'org_settings', 'notifications', `Morning ${v.value.morning}, evening ${v.value.evening}, payment ${v.value.paymentDaysBefore} days before, off: ${v.value.off.join(', ') || 'none'}`));
    res.json({ ok: true, settings: v.value });
  });
}
