import type { Express } from 'express';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { coreBranches, coreMemberships, coreRoleGrants, opsAuditLogs, users } from '../db/schema.ts';
import { ROLE_CAPABILITIES } from '../db/seed.ts';
import { CAPABILITIES, MATRIX_ROLES, ROLE_LABEL, effectiveCapabilities, grantProblem, isAllowed, type RoleGrants } from '../shared/authority.ts';
import { idOf, route, text, type Deps } from './deps.ts';
import { HttpError } from './money.ts';

/** Read on every request, so a permission taken away stops working at once on every server. */
export async function loadRoleGrants(): Promise<RoleGrants> {
  const out: RoleGrants = {};
  for (const r of await db.select().from(coreRoleGrants)) (out[r.role] ??= {})[r.capability] = r.granted;
  return out;
}

export function registerAuthorityRoutes(app: Express, d: Deps) {
  route(app, 'get', '/api/superadmin/authority', 'Unable to load the authority matrix.', async (req, res) => {
    if (!(await d.requireSuperadmin(req, res))) return;
    const [grants, people, branches] = await Promise.all([
      loadRoleGrants(),
      db.select({ m: coreMemberships, u: users }).from(coreMemberships).innerJoin(users, eq(users.id, coreMemberships.userId))
        .where(and(inArray(coreMemberships.role, MATRIX_ROLES), ne(users.status, 'deleted'))).orderBy(asc(users.displayName)),
      db.select().from(coreBranches),
    ]);
    res.json({
      capabilities: CAPABILITIES,
      roles: MATRIX_ROLES.map((r) => ({ role: r, label: ROLE_LABEL[r], allowed: effectiveCapabilities(r, ROLE_CAPABILITIES, grants), changed: Object.keys(grants[r] ?? {}) })),
      people: people.map(({ m, u }) => ({
        membershipId: m.id, name: u.displayName, email: u.email, role: m.role, roleLabel: ROLE_LABEL[m.role], isActive: m.isActive,
        branchName: m.branchId === null ? 'All venues' : (branches.find((b) => b.id === m.branchId)?.name ?? ''),
        allowed: effectiveCapabilities(m.role, ROLE_CAPABILITIES, grants, m.grants), exceptions: m.grants,
      })),
    });
  });

  route(app, 'put', '/api/superadmin/authority/role', 'Unable to change the permission.', async (req, res) => {
    const ctx = await d.requireSuperadmin(req, res);
    if (!ctx) return;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const role = text(b['role'], 40);
    const capability = text(b['capability'], 60);
    const granted = b['granted'] === true;
    const problem = grantProblem(role, capability, granted);
    if (problem) throw new HttpError(400, problem);
    const isDefault = isAllowed(role, capability, ROLE_CAPABILITIES, {}) === granted;
    await db.transaction(async (tx) => {
      const key = and(eq(coreRoleGrants.role, role), eq(coreRoleGrants.capability, capability));
      if (isDefault) await tx.delete(coreRoleGrants).where(key);
      else await tx.insert(coreRoleGrants).values({ role, capability, granted, updatedByEmail: ctx.user.email })
        .onConflictDoUpdate({ target: [coreRoleGrants.role, coreRoleGrants.capability], set: { granted, updatedByEmail: ctx.user.email, updatedAt: sql`now()` } });
      await tx.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, granted ? 'PERMISSION_GRANTED' : 'PERMISSION_REVOKED', 'core_role_grants', role, `${ROLE_LABEL[role]}: ${capability}`));
    });
    res.json({ ok: true });
  });

  // An exception for one person. granted: null removes the exception, so the role decides again.
  route(app, 'put', '/api/superadmin/authority/person', 'Unable to change the permission.', async (req, res) => {
    const ctx = await d.requireSuperadmin(req, res);
    if (!ctx) return;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const capability = text(b['capability'], 60);
    const granted = b['granted'] === null ? null : b['granted'] === true;
    await db.transaction(async (tx) => {
      const m = (await tx.select().from(coreMemberships).where(eq(coreMemberships.id, idOf(b['membershipId']))).for('update'))[0];
      if (!m) throw new HttpError(404, 'Person not found.');
      const problem = grantProblem(m.role, capability, granted === true);
      if (problem) throw new HttpError(400, problem);
      const { [capability]: _old, ...rest } = m.grants;
      await tx.update(coreMemberships).set({ grants: granted === null ? rest : { ...rest, [capability]: granted } }).where(eq(coreMemberships.id, m.id));
      const who = (await tx.select().from(users).where(eq(users.id, m.userId)))[0]!;
      await tx.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, granted === null ? 'PERMISSION_EXCEPTION_REMOVED' : granted ? 'PERMISSION_GRANTED' : 'PERMISSION_REVOKED', 'core_memberships', m.id, `${who.email} (${ROLE_LABEL[m.role]}): ${capability}`));
    });
    res.json({ ok: true });
  });
}
