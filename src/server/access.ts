import type { Express } from 'express';
import { and, asc, eq, ne, or, like } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { commsPreferences, coreMemberships, crmAccountGuardians, crmAccounts, crmSignedForms, crmSwimmers, opsAuditLogs, users } from '../db/schema.ts';
import { EMAIL_RE, emailKey } from '../shared/email.ts';
import { idOf, inScope, route, text, type Deps } from './deps.ts';
import { HttpError, type Tx } from './money.ts';
import { notifyFamily } from './plans.ts';

type User = typeof users.$inferSelect;
type Account = typeof crmAccounts.$inferSelect;
export const isPending = (u: Pick<User, 'uid'>) => u.uid.startsWith('pending:');

/** The person behind an email, whichever way a Gmail address was typed. A real sign-in wins over an invitation. */
export async function findUserByEmail(q: Tx | typeof db, email: string): Promise<User | undefined> {
  const key = emailKey(email);
  const rows = await q.select().from(users).where(and(ne(users.status, 'deleted'), key.endsWith('@gmail.com') ? or(like(users.email, '%@gmail.com'), like(users.email, '%@googlemail.com')) : eq(users.email, key))).orderBy(asc(users.id));
  const same = rows.filter((u) => emailKey(u.email) === key);
  return same.find((u) => !isPending(u)) ?? same[0];
}

/** The client account a person opens: their own, or the one they were added to as second parent or guardian. */
export async function accountOf(q: Tx | typeof db, userId: number): Promise<Account | undefined> {
  return (await q.select().from(crmAccounts).where(eq(crmAccounts.ownerUserId, userId)))[0]
    ?? (await q.select({ a: crmAccounts }).from(crmAccountGuardians).innerJoin(crmAccounts, eq(crmAccounts.id, crmAccountGuardians.accountId)).where(eq(crmAccountGuardians.userId, userId)))[0]?.a;
}
/** Anyone can type someone else's email when they make a password sign-in, so only a confirmed one is given anything. */
export function mustBeConfirmed(u: Pick<User, 'uid' | 'emailVerified' | 'email'>) {
  if (!isPending(u) && !u.emailVerified) throw new HttpError(409, `${u.email} has joined but has not confirmed the email yet. Ask them to open the link we emailed, sign in again, and then try again.`);
}

/** The empty account every first sign-in creates. Nothing has been entered, so staff may fill it in or replace it. */
export async function isBlankAccount(q: Tx | typeof db, a: Account): Promise<boolean> {
  if (a.onboardingStatus !== 'draft' || a.guardianPhone !== '' || a.assistedByEmail !== '') return false;
  if ((await q.select({ id: crmSwimmers.id }).from(crmSwimmers).where(eq(crmSwimmers.accountId, a.id)).limit(1))[0]) return false;
  return !(await q.select({ id: crmSignedForms.id }).from(crmSignedForms).where(eq(crmSignedForms.accountId, a.id)).limit(1))[0];
}

