import type { Express } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { academyPackages, commsBroadcasts, crmAccounts, opsAuditLogs, orgSettings, policyReads, policyVersions } from '../db/schema.ts';
import { WEEKS_PER_MONTH } from '../shared/fees.ts';
import { cleanDraft, fillFigures, policyFigures, validatePolicy, type PolicySection } from '../shared/policies.ts';
import { route, text, type Deps } from './deps.ts';
import { HttpError } from './money.ts';
import { loadContact } from './contact.ts';
import { loadBillingRules } from './plans.ts';

const DRAFT_KEY = 'policy_draft';
export const latestPolicy = async () => (await db.select().from(policyVersions).orderBy(desc(policyVersions.version)).limit(1))[0] ?? null;
/** For the family dashboard: is there a version they have not opened yet? */
export async function policyStatus(accountId: number) {
  const p = await latestPolicy();
  if (!p) return null;
  const read = (await db.select().from(policyReads).where(and(eq(policyReads.accountId, accountId), eq(policyReads.version, p.version))))[0];
  return { version: p.version, changeNote: p.changeNote, unread: !read };
}
async function liveFigures() {
  const packages = (await db.select().from(academyPackages).where(eq(academyPackages.active, true))).filter((p) => p.sessionsIncluded % WEEKS_PER_MONTH === 0);
  const prices = new Map<number, number[]>();
  for (const p of packages) prices.set(p.sessionsIncluded / WEEKS_PER_MONTH, [...(prices.get(p.sessionsIncluded / WEEKS_PER_MONTH) ?? []), p.priceKes]);
  const same = [...prices.values()].every((v) => new Set(v).size === 1);
  const f = policyFigures(await loadBillingRules(), [...prices].sort((a, b) => a[0] - b[0]).map(([sessionsPerWeek, v]) => ({ sessionsPerWeek, monthlyFeeKes: v[0]! })), (await loadContact()).phone);
  // Squads can be priced differently. Then the document points to the app instead of quoting one squad's price.
  return same && prices.size > 0 ? f : { ...f, tiers: 'the price for your squad is shown in the app' };
}

export function registerPolicyRoutes(app: Express, d: Deps) {
  route(app, 'get', '/api/parent/policies', 'Failed to load the policies.', async (req, res) => {
    const [p, own] = [await latestPolicy(), await d.ownAccount(req.user!.uid)];
    if (!p) return res.json({ policy: null });
    const read = own && (await db.select().from(policyReads).where(and(eq(policyReads.accountId, own.account.id), eq(policyReads.version, p.version))))[0];
    res.json({ policy: { version: p.version, publishedAt: p.publishedAt, changeNote: p.changeNote, sections: p.sectionsJson.map((s) => ({ ...s, body: fillFigures(s.body, p.figuresJson) })), readAt: read ? read.readAt : null, canConfirm: !!own } });
  });
  route(app, 'post', '/api/parent/policies/read', 'Failed to save.', async (req, res) => {
    const own = await d.ownAccount(req.user!.uid);
    const p = await latestPolicy();
    if (!own || !p) throw new HttpError(404, 'Nothing to confirm.');
    if ((req.body as Record<string, unknown> | undefined)?.['version'] !== p.version) throw new HttpError(409, 'The policies were just updated. Refresh to read the newest version.');
    await db.insert(policyReads).values({ accountId: own.account.id, version: p.version }).onConflictDoNothing();
    res.json({ ok: true });
  });

  route(app, 'get', '/api/admin/policies', 'Failed to load the policies.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'policies:manage');
    if (!ctx) return;
    const [versions, saved, figures] = [await db.select().from(policyVersions).orderBy(desc(policyVersions.version)), (await db.select().from(orgSettings).where(eq(orgSettings.key, DRAFT_KEY)))[0], await liveFigures()];
    const current = versions[0] ?? null;
    const draft = saved ? validatePolicy(saved.value) : null;
    res.json({
      draft: draft?.ok ? draft.value : current?.sectionsJson ?? cleanDraft(), draftSaved: !!draft?.ok, figures,
      published: current && { version: current.version, publishedAt: current.publishedAt, publishedBy: current.publishedByEmail },
      // A price in the published text is a promise to families, so it only changes when someone publishes again.
      figuresChanged: !!current && current.sectionsJson.some((s) => fillFigures(s.body, figures) !== fillFigures(s.body, current.figuresJson)),
      reads: current ? (await db.select().from(policyReads).where(eq(policyReads.version, current.version))).length : 0,
      history: versions.map((v) => ({ version: v.version, publishedAt: v.publishedAt, by: v.publishedByEmail, changeNote: v.changeNote })),
    });
  });
  const sectionsOf = (body: unknown): PolicySection[] => {
    const v = validatePolicy((body as Record<string, unknown> | undefined)?.['sections']);
    if (!v.ok) throw new HttpError(400, v.error);
    return v.value;
  };
  route(app, 'put', '/api/admin/policies/draft', 'Failed to save the draft.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'policies:manage');
    if (!ctx) return;
    const value = sectionsOf(req.body);
    await db.insert(orgSettings).values({ key: DRAFT_KEY, value }).onConflictDoUpdate({ target: orgSettings.key, set: { value } });
    await db.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, 'POLICY_DRAFT_SAVED', 'policy_versions', 'draft', `${value.length} sections`));
    res.json({ ok: true });
  });
  route(app, 'post', '/api/admin/policies/publish', 'Failed to publish.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'policies:manage');
    if (!ctx) return;
    const sections = sectionsOf(req.body);
    const changeNote = text((req.body as Record<string, unknown>)['changeNote'], 500);
    const prev = await latestPolicy();
    if (prev && changeNote.length < 5) throw new HttpError(400, 'Say what changed. Families see this in their notice.');
    const figures = await liveFigures();
    const version = (prev?.version ?? 0) + 1;
    const families = (await db.select({ id: crmAccounts.id, s: crmAccounts.onboardingStatus }).from(crmAccounts)).filter((a) => a.s !== 'closed' && a.s !== 'rejected').length;
    await db.transaction(async (tx) => {
      await tx.insert(policyVersions).values({ version, sectionsJson: sections, figuresJson: figures, changeNote, publishedByEmail: ctx.user.email }); // unique: two people cannot publish the same number
      await tx.delete(orgSettings).where(eq(orgSettings.key, DRAFT_KEY));
      await tx.insert(commsBroadcasts).values({
        branchId: null, targetScope: 'all', targetLabel: 'All families', channel: 'portal', templateName: 'automatic', recipientCount: families, sentByEmail: ctx.user.email,
        subject: prev ? 'Club policies updated' : 'Orion club policies', link: '/parent/policies', message: `${prev ? `What changed: ${changeNote}` : 'Our club policies are now in the app.'} Open Club policies to read them.`,
      });
      await tx.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, 'POLICY_PUBLISHED', 'policy_versions', version, changeNote || 'First version'));
    });
    res.json({ ok: true, version });
  });
}
