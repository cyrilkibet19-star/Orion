import 'dotenv/config';
import express, { type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { createHash } from 'crypto';
import { asc, desc, eq, and, inArray, isNull } from 'drizzle-orm';
import { db } from './src/db/index.ts';
import {
  academyAssessments,
  academyPackages,
  academyProgrammes,
  billingInvoices,
  billingPaymentSubmissions,
  billingPriceOverrides,
  billingVenueFees,
  commerceOrders,
  commerceProducts,
  commsBroadcasts,
  commsPreferences,
  coreBranches,
  coreMemberships,
  crmAccounts,
  crmConsents,
  crmSignedForms,
  crmSwimmerMedicalInfo,
  crmSwimmers,
  darajaStaging,
  eventsGalas,
  eventsRegistrations,
  opsAuditLogs,
  trainingAttendance,
  trainingGroups,
  trainingSessions,
  users,
} from './src/db/schema.ts';
import { bootstrapUserAccount, ensureSeeded, ROLE_CAPABILITIES } from './src/db/seed.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  FORM_TEMPLATES,
  ageOn,
  canonicalJson,
  isVisible,
  validateFormData,
  type FormType,
} from './src/shared/formTemplates.ts';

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

function capsForRole(role: string): string[] {
  return ROLE_CAPABILITIES[role] ?? [];
}

function roleHasCapability(role: string, capability: string): boolean {
  const caps = capsForRole(role);
  return caps.includes('superadmin:all') || caps.includes(capability);
}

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
  const memberships = await db
    .select()
    .from(coreMemberships)
    .where(and(eq(coreMemberships.userId, user.id), eq(coreMemberships.isActive, true)));
  return { user, memberships };
}

