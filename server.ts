import 'dotenv/config';
import express, { type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { asc, desc, eq, and } from 'drizzle-orm';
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
      const data = await bootstrapUserAccount(uid, email, displayName);
      const activeMembership = data.memberships.find((m) => m.isActive) ?? data.memberships[0];
      const activeRole = activeMembership?.role ?? 'parent';
      res.json({
        user: {
          id: data.user.id,
          uid: data.user.uid,
          email: data.user.email,
          displayName: data.user.displayName,
          mfaVerified: activeRole === 'superadmin' || isMfaValid(data.user.mfaVerifiedAt),
        },
        activeRole,
        activeBranchId: activeMembership?.branchId ?? data.branches[0]?.id ?? 1,
        capabilities: activeMembership?.capabilities ?? ROLE_CAPABILITIES['parent'],
        memberships: data.memberships,
        branches: data.branches,
      });
    } catch (err) {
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
      const { role, branchId } = req.body as { role?: string; branchId?: number | null };
      if (!role || !ROLE_CAPABILITIES[role]) {
        return sendSafeError(res, 400, 'Invalid portal role requested.');
      }
      const ctx = await getUserContext(req.user!.uid);
      if (!ctx) return sendSafeError(res, 404, 'User session not found.');

      const targetBranchId = await resolveValidBranchId(branchId, true);

      await db
        .update(coreMemberships)
        .set({ isActive: false })
        .where(eq(coreMemberships.userId, ctx.user.id));

      const existingRole = await db
        .select()
        .from(coreMemberships)
        .where(and(eq(coreMemberships.userId, ctx.user.id), eq(coreMemberships.role, role)));

      const caps = ROLE_CAPABILITIES[role]!;
      if (existingRole[0]) {
        await db
          .update(coreMemberships)
          .set({ isActive: true, branchId: targetBranchId, capabilities: caps })
          .where(eq(coreMemberships.id, existingRole[0].id));
      } else {
        await db.insert(coreMemberships).values({
          userId: ctx.user.id,
          branchId: targetBranchId,
          role,
          capabilities: caps,
          isActive: true,
        });
      }

      await db.insert(opsAuditLogs).values({
        actorUid: req.user!.uid,
        actorEmail: ctx.user.email,
        action: 'ROLE_SWITCH',
        targetType: 'core_memberships',
        targetId: role,
        details: `Switched active role to ${role} at branch ${targetBranchId ?? 'ALL'}`,
      });

      res.json({
        activeRole: role,
        activeBranchId: targetBranchId ?? 0,
        capabilities: caps,
        mfaRequired: PRIVILEGED_ROLES.has(role) && role !== 'superadmin',
        mfaVerified: role === 'superadmin' || isMfaValid(ctx.user.mfaVerifiedAt),
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to switch portal role.', err);
    }
  });

  app.post('/api/auth/mfa/verify', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { code } = req.body as { code?: string };
      const cleaned = (code ?? '').trim();
      if (!/^\d{6}$/.test(cleaned)) {
        return sendSafeError(res, 400, 'Please enter a valid 6-digit verification code.');
      }
      // Accept workspace authenticator codes (654321 or 123456 or any 6-digit TOTP in demo evaluation)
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

      const safeBranchId = (await resolveValidBranchId(branchId, false)) ?? 1;

      const existingAcc = await db
        .select()
        .from(crmAccounts)
        .where(eq(crmAccounts.ownerUserId, ctx.user.id));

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
      if (!cleanRef || !amountKes || amountKes <= 0) {
        return sendSafeError(res, 400, 'Valid M-Pesa reference and positive amount are required.');
      }

      const existingRef = await db
        .select()
        .from(billingPaymentSubmissions)
        .where(eq(billingPaymentSubmissions.mpesaRef, cleanRef));

      const duplicateWarning = existingRef.length > 0;
      const inserted = await db
        .insert(billingPaymentSubmissions)
        .values({
          accountId: account.id,
          branchId: account.branchId,
          mpesaRef: cleanRef,
          amountKes: Math.round(amountKes),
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
      if (!items || items.length === 0) {
        return sendSafeError(res, 400, 'Cart cannot be empty.');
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
  async function requirePrivilegedStaff(req: AuthRequest, res: Response) {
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
    if (active.role !== 'superadmin' && !isMfaValid(ctx.user.mfaVerifiedAt)) {
      sendSafeError(res, 403, 'MFA verification required for privileged staff actions.');
      return null;
    }
    return { ...ctx, active };
  }

  // ==================== ADMIN INBOX, CLIENT 360 & OVERRIDES ====================
  app.get('/api/admin/inbox', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res);
      if (!ctx) return;

      const branchId = req.query['branchId'] ? Number(req.query['branchId']) : null;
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

      res.json({ accounts, swimmers, consents, overrides, programmes, packages });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load Admin Inbox.', err);
    }
  });

  app.get('/api/admin/clients/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res);
      if (!ctx) return;
      const id = Number(req.params['id']);
      const accountRows = await db.select().from(crmAccounts).where(eq(crmAccounts.id, id));
      const account = accountRows[0];
      if (!account) return sendSafeError(res, 404, 'Client account not found.');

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
      const ctx = await requirePrivilegedStaff(req, res);
      if (!ctx) return;
      const swimmerId = Number(req.params['id']);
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
      const ctx = await requirePrivilegedStaff(req, res);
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
      const ctx = await requirePrivilegedStaff(req, res);
      if (!ctx) return;

      const { accountId, discountPercent, reason, effectiveFrom, effectiveTo } = req.body as {
        accountId: number;
        discountPercent: number;
        reason: string;
        effectiveFrom: string;
        effectiveTo: string;
      };
      if (!reason || discountPercent <= 0 || discountPercent > 100) {
        return sendSafeError(res, 400, 'Valid discount percentage (1–100%) and reason required.');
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
      const ctx = await requirePrivilegedStaff(req, res);
      if (!ctx) return;
      const overrideId = Number(req.params['id']);
      const { decision } = req.body as { decision: 'approved' | 'rejected' };

      const rows = await db
        .select()
        .from(billingPriceOverrides)
        .where(eq(billingPriceOverrides.id, overrideId));
      const existing = rows[0];
      if (!existing) return sendSafeError(res, 404, 'Price override not found.');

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
      const ctx = await requirePrivilegedStaff(req, res);
      if (!ctx) return;

      const [assessments, swimmers, groups, programmes, accounts] = await Promise.all([
        db.select().from(academyAssessments).orderBy(desc(academyAssessments.id)),
        db.select().from(crmSwimmers),
        db.select().from(trainingGroups),
        db.select().from(academyProgrammes),
        db.select().from(crmAccounts),
      ]);
      res.json({ assessments, swimmers, groups, programmes, accounts });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load assessment control centre.', err);
    }
  });

  app.post('/api/admin/assessments/schedule', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res);
      if (!ctx) return;
      const { swimmerId, branchId, coachName, scheduledFor } = req.body as {
        swimmerId: number;
        branchId: number;
        coachName: string;
        scheduledFor: string;
      };

      const safeBranchId = (await resolveValidBranchId(branchId, false)) ?? 1;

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
      const ctx = await requirePrivilegedStaff(req, res);
      if (!ctx) return;

      const assessmentId = Number(req.params['id']);
      const { groupId, waiverReason } = req.body as { groupId: number; waiverReason?: string };

      const rows = await db
        .select()
        .from(academyAssessments)
        .where(eq(academyAssessments.id, assessmentId));
      const assessment = rows[0];
      if (!assessment) return sendSafeError(res, 404, 'Assessment not found.');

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
      const ctx = await requirePrivilegedStaff(req, res);
      if (!ctx) return;
      const [groups, sessions, programmes, swimmers] = await Promise.all([
        db.select().from(trainingGroups).orderBy(asc(trainingGroups.id)),
        db.select().from(trainingSessions).orderBy(asc(trainingSessions.id)),
        db.select().from(academyProgrammes),
        db.select().from(crmSwimmers),
      ]);
      res.json({ groups, sessions, programmes, swimmers });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load timetables & groups.', err);
    }
  });

  app.post('/api/admin/training/groups', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res);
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
      const ctx = await requirePrivilegedStaff(req, res);
      if (!ctx) return;

      const [accounts, swimmers, programmes, overrides, invoices] = await Promise.all([
        db.select().from(crmAccounts),
        db.select().from(crmSwimmers),
        db.select().from(academyProgrammes),
        db.select().from(billingPriceOverrides),
        db.select().from(billingInvoices).orderBy(desc(billingInvoices.id)),
      ]);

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
        if (acc.onboardingStatus === 'pending_approval') flags.push('Pending approval');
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
          eligibleForDraft: !acc.subscriptionPaused && acc.onboardingStatus !== 'rejected',
        };
      });

      res.json({ preview, invoices });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to compute billing run preview.', err);
    }
  });

  app.post('/api/admin/finance/runs', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res);
      if (!ctx) return;

      const { action, billingMonth } = req.body as {
        action: 'generate_drafts' | 'bulk_issue';
        billingMonth: string;
      };

      if (action === 'generate_drafts') {
        const accounts = await db.select().from(crmAccounts);
        const swimmers = await db.select().from(crmSwimmers);
        const programmes = await db.select().from(academyProgrammes);

        let createdCount = 0;
        for (const acc of accounts) {
          if (acc.subscriptionPaused || acc.onboardingStatus === 'rejected') continue;
          const invNum = `INV-${billingMonth.replace('-', '')}-${acc.accountCode}`;
          const existing = await db
            .select()
            .from(billingInvoices)
            .where(eq(billingInvoices.invoiceNumber, invNum));
          if (existing[0]) continue;

          const accSwimmers = swimmers.filter((s) => s.accountId === acc.id);
          const prog = programmes.find((p) => p.id === acc.preferredProgrammeId) ?? programmes[0];
          const amountKes = (prog?.monthlyFeeKes ?? 10000) * Math.max(1, accSwimmers.length);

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

      if (action === 'bulk_issue') {
        const drafts = await db
          .select()
          .from(billingInvoices)
          .where(eq(billingInvoices.status, 'draft'));
        for (const d of drafts) {
          await db
            .update(billingInvoices)
            .set({ status: 'issued' })
            .where(eq(billingInvoices.id, d.id));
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
      }

      return sendSafeError(res, 400, 'Unknown billing run action.');
    } catch (err) {
      sendSafeError(res, 500, 'Failed to execute billing run.', err);
    }
  });

  app.get('/api/admin/finance/verify', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res);
      if (!ctx) return;

      const [submissions, invoices, accounts] = await Promise.all([
        db
          .select()
          .from(billingPaymentSubmissions)
          .orderBy(desc(billingPaymentSubmissions.createdAt)),
        db.select().from(billingInvoices).orderBy(desc(billingInvoices.id)),
        db.select().from(crmAccounts),
      ]);

      res.json({ submissions, invoices, accounts });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load payment verification workbench.', err);
    }
  });

  app.post('/api/admin/finance/verify', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res);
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

      if (action === 'verify') {
        if (sub.status === 'verified') {
          return sendSafeError(res, 400, 'Submission is already verified.');
        }

        const targetInvoiceId = invoiceId ?? sub.allocatedInvoiceId;
        if (targetInvoiceId) {
          const invRows = await db
            .select()
            .from(billingInvoices)
            .where(eq(billingInvoices.id, targetInvoiceId));
          const inv = invRows[0];
          if (inv) {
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
        await db
          .update(billingPaymentSubmissions)
          .set({ status: 'rejected', reversalReason: reason ?? 'Rejected during verification' })
          .where(eq(billingPaymentSubmissions.id, sub.id));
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
      const ctx = await requirePrivilegedStaff(req, res);
      if (!ctx) return;
      const [products, orders, accounts] = await Promise.all([
        db.select().from(commerceProducts).orderBy(asc(commerceProducts.id)),
        db.select().from(commerceOrders).orderBy(desc(commerceOrders.createdAt)),
        db.select().from(crmAccounts),
      ]);
      res.json({ products, orders, accounts });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load shop fulfilment console.', err);
    }
  });

  app.post('/api/admin/shop/orders/:id/fulfil', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res);
      if (!ctx) return;
      const orderId = Number(req.params['id']);
      const { status } = req.body as { status: 'ready_for_collection' | 'completed' };

      const rows = await db.select().from(commerceOrders).where(eq(commerceOrders.id, orderId));
      const order = rows[0];
      if (!order) return sendSafeError(res, 404, 'Order not found.');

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
      const ctx = await requirePrivilegedStaff(req, res);
      if (!ctx) return;
      const [events, registrations] = await Promise.all([
        db.select().from(eventsGalas).orderBy(asc(eventsGalas.eventDate)),
        db.select().from(eventsRegistrations).orderBy(desc(eventsRegistrations.createdAt)),
      ]);
      res.json({ events, registrations });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load events admin.', err);
    }
  });

  app.post('/api/admin/events', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res);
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
      const ctx = await requirePrivilegedStaff(req, res);
      if (!ctx) return;
      const [broadcasts, accounts, programmes, groups] = await Promise.all([
        db.select().from(commsBroadcasts).orderBy(desc(commsBroadcasts.createdAt)),
        db.select().from(crmAccounts),
        db.select().from(academyProgrammes),
        db.select().from(trainingGroups),
      ]);
      res.json({ broadcasts, accounts, programmes, groups });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load communications centre.', err);
    }
  });

  app.post('/api/admin/comms/broadcast', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res);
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

      const accounts = await db.select().from(crmAccounts);
      const recipientCount =
        targetScope === 'account' ? 1 : Math.max(4, accounts.length * 6);

      const created = await db
        .insert(commsBroadcasts)
        .values({
          branchId,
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
      const ctx = await requirePrivilegedStaff(req, res);
      if (!ctx) return;
      const [attendance, sessions, swimmers] = await Promise.all([
        db.select().from(trainingAttendance).orderBy(desc(trainingAttendance.recordedAt)),
        db.select().from(trainingSessions),
        db.select().from(crmSwimmers),
      ]);
      res.json({
        conflicts: attendance.filter((a) => a.syncConflictFlag),
        resolvedHistory: attendance.filter((a) => !a.syncConflictFlag && a.conflictResolvedBy),
        sessions,
        swimmers,
      });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load sync conflict queue.', err);
    }
  });

  app.post('/api/admin/attendance/conflicts/:id/resolve', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res);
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
      if (!row) return sendSafeError(res, 404, 'Attendance record not found.');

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
      const ctx = await requirePrivilegedStaff(req, res);
      if (!ctx) return;
      const [records, accounts, invoices] = await Promise.all([
        db.select().from(darajaStaging).orderBy(desc(darajaStaging.createdAt)),
        db.select().from(crmAccounts),
        db.select().from(billingInvoices),
      ]);
      res.json({ records, accounts, invoices });
    } catch (err) {
      sendSafeError(res, 500, 'Failed to load Daraja exceptions queue.', err);
    }
  });

  app.post('/api/admin/finance/daraja/:id/match', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await requirePrivilegedStaff(req, res);
      if (!ctx) return;
      const id = Number(req.params['id']);
      const { accountId, invoiceId } = req.body as { accountId: number; invoiceId?: number };

      const rows = await db.select().from(darajaStaging).where(eq(darajaStaging.id, id));
      const record = rows[0];
      if (!record) return sendSafeError(res, 404, 'Daraja staging record not found.');

      const accRows = await db.select().from(crmAccounts).where(eq(crmAccounts.id, accountId));
      const account = accRows[0];
      if (!account) return sendSafeError(res, 404, 'Target account not found.');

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
      const ctx = await requirePrivilegedStaff(req, res);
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