export function registerAccessRoutes(app: Express, d: Deps, clientUrl: string | null) {
  async function load(req: Parameters<Parameters<typeof route>[4]>[0], res: Parameters<Parameters<typeof route>[4]>[1]) {
    const ctx = await d.requireAdmin(req, res, 'admin:client_access');
    if (!ctx) return null;
    const account = (await db.select().from(crmAccounts).where(eq(crmAccounts.id, idOf(req.params['id']))))[0];
    if (!account || !inScope(ctx, account.branchId)) throw new HttpError(404, 'Client not found.');
    if (account.onboardingStatus === 'closed') throw new HttpError(409, 'This account is closed.');
    return { ctx, account };
  }

  route(app, 'get', '/api/admin/accounts/:id/access', 'Failed to load sign-in access.', async (req, res) => {
    const f = await load(req, res);
    if (!f) return;
    const owner = f.account.ownerUserId === null ? undefined : (await db.select().from(users).where(eq(users.id, f.account.ownerUserId)))[0];
    const signedIn = !!owner && !isPending(owner);
    const second = await secondOf(db, f.account.id);
    res.json({
      second: second ? { email: second.u.email, signedIn: !isPending(second.u) } : null,
      email: owner?.email ?? f.account.guardianEmail, signedIn, disabled: owner?.status === 'disabled',
      canChange: !signedIn || f.ctx.scopeBranchId === null, link: clientUrl ? `${clientUrl}/parent` : null,
    });
  });

  /** Makes a sign-in free to open this account: it must be active, confirmed and have no client account of its own. */
  async function freeSignIn(tx: Tx, target: User) {
    if (target.status !== 'active') throw new HttpError(409, 'That sign-in has been deactivated. A superadmin can restore it on the Users page.');
    mustBeConfirmed(target);
    for (const other of await tx.select().from(crmAccounts).where(eq(crmAccounts.ownerUserId, target.id))) {
      if (!(await isBlankAccount(tx, other))) throw new HttpError(409, `That email already has client account ${other.accountCode}.`);
      await tx.delete(commsPreferences).where(eq(commsPreferences.accountId, other.id));
      await tx.delete(crmAccountGuardians).where(eq(crmAccountGuardians.accountId, other.id));
      await tx.delete(crmAccounts).where(eq(crmAccounts.id, other.id));
    }
  }
  /** Forgets an invitation nobody used, unless it is also a staff invitation. */
  async function dropInvitation(tx: Tx, u: User) {
    if (isPending(u) && !(await tx.select().from(coreMemberships).where(eq(coreMemberships.userId, u.id)))[0]) await tx.delete(users).where(eq(users.id, u.id));
  }
  const secondOf = async (q: Tx | typeof db, accountId: number) => (await q.select({ g: crmAccountGuardians, u: users }).from(crmAccountGuardians).innerJoin(users, eq(users.id, crmAccountGuardians.userId)).where(eq(crmAccountGuardians.accountId, accountId)))[0];

  /** The second parent or guardian opens the same account with their own email. */
  route(app, 'post', '/api/admin/accounts/:id/second-sign-in', 'Failed to add the second sign-in.', async (req, res) => {
    const f = await load(req, res);
    if (!f) return;
    const email = text((req.body as { email?: unknown } | undefined)?.email, 200).toLowerCase();
    if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Enter a valid email address.');
    if (emailKey(email) === emailKey(f.ctx.user.email)) throw new HttpError(403, 'You cannot give a client account to your own sign-in.');
    await db.transaction(async (tx) => {
      const account = (await tx.select().from(crmAccounts).where(eq(crmAccounts.id, f.account.id)).for('update'))[0]!;
      if (await secondOf(tx, account.id)) throw new HttpError(409, 'This account already has a second sign-in. Remove it first.');
      const found = await findUserByEmail(tx, email);
      if (found && found.id === account.ownerUserId) throw new HttpError(409, 'That email already opens this account.');
      if (found) {
        // Admins decide on client accounts, so they never share one.
        if ((await tx.select().from(coreMemberships).where(and(eq(coreMemberships.userId, found.id), eq(coreMemberships.isActive, true)))).some((m) => !['parent', 'coach'].includes(m.role))) throw new HttpError(409, 'That email belongs to an Orion admin.');
        if ((await tx.select().from(crmAccountGuardians).where(eq(crmAccountGuardians.userId, found.id)))[0]) throw new HttpError(409, 'That email is already the second sign-in on another account.');
        await freeSignIn(tx, found);
      }
      const user = found ?? (await tx.insert(users).values({ uid: `pending:${email}`, email }).returning())[0]!;
      await tx.insert(crmAccountGuardians).values({ accountId: account.id, userId: user.id, addedByEmail: f.ctx.user.email });
      await notifyFamily(tx, account, 'Second parent or guardian added', `${email} can now open this account. Not expected? Contact Orion.`, f.ctx.user.email, '/parent/contact');
      await tx.insert(opsAuditLogs).values(d.auditRow(req, f.ctx.user.email, 'CLIENT_SECOND_ACCESS_ADDED', 'crm_accounts', account.id, `${account.accountCode}: ${email}`));
    });
    res.json({ ok: true });
  });
  route(app, 'delete', '/api/admin/accounts/:id/second-sign-in', 'Failed to remove the second sign-in.', async (req, res) => {
    const f = await load(req, res);
    if (!f) return;
    await db.transaction(async (tx) => {
      const second = await secondOf(tx, f.account.id);
      if (!second) throw new HttpError(404, 'There is no second sign-in on this account.');
      await tx.delete(crmAccountGuardians).where(eq(crmAccountGuardians.id, second.g.id));
      await dropInvitation(tx, second.u);
      await tx.insert(opsAuditLogs).values(d.auditRow(req, f.ctx.user.email, 'CLIENT_SECOND_ACCESS_REMOVED', 'crm_accounts', f.account.id, `${f.account.accountCode}: ${second.u.email}`));
    });
    res.json({ ok: true });
  });

  /**
   * Gives an account to the Google account with this email. Before the client has signed in it is a
   * simple correction. Afterwards it moves a family's data to another sign-in, so it needs an
   * organisation-wide role and a reason. The previous sign-in loses the account at once.
   */
  route(app, 'put', '/api/admin/accounts/:id/access', 'Failed to change the sign-in email.', async (req, res) => {
    const f = await load(req, res);
    if (!f) return;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const email = text(b['email'], 200).toLowerCase();
    const reason = text(b['reason'], 300);
    if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Enter a valid email address.');
    if (emailKey(email) === emailKey(f.ctx.user.email)) throw new HttpError(403, 'You cannot give a client account to your own sign-in.');
    await db.transaction(async (tx) => {
      const account = (await tx.select().from(crmAccounts).where(eq(crmAccounts.id, f.account.id)).for('update'))[0]!;
      const owner = account.ownerUserId === null ? undefined : (await tx.select().from(users).where(eq(users.id, account.ownerUserId)).for('update'))[0];
      const signedIn = !!owner && !isPending(owner);
      if (owner && owner.email === email) throw new HttpError(409, 'That is already the sign-in email.');
      if (signedIn) {
        if (f.ctx.scopeBranchId !== null) throw new HttpError(403, 'The client has already signed in. A General Manager, Owner or Superadmin can change the email now.');
        if (reason.length < 5) throw new HttpError(400, 'Give a reason (at least 5 characters).');
        if (emailKey(owner.email) === emailKey(email)) throw new HttpError(409, 'That is the same Google account the client already uses.');
      }
      const found = await findUserByEmail(tx, email);
      let target = found && found.id !== owner?.id ? found : undefined;
      if (target) {
        const shared = (await tx.select().from(crmAccountGuardians).where(eq(crmAccountGuardians.userId, target.id)))[0];
        if (shared && shared.accountId !== account.id) throw new HttpError(409, 'That email is the second sign-in on another account.');
        if (shared) await tx.delete(crmAccountGuardians).where(eq(crmAccountGuardians.id, shared.id)); // becomes the main sign-in
        await freeSignIn(tx, target);
      }
      const ownerHasRole = owner ? (await tx.select().from(coreMemberships).where(eq(coreMemberships.userId, owner.id)))[0] !== undefined : false;
      if (!target && owner && !signedIn && !ownerHasRole) {
        // Only an invitation: correct it. The uid check keeps this safe if the client signs in at this moment.
        target = (await tx.update(users).set({ uid: `pending:${email}`, email }).where(and(eq(users.id, owner.id), eq(users.uid, owner.uid))).returning())[0]!;
      }
      target ??= (await tx.insert(users).values({ uid: `pending:${email}`, email, displayName: account.guardianName }).returning())[0]!;
      await tx.update(crmAccounts).set({ ownerUserId: target.id, guardianEmail: email }).where(eq(crmAccounts.id, account.id));
      if (owner && owner.id !== target.id && !signedIn && !ownerHasRole) await tx.delete(users).where(eq(users.id, owner.id));
      await tx.insert(opsAuditLogs).values(d.auditRow(req, f.ctx.user.email, signedIn ? 'CLIENT_ACCESS_MOVED' : 'CLIENT_ACCESS_EMAIL_SET', 'crm_accounts', account.id, `${account.accountCode}: ${owner?.email ?? 'none'} -> ${email}${reason ? ` (${reason})` : ''}`));
    });
    res.json({ ok: true });
  });
}