const BILLABLE_STATUSES = ['approved', 'active'];
const BILLING_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function sendSafeError(res: Response, status: number, message: string, err?: unknown) {
  if (err) {
    console.error(`[API Error ${status}] ${message}:`, err);
  }
  res.status(status).json({ error: message });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Public catalog (no auth required)
  app.get('/api/public/catalog', async (_req, res) => {
    try {
      await ensureSeeded();
      const [branches, programmes, packages, products, events] = await Promise.all([
        db.select().from(coreBranches).orderBy(asc(coreBranches.id)),
        db.select().from(academyProgrammes).orderBy(asc(academyProgrammes.id)),
        db.select().from(academyPackages).orderBy(asc(academyPackages.id)),
        db.select().from(commerceProducts).orderBy(asc(commerceProducts.id)),
        db.select().from(eventsGalas).orderBy(asc(eventsGalas.eventDate)),
      ]);
      res.json({ branches, programmes, packages, products, events });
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
        activeRole,
        activeBranchId: activeMembership?.branchId ?? data.branches[0]?.id ?? 1,
        capabilities: capsForRole(activeRole),
        memberships: data.memberships,
        branches: data.branches,
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'EMAIL_NOT_VERIFIED') {
        return sendSafeError(res, 403, 'Please verify your email address before signing in with a staff invitation.');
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
        capabilities: capsForRole(role),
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
  app.get('/api/parent/overview', requireAuth, async (req: AuthRequest, res) => {
    try {
      await ensureSeeded();
      const ctx = await getUserContext(req.user!.uid);
      if (!ctx) return sendSafeError(res, 404, 'User not initialized.');

      const accounts = await db
        .select()
        .from(crmAccounts)
        .where(eq(crmAccounts.ownerUserId, ctx.user.id));

      const account = accounts[0] ?? null;
      if (!account) {
        return res.json({
          account: null,
          swimmers: [],
          consents: null,
          invoices: [],
          payments: [],
          venueFees: [],
          orders: [],
          registrations: [],
          preferences: null,
          balanceKes: 0,
        });
      }

      const [
        swimmers,
        consents,
        invoices,
        payments,
        venueFees,
        orders,
        registrations,
        prefs,
        sessions,
        groups,
        assessments,
      ] = await Promise.all([
        db.select().from(crmSwimmers).where(eq(crmSwimmers.accountId, account.id)),
        db.select().from(crmConsents).where(eq(crmConsents.accountId, account.id)),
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
        db.select().from(billingVenueFees).where(eq(billingVenueFees.accountId, account.id)),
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

      const issuedInvoices = invoices.filter((i) => i.status !== 'draft' && i.status !== 'void');
      const totalInvoiced = issuedInvoices.reduce((s, i) => s + i.amountKes, 0);
      const totalPaid = issuedInvoices.reduce((s, i) => s + i.paidKes, 0);
      const balanceKes = Math.max(0, totalInvoiced - totalPaid);

      const swimmerIds = new Set(swimmers.map((s) => s.id));
      const medicalList = await db.select().from(crmSwimmerMedicalInfo);
      const swimmerMedical = medicalList.filter((m) => swimmerIds.has(m.swimmerId));
      const swimmerAssessments = assessments.filter((a) => swimmerIds.has(a.swimmerId));

      res.json({
        account,
        swimmers,
        swimmerMedical,
        swimmerAssessments,
        consents: consents[0] ?? null,
        invoices,
        payments,
        venueFees,
        orders,
        registrations,
        preferences: prefs[0] ?? null,
        sessions,
        groups,
        balanceKes,
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load parent portal data.', err);
    }
  });

  app.post('/api/parent/onboarding', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await getUserContext(req.user!.uid);
      if (!ctx) return sendSafeError(res, 404, 'User not initialized.');

      const {
        guardianName,
        guardianPhone,
        guardianEmail,
        whatsappNumber,
        emergencyContactName,
        emergencyContactPhone,
        branchId,
        preferredProgrammeId,
        preferredPackageId,
        otpVerified,
        safeguardingAccepted,
        dataPrivacyAccepted,
        photoMediaOptIn,
        swimmers: incomingSwimmers,
      } = req.body as {
        guardianName: string;
        guardianPhone: string;
        guardianEmail: string;
        whatsappNumber: string;
        emergencyContactName: string;
        emergencyContactPhone: string;
        branchId: number;
        preferredProgrammeId: number;
        preferredPackageId: number;
        otpVerified: boolean;
        safeguardingAccepted: boolean;
        dataPrivacyAccepted: boolean;
        photoMediaOptIn: boolean;
        swimmers: Array<{
          firstName: string;
          lastName: string;
          dob: string;
          gender: string;
          swimCloudUrl?: string;
          allergies?: string;
          conditions?: string;
          medications?: string;
          doctorName?: string;
          doctorPhone?: string;
          notes?: string;
        }>;
      };

      if (!guardianName || !guardianPhone || !safeguardingAccepted || !dataPrivacyAccepted) {
        return sendSafeError(
          res,
          400,
          'Guardian details and mandatory Safeguarding & Data Privacy consents are required.',
        );
      }
      if (!incomingSwimmers || incomingSwimmers.length === 0) {
        return sendSafeError(res, 400, 'Please add at least one swimmer to submit onboarding.');
      }

      if (!Array.isArray(incomingSwimmers) || incomingSwimmers.length > 10) {
        return sendSafeError(res, 400, 'You can register between 1 and 10 swimmers at a time.');
      }
      const safeBranchId = (await resolveValidBranchId(branchId, false)) ?? 1;

      const existingAcc = await db
        .select()
        .from(crmAccounts)
        .where(eq(crmAccounts.ownerUserId, ctx.user.id));

      // A parent can only (re)submit while the account is a draft or staff asked for more information.
      if (existingAcc[0] && !['draft', 'info_requested'].includes(existingAcc[0].onboardingStatus)) {
        return sendSafeError(res, 409, 'Your application has already been submitted. Contact Orion to change its details.');
      }

      let accountId: number;
      if (existingAcc[0]) {
        const updated = await db
          .update(crmAccounts)
          .set({
            branchId: safeBranchId,
            guardianName,
            guardianPhone,
            guardianEmail,
            whatsappNumber: whatsappNumber || guardianPhone,
            emergencyContactName,
            emergencyContactPhone,
            preferredProgrammeId,
            preferredPackageId,
            otpVerified: Boolean(otpVerified),
            onboardingStatus: 'pending_approval',
            submittedAt: new Date(),
          })
          .where(eq(crmAccounts.id, existingAcc[0].id))
          .returning();
        accountId = updated[0]!.id;
      } else {
        const code = `OA-${Math.floor(1200 + Math.random() * 8700)}`;
        const inserted = await db
          .insert(crmAccounts)
          .values({
            ownerUserId: ctx.user.id,
            branchId: safeBranchId,
            accountCode: code,
            guardianName,
            guardianPhone,
            guardianEmail,
            whatsappNumber: whatsappNumber || guardianPhone,
            emergencyContactName,
            emergencyContactPhone,
            preferredProgrammeId,
            preferredPackageId,
            otpVerified: Boolean(otpVerified),
            onboardingStatus: 'pending_approval',
            submittedAt: new Date(),
          })
          .returning();
        accountId = inserted[0]!.id;
      }

      // Insert new swimmers if not duplicate firstName+dob
      const existingSwimmers = await db
        .select()
        .from(crmSwimmers)
        .where(eq(crmSwimmers.accountId, accountId));

      for (const sw of incomingSwimmers) {
        const match = existingSwimmers.find(
          (e) =>
            e.firstName.toLowerCase() === sw.firstName.toLowerCase() && e.dob === sw.dob,
        );
        if (!match) {
          const insertedSw = await db
            .insert(crmSwimmers)
            .values({
              accountId,
              firstName: sw.firstName.trim(),
              lastName: sw.lastName.trim(),
              dob: sw.dob,
              gender: sw.gender,
              swimCloudUrl: sw.swimCloudUrl?.trim() ?? '',
              enrolmentStatus: 'pending',
            })
            .returning();
          await db.insert(crmSwimmerMedicalInfo).values({
            swimmerId: insertedSw[0]!.id,
            allergies: sw.allergies || 'None reported',
            conditions: sw.conditions || 'None reported',
            medications: sw.medications || 'None',
            doctorName: sw.doctorName || '',
            doctorPhone: sw.doctorPhone || '',
            notes: sw.notes || '',
          });
        }
      }

      // Save consents (Photo/Media kept explicitly separated from mandatory consents)
      await db.insert(crmConsents).values({
        accountId,
        safeguardingAccepted: true,
        dataPrivacyAccepted: true,
        photoMediaOptIn: Boolean(photoMediaOptIn),
        signedByName: guardianName,
      });

      res.json({ ok: true, accountId, onboardingStatus: 'pending_approval' });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to submit onboarding application.', err);
    }
  });

  app.post('/api/parent/payments/submit', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await getUserContext(req.user!.uid);
      if (!ctx) return sendSafeError(res, 404, 'User not initialized.');
      const accounts = await db
        .select()
        .from(crmAccounts)
        .where(eq(crmAccounts.ownerUserId, ctx.user.id));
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
      if (!/^[A-Z0-9]{8,14}$/.test(cleanRef)) {
        return sendSafeError(res, 400, 'Enter the M-Pesa transaction code exactly as in the SMS.');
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

  app.post('/api/parent/shop/checkout', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await getUserContext(req.user!.uid);
      if (!ctx) return sendSafeError(res, 404, 'User not initialized.');
      const accounts = await db
        .select()
        .from(crmAccounts)
        .where(eq(crmAccounts.ownerUserId, ctx.user.id));
      const account = accounts[0];
      if (!account) return sendSafeError(res, 400, 'No parent account found.');

      const { branchId, items } = req.body as {
        branchId: number;
        items: Array<{ productId: number; size: string; swimmerId: number; qty: number }>;
      };
      if (!Array.isArray(items) || items.length === 0 || items.length > 40) {
        return sendSafeError(res, 400, 'Cart must contain between 1 and 40 items.');
      }

      const branchRows = await db.select().from(coreBranches).where(eq(coreBranches.id, branchId));
      const branch = branchRows[0];
      if (!branch) return sendSafeError(res, 400, 'Invalid branch selected.');

      const allProducts = await db.select().from(commerceProducts);
      const swimmers = await db
        .select()
        .from(crmSwimmers)
        .where(eq(crmSwimmers.accountId, account.id));

      let totalKes = 0;
      const orderLines = [];

      for (const item of items) {
        if (!Number.isInteger(item.qty) || item.qty < 1 || item.qty > 50) {
          return sendSafeError(res, 400, 'Quantity must be a whole number between 1 and 50.');
        }
        const product = allProducts.find((p) => p.id === item.productId);
        const swimmer = swimmers.find((s) => s.id === item.swimmerId);
        if (!product || !swimmer) {
          return sendSafeError(res, 400, 'Each item must specify a valid product and swimmer.');
        }
        const variants = [...product.variantsJson];
        const variantIdx = variants.findIndex((v) => v.size === item.size);
        if (variantIdx === -1) {
          return sendSafeError(res, 400, `Variant ${item.size} not found for ${product.name}.`);
        }
        const avail = variants[variantIdx]!.stockByBranch[branch.code] ?? 0;
        if (avail < item.qty) {
          return sendSafeError(
            res,
            400,
            `Insufficient stock at ${branch.name} for ${product.name} (${item.size}).`,
          );
        }
        variants[variantIdx] = {
          ...variants[variantIdx]!,
          stockByBranch: {
            ...variants[variantIdx]!.stockByBranch,
            [branch.code]: avail - item.qty,
          },
        };
        await db
          .update(commerceProducts)
          .set({ variantsJson: variants })
          .where(eq(commerceProducts.id, product.id));

        totalKes += product.priceKes * item.qty;
        orderLines.push({
          productId: product.id,
          productName: product.name,
          size: item.size,
          swimmerId: swimmer.id,
          swimmerName: `${swimmer.firstName} ${swimmer.lastName}`,
          qty: item.qty,
          unitPriceKes: product.priceKes,
        });
      }

      const orderNumber = `ORD-${Math.floor(4100 + Math.random() * 5800)}`;
      const invoiceNumber = `INV-2026-M${Math.floor(200 + Math.random() * 799)}`;
      const inv = await db
        .insert(billingInvoices)
        .values({
          accountId: account.id,
          branchId: branch.id,
          invoiceNumber,
          billingMonth: new Date().toISOString().slice(0, 7),
          category: 'merchandise',
          description: `Merchandise Order ${orderNumber} (${orderLines.length} item${orderLines.length > 1 ? 's' : ''})`,
          amountKes: totalKes,
          paidKes: 0,
          status: 'issued',
          dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
        })
        .returning();

      const order = await db
        .insert(commerceOrders)
        .values({
          accountId: account.id,
          branchId: branch.id,
          orderNumber,
          invoiceId: inv[0]!.id,
          itemsJson: orderLines,
          totalKes,
          paymentStatus: 'unpaid',
          fulfilmentStatus: 'pending',
        })
        .returning();

      res.json({ order: order[0], invoice: inv[0] });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to place merchandise order.', err);
    }
  });

  app.post('/api/parent/events/register', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await getUserContext(req.user!.uid);
      if (!ctx) return sendSafeError(res, 404, 'User not initialized.');
      const accounts = await db
        .select()
        .from(crmAccounts)
        .where(eq(crmAccounts.ownerUserId, ctx.user.id));
      const account = accounts[0];
      if (!account) return sendSafeError(res, 400, 'No parent account found.');

      const { eventId, swimmerId, consentSigned } = req.body as {
        eventId: number;
        swimmerId: number;
        consentSigned: boolean;
      };
      if (!consentSigned) {
        return sendSafeError(res, 400, 'Event-specific guardian consent must be signed.');
      }

      const eventRows = await db.select().from(eventsGalas).where(eq(eventsGalas.id, eventId));
      const event = eventRows[0];
      if (!event) return sendSafeError(res, 404, 'Event not found.');

      const swimmerRows = await db
        .select()
        .from(crmSwimmers)
        .where(and(eq(crmSwimmers.id, swimmerId), eq(crmSwimmers.accountId, account.id)));
      const swimmer = swimmerRows[0];
      if (!swimmer) return sendSafeError(res, 404, 'Swimmer not found.');

      // Eligibility age check
      const age = new Date().getFullYear() - new Date(swimmer.dob).getFullYear();
      if (age < event.minAge || age > event.maxAge) {
        return sendSafeError(
          res,
          400,
          `${swimmer.firstName} (age ${age}) is outside the ${event.minAge}–${event.maxAge} yrs eligibility window.`,
        );
      }

      const inv = await db
        .insert(billingInvoices)
        .values({
          accountId: account.id,
          branchId: event.branchId,
          invoiceNumber: `INV-2026-E${Math.floor(300 + Math.random() * 699)}`,
          billingMonth: new Date().toISOString().slice(0, 7),
          category: 'event',
          description: `${event.title} — ${swimmer.firstName} ${swimmer.lastName}`,
          amountKes: event.feeKes,
          paidKes: 0,
          status: 'issued',
          dueDate: event.eventDate,
        })
        .returning();

      const reg = await db
        .insert(eventsRegistrations)
        .values({
          eventId: event.id,
          accountId: account.id,
          swimmerId: swimmer.id,
          swimmerName: `${swimmer.firstName} ${swimmer.lastName}`,
          consentSigned: true,
          invoiceId: inv[0]!.id,
          paymentStatus: 'unpaid',
        })
        .returning();

      await db
        .update(eventsGalas)
        .set({ registeredCount: event.registeredCount + 1 })
        .where(eq(eventsGalas.id, event.id));

      res.json({ registration: reg[0], invoice: inv[0] });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to register swimmer for event.', err);
    }
  });

  app.put('/api/parent/preferences', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await getUserContext(req.user!.uid);
      if (!ctx) return sendSafeError(res, 404, 'User not initialized.');
      const accounts = await db
        .select()
        .from(crmAccounts)
        .where(eq(crmAccounts.ownerUserId, ctx.user.id));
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
  app.get('/api/coach/workspace', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await getUserContext(req.user!.uid);
      if (!ctx) return sendSafeError(res, 404, 'User not found.');
      const isCoachOrStaff = ctx.memberships.some((m) => STAFF_ROLES.has(m.role));
      if (!isCoachOrStaff) {
        return sendSafeError(res, 403, 'Coach or staff role required to access Coach PWA.');
      }

      const [groups, sessions, swimmers, attendance, assessments, programmes] = await Promise.all([
        db.select().from(trainingGroups).orderBy(asc(trainingGroups.id)),
        db.select().from(trainingSessions).orderBy(asc(trainingSessions.id)),
        db.select().from(crmSwimmers).orderBy(asc(crmSwimmers.id)),
        db.select().from(trainingAttendance).orderBy(desc(trainingAttendance.recordedAt)),
        db.select().from(academyAssessments).orderBy(asc(academyAssessments.id)),
        db.select().from(academyProgrammes).orderBy(asc(academyProgrammes.id)),
      ]);

      res.json({ groups, sessions, swimmers, attendance, assessments, programmes });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load Coach PWA workspace.', err);
    }
  });

  app.post('/api/coach/assessments', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await getUserContext(req.user!.uid);
      if (!ctx) return sendSafeError(res, 404, 'User not found.');
      if (!ctx.memberships.some((m) => STAFF_ROLES.has(m.role))) {
        return sendSafeError(res, 403, 'Coach or staff role required.');
      }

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
      if (!ctx.memberships.some((m) => STAFF_ROLES.has(m.role))) {
        return sendSafeError(res, 403, 'Coach or staff role required.');
      }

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

      for (const rec of records) {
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

      res.json({ syncedCount, conflictCount });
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
    if (capability && !roleHasCapability(active.role, capability)) {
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

      const [swimmers, consents, overrides, programmes, packages] = await Promise.all([
        db.select().from(crmSwimmers),
        db.select().from(crmConsents),
        db.select().from(billingPriceOverrides).orderBy(desc(billingPriceOverrides.createdAt)),
        db.select().from(academyProgrammes),
        db.select().from(academyPackages),
      ]);

      const acctIds = new Set(accounts.map((a) => a.id));
      res.json({
        accounts,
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
        db.select().from(crmConsents).where(eq(crmConsents.accountId, id)),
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

  app.post('/api/admin/inbox/:id/decide', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:account_approve');
      if (!ctx) return;
      const accountId = Number(req.params['id']);
      const { decision, reason } = req.body as {
        decision: 'approve' | 'request_info' | 'reject';
        reason: string;
      };

      if (!reason || reason.trim().length < 4) {
        return sendSafeError(res, 400, 'A mandatory reason (at least 4 characters) is required.');
      }

      const statusMap: Record<string, string> = {
        approve: 'approved',
        request_info: 'info_requested',
        reject: 'rejected',
      };
      const newStatus = statusMap[decision];
      if (!newStatus) return sendSafeError(res, 400, 'Invalid decision.');

      const target = (await db.select().from(crmAccounts).where(eq(crmAccounts.id, accountId)))[0];
      if (!target || !branchAllowed(ctx, target.branchId)) {
        return sendSafeError(res, 404, 'Account not found.');
      }
      // Maker-checker: nobody decides on an account they own.
      if (target.ownerUserId === ctx.user.id) {
        return sendSafeError(res, 403, 'You cannot make an approval decision on your own account.');
      }
      if (!['pending_approval', 'info_requested'].includes(target.onboardingStatus)) {
        return sendSafeError(res, 409, `This account is "${target.onboardingStatus}" and is not awaiting a decision.`);
      }
      // The staff member who assisted an onboarding cannot also approve it.
      if (target.assistedByEmail && target.assistedByEmail.toLowerCase() === ctx.user.email.toLowerCase()) {
        return sendSafeError(res, 403, 'The staff member who assisted this onboarding cannot approve it.');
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
        .set({ onboardingStatus: newStatus, statusReason: reason.trim() })
        .where(eq(crmAccounts.id, accountId))
        .returning();

      if (!updated[0]) return sendSafeError(res, 404, 'Account not found.');

      await db.insert(opsAuditLogs).values({
        actorUid: req.user!.uid,
        actorEmail: ctx.user.email,
        action: `ACCOUNT_${decision.toUpperCase()}`,
        targetType: 'crm_accounts',
        targetId: String(accountId),
        details: reason.trim(),
      });

      res.json({ account: updated[0] });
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
      if (existing.proposedByUid === req.user!.uid && decision === 'approved') {
        return sendSafeError(
          res,
          403,
          'Maker-checker violation: The staff member who proposed a price override cannot self-approve it.',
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
        accounts: scopedAccounts,
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load assessment control centre.', err);
    }
  });

  app.post('/api/admin/assessments/schedule', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:assessments');
      if (!ctx) return;
      const { swimmerId, branchId, coachName, scheduledFor } = req.body as {
        swimmerId: number;
        branchId: number;
        coachName: string;
        scheduledFor: string;
      };

      const safeBranchId = (await resolveValidBranchId(branchId, false)) ?? 1;
      const schedSwimmer = (await db.select().from(crmSwimmers).where(eq(crmSwimmers.id, swimmerId)))[0];
      const schedAcc = schedSwimmer
        ? (await db.select().from(crmAccounts).where(eq(crmAccounts.id, schedSwimmer.accountId)))[0]
        : undefined;
      if (!schedSwimmer || !schedAcc || !branchAllowed(ctx, schedAcc.branchId)) {
        return sendSafeError(res, 404, 'Swimmer not found.');
      }
      if (!branchAllowed(ctx, safeBranchId)) {
        return sendSafeError(res, 403, 'You cannot schedule assessments at that branch.');
      }

      const created = await db
        .insert(academyAssessments)
        .values({
          swimmerId,
          branchId: safeBranchId,
          coachName: coachName || 'Coach Grace Wanjiku',
          scheduledFor,
          status: 'scheduled',
        })
        .returning();

      await db
        .update(crmSwimmers)
        .set({ enrolmentStatus: 'assessment_scheduled' })
        .where(eq(crmSwimmers.id, swimmerId));

      res.json({ assessment: created[0] });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to schedule assessment.', err);
    }
  });

  app.post('/api/admin/assessments/:id/approve-placement', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:placement_approve');
      if (!ctx) return;

      const assessmentId = Number(req.params['id']);
      const { groupId, waiverReason } = req.body as { groupId: number; waiverReason?: string };

      const rows = await db
        .select()
        .from(academyAssessments)
        .where(eq(academyAssessments.id, assessmentId));
      const assessment = rows[0];
      if (!assessment || !branchAllowed(ctx, assessment.branchId)) {
        return sendSafeError(res, 404, 'Assessment not found.');
      }
      if (assessment.status === 'approved' || assessment.status === 'waived') {
        return sendSafeError(res, 409, 'This swimmer has already been placed.');
      }
      const targetGroup = (await db.select().from(trainingGroups).where(eq(trainingGroups.id, groupId)))[0];
      if (!targetGroup || targetGroup.branchId !== assessment.branchId) {
        return sendSafeError(res, 400, 'Choose a group at the same branch as the assessment.');
      }
      if (targetGroup.enrolledCount >= targetGroup.capacity) {
        return sendSafeError(res, 409, 'That group is full.');
      }

      // Enforce Unassessed Enrolment Gating!
      if (assessment.status === 'scheduled' && (!waiverReason || waiverReason.trim().length < 5)) {
        return sendSafeError(
          res,
          400,
          'Enrolment rejected: Swimmer has not completed their 9-criteria assessment. Complete the assessment first or enter an authorised waiver reason (min 5 chars).',
        );
      }

      const newStatus = assessment.status === 'scheduled' ? 'waived' : 'approved';
      await db
        .update(academyAssessments)
        .set({
          status: newStatus,
          recommendedGroupId: groupId,
          waiverReason: waiverReason?.trim() ?? '',
          approvedByEmail: ctx.user.email,
        })
        .where(eq(academyAssessments.id, assessmentId));

      const grpRows = await db.select().from(trainingGroups).where(eq(trainingGroups.id, groupId));
      const grp = grpRows[0];

      await db
        .update(crmSwimmers)
        .set({
          currentGroupId: groupId,
          enrolmentStatus: newStatus === 'waived' ? 'waived_placed' : 'placed',
          assessedLevel: grp ? `Placed · ${grp.name}` : 'Placed',
        })
        .where(eq(crmSwimmers.id, assessment.swimmerId));

      if (grp) {
        await db
          .update(trainingGroups)
          .set({ enrolledCount: grp.enrolledCount + 1 })
          .where(eq(trainingGroups.id, grp.id));
      }

      res.json({ ok: true, status: newStatus });
    } catch (err) {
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
  app.get('/api/admin/finance/runs', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'finance:runs');
      if (!ctx) return;

      const [allAccounts, swimmers, programmes, overrides, allInvoices] = await Promise.all([
        db.select().from(crmAccounts),
        db.select().from(crmSwimmers),
        db.select().from(academyProgrammes),
        db.select().from(billingPriceOverrides),
        db.select().from(billingInvoices).orderBy(desc(billingInvoices.id)),
      ]);
      const accounts = allAccounts.filter((a) => branchAllowed(ctx, a.branchId));
      const invoices = allInvoices.filter((i) => branchAllowed(ctx, i.branchId));

      // Build dry-run preview per account
      const preview = accounts.map((acc) => {
        const accSwimmers = swimmers.filter((s) => s.accountId === acc.id);
        const prog = programmes.find((p) => p.id === acc.preferredProgrammeId) ?? programmes[0];
        const baseKes = (prog?.monthlyFeeKes ?? 10000) * Math.max(1, accSwimmers.length);
        const accOverrides = overrides.filter((o) => o.accountId === acc.id);
        const activeOverride = accOverrides.find((o) => o.status === 'approved');
        const expiredOverride = accOverrides.find((o) => o.status === 'expired');

        const flags: string[] = [];
        if (acc.subscriptionPaused) flags.push('Paused subscription');
        if (!BILLABLE_STATUSES.includes(acc.onboardingStatus)) flags.push('Account not approved');
        if (expiredOverride && !activeOverride) flags.push('Expired price override');

        const discountKes = activeOverride
          ? Math.round((baseKes * activeOverride.discountPercent) / 100)
          : 0;
        const netKes = acc.subscriptionPaused ? 0 : Math.max(0, baseKes - discountKes);

        return {
          accountId: acc.id,
          accountCode: acc.accountCode,
          guardianName: acc.guardianName,
          branchId: acc.branchId,
          swimmerCount: accSwimmers.length,
          baseKes,
          discountKes,
          netKes,
          flags,
          eligibleForDraft:
            !acc.subscriptionPaused && BILLABLE_STATUSES.includes(acc.onboardingStatus),
        };
      });

      res.json({ preview, invoices });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to compute billing run preview.', err);
    }
  });

  app.post('/api/admin/finance/runs', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'finance:runs');
      if (!ctx) return;

      const { action, billingMonth } = req.body as {
        action: 'generate_drafts' | 'bulk_issue';
        billingMonth: string;
      };

      if (action !== 'generate_drafts' && action !== 'bulk_issue') {
        return sendSafeError(res, 400, 'Unknown billing run action.');
      }
      if (typeof billingMonth !== 'string' || !BILLING_MONTH_RE.test(billingMonth)) {
        return sendSafeError(res, 400, 'billingMonth must be in YYYY-MM format.');
      }

      if (action === 'generate_drafts') {
        const accounts = (await db.select().from(crmAccounts)).filter((a) => branchAllowed(ctx, a.branchId));
        const swimmers = await db.select().from(crmSwimmers);
        const programmes = await db.select().from(academyProgrammes);
        const overrides = await db.select().from(billingPriceOverrides);

        let createdCount = 0;
        for (const acc of accounts) {
          // Only approved accounts are billed; paused subscriptions are skipped.
          if (acc.subscriptionPaused || !BILLABLE_STATUSES.includes(acc.onboardingStatus)) continue;
          const invNum = `INV-${billingMonth.replace('-', '')}-${acc.accountCode}`;
          const existing = await db
            .select()
            .from(billingInvoices)
            .where(eq(billingInvoices.invoiceNumber, invNum));
          if (existing[0]) continue;

          const accSwimmers = swimmers.filter((s) => s.accountId === acc.id);
          const prog = programmes.find((p) => p.id === acc.preferredProgrammeId) ?? programmes[0];
          const baseKes = (prog?.monthlyFeeKes ?? 10000) * Math.max(1, accSwimmers.length);
          const activeOverride = overrides.find((o) => o.accountId === acc.id && o.status === 'approved');
          const discountKes = activeOverride ? Math.round((baseKes * activeOverride.discountPercent) / 100) : 0;
          const amountKes = Math.max(0, baseKes - discountKes);

          await db.insert(billingInvoices).values({
            accountId: acc.id,
            branchId: acc.branchId,
            invoiceNumber: invNum,
            billingMonth,
            category: 'tuition',
            description: `${billingMonth} Tuition Run — ${acc.guardianName} (${accSwimmers.length} swimmer${accSwimmers.length > 1 ? 's' : ''})`,
            amountKes,
            paidKes: 0,
            status: 'draft',
            dueDate: `${billingMonth}-10`,
          });
          createdCount++;
        }
        return res.json({ ok: true, createdCount });
      }

      // bulk_issue: only the chosen month's drafts, only within the staff member's scope.
      const drafts = (
        await db
          .select()
          .from(billingInvoices)
          .where(and(eq(billingInvoices.status, 'draft'), eq(billingInvoices.billingMonth, billingMonth)))
      ).filter((d) => branchAllowed(ctx, d.branchId));
      if (drafts.length > 0) {
        await db
          .update(billingInvoices)
          .set({ status: 'issued' })
          .where(inArray(billingInvoices.id, drafts.map((d) => d.id)));
      }
      await db.insert(opsAuditLogs).values({
        actorUid: req.user!.uid,
        actorEmail: ctx.user.email,
        action: 'BILLING_BULK_ISSUE',
        targetType: 'billing_invoices',
        targetId: billingMonth,
        details: `Issued ${drafts.length} immutable invoices for ${billingMonth}`,
      });
      return res.json({ ok: true, issuedCount: drafts.length });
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
      if (action === 'reverse' && !roleHasCapability(ctx.active.role, 'finance:reverse')) {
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
          const invRows = await db
            .select()
            .from(billingInvoices)
            .where(eq(billingInvoices.id, targetInvoiceId));
          const inv = invRows[0];
          if (!inv || inv.accountId !== sub.accountId) {
            return sendSafeError(res, 400, 'Invoice not found on this client account.');
          }
          if (!['issued', 'partially_paid', 'overdue'].includes(inv.status)) {
            return sendSafeError(res, 409, `An invoice that is "${inv.status}" cannot receive a payment.`);
          }
          if (inv.paidKes + sub.amountKes > inv.amountKes) {
            return sendSafeError(res, 409, 'This payment exceeds the invoice balance. Allocate it elsewhere or query the parent.');
          }
          {
            const newPaid = inv.paidKes + sub.amountKes;
            const newStatus = newPaid >= inv.amountKes ? 'paid' : 'partially_paid';
            await db
              .update(billingInvoices)
              .set({ paidKes: newPaid, status: newStatus })
              .where(eq(billingInvoices.id, inv.id));

            if (newStatus === 'paid') {
              await db
                .update(commerceOrders)
                .set({ paymentStatus: 'paid' })
                .where(eq(commerceOrders.invoiceId, inv.id));
              await db
                .update(eventsRegistrations)
                .set({ paymentStatus: 'paid' })
                .where(eq(eventsRegistrations.invoiceId, inv.id));
            }
          }
        }

        await db
          .update(billingPaymentSubmissions)
          .set({
            status: 'verified',
            verifiedByUid: req.user!.uid,
            verifiedByEmail: ctx.user.email,
            allocatedInvoiceId: targetInvoiceId ?? null,
          })
          .where(eq(billingPaymentSubmissions.id, sub.id));

        await db.insert(opsAuditLogs).values({
          actorUid: req.user!.uid,
          actorEmail: ctx.user.email,
          action: 'PAYMENT_VERIFIED',
          targetType: 'billing_payment_submissions',
          targetId: String(sub.id),
          details: `Verified M-Pesa ${sub.mpesaRef} for KES ${sub.amountKes}`,
        });

        return res.json({ ok: true, status: 'verified' });
      }

      if (action === 'reverse') {
        if (!reason || reason.trim().length < 5) {
          return sendSafeError(res, 400, 'Mandatory reversal reason (min 5 chars) is required.');
        }
        // Maker-checker enforcement
        if (sub.verifiedByUid && sub.verifiedByUid === req.user!.uid) {
          return sendSafeError(
            res,
            403,
            'Maker-checker violation: You cannot reverse a payment you verified yourself. Another Branch & Finance Admin or Owner must reverse it.',
          );
        }

        if (sub.allocatedInvoiceId && sub.status === 'verified') {
          const invRows = await db
            .select()
            .from(billingInvoices)
            .where(eq(billingInvoices.id, sub.allocatedInvoiceId));
          const inv = invRows[0];
          if (inv) {
            const newPaid = Math.max(0, inv.paidKes - sub.amountKes);
            const newStatus = newPaid === 0 ? 'issued' : 'partially_paid';
            await db
              .update(billingInvoices)
              .set({ paidKes: newPaid, status: newStatus })
              .where(eq(billingInvoices.id, inv.id));
            // A reversed payment means the linked order / registration is no longer paid.
            await db.update(commerceOrders).set({ paymentStatus: 'unpaid' }).where(eq(commerceOrders.invoiceId, inv.id));
            await db.update(eventsRegistrations).set({ paymentStatus: 'unpaid' }).where(eq(eventsRegistrations.invoiceId, inv.id));
          }
        }

        await db
          .update(billingPaymentSubmissions)
          .set({
            status: 'reversed',
            reversedByUid: req.user!.uid,
            reversalReason: reason.trim(),
          })
          .where(eq(billingPaymentSubmissions.id, sub.id));

        await db.insert(opsAuditLogs).values({
          actorUid: req.user!.uid,
          actorEmail: ctx.user.email,
          action: 'PAYMENT_REVERSED',
          targetType: 'billing_payment_submissions',
          targetId: String(sub.id),
          details: `Reversed ${sub.mpesaRef}: ${reason.trim()}`,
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
      sendSafeError(res, 500, 'Failed to process payment verification.', err);
    }
  });

  // ==================== ADMIN SHOP & EVENTS ====================
  app.get('/api/admin/shop', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:shop');
      if (!ctx) return;
      const [products, orders, accounts] = await Promise.all([
        db.select().from(commerceProducts).orderBy(asc(commerceProducts.id)),
        db.select().from(commerceOrders).orderBy(desc(commerceOrders.createdAt)),
        db.select().from(crmAccounts),
      ]);
      const scopedAccts = accounts.filter((a) => branchAllowed(ctx, a.branchId));
      const acctIds = new Set(scopedAccts.map((a) => a.id));
      res.json({ products, orders: orders.filter((o) => acctIds.has(o.accountId)), accounts: scopedAccts });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load shop fulfilment console.', err);
    }
  });

  app.post('/api/admin/shop/orders/:id/fulfil', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:shop');
      if (!ctx) return;
      const orderId = Number(req.params['id']);
      const { status } = req.body as { status: 'ready_for_collection' | 'completed' };

      const rows = await db.select().from(commerceOrders).where(eq(commerceOrders.id, orderId));
      const order = rows[0];
      const orderAcc = order
        ? (await db.select().from(crmAccounts).where(eq(crmAccounts.id, order.accountId)))[0]
        : undefined;
      if (!order || !orderAcc || !branchAllowed(ctx, orderAcc.branchId)) {
        return sendSafeError(res, 404, 'Order not found.');
      }

      // Strict Payment-Before-Completion rule
      if (status === 'completed') {
        if (order.paymentStatus !== 'paid') {
          return sendSafeError(
            res,
            400,
            'Fulfilment rule blocked: Cannot mark order Completed until full payment is verified.',
          );
        }
        if (order.fulfilmentStatus !== 'ready_for_collection') {
          return sendSafeError(
            res,
            400,
            'Fulfilment rule blocked: Order must first be staged as Ready for Collection.',
          );
        }
      }

      const updated = await db
        .update(commerceOrders)
        .set({ fulfilmentStatus: status, fulfilledBy: ctx.user.email })
        .where(eq(commerceOrders.id, orderId))
        .returning();

      res.json({ order: updated[0] });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to update order fulfilment.', err);
    }
  });

  app.get('/api/admin/events', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:events');
      if (!ctx) return;
      const [events, registrations] = await Promise.all([
        db.select().from(eventsGalas).orderBy(asc(eventsGalas.eventDate)),
        db.select().from(eventsRegistrations).orderBy(desc(eventsRegistrations.createdAt)),
      ]);
      const regAccounts = await db.select().from(crmAccounts);
      const okAccts = new Set(regAccounts.filter((a) => branchAllowed(ctx, a.branchId)).map((a) => a.id));
      res.json({ events, registrations: registrations.filter((r) => okAccts.has(r.accountId)) });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load events admin.', err);
    }
  });

  app.post('/api/admin/events', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:events');
      if (!ctx) return;
      const {
        branchId,
        title,
        eventType,
        eventDate,
        venue,
        eligibleProgrammes,
        minAge,
        maxAge,
        feeKes,
        transportNotes,
        capacity,
      } = req.body as {
        branchId: number;
        title: string;
        eventType: string;
        eventDate: string;
        venue: string;
        eligibleProgrammes: string;
        minAge: number;
        maxAge: number;
        feeKes: number;
        transportNotes: string;
        capacity: number;
      };

      const safeBranchId = (await resolveValidBranchId(branchId, false)) ?? 1;

      const created = await db
        .insert(eventsGalas)
        .values({
          branchId: safeBranchId,
          title,
          eventType,
          eventDate,
          venue,
          eligibleProgrammes,
          minAge: minAge || 5,
          maxAge: maxAge || 18,
          feeKes,
          transportNotes: transportNotes || '',
          capacity: capacity || 40,
        })
        .returning();

      res.json({ event: created[0] });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to create event.', err);
    }
  });

  // ==================== ADMIN COMMS, SYNC CONFLICTS, DARAJA & OWNER KPIs ====================
  app.get('/api/admin/comms', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res, 'admin:comms');
      if (!ctx) return;
      const [broadcasts, accounts, programmes, groups] = await Promise.all([
        db.select().from(commsBroadcasts).orderBy(desc(commsBroadcasts.createdAt)),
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
      const { branchId, targetScope, targetLabel, channel, templateName, subject, message } =
        req.body as {
          branchId: number | null;
          targetScope: string;
          targetLabel: string;
          channel: string;
          templateName: string;
          subject: string;
          message: string;
        };

      if (ctx.scopeBranchId !== null && branchId !== ctx.scopeBranchId) {
        return sendSafeError(res, 403, 'You can only send broadcasts to your own branch.');
      }
      const effectiveBranchId = ctx.scopeBranchId ?? branchId;
      const accounts = (await db.select().from(crmAccounts)).filter(
        (a) => effectiveBranchId === null || a.branchId === effectiveBranchId,
      );
      const recipientCount =
        targetScope === 'account' ? 1 : Math.max(4, accounts.length * 6);

      const created = await db
        .insert(commsBroadcasts)
        .values({
          branchId: effectiveBranchId,
          targetScope,
          targetLabel,
          channel,
          templateName,
          subject,
          message,
          recipientCount,
          sentByEmail: ctx.user.email,
        })
        .returning();

      res.json({ broadcast: created[0] });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to send broadcast.', err);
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

      await db
        .update(darajaStaging)
        .set({
          status: 'matched',
          matchedAccountId: account.id,
          matchedByEmail: ctx.user.email,
        })
        .where(eq(darajaStaging.id, id));

      await db.insert(billingPaymentSubmissions).values({
        accountId: account.id,
        branchId: account.branchId,
        mpesaRef: record.transId,
        amountKes: record.transAmountKes,
        payerPhone: record.msisdn,
        paidAtText: record.transTime,
        rawSmsText: `Daraja ${record.transType} matched by ${ctx.user.email} (Ref: ${record.billRefNumber})`,
        status: 'verified',
        verifiedByUid: req.user!.uid,
        verifiedByEmail: ctx.user.email,
        allocatedInvoiceId: invoiceId ?? null,
      });

      if (invoiceId) {
        const invRows = await db
          .select()
          .from(billingInvoices)
          .where(eq(billingInvoices.id, invoiceId));
        const inv = invRows[0];
        if (inv) {
          const newPaid = inv.paidKes + record.transAmountKes;
          await db
            .update(billingInvoices)
            .set({
              paidKes: newPaid,
              status: newPaid >= inv.amountKes ? 'paid' : 'partially_paid',
            })
            .where(eq(billingInvoices.id, inv.id));
        }
      }

      await db.insert(opsAuditLogs).values({
        actorUid: req.user!.uid,
        actorEmail: ctx.user.email,
        action: 'DARAJA_MANUAL_MATCH',
        targetType: 'daraja_staging',
        targetId: record.transId,
        details: `Matched KES ${record.transAmountKes} to account ${account.accountCode}`,
      });

      res.json({ ok: true });
    } catch (err) {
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
        .reduce((s, i) => s + i.amountKes, 0);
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
  const FORM_LOCKED_STATUSES = ['rejected', 'closed', 'suspended'];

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

      // Keep the restricted medical record in step with the signed medical form.
      if (template.type === 'medical' && swimmer) {
        const yesLabels = template.sections[0]!.fields
          .filter((f) => f.type === 'yesno' && clean[f.key] === 'Yes')
          .map((f) => f.label);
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

  async function ownAccount(uid: string) {
    const ctx = await getUserContext(uid);
    if (!ctx) return null;
    const acc = (await db.select().from(crmAccounts).where(eq(crmAccounts.ownerUserId, ctx.user.id)))[0];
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
        required: data!.required,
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
      const result = await signForm({
        account: own.account,
        formType: b['formType'],
        swimmerId: b['swimmerId'] ?? null,
        data: b['data'],
        signerName: b['signerName'],
        signerRole: b['signerRole'],
        signatureImage: b['signatureImage'],
        signatureInputType: b['signatureInputType'],
        capture: { method: 'self', uid: req.user!.uid, email: own.ctx.user.email, presenceConfirmed: true },
      });
      if ('error' in result) return sendSafeError(res, result.error.status, result.error.message);
      res.json({ ok: true, formId: result.form.id, contentHash: result.form.contentHash });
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
        swimmers: data.swimmers.map((s) => ({ id: s.id, firstName: s.firstName, lastName: s.lastName, dob: s.dob })),
        required: data.required,
        missing: missingFormLabels(data),
        canViewMedical: roleHasCapability(ctx.active.role, 'admin:medical_view'),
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
        if (!roleHasCapability(ctx.active.role, 'admin:medical_view')) {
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

      const existingUser = (await db.select().from(users).where(eq(users.email, guardianEmail)))[0];
      if (existingUser) {
        const has = (await db.select().from(crmAccounts).where(eq(crmAccounts.ownerUserId, existingUser.id)))[0];
        if (has) return sendSafeError(res, 409, `This email already has account ${has.accountCode}. Open it instead.`);
      }
      // A placeholder user is created now and claimed automatically when the parent later
      // signs in with this verified email address.
      const owner =
        existingUser ??
        (await db.insert(users).values({ uid: `pending:${guardianEmail}`, email: guardianEmail, displayName: guardianName }).returning())[0]!;
      const programmeId = Number(b['preferredProgrammeId']) || null;
      const packageId = Number(b['preferredPackageId']) || null;
      const inserted = await db
        .insert(crmAccounts)
        .values({
          ownerUserId: owner.id,
          branchId,
          accountCode: `OA-${Math.floor(1200 + Math.random() * 8700)}`,
          guardianName,
          guardianPhone,
          guardianEmail,
          whatsappNumber: String(b['whatsappNumber'] ?? guardianPhone).trim() || guardianPhone,
          emergencyContactName: '',
          emergencyContactPhone: '',
          onboardingStatus: 'draft',
          preferredProgrammeId: programmeId,
          preferredPackageId: packageId,
          assistedByEmail: ctx.user.email,
        })
        .returning();
      await db.insert(commsPreferences).values({ accountId: inserted[0]!.id, preferredChannel: 'whatsapp' });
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
      const result = await signForm({
        account: found.account,
        formType: b['formType'],
        swimmerId: b['swimmerId'] ?? null,
        data: b['data'],
        signerName: b['signerName'],
        signerRole: b['signerRole'],
        signatureImage: b['signatureImage'],
        signatureInputType: b['signatureInputType'],
        capture: { method: 'assisted', uid: req.user!.uid, email: found.ctx.user.email, presenceConfirmed: b['presenceConfirmed'] === true },
      });
      if ('error' in result) return sendSafeError(res, result.error.status, result.error.message);
      res.json({ ok: true, formId: result.form.id, contentHash: result.form.contentHash });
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
      let targetUser = allUsers.find((u) => u.email.trim().toLowerCase() === cleanEmail);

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
      }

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

  // Vite Dev or Prod Static Serving
  const isProd = process.env['NODE_ENV'] === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env['PORT'] ?? 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Orion Aquatics server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
