import type { Express } from 'express';
import { and, asc, eq, ne, or, like } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { commsPreferences, coreMemberships, crmAccounts, crmSignedForms, crmSwimmers, opsAuditLogs, users } from '../db/schema.ts';
import { EMAIL_RE, emailKey } from '../shared/email.ts';
import { idOf, inScope, route, text, type Deps } from './deps.ts';
import { HttpError, type Tx } from './money.ts';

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
    res.json({
      email: owner?.email ?? f.account.guardianEmail, signedIn, disabled: owner?.status === 'disabled',
      canChange: !signedIn || f.ctx.scopeBranchId === null, link: clientUrl ? `${clientUrl}/parent` : null,
    });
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
        if (target.status !== 'active') throw new HttpError(409, 'That sign-in has been deactivated. A superadmin can restore it on the Users page.');
        for (const other of await tx.select().from(crmAccounts).where(eq(crmAccounts.ownerUserId, target.id))) {
          if (!(await isBlankAccount(tx, other))) throw new HttpError(409, `That email already has client account ${other.accountCode}.`);
          await tx.delete(commsPreferences).where(eq(commsPreferences.accountId, other.id));
          await tx.delete(crmAccounts).where(eq(crmAccounts.id, other.id));
        }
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
