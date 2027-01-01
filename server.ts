import fs from 'node:fs';
import { PATHWAY_SQUADS, squadForProgramme } from './src/shared/pathway.ts';
import { WEEKS_PER_MONTH } from './src/shared/fees.ts';
import 'dotenv/config';
import express, { type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { createHash } from 'crypto';
import { asc, desc, eq, and, gte, inArray, isNull, ne, sql, or } from 'drizzle-orm';
import { db } from './src/db/index.ts';
import {
  academyAssessments,
  academyPackages,
  academyProgrammes,
  billingInvoices,
  billingPaymentChannels,
  billingPaymentSubmissions,
  billingPriceOverrides,
  commerceOrders,
  type KitWish,
  commerceProducts,
  commsBroadcasts,
  commsPreferences,
  coreBranches,
  coreMemberships,
  crmAccountGuardians,
  crmAccounts,
  crmConsents,
  crmSignedForms,
  crmSwimmerMedicalInfo,
  crmSwimmers,
  darajaStaging,
  eventsGalas,
  eventsDeclines,
  eventsRegistrations,
  opsAttendanceLog,
  opsRolloverBookings,
  opsAuditLogs,
  opsCalendarEvents,
  opsSlotBookings,
  opsSlots,
  trainingAttendance,
  trainingGroups,
  trainingSessions,
  users,
  orgSettings,
  billingVenueRates,
  billingSubscriptions,
  billingWaivers,
  type OrderLineItem,
} from './src/db/schema.ts';
import {
  validateFeeTiers,
  validateSettings,
  validateVenue,
  validatePoolCharge,
  validateProduct,
} from './src/shared/config.ts';
import { PRIVATE_PATH_RE, buildRobotsTxt, buildSitemap, cleanBaseUrl, renderIndexHtml, type SeoBranch } from './src/shared/seo.ts';
import { bootstrapUserAccount, freeAccountCode, ensureSeeded, ROLE_CAPABILITIES } from './src/db/seed.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { CHANNEL_TYPES, validatePaymentChannel } from './src/shared/paymentChannel.ts';
import { familyOrder, joiningTees, orderAccountKit, readKit, registerShopRoutes, saveKit } from './src/server/shop.ts';
import { dayChanges, loadStanding, planDues, registerTrainingRoutes } from './src/server/training.ts';
import { registerPoolFeeRoutes } from './src/server/poolFees.ts';
import { registerContactRoutes } from './src/server/contact.ts';
import { registerInsightRoutes } from './src/server/insights.ts';
import { pushKey, registerNotificationRoutes, startNotifications, tellClosure } from './src/server/notifications.ts';
import { policyStatus, registerPolicyRoutes } from './src/server/policies.ts';
import {
  ATTENDANCE_STATUSES,
  BOOKABLE_ACCOUNT_STATUSES,
  addDays,
  attendanceWindowError,
  bookingOutcome,
  DAY_NAMES,
  dayOfWeekOf,
  findSlotConflicts,
  isValidDate,
  swimmerClash,
  todayInNairobi,
  validateSlotInput,
  type SlotShape,
} from './src/shared/slots.ts';
import {
  APPROVED_ACCOUNT_STATUSES, RELATIONSHIPS, broadcastReaches, isApprovedAccount, isEmail, isPhone, isPlaced,
  medicalFromSwimmer, onboardingStage, overrideAppliesTo, validateMedical, validateSwimmer,
  type BroadcastFamily, type SwimmerInput,
} from './src/shared/onboarding.ts';
import { HAND_KINDS, buildFeed, clampRange, validateCalendarEvent, type CalendarEventInput, type FeedAssessmentRow, type FeedBooking } from './src/shared/calendar.ts';
import {
  FORM_TEMPLATES,
  ageOn,
  buildPrefill,
  canonicalJson,
  isVisible,
  validateFormData,
  type FormType,
} from './src/shared/formTemplates.ts';

import { lastDayOf, monthCharge } from './src/shared/billing.ts';
import { approvesOwnWork, effectiveCapabilities } from './src/shared/authority.ts';
import { can, type Deps } from './src/server/deps.ts';
import { HttpError, allocate, applyCredit, applyPayment, balanceOf, creditFor, isLive, raiseInvoice, newNumber, undoPayment, type Tx } from './src/server/money.ts';
import { activateWishes, coveredSwimmers, estimatePlan, describeSlot, housekeeping, loadBillingRules, notifyFamily, readPlanInput, releaseBooking, type PlanInput } from './src/server/plans.ts';
import { registerPlanRoutes } from './src/server/planRoutes.ts';
import { registerMoneyRoutes } from './src/server/moneyRoutes.ts';
import { loadRoleGrants, registerAuthorityRoutes } from './src/server/authorityRoutes.ts';
import { accountOf, findUserByEmail, isBlankAccount, mustBeConfirmed, registerAccessRoutes } from './src/server/access.ts';
import { deactivateInactive, registerActivityGate, registerLifecycleRoutes } from './src/server/lifecycle.ts';
import { emailKey } from './src/shared/email.ts';
import { registerMediaRoutes } from './src/server/mediaRoutes.ts';
import { publicEvents, registerEventRoutes, selectedFor, withGalaPay } from './src/server/eventRoutes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PRIVILEGED_ROLES = new Set([
  'superadmin',
  'owner',
  'general_manager',
  'branch_finance_admin',
]);
const STAFF_ROLES = new Set([
  'superadmin',
  'coach',
  'owner',
  'general_manager',
  'branch_finance_admin',
]);

const IS_PROD = process.env['NODE_ENV'] === 'production';
// Development-only escape hatch. Never honoured in production.
const MFA_DEV_BYPASS = !IS_PROD && process.env['MFA_DEV_BYPASS'] === 'true';
const ORG_WIDE_ROLES = new Set(['superadmin', 'owner', 'general_manager']);


// MFA is proven by the identity provider (Firebase multi-factor sign-in), never by a posted code.
function mfaSatisfied(
  token: NonNullable<AuthRequest['user']> | undefined,
  mfaVerifiedAt: Date | null,
): boolean {
  if (token?.firebase?.sign_in_second_factor) return true;
  return MFA_DEV_BYPASS && isMfaValid(mfaVerifiedAt);
}

function isMfaValid(mfaVerifiedAt: Date | null): boolean {
  if (!mfaVerifiedAt) return false;
  const twelveHoursMs = 12 * 60 * 60 * 1000;
  return Date.now() - new Date(mfaVerifiedAt).getTime() < twelveHoursMs;
}

async function getUserContext(uid: string) {
  const userRows = await db.select().from(users).where(eq(users.uid, uid));
  const user = userRows[0];
  if (!user) return null;
  const [rows, grants] = await Promise.all([
    db.select().from(coreMemberships).where(and(eq(coreMemberships.userId, user.id), eq(coreMemberships.isActive, true))),
    loadRoleGrants(),
  ]);
  // What each role may do right now: defaults, then the authority matrix, then personal exceptions.
  const memberships = rows.map((m) => ({ ...m, caps: effectiveCapabilities(m.role, ROLE_CAPABILITIES, grants, m.grants) }));
  return { user, memberships };
}

const BILLABLE_STATUSES = APPROVED_ACCOUNT_STATUSES;

const DEFAULT_ORG_SETTINGS = { recommendedSessionsPerWeek: 3 };
async function loadOrgSettings(): Promise<{ recommendedSessionsPerWeek: number }> {
  const rows = await db.select().from(orgSettings).where(eq(orgSettings.key, 'training'));
  const v = rows[0]?.value as { recommendedSessionsPerWeek?: unknown } | undefined;
  const n = v?.recommendedSessionsPerWeek;
  return { recommendedSessionsPerWeek: typeof n === 'number' && Number.isInteger(n) ? n : DEFAULT_ORG_SETTINGS.recommendedSessionsPerWeek };
}

const BILLING_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;


function sendSafeError(res: Response, status: number, message: string, err?: unknown) {
  if (err) {
    console.error(`[API Error ${status}] ${message}:`, err);
  }
  res.status(status).json({ error: message });
}

// ---------------------------------------------------------------------------
// Two surfaces, one system. STAFF_HOSTS (comma separated hostnames) lists the in-house staff
// hostname(s). Every other host is the client surface, where staff pages and staff APIs do not
// exist (404). With STAFF_HOSTS unset the server runs "combined" (local development).
// The Host header is used as sent by the reverse proxy; this narrows the exposed surface, it is
// NOT a substitute for authentication, which every staff route still enforces.
// ---------------------------------------------------------------------------
const STAFF_HOSTS = new Set(
  (process.env['STAFF_HOSTS'] ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
);
const APP_ORIGINS = new Set((process.env['APP_ORIGINS'] ?? '').split(',').map((o) => o.trim()).filter((o) => o && o !== '*'));
// One-admin academies may opt in to deciding their own/assisted accounts and channel changes. Always audited.
const ALLOW_SINGLE_ADMIN_APPROVAL = process.env['ALLOW_SINGLE_ADMIN_APPROVAL'] === 'true';
const selfApprovalOk = (active: { role: string }) => approvesOwnWork(active.role) || ALLOW_SINGLE_ADMIN_APPROVAL;
type Surface = 'client' | 'staff' | 'combined';
function surfaceOf(req: { headers: { host?: string } }): Surface {
  if (STAFF_HOSTS.size === 0) return 'combined';
  const host = (req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '');
  return STAFF_HOSTS.has(host) ? 'staff' : 'client';
}
const STAFF_API_RE = /^\/api\/(staff|admin|superadmin|coach)(\/|$)/;
const STAFF_PAGE_RE = /^\/(staff|admin|superadmin|coach)(\/|$)/;

/**
 * Every squad runs at every active venue. Self-heals databases created before that rule:
 * any venue missing a squad gets it, with the fee tiers copied from an existing venue. Idempotent.
 */
async function ensureAllSquads(): Promise<void> {
  await ensureSeeded();
  const [branches, progs, pkgs] = await Promise.all([
    db.select().from(coreBranches).where(eq(coreBranches.active, true)),
    db.select().from(academyProgrammes).orderBy(asc(academyProgrammes.id)),
    db.select().from(academyPackages).where(eq(academyPackages.active, true)),
  ]);
  for (const sq of PATHWAY_SQUADS) {
    const tpl = progs.find((p) => squadForProgramme(p.name)?.key === sq.key);
    for (const b of branches) {
      if (progs.some((p) => p.branchId === b.id && squadForProgramme(p.name)?.key === sq.key)) continue;
      const row = (await db.insert(academyProgrammes).values({
        branchId: b.id, name: sq.programmeName, level: tpl?.level ?? sq.name, ageRange: tpl?.ageRange ?? '',
        description: tpl?.description ?? sq.focus, monthlyFeeKes: tpl?.monthlyFeeKes ?? 0, sessionsPerWeek: tpl?.sessionsPerWeek ?? 3,
      }).returning())[0]!;
      for (const k of tpl ? pkgs.filter((x) => x.programmeId === tpl.id) : []) {
        await db.insert(academyPackages).values({ programmeId: row.id, name: k.name, billingCycle: k.billingCycle, priceKes: k.priceKes, sessionsIncluded: k.sessionsIncluded, active: true });
      }
    }
  }
}

// Absolute URLs for canonical/sitemap come only from CLIENT_URL, never from the Host header.
const SEO_BASE = cleanBaseUrl(process.env['CLIENT_URL']);
let seoBranchCache: { at: number; rows: SeoBranch[] } | null = null;
async function seoBranches(): Promise<SeoBranch[]> {
  if (seoBranchCache && Date.now() - seoBranchCache.at < 5 * 60_000) return seoBranchCache.rows;
  try {
    const rows = (await db.select({ name: coreBranches.name, location: coreBranches.location }).from(coreBranches).where(eq(coreBranches.active, true)).orderBy(asc(coreBranches.id)));
    seoBranchCache = { at: Date.now(), rows };
    return rows;
  } catch {
    return seoBranchCache?.rows ?? [];
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  if (IS_PROD && STAFF_HOSTS.size === 0) {
    console.warn('[security] STAFF_HOSTS is not set: staff pages are reachable on every hostname. Set STAFF_HOSTS to isolate the in-house portal.');
  }
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (IS_PROD) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    const surface = surfaceOf(req);
    if (surface === 'client' && (STAFF_API_RE.test(req.path) || STAFF_PAGE_RE.test(req.path))) {
      if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found.' });
      return res.status(404).type('text/plain').send('Not found');
    }
    if (surface === 'staff' && req.method === 'GET' && req.path === '/') return res.redirect(302, '/staff');
    next();
  });
  // Native app shells (Capacitor) load from their own origin. Only exact origins listed in APP_ORIGINS
  // may call the client API. Auth is a bearer token, so no cookies or credentials are ever allowed.
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && APP_ORIGINS.has(origin) && req.path.startsWith('/api/') && !STAFF_API_RE.test(req.path)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type');
        res.setHeader('Access-Control-Max-Age', '600');
        return res.status(204).end();
      }
    }
    next();
  });
  app.use((req, res, next) => {
    if (PRIVATE_PATH_RE.test(req.path) || surfaceOf(req) === 'staff') {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    }
    next();
  });
  app.use(express.json({ limit: '2mb' }));
  registerActivityGate(app);

  app.get('/api/public/surface', (req, res) => {
    const surface = surfaceOf(req);
    res.json({ surface, clientUrl: surface === 'client' ? null : (process.env['CLIENT_URL'] ?? null) });
  });

  // Public catalog (no auth required)
  app.get('/api/public/catalog', async (_req, res) => {
    try {
      await ensureSeeded();
      const [branches, programmes, packages, products, slots, settings] = await Promise.all([
        db.select().from(coreBranches).where(eq(coreBranches.active, true)).orderBy(asc(coreBranches.id)),
        db.select().from(academyProgrammes).orderBy(asc(academyProgrammes.id)),
        db.select().from(academyPackages).where(eq(academyPackages.active, true)).orderBy(asc(academyPackages.id)),
        db.select().from(commerceProducts).where(eq(commerceProducts.active, true)).orderBy(asc(commerceProducts.id)),
        db.select().from(opsSlots).where(and(eq(opsSlots.status, 'active'), eq(opsSlots.kind, 'regular'))),
        loadOrgSettings(),
      ]);
      const live = new Set(branches.map((b) => b.id));
      const today = todayInNairobi();
      // Public schedule: only the facts a visitor needs (no lanes, coaches or capacity).
      const schedule = slots
        .filter((x) => live.has(x.branchId) && x.effectiveFrom <= addDays(today, 60) && (!x.effectiveTo || x.effectiveTo >= today))
        .map((x) => ({ id: x.id, branchId: x.branchId, programmeId: x.programmeId, title: x.title, dayOfWeek: x.dayOfWeek, startTime: x.startTime, endTime: x.endTime }));
      res.json({
        branches,
        programmes: programmes.filter((p) => live.has(p.branchId)),
        packages,
        products: products.map(({ variantsJson, ...p }) => ({ ...p, variantsJson: variantsJson.map((v) => ({ size: v.size })) })),
        // Only events an admin added, still active and not yet over.
        events: await publicEvents(live),
        schedule,
        settings,
      });
    } catch (err) {
      sendSafeError(res, 500, 'Unable to load academy catalog.', err);
    }
  });

  // Auth Bootstrap & Role/MFA Session Endpoints
  app.post('/api/auth/bootstrap', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? `${uid}@orionaq.ke`;
      const displayName = (req.user!.name as string | undefined) ?? email.split('@')[0] ?? 'Member';
      const data = await bootstrapUserAccount(
        uid,
        email,
        displayName,
        req.user!.email_verified === true,
      );
      const mine = await accountOf(db, data.user.id);
      const activeMembership = data.memberships.find((m) => m.isActive) ?? data.memberships[0];
      const activeRole = activeMembership?.role ?? 'parent';
      res.json({
        user: {
          id: data.user.id,
          uid: data.user.uid,
          email: data.user.email,
          displayName: data.user.displayName,
          mfaVerified: mfaSatisfied(req.user, data.user.mfaVerifiedAt),
        },
        emailVerified: data.user.emailVerified,
        // Set when the family's account is inactive: the app shows that and nothing else.
        inactive: mine?.onboardingStatus === 'inactive' ? { requestedOn: mine.activationRequestedAt ? todayInNairobi(mine.activationRequestedAt) : null } : null,
        activeRole,
        activeBranchId: activeMembership?.branchId ?? data.branches[0]?.id ?? 1,
        capabilities: effectiveCapabilities(activeRole, ROLE_CAPABILITIES, await loadRoleGrants(), activeMembership?.grants),
        memberships: data.memberships,
        branches: data.branches,
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'EMAIL_NOT_VERIFIED') {
        return res.status(403).json({ error: 'Confirm your email first.', code: 'EMAIL_NOT_VERIFIED' });
      }
      sendSafeError(res, 500, 'Unable to initialize user session.', err);
    }
  });

  async function resolveValidBranchId(
    requested: unknown,
    allowNull: boolean,
  ): Promise<number | null> {
    const branches = await db.select().from(coreBranches).orderBy(asc(coreBranches.id));
    if (allowNull && (requested === 0 || requested === null)) {
      return null;
    }
    const num = Number(requested);
    if (Number.isInteger(num) && num > 0) {
      const found = branches.find((b) => b.id === num);
      if (found) return found.id;
    }
    return branches[0]?.id ?? null;
  }

  app.post('/api/auth/switch-role', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { role } = req.body as { role?: string };
      if (surfaceOf(req) === 'client' && role !== 'parent') {
        return sendSafeError(res, 404, 'Not found.');
      }
      if (!role || !ROLE_CAPABILITIES[role]) {
        return sendSafeError(res, 400, 'Invalid portal role requested.');
      }
      const ctx = await getUserContext(req.user!.uid);
      if (!ctx) return sendSafeError(res, 404, 'User session not found.');

      // A user may only switch between memberships that were granted to them.
      const owned = await db
        .select()
        .from(coreMemberships)
        .where(and(eq(coreMemberships.userId, ctx.user.id), eq(coreMemberships.role, role)));
      const target = owned[0];
      if (!target) {
        await db.insert(opsAuditLogs).values({
          actorUid: req.user!.uid,
          actorEmail: ctx.user.email,
          action: 'ROLE_SWITCH_DENIED',
          targetType: 'core_memberships',
          targetId: role,
          details: `Denied attempt to switch to ungranted role ${role}`,
        });
        return sendSafeError(res, 403, 'You have not been granted that role.');
      }
      await db.update(coreMemberships).set({ isActive: false }).where(eq(coreMemberships.userId, ctx.user.id));
      await db.update(coreMemberships).set({ isActive: true }).where(eq(coreMemberships.id, target.id));
      await db.insert(opsAuditLogs).values({
        actorUid: req.user!.uid,
        actorEmail: ctx.user.email,
        action: 'ROLE_SWITCH',
        targetType: 'core_memberships',
        targetId: role,
        details: `Switched active role to ${role} at branch ${target.branchId ?? 'ALL'}`,
      });
      res.json({
        activeRole: role,
        activeBranchId: target.branchId ?? 0,
        capabilities: effectiveCapabilities(role, ROLE_CAPABILITIES, await loadRoleGrants(), target.grants),
        mfaRequired: PRIVILEGED_ROLES.has(role),
        mfaVerified: mfaSatisfied(req.user, ctx.user.mfaVerifiedAt),
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to switch portal role.', err);
    }
  });

  app.post('/api/auth/mfa/verify', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!MFA_DEV_BYPASS) {
        return sendSafeError(res, 403, 'MFA is enforced by the identity provider. Sign in with your enrolled second factor.');
      }
      const { code } = req.body as { code?: string };
      const cleaned = (code ?? '').trim();
      if (!/^\d{6}$/.test(cleaned)) {
        return sendSafeError(res, 400, 'Please enter a valid 6-digit verification code.');
      }
      // DEVELOPMENT ONLY (MFA_DEV_BYPASS=true and NODE_ENV!=production).
      const now = new Date();
      await db.update(users).set({ mfaVerifiedAt: now }).where(eq(users.uid, req.user!.uid));
      await db.insert(opsAuditLogs).values({
        actorUid: req.user!.uid,
        actorEmail: req.user!.email ?? '',
        action: 'MFA_VERIFIED',
        targetType: 'users',
        targetId: req.user!.uid,
        details: 'Completed mandatory staff MFA challenge',
      });
      res.json({ mfaVerified: true, verifiedAt: now.toISOString() });
    } catch (err) {
      sendSafeError(res, 500, 'MFA verification failed.', err);
    }
  });

  // ==================== PARENT PORTAL ROUTES ====================
  // Pool charges are shown only to signed-in families (sign-up and statements), never on the public site.
  // They are paid to the venue and are not part of any Orion invoice total.
  app.get('/api/parent/pool-charges', requireAuth, async (_req: AuthRequest, res) => {
    try {
      const [branches, rates] = await Promise.all([
        db.select().from(coreBranches).where(eq(coreBranches.active, true)),
        db.select().from(billingVenueRates).where(eq(billingVenueRates.active, true)).orderBy(asc(billingVenueRates.id)),
      ]);
      const live = new Set(branches.map((b) => b.id));
      res.json({
        poolCharges: rates.filter((r) => live.has(r.branchId)).map((r) => ({ id: r.id, branchId: r.branchId, name: r.name, amountKes: r.amountKes, basis: r.basis, note: r.note })),
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load pool charges.', err);
    }
  });

  app.get('/api/parent/overview', requireAuth, async (req: AuthRequest, res) => {
    try {
      await ensureSeeded();
      const ctx = await getUserContext(req.user!.uid);
      if (!ctx) return sendSafeError(res, 404, 'User not initialized.');

      const mineNow = await accountOf(db, ctx.user.id);
      const accounts = mineNow ? [mineNow] : [];

      const account = accounts[0] ?? null;
      if (!account) {
        return res.json({
          account: null,
          stage: 'draft',
          documents: { signed: 0, total: 0 },
          notices: [],
          attendance: [],
          discount: null,
          swimmers: [],
          consents: null,
          invoices: [],
          payments: [],
          orders: [],
          registrations: [],
          preferences: null,
          balanceKes: 0,
          creditKes: 0,
          policy: null,
          dues: null,
        });
      }

      const [
        swimmers,
        consents,
        invoices,
        payments,
        orders,
        registrations,
        prefs,
        sessions,
        groups,
        assessments,
      ] = await Promise.all([
        db.select().from(crmSwimmers).where(eq(crmSwimmers.accountId, account.id)),
        db.select().from(crmConsents).where(eq(crmConsents.accountId, account.id)).orderBy(desc(crmConsents.id)),
        db
          .select()
          .from(billingInvoices)
          .where(eq(billingInvoices.accountId, account.id))
          .orderBy(desc(billingInvoices.createdAt)),
        db
          .select()
          .from(billingPaymentSubmissions)
          .where(eq(billingPaymentSubmissions.accountId, account.id))
          .orderBy(desc(billingPaymentSubmissions.createdAt)),
        db
          .select()
          .from(commerceOrders)
          .where(eq(commerceOrders.accountId, account.id))
          .orderBy(desc(commerceOrders.createdAt)),
        db.select().from(eventsRegistrations).where(eq(eventsRegistrations.accountId, account.id)),
        db.select().from(commsPreferences).where(eq(commsPreferences.accountId, account.id)),
        db.select().from(trainingSessions).orderBy(asc(trainingSessions.id)),
        db.select().from(trainingGroups),
        db.select().from(academyAssessments),
      ]);

      const { balanceKes, creditKes } = balanceOf(invoices, (await creditFor([account.id])).get(account.id) ?? 0);

      const swimmerIds = new Set(swimmers.map((s) => s.id));
      const idList = [...swimmerIds];
      const [swimmerMedical, attendance, broadcasts, programmes, discounts, formsCtx] = await Promise.all([
        idList.length ? db.select().from(crmSwimmerMedicalInfo).where(inArray(crmSwimmerMedicalInfo.swimmerId, idList)) : Promise.resolve([]),
        idList.length
          ? db.select({ swimmerId: opsAttendanceLog.swimmerId, sessionDate: opsAttendanceLog.sessionDate, status: opsAttendanceLog.status })
              .from(opsAttendanceLog).where(inArray(opsAttendanceLog.swimmerId, idList)).orderBy(desc(opsAttendanceLog.sessionDate)).limit(60)
          : Promise.resolve([]),
        db.select().from(commsBroadcasts).where(and(gte(commsBroadcasts.createdAt, new Date(Date.now() - 60 * 86_400_000)), or(ne(commsBroadcasts.targetScope, 'account'), eq(commsBroadcasts.targetId, account.id)))).orderBy(desc(commsBroadcasts.createdAt)),
        db.select().from(academyProgrammes),
        db.select().from(billingPriceOverrides).where(and(eq(billingPriceOverrides.accountId, account.id), eq(billingPriceOverrides.status, 'approved'))),
        loadFormsContext(account.id),
      ]);
      const family: BroadcastFamily = {
        accountId: account.id,
        branchId: account.branchId,
        programmeName: programmes.find((p) => p.id === account.preferredProgrammeId)?.name ?? '',
        groupIds: swimmers.map((x) => x.currentGroupId).filter((x): x is number => x !== null),
      };
      const venues = await db.select({ id: coreBranches.id, name: coreBranches.name }).from(coreBranches);
      const month = todayInNairobi().slice(0, 7);
      const activeDiscount = discounts.find((d) => overrideAppliesTo(d, month));
      const swimmerAssessments = assessments.filter((a) => swimmerIds.has(a.swimmerId));

      res.json({
        account,
        swimmers,
        swimmerMedical,
        swimmerAssessments: swimmerAssessments.map((a) => ({ ...a, venueName: venues.find((v) => v.id === a.branchId)?.name ?? '' })),
        consents: consents[0] ?? null,
        stage: onboardingStage(account.onboardingStatus, swimmers),
        documents: { signed: formsCtx?.required.filter((x) => x.signed).length ?? 0, total: formsCtx?.required.length ?? 0 },
        // Notices an admin published for this family (see /api/admin/comms/broadcast).
        notices: broadcasts.filter((b) => broadcastReaches(b, family)).slice(0, 8).map((b) => ({ id: b.id, subject: b.subject, message: b.message, link: b.link, createdAt: b.createdAt })),
        attendance,
        // The internal reason for a discount is never sent to the family.
        discount: activeDiscount ? { percent: activeDiscount.discountPercent, until: activeDiscount.effectiveTo } : null,
        // Drafts and voids are internal until issued.
        invoices: invoices.filter(isLive),
        payments,
        orders: orders.map(familyOrder),
        policy: await policyStatus(account.id),
        pushKey: pushKey(),
        declines: swimmerIds.size ? await db.select().from(eventsDeclines).where(inArray(eventsDeclines.swimmerId, [...swimmerIds])) : [],
        registrations: await withGalaPay(registrations),
        selected: await selectedFor(idList),
        preferences: prefs[0] ?? null,
        sessions,
        groups,
        balanceKes,
        creditKes,
        dues: planDues(invoices, (await loadBillingRules()).depositPercent),
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load parent portal data.', err);
    }
  });

  /** Adds a swimmer, or refreshes the details of one already on the account (same first name + date of birth). */
  async function saveSwimmer(tx: Tx, accountId: number, sw: SwimmerInput, byEmail: string): Promise<number> {
    const existing = await tx.select().from(crmSwimmers).where(eq(crmSwimmers.accountId, accountId));
    const match = existing.find((e) => e.firstName.toLowerCase() === sw.firstName.toLowerCase() && e.dob === sw.dob);
    const base = { firstName: sw.firstName, lastName: sw.lastName, dob: sw.dob, gender: sw.gender, swimCloudUrl: sw.swimCloudUrl };
    if (!match && existing.length >= 10) throw new HttpError(400, 'An account can hold up to 10 swimmers.');
    const id = match
      ? (await tx.update(crmSwimmers).set(base).where(eq(crmSwimmers.id, match.id)).returning())[0]!.id
      : (await tx.insert(crmSwimmers).values({ accountId, ...base, enrolmentStatus: 'pending' }).returning())[0]!.id;
    const med = { ...medicalFromSwimmer(sw), updatedByEmail: byEmail, updatedAt: new Date() };
    await tx.insert(crmSwimmerMedicalInfo).values({ swimmerId: id, ...med })
      .onConflictDoUpdate({ target: crmSwimmerMedicalInfo.swimmerId, set: med });
    return id;
  }

  app.post('/api/parent/onboarding', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await getUserContext(req.user!.uid);
      if (!ctx) return sendSafeError(res, 404, 'User not initialized.');
      const b = (req.body ?? {}) as Record<string, unknown>;
      const text = (k: string, max = 120) => (typeof b[k] === 'string' ? (b[k] as string).trim().slice(0, max) : '');

      const guardianName = text('guardianName');
      const guardianPhone = text('guardianPhone', 30);
      const guardianEmail = text('guardianEmail').toLowerCase();
      const guardianRelationship = text('guardianRelationship', 40);
      const emergencyContactName = text('emergencyContactName');
      const emergencyContactPhone = text('emergencyContactPhone', 30);
      const emergencyContactRelationship = text('emergencyContactRelationship', 40);
      if (guardianName.length < 3) return sendSafeError(res, 400, 'Enter your full name.');
      if (!isPhone(guardianPhone)) return sendSafeError(res, 400, 'Enter a valid mobile number.');
      if (!isEmail(guardianEmail)) return sendSafeError(res, 400, 'Enter a valid email address.');
      if (!RELATIONSHIPS.includes(guardianRelationship)) return sendSafeError(res, 400, 'Choose your relationship to the swimmer.');
      if (emergencyContactName.length < 3 || !isPhone(emergencyContactPhone) || !RELATIONSHIPS.includes(emergencyContactRelationship)) {
        return sendSafeError(res, 400, 'Add an emergency contact: name, phone and relationship.');
      }
      if (b['safeguardingAccepted'] !== true || b['dataPrivacyAccepted'] !== true) {
        return sendSafeError(res, 400, 'The safeguarding and data privacy consents are required.');
      }
      const incoming = b['swimmers'];
      if (!Array.isArray(incoming) || incoming.length < 1 || incoming.length > 10) {
        return sendSafeError(res, 400, 'You can register between 1 and 10 swimmers at a time.');
      }
      const swimmers: Array<SwimmerInput & { programmeId: number; plan: PlanInput | null; kit: KitWish | null }> = [];
      const branch = (await db.select().from(coreBranches).where(eq(coreBranches.id, Number(b['branchId']) || 0)))[0];
      if (!branch || !branch.active) return sendSafeError(res, 400, 'Choose a branch.');
      const programme = (await db.select().from(academyProgrammes).where(eq(academyProgrammes.id, Number(b['preferredProgrammeId']) || 0)))[0];
      if (!programme || programme.branchId !== branch.id) return sendSafeError(res, 400, 'Choose a squad at your branch.');
      const squads = await db.select().from(academyProgrammes).where(eq(academyProgrammes.branchId, branch.id));
      // Each swimmer can be in a different squad. Training days are picked here, or later on the dashboard.
      for (const raw of incoming as Array<Record<string, unknown>>) {
        const v = validateSwimmer(raw);
        if (!v.ok) return sendSafeError(res, 400, v.error);
        const programmeId = Number(raw['programmeId'] ?? programme.id);
        if (!squads.some((p) => p.id === programmeId)) return sendSafeError(res, 400, `Choose a squad for ${v.value.firstName}.`);
        const plan = raw['plan'] ? readPlanInput(raw['plan']) : null;
        if (plan) await estimatePlan(branch.id, programmeId, plan);
        swimmers.push({ ...v.value, programmeId, plan, kit: await readKit(raw['kit'], v.value.firstName) });
      }
      const pkg = (await db.select().from(academyPackages).where(eq(academyPackages.id, Number(b['preferredPackageId']) || 0)))[0];
      const days = Array.isArray(b['preferredTrainingDays'])
        ? (b['preferredTrainingDays'] as unknown[]).filter((d): d is string => typeof d === 'string').map((d) => d.slice(0, 20)).slice(0, 7)
        : [];

      const existing = await accountOf(db, ctx.user.id);
      // A parent can only (re)submit while the account is a draft or staff asked for more information.
      if (existing && !['draft', 'info_requested'].includes(existing.onboardingStatus)) {
        return sendSafeError(res, 409, 'Your application has already been submitted. You can still add swimmers and update health information.');
      }

      const accountId = await db.transaction(async (tx) => {
        const details = {
          branchId: branch.id, guardianName, guardianPhone, guardianEmail, guardianRelationship,
          whatsappNumber: text('whatsappNumber', 30) || guardianPhone,
          emergencyContactName, emergencyContactPhone, emergencyContactRelationship,
          preferredProgrammeId: programme.id, preferredPackageId: pkg?.programmeId === programme.id ? pkg.id : null, preferredTrainingDays: days,
          onboardingStatus: 'pending_approval', statusReason: '', submittedAt: new Date(),
        };
        const id = existing
          ? (await tx.update(crmAccounts).set(details).where(eq(crmAccounts.id, existing.id)).returning())[0]!.id
          : (await tx.insert(crmAccounts).values({ ownerUserId: ctx.user.id, accountCode: await freeAccountCode(tx, 1100 + ctx.user.id), ...details }).returning())[0]!.id;
        for (const sw of swimmers) {
          const sid = await saveSwimmer(tx, id, sw, ctx.user.email);
          await tx.update(crmSwimmers).set({ programmeId: sw.programmeId, planWish: sw.plan && { slotIds: sw.plan.slotIds, months: sw.plan.months, startDate: sw.plan.startDate }, kitWish: sw.kit }).where(eq(crmSwimmers.id, sid));
        }
        // Photo/media stays separate from the mandatory consents.
        await tx.insert(crmConsents).values({
          accountId: id, safeguardingAccepted: true, dataPrivacyAccepted: true, photoMediaOptIn: b['photoMediaOptIn'] === true, signedByName: guardianName,
        });
        return id;
      });
      res.json({ ok: true, accountId, onboardingStatus: 'pending_approval' });
    } catch (err) {
      if (err instanceof HttpError) return sendSafeError(res, err.status, err.message);
      sendSafeError(res, 500, 'Failed to submit onboarding application.', err);
    }
  });

  // Add another swimmer at any time (new sibling), without redoing the whole sign-up.
  app.post('/api/parent/swimmers', requireAuth, async (req: AuthRequest, res) => {
    try {
      const own = await ownAccount(req.user!.uid);
      if (!own) return sendSafeError(res, 404, 'No parent account linked.');
      if (['draft', 'info_requested'].includes(own.account.onboardingStatus)) return sendSafeError(res, 409, 'Finish your sign-up first. You can add every swimmer there.');
      if (FORM_LOCKED_STATUSES.includes(own.account.onboardingStatus)) return sendSafeError(res, 409, 'This account is closed. Please contact Orion.');
      const v = validateSwimmer(req.body);
      if (!v.ok) return sendSafeError(res, 400, v.error);
      const mine = await db.select().from(crmSwimmers).where(eq(crmSwimmers.accountId, own.account.id));
      if (mine.some((e) => e.firstName.toLowerCase() === v.value.firstName.toLowerCase() && e.dob === v.value.dob)) {
        return sendSafeError(res, 409, `${v.value.firstName} is already on your account.`);
      }
      const kit = await readKit((req.body as Record<string, unknown>)['kit'], v.value.firstName);
      const id = await db.transaction(async (tx) => {
        const sid = await saveSwimmer(tx, own.account.id, v.value, own.ctx.user.email);
        await saveKit(tx, own.account, sid, kit);
        await tx.insert(opsAuditLogs).values(auditRow(req, own.ctx.user.email, 'PARENT_SWIMMER_ADDED', 'crm_swimmers', sid, `Parent added a swimmer to ${own.account.accountCode}`));
        return sid;
      });
      res.status(201).json({ ok: true, swimmerId: id });
    } catch (err) {
      if (err instanceof HttpError) return sendSafeError(res, err.status, err.message);
      sendSafeError(res, 500, 'Failed to add the swimmer.', err);
    }
  });

  /** Health details are saved in one place; the audit row records who and when, never the content. */
  async function saveMedical(req: AuthRequest, email: string, swimmerId: number, accountCode: string, body: unknown, action: string) {
    const v = validateMedical(body);
    if (!v.ok) return { error: v.error };
    const row = { ...v.value, updatedByEmail: email, updatedAt: new Date() };
    const medical = await db.transaction(async (tx) => {
      const saved = (await tx.insert(crmSwimmerMedicalInfo).values({ swimmerId, ...row })
        .onConflictDoUpdate({ target: crmSwimmerMedicalInfo.swimmerId, set: row }).returning())[0]!;
      await tx.insert(opsAuditLogs).values(auditRow(req, email, action, 'crm_swimmer_medical_info', swimmerId, `Health information updated for a swimmer on ${accountCode}`));
      return saved;
    });
    return { medical };
  }

  app.put('/api/parent/swimmers/:id/medical', requireAuth, async (req: AuthRequest, res) => {
    try {
      const own = await ownAccount(req.user!.uid);
      if (!own) return sendSafeError(res, 404, 'No parent account linked.');
      const sw = (await db.select().from(crmSwimmers).where(eq(crmSwimmers.id, Number(req.params['id']) || 0)))[0];
      if (!sw || sw.accountId !== own.account.id) return sendSafeError(res, 404, 'Swimmer not found.');
      const out = await saveMedical(req, own.ctx.user.email, sw.id, own.account.accountCode, req.body, 'PARENT_MEDICAL_UPDATED');
      if ('error' in out) return sendSafeError(res, 400, out.error!);
      res.json(out);
    } catch (err) {
      sendSafeError(res, 500, 'Failed to update health information.', err);
    }
  });

  app.post('/api/parent/payments/submit', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await getUserContext(req.user!.uid);
      if (!ctx) return sendSafeError(res, 404, 'User not initialized.');
      const mineNow = await accountOf(db, ctx.user.id);
      const accounts = mineNow ? [mineNow] : [];
      const account = accounts[0];
      if (!account) return sendSafeError(res, 400, 'No parent account linked.');

      const { mpesaRef, amountKes, payerPhone, paidAtText, rawSmsText, evidenceNote, invoiceId } =
        req.body as {
          mpesaRef: string;
          amountKes: number;
          payerPhone: string;
          paidAtText: string;
          rawSmsText?: string;
          evidenceNote?: string;
          invoiceId?: number;
        };

      const cleanRef = (mpesaRef ?? '').trim().toUpperCase();
      if (!/^[A-Z0-9]{8,20}$/.test(cleanRef)) {
        return sendSafeError(res, 400, 'Enter the transaction code exactly as in your confirmation message.');
      }
      const amountNum = Number(amountKes);
      if (!Number.isFinite(amountNum) || amountNum <= 0 || amountNum > 1_000_000) {
        return sendSafeError(res, 400, 'Enter a valid payment amount.');
      }
      if (invoiceId !== undefined && invoiceId !== null) {
        const invCheck = (await db.select().from(billingInvoices).where(eq(billingInvoices.id, Number(invoiceId))))[0];
        if (!invCheck || invCheck.accountId !== account.id) {
          return sendSafeError(res, 400, 'That invoice does not belong to your account.');
        }
      }

      const existingRef = await db
        .select()
        .from(billingPaymentSubmissions)
        .where(eq(billingPaymentSubmissions.mpesaRef, cleanRef));

      if (existingRef.some((r) => r.status !== 'rejected')) {
        return sendSafeError(res, 409, 'This M-Pesa code has already been submitted. If this is a mistake, contact Orion.');
      }
      if ((await db.select({ id: commerceOrders.id }).from(commerceOrders).where(sql`upper(${commerceOrders.paidRef}) = ${cleanRef}`))[0]) {
        return sendSafeError(res, 409, 'This M-Pesa code was used for a shop order. If this is a mistake, contact Orion.');
      }
      const duplicateWarning = existingRef.length > 0;
      const inserted = await db
        .insert(billingPaymentSubmissions)
        .values({
          accountId: account.id,
          branchId: account.branchId,
          mpesaRef: cleanRef,
          amountKes: Math.round(amountNum),
          payerPhone: payerPhone || account.guardianPhone,
          paidAtText: paidAtText || new Date().toISOString().slice(0, 16).replace('T', ' '),
          rawSmsText: rawSmsText ?? '',
          evidenceNote: evidenceNote ?? '',
          status: 'pending',
          duplicateWarning,
          allocatedInvoiceId: invoiceId ?? null,
        })
        .returning();

      res.json({ submission: inserted[0], duplicateWarning });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to submit M-Pesa payment.', err);
    }
  });

  app.put('/api/parent/preferences', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await getUserContext(req.user!.uid);
      if (!ctx) return sendSafeError(res, 404, 'User not initialized.');
      const mineNow = await accountOf(db, ctx.user.id);
      const accounts = mineNow ? [mineNow] : [];
      const account = accounts[0];
      if (!account) return sendSafeError(res, 400, 'No parent account found.');

      const { preferredChannel, whatsappOptIn, smsOptIn, emailOptIn, quietHoursStart, quietHoursEnd } =
        req.body as {
          preferredChannel: string;
          whatsappOptIn: boolean;
          smsOptIn: boolean;
          emailOptIn: boolean;
          quietHoursStart: string;
          quietHoursEnd: string;
        };

      const saved = await db
        .insert(commsPreferences)
        .values({
          accountId: account.id,
          preferredChannel,
          whatsappOptIn,
          smsOptIn,
          emailOptIn,
          quietHoursStart,
          quietHoursEnd,
        })
        .onConflictDoUpdate({
          target: commsPreferences.accountId,
          set: {
            preferredChannel,
            whatsappOptIn,
            smsOptIn,
            emailOptIn,
            quietHoursStart,
            quietHoursEnd,
          },
        })
        .returning();

      res.json({ preferences: saved[0] });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to save communication preferences.', err);
    }
  });

  // ==================== COACH PWA ROUTES ====================
  // Legacy coach routes: coaches and admins may use them, but only for their own venue.
  // Returns the venue scope (null = organisation-wide) or sends a 403.
  function legacyStaffScope(
    ctx: NonNullable<Awaited<ReturnType<typeof getUserContext>>>,
    res: Response,
    capability?: string,
  ): { scopeBranchId: number | null } | null {
    const active = ctx.memberships.find((m) => m.isActive);
    if (!active || !STAFF_ROLES.has(active.role)) {
      sendSafeError(res, 403, 'Coach or staff role required.');
      return null;
    }
    if (capability && !can(active, capability)) {
      sendSafeError(res, 403, 'Your role does not have permission for this action.');
      return null;
    }
    if (ORG_WIDE_ROLES.has(active.role)) return { scopeBranchId: null };
    if (active.branchId === null) {
      sendSafeError(res, 403, 'Your account is not assigned to a venue yet.');
      return null;
    }
    return { scopeBranchId: active.branchId };
  }

  app.get('/api/coach/workspace', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await getUserContext(req.user!.uid);
      if (!ctx) return sendSafeError(res, 404, 'User not found.');
      const scope = legacyStaffScope(ctx, res);
      if (!scope) return;
      const inScope = (branchId: number | null | undefined) => scope.scopeBranchId === null || branchId === scope.scopeBranchId;

      const [groups, sessions, swimmers, accounts, attendance, assessments, programmes] = await Promise.all([
        db.select().from(trainingGroups).orderBy(asc(trainingGroups.id)),
        db.select().from(trainingSessions).orderBy(asc(trainingSessions.id)),
        db.select().from(crmSwimmers).orderBy(asc(crmSwimmers.id)),
        db.select().from(crmAccounts),
        db.select().from(trainingAttendance).orderBy(desc(trainingAttendance.recordedAt)),
        db.select().from(academyAssessments).orderBy(asc(academyAssessments.id)),
        db.select().from(academyProgrammes).orderBy(asc(academyProgrammes.id)),
      ]);
      const accountBranch = new Map(accounts.map((a) => [a.id, a.branchId]));
      const scopedSwimmers = swimmers.filter((sw) => inScope(accountBranch.get(sw.accountId)));
      const swimmerIds = new Set(scopedSwimmers.map((sw) => sw.id));
      const scopedSessions = sessions.filter((x) => inScope(x.branchId));
      const sessionIds = new Set(scopedSessions.map((x) => x.id));

      res.json({
        groups: groups.filter((g) => inScope(g.branchId)),
        sessions: scopedSessions,
        swimmers: scopedSwimmers,
        attendance: attendance.filter((a) => sessionIds.has(a.sessionId)),
        assessments: assessments.filter((a) => swimmerIds.has(a.swimmerId)),
        programmes: programmes.filter((p) => inScope(p.branchId)),
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load Coach PWA workspace.', err);
    }
  });

  app.post('/api/coach/assessments', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await getUserContext(req.user!.uid);
      if (!ctx) return sendSafeError(res, 404, 'User not found.');
      const scope = legacyStaffScope(ctx, res, 'coach:assess');
      if (!scope) return;

      const {
        assessmentId,
        waterConfidence,
        buoyancy,
        breathing,
        bodyPosition,
        propulsion,
        strokeAbility,
        endurance,
        safety,
        observations,
        recommendedProgrammeId,
        recommendedGroupId,
      } = req.body as {
        assessmentId: number;
        waterConfidence: number;
        buoyancy: number;
        breathing: number;
        bodyPosition: number;
        propulsion: number;
        strokeAbility: number;
        endurance: number;
        safety: number;
        observations: string;
        recommendedProgrammeId: number;
        recommendedGroupId: number;
      };

      const target = (await db.select().from(academyAssessments).where(eq(academyAssessments.id, assessmentId)))[0];
      const targetSwimmer = target ? (await db.select().from(crmSwimmers).where(eq(crmSwimmers.id, target.swimmerId)))[0] : undefined;
      const targetAccount = targetSwimmer ? (await db.select().from(crmAccounts).where(eq(crmAccounts.id, targetSwimmer.accountId)))[0] : undefined;
      if (!target || !targetAccount || (scope.scopeBranchId !== null && targetAccount.branchId !== scope.scopeBranchId)) {
        return sendSafeError(res, 404, 'Assessment record not found.');
      }
      if (target.status === 'approved' || target.status === 'waived') {
        return sendSafeError(res, 409, 'This swimmer has already been placed, so the assessment is closed.');
      }

      const updated = await db
        .update(academyAssessments)
        .set({
          status: 'completed',
          waterConfidence,
          buoyancy,
          breathing,
          bodyPosition,
          propulsion,
          strokeAbility,
          endurance,
          safety,
          observations: observations || 'Assessment completed poolsides.',
          recommendedProgrammeId,
          recommendedGroupId,
        })
        .where(eq(academyAssessments.id, assessmentId))
        .returning();

      if (!updated[0]) return sendSafeError(res, 404, 'Assessment record not found.');

      await db
        .update(crmSwimmers)
        .set({ enrolmentStatus: 'assessed', assessedLevel: 'Assessed — Pending Placement' })
        .where(eq(crmSwimmers.id, updated[0].swimmerId));

      res.json({ assessment: updated[0] });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to submit 9-criteria assessment.', err);
    }
  });

  app.post('/api/coach/attendance/sync', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await getUserContext(req.user!.uid);
      if (!ctx) return sendSafeError(res, 404, 'User not found.');
      const scope = legacyStaffScope(ctx, res, 'attendance:record');
      if (!scope) return;

      const { records } = req.body as {
        records: Array<{
          clientUuid: string;
          sessionId: number;
          swimmerId: number;
          status: string;
          recordedByName?: string;
        }>;
      };
      if (!Array.isArray(records) || records.length === 0) {
        return sendSafeError(res, 400, 'No attendance records supplied.');
      }

      let syncedCount = 0;
      let conflictCount = 0;

      const sessionBranch = new Map(
        (await db.select().from(trainingSessions)).map((x) => [x.id, x.branchId]),
      );
      let rejectedCount = 0;

      for (const rec of records) {
        if (scope.scopeBranchId !== null && sessionBranch.get(rec.sessionId) !== scope.scopeBranchId) {
          rejectedCount++; // a coach can only record for sessions at their own venue
          continue;
        }
        const existingByUuid = await db
          .select()
          .from(trainingAttendance)
          .where(eq(trainingAttendance.clientUuid, rec.clientUuid));
        if (existingByUuid[0]) {
          continue; // Idempotent skip
        }

        // Check if admin already placed an override for this session + swimmer
        const existingSessionSwimmer = await db
          .select()
          .from(trainingAttendance)
          .where(
            and(
              eq(trainingAttendance.sessionId, rec.sessionId),
              eq(trainingAttendance.swimmerId, rec.swimmerId),
            ),
          );

        const prior = existingSessionSwimmer[0];
        if (prior && prior.adminOverrideStatus && prior.adminOverrideStatus !== rec.status) {
          await db
            .update(trainingAttendance)
            .set({
              status: rec.status,
              syncConflictFlag: true,
              recordedByName: rec.recordedByName || ctx.user.displayName || 'Coach',
            })
            .where(eq(trainingAttendance.id, prior.id));
          conflictCount++;
        } else if (prior) {
          await db
            .update(trainingAttendance)
            .set({ status: rec.status, recordedAt: new Date() })
            .where(eq(trainingAttendance.id, prior.id));
          syncedCount++;
        } else {
          await db.insert(trainingAttendance).values({
            clientUuid: rec.clientUuid,
            sessionId: rec.sessionId,
            swimmerId: rec.swimmerId,
            status: rec.status,
            recordedByRole: 'coach',
            recordedByName: rec.recordedByName || ctx.user.displayName || 'Coach',
            syncConflictFlag: false,
          });
          syncedCount++;
        }
      }

      res.json({ syncedCount, conflictCount, rejectedCount });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to sync offline attendance queue.', err);
    }
  });

  // ==================== ADMIN / STAFF GUARD HELPER ====================
  async function requirePrivilegedStaff(req: AuthRequest, res: Response, capability?: string) {
    const ctx = await getUserContext(req.user!.uid);
    if (!ctx) {
      sendSafeError(res, 404, 'User not initialized.');
      return null;
    }
    const active = ctx.memberships.find((m) => m.isActive);
    if (!active || !PRIVILEGED_ROLES.has(active.role)) {
      sendSafeError(res, 403, 'Privileged staff role required.');
      return null;
    }
    if (!mfaSatisfied(req.user, ctx.user.mfaVerifiedAt)) {
      sendSafeError(res, 403, 'MFA verification required for privileged staff actions.');
      return null;
    }
    if (capability && !can(active, capability)) {
      sendSafeError(res, 403, 'Your role does not have permission for this action.');
      return null;
    }
    // null = organisation-wide; otherwise the single branch this staff member may touch.
    const scopeBranchId: number | null = ORG_WIDE_ROLES.has(active.role) ? null : active.branchId;
    return { ...ctx, active, scopeBranchId };
  }

  function branchAllowed(ctx: { scopeBranchId: number | null }, branchId: number | null | undefined): boolean {
    if (ctx.scopeBranchId === null) return true;
    return branchId === ctx.scopeBranchId;
  }

  // ==================== ADMIN INBOX, CLIENT 360 & OVERRIDES ====================
  app.get('/api/admin/inbox', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:inbox');
      if (!ctx) return;

      const requestedBranch = req.query['branchId'] ? Number(req.query['branchId']) : null;
      const branchId = ctx.scopeBranchId ?? requestedBranch;
      const accounts = branchId
        ? await db
            .select()
            .from(crmAccounts)
            .where(eq(crmAccounts.branchId, branchId))
            .orderBy(asc(crmAccounts.submittedAt))
        : await db.select().from(crmAccounts).orderBy(asc(crmAccounts.submittedAt));

      const [swimmers, consents, overrides, programmes, packages, signedForms] = await Promise.all([
        db.select().from(crmSwimmers),
        db.select().from(crmConsents).orderBy(desc(crmConsents.id)),
        db.select().from(billingPriceOverrides).orderBy(desc(billingPriceOverrides.createdAt)),
        db.select().from(academyProgrammes),
        db.select().from(academyPackages),
        db.select({ accountId: crmSignedForms.accountId, swimmerId: crmSignedForms.swimmerId, formType: crmSignedForms.formType })
          .from(crmSignedForms).where(eq(crmSignedForms.status, 'signed')),
      ]);

      const acctIds = new Set(accounts.map((a) => a.id));
      res.json({
        // Everything the screen needs to say why Approve is or is not available, before it is pressed.
        accounts: accounts.map((a) => {
          const kids = swimmers.filter((x) => x.accountId === a.id);
          const has = (t: string, sid: number | null) => signedForms.some((f) => f.accountId === a.id && f.formType === t && f.swimmerId === sid);
          const missing: string[] = has('registration', null) ? [] : ['Registration form'];
          for (const k of kids) {
            if (!has('medical', k.id)) missing.push(`Medical form for ${k.firstName}`);
            if (!has('consent_agreement', k.id)) missing.push(`Consent agreement for ${k.firstName}`);
          }
          return {
            ...a,
            stage: onboardingStage(a.onboardingStatus, kids),
            missingDocuments: missing,
            conflict: decisionConflict(a, ctx.user, ctx.active),
          };
        }),
        swimmers: swimmers.filter((x) => acctIds.has(x.accountId)),
        consents: consents.filter((x) => acctIds.has(x.accountId)),
        overrides: overrides.filter((x) => acctIds.has(x.accountId)),
        programmes,
        packages,
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load Admin Inbox.', err);
    }
  });

  app.get('/api/admin/clients/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:clients');
      if (!ctx) return;
      const id = Number(req.params['id']);
      const accountRows = await db.select().from(crmAccounts).where(eq(crmAccounts.id, id));
      const account = accountRows[0];
      if (!account || !branchAllowed(ctx, account.branchId)) {
        return sendSafeError(res, 404, 'Client account not found.');
      }

      const [swimmers, consents, overrides, invoices, payments, assessments] = await Promise.all([
        db.select().from(crmSwimmers).where(eq(crmSwimmers.accountId, id)),
        db.select().from(crmConsents).where(eq(crmConsents.accountId, id)).orderBy(desc(crmConsents.id)),
        db.select().from(billingPriceOverrides).where(eq(billingPriceOverrides.accountId, id)),
        db.select().from(billingInvoices).where(eq(billingInvoices.accountId, id)),
        db.select().from(billingPaymentSubmissions).where(eq(billingPaymentSubmissions.accountId, id)),
        db.select().from(academyAssessments),
      ]);

      res.json({
        account,
        swimmers,
        consents: consents[0] ?? null,
        overrides,
        invoices,
        payments,
        assessments: assessments.filter((a) => swimmers.some((s) => s.id === a.swimmerId)),
        ...balanceOf(invoices, (await creditFor([id])).get(id) ?? 0),
        waivers: can(ctx.active, 'finance:waiver_propose') || can(ctx.active, 'finance:waiver_approve')
          ? await db.select().from(billingWaivers).where(eq(billingWaivers.accountId, id)).orderBy(desc(billingWaivers.id)) : [],
        can: { plan: can(ctx.active, 'ops:slots_manage'), charge: can(ctx.active, 'finance:add_charge'), waive: can(ctx.active, 'finance:waiver_propose') },
        stage: onboardingStage(account.onboardingStatus, swimmers),
        // When health details last changed (not what they say; reading them is a separate, audited action).
        medicalUpdates: swimmers.length
          ? await db.select({ swimmerId: crmSwimmerMedicalInfo.swimmerId, updatedAt: crmSwimmerMedicalInfo.updatedAt, updatedByEmail: crmSwimmerMedicalInfo.updatedByEmail })
              .from(crmSwimmerMedicalInfo).where(inArray(crmSwimmerMedicalInfo.swimmerId, swimmers.map((s) => s.id)))
          : [],
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load Client 360 profile.', err);
    }
  });

  // Audit-logged medical info retrieval (crm.rpc_get_swimmer_medical_info equivalent)
  app.get('/api/admin/swimmers/:id/medical', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:medical_view');
      if (!ctx) return;
      const swimmerId = Number(req.params['id']);
      const swimmerRow = (await db.select().from(crmSwimmers).where(eq(crmSwimmers.id, swimmerId)))[0];
      const swimmerAcc = swimmerRow
        ? (await db.select().from(crmAccounts).where(eq(crmAccounts.id, swimmerRow.accountId)))[0]
        : undefined;
      if (!swimmerRow || !swimmerAcc || !branchAllowed(ctx, swimmerAcc.branchId)) {
        return sendSafeError(res, 404, 'Swimmer not found.');
      }
      const rows = await db
        .select()
        .from(crmSwimmerMedicalInfo)
        .where(eq(crmSwimmerMedicalInfo.swimmerId, swimmerId));

      await db.insert(opsAuditLogs).values({
        actorUid: req.user!.uid,
        actorEmail: ctx.user.email,
        action: 'VIEW_SWIMMER_MEDICAL_INFO',
        targetType: 'crm_swimmer_medical_info',
        targetId: String(swimmerId),
        details: `Audited medical info view by ${ctx.active.role}`,
      });

      res.json({ medical: rows[0] ?? null, auditLogged: true });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load swimmer medical info.', err);
    }
  });

  // Staff correction when a parent reports a change by phone or poolside. Same roles that may read it; audited.
  app.put('/api/admin/swimmers/:id/medical', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:medical_view');
      if (!ctx) return;
      const sw = (await db.select().from(crmSwimmers).where(eq(crmSwimmers.id, Number(req.params['id']) || 0)))[0];
      const acc = sw ? (await db.select().from(crmAccounts).where(eq(crmAccounts.id, sw.accountId)))[0] : undefined;
      if (!sw || !acc || !branchAllowed(ctx, acc.branchId)) return sendSafeError(res, 404, 'Swimmer not found.');
      const out = await saveMedical(req, ctx.user.email, sw.id, acc.accountCode, req.body, 'STAFF_MEDICAL_UPDATED');
      if ('error' in out) return sendSafeError(res, 400, out.error!);
      res.json(out);
    } catch (err) {
      sendSafeError(res, 500, 'Failed to update health information.', err);
    }
  });

  /** Four-eyes rule on accounts. Returns why this staff member may not decide, or null. */
  function decisionConflict(a: typeof crmAccounts.$inferSelect, me: { id: number; email: string }, active: { role: string }): string | null {
    if (selfApprovalOk(active)) return null;
    if (a.ownerUserId === me.id) return 'This is your own family account, so another admin must decide it.';
    if (a.assistedByEmail && a.assistedByEmail.toLowerCase() === me.email.toLowerCase()) return 'You helped this client sign up, so another admin must decide it.';
    return null;
  }

  app.post('/api/admin/inbox/:id/decide', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:account_approve');
      if (!ctx) return;
      const accountId = Number(req.params['id']);
      const body = (req.body ?? {}) as { decision?: string; reason?: string };
      const decision = body.decision ?? '';
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';

      const statusMap: Record<string, string> = {
        approve: 'approved',
        request_info: 'info_requested',
        reject: 'rejected',
      };
      const newStatus = statusMap[decision];
      if (!newStatus) return sendSafeError(res, 400, 'Invalid decision.');
      // Approving is one tap. The parent reads the message for the other two, so those need one.
      if (decision !== 'approve' && reason.length < 4) {
        return sendSafeError(res, 400, 'Write a short message to the parent explaining this decision.');
      }

      const target = (await db.select().from(crmAccounts).where(eq(crmAccounts.id, accountId)))[0];
      if (!target || !branchAllowed(ctx, target.branchId)) {
        return sendSafeError(res, 404, 'Account not found.');
      }
      const conflict = decisionConflict(target, ctx.user, ctx.active);
      if (conflict) return sendSafeError(res, 403, conflict);
      if (!['pending_approval', 'info_requested'].includes(target.onboardingStatus)) {
        return sendSafeError(res, 409, `This account is "${target.onboardingStatus}" and is not awaiting a decision.`);
      }
      // Approval requires every registration, medical and consent document to be signed.
      if (decision === 'approve') {
        const formsCtx = await loadFormsContext(accountId);
        const missing = formsCtx ? missingFormLabels(formsCtx) : [];
        if (missing.length > 0) {
          return sendSafeError(res, 409, `Cannot approve yet. Signed documents are missing: ${missing.join('; ')}.`);
        }
      }

      const updated = await db
        .update(crmAccounts)
        .set({ onboardingStatus: newStatus, statusReason: reason })
        .where(and(eq(crmAccounts.id, accountId), eq(crmAccounts.onboardingStatus, target.onboardingStatus)))
        .returning();

      if (!updated[0]) return sendSafeError(res, 409, 'Someone else just decided this account. Refresh to see it.');

      await db.insert(opsAuditLogs).values({
        actorUid: req.user!.uid,
        actorEmail: ctx.user.email,
        action: `ACCOUNT_${decision.toUpperCase()}`,
        targetType: 'crm_accounts',
        targetId: String(accountId),
        details: reason || 'Approved',
      });

      // Approval books the training days the family chose and puts the charge on their balance.
      const plans = decision === 'approve' ? await activateWishes(accountId, { uid: req.user!.uid, email: ctx.user.email }) : [];
      if (decision === 'approve') await orderAccountKit(accountId);
      res.json({ account: updated[0], plans });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to process account approval decision.', err);
    }
  });

  app.post('/api/admin/price-overrides', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:clients');
      if (!ctx) return;

      const { accountId, discountPercent, reason, effectiveFrom, effectiveTo } = req.body as {
        accountId: number;
        discountPercent: number;
        reason: string;
        effectiveFrom: string;
        effectiveTo: string;
      };
      if (!reason || !Number.isFinite(discountPercent) || discountPercent <= 0 || discountPercent > 100) {
        return sendSafeError(res, 400, 'Valid discount percentage (1–100%) and reason required.');
      }
      const ovAccount = (await db.select().from(crmAccounts).where(eq(crmAccounts.id, accountId)))[0];
      if (!ovAccount || !branchAllowed(ctx, ovAccount.branchId)) {
        return sendSafeError(res, 404, 'Account not found.');
      }

      const created = await db
        .insert(billingPriceOverrides)
        .values({
          accountId,
          discountPercent,
          reason,
          effectiveFrom,
          effectiveTo,
          status: 'proposed',
          proposedByUid: req.user!.uid,
          proposedByEmail: ctx.user.email,
        })
        .returning();

      res.json({ override: created[0] });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to propose price override.', err);
    }
  });

  app.post('/api/admin/price-overrides/:id/decide', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:price_approve');
      if (!ctx) return;
      const overrideId = Number(req.params['id']);
      const { decision } = req.body as { decision: 'approved' | 'rejected' };

      const rows = await db
        .select()
        .from(billingPriceOverrides)
        .where(eq(billingPriceOverrides.id, overrideId));
      const existing = rows[0];
      if (!existing) return sendSafeError(res, 404, 'Price override not found.');
      if (decision !== 'approved' && decision !== 'rejected') {
        return sendSafeError(res, 400, 'Invalid decision.');
      }
      if (existing.status !== 'proposed') {
        return sendSafeError(res, 409, 'Only proposed overrides can be decided.');
      }
      const ovAcc = (await db.select().from(crmAccounts).where(eq(crmAccounts.id, existing.accountId)))[0];
      if (!ovAcc || !branchAllowed(ctx, ovAcc.branchId)) {
        return sendSafeError(res, 404, 'Price override not found.');
      }

      // Enforce NO SELF-APPROVAL invariant
      if (existing.proposedByUid === req.user!.uid && decision === 'approved' && !selfApprovalOk(ctx.active)) {
        return sendSafeError(
          res,
          403,
          'You proposed this discount, so the owner or another manager must approve it.',
        );
      }

      const updated = await db
        .update(billingPriceOverrides)
        .set({
          status: decision,
          approvedByUid: req.user!.uid,
          approvedByEmail: ctx.user.email,
        })
        .where(eq(billingPriceOverrides.id, overrideId))
        .returning();

      res.json({ override: updated[0] });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to decide price override.', err);
    }
  });

  // ==================== ADMIN ASSESSMENTS, PLACEMENT GATING & TRAINING ====================
  app.get('/api/admin/assessments', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:assessments');
      if (!ctx) return;

      const [assessments, swimmers, groups, programmes, accounts] = await Promise.all([
        db.select().from(academyAssessments).orderBy(desc(academyAssessments.id)),
        db.select().from(crmSwimmers),
        db.select().from(trainingGroups),
        db.select().from(academyProgrammes),
        db.select().from(crmAccounts),
      ]);
      const scopedAccounts = accounts.filter((a) => branchAllowed(ctx, a.branchId));
      const scopedIds = new Set(scopedAccounts.map((a) => a.id));
      const scopedSwimmers = swimmers.filter((x) => scopedIds.has(x.accountId));
      const swimmerIds = new Set(scopedSwimmers.map((x) => x.id));
      res.json({
        assessments: assessments.filter((a) => swimmerIds.has(a.swimmerId)),
        swimmers: scopedSwimmers,
        groups: groups.filter((g) => branchAllowed(ctx, g.branchId)),
        programmes,
        branches: (await db.select().from(coreBranches).where(eq(coreBranches.active, true)).orderBy(asc(coreBranches.id))).map((x) => ({ id: x.id, name: x.name })),
        accounts: scopedAccounts,
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load assessment control centre.', err);
    }
  });

  /** The swimmer and their family account, if this staff member may manage them. */
  async function scopedSwimmer(ctx: { scopeBranchId: number | null }, swimmerId: number) {
    const swimmer = (await db.select().from(crmSwimmers).where(eq(crmSwimmers.id, swimmerId || 0)))[0];
    const account = swimmer ? (await db.select().from(crmAccounts).where(eq(crmAccounts.id, swimmer.accountId)))[0] : undefined;
    return swimmer && account && branchAllowed(ctx, account.branchId) ? { swimmer, account } : null;
  }

  app.post('/api/admin/assessments/schedule', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:assessments');
      if (!ctx) return;
      const b = (req.body ?? {}) as Record<string, unknown>;
      const found = await scopedSwimmer(ctx, Number(b['swimmerId']));
      if (!found) return sendSafeError(res, 404, 'Swimmer not found.');
      const { swimmer, account } = found;
      const coachName = typeof b['coachName'] === 'string' ? b['coachName'].trim().slice(0, 120) : '';
      const scheduledFor = typeof b['scheduledFor'] === 'string' ? b['scheduledFor'].trim().replace('T', ' ') : '';
      if (coachName.length < 2) return sendSafeError(res, 400, 'Enter the coach who will do the assessment.');
      if (!/^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$/.test(scheduledFor) || !isValidDate(scheduledFor.slice(0, 10))) {
        return sendSafeError(res, 400, 'Choose the assessment date and time.');
      }
      if (isPlaced(swimmer.enrolmentStatus)) return sendSafeError(res, 409, `${swimmer.firstName} is already placed in a squad.`);
      const venueId = b['branchId'] === undefined || b['branchId'] === null ? account.branchId : Number(b['branchId']);
      const venue = (await db.select().from(coreBranches).where(eq(coreBranches.id, venueId || 0)))[0];
      if (!venue?.active) return sendSafeError(res, 400, 'Choose the venue for the assessment.');
      if (scheduledFor.slice(0, 10) < todayInNairobi()) return sendSafeError(res, 400, 'Choose a date from today on.');

      const assessment = await db.transaction(async (tx) => {
        await tx.select().from(crmSwimmers).where(eq(crmSwimmers.id, swimmer.id)).for('update');
        // Booking again moves the existing booking instead of leaving two open ones.
        const open = (await tx.select().from(academyAssessments).where(and(eq(academyAssessments.swimmerId, swimmer.id), eq(academyAssessments.status, 'scheduled'))))[0];
        const values = { branchId: venue.id, coachName, scheduledFor };
        const row = open
          ? (await tx.update(academyAssessments).set(values).where(eq(academyAssessments.id, open.id)).returning())[0]!
          : (await tx.insert(academyAssessments).values({ swimmerId: swimmer.id, status: 'scheduled', ...values }).returning())[0]!;
        await tx.update(crmSwimmers).set({ enrolmentStatus: 'assessment_scheduled' }).where(eq(crmSwimmers.id, swimmer.id));
        await tx.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, open ? 'ASSESSMENT_RESCHEDULED' : 'ASSESSMENT_SCHEDULED', 'academy_assessments', row.id, `${account.accountCode}: ${scheduledFor} at ${venue.name} with ${coachName}`));
        await notifyFamily(tx, account, `${swimmer.firstName}'s assessment is booked`, `${scheduledFor} at ${venue.name} with Coach ${coachName.replace(/^coach\s+/i, '')}.`, ctx.user.email, '/parent/calendar');
        return row;
      });
      res.json({ assessment });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to schedule assessment.', err);
    }
  });

  /**
   * The only way a swimmer is placed. One transaction, with the group and swimmer locked, so the
   * assessment, the swimmer, both groups' numbers and the audit entry always agree.
   */
  async function placeSwimmer(req: AuthRequest, email: string, p: { swimmerId: number; accountId: number; groupId: number; reason: string; waive: boolean }) {
    return db.transaction(async (tx) => {
      const swimmer = (await tx.select().from(crmSwimmers).where(eq(crmSwimmers.id, p.swimmerId)).for('update'))[0]!;
      const account = (await tx.select().from(crmAccounts).where(eq(crmAccounts.id, p.accountId)))[0]!;
      if (isPlaced(swimmer.enrolmentStatus)) throw new HttpError(409, `${swimmer.firstName} has already been placed.`);
      if (!isApprovedAccount(account.onboardingStatus)) {
        throw new HttpError(409, `Approve the ${account.guardianName} account first, then place ${swimmer.firstName}.`);
      }
      const signed = await tx.select({ formType: crmSignedForms.formType }).from(crmSignedForms)
        .where(and(eq(crmSignedForms.swimmerId, swimmer.id), eq(crmSignedForms.status, 'signed')));
      const lacking = (['medical', 'consent_agreement'] as FormType[]).filter((f) => !signed.some((x) => x.formType === f)).map((f) => FORM_TEMPLATES[f].title);
      if (lacking.length > 0) throw new HttpError(409, `${swimmer.firstName} still needs signed: ${lacking.join('; ')}.`);

      const group = (await tx.select().from(trainingGroups).where(eq(trainingGroups.id, p.groupId || 0)).for('update'))[0];
      if (!group || group.branchId !== account.branchId) throw new HttpError(400, "Choose a group at the family's branch.");
      if (group.enrolledCount >= group.capacity) throw new HttpError(409, 'That group is full.');

      const open = (await tx.select().from(academyAssessments).where(and(eq(academyAssessments.swimmerId, swimmer.id), inArray(academyAssessments.status, ['scheduled', 'completed']))).orderBy(desc(academyAssessments.id)))[0];
      const assessed = open?.status === 'completed';
      if (!assessed && !p.waive) throw new HttpError(400, `${swimmer.firstName} has not been assessed. Complete the assessment, or waive it with a reason.`);
      if (!assessed && p.reason.length < 5) throw new HttpError(400, 'Give a short reason for waiving the assessment (at least 5 characters).');
      const status = assessed ? 'approved' : 'waived';
      const record = { status, recommendedGroupId: group.id, waiverReason: p.reason, approvedByEmail: email };
      const assessmentId = open
        ? (await tx.update(academyAssessments).set(record).where(eq(academyAssessments.id, open.id)).returning())[0]!.id
        : (await tx.insert(academyAssessments).values({ swimmerId: swimmer.id, branchId: account.branchId, coachName: group.coachName, scheduledFor: '', ...record }).returning())[0]!.id;
      await tx.update(crmSwimmers).set({
        currentGroupId: group.id,
        programmeId: group.programmeId,
        enrolmentStatus: assessed ? 'placed' : 'waived_placed',
        assessedLevel: `Placed · ${group.name}`,
      }).where(eq(crmSwimmers.id, swimmer.id));
      if (swimmer.currentGroupId !== group.id) {
        await tx.update(trainingGroups).set({ enrolledCount: sql`${trainingGroups.enrolledCount} + 1` }).where(eq(trainingGroups.id, group.id));
        if (swimmer.currentGroupId !== null) {
          await tx.update(trainingGroups).set({ enrolledCount: sql`greatest(${trainingGroups.enrolledCount} - 1, 0)` }).where(eq(trainingGroups.id, swimmer.currentGroupId));
        }
      }
      await tx.insert(opsAuditLogs).values(auditRow(req, email, assessed ? 'PLACEMENT_APPROVED' : 'ASSESSMENT_WAIVED', 'academy_assessments', assessmentId,
        `${account.accountCode}: ${swimmer.firstName} ${swimmer.lastName} placed in ${group.name}${p.reason ? `. Reason: ${p.reason}` : ''}`));
      return { status, groupName: group.name, swimmerName: `${swimmer.firstName} ${swimmer.lastName}` };
    });
  }

  // Waive or place directly from the swimmer: no need to book a dummy assessment first.
  app.post('/api/admin/swimmers/:id/place', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:placement_approve');
      if (!ctx) return;
      const found = await scopedSwimmer(ctx, Number(req.params['id']));
      if (!found) return sendSafeError(res, 404, 'Swimmer not found.');
      const b = (req.body ?? {}) as Record<string, unknown>;
      const out = await placeSwimmer(req, ctx.user.email, {
        swimmerId: found.swimmer.id, accountId: found.account.id, groupId: Number(b['groupId']),
        reason: typeof b['reason'] === 'string' ? b['reason'].trim().slice(0, 500) : '', waive: b['waive'] === true,
      });
      res.json({ ok: true, ...out });
    } catch (err) {
      if (err instanceof HttpError) return sendSafeError(res, err.status, err.message);
      sendSafeError(res, 500, 'Failed to place the swimmer.', err);
    }
  });

  // Kept for older clients (the Lovable copy calls this path). Same rules, same transaction.
  app.post('/api/admin/assessments/:id/approve-placement', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:placement_approve');
      if (!ctx) return;
      const assessment = (await db.select().from(academyAssessments).where(eq(academyAssessments.id, Number(req.params['id']) || 0)))[0];
      const found = assessment ? await scopedSwimmer(ctx, assessment.swimmerId) : null;
      if (!assessment || !found) return sendSafeError(res, 404, 'Assessment not found.');
      const { groupId, waiverReason } = (req.body ?? {}) as { groupId?: number; waiverReason?: string };
      const reason = typeof waiverReason === 'string' ? waiverReason.trim().slice(0, 500) : '';
      const out = await placeSwimmer(req, ctx.user.email, { swimmerId: found.swimmer.id, accountId: found.account.id, groupId: Number(groupId), reason, waive: reason.length > 0 });
      res.json({ ok: true, ...out });
    } catch (err) {
      if (err instanceof HttpError) return sendSafeError(res, err.status, err.message);
      sendSafeError(res, 500, 'Failed to approve swimmer placement.', err);
    }
  });

  app.get('/api/admin/training', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:training');
      if (!ctx) return;
      const [groups, sessions, programmes, swimmers] = await Promise.all([
        db.select().from(trainingGroups).orderBy(asc(trainingGroups.id)),
        db.select().from(trainingSessions).orderBy(asc(trainingSessions.id)),
        db.select().from(academyProgrammes),
        db.select().from(crmSwimmers),
      ]);
      const scopedGroups = groups.filter((g) => branchAllowed(ctx, g.branchId));
      const groupIds = new Set(scopedGroups.map((g) => g.id));
      res.json({
        groups: scopedGroups,
        sessions: sessions.filter((x) => groupIds.has(x.groupId)),
        programmes,
        swimmers:
          ctx.scopeBranchId === null
            ? swimmers
            : swimmers.filter((x) => x.currentGroupId !== null && groupIds.has(x.currentGroupId)),
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load timetables & groups.', err);
    }
  });

  app.post('/api/admin/training/groups', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:training');
      if (!ctx) return;
      const { branchId, programmeId, name, coachName, scheduleDay, scheduleTime, laneInfo, capacity } =
        req.body as {
          branchId: number;
          programmeId: number;
          name: string;
          coachName: string;
          scheduleDay: string;
          scheduleTime: string;
          laneInfo: string;
          capacity: number;
        };

      const safeBranchId = (await resolveValidBranchId(branchId, false)) ?? 1;
      if (!branchAllowed(ctx, safeBranchId)) {
        return sendSafeError(res, 403, 'You cannot create groups at that branch.');
      }

      const created = await db
        .insert(trainingGroups)
        .values({
          branchId: safeBranchId,
          programmeId,
          name,
          coachName,
          coachEmail: 'coach@orionaq.ke',
          scheduleDay,
          scheduleTime,
          laneInfo,
          capacity: capacity || 12,
        })
        .returning();

      res.json({ group: created[0] });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to create training group.', err);
    }
  });

  // ==================== ADMIN FINANCE: BILLING RUNS, VERIFICATION & DARAJA ====================
  /**
   * Billing runs cover swimmers who train without a paid plan: placed by staff, or still in their
   * slots after a plan ended. Issuing a run gives them a one-month plan, so nobody is charged twice.
   */
  async function runCandidates(ctx: { scopeBranchId: number | null }, month: string) {
    const [accounts, swimmers, bookings, packages, overrides, covered, rules, closures] = await Promise.all([
      db.select().from(crmAccounts).orderBy(asc(crmAccounts.id)),
      db.select().from(crmSwimmers).orderBy(asc(crmSwimmers.id)),
      db.select({ swimmerId: opsSlotBookings.swimmerId, endsOn: opsSlotBookings.endsOn, startsOn: opsSlotBookings.startsOn, createdAt: opsSlotBookings.createdAt, programmeId: opsSlots.programmeId, slot: opsSlots }).from(opsSlotBookings)
        .innerJoin(opsSlots, eq(opsSlots.id, opsSlotBookings.slotId)).where(and(eq(opsSlotBookings.status, 'booked'), eq(opsSlots.kind, 'regular'), eq(opsSlots.status, 'active'))),
      db.select().from(academyPackages).where(eq(academyPackages.active, true)),
      db.select().from(billingPriceOverrides),
      coveredSwimmers(db, month),
      loadBillingRules(),
      db.select().from(opsCalendarEvents).where(and(eq(opsCalendarEvents.kind, 'closure'), eq(opsCalendarEvents.status, 'active'))),
    ]);
    return accounts.filter((a) => branchAllowed(ctx, a.branchId)).map((acc) => {
      const approved = BILLABLE_STATUSES.includes(acc.onboardingStatus);
      const all = swimmers.filter((x) => x.accountId === acc.id);
      const discount = overrides.find((o) => o.accountId === acc.id && overrideAppliesTo(o, month))?.discountPercent ?? 0;
      const lines = all.map((sw) => {
        const held = bookings.filter((b) => b.swimmerId === sw.id && (!b.endsOn || b.endsOn > `${month}-01`) && (!b.startsOn || b.startsOn <= `${month}-31`));
        const days = held.length;
        const tier = packages.find((k) => k.programmeId === (sw.programmeId ?? acc.preferredProgrammeId ?? held[0]?.programmeId) && k.sessionsIncluded === days * WEEKS_PER_MONTH)?.priceKes ?? 0;
        // Each day counts from when the swimmer got it to when it stops, so a part month is charged per session.
        const slots = held.map(({ slot, ...b }) => {
          const since = b.startsOn ?? new Date(b.createdAt.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);
          return { ...slot, effectiveFrom: since > slot.effectiveFrom ? since : slot.effectiveFrom, effectiveTo: [b.endsOn, slot.effectiveTo].filter((x): x is string => x !== null).sort()[0] ?? null };
        });
        const isClosed = (d: string) => closures.some((c) => (c.branchId === null || c.branchId === acc.branchId) && c.startDate <= d && d <= c.endDate);
        const charge = tier > 0 ? monthCharge(slots, month, `${month}-01`, tier, { today: '', now: '00:00', isClosed, rules }) : null;
        const fee = charge?.amountKes ?? 0;
        const pct = discount;
        return { sw, days, tier, pct, off: Math.round((fee * pct) / 100), fee, label: charge?.label ?? '', onPlan: covered.has(sw.id) };
      });
      const bill = approved && !acc.subscriptionPaused ? lines.filter((l) => !l.onPlan && l.days > 0 && l.fee > 0) : [];
      const baseKes = bill.reduce((n, l) => n + l.fee, 0);
      const flags: string[] = [];
      if (acc.subscriptionPaused) flags.push('Paused subscription');
      if (!approved) flags.push('Account not approved');
      if (approved && lines.some((l) => l.onPlan)) flags.push('Paid through a plan');
      if (approved && lines.some((l) => !l.onPlan && l.days === 0)) flags.push('No training days picked');
      if (approved && lines.some((l) => !l.onPlan && l.days > 0 && l.tier === 0)) flags.push('No package for that number of days');
      return { acc, bill, discount, baseKes, discountKes: bill.reduce((n, l) => n + l.off, 0), flags, swimmerCount: all.length };
    });
  }

  app.get('/api/admin/finance/runs', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'finance:runs');
      if (!ctx) return;
      const month = BILLING_MONTH_RE.test(String(req.query['month'] ?? '')) ? String(req.query['month']) : todayInNairobi().slice(0, 7);
      const [rows, invoices] = await Promise.all([runCandidates(ctx, month), db.select().from(billingInvoices).orderBy(desc(billingInvoices.id))]);
      res.json({
        month,
        preview: rows.map((r) => ({
          accountId: r.acc.id, accountCode: r.acc.accountCode, guardianName: r.acc.guardianName, branchId: r.acc.branchId, swimmerCount: r.swimmerCount,
          baseKes: r.baseKes, discountKes: r.discountKes, netKes: r.baseKes - r.discountKes, flags: r.flags, eligibleForDraft: r.bill.length > 0,
        })),
        invoices: invoices.filter((i) => branchAllowed(ctx, i.branchId)),
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to compute billing run preview.', err);
    }
  });

  app.post('/api/admin/finance/runs', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'finance:runs');
      if (!ctx) return;
      const { action, billingMonth } = (req.body ?? {}) as { action?: string; billingMonth?: string };
      if (action !== 'generate_drafts' && action !== 'bulk_issue') return sendSafeError(res, 400, 'Unknown billing run action.');
      if (typeof billingMonth !== 'string' || !BILLING_MONTH_RE.test(billingMonth)) return sendSafeError(res, 400, 'billingMonth must be in YYYY-MM format.');
      const rows = await runCandidates(ctx, billingMonth);
      const number = (code: string, swimmerId: number) => `INV-${billingMonth.replace('-', '')}-${code}-S${swimmerId}`;

      if (action === 'generate_drafts') {
        let createdCount = 0;
        for (const r of rows) for (const l of r.bill) {
          const amountKes = l.fee - l.off;
          const made = await db.insert(billingInvoices).values({
            accountId: r.acc.id, branchId: r.acc.branchId, invoiceNumber: number(r.acc.accountCode, l.sw.id), billingMonth, category: 'tuition',
            description: `${l.sw.firstName}: ${l.days} session${l.days === 1 ? '' : 's'} a week. ${l.label}${l.pct ? ` (${l.pct}% discount)` : ''}`,
            amountKes, status: 'draft', dueDate: `${billingMonth}-10`, planJson: { swimmerId: l.sw.id, months: [{ month: billingMonth, amountKes }] },
          }).onConflictDoNothing().returning();
          createdCount += made.length;
        }
        return res.json({ ok: true, createdCount });
      }

      // Only the chosen month's drafts, only within the staff member's scope. A draft whose swimmer
      // has bought a plan since, or no longer trains, is dropped instead of issued.
      const drafts = (await db.select().from(billingInvoices).where(and(eq(billingInvoices.status, 'draft'), eq(billingInvoices.billingMonth, billingMonth))).orderBy(asc(billingInvoices.id)))
        .filter((x) => branchAllowed(ctx, x.branchId));
      let issuedCount = 0;
      let droppedCount = 0;
      for (const draft of drafts) {
        const r = rows.find((x) => x.acc.id === draft.accountId);
        const sid = Number(/-S(\d+)$/.exec(draft.invoiceNumber)?.[1] ?? 0);
        const line = r?.bill.find((l) => l.sw.id === sid);
        await db.transaction(async (tx) => {
          if (sid) await tx.select({ id: crmSwimmers.id }).from(crmSwimmers).where(eq(crmSwimmers.id, sid)).for('update');
          if (!line || (await coveredSwimmers(tx, billingMonth)).has(sid)) {
            await tx.delete(billingInvoices).where(eq(billingInvoices.id, draft.id)); // never issued, so nobody saw it
            droppedCount++;
            return;
          }
          await tx.insert(billingSubscriptions).values({ accountId: draft.accountId, swimmerId: sid, sessionsPerWeek: line.days, monthlyFeeKes: line.tier, startDate: `${billingMonth}-01`, endDate: lastDayOf(billingMonth), createdByEmail: ctx.user.email });
          await tx.update(billingInvoices).set({ status: draft.amountKes === 0 ? 'paid' : 'issued' }).where(eq(billingInvoices.id, draft.id));
          await applyCredit(tx, draft.accountId);
          issuedCount++;
        });
      }
      await db.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'BILLING_BULK_ISSUE', 'billing_invoices', billingMonth, `Issued ${issuedCount} invoices for ${billingMonth}; ${droppedCount} drafts dropped`));
      return res.json({ ok: true, issuedCount, droppedCount });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to execute billing run.', err);
    }
  });

  app.get('/api/admin/finance/verify', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'finance:verify');
      if (!ctx) return;

      const [allSubmissions, allInvoices, allAccounts] = await Promise.all([
        db.select().from(billingPaymentSubmissions).orderBy(desc(billingPaymentSubmissions.createdAt)),
        db.select().from(billingInvoices).orderBy(desc(billingInvoices.id)),
        db.select().from(crmAccounts),
      ]);
      const accounts = allAccounts.filter((a) => branchAllowed(ctx, a.branchId));
      const accountIds = new Set(accounts.map((a) => a.id));
      res.json({
        submissions: allSubmissions.filter((x) => accountIds.has(x.accountId)),
        invoices: allInvoices.filter((x) => accountIds.has(x.accountId)),
        accounts,
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load payment verification workbench.', err);
    }
  });

  app.post('/api/admin/finance/verify', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'finance:verify');
      if (!ctx) return;

      const { action, submissionId, invoiceId, reason } = req.body as {
        action: 'verify' | 'reverse' | 'reject';
        submissionId: number;
        invoiceId?: number;
        reason?: string;
      };

      const rows = await db
        .select()
        .from(billingPaymentSubmissions)
        .where(eq(billingPaymentSubmissions.id, submissionId));
      const sub = rows[0];
      if (!sub) return sendSafeError(res, 404, 'Payment submission not found.');
      const subAccount = (await db.select().from(crmAccounts).where(eq(crmAccounts.id, sub.accountId)))[0];
      if (!subAccount || !branchAllowed(ctx, subAccount.branchId)) {
        return sendSafeError(res, 404, 'Payment submission not found.');
      }
      if (action === 'reverse' && !can(ctx.active, 'finance:reverse')) {
        return sendSafeError(res, 403, 'Your role cannot reverse payments.');
      }

      if (action === 'verify') {
        if (sub.status === 'verified') {
          return sendSafeError(res, 400, 'Submission is already verified.');
        }
        if (sub.status === 'reversed' || sub.status === 'rejected') {
          return sendSafeError(res, 409, `A ${sub.status} submission cannot be verified. Ask the parent to resubmit.`);
        }
        const sameRef = await db
          .select()
          .from(billingPaymentSubmissions)
          .where(eq(billingPaymentSubmissions.mpesaRef, sub.mpesaRef));
        if (sameRef.some((o) => o.id !== sub.id && o.status === 'verified')) {
          return sendSafeError(res, 409, 'This M-Pesa reference has already been verified on another submission.');
        }

        const targetInvoiceId = invoiceId ?? sub.allocatedInvoiceId;
        if (targetInvoiceId) {
          const inv = (await db.select().from(billingInvoices).where(eq(billingInvoices.id, targetInvoiceId)))[0];
          if (!inv || inv.accountId !== sub.accountId) return sendSafeError(res, 400, 'Invoice not found on this client account.');
          if (invoiceId && !['issued', 'partially_paid', 'overdue'].includes(inv.status)) {
            return sendSafeError(res, 409, `An invoice that is "${inv.status}" cannot receive a payment.`);
          }
        }
        // Pays the chosen invoice first, then the oldest. Anything left over stays as credit for the family.
        const applied = await db.transaction(async (tx) => {
          const cur = (await tx.select().from(billingPaymentSubmissions).where(eq(billingPaymentSubmissions.id, sub.id)).for('update'))[0]!;
          if (cur.status !== 'pending') throw new HttpError(409, 'Someone else just decided this payment. Refresh to see it.');
          const r = await applyPayment(tx, cur, targetInvoiceId ?? null, { uid: req.user!.uid, email: ctx.user.email });
          await tx.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'PAYMENT_VERIFIED', 'billing_payment_submissions', sub.id,
            `Verified M-Pesa ${sub.mpesaRef} for KES ${sub.amountKes}${r.creditKes ? `; KES ${r.creditKes} kept as credit` : ''}`));
          return r;
        });
        return res.json({ ok: true, status: 'verified', creditKes: applied.creditKes });
      }

      if (action === 'reverse') {
        if (!reason || reason.trim().length < 5) {
          return sendSafeError(res, 400, 'Mandatory reversal reason (min 5 chars) is required.');
        }
        // Maker-checker enforcement
        if (sub.verifiedByUid && sub.verifiedByUid === req.user!.uid && !selfApprovalOk(ctx.active)) {
          return sendSafeError(
            res,
            403,
            'You verified this payment, so the owner or another admin must reverse it.',
          );
        }

        if (sub.status !== 'verified') return sendSafeError(res, 409, 'Only a verified payment can be reversed.');
        await db.transaction(async (tx) => {
          const cur = (await tx.select().from(billingPaymentSubmissions).where(eq(billingPaymentSubmissions.id, sub.id)).for('update'))[0]!;
          if (cur.status !== 'verified') throw new HttpError(409, 'This payment was already reversed.');
          await undoPayment(tx, cur);
          await tx.update(billingPaymentSubmissions).set({ status: 'reversed', creditKes: 0, reversedByUid: req.user!.uid, reversalReason: reason.trim() }).where(eq(billingPaymentSubmissions.id, sub.id));
          await tx.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'PAYMENT_REVERSED', 'billing_payment_submissions', sub.id, `Reversed ${sub.mpesaRef}: ${reason.trim()}`));
        });

        return res.json({ ok: true, status: 'reversed' });
      }

      if (action === 'reject') {
        if (sub.status === 'verified') {
          return sendSafeError(res, 409, 'A verified payment must be reversed, not rejected.');
        }
        if (!reason || reason.trim().length < 4) {
          return sendSafeError(res, 400, 'A rejection reason is required.');
        }
        await db
          .update(billingPaymentSubmissions)
          .set({ status: 'rejected', reversalReason: reason.trim() })
          .where(eq(billingPaymentSubmissions.id, sub.id));
        await db.insert(opsAuditLogs).values({
          actorUid: req.user!.uid,
          actorEmail: ctx.user.email,
          action: 'PAYMENT_REJECTED',
          targetType: 'billing_payment_submissions',
          targetId: String(sub.id),
          details: `Rejected ${sub.mpesaRef}: ${reason.trim()}`,
        });
        return res.json({ ok: true, status: 'rejected' });
      }

      return sendSafeError(res, 400, 'Invalid verification action.');
    } catch (err) {
      if (err instanceof HttpError) return sendSafeError(res, err.status, err.message);
      sendSafeError(res, 500, 'Failed to process payment verification.', err);
    }
  });

  // ==================== ADMIN SHOP & EVENTS ====================
  // ==================== ADMIN COMMS, SYNC CONFLICTS, DARAJA & OWNER KPIs ====================
  app.get('/api/admin/comms', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:comms');
      if (!ctx) return;
      const [broadcasts, accounts, programmes, groups] = await Promise.all([
        db.select().from(commsBroadcasts).where(ne(commsBroadcasts.sentByEmail, 'system')).orderBy(desc(commsBroadcasts.createdAt)), // reminders are listed in Settings, Notifications
        db.select().from(crmAccounts),
        db.select().from(academyProgrammes),
        db.select().from(trainingGroups),
      ]);
      res.json({
        broadcasts: broadcasts.filter((b) => ctx.scopeBranchId === null || b.branchId === ctx.scopeBranchId),
        accounts: accounts.filter((a) => branchAllowed(ctx, a.branchId)),
        programmes,
        groups: groups.filter((g) => branchAllowed(ctx, g.branchId)),
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load communications centre.', err);
    }
  });

  app.post('/api/admin/comms/broadcast', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:comms');
      if (!ctx) return;
      const b = (req.body ?? {}) as Record<string, unknown>;
      const text = (k: string, max: number) => (typeof b[k] === 'string' ? (b[k] as string).trim().slice(0, max) : '');
      const targetScope = text('targetScope', 20);
      if (!['all', 'branch', 'programme', 'group', 'account'].includes(targetScope)) return sendSafeError(res, 400, 'Choose who this is for.');
      const subject = text('subject', 160);
      const message = text('message', 4000);
      if (!subject || !message) return sendSafeError(res, 400, 'Write a subject and a message.');
      const requested = b['branchId'] === null || b['branchId'] === undefined || b['branchId'] === 0 ? null : Number(b['branchId']);
      if (ctx.scopeBranchId !== null && requested !== ctx.scopeBranchId) return sendSafeError(res, 403, 'You can only send notices to your own branch.');
      if (targetScope === 'branch' && requested === null) return sendSafeError(res, 400, 'Choose the branch.');

      const [accounts, swimmers, programmes, groups, branches] = await Promise.all([
        db.select().from(crmAccounts), db.select().from(crmSwimmers), db.select().from(academyProgrammes), db.select().from(trainingGroups), db.select().from(coreBranches),
      ]);
      const targetId = Number(b['targetId']) || null;
      let targetLabel = requested === null ? 'All families' : branches.find((x) => x.id === requested)?.name ?? '';
      if (targetScope === 'programme') {
        targetLabel = text('targetLabel', 160);
        if (!programmes.some((p) => p.name === targetLabel)) return sendSafeError(res, 400, 'Choose the squad.');
      } else if (targetScope === 'group') {
        const g = groups.find((x) => x.id === targetId && branchAllowed(ctx, x.branchId));
        if (!g) return sendSafeError(res, 400, 'Choose the training group.');
        targetLabel = g.name;
      } else if (targetScope === 'account') {
        const a = accounts.find((x) => x.id === targetId && branchAllowed(ctx, x.branchId));
        if (!a) return sendSafeError(res, 400, 'Choose the family.');
        targetLabel = `${a.guardianName} (${a.accountCode})`;
      }
      const target = { branchId: requested, targetScope, targetLabel, targetId: targetScope === 'group' || targetScope === 'account' ? targetId : null };
      const recipientCount = accounts.filter((a) => !['closed', 'inactive'].includes(a.onboardingStatus) && broadcastReaches(target, {
        accountId: a.id, branchId: a.branchId,
        programmeName: programmes.find((p) => p.id === a.preferredProgrammeId)?.name ?? '',
        groupIds: swimmers.filter((x) => x.accountId === a.id && x.currentGroupId !== null).map((x) => x.currentGroupId!),
      })).length;
      const created = (await db.insert(commsBroadcasts).values({
        ...target, channel: 'portal', templateName: text('templateName', 120), subject, message, recipientCount, sentByEmail: ctx.user.email,
      }).returning())[0]!;
      await db.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'NOTICE_PUBLISHED', 'comms_broadcasts', created.id, `"${subject}" to ${targetLabel} (${recipientCount} families)`));
      res.json({ broadcast: created });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to publish the notice.', err);
    }
  });

  app.get('/api/admin/attendance/conflicts', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:conflicts');
      if (!ctx) return;
      const [attendance, sessions, swimmers] = await Promise.all([
        db.select().from(trainingAttendance).orderBy(desc(trainingAttendance.recordedAt)),
        db.select().from(trainingSessions),
        db.select().from(crmSwimmers),
      ]);
      const allGroups = await db.select().from(trainingGroups);
      const okGroups = new Set(allGroups.filter((g) => branchAllowed(ctx, g.branchId)).map((g) => g.id));
      const okSessions = sessions.filter((x) => okGroups.has(x.groupId));
      const okSessionIds = new Set(okSessions.map((x) => x.id));
      const scopedAtt = attendance.filter((a) => okSessionIds.has(a.sessionId));
      res.json({
        conflicts: scopedAtt.filter((a) => a.syncConflictFlag),
        resolvedHistory: scopedAtt.filter((a) => !a.syncConflictFlag && a.conflictResolvedBy),
        sessions: okSessions,
        swimmers,
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load sync conflict queue.', err);
    }
  });

  app.post('/api/admin/attendance/conflicts/:id/resolve', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:conflicts');
      if (!ctx) return;
      const id = Number(req.params['id']);
      const { resolution, reason } = req.body as {
        resolution: 'accept_coach' | 'keep_admin';
        reason: string;
      };
      if (!reason || reason.trim().length < 4) {
        return sendSafeError(res, 400, 'Mandatory audited resolution reason required.');
      }

      const rows = await db.select().from(trainingAttendance).where(eq(trainingAttendance.id, id));
      const row = rows[0];
      const rowSession = row
        ? (await db.select().from(trainingSessions).where(eq(trainingSessions.id, row.sessionId)))[0]
        : undefined;
      const rowGroup = rowSession
        ? (await db.select().from(trainingGroups).where(eq(trainingGroups.id, rowSession.groupId)))[0]
        : undefined;
      if (!row || !rowGroup || !branchAllowed(ctx, rowGroup.branchId)) {
        return sendSafeError(res, 404, 'Attendance record not found.');
      }
      if (resolution !== 'accept_coach' && resolution !== 'keep_admin') {
        return sendSafeError(res, 400, 'Invalid resolution.');
      }

      const finalStatus =
        resolution === 'keep_admin' && row.adminOverrideStatus
          ? row.adminOverrideStatus
          : row.status;

      const updated = await db
        .update(trainingAttendance)
        .set({
          status: finalStatus,
          syncConflictFlag: false,
          conflictResolvedBy: ctx.user.email,
          conflictResolutionNote: reason.trim(),
        })
        .where(eq(trainingAttendance.id, id))
        .returning();

      await db.insert(opsAuditLogs).values({
        actorUid: req.user!.uid,
        actorEmail: ctx.user.email,
        action: 'SYNC_CONFLICT_RESOLVED',
        targetType: 'training_attendance',
        targetId: String(id),
        details: `${resolution}: ${reason.trim()}`,
      });

      res.json({ record: updated[0] });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to resolve sync conflict.', err);
    }
  });

  app.get('/api/admin/finance/daraja', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'finance:daraja');
      if (!ctx) return;
      const [records, accounts, invoices] = await Promise.all([
        db.select().from(darajaStaging).orderBy(desc(darajaStaging.createdAt)),
        db.select().from(crmAccounts),
        db.select().from(billingInvoices),
      ]);
      const okAccts = accounts.filter((a) => branchAllowed(ctx, a.branchId));
      const okIds = new Set(okAccts.map((a) => a.id));
      res.json({ records, accounts: okAccts, invoices: invoices.filter((i) => okIds.has(i.accountId)) });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load Daraja exceptions queue.', err);
    }
  });

  app.post('/api/admin/finance/daraja/:id/match', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'finance:daraja');
      if (!ctx) return;
      const id = Number(req.params['id']);
      const { accountId, invoiceId } = req.body as { accountId: number; invoiceId?: number };

      const rows = await db.select().from(darajaStaging).where(eq(darajaStaging.id, id));
      const record = rows[0];
      if (!record) return sendSafeError(res, 404, 'Daraja staging record not found.');
      if (record.status === 'matched') {
        return sendSafeError(res, 409, 'This Daraja record has already been matched.');
      }

      const accRows = await db.select().from(crmAccounts).where(eq(crmAccounts.id, accountId));
      const account = accRows[0];
      if (!account || !branchAllowed(ctx, account.branchId)) {
        return sendSafeError(res, 404, 'Target account not found.');
      }

      if (invoiceId) {
        const inv = (await db.select().from(billingInvoices).where(eq(billingInvoices.id, invoiceId)))[0];
        if (!inv || inv.accountId !== account.id) return sendSafeError(res, 400, 'Invoice not found on this client account.');
      }
      await db.transaction(async (tx) => {
        const claimed = await tx.update(darajaStaging).set({ status: 'matched', matchedAccountId: account.id, matchedByEmail: ctx.user.email })
          .where(and(eq(darajaStaging.id, id), ne(darajaStaging.status, 'matched'))).returning();
        if (!claimed[0]) throw new HttpError(409, 'This Daraja record has already been matched.');
        if ((await tx.select().from(billingPaymentSubmissions).where(and(eq(billingPaymentSubmissions.mpesaRef, record.transId), eq(billingPaymentSubmissions.status, 'verified'))))[0]) {
          throw new HttpError(409, 'This M-Pesa code has already been verified from the family’s own submission.');
        }
        const sub = (await tx.insert(billingPaymentSubmissions).values({
          accountId: account.id, branchId: account.branchId, mpesaRef: record.transId, amountKes: record.transAmountKes, payerPhone: record.msisdn, paidAtText: record.transTime,
          rawSmsText: `Daraja ${record.transType} matched by ${ctx.user.email} (Ref: ${record.billRefNumber})`, status: 'pending', allocatedInvoiceId: invoiceId ?? null,
        }).returning())[0]!;
        await applyPayment(tx, sub, invoiceId ?? null, { uid: req.user!.uid, email: ctx.user.email });
        await tx.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'DARAJA_MANUAL_MATCH', 'daraja_staging', record.transId, `Matched KES ${record.transAmountKes} to account ${account.accountCode}`));
      });

      res.json({ ok: true });
    } catch (err) {
      if (err instanceof HttpError) return sendSafeError(res, err.status, err.message);
      sendSafeError(res, 500, 'Failed to match Daraja transaction.', err);
    }
  });

  app.get('/api/admin/owner/exceptions', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'owner:dashboard');
      if (!ctx) return;

      const [
        daraja,
        payments,
        accounts,
        overrides,
        conflicts,
        invoices,
        auditLogs,
      ] = await Promise.all([
        db.select().from(darajaStaging),
        db.select().from(billingPaymentSubmissions),
        db.select().from(crmAccounts),
        db.select().from(billingPriceOverrides),
        db.select().from(trainingAttendance).where(eq(trainingAttendance.syncConflictFlag, true)),
        db.select().from(billingInvoices),
        db.select().from(opsAuditLogs).orderBy(desc(opsAuditLogs.createdAt)).limit(15),
      ]);

      const cutoff48h = Date.now() - 48 * 3600 * 1000;
      const overdueApprovals = accounts.filter(
        (a) =>
          a.onboardingStatus === 'pending_approval' &&
          new Date(a.submittedAt).getTime() < cutoff48h,
      );
      const unmatchedDaraja = daraja.filter((d) => d.status === 'unmatched');
      const pendingPayments = payments.filter((p) => p.status === 'pending');
      const unusualDiscounts = overrides.filter((o) => o.discountPercent >= 15);
      const totalIssuedKes = invoices
        .filter((i) => i.status !== 'draft' && i.status !== 'void')
        .reduce((s, i) => s + i.amountKes - i.waivedKes, 0);
      const totalCollectedKes = invoices
        .filter((i) => i.status !== 'draft' && i.status !== 'void')
        .reduce((s, i) => s + i.paidKes, 0);

      res.json({
        kpis: {
          unmatchedDarajaCount: unmatchedDaraja.length,
          pendingPaymentsCount: pendingPayments.length,
          overdueApprovalsCount: overdueApprovals.length,
          unusualDiscountsCount: unusualDiscounts.length,
          syncConflictsCount: conflicts.length,
          collectionRatePct:
            totalIssuedKes > 0 ? Math.round((totalCollectedKes / totalIssuedKes) * 100) : 100,
          totalIssuedKes,
          totalCollectedKes,
        },
        unmatchedDaraja,
        overdueApprovals,
        unusualDiscounts,
        pendingPayments,
        conflicts,
        auditLogs,
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load Owner Exceptions Dashboard.', err);
    }
  });

  // ==================== DIGITAL FORMS, SIGNATURES & ASSISTED ONBOARDING ====================
  const SIGNER_ROLES = new Set(['parent', 'guardian', 'adult_swimmer']);
  const SIGN_INPUT_TYPES = new Set(['pen', 'touch', 'mouse', 'unknown']);
  const FORM_LOCKED_STATUSES = ['rejected', 'closed', 'suspended', 'inactive'];

  async function loadFormsContext(accountId: number) {
    const account = (await db.select().from(crmAccounts).where(eq(crmAccounts.id, accountId)))[0];
    if (!account) return null;
    const swimmers = await db.select().from(crmSwimmers).where(eq(crmSwimmers.accountId, accountId));
    const signed = await db
      .select({
        id: crmSignedForms.id,
        swimmerId: crmSignedForms.swimmerId,
        formType: crmSignedForms.formType,
        templateVersion: crmSignedForms.templateVersion,
        signerName: crmSignedForms.signerName,
        signerRole: crmSignedForms.signerRole,
        captureMethod: crmSignedForms.captureMethod,
        assistedByEmail: crmSignedForms.assistedByEmail,
        signedAt: crmSignedForms.signedAt,
        contentHash: crmSignedForms.contentHash,
      })
      .from(crmSignedForms)
      .where(and(eq(crmSignedForms.accountId, accountId), eq(crmSignedForms.status, 'signed')));
    const required: Array<{ formType: FormType; swimmerId: number | null; signed: (typeof signed)[number] | null }> = [];
    required.push({
      formType: 'registration',
      swimmerId: null,
      signed: signed.find((f) => f.formType === 'registration') ?? null,
    });
    for (const sw of swimmers) {
      for (const ft of ['medical', 'consent_agreement'] as FormType[]) {
        required.push({ formType: ft, swimmerId: sw.id, signed: signed.find((f) => f.formType === ft && f.swimmerId === sw.id) ?? null });
      }
    }
    return { account, swimmers, required };
  }

  /**
   * What each form can start with. `ownAnswers` returns earlier health answers too, so it is only
   * ever true for the family itself; staff get contact details and the squad, never health data.
   */
  async function formPrefills(data: NonNullable<Awaited<ReturnType<typeof loadFormsContext>>>, ownAnswers: boolean) {
    const signed = await db.select({ formType: crmSignedForms.formType, swimmerId: crmSignedForms.swimmerId, data: crmSignedForms.formDataJson, signedAt: crmSignedForms.signedAt })
      .from(crmSignedForms).where(and(eq(crmSignedForms.accountId, data.account.id), eq(crmSignedForms.status, 'signed'))).orderBy(desc(crmSignedForms.id));
    const programmeName = await programmeNameFor(data.account);
    const kidIds = data.swimmers.map((x) => x.id);
    const records = ownAnswers && kidIds.length ? await db.select().from(crmSwimmerMedicalInfo).where(inArray(crmSwimmerMedicalInfo.swimmerId, kidIds)) : [];
    return data.required.map((r) => {
      const sw = data.swimmers.find((x) => x.id === r.swimmerId);
      const age = sw ? ageOn(sw.dob) : null;
      const last = signed.find((f) => f.formType === r.formType && f.swimmerId === r.swimmerId);
      const mine = last?.data ?? null;
      const rec = records.find((x) => x.swimmerId === r.swimmerId);
      // Signing the form also writes the record, so only a record changed AFTER the last signature is news.
      const newer = rec && (!last || rec.updatedAt.getTime() - last.signedAt.getTime() > 5_000) ? rec : null;
      return {
        ...r,
        prefill: buildPrefill(r.formType, {
          account: data.account,
          programmeName,
          registration: signed.find((f) => f.formType === 'registration')?.data ?? null,
          siblingMedical: signed.find((f) => f.formType === 'medical' && f.swimmerId !== r.swimmerId)?.data ?? null,
          previous: ownAnswers || r.formType !== 'medical' ? mine : null,
          isAdult: age !== null && age >= 18,
          reported: newer,
        }),
      };
    });
  }
  async function programmeNameFor(account: { preferredProgrammeId: number | null }): Promise<string> {
    if (account.preferredProgrammeId === null) return '';
    return (await db.select().from(academyProgrammes).where(eq(academyProgrammes.id, account.preferredProgrammeId)))[0]?.name ?? '';
  }

  function missingFormLabels(ctxForms: NonNullable<Awaited<ReturnType<typeof loadFormsContext>>>): string[] {
    return ctxForms.required
      .filter((r) => !r.signed)
      .map((r) => {
        const sw = ctxForms.swimmers.find((s) => s.id === r.swimmerId);
        return `${FORM_TEMPLATES[r.formType].title}${sw ? ` — ${sw.firstName} ${sw.lastName}` : ''}`;
      });
  }

  interface SignFormInput {
    account: typeof crmAccounts.$inferSelect;
    formType: unknown;
    swimmerId: unknown;
    data: unknown;
    signerName: unknown;
    signerRole: unknown;
    signatureImage: unknown;
    signatureInputType: unknown;
    capture: { method: 'self' | 'assisted'; uid: string; email: string; presenceConfirmed: boolean };
  }

  async function signForm(input: SignFormInput): Promise<{ error: { status: number; message: string } } | { form: typeof crmSignedForms.$inferSelect }> {
    const fail = (status: number, message: string) => ({ error: { status, message } });
    const { account } = input;
    if (FORM_LOCKED_STATUSES.includes(account.onboardingStatus)) {
      return fail(409, `This account is ${account.onboardingStatus}; forms can no longer be signed.`);
    }
    if (typeof input.formType !== 'string' || !(input.formType in FORM_TEMPLATES)) {
      return fail(400, 'Unknown form type.');
    }
    const template = FORM_TEMPLATES[input.formType as FormType];

    const accSwimmers = await db.select().from(crmSwimmers).where(eq(crmSwimmers.accountId, account.id));
    let swimmer: (typeof accSwimmers)[number] | null = null;
    if (template.scope === 'swimmer') {
      swimmer = accSwimmers.find((s) => s.id === Number(input.swimmerId)) ?? null;
      if (!swimmer) return fail(400, 'Choose a swimmer on this account for this form.');
    } else if (input.swimmerId !== null && input.swimmerId !== undefined) {
      return fail(400, 'This form belongs to the family account, not a single swimmer.');
    }

    const signerName = typeof input.signerName === 'string' ? input.signerName.trim() : '';
    if (signerName.length < 3 || signerName.length > 120) return fail(400, 'Type the signer\'s full name.');
    const signerRole = typeof input.signerRole === 'string' ? input.signerRole : '';
    if (!SIGNER_ROLES.has(signerRole)) return fail(400, 'Choose who is signing.');

    // Minors are signed for by a parent/guardian; adults sign for themselves.
    const minors = (swimmer ? [swimmer] : accSwimmers).filter((s) => {
      const a = ageOn(s.dob);
      return a !== null && a < 18;
    });
    if (signerRole === 'adult_swimmer' && minors.length > 0) {
      return fail(400, 'A swimmer under 18 must be signed for by a parent or legal guardian.');
    }
    if (swimmer && minors.length === 0 && signerRole !== 'adult_swimmer') {
      return fail(400, 'A swimmer aged 18 or over signs their own form.');
    }

    // Keep only known, visible fields (no arbitrary keys stored), trimmed and length-limited.
    const raw = (input.data && typeof input.data === 'object' ? input.data : {}) as Record<string, unknown>;
    const clean: Record<string, unknown> = {};
    for (const section of template.sections) {
      for (const f of section.fields) {
        if (f.type === 'statement' || !isVisible(f, raw)) continue;
        const v = raw[f.key];
        if (v !== undefined && v !== null) clean[f.key] = String(v).trim().slice(0, 2000);
      }
    }
    // The squad on the agreement is the one the family chose, not whatever was typed.
    if (template.type === 'consent_agreement') {
      const chosen = await programmeNameFor(account);
      if (chosen) clean['programme'] = chosen;
    }
    clean['__ack'] = Array.isArray(raw['__ack']) ? (raw['__ack'] as unknown[]).map((x) => x === true) : [];
    const problems = validateFormData(template, clean);
    if (problems.length > 0) return fail(400, problems[0]!);

    const sig = input.signatureImage;
    if (
      typeof sig !== 'string' ||
      !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(sig) ||
      sig.length < 1500 ||
      sig.length > 400_000
    ) {
      return fail(400, 'A drawn signature is required.');
    }
    const inputType = typeof input.signatureInputType === 'string' && SIGN_INPUT_TYPES.has(input.signatureInputType)
      ? input.signatureInputType
      : 'unknown';
    if (input.capture.method === 'assisted' && !input.capture.presenceConfirmed) {
      return fail(400, 'Confirm that the signer was present and signed on this device.');
    }

    const contentHash = createHash('sha256')
      .update(
        canonicalJson({
          formType: template.type,
          version: template.version,
          accountId: account.id,
          swimmerId: swimmer?.id ?? null,
          data: clean,
          signerName,
          signerRole,
          signature: createHash('sha256').update(sig).digest('hex'),
        }),
      )
      .digest('hex');

    const saved = await db.transaction(async (tx) => {
      await tx
        .update(crmSignedForms)
        .set({ status: 'superseded' })
        .where(
          and(
            eq(crmSignedForms.accountId, account.id),
            eq(crmSignedForms.formType, template.type),
            eq(crmSignedForms.status, 'signed'),
            swimmer ? eq(crmSignedForms.swimmerId, swimmer.id) : isNull(crmSignedForms.swimmerId),
          ),
        );
      const inserted = await tx
        .insert(crmSignedForms)
        .values({
          accountId: account.id,
          swimmerId: swimmer?.id ?? null,
          formType: template.type,
          templateVersion: template.version,
          status: 'signed',
          formDataJson: clean,
          signerName,
          signerRole,
          signatureImage: sig,
          signatureInputType: inputType,
          contentHash,
          captureMethod: input.capture.method,
          assistedByUid: input.capture.method === 'assisted' ? input.capture.uid : '',
          assistedByEmail: input.capture.method === 'assisted' ? input.capture.email : '',
          presenceConfirmed: input.capture.presenceConfirmed,
        })
        .returning();

      // Contacts corrected on the registration form become the contacts staff see.
      if (template.type === 'registration') {
        const v = (k: string) => String(clean[k] ?? '');
        await tx.update(crmAccounts).set({
          guardianRelationship: v('relationship'), emergencyContactName: v('ecName'), emergencyContactPhone: v('ecPhone'), emergencyContactRelationship: v('ecRelationship'),
        }).where(eq(crmAccounts.id, account.id));
      }

      // Keep the restricted medical record in step with the signed medical form.
      if (template.type === 'medical' && swimmer) {
        // Everything ticked "Yes", from medical history AND swimming-related health, plus the written details.
        const yesLabels = [
          ...template.sections.flatMap((sec) => sec.fields)
            .filter((f) => f.type === 'yesno' && /^(mh|sw)/.test(f.key) && clean[f.key] === 'Yes')
            .map((f) => f.label),
          ...[clean['mhDetails'], clean['swDetails'], clean['currentRestrictionDetails']].filter(Boolean).map(String),
        ];
        const allergies =
          clean['hasAllergies'] === 'Yes'
            ? [clean['allergyFood'], clean['allergyMedication'], clean['allergyOther']].filter(Boolean).join('; ') || 'Reported (see signed form)'
            : 'None reported';
        const medRow = {
          allergies,
          conditions: yesLabels.length ? yesLabels.join('; ') : 'None reported',
          medications: clean['onMedication'] === 'Yes' ? String(clean['medName'] ?? 'Reported') : 'None',
          doctorName: '',
          doctorPhone: '',
          notes: String(clean['emInstructions'] ?? ''),
          updatedByEmail: input.capture.email,
          updatedAt: new Date(),
        };
        const existing = await tx.select().from(crmSwimmerMedicalInfo).where(eq(crmSwimmerMedicalInfo.swimmerId, swimmer.id));
        if (existing[0]) {
          await tx.update(crmSwimmerMedicalInfo).set({ ...medRow, doctorName: existing[0].doctorName, doctorPhone: existing[0].doctorPhone }).where(eq(crmSwimmerMedicalInfo.swimmerId, swimmer.id));
        } else {
          await tx.insert(crmSwimmerMedicalInfo).values({ swimmerId: swimmer.id, ...medRow });
        }
      }

      await tx.insert(opsAuditLogs).values({
        actorUid: input.capture.uid,
        actorEmail: input.capture.email,
        action: input.capture.method === 'assisted' ? 'FORM_SIGNED_ASSISTED' : 'FORM_SIGNED',
        targetType: 'crm_signed_forms',
        targetId: String(inserted[0]!.id),
        details: `${template.title} v${template.version} for account ${account.accountCode}${swimmer ? ` / swimmer ${swimmer.id}` : ''}; signer ${signerName} (${signerRole}); input ${inputType}; hash ${contentHash.slice(0, 16)}`,
      });
      return inserted[0]!;
    });
    return { form: saved };
  }

  /** One signature can cover the consent agreement of several children. Health forms are always one per swimmer. */
  async function signForms(input: SignFormInput, alsoRaw: unknown): Promise<{ error: { status: number; message: string } } | { formIds: number[]; contentHash: string }> {
    const also = Array.isArray(alsoRaw) ? [...new Set(alsoRaw.map(Number))].filter((x) => x !== Number(input.swimmerId)) : [];
    if (also.length > 0) {
      if (input.formType !== 'consent_agreement') return { error: { status: 400, message: 'Only the consent agreement can be signed for several swimmers at once.' } };
      const kids = await db.select().from(crmSwimmers).where(eq(crmSwimmers.accountId, input.account.id));
      const ok = also.every((id) => { const k = kids.find((x) => x.id === id); const a = k ? ageOn(k.dob) : null; return a !== null && a < 18; });
      if (!ok || input.signerRole === 'adult_swimmer') return { error: { status: 400, message: 'One signature can only cover swimmers under 18 on your own account.' } };
    }
    const formIds: number[] = [];
    let contentHash = '';
    for (const swimmerId of [input.swimmerId, ...also]) {
      const out = await signForm({ ...input, swimmerId });
      if ('error' in out) return out;
      formIds.push(out.form.id);
      contentHash ||= out.form.contentHash;
    }
    return { formIds, contentHash };
  }

  async function ownAccount(uid: string) {
    const ctx = await getUserContext(uid);
    if (!ctx) return null;
    const acc = await accountOf(db, ctx.user.id);
    return acc ? { ctx, account: acc } : null;
  }

  // ---- Parent: list, sign, view ----
  app.get('/api/parent/forms', requireAuth, async (req: AuthRequest, res) => {
    try {
      const own = await ownAccount(req.user!.uid);
      if (!own) return sendSafeError(res, 404, 'No parent account linked.');
      const data = await loadFormsContext(own.account.id);
      res.json({
        account: { id: data!.account.id, accountCode: data!.account.accountCode, guardianName: data!.account.guardianName, guardianPhone: data!.account.guardianPhone, guardianEmail: data!.account.guardianEmail, emergencyContactName: data!.account.emergencyContactName, emergencyContactPhone: data!.account.emergencyContactPhone, onboardingStatus: data!.account.onboardingStatus },
        swimmers: data!.swimmers.map((s) => ({ id: s.id, firstName: s.firstName, lastName: s.lastName, dob: s.dob })),
        required: await formPrefills(data!, true),
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load your documents.', err);
    }
  });

  app.post('/api/parent/forms/sign', requireAuth, async (req: AuthRequest, res) => {
    try {
      const own = await ownAccount(req.user!.uid);
      if (!own) return sendSafeError(res, 404, 'No parent account linked.');
      const b = req.body as Record<string, unknown>;
      const result = await signForms({
        account: own.account,
        formType: b['formType'],
        swimmerId: b['swimmerId'] ?? null,
        data: b['data'],
        signerName: b['signerName'],
        signerRole: b['signerRole'],
        signatureImage: b['signatureImage'],
        signatureInputType: b['signatureInputType'],
        capture: { method: 'self', uid: req.user!.uid, email: own.ctx.user.email, presenceConfirmed: true },
      }, b['alsoSwimmerIds']);
      if ('error' in result) return sendSafeError(res, result.error.status, result.error.message);
      res.json({ ok: true, formId: result.formIds[0], formIds: result.formIds, contentHash: result.contentHash });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to save the signed form.', err);
    }
  });

  app.get('/api/parent/forms/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const own = await ownAccount(req.user!.uid);
      if (!own) return sendSafeError(res, 404, 'No parent account linked.');
      const form = (await db.select().from(crmSignedForms).where(eq(crmSignedForms.id, Number(req.params['id']))))[0];
      if (!form || form.accountId !== own.account.id) return sendSafeError(res, 404, 'Form not found.');
      const swimmer = form.swimmerId ? (await db.select().from(crmSwimmers).where(eq(crmSwimmers.id, form.swimmerId)))[0] : null;
      res.json({ form, swimmer: swimmer ? { id: swimmer.id, firstName: swimmer.firstName, lastName: swimmer.lastName, dob: swimmer.dob } : null, account: { accountCode: own.account.accountCode } });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load the form.', err);
    }
  });

  // ---- Admin: view a family's documents ----
  app.get('/api/admin/forms/:accountId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:clients');
      if (!ctx) return;
      const data = await loadFormsContext(Number(req.params['accountId']));
      if (!data || !branchAllowed(ctx, data.account.branchId)) return sendSafeError(res, 404, 'Account not found.');
      res.json({
        account: data.account,
        swimmers: data.swimmers.map((s) => ({ id: s.id, firstName: s.firstName, lastName: s.lastName, dob: s.dob, kitWish: s.kitWish })),
        required: await formPrefills(data, false),
        missing: missingFormLabels(data),
        canViewMedical: can(ctx.active, 'admin:medical_view'),
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load the family\'s documents.', err);
    }
  });

  app.get('/api/admin/forms/view/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:clients');
      if (!ctx) return;
      const form = (await db.select().from(crmSignedForms).where(eq(crmSignedForms.id, Number(req.params['id']))))[0];
      const account = form ? (await db.select().from(crmAccounts).where(eq(crmAccounts.id, form.accountId)))[0] : undefined;
      if (!form || !account || !branchAllowed(ctx, account.branchId)) return sendSafeError(res, 404, 'Form not found.');
      if (form.formType === 'medical') {
        if (!can(ctx.active, 'admin:medical_view')) {
          return sendSafeError(res, 403, 'Your role cannot view medical forms.');
        }
        await db.insert(opsAuditLogs).values({
          actorUid: req.user!.uid,
          actorEmail: ctx.user.email,
          action: 'VIEW_SIGNED_MEDICAL_FORM',
          targetType: 'crm_signed_forms',
          targetId: String(form.id),
          details: `Viewed signed medical form for account ${account.accountCode} as ${ctx.active.role}`,
        });
      }
      const swimmer = form.swimmerId ? (await db.select().from(crmSwimmers).where(eq(crmSwimmers.id, form.swimmerId)))[0] : null;
      res.json({ form, swimmer: swimmer ? { id: swimmer.id, firstName: swimmer.firstName, lastName: swimmer.lastName, dob: swimmer.dob } : null, account: { accountCode: account.accountCode } });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load the form.', err);
    }
  });

  // ---- Admin-assisted onboarding ----
  async function assistedAccount(req: AuthRequest, res: Response, accountId: number) {
    const ctx = await requirePrivilegedStaff(req, res, 'admin:assisted_onboard');
    if (!ctx) return null;
    const account = (await db.select().from(crmAccounts).where(eq(crmAccounts.id, accountId)))[0];
    if (!account || !branchAllowed(ctx, account.branchId)) {
      sendSafeError(res, 404, 'Account not found.');
      return null;
    }
    // Staff may only edit accounts that were opened as assisted onboardings, and only before review.
    if (!account.assistedByEmail) {
      sendSafeError(res, 403, 'Only accounts opened through assisted onboarding can be completed by staff.');
      return null;
    }
    if (!['draft', 'info_requested'].includes(account.onboardingStatus)) {
      sendSafeError(res, 409, `This account is "${account.onboardingStatus}" and can no longer be edited here.`);
      return null;
    }
    return { ctx, account };
  }

  app.post('/api/admin/assisted/accounts', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:assisted_onboard');
      if (!ctx) return;
      const b = req.body as Record<string, unknown>;
      const guardianName = String(b['guardianName'] ?? '').trim();
      const guardianPhone = String(b['guardianPhone'] ?? '').trim();
      const guardianEmail = String(b['guardianEmail'] ?? '').trim().toLowerCase();
      if (guardianName.length < 3 || guardianPhone.length < 7 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guardianEmail)) {
        return sendSafeError(res, 400, 'Guardian name, phone and a valid email are required.');
      }
      const branchId = (await resolveValidBranchId(b['branchId'], false)) ?? 1;
      if (!branchAllowed(ctx, branchId)) return sendSafeError(res, 403, 'You cannot open accounts at that branch.');

      const existingUser = await findUserByEmail(db, guardianEmail);
      if (existingUser && existingUser.status !== 'active') return sendSafeError(res, 409, 'That sign-in has been deactivated. A superadmin can restore it on the Users page.');
      // A client who already signed in has an empty account waiting. Staff fill that one in.
      let blank: typeof crmAccounts.$inferSelect | undefined;
      if (existingUser) {
        mustBeConfirmed(existingUser);
        const has = await accountOf(db, existingUser.id);
        if (has && (await isBlankAccount(db, has))) blank = has;
        else if (has) return sendSafeError(res, 409, `This email already has account ${has.accountCode}. Open it instead.`);
      }
      // A placeholder user is created now and claimed automatically when the parent later
      // signs in with this verified email address.
      const owner =
        existingUser ??
        (await db.insert(users).values({ uid: `pending:${guardianEmail}`, email: guardianEmail, displayName: guardianName }).returning())[0]!;
      const programmeId = Number(b['preferredProgrammeId']) || null;
      const packageId = Number(b['preferredPackageId']) || null;
      const [progRow, pkgRow] = await Promise.all([
        programmeId ? db.select().from(academyProgrammes).where(eq(academyProgrammes.id, programmeId)).then((r) => r[0]) : undefined,
        packageId ? db.select().from(academyPackages).where(eq(academyPackages.id, packageId)).then((r) => r[0]) : undefined,
      ]);
      if (programmeId && progRow?.branchId !== branchId) return sendSafeError(res, 400, 'Choose a squad at that branch.');
      if (packageId && (!pkgRow || pkgRow.programmeId !== programmeId)) return sendSafeError(res, 400, 'Choose a package for that squad.');
      const guardianRelationship = RELATIONSHIPS.includes(String(b['guardianRelationship'])) ? String(b['guardianRelationship']) : '';
      const details = {
        branchId, guardianName, guardianPhone, guardianEmail,
        whatsappNumber: String(b['whatsappNumber'] ?? guardianPhone).trim() || guardianPhone,
        guardianRelationship, preferredProgrammeId: programmeId, preferredPackageId: packageId, assistedByEmail: ctx.user.email,
      };
      const inserted = blank
        ? await db.update(crmAccounts).set(details).where(and(eq(crmAccounts.id, blank.id), eq(crmAccounts.onboardingStatus, 'draft'), eq(crmAccounts.guardianPhone, ''))).returning()
        : await db.insert(crmAccounts).values({ ...details, ownerUserId: owner.id, accountCode: await freeAccountCode(db, Math.floor(1200 + Math.random() * 8700)), emergencyContactName: '', emergencyContactPhone: '', onboardingStatus: 'draft' }).returning();
      if (!inserted[0]) return sendSafeError(res, 409, 'The client is filling in their own sign-up right now. Let them finish, or refresh and open their account.');
      if (!blank) await db.insert(commsPreferences).values({ accountId: inserted[0].id, preferredChannel: 'whatsapp' });
      await db.insert(opsAuditLogs).values({
        actorUid: req.user!.uid,
        actorEmail: ctx.user.email,
        action: 'ASSISTED_ACCOUNT_OPENED',
        targetType: 'crm_accounts',
        targetId: String(inserted[0]!.id),
        details: `Opened assisted onboarding for ${guardianEmail} at branch ${branchId}`,
      });
      res.json({ account: inserted[0] });
    } catch (err) {
      if (err instanceof HttpError) return sendSafeError(res, err.status, err.message);
      sendSafeError(res, 500, 'Failed to open the assisted account.', err);
    }
  });

  app.post('/api/admin/assisted/accounts/:id/swimmers', requireAuth, async (req: AuthRequest, res) => {
    try {
      const found = await assistedAccount(req, res, Number(req.params['id']));
      if (!found) return;
      const b = req.body as Record<string, unknown>;
      const firstName = String(b['firstName'] ?? '').trim();
      const lastName = String(b['lastName'] ?? '').trim();
      const dob = String(b['dob'] ?? '').trim();
      const age = ageOn(dob);
      if (!firstName || !lastName || age === null || age < 1 || age > 100) {
        return sendSafeError(res, 400, 'Swimmer first name, last name and a valid date of birth are required.');
      }
      const existing = await db.select().from(crmSwimmers).where(eq(crmSwimmers.accountId, found.account.id));
      if (existing.length >= 10) return sendSafeError(res, 400, 'An account can hold up to 10 swimmers.');
      if (existing.some((s) => s.firstName.toLowerCase() === firstName.toLowerCase() && s.dob === dob)) {
        return sendSafeError(res, 409, 'This swimmer is already on the account.');
      }
      const inserted = await db
        .insert(crmSwimmers)
        .values({ accountId: found.account.id, firstName, lastName, dob, gender: String(b['gender'] ?? '').trim(), swimCloudUrl: String(b['swimCloudUrl'] ?? '').trim(), enrolmentStatus: 'pending' })
        .returning();
      await db.insert(opsAuditLogs).values({
        actorUid: req.user!.uid,
        actorEmail: found.ctx.user.email,
        action: 'ASSISTED_SWIMMER_ADDED',
        targetType: 'crm_swimmers',
        targetId: String(inserted[0]!.id),
        details: `Added swimmer to assisted account ${found.account.accountCode}`,
      });
      res.json({ swimmer: inserted[0] });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to add the swimmer.', err);
    }
  });

  app.post('/api/admin/assisted/forms/sign', requireAuth, async (req: AuthRequest, res) => {
    try {
      const b = req.body as Record<string, unknown>;
      const found = await assistedAccount(req, res, Number(b['accountId']));
      if (!found) return;
      const result = await signForms({
        account: found.account,
        formType: b['formType'],
        swimmerId: b['swimmerId'] ?? null,
        data: b['data'],
        signerName: b['signerName'],
        signerRole: b['signerRole'],
        signatureImage: b['signatureImage'],
        signatureInputType: b['signatureInputType'],
        capture: { method: 'assisted', uid: req.user!.uid, email: found.ctx.user.email, presenceConfirmed: b['presenceConfirmed'] === true },
      }, b['alsoSwimmerIds']);
      if ('error' in result) return sendSafeError(res, result.error.status, result.error.message);
      res.json({ ok: true, formId: result.formIds[0], formIds: result.formIds, contentHash: result.contentHash });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to save the signed form.', err);
    }
  });

  app.post('/api/admin/assisted/accounts/:id/submit', requireAuth, async (req: AuthRequest, res) => {
    try {
      const found = await assistedAccount(req, res, Number(req.params['id']));
      if (!found) return;
      const data = await loadFormsContext(found.account.id);
      if (!data || data.swimmers.length === 0) {
        return sendSafeError(res, 400, 'Add at least one swimmer before submitting.');
      }
      const noKit = (await joiningTees()).length === 0 ? undefined : data.swimmers.find((x) => !x.kitWish);
      if (noKit) return sendSafeError(res, 409, `Choose a joining t-shirt for ${noKit.firstName}.`);
      const missing = missingFormLabels(data);
      if (missing.length > 0) {
        return sendSafeError(res, 409, `Signed documents are still missing: ${missing.join('; ')}.`);
      }
      const reg = (await db.select().from(crmSignedForms).where(and(eq(crmSignedForms.accountId, found.account.id), eq(crmSignedForms.formType, 'registration'), eq(crmSignedForms.status, 'signed'))))[0]!;
      const rd = reg.formDataJson;
      await db
        .update(crmAccounts)
        .set({
          onboardingStatus: 'pending_approval',
          submittedAt: new Date(),
          emergencyContactName: String(rd['ecName'] ?? ''),
          emergencyContactPhone: String(rd['ecPhone'] ?? ''),
        })
        .where(eq(crmAccounts.id, found.account.id));
      await db.insert(crmConsents).values({
        accountId: found.account.id,
        safeguardingAccepted: true,
        dataPrivacyAccepted: true,
        photoMediaOptIn: false,
        signedByName: reg.signerName,
      });
      await db.insert(opsAuditLogs).values({
        actorUid: req.user!.uid,
        actorEmail: found.ctx.user.email,
        action: 'ASSISTED_ACCOUNT_SUBMITTED',
        targetType: 'crm_accounts',
        targetId: String(found.account.id),
        details: `Submitted assisted onboarding for approval; all ${data.required.length} required documents signed`,
      });
      res.json({ ok: true, onboardingStatus: 'pending_approval' });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to submit the assisted onboarding.', err);
    }
  });

  // ==================== OPERATIONS: PAYMENT CHANNEL, SLOTS, ATTENDANCE LOG, CALENDAR ====================
  // Staff access for coach AND admin accounts. Admin roles must have passed MFA; coaches are
  // confined to the venue on their membership.
  async function requireStaffScope(req: AuthRequest, res: Response, capability: string) {
    const ctx = await getUserContext(req.user!.uid);
    if (!ctx) {
      sendSafeError(res, 404, 'User not initialized.');
      return null;
    }
    const active = ctx.memberships.find((m) => m.isActive);
    if (!active || !STAFF_ROLES.has(active.role)) {
      sendSafeError(res, 403, 'Staff role required.');
      return null;
    }
    if (PRIVILEGED_ROLES.has(active.role) && !mfaSatisfied(req.user, ctx.user.mfaVerifiedAt)) {
      sendSafeError(res, 403, 'MFA verification required for privileged staff actions.');
      return null;
    }
    if (!can(active, capability)) {
      sendSafeError(res, 403, 'Your role does not have permission for this action.');
      return null;
    }
    const orgWide = ORG_WIDE_ROLES.has(active.role);
    if (!orgWide && active.branchId === null) {
      sendSafeError(res, 403, 'Your account is not assigned to a venue yet.');
      return null;
    }
    const scopeBranchId: number | null = orgWide ? null : active.branchId;
    return { ...ctx, active, scopeBranchId, orgWide };
  }

  function auditRow(req: AuthRequest, email: string, action: string, targetType: string, targetId: string | number, details: string) {
    return { actorUid: req.user!.uid, actorEmail: email, action, targetType, targetId: String(targetId), details };
  }

  /** Every payment method families at this venue should see. A venue's own details replace the default of the same kind. */
  async function channelsFor(branchId: number | null) {
    const rows = await db.select().from(billingPaymentChannels).where(eq(billingPaymentChannels.status, 'active'));
    return CHANNEL_TYPES.map((t) => rows.find((r) => r.channelType === t && branchId !== null && r.branchId === branchId) ?? rows.find((r) => r.channelType === t && r.branchId === null))
      .filter((r): r is NonNullable<typeof r> => !!r?.visible)
      .map((c) => ({ channelType: c.channelType, shortcode: c.shortcode, accountNumber: c.accountNumber, bankName: c.bankName, displayName: c.displayName, instructions: c.instructions }));
  }

  // ---- Payment methods (Till, Paybill, Send Money, bank) ----
  app.get('/api/parent/payment-channel', requireAuth, async (req: AuthRequest, res) => {
    try {
      const own = await ownAccount(req.user!.uid);
      if (!own) return sendSafeError(res, 404, 'No parent account linked.');
      const channels = await channelsFor(own.account.branchId);
      res.json({ channels, channel: channels[0] ?? null });
    } catch (err) {
      sendSafeError(res, 500, 'Unable to load payment details.', err);
    }
  });

  app.post('/api/admin/payment-channels/:id/visibility', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'finance:payment_settings');
      if (!ctx) return;
      const visible = (req.body as { visible?: unknown } | undefined)?.visible;
      if (typeof visible !== 'boolean') return sendSafeError(res, 400, 'Choose show or hide.');
      const row = (await db.select().from(billingPaymentChannels).where(eq(billingPaymentChannels.id, Number(req.params['id']) || 0)))[0];
      // branchAllowed is not used for the default row: only organisation-wide roles may change what every venue shows.
      if (!row || row.status !== 'active' || (ctx.scopeBranchId !== null && row.branchId !== ctx.scopeBranchId)) return sendSafeError(res, 404, 'Payment method not found.');
      await db.update(billingPaymentChannels).set({ visible }).where(eq(billingPaymentChannels.id, row.id));
      await db.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, visible ? 'PAYMENT_CHANNEL_SHOWN' : 'PAYMENT_CHANNEL_HIDDEN', 'billing_payment_channels', row.id, `${row.channelType} ${row.shortcode} ${visible ? 'shown to' : 'hidden from'} families`));
      res.json({ ok: true });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to change what families see.', err);
    }
  });

  app.get('/api/admin/payment-channels', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'finance:payment_settings');
      if (!ctx) return;
      const [rows, branches] = await Promise.all([
        db.select().from(billingPaymentChannels).orderBy(desc(billingPaymentChannels.id)),
        db.select().from(coreBranches).orderBy(asc(coreBranches.id)),
      ]);
      res.json({
        channels: rows.filter((r) => r.branchId === null || branchAllowed(ctx, r.branchId)),
        branches: branches.filter((b) => branchAllowed(ctx, b.id)),
        canApprove: can(ctx.active, 'finance:payment_approve'),
        canEditOrgDefault: ctx.scopeBranchId === null,
        selfApprovalAllowed: selfApprovalOk(ctx.active),
        me: ctx.user.email,
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load payment channels.', err);
    }
  });

  app.post('/api/admin/payment-channels', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'finance:payment_settings');
      if (!ctx) return;
      const body = req.body as { branchId?: number | null; channelType?: unknown; shortcode?: unknown; accountNumber?: unknown; displayName?: unknown; instructions?: unknown };
      const v = validatePaymentChannel(body);
      if (!v.value) return sendSafeError(res, 400, v.errors.join(' '));
      const branchId = body.branchId === null || body.branchId === undefined || body.branchId === 0 ? null : Number(body.branchId);
      if (branchId === null && ctx.scopeBranchId !== null) {
        return sendSafeError(res, 403, 'Only organisation-wide roles can change the default payment channel.');
      }
      if (branchId !== null) {
        const branch = (await db.select().from(coreBranches).where(eq(coreBranches.id, branchId)))[0];
        if (!branch || !branchAllowed(ctx, branchId)) return sendSafeError(res, 403, 'You cannot change payment details for that venue.');
      }
      const pending = await db
        .select()
        .from(billingPaymentChannels)
        .where(eq(billingPaymentChannels.status, 'pending'));
      if (pending.some((p) => p.branchId === branchId && p.channelType === v.value!.channelType)) {
        return sendSafeError(res, 409, 'A change to this payment method is already waiting for approval.');
      }
      const created = await db
        .insert(billingPaymentChannels)
        .values({
          branchId,
          channelType: v.value.channelType,
          shortcode: v.value.shortcode,
          accountNumber: v.value.accountNumber,
          bankName: v.value.bankName ?? '',
          displayName: v.value.displayName,
          instructions: v.value.instructions,
          status: 'pending',
          proposedByUid: req.user!.uid,
          proposedByEmail: ctx.user.email,
        })
        .returning();
      await db.insert(opsAuditLogs).values(
        auditRow(req, ctx.user.email, 'PAYMENT_CHANNEL_PROPOSED', 'billing_payment_channels', created[0]!.id,
          `Proposed ${v.value.channelType} ${v.value.shortcode} for ${branchId === null ? 'all venues' : `branch ${branchId}`}`),
      );
      res.json({ channel: created[0] });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to propose payment channel.', err);
    }
  });

  app.post('/api/admin/payment-channels/:id/decide', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'finance:payment_approve');
      if (!ctx) return;
      const id = Number(req.params['id']);
      const { decision, reason } = req.body as { decision?: string; reason?: string };
      if (decision !== 'approve' && decision !== 'reject') return sendSafeError(res, 400, 'Decision must be approve or reject.');
      if (decision === 'reject' && (!reason || reason.trim().length < 3)) {
        return sendSafeError(res, 400, 'Please give a reason for rejecting.');
      }
      const row = (await db.select().from(billingPaymentChannels).where(eq(billingPaymentChannels.id, id)))[0];
      if (!row || (row.branchId !== null && !branchAllowed(ctx, row.branchId))) {
        return sendSafeError(res, 404, 'Payment channel change not found.');
      }
      if (row.status !== 'pending') return sendSafeError(res, 409, 'This change has already been decided.');
      const selfApproval = row.proposedByUid === req.user!.uid;
      if (selfApproval && decision === 'approve' && !selfApprovalOk(ctx.active)) {
        return sendSafeError(res, 403, 'A different approver must activate this change. You proposed it.');
      }
      let previous: string | null = null;
      await db.transaction(async (tx) => {
        if (decision === 'approve') {
          const current = (await tx.select().from(billingPaymentChannels).where(eq(billingPaymentChannels.status, 'active')))
            .filter((c) => c.branchId === row.branchId && c.channelType === row.channelType);
          for (const c of current) {
            previous = `${c.channelType} ${c.shortcode}`;
            await tx.update(billingPaymentChannels).set({ status: 'retired', retiredAt: new Date() }).where(eq(billingPaymentChannels.id, c.id));
          }
          await tx.update(billingPaymentChannels).set({
            status: 'active',
            approvedByUid: req.user!.uid,
            approvedByEmail: ctx.user.email,
            activatedAt: new Date(),
            decisionReason: (reason ?? '').trim(),
          }).where(eq(billingPaymentChannels.id, id));
        } else {
          await tx.update(billingPaymentChannels).set({
            status: 'rejected',
            approvedByUid: req.user!.uid,
            approvedByEmail: ctx.user.email,
            decisionReason: (reason ?? '').trim(),
          }).where(eq(billingPaymentChannels.id, id));
        }
        await tx.insert(opsAuditLogs).values(
          auditRow(req, ctx.user.email,
            decision === 'approve' ? (selfApproval ? 'PAYMENT_CHANNEL_SELF_ACTIVATED' : 'PAYMENT_CHANNEL_ACTIVATED') : 'PAYMENT_CHANNEL_REJECTED',
            'billing_payment_channels', id,
            `${decision === 'approve' ? 'Activated' : 'Rejected'} ${row.channelType} ${row.shortcode} for ${row.branchId === null ? 'all venues' : `branch ${row.branchId}`}${previous ? ` (replaces ${previous})` : ''}${reason ? `: ${reason}` : ''}`),
        );
      });
      res.json({ ok: true });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to decide payment channel change.', err);
    }
  });

  // ---- Slots ----
  const SLOT_FIELDS = ['title', 'dayOfWeek', 'startTime', 'endTime', 'laneFrom', 'laneTo', 'capacity', 'effectiveFrom', 'effectiveTo'] as const;

  async function slotConflictsWith(candidate: SlotShape, ignoreId?: number) {
    const rows = await db.select().from(opsSlots).where(eq(opsSlots.branchId, candidate.branchId));
    return findSlotConflicts(
      { ...candidate, id: ignoreId },
      rows.filter((r) => r.status !== 'closed'),
    );
  }

  app.get('/api/staff/slots', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireStaffScope(req, res, 'ops:slots_view');
      if (!ctx) return;
      const [slots, bookings, programmes, branches, groups] = await Promise.all([
        db.select().from(opsSlots).orderBy(asc(opsSlots.branchId), asc(opsSlots.dayOfWeek), asc(opsSlots.startTime)),
        db.select().from(opsSlotBookings).where(inArray(opsSlotBookings.status, ['booked', 'waitlist'])),
        db.select().from(academyProgrammes).orderBy(asc(academyProgrammes.id)),
        db.select().from(coreBranches).orderBy(asc(coreBranches.id)),
        db.select().from(trainingGroups),
      ]);
      const scoped = slots.filter((s) => branchAllowed(ctx, s.branchId));
      res.json({
        slots: scoped.map((s) => ({
          ...s,
          bookedCount: bookings.filter((b) => b.slotId === s.id && b.status === 'booked').length,
          waitlistCount: bookings.filter((b) => b.slotId === s.id && b.status === 'waitlist').length,
        })),
        programmes: programmes.filter((p) => branchAllowed(ctx, p.branchId)),
        branches: branches.filter((b) => branchAllowed(ctx, b.id)),
        groups: groups.filter((g) => branchAllowed(ctx, g.branchId)),
        canManage: can(ctx.active, 'ops:slots_manage'),
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load slots.', err);
    }
  });

  app.post('/api/staff/slots', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireStaffScope(req, res, 'ops:slots_manage');
      if (!ctx) return;
      const b = req.body as Record<string, unknown>;
      const branchId = Number(b['branchId']);
      const programmeId = Number(b['programmeId']);
      const days = Array.isArray(b['days']) ? [...new Set((b['days'] as unknown[]).map(Number))].sort() : [Number(b['dayOfWeek'])];
      if (days.length === 0 || days.length > 7) return sendSafeError(res, 400, 'Choose at least one day.');
      const candidates = days.map((dayOfWeek) => ({
        branchId,
        title: typeof b['title'] === 'string' ? b['title'].trim() : '',
        dayOfWeek,
        startTime: b['startTime'] as string,
        endTime: b['endTime'] as string,
        laneFrom: Number(b['laneFrom']),
        laneTo: Number(b['laneTo']),
        capacity: Number(b['capacity']),
        effectiveFrom: b['effectiveFrom'] as string,
        effectiveTo: b['effectiveTo'] ? (b['effectiveTo'] as string) : null,
        status: 'active',
      }));
      const errors = candidates.flatMap((c) => validateSlotInput(c));
      if (errors.length) return sendSafeError(res, 400, [...new Set(errors)].join(' '));
      if (!branchAllowed(ctx, branchId)) return sendSafeError(res, 403, 'You cannot manage slots at that venue.');
      const programme = (await db.select().from(academyProgrammes).where(eq(academyProgrammes.id, programmeId)))[0];
      if (!programme || programme.branchId !== branchId) {
        return sendSafeError(res, 400, 'That programme is not offered at this venue.');
      }
      const slotBranch = (await db.select().from(coreBranches).where(eq(coreBranches.id, branchId)))[0];
      if (!slotBranch?.active) return sendSafeError(res, 400, 'That venue is not active.');
      // All the days are created, or none.
      for (const c of candidates) {
        const clash = (await slotConflictsWith(c))[0];
        if (clash) return sendSafeError(res, 409, `Lane clash on ${DAY_NAMES[c.dayOfWeek]} with "${clash.title}" (${clash.startTime}-${clash.endTime}, lanes ${clash.laneFrom}-${clash.laneTo}).`);
      }
      const created = await db.transaction(async (tx) => {
        const rows = await tx.insert(opsSlots).values(candidates.map((c) => ({
          ...c,
          programmeId,
          groupId: b['groupId'] ? Number(b['groupId']) : null,
          coachName: typeof b['coachName'] === 'string' ? b['coachName'].trim().slice(0, 80) : '',
          coachEmail: typeof b['coachEmail'] === 'string' ? b['coachEmail'].trim().toLowerCase().slice(0, 120) : '',
          createdByEmail: ctx.user.email,
        }))).returning();
        await tx.insert(opsAuditLogs).values(rows.map((r) => auditRow(req, ctx.user.email, 'SLOT_CREATED', 'ops_slots', r.id, `${r.title}, branch ${branchId}, ${describeSlot(r)}, lanes ${r.laneFrom}-${r.laneTo}`)));
        return rows;
      });
      res.json({ slot: created[0], slots: created });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to create slot.', err);
    }
  });

  app.patch('/api/staff/slots/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireStaffScope(req, res, 'ops:slots_manage');
      if (!ctx) return;
      const id = Number(req.params['id']);
      const existing = (await db.select().from(opsSlots).where(eq(opsSlots.id, id)))[0];
      if (!existing || !branchAllowed(ctx, existing.branchId)) return sendSafeError(res, 404, 'Slot not found.');
      const b = req.body as Record<string, unknown>;
      const merged = { ...existing } as Record<string, unknown>;
      for (const f of SLOT_FIELDS) if (b[f] !== undefined) merged[f] = b[f];
      if (b['status'] !== undefined) {
        if (!['active', 'paused', 'closed'].includes(String(b['status']))) return sendSafeError(res, 400, 'Invalid slot status.');
        merged['status'] = b['status'];
      }
      for (const f of ['dayOfWeek', 'laneFrom', 'laneTo', 'capacity']) merged[f] = Number(merged[f]);
      merged['effectiveTo'] = merged['effectiveTo'] ? merged['effectiveTo'] : null;
      const candidate = merged as unknown as typeof existing;
      const errors = validateSlotInput(candidate);
      if (errors.length) return sendSafeError(res, 400, errors.join(' '));
      const bookedNow = (await db.select().from(opsSlotBookings).where(and(eq(opsSlotBookings.slotId, id), eq(opsSlotBookings.status, 'booked')))).length;
      if (candidate.capacity < bookedNow) {
        return sendSafeError(res, 409, `Capacity cannot be below the ${bookedNow} swimmers already booked.`);
      }
      if (candidate.status !== 'closed') {
        const clash = await slotConflictsWith(candidate, id);
        if (clash.length) return sendSafeError(res, 409, `Lane clash with "${clash[0]!.title}".`);
      }
      const programmeId = b['programmeId'] === undefined ? existing.programmeId : Number(b['programmeId']);
      if (programmeId !== existing.programmeId) {
        const prog = (await db.select().from(academyProgrammes).where(eq(academyProgrammes.id, programmeId || 0)))[0];
        if (!prog || prog.branchId !== existing.branchId) return sendSafeError(res, 400, 'That programme is not offered at this venue.');
        if (bookedNow > 0) return sendSafeError(res, 409, 'Swimmers are booked here. Move them first, then change the squad.');
      }
      if (existing.kind !== 'regular') return sendSafeError(res, 409, 'Special sessions are managed on their own page.');
      const moved = ['dayOfWeek', 'startTime', 'endTime'].some((f) => candidate[f as 'startTime'] !== existing[f as 'startTime']);
      const updated = await db.transaction(async (tx) => {
      const rows = await tx
        .update(opsSlots)
        .set({
          programmeId,
          title: String(candidate.title).trim(),
          dayOfWeek: candidate.dayOfWeek,
          startTime: candidate.startTime,
          endTime: candidate.endTime,
          laneFrom: candidate.laneFrom,
          laneTo: candidate.laneTo,
          capacity: candidate.capacity,
          effectiveFrom: candidate.effectiveFrom,
          effectiveTo: candidate.effectiveTo,
          status: candidate.status,
          coachName: typeof b['coachName'] === 'string' ? b['coachName'].trim().slice(0, 80) : existing.coachName,
          coachEmail: typeof b['coachEmail'] === 'string' ? b['coachEmail'].trim().toLowerCase().slice(0, 120) : existing.coachEmail,
        })
        .where(eq(opsSlots.id, id))
        .returning();
      const closing = candidate.status === 'closed' && existing.status !== 'closed';
      const pausing = candidate.status === 'paused' && existing.status === 'active';
      const resuming = candidate.status === 'active' && existing.status === 'paused';
      // Families booked here must hear about a new time, or that they need to pick again.
      if (moved || closing || pausing || resuming) {
        const affected = await tx.select({ b: opsSlotBookings, sw: crmSwimmers, a: crmAccounts }).from(opsSlotBookings)
          .innerJoin(crmSwimmers, eq(crmSwimmers.id, opsSlotBookings.swimmerId)).innerJoin(crmAccounts, eq(crmAccounts.id, opsSlotBookings.accountId))
          .where(and(eq(opsSlotBookings.slotId, id), inArray(opsSlotBookings.status, ['booked', 'waitlist'])));
        for (const x of affected) {
          if (closing) await tx.update(opsSlotBookings).set({ status: 'cancelled', cancelledAt: new Date() }).where(eq(opsSlotBookings.id, x.b.id));
          await notifyFamily(tx, x.a, closing ? `Pick another time for ${x.sw.firstName}` : pausing ? `${x.sw.firstName}'s training is cancelled for now` : resuming && !moved ? `${x.sw.firstName}'s training is back on` : `${x.sw.firstName}'s training time has changed`,
            closing ? `${describeSlot(existing)} is no longer running. Open Training days to pick another time. It is already paid for in the plan.` : pausing ? `${describeSlot(existing)} is not running for now. We will tell you when it starts again.` : resuming && !moved ? `${describeSlot(rows[0]!)} is running again.` : `${describeSlot(existing)} is now ${describeSlot(rows[0]!)}.`, ctx.user.email, '/parent/training');
        }
      }
      await tx.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'SLOT_UPDATED', 'ops_slots', id, `${existing.title}: ${describeSlot(existing)} -> ${describeSlot(rows[0]!)}, ${rows[0]!.status}`));
      return rows;
      });
      res.json({ slot: updated[0] });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to update slot.', err);
    }
  });

  app.get('/api/staff/slots/:id/roster', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireStaffScope(req, res, 'ops:slots_view');
      if (!ctx) return;
      const id = Number(req.params['id']);
      const slot = (await db.select().from(opsSlots).where(eq(opsSlots.id, id)))[0];
      if (!slot || !branchAllowed(ctx, slot.branchId)) return sendSafeError(res, 404, 'Slot not found.');
      const [bookings, swimmers, accounts] = await Promise.all([
        db.select().from(opsSlotBookings).where(and(eq(opsSlotBookings.slotId, id), inArray(opsSlotBookings.status, ['booked', 'waitlist']))).orderBy(asc(opsSlotBookings.id)),
        db.select().from(crmSwimmers),
        db.select().from(crmAccounts),
      ]);
      res.json({
        slot,
        roster: bookings.map((bk) => {
          const sw = swimmers.find((s) => s.id === bk.swimmerId);
          const acc = accounts.find((a) => a.id === bk.accountId);
          return {
            bookingId: bk.id,
            status: bk.status,
            swimmerId: bk.swimmerId,
            swimmerName: sw ? `${sw.firstName} ${sw.lastName}` : 'Unknown',
            accountCode: acc?.accountCode ?? '',
          };
        }),
        // Candidates an admin can add: same venue, account in a bookable state, not already on this slot.
        candidates: can(ctx.active, 'ops:slots_manage')
          ? swimmers
              .filter((s) => {
                const acc = accounts.find((a) => a.id === s.accountId);
                return acc && acc.branchId === slot.branchId && BOOKABLE_ACCOUNT_STATUSES.includes(acc.onboardingStatus) &&
                  !bookings.some((bk) => bk.swimmerId === s.id);
              })
              .map((s) => ({ swimmerId: s.id, swimmerName: `${s.firstName} ${s.lastName}`, accountCode: accounts.find((a) => a.id === s.accountId)?.accountCode ?? '' }))
          : [],
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load slot roster.', err);
    }
  });

  app.post('/api/staff/slots/:id/bookings', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireStaffScope(req, res, 'ops:slots_manage');
      if (!ctx) return;
      const id = Number(req.params['id']);
      const swimmerId = Number((req.body as { swimmerId?: number }).swimmerId);
      if (!Number.isInteger(swimmerId) || swimmerId <= 0) return sendSafeError(res, 400, 'Choose a swimmer.');
      const result = await db.transaction(async (tx) => {
        // Row lock on the slot serialises concurrent bookings so capacity cannot be overrun.
        const slot = (await tx.select().from(opsSlots).where(eq(opsSlots.id, id)).for('update'))[0];
        if (!slot || !branchAllowed(ctx, slot.branchId)) return { status: 404 as const, error: 'Slot not found.' };
        if (slot.status !== 'active') return { status: 409 as const, error: 'This slot is not open for booking.' };
        if (slot.kind !== 'regular') return { status: 409 as const, error: 'Schedule a new special session to add swimmers, so they are charged for it.' };
        const swimmer = (await tx.select().from(crmSwimmers).where(eq(crmSwimmers.id, swimmerId)))[0];
        const account = swimmer ? (await tx.select().from(crmAccounts).where(eq(crmAccounts.id, swimmer.accountId)))[0] : undefined;
        if (!swimmer || !account || account.branchId !== slot.branchId) {
          return { status: 400 as const, error: 'That swimmer is not registered at this venue.' };
        }
        if (!BOOKABLE_ACCOUNT_STATUSES.includes(account.onboardingStatus)) {
          return { status: 409 as const, error: 'The family account is not approved yet.' };
        }
        const mine = await tx.select().from(opsSlotBookings).where(and(eq(opsSlotBookings.swimmerId, swimmerId), inArray(opsSlotBookings.status, ['booked', 'waitlist'])));
        if (mine.some((m) => m.slotId === id)) return { status: 409 as const, error: 'Swimmer is already on this slot.' };
        if (mine.length > 0) {
          const otherSlots = await tx.select().from(opsSlots).where(inArray(opsSlots.id, mine.map((m) => m.slotId)));
          const clash = otherSlots.find((o) => swimmerClash(slot, o));
          if (clash) return { status: 409 as const, error: `Swimmer already has "${clash.title}" at an overlapping time.` };
        }
        const booked = (await tx.select().from(opsSlotBookings).where(and(eq(opsSlotBookings.slotId, id), eq(opsSlotBookings.status, 'booked')))).length;
        const outcome = bookingOutcome(booked, slot.capacity);
        const created = await tx.insert(opsSlotBookings).values({
          slotId: id, swimmerId, accountId: account.id, status: outcome, createdByEmail: ctx.user.email,
        }).returning();
        await tx.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, outcome === 'booked' ? 'SLOT_BOOKED' : 'SLOT_WAITLISTED', 'ops_slot_bookings', created[0]!.id, `Swimmer ${swimmerId} on slot ${id} (${slot.title})`));
        return { status: 200 as const, booking: created[0] };
      });
      if (result.status !== 200) return sendSafeError(res, result.status, result.error);
      res.json({ booking: result.booking });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to book swimmer.', err);
    }
  });

  app.delete('/api/staff/slots/:id/bookings/:bookingId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireStaffScope(req, res, 'ops:slots_manage');
      if (!ctx) return;
      const id = Number(req.params['id']);
      const bookingId = Number(req.params['bookingId']);
      const result = await db.transaction(async (tx) => {
        const slot = (await tx.select().from(opsSlots).where(eq(opsSlots.id, id)).for('update'))[0];
        if (!slot || !branchAllowed(ctx, slot.branchId)) return { status: 404 as const, error: 'Slot not found.' };
        const bk = (await tx.select().from(opsSlotBookings).where(and(eq(opsSlotBookings.id, bookingId), eq(opsSlotBookings.slotId, id))))[0];
        if (!bk || bk.status === 'cancelled') return { status: 404 as const, error: 'Booking not found.' };
        if (slot.kind !== 'regular') return { status: 409 as const, error: 'Cancel the special session instead, so the charge is removed too.' };
        const promoted = await releaseBooking(tx, bk);
        await tx.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'SLOT_BOOKING_CANCELLED', 'ops_slot_bookings', bookingId, `Swimmer ${bk.swimmerId} removed from slot ${id}${promoted ? `; swimmer ${promoted} promoted from waitlist` : ''}`));
        return { status: 200 as const, promoted };
      });
      if (result.status !== 200) return sendSafeError(res, result.status, result.error);
      res.json({ ok: true, promotedSwimmerId: result.promoted });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to cancel booking.', err);
    }
  });

  // ---- Attendance log (coaches and every admin account) ----
  async function venueClosed(branchId: number, date: string): Promise<boolean> {
    const rows = await db.select().from(opsCalendarEvents).where(and(eq(opsCalendarEvents.kind, 'closure'), eq(opsCalendarEvents.status, 'active')));
    return rows.some((c) => (c.branchId === null || c.branchId === branchId) && c.startDate <= date && date <= c.endDate);
  }

  /** A booking may start later or end early (renewal with different days). */
  const bookingOn = (b: { startsOn: string | null; endsOn: string | null }, date: string) => (!b.startsOn || b.startsOn <= date) && (!b.endsOn || date <= b.endsOn);
  function slotRunsOn(slot: { dayOfWeek: number; effectiveFrom: string; effectiveTo: string | null; status: string }, date: string): boolean {
    return slot.status === 'active' && dayOfWeekOf(date) === slot.dayOfWeek && date >= slot.effectiveFrom && (!slot.effectiveTo || date <= slot.effectiveTo);
  }

  app.get('/api/staff/attendance/register', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireStaffScope(req, res, 'attendance:record');
      if (!ctx) return;
      const slotId = Number(req.query['slotId']);
      const date = String(req.query['date'] ?? todayInNairobi());
      if (!isValidDate(date)) return sendSafeError(res, 400, 'Date must be YYYY-MM-DD.');
      const slot = (await db.select().from(opsSlots).where(eq(opsSlots.id, slotId)))[0];
      if (!slot || !branchAllowed(ctx, slot.branchId)) return sendSafeError(res, 404, 'Slot not found.');
      if (!slotRunsOn(slot, date)) return sendSafeError(res, 400, 'This slot does not run on that date.');
      const [allBookings, log, swimmers, closed] = await Promise.all([
        db.select().from(opsSlotBookings).where(and(eq(opsSlotBookings.slotId, slotId), eq(opsSlotBookings.status, 'booked'))).orderBy(asc(opsSlotBookings.id)),
        db.select().from(opsAttendanceLog).where(and(eq(opsAttendanceLog.slotId, slotId), eq(opsAttendanceLog.sessionDate, date))),
        db.select({ id: crmSwimmers.id, firstName: crmSwimmers.firstName, lastName: crmSwimmers.lastName, branchId: crmAccounts.branchId, status: crmAccounts.onboardingStatus })
          .from(crmSwimmers).innerJoin(crmAccounts, eq(crmAccounts.id, crmSwimmers.accountId)).orderBy(asc(crmSwimmers.firstName), asc(crmSwimmers.lastName)),
        venueClosed(slot.branchId, date),
      ]);
      const bookings = allBookings.filter((b) => bookingOn(b, date));
      const { away, extra } = await dayChanges(slotId, date);
      const ids = new Set<number>([...bookings.map((b) => b.swimmerId), ...extra, ...log.map((l) => l.swimmerId)]);
      const venue = swimmers.filter((x) => x.branchId === slot.branchId || ids.has(x.id)).map((x) => x.id);
      const standing = slot.kind === 'regular' ? await loadStanding(db, venue) : null;
      // Shown to staff before they mark anyone: this session is not paid for.
      const unpaid = (id: number) => (standing && !extra.has(id) ? standing.problem(id, date) : null);
      const today = todayInNairobi();
      const canEditAny = can(ctx.active, 'attendance:edit');
      res.json({
        slot,
        date,
        closed,
        canEditAny,
        windowError: attendanceWindowError({ role: ctx.active.role, sessionDate: date, today, hasExisting: log.length > 0 }, canEditAny),
        entries: Array.from(ids).map((swimmerId) => {
          const sw = swimmers.find((s) => s.id === swimmerId);
          const row = log.find((l) => l.swimmerId === swimmerId);
          return {
            swimmerId,
            swimmerName: sw ? `${sw.firstName} ${sw.lastName}` : 'Unknown',
            isDropIn: row?.isDropIn ?? !(bookings.some((b) => b.swimmerId === swimmerId) || extra.has(swimmerId)),
            rollover: extra.has(swimmerId),
            away: away.has(swimmerId),
            unpaid: unpaid(swimmerId),
            status: row?.status ?? null,
            note: row?.note ?? '',
            revision: row?.revision ?? 0,
            markedByEmail: row?.markedByEmail ?? '',
            markedAt: row?.updatedAt ?? null,
          };
        }),
        // Everyone else at this venue, so nobody who turns up on another day is ever left out.
        others: swimmers.filter((x) => !ids.has(x.id) && x.branchId === slot.branchId && BOOKABLE_ACCOUNT_STATUSES.includes(x.status))
          .map((x) => ({ swimmerId: x.id, swimmerName: `${x.firstName} ${x.lastName}`, unpaid: unpaid(x.id) })),
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load register.', err);
    }
  });

  app.post('/api/staff/attendance/mark', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireStaffScope(req, res, 'attendance:record');
      if (!ctx) return;
      const { slotId, date, entries, reason } = req.body as {
        slotId?: number;
        date?: string;
        reason?: string;
        entries?: Array<{ swimmerId: number; status: string; note?: string; isDropIn?: boolean }>;
      };
      if (!Array.isArray(entries) || entries.length === 0 || entries.length > 300) {
        return sendSafeError(res, 400, 'Send between 1 and 300 attendance entries.');
      }
      const slot = (await db.select().from(opsSlots).where(eq(opsSlots.id, Number(slotId))))[0];
      if (!slot || !branchAllowed(ctx, slot.branchId)) return sendSafeError(res, 404, 'Slot not found.');
      if (!isValidDate(date) || !slotRunsOn(slot, date)) return sendSafeError(res, 400, 'This slot does not run on that date.');
      if (await venueClosed(slot.branchId, date)) return sendSafeError(res, 409, 'This session is cancelled because the pool is closed.');
      const canEditAny = can(ctx.active, 'attendance:edit');
      const today = todayInNairobi();

      const [bookings, existingRows] = await Promise.all([
        db.select().from(opsSlotBookings).where(and(eq(opsSlotBookings.slotId, slot.id), eq(opsSlotBookings.status, 'booked'))),
        db.select().from(opsAttendanceLog).where(and(eq(opsAttendanceLog.slotId, slot.id), eq(opsAttendanceLog.sessionDate, date))),
      ]);
      const windowError = attendanceWindowError({ role: ctx.active.role, sessionDate: date, today, hasExisting: existingRows.length > 0 }, canEditAny);
      if (windowError) return sendSafeError(res, 403, windowError);

      const { extra } = await dayChanges(slot.id, date);
      // Only paid sessions can be attended. Checked here so no screen, old or new, can get round it.
      const coming = entries.filter((e) => (e.status === 'present' || e.status === 'late') && !['present', 'late'].includes(existingRows.find((x) => x.swimmerId === Number(e.swimmerId))?.status ?? '')).map((e) => Number(e.swimmerId)).filter((n) => Number.isInteger(n) && !extra.has(n));
      if (slot.kind === 'regular' && coming.length > 0) {
        const standing = await loadStanding(db, coming);
        const blocked = coming.filter((id) => standing.problem(id, date) !== null);
        if (blocked.length > 0) {
          const names = await db.select({ f: crmSwimmers.firstName, l: crmSwimmers.lastName }).from(crmSwimmers).where(inArray(crmSwimmers.id, blocked));
          return sendSafeError(res, 402, `Not paid for this session: ${names.map((n) => `${n.f} ${n.l}`).join(', ')}. Ask an admin.`);
        }
      }

      const seen = new Set<number>();
      let changed = 0;
      await db.transaction(async (tx) => {
        for (const e of entries) {
          const swimmerId = Number(e.swimmerId);
          if (!Number.isInteger(swimmerId) || seen.has(swimmerId)) throw new Error('BAD_ENTRY');
          seen.add(swimmerId);
          if (!(ATTENDANCE_STATUSES as readonly string[]).includes(e.status)) throw new Error('BAD_STATUS');
          const note = typeof e.note === 'string' ? e.note.trim().slice(0, 200) : '';
          const booked = extra.has(swimmerId) || bookings.some((b) => b.swimmerId === swimmerId && bookingOn(b, date));
          const prior = existingRows.find((r) => r.swimmerId === swimmerId);
          let isDropIn = prior?.isDropIn ?? false;
          if (!booked && !prior) {
            if (!e.isDropIn) throw new Error('NOT_BOOKED');
            if (e.status !== 'present' && e.status !== 'late') throw new Error('DROPIN_PRESENT_ONLY');
            const sw = (await tx.select().from(crmSwimmers).where(eq(crmSwimmers.id, swimmerId)))[0];
            const acc = sw ? (await tx.select().from(crmAccounts).where(eq(crmAccounts.id, sw.accountId)))[0] : undefined;
            if (!acc || acc.branchId !== slot.branchId || !BOOKABLE_ACCOUNT_STATUSES.includes(acc.onboardingStatus)) throw new Error('DROPIN_INVALID');
            isDropIn = true;
          }
          if (prior) {
            if (prior.status === e.status && prior.note === note) continue;
            if (canEditAny && date < today && (!reason || reason.trim().length < 3)) throw new Error('REASON_REQUIRED');
            await tx.update(opsAttendanceLog).set({
              status: e.status, note, revision: prior.revision + 1, updatedAt: new Date(),
              markedByUid: req.user!.uid, markedByEmail: ctx.user.email, markedByRole: ctx.active.role,
            }).where(eq(opsAttendanceLog.id, prior.id));
            await tx.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'ATTENDANCE_CORRECTED', 'ops_attendance_log', prior.id,
              `Swimmer ${swimmerId} slot ${slot.id} ${date}: ${prior.status} -> ${e.status}${reason ? ` (${reason.trim().slice(0, 200)})` : ''}`));
          } else {
            await tx.insert(opsAttendanceLog).values({
              slotId: slot.id, branchId: slot.branchId, sessionDate: date, swimmerId, status: e.status, isDropIn, note,
              markedByUid: req.user!.uid, markedByEmail: ctx.user.email, markedByRole: ctx.active.role,
            });
          }
          changed++;
        }
        await tx.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'ATTENDANCE_RECORDED', 'ops_slots', slot.id, `${changed} entries for ${date}`));
      });
      res.json({ ok: true, changed });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      const friendly: Record<string, string> = {
        BAD_ENTRY: 'Each swimmer can appear once per request.',
        BAD_STATUS: 'Status must be present, late, absent or excused.',
        NOT_BOOKED: 'That swimmer is not booked on this slot. Add them as a drop-in.',
        DROPIN_PRESENT_ONLY: 'A swimmer who is not booked can only be marked present or late.',
        DROPIN_INVALID: 'That swimmer cannot be added as a drop-in at this venue.',
        REASON_REQUIRED: 'A reason is required to correct a previous day.',
      };
      if (friendly[code]) return sendSafeError(res, 400, friendly[code]!);
      sendSafeError(res, 500, 'Failed to record attendance.', err);
    }
  });

  function csvCell(v: unknown): string {
    let s = String(v ?? '');
    // Neutralise spreadsheet formula injection from user-entered text.
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  }

  app.get('/api/staff/attendance/log', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireStaffScope(req, res, 'attendance:record');
      if (!ctx) return;
      const today = todayInNairobi();
      const range = clampRange(String(req.query['from'] ?? addDays(today, -30)), String(req.query['to'] ?? today));
      if (!range) return sendSafeError(res, 400, 'Choose a valid date range.');
      const requestedBranch = req.query['branchId'] ? Number(req.query['branchId']) : null;
      const branchFilter = ctx.scopeBranchId ?? requestedBranch;
      const slotFilter = req.query['slotId'] ? Number(req.query['slotId']) : null;
      const swimmerFilter = req.query['swimmerId'] ? Number(req.query['swimmerId']) : null;
      const statusFilter = req.query['status'] ? String(req.query['status']) : null;

      const [rows, slots, swimmers, branches] = await Promise.all([
        db.select().from(opsAttendanceLog).orderBy(desc(opsAttendanceLog.sessionDate), desc(opsAttendanceLog.id)),
        db.select().from(opsSlots),
        db.select().from(crmSwimmers),
        db.select().from(coreBranches),
      ]);
      const filtered = rows
        .filter((r) => r.sessionDate >= range.from && r.sessionDate <= range.to)
        .filter((r) => branchAllowed(ctx, r.branchId))
        .filter((r) => branchFilter === null || r.branchId === branchFilter)
        .filter((r) => slotFilter === null || r.slotId === slotFilter)
        .filter((r) => swimmerFilter === null || r.swimmerId === swimmerFilter)
        .filter((r) => statusFilter === null || r.status === statusFilter)
        .slice(0, 2000)
        .map((r) => {
          const slot = slots.find((s) => s.id === r.slotId);
          const sw = swimmers.find((s) => s.id === r.swimmerId);
          return {
            id: r.id,
            sessionDate: r.sessionDate,
            slotId: r.slotId,
            slotTitle: slot?.title ?? '',
            startTime: slot?.startTime ?? '',
            venue: branches.find((b) => b.id === r.branchId)?.name ?? '',
            swimmerId: r.swimmerId,
            swimmerName: sw ? `${sw.firstName} ${sw.lastName}` : 'Unknown',
            status: r.status,
            isDropIn: r.isDropIn,
            note: r.note,
            revision: r.revision,
            markedByEmail: r.markedByEmail,
            markedByRole: r.markedByRole,
            updatedAt: r.updatedAt,
          };
        });
      if (req.query['format'] === 'csv') {
        const header = ['Date', 'Start', 'Venue', 'Slot', 'Swimmer', 'Status', 'Drop-in', 'Note', 'Revision', 'Recorded by', 'Role', 'Updated'];
        const lines = filtered.map((r) => [r.sessionDate, r.startTime, r.venue, r.slotTitle, r.swimmerName, r.status, r.isDropIn ? 'yes' : 'no', r.note, r.revision, r.markedByEmail, r.markedByRole, new Date(r.updatedAt).toISOString()].map(csvCell).join(','));
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="attendance-${range.from}-to-${range.to}.csv"`);
        await db.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'ATTENDANCE_EXPORTED', 'ops_attendance_log', `${range.from}..${range.to}`, `${filtered.length} rows`));
        return res.send([header.map(csvCell).join(','), ...lines].join('\n'));
      }
      const summary = { present: 0, late: 0, absent: 0, excused: 0 } as Record<string, number>;
      for (const r of filtered) summary[r.status] = (summary[r.status] ?? 0) + 1;
      res.json({ range, rows: filtered, summary, truncated: filtered.length >= 2000 });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load attendance log.', err);
    }
  });

  // ---- Calendar ----
  app.get('/api/calendar', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await getUserContext(req.user!.uid);
      if (!ctx) return sendSafeError(res, 404, 'User not initialized.');
      const today = todayInNairobi();
      const range = clampRange(String(req.query['from'] ?? today), String(req.query['to'] ?? addDays(today, 42)));
      if (!range) return sendSafeError(res, 400, 'Choose a valid date range.');
      const active = ctx.memberships.find((m) => m.isActive);
      const isStaff = !!active && STAFF_ROLES.has(active.role);
      const [events, slots, galas, branches] = await Promise.all([
        db.select().from(opsCalendarEvents),
        db.select().from(opsSlots),
        db.select().from(eventsGalas).where(eq(eventsGalas.active, true)),
        db.select().from(coreBranches),
      ]);
      let visibleBranchIds: number[] | null = null;
      let branchScope: number | null = null;
      let feedBookings: FeedBooking[] = [];
      let feedAssessments: FeedAssessmentRow[] = [];
      const registeredEventIds = new Set<number>();
      let canEditAll = false;
      let canEdit = false;
      if (isStaff && active) {
        canEdit = can(active, 'calendar:edit');
        canEditAll = canEdit && ORG_WIDE_ROLES.has(active.role);
        branchScope = ORG_WIDE_ROLES.has(active.role) ? null : active.branchId;
      } else {
        const mineNow = await accountOf(db, ctx.user.id);
      const accounts = mineNow ? [mineNow] : [];
        visibleBranchIds = accounts.map((a) => a.branchId);
        if (accounts.length > 0) {
          const sw = await db.select().from(crmSwimmers).where(inArray(crmSwimmers.accountId, accounts.map((a) => a.id)));
          const ids = sw.map((x) => x.id);
          const name = (id: number) => sw.find((x) => x.id === id)?.firstName ?? '';
          if (ids.length > 0) {
            const [bks, plans, regs, tests] = await Promise.all([
              db.select().from(opsSlotBookings).where(and(inArray(opsSlotBookings.swimmerId, ids), eq(opsSlotBookings.status, 'booked'))),
              db.select().from(billingSubscriptions).where(and(inArray(billingSubscriptions.swimmerId, ids), eq(billingSubscriptions.status, 'active'))),
              db.select().from(eventsRegistrations).where(inArray(eventsRegistrations.swimmerId, ids)),
              db.select().from(academyAssessments).where(and(inArray(academyAssessments.swimmerId, ids), eq(academyAssessments.status, 'scheduled'))),
            ]);
            feedBookings = bks.map((b) => {
              // Regular training shows for as long as the swimmer's plan runs.
              const mine = slots.find((x) => x.id === b.slotId)?.kind === 'regular' ? plans.filter((p) => p.swimmerId === b.swimmerId) : [];
              const until = [b.endsOn, mine.length ? mine.map((p) => p.endDate).sort().pop()! : null].filter((x): x is string => x !== null).sort()[0] ?? null;
              return { slotId: b.slotId, name: name(b.swimmerId), from: b.startsOn, to: until };
            });
            for (const x of await db.select().from(opsRolloverBookings).where(and(inArray(opsRolloverBookings.swimmerId, ids), eq(opsRolloverBookings.status, 'active')))) feedBookings.push({ slotId: x.slotId, name: name(x.swimmerId), from: x.sessionDate, to: x.sessionDate });
            for (const r of regs) registeredEventIds.add(r.eventId);
            feedAssessments = tests.map((t) => ({ id: t.id, branchId: t.branchId, name: name(t.swimmerId), scheduledFor: t.scheduledFor, coachName: t.coachName }));
          }
        }
      }
      if (isStaff) {
        const tests = await db.select({ t: academyAssessments, firstName: crmSwimmers.firstName, lastName: crmSwimmers.lastName }).from(academyAssessments).innerJoin(crmSwimmers, eq(crmSwimmers.id, academyAssessments.swimmerId)).where(eq(academyAssessments.status, 'scheduled'));
        feedAssessments = tests.filter((x) => branchScope === null || x.t.branchId === branchScope).map((x) => ({ id: x.t.id, branchId: x.t.branchId, name: `${x.firstName} ${x.lastName}`, scheduledFor: x.t.scheduledFor, coachName: x.t.coachName }));
      }
      const items = buildFeed({
        from: range.from,
        to: range.to,
        events,
        slots: slots.filter((s) => s.status === 'active'),
        galas,
        branchNames: Object.fromEntries(branches.map((b) => [b.id, b.name])),
        assessments: feedAssessments,
        viewer: { isStaff, branchScope, visibleBranchIds, bookings: feedBookings, registeredEventIds, canEditAll },
      });
      res.json({
        range,
        today,
        items,
        canEdit,
        canEditOrgWide: canEditAll,
        branches: branches.filter((b) => !isStaff || branchScope === null || b.id === branchScope).map((b) => ({ id: b.id, name: b.name })),
        scopeBranchId: branchScope,
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load calendar.', err);
    }
  });

  app.post('/api/staff/calendar', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireStaffScope(req, res, 'calendar:edit');
      if (!ctx) return;
      const body = req.body as CalendarEventInput & { branchId?: number | null };
      const v = validateCalendarEvent(body);
      if (!v.value) return sendSafeError(res, 400, v.errors.join(' '));
      if (!HAND_KINDS.includes(v.value.kind)) return sendSafeError(res, 400, 'Galas and competitions are added in Events, so families can answer.');
      const requested = body.branchId === null || body.branchId === undefined || body.branchId === 0 ? null : Number(body.branchId);
      const branchId = ctx.scopeBranchId !== null ? ctx.scopeBranchId : requested;
      if (requested === null && ctx.scopeBranchId !== null) {
        // A venue-bound coach or admin can only publish to their own venue, never "all venues".
      }
      if (branchId !== null) {
        const branch = (await db.select().from(coreBranches).where(eq(coreBranches.id, branchId)))[0];
        if (!branch) return sendSafeError(res, 400, 'Unknown venue.');
      }
      const created = await db.transaction(async (tx) => {
        const rows = await tx.insert(opsCalendarEvents).values({ branchId, ...v.value!, createdByEmail: ctx.user.email, updatedByEmail: ctx.user.email }).returning();
        await tellClosure(tx, null, rows[0]!, ctx.user.email);
        return rows;
      });
      await db.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'CALENDAR_EVENT_CREATED', 'ops_calendar_events', created[0]!.id, `${v.value.kind}: ${v.value.title} (${v.value.startDate}..${v.value.endDate})`));
      res.json({ event: created[0] });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to create calendar event.', err);
    }
  });

  app.patch('/api/staff/calendar/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireStaffScope(req, res, 'calendar:edit');
      if (!ctx) return;
      const id = Number(req.params['id']);
      const existing = (await db.select().from(opsCalendarEvents).where(eq(opsCalendarEvents.id, id)))[0];
      // Org-wide events (no venue) can only be changed by org-wide roles.
      if (!existing || (existing.branchId === null ? ctx.scopeBranchId !== null : !branchAllowed(ctx, existing.branchId))) {
        return sendSafeError(res, 404, 'Event not found.');
      }
      const body = req.body as CalendarEventInput & { status?: string };
      const v = validateCalendarEvent({ ...existing, ...body });
      if (!v.value) return sendSafeError(res, 400, v.errors.join(' '));
      if (v.value.kind !== existing.kind && !HAND_KINDS.includes(v.value.kind)) return sendSafeError(res, 400, 'Galas and competitions are added in Events, so families can answer.');
      const status = body.status === 'cancelled' || body.status === 'active' ? body.status : existing.status;
      const updated = await db.transaction(async (tx) => {
        const cur = (await tx.select().from(opsCalendarEvents).where(eq(opsCalendarEvents.id, id)).for('update'))[0]!;
        const rows = await tx.update(opsCalendarEvents).set({ ...v.value!, status, updatedByEmail: ctx.user.email, updatedAt: new Date() }).where(eq(opsCalendarEvents.id, id)).returning();
        await tellClosure(tx, cur, rows[0]!, ctx.user.email);
        return rows;
      });
      await db.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, status !== existing.status ? (status === 'cancelled' ? 'CALENDAR_EVENT_CANCELLED' : 'CALENDAR_EVENT_RESTORED') : 'CALENDAR_EVENT_UPDATED', 'ops_calendar_events', id, `${existing.title}`));
      res.json({ event: updated[0] });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to update calendar event.', err);
    }
  });

  // ==================== ADMIN CONFIGURATION (fees, venues, pool charges, products, settings) ====================
  // All of these are 404 on the client surface (they live under /api/admin) and need MFA'd staff.

  app.get('/api/admin/config', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res);
      if (!ctx) return;
      const [branches, packages, rates, settings, programmes] = await Promise.all([
        db.select().from(coreBranches).orderBy(asc(coreBranches.id)),
        db.select().from(academyPackages).orderBy(asc(academyPackages.id)),
        db.select().from(billingVenueRates).orderBy(asc(billingVenueRates.id)),
        loadOrgSettings(),
        db.select().from(academyProgrammes).orderBy(asc(academyProgrammes.id)),
      ]);
      const tiers = new Map<number, number>();
      for (const p of packages) {
        if (p.active && p.sessionsIncluded % WEEKS_PER_MONTH === 0) tiers.set(p.sessionsIncluded / WEEKS_PER_MONTH, p.priceKes);
      }
      res.json({
        feeTiers: [...tiers.entries()].sort((a, b) => a[0] - b[0]).map(([sessionsPerWeek, monthlyFeeKes]) => ({ sessionsPerWeek, monthlyFeeKes })),
        settings,
        billing: await loadBillingRules(),
        branches,
        programmes,
        poolCharges: ctx.scopeBranchId === null ? rates : rates.filter((r) => r.branchId === ctx.scopeBranchId),
        can: {
          pricing: can(ctx.active, 'config:pricing'),
          venues: can(ctx.active, 'config:venues'),
          poolCharges: can(ctx.active, 'config:pool_charges'),
          catalog: can(ctx.active, 'shop:manage_catalog'),
        },
        scopeBranchId: ctx.scopeBranchId,
      });
    } catch (err) {
      sendSafeError(res, 500, 'Unable to load configuration.', err);
    }
  });

  // Fee tiers: one price per sessions-per-week, applied to every programme.
  app.put('/api/admin/config/fees', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireStaffScope(req, res, 'config:pricing');
      if (!ctx) return;
      const v = validateFeeTiers((req.body as { tiers?: unknown })?.tiers);
      if (!v.ok) return sendSafeError(res, 400, v.error);
      const before = await db.select().from(academyPackages);
      const programmes = await db.select().from(academyProgrammes);
      await db.transaction(async (tx) => {
        const keep = new Set(v.value.map((t) => t.sessionsPerWeek * WEEKS_PER_MONTH));
        for (const prog of programmes) {
          for (const t of v.value) {
            const inc = t.sessionsPerWeek * WEEKS_PER_MONTH;
            const label = `${t.sessionsPerWeek} ${t.sessionsPerWeek === 1 ? 'session' : 'sessions'} / week`;
            const existing = before.find((p) => p.programmeId === prog.id && p.sessionsIncluded === inc);
            if (existing) {
              await tx.update(academyPackages).set({ priceKes: t.monthlyFeeKes, name: label, active: true }).where(eq(academyPackages.id, existing.id));
            } else {
              await tx.insert(academyPackages).values({ programmeId: prog.id, name: label, billingCycle: 'Monthly', priceKes: t.monthlyFeeKes, sessionsIncluded: inc, active: true });
            }
          }
          // Tiers no longer offered are hidden from new sign-ups; existing accounts keep their package.
          for (const p of before.filter((x) => x.programmeId === prog.id && !keep.has(x.sessionsIncluded))) {
            await tx.update(academyPackages).set({ active: false }).where(eq(academyPackages.id, p.id));
          }
        }
        await tx.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'FEE_TIERS_UPDATED', 'academy_packages', 'all',
          `Fee tiers set to ${v.value.map((t) => `${t.sessionsPerWeek}/wk=KES ${t.monthlyFeeKes}`).join(', ')}. Issued invoices are unchanged.`));
      });
      res.json({ ok: true, tiers: v.value });
    } catch (err) {
      sendSafeError(res, 500, 'Unable to save fees.', err);
    }
  });

  app.put('/api/admin/config/settings', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireStaffScope(req, res, 'config:pricing');
      if (!ctx) return;
      const v = validateSettings(req.body);
      if (!v.ok) return sendSafeError(res, 400, v.error);
      await db.insert(orgSettings).values({ key: 'training', value: v.value, updatedByEmail: ctx.user.email })
        .onConflictDoUpdate({ target: orgSettings.key, set: { value: v.value, updatedByEmail: ctx.user.email, updatedAt: new Date() } });
      await db.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'ORG_SETTINGS_UPDATED', 'org_settings', 'training', `Recommended sessions per week set to ${v.value.recommendedSessionsPerWeek}`));
      res.json({ ok: true, settings: v.value });
    } catch (err) {
      sendSafeError(res, 500, 'Unable to save settings.', err);
    }
  });

  // Venues (branches): org-wide roles with config:venues only.
  app.post('/api/admin/config/venues', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireStaffScope(req, res, 'config:venues');
      if (!ctx) return;
      if (!ctx.orgWide) return sendSafeError(res, 403, 'Only organisation-wide roles can add venues.');
      const v = validateVenue(req.body);
      if (!v.ok) return sendSafeError(res, 400, v.error);
      const dup = await db.select().from(coreBranches).where(eq(coreBranches.code, v.value.code!));
      if (dup[0]) return sendSafeError(res, 409, 'A venue with that code already exists.');
      const row = (await db.insert(coreBranches).values({
        code: v.value.code!, name: v.value.name!, location: v.value.location!, poolSpec: v.value.poolSpec!, active: true,
      }).returning())[0]!;
      // A new venue starts with the three standard squads and the current fee tiers, copied from
      // an existing venue, so slots, sign-up and billing work there straight away.
      const existingProgs = await db.select().from(academyProgrammes).orderBy(asc(academyProgrammes.id));
      const existingPkgs = await db.select().from(academyPackages).where(eq(academyPackages.active, true));
      for (const sq of PATHWAY_SQUADS) {
        const tpl = existingProgs.find((p) => squadForProgramme(p.name)?.key === sq.key);
        const prog = (await db.insert(academyProgrammes).values({
          branchId: row.id, name: sq.programmeName, level: tpl?.level ?? sq.name, ageRange: tpl?.ageRange ?? '',
          description: tpl?.description ?? sq.focus, monthlyFeeKes: tpl?.monthlyFeeKes ?? 0, sessionsPerWeek: tpl?.sessionsPerWeek ?? 3,
        }).returning())[0]!;
        const tplPkgs = tpl ? existingPkgs.filter((k) => k.programmeId === tpl.id) : [];
        for (const k of tplPkgs) {
          await db.insert(academyPackages).values({ programmeId: prog.id, name: k.name, billingCycle: k.billingCycle, priceKes: k.priceKes, sessionsIncluded: k.sessionsIncluded, active: true });
        }
      }
      await db.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'VENUE_CREATED', 'core_branches', row.id, `Venue ${row.code} (${row.name}) created with the standard squads`));
      res.status(201).json({ venue: row });
    } catch (err) {
      sendSafeError(res, 500, 'Unable to add venue.', err);
    }
  });

  app.patch('/api/admin/config/venues/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireStaffScope(req, res, 'config:venues');
      if (!ctx) return;
      if (!ctx.orgWide) return sendSafeError(res, 403, 'Only organisation-wide roles can edit venues.');
      const id = Number(req.params['id']);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const v = validateVenue({ ...body, code: undefined }, true);
      if (!v.ok) return sendSafeError(res, 400, v.error);
      const patch: Record<string, unknown> = { ...v.value };
      delete patch['code']; // codes key stock and are never edited
      if (typeof body['active'] === 'boolean') patch['active'] = body['active'];
      if (Object.keys(patch).length === 0) return sendSafeError(res, 400, 'Nothing to change.');
      const row = (await db.update(coreBranches).set(patch).where(eq(coreBranches.id, id)).returning())[0];
      if (!row) return sendSafeError(res, 404, 'Venue not found.');
      await db.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'VENUE_UPDATED', 'core_branches', id, `Venue ${row.code} updated: ${Object.keys(patch).join(', ')}${patch['active'] === false ? ' (deactivated)' : ''}`));
      res.json({ venue: row });
    } catch (err) {
      sendSafeError(res, 500, 'Unable to update venue.', err);
    }
  });

  // Pool charges (paid to the venue; never part of Orion receivables).
  app.post('/api/admin/config/pool-charges', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireStaffScope(req, res, 'config:pool_charges');
      if (!ctx) return;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const branchId = Number(body['branchId']);
      if (!Number.isInteger(branchId) || (ctx.scopeBranchId !== null && branchId !== ctx.scopeBranchId)) {
        return sendSafeError(res, 403, 'You can only manage pool charges for your own venue.');
      }
      const branch = (await db.select().from(coreBranches).where(eq(coreBranches.id, branchId)))[0];
      if (!branch) return sendSafeError(res, 400, 'Unknown venue.');
      const v = validatePoolCharge(body);
      if (!v.ok) return sendSafeError(res, 400, v.error);
      const row = (await db.insert(billingVenueRates).values({ branchId, ...(v.value as Required<typeof v.value>), updatedByEmail: ctx.user.email }).returning())[0]!;
      await db.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'POOL_CHARGE_CREATED', 'billing_venue_rates', row.id, `${branch.code}: ${row.name} KES ${row.amountKes} ${row.basis}`));
      res.status(201).json({ charge: row });
    } catch (err) {
      sendSafeError(res, 500, 'Unable to add pool charge.', err);
    }
  });

  app.patch('/api/admin/config/pool-charges/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireStaffScope(req, res, 'config:pool_charges');
      if (!ctx) return;
      const id = Number(req.params['id']);
      const cur = (await db.select().from(billingVenueRates).where(eq(billingVenueRates.id, id)))[0];
      if (!cur || (ctx.scopeBranchId !== null && cur.branchId !== ctx.scopeBranchId)) return sendSafeError(res, 404, 'Pool charge not found.');
      const body = (req.body ?? {}) as Record<string, unknown>;
      const v = validatePoolCharge(body, true);
      if (!v.ok) return sendSafeError(res, 400, v.error);
      const patch: Record<string, unknown> = { ...v.value, updatedByEmail: ctx.user.email, updatedAt: new Date() };
      if (typeof body['active'] === 'boolean') patch['active'] = body['active'];
      const row = (await db.update(billingVenueRates).set(patch).where(eq(billingVenueRates.id, id)).returning())[0]!;
      await db.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'POOL_CHARGE_UPDATED', 'billing_venue_rates', id, `Was ${cur.name} KES ${cur.amountKes} ${cur.basis} active=${cur.active}; now ${row.name} KES ${row.amountKes} ${row.basis} active=${row.active}`));
      res.json({ charge: row });
    } catch (err) {
      sendSafeError(res, 500, 'Unable to update pool charge.', err);
    }
  });

  // Products. No stock is kept: orders are made up as they come in.
  const variantsFrom = (sizes: string[]) => sizes.map((size) => ({ size, stockByBranch: {} }));

  app.post('/api/admin/shop/products', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireStaffScope(req, res, 'shop:manage_catalog');
      if (!ctx) return;
      if (!ctx.orgWide) return sendSafeError(res, 403, 'Only organisation-wide roles manage the product catalogue.');
      const v = validateProduct(req.body);
      if (!v.ok) return sendSafeError(res, 400, v.error);
      const p = v.value as Required<typeof v.value>;
      const dup = await db.select().from(commerceProducts).where(eq(commerceProducts.sku, p.sku));
      if (dup[0]) return sendSafeError(res, 409, 'A product with that SKU already exists.');
      const row = (await db.insert(commerceProducts).values({
        sku: p.sku, name: p.name, category: p.category, description: p.description, priceKes: p.priceKes,
        imageUrl: p.imageUrl, variantsJson: variantsFrom(p.sizes), active: true, joiningTee: p.joiningTee === true,
      }).returning())[0]!;
      await db.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'PRODUCT_CREATED', 'commerce_products', row.id, `${row.sku} ${row.name} KES ${row.priceKes}`));
      res.status(201).json({ product: row });
    } catch (err) {
      sendSafeError(res, 500, 'Unable to add product.', err);
    }
  });

  app.patch('/api/admin/shop/products/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireStaffScope(req, res, 'shop:manage_catalog');
      if (!ctx) return;
      if (!ctx.orgWide) return sendSafeError(res, 403, 'Only organisation-wide roles manage the product catalogue.');
      const id = Number(req.params['id']);
      const cur = (await db.select().from(commerceProducts).where(eq(commerceProducts.id, id)))[0];
      if (!cur) return sendSafeError(res, 404, 'Product not found.');
      const body = (req.body ?? {}) as Record<string, unknown>;
      const v = validateProduct(body, true);
      if (!v.ok) return sendSafeError(res, 400, v.error);
      const { sizes, ...rest } = v.value as Record<string, unknown> & { sizes?: string[] };
      const patch: Record<string, unknown> = { ...rest };
      if (patch['sku'] !== undefined && patch['sku'] !== cur.sku && (await db.select().from(commerceProducts).where(eq(commerceProducts.sku, patch['sku'] as string)))[0]) return sendSafeError(res, 409, 'A product with that SKU already exists.');
      if (sizes) patch['variantsJson'] = variantsFrom(sizes);
      if (typeof body['active'] === 'boolean') patch['active'] = body['active'];
      if (Object.keys(patch).length === 0) return sendSafeError(res, 400, 'Nothing to change.');
      const row = (await db.update(commerceProducts).set(patch).where(eq(commerceProducts.id, id)).returning())[0]!;
      await db.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, row.active ? 'PRODUCT_UPDATED' : 'PRODUCT_REMOVED', 'commerce_products', id,
        `${cur.sku}: price ${cur.priceKes} -> ${row.priceKes}; active ${cur.active} -> ${row.active}`));
      res.json({ product: row });
    } catch (err) {
      sendSafeError(res, 500, 'Unable to update product.', err);
    }
  });

  // Permanent. Past orders keep their own copy of the name, size and price.
  app.delete('/api/admin/shop/products/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireStaffScope(req, res, 'shop:manage_catalog');
      if (!ctx) return;
      if (!ctx.orgWide) return sendSafeError(res, 403, 'Only organisation-wide roles manage the product catalogue.');
      const gone = (await db.delete(commerceProducts).where(eq(commerceProducts.id, Number(req.params['id']) || 0)).returning())[0];
      if (!gone) return sendSafeError(res, 404, 'Product not found.');
      await db.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'PRODUCT_DELETED', 'commerce_products', gone.id, `${gone.sku} ${gone.name} KES ${gone.priceKes} deleted for good`));
      res.json({ ok: true });
    } catch (err) {
      sendSafeError(res, 500, 'Unable to delete product.', err);
    }
  });

  // ==================== SUPERADMIN ROLE DELEGATION ====================
  async function requireSuperadmin(req: AuthRequest, res: Response) {
    const ctx = await getUserContext(req.user!.uid);
    if (!ctx) {
      sendSafeError(res, 404, 'User not initialized.');
      return null;
    }
    const active = ctx.memberships.find((m) => m.isActive);
    if (!active || active.role !== 'superadmin') {
      sendSafeError(res, 403, 'Superadmin role required for delegation.');
      return null;
    }
    if (!mfaSatisfied(req.user, ctx.user.mfaVerifiedAt)) {
      sendSafeError(res, 403, 'MFA verification required for superadmin actions.');
      return null;
    }
    return { ...ctx, active };
  }

  app.get('/api/superadmin/delegations', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireSuperadmin(req, res);
      if (!ctx) return;
      const [allUsers, allMemberships, branches] = await Promise.all([
        db.select().from(users).orderBy(asc(users.id)),
        db.select().from(coreMemberships).orderBy(desc(coreMemberships.id)),
        db.select().from(coreBranches).orderBy(asc(coreBranches.id)),
      ]);
      const delegations = allMemberships.map((m) => {
        const u = allUsers.find((usr) => usr.id === m.userId);
        const br = branches.find((b) => b.id === m.branchId);
        return {
          id: m.id,
          userId: m.userId,
          email: u?.email ?? '',
          displayName: u?.displayName ?? '',
          pendingSignIn: (u?.uid ?? '').startsWith('pending:'),
          role: m.role,
          branchId: m.branchId,
          branchName: br ? br.name : 'All Branches',
          isActive: m.isActive,
          createdAt: m.createdAt,
        };
      });
      res.json({ delegations, branches });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load superadmin delegations.', err);
    }
  });

  app.post('/api/superadmin/delegations', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireSuperadmin(req, res);
      if (!ctx) return;

      const { email, displayName, role, branchId } = req.body as {
        email?: string;
        displayName?: string;
        role?: string;
        branchId?: number | null;
      };

      const cleanEmail = (email ?? '').trim().toLowerCase();
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return sendSafeError(res, 400, 'Please provide a valid staff email address.');
      }
      if (!role || !ROLE_CAPABILITIES[role]) {
        return sendSafeError(res, 400, 'Invalid delegation role selected.');
      }

      let validBranchId: number | null = null;
      if (branchId !== null && branchId !== undefined && Number(branchId) > 0) {
        const branchRows = await db
          .select()
          .from(coreBranches)
          .where(eq(coreBranches.id, Number(branchId)));
        if (!branchRows[0]) {
          return sendSafeError(res, 400, 'Selected branch does not exist.');
        }
        validBranchId = branchRows[0].id;
      }

      const safeName = (displayName ?? '').trim() || cleanEmail.split('@')[0] || 'Team Member';
      const allUsers = await db.select().from(users);
      let targetUser = allUsers.find((u) => u.status !== 'deleted' && emailKey(u.email) === emailKey(cleanEmail));

      if (!targetUser) {
        const insertedUsers = await db
          .insert(users)
          .values({
            uid: `pending:${cleanEmail}`,
            email: cleanEmail,
            displayName: safeName,
          })
          .returning();
        targetUser = insertedUsers[0]!;
      } else if (!targetUser.emailVerified && !targetUser.uid.startsWith('pending:')) return sendSafeError(res, 409, 'That person has not confirmed their email yet, so they cannot be given a staff role.');

      const caps = ROLE_CAPABILITIES[role]!;
      await db
        .update(coreMemberships)
        .set({ isActive: false })
        .where(eq(coreMemberships.userId, targetUser.id));

      const existing = await db
        .select()
        .from(coreMemberships)
        .where(and(eq(coreMemberships.userId, targetUser.id), eq(coreMemberships.role, role)));

      let membership;
      if (existing[0]) {
        const updated = await db
          .update(coreMemberships)
          .set({ branchId: validBranchId, capabilities: caps, isActive: true })
          .where(eq(coreMemberships.id, existing[0].id))
          .returning();
        membership = updated[0]!;
      } else {
        const inserted = await db
          .insert(coreMemberships)
          .values({
            userId: targetUser.id,
            branchId: validBranchId,
            role,
            capabilities: caps,
            isActive: true,
          })
          .returning();
        membership = inserted[0]!;
      }

      await db.insert(opsAuditLogs).values({
        actorUid: req.user!.uid,
        actorEmail: ctx.user.email,
        action: 'ROLE_DELEGATED',
        targetType: 'core_memberships',
        targetId: String(membership.id),
        details: `Delegated ${role} (${validBranchId ?? 'All Branches'}) to ${cleanEmail}`,
      });

      res.json({ ok: true, membershipId: membership.id });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to delegate role.', err);
    }
  });

  app.delete('/api/superadmin/delegations/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireSuperadmin(req, res);
      if (!ctx) return;

      const id = Number(req.params['id']);
      const rows = await db.select().from(coreMemberships).where(eq(coreMemberships.id, id));
      const target = rows[0];
      if (!target) return sendSafeError(res, 404, 'Delegated membership not found.');

      if (target.userId === ctx.user.id && target.role === 'superadmin') {
        return sendSafeError(res, 400, 'You cannot revoke your own active Superadmin access.');
      }

      await db.delete(coreMemberships).where(eq(coreMemberships.id, id));

      await db.insert(opsAuditLogs).values({
        actorUid: req.user!.uid,
        actorEmail: ctx.user.email,
        action: 'ROLE_REVOKED',
        targetType: 'core_memberships',
        targetId: String(id),
        details: `Revoked ${target.role} membership (user ${target.userId})`,
      });

      res.json({ ok: true });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to revoke delegation.', err);
    }
  });

  // ---- Users directory: list, change role, deactivate/reactivate, delete (superadmin only) ----
  async function firebaseUserAction(uid: string, action: 'disable' | 'enable' | 'delete'): Promise<'ok' | 'skipped' | 'failed'> {
    if (uid.startsWith('pending:') || uid.startsWith('deleted:')) return 'skipped';
    const a = adminAuth as unknown as Record<string, ((...args: unknown[]) => Promise<unknown>) | undefined>;
    try {
      if (action === 'delete') {
        if (typeof a['deleteUser'] !== 'function') return 'skipped';
        await a['deleteUser'](uid);
      } else {
        if (typeof a['updateUser'] !== 'function') return 'skipped';
        await a['updateUser'](uid, { disabled: action === 'disable' });
        if (action === 'disable' && typeof a['revokeRefreshTokens'] === 'function') await a['revokeRefreshTokens'](uid);
      }
      return 'ok';
    } catch (err) {
      console.error(`Firebase ${action} failed for a user:`, err instanceof Error ? err.message : err);
      return 'failed';
    }
  }

  async function activeSuperadminIds(): Promise<number[]> {
    const rows = await db
      .select({ userId: coreMemberships.userId })
      .from(coreMemberships)
      .innerJoin(users, eq(users.id, coreMemberships.userId))
      .where(and(eq(coreMemberships.role, 'superadmin'), eq(coreMemberships.isActive, true), eq(users.status, 'active')));
    return [...new Set(rows.map((r) => r.userId))];
  }

  app.get('/api/superadmin/users', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireSuperadmin(req, res);
      if (!ctx) return;
      const [allUsers, mems, branches, accounts] = await Promise.all([
        db.select().from(users).orderBy(desc(users.id)),
        db.select().from(coreMemberships),
        db.select().from(coreBranches),
        db.select().from(crmAccounts),
      ]);
      const shared = await db.select().from(crmAccountGuardians);
      const q = String(req.query['q'] ?? '').trim().toLowerCase();
      const roleF = String(req.query['role'] ?? '');
      const statusF = String(req.query['status'] ?? '');
      const rows = allUsers.map((u) => {
        const ms = mems.filter((m) => m.userId === u.id);
        const active = ms.find((m) => m.isActive);
        const acc = accounts.find((a) => a.ownerUserId === u.id) ?? accounts.find((a) => shared.some((g) => g.userId === u.id && g.accountId === a.id));
        const pending = u.uid.startsWith('pending:');
        return {
          id: u.id,
          email: u.email,
          displayName: u.displayName,
          status: u.status === 'active' && pending ? 'invited' : u.status,
          statusReason: u.statusReason,
          createdAt: u.createdAt,
          isSelf: u.id === ctx.user.id,
          activeRole: active?.role ?? null,
          branchName: active ? (branches.find((b) => b.id === active.branchId)?.name ?? 'All venues') : null,
          roles: ms.map((m) => ({ id: m.id, role: m.role, branchId: m.branchId, isActive: m.isActive })),
          accountCode: acc?.accountCode ?? null,
          onboardingStatus: acc?.onboardingStatus ?? null,
        };
      }).filter((r) =>
        (!q || r.email.toLowerCase().includes(q) || r.displayName.toLowerCase().includes(q) || (r.accountCode ?? '').toLowerCase().includes(q)) &&
        (!roleF || r.roles.some((m) => m.role === roleF && m.isActive)) &&
        (!statusF || r.status === statusF),
      );
      res.json({ users: rows.slice(0, 500), total: rows.length, branches, roles: Object.keys(ROLE_CAPABILITIES) });
    } catch (err) {
      sendSafeError(res, 500, 'Unable to load users.', err);
    }
  });

  app.patch('/api/superadmin/users/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireSuperadmin(req, res);
      if (!ctx) return;
      const id = Number(req.params['id']);
      const target = (await db.select().from(users).where(eq(users.id, id)))[0];
      if (!target) return sendSafeError(res, 404, 'User not found.');
      if (target.status === 'deleted') return sendSafeError(res, 409, 'That account has been deleted.');
      const body = (req.body ?? {}) as { action?: string; reason?: string; role?: string; branchId?: number | null };
      const reason = String(body.reason ?? '').trim().slice(0, 300);
      if (target.id === ctx.user.id) return sendSafeError(res, 400, 'You cannot change your own account here. Ask another superadmin.');
      const targetIsSuper = (await activeSuperadminIds()).includes(target.id);
      const othersLeft = (await activeSuperadminIds()).filter((x) => x !== target.id).length;

      if (body.action === 'deactivate') {
        if (reason.length < 3) return sendSafeError(res, 400, 'Give a reason (at least 3 characters).');
        if (targetIsSuper && othersLeft === 0) return sendSafeError(res, 400, 'This is the last active superadmin and cannot be deactivated.');
        await db.update(users).set({ status: 'disabled', statusReason: reason, statusChangedAt: new Date() }).where(eq(users.id, id));
        const fb = await firebaseUserAction(target.uid, 'disable');
        await db.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'USER_DEACTIVATED', 'users', id, `${target.email}: ${reason} (identity provider: ${fb})`));
        return res.json({ ok: true, identityProvider: fb });
      }
      if (body.action === 'reactivate') {
        await db.update(users).set({ status: 'active', statusReason: '', statusChangedAt: new Date() }).where(eq(users.id, id));
        const fb = await firebaseUserAction(target.uid, 'enable');
        await db.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'USER_REACTIVATED', 'users', id, `${target.email} (identity provider: ${fb})`));
        return res.json({ ok: true, identityProvider: fb });
      }
      if (body.action === 'set_role') {
        const role = String(body.role ?? '');
        if (!ROLE_CAPABILITIES[role] || role === 'parent') return sendSafeError(res, 400, 'Choose a staff role.');
        if (!target.emailVerified && !target.uid.startsWith('pending:')) return sendSafeError(res, 409, 'That person has not confirmed their email yet, so they cannot be given a staff role.');
        if (targetIsSuper && role !== 'superadmin' && othersLeft === 0) return sendSafeError(res, 400, 'This is the last active superadmin; their role cannot be changed.');
        let branchId: number | null = null;
        if (!ORG_WIDE_ROLES.has(role)) {
          const bid = Number(body.branchId);
          const b = Number.isInteger(bid) && bid > 0 ? (await db.select().from(coreBranches).where(eq(coreBranches.id, bid)))[0] : undefined;
          if (!b || !b.active) return sendSafeError(res, 400, 'This role needs an active venue.');
          branchId = b.id;
        }
        await db.update(coreMemberships).set({ isActive: false }).where(eq(coreMemberships.userId, id));
        const existing = (await db.select().from(coreMemberships).where(and(eq(coreMemberships.userId, id), eq(coreMemberships.role, role))))[0];
        if (existing) await db.update(coreMemberships).set({ branchId, capabilities: ROLE_CAPABILITIES[role]!, isActive: true }).where(eq(coreMemberships.id, existing.id));
        else await db.insert(coreMemberships).values({ userId: id, branchId, role, capabilities: ROLE_CAPABILITIES[role]!, isActive: true });
        await db.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'USER_ROLE_CHANGED', 'users', id, `${target.email} -> ${role} (${branchId ?? 'all venues'})`));
        return res.json({ ok: true });
      }
      return sendSafeError(res, 400, 'Unknown action.');
    } catch (err) {
      sendSafeError(res, 500, 'Unable to update user.', err);
    }
  });

  // Delete = anonymise. Money, signed forms and audit history must survive, so the person is
  // removed (identity, contact details, sign-in) and the records are kept without a name.
  app.delete('/api/superadmin/users/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requireSuperadmin(req, res);
      if (!ctx) return;
      const id = Number(req.params['id']);
      const target = (await db.select().from(users).where(eq(users.id, id)))[0];
      if (!target) return sendSafeError(res, 404, 'User not found.');
      if (target.status === 'deleted') return sendSafeError(res, 409, 'That account is already deleted.');
      if (target.id === ctx.user.id) return sendSafeError(res, 400, 'You cannot delete your own account.');
      const body = (req.body ?? {}) as { confirmEmail?: string; reason?: string; acknowledgeBalance?: boolean };
      if (String(body.confirmEmail ?? '').trim().toLowerCase() !== target.email.trim().toLowerCase()) {
        return sendSafeError(res, 400, 'Type the user\'s email address exactly to confirm deletion.');
      }
      const reason = String(body.reason ?? '').trim().slice(0, 300);
      if (reason.length < 3) return sendSafeError(res, 400, 'Give a reason (at least 3 characters).');
      const supers = await activeSuperadminIds();
      if (supers.includes(target.id) && supers.filter((x) => x !== target.id).length === 0) {
        return sendSafeError(res, 400, 'This is the last active superadmin and cannot be deleted.');
      }
      const accts = await db.select().from(crmAccounts).where(eq(crmAccounts.ownerUserId, id));
      let owing = 0;
      const credit = await creditFor(accts.map((a) => a.id));
      for (const a of accts) owing += balanceOf(await db.select().from(billingInvoices).where(eq(billingInvoices.accountId, a.id)), credit.get(a.id) ?? 0).balanceKes;
      if (owing > 0 && !body.acknowledgeBalance) {
        return res.status(409).json({ error: `This family still owes KES ${owing.toLocaleString()}. Confirm to delete anyway; the invoices are kept.`, owingKes: owing, needsAcknowledgement: true });
      }
      const oldUid = target.uid;
      await db.transaction(async (tx) => {
        await tx.update(coreMemberships).set({ isActive: false }).where(eq(coreMemberships.userId, id));
        await tx.delete(crmAccountGuardians).where(eq(crmAccountGuardians.userId, id));
        for (const a of accts) {
          // Give their pool places to families who are waiting.
          for (const bk of await tx.select().from(opsSlotBookings).where(and(eq(opsSlotBookings.accountId, a.id), inArray(opsSlotBookings.status, ['booked', 'waitlist'])))) await releaseBooking(tx, bk);
          await tx.update(crmAccounts).set({
            guardianName: 'Deleted user', guardianPhone: '', guardianEmail: '', whatsappNumber: '',
            emergencyContactName: '', emergencyContactPhone: '', onboardingStatus: 'closed',
          }).where(eq(crmAccounts.id, a.id));
        }
        await tx.update(users).set({
          uid: `deleted:${id}`, email: `deleted-${id}@deleted.invalid`, displayName: 'Deleted user',
          status: 'deleted', statusReason: reason, statusChangedAt: new Date(), mfaVerifiedAt: null,
        }).where(eq(users.id, id));
        await tx.insert(opsAuditLogs).values(auditRow(req, ctx.user.email, 'USER_DELETED', 'users', id,
          `${target.email} anonymised. Reason: ${reason}. Accounts closed: ${accts.length}. Outstanding KES ${owing} kept on invoices.`));
      });
      const fb = await firebaseUserAction(oldUid, 'delete');
      res.json({ ok: true, identityProvider: fb, accountsClosed: accts.length });
    } catch (err) {
      sendSafeError(res, 500, 'Unable to delete user.', err);
    }
  });

  const deps: Deps = { ownAccount, requireAdmin: requirePrivilegedStaff, requireStaff: requireStaffScope, requireSuperadmin, auditRow, allowSelfApproval: selfApprovalOk };
  registerPlanRoutes(app, deps);
  registerMoneyRoutes(app, deps);
  registerEventRoutes(app, deps);
  registerMediaRoutes(app, deps);
  registerAuthorityRoutes(app, deps);
  registerAccessRoutes(app, deps, SEO_BASE || null);
  registerShopRoutes(app, deps);
  registerPoolFeeRoutes(app, deps);
  registerTrainingRoutes(app, deps);
  registerPolicyRoutes(app, deps);
  registerContactRoutes(app, deps);
  registerInsightRoutes(app, deps);
  registerNotificationRoutes(app, deps);
  registerLifecycleRoutes(app, deps);

  // Vite Dev or Prod Static Serving
  const isProd = process.env['NODE_ENV'] === 'production';
  // ---- SEO: crawl rules, sitemap, and noindex for everything private ----
  app.get('/robots.txt', (req, res) => {
    res.type('text/plain').send(buildRobotsTxt(SEO_BASE, surfaceOf(req) !== 'staff'));
  });
  app.get('/sitemap.xml', (req, res) => {
    if (!SEO_BASE || surfaceOf(req) === 'staff') return res.status(404).type('text/plain').send('Not found');
    res.type('application/xml').send(buildSitemap(SEO_BASE, new Date().toISOString().slice(0, 10)));
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath, { index: false, maxAge: '1h' }));
    let indexTemplate: string | null = null;
    app.get('*', async (req, res) => {
      if (indexTemplate === null) {
        try { indexTemplate = fs.readFileSync(path.join(distPath, 'index.html'), 'utf8'); } catch { return res.status(404).type('text/plain').send('Not found'); }
      }
      const branches = await seoBranches();
      res.type('html').send(renderIndexHtml(indexTemplate, {
        base: SEO_BASE, path: req.path, indexable: surfaceOf(req) !== 'staff', branches,
      }));
    });
  }

  await ensureAllSquads().catch((err) => console.error('Could not ensure all squads at every venue:', err));

  const tidy = () => housekeeping().then(() => deactivateInactive()).catch((err) => console.error('Housekeeping failed:', err));
  await tidy();
  setInterval(tidy, 60 * 60_000).unref();
  startNotifications();

  const port = Number(process.env['PORT'] ?? 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Orion Aquatics server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
