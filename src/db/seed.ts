import { FEE_TIERS, monthlyFeeKes } from '../shared/fees.ts';
import { and, count, eq, like } from 'drizzle-orm';
import { emailKey } from '../shared/email.ts';
import { db } from './index.ts';
import {
  academyAssessments,
  academyPackages,
  academyProgrammes,
  billingInvoices,
  billingPaymentChannels,
  billingPaymentSubmissions,
  billingPriceOverrides,
  billingVenueFees,
  commerceOrders,
  commerceProducts,
  commsBroadcasts,
  commsPreferences,
  coreBranches,
  coreMemberships,
  crmAccountGuardians,
  crmAccounts,
  crmConsents,
  crmSwimmerMedicalInfo,
  crmSwimmers,
  darajaStaging,
  opsAuditLogs,
  trainingAttendance,
  trainingGroups,
  trainingSessions,
  users,
} from './schema.ts';

export const ROLE_CAPABILITIES: Record<string, string[]> = {
  parent: ['parent:read', 'parent:write', 'shop:order', 'events:register'],
  coach: [
    'coach:read',
    'coach:attendance',
    'coach:assess',
    'ops:special_sessions',
    'ops:slots_view',
    'attendance:record',
    'calendar:edit',
  ],
  branch_finance_admin: [
    'admin:insights',
    'pool:tracking',
    'shop:take_payment',
    'coach:assess',
    'ops:special_sessions',
    'finance:add_charge',
    'finance:waiver_propose',
    'config:pool_charges',
    'ops:slots_manage',
    'finance:payment_settings',
    'ops:slots_view',
    'attendance:record',
    'attendance:edit',
    'calendar:edit',
    'admin:assisted_onboard',
    'admin:client_access',
    'admin:inbox',
    'admin:clients',
    'admin:medical_view',
    'admin:assessments',
    'admin:training',
    'admin:shop',
    'admin:events',
    'admin:comms',
    'admin:conflicts',
    'finance:runs',
    'finance:verify',
    'finance:reverse',
    'finance:daraja',
  ],
  general_manager: [
    'admin:insights',
    'config:contact',
    'config:notifications',
    'pool:tracking',
    'shop:take_payment',
    'policies:manage',
    'coach:assess',
    'ops:special_sessions',
    'finance:add_charge',
    'finance:waiver_propose',
    'finance:waiver_approve',
    'config:pricing',
    'config:pool_charges',
    'shop:manage_catalog',
    'ops:slots_manage',
    'finance:payment_settings',
    'ops:slots_view',
    'attendance:record',
    'attendance:edit',
    'calendar:edit',
    'admin:account_approve',
    'admin:assisted_onboard',
    'admin:client_access',
    'admin:inbox',
    'admin:clients',
    'admin:medical_view',
    'admin:assessments',
    'admin:placement_approve',
    'admin:training',
    'admin:price_approve',
    'admin:shop',
    'admin:events',
    'admin:comms',
    'admin:conflicts',
    'finance:runs',
    'finance:verify',
  ],
  owner: [
    'admin:insights',
    'config:contact',
    'config:notifications',
    'pool:tracking',
    'shop:take_payment',
    'policies:manage',
    'coach:assess',
    'ops:special_sessions',
    'finance:add_charge',
    'finance:waiver_propose',
    'finance:waiver_approve',
    'config:venues',
    'config:pricing',
    'config:pool_charges',
    'shop:manage_catalog',
    'ops:slots_manage',
    'finance:payment_settings',
    'finance:payment_approve',
    'ops:slots_view',
    'attendance:record',
    'attendance:edit',
    'calendar:edit',
    'owner:dashboard',
    'admin:account_approve',
    'admin:assisted_onboard',
    'admin:client_access',
    'admin:inbox',
    'admin:clients',
    'admin:medical_view',
    'admin:assessments',
    'admin:placement_approve',
    'admin:training',
    'admin:price_approve',
    'admin:shop',
    'admin:events',
    'admin:comms',
    'admin:conflicts',
    'finance:runs',
    'finance:verify',
    'finance:reverse',
    'finance:daraja',
  ],
  superadmin: [
    'admin:insights',
    'config:contact',
    'config:notifications',
    'pool:tracking',
    'shop:take_payment',
    'policies:manage',
    'ops:special_sessions',
    'finance:add_charge',
    'finance:waiver_propose',
    'finance:waiver_approve',
    'config:venues',
    'config:pricing',
    'config:pool_charges',
    'shop:manage_catalog',
    'ops:slots_manage',
    'finance:payment_settings',
    'finance:payment_approve',
    'ops:slots_view',
    'attendance:record',
    'attendance:edit',
    'calendar:edit',
    'superadmin:all',
    'owner:dashboard',
    'parent:read',
    'parent:write',
    'shop:order',
    'events:register',
    'coach:read',
    'coach:attendance',
    'coach:assess',
    'admin:account_approve',
    'admin:assisted_onboard',
    'admin:client_access',
    'admin:inbox',
    'admin:clients',
    'admin:medical_view',
    'admin:assessments',
    'admin:placement_approve',
    'admin:training',
    'admin:price_approve',
    'admin:shop',
    'admin:events',
    'admin:comms',
    'admin:conflicts',
    'finance:runs',
    'finance:verify',
    'finance:reverse',
    'finance:daraja',
  ],
};

// No hardcoded default: the superadmin address must be supplied via environment config.
const SUPERADMIN_EMAIL = (process.env['SUPERADMIN_EMAIL'] ?? '').trim().toLowerCase();
const SEED_DEMO_DATA = process.env['NODE_ENV'] !== 'production' || process.env['SEED_DEMO_DATA'] === 'true';

let seedPromise: Promise<void> | null = null;

export async function ensureSeeded(): Promise<void> {
  if (seedPromise) return seedPromise;
  seedPromise = runSeed().catch((err) => {
    seedPromise = null;
    throw err;
  });
  return seedPromise;
}

async function runSeed(): Promise<void> {
  const existing = await db.select({ total: count() }).from(coreBranches);
  if ((existing[0]?.total ?? 0) > 0) {
    return;
  }

  // 1. Branches
  const branches = await db
    .insert(coreBranches)
    .values([
      {
        code: 'KAREN',
        name: 'Maasai Schools Swimming Pool — Kerarapon',
        location: 'Kerarapon, Karen, Nairobi',
        poolSpec: '25m Heated Academy Pool + Learn-to-Swim Deck',
        mpesaPaybill: '522522',
        active: true,
      },
      {
        code: 'RONGAI',
        name: 'Daxton Gardens Hotel',
        location: 'Maasai Lodge Area, Ongata Rongai',
        poolSpec: '25m Competition & Squad Training Pool',
        mpesaPaybill: '522522',
        active: true,
      },
    ])
    .returning();

  const karen = branches[0]!;
  const rongai = branches[1]!;

  // 2. Programmes
  const programmes = await db
    .insert(academyProgrammes)
    .values([
      {
        branchId: karen.id,
        name: 'Rubber Ducks Foundation Squad',
        level: 'Foundation',
        ageRange: '4–7 yrs',
        description:
          'Water confidence, safety and fundamental swimming skills. The starting point of the Orion journey.',
        monthlyFeeKes: monthlyFeeKes(3),
        sessionsPerWeek: 3,
      },
      {
        branchId: karen.id,
        name: 'Development Squad',
        level: 'Development I & II',
        ageRange: '8–12 yrs',
        description:
          'Technical mastery, stroke development and preparation for competitive swimming, across Development I and Development II.',
        monthlyFeeKes: monthlyFeeKes(3),
        sessionsPerWeek: 3,
      },
      {
        branchId: rongai.id,
        name: 'Constellation Performance Squad',
        level: 'Performance',
        ageRange: '11–17 yrs',
        description:
          'High-performance training, competitive excellence and long-term athlete development.',
        monthlyFeeKes: monthlyFeeKes(5),
        sessionsPerWeek: 5,
      },
      {
        branchId: rongai.id,
        name: 'Development Squad',
        level: 'Development I & II',
        ageRange: '8–12 yrs',
        description:
          'Technical mastery, stroke development and preparation for competitive swimming.',
        monthlyFeeKes: monthlyFeeKes(3),
        sessionsPerWeek: 3,
      },
      // Every squad runs at every venue (kept after the originals so the indices above stay put).
      {
        branchId: karen.id,
        name: 'Constellation Performance Squad',
        level: 'Performance',
        ageRange: '11–17 yrs',
        description:
          'High-performance training, competitive excellence and long-term athlete development.',
        monthlyFeeKes: monthlyFeeKes(5),
        sessionsPerWeek: 5,
      },
      {
        branchId: rongai.id,
        name: 'Rubber Ducks Foundation Squad',
        level: 'Foundation',
        ageRange: '4–7 yrs',
        description:
          'Water confidence, safety and fundamental swimming skills. The starting point of the Orion journey.',
        monthlyFeeKes: monthlyFeeKes(3),
        sessionsPerWeek: 3,
      },
    ])
    .returning();

  const progTadpoles = programmes[0]!;
  const progDev = programmes[1]!;
  const progComp = programmes[2]!;
  const progClinic = programmes[3]!;

  // 3. Packages
  // Same five tiers (1-5 sessions a week) for every programme; flat KES 3,600 per weekly session.
  const packages = await db
    .insert(academyPackages)
    .values(
      programmes.flatMap((prog) =>
        FEE_TIERS.map((t) => ({
          programmeId: prog.id,
          name: `${t.label} / week`,
          billingCycle: 'Monthly',
          priceKes: t.monthlyFeeKes,
          sessionsIncluded: t.sessionsPerMonth,
        })),
      ),
    )
    .returning();
  /** Package for a programme at n sessions a week. */
  const pkgFor = (prog: { id: number }, n: number) =>
    packages.find((x) => x.programmeId === prog.id && x.priceKes === monthlyFeeKes(n))!;

  // 4. Training Groups
  const groups = await db
    .insert(trainingGroups)
    .values([
      {
        branchId: karen.id,
        programmeId: progTadpoles.id,
        name: 'Rubber Ducks (3x Weekly)',
        coachName: 'Coach David Ochieng',
        coachEmail: 'coach.ochieng@orionaq.ke',
        scheduleDay: 'Tue, Thu & Sat',
        scheduleTime: '4:30 PM (Tue/Thu) · 9:30 AM (Sat)',
        laneInfo: 'Lanes 1–2 (Shallow Deck)',
        capacity: 10,
        enrolledCount: 6,
      },
      {
        branchId: karen.id,
        programmeId: progDev.id,
        name: 'Development I — Polaris',
        coachName: 'Coach Grace Wanjiku',
        coachEmail: 'coach.wanjiku@orionaq.ke',
        scheduleDay: 'Mon, Thu & Fri',
        scheduleTime: '4:30 PM',
        laneInfo: 'Lanes 3–4 (25m)',
        capacity: 14,
        enrolledCount: 9,
      },
      {
        branchId: rongai.id,
        programmeId: progComp.id,
        name: 'Constellation Senior A',
        coachName: 'Coach Victor Kamau',
        coachEmail: 'coach.kamau@orionaq.ke',
        scheduleDay: 'Mon, Tue, Thu, Fri & Sat',
        scheduleTime: '4:30 PM (Weekdays) · 9:30 AM (Sat)',
        laneInfo: 'Lanes 1–4 (25m)',
        capacity: 16,
        enrolledCount: 11,
      },
      {
        branchId: rongai.id,
        programmeId: progClinic.id,
        name: 'Development II — Sirius',
        coachName: 'Coach Grace Wanjiku',
        coachEmail: 'coach.wanjiku@orionaq.ke',
        scheduleDay: 'Mon, Fri & Sat',
        scheduleTime: '4:30 PM (Mon/Fri) · 9:30 AM (Sat)',
        laneInfo: 'Lanes 1–3 (Daxton Deck)',
        capacity: 10,
        enrolledCount: 5,
      },
    ])
    .returning();

  const grpTadpoles = groups[0]!;
  const grpPolaris = groups[1]!;
  const grpSenior = groups[2]!;

  // Production safety: only reference data is seeded. Demo households, invoices and payments load
  // only outside production or with SEED_DEMO_DATA=true.
  if (!SEED_DEMO_DATA) return;

  // Demo payment channel only. In production an owner proposes the real Till/Paybill in the admin
  // console and a second approver activates it; nothing is assumed.
  await db.insert(billingPaymentChannels).values({
    branchId: null,
    channelType: 'paybill',
    shortcode: '522522',
    displayName: 'Orion Aquatics (demo)',
    status: 'active',
    proposedByUid: 'system',
    proposedByEmail: 'platform@orionaq.ke',
    approvedByUid: 'system',
    approvedByEmail: 'platform@orionaq.ke',
    activatedAt: new Date(),
  });

  // 5. Demo System Users
  const systemUsers = await db
    .insert(users)
    .values([
      {
        uid: 'seed-parent-njoroge',
        email: 'amina.njoroge@example.ke',
        displayName: 'Amina Njoroge',
      },
      {
        uid: 'seed-parent-mutua',
        email: 'brian.mutua@example.ke',
        displayName: 'Brian Mutua',
      },
      {
        uid: 'seed-parent-shah',
        email: 'priya.shah@example.ke',
        displayName: 'Priya Shah',
      },
    ])
    .returning();

  const uNjoroge = systemUsers[0]!;
  const uMutua = systemUsers[1]!;
  const uShah = systemUsers[2]!;

  // 6. CRM Accounts (oldest first testing: one submitted 72h ago for overdue KPI!)
  const now = Date.now();
  const hoursAgo = (h: number) => new Date(now - h * 3600 * 1000);

  const accounts = await db
    .insert(crmAccounts)
    .values([
      {
        ownerUserId: uNjoroge.id,
        branchId: karen.id,
        accountCode: 'OA-1042',
        guardianName: 'Amina Njoroge',
        guardianPhone: '+254 722 418 902',
        guardianEmail: 'amina.njoroge@example.ke',
        whatsappNumber: '+254 722 418 902',
        emergencyContactName: 'Peter Njoroge',
        emergencyContactPhone: '+254 733 512 110',
        onboardingStatus: 'placed',
        preferredProgrammeId: progDev.id,
        preferredPackageId: pkgFor(progDev, 3).id,
        otpVerified: true,
        submittedAt: hoursAgo(420),
      },
      {
        ownerUserId: uMutua.id,
        branchId: karen.id,
        accountCode: 'OA-1087',
        guardianName: 'Brian Mutua',
        guardianPhone: '+254 712 889 341',
        guardianEmail: 'brian.mutua@example.ke',
        whatsappNumber: '+254 712 889 341',
        emergencyContactName: 'Faith Mutua',
        emergencyContactPhone: '+254 711 204 590',
        onboardingStatus: 'pending_approval',
        preferredProgrammeId: progTadpoles.id,
        preferredPackageId: pkgFor(progTadpoles, 3).id,
        otpVerified: true,
        submittedAt: hoursAgo(68), // Overdue (>48h) approval KPI
      },
      {
        ownerUserId: uShah.id,
        branchId: rongai.id,
        accountCode: 'OA-1094',
        guardianName: 'Priya Shah',
        guardianPhone: '+254 734 902 114',
        guardianEmail: 'priya.shah@example.ke',
        whatsappNumber: '+254 734 902 114',
        emergencyContactName: 'Dev Shah',
        emergencyContactPhone: '+254 720 650 320',
        onboardingStatus: 'approved',
        preferredProgrammeId: progComp.id,
        preferredPackageId: pkgFor(progComp, 5).id,
        otpVerified: true,
        submittedAt: hoursAgo(26),
      },
      {
        ownerUserId: null,
        branchId: karen.id,
        accountCode: 'OA-1099',
        guardianName: 'Samuel Kiprop',
        guardianPhone: '+254 725 330 718',
        guardianEmail: 'samuel.kiprop@example.ke',
        whatsappNumber: '+254 725 330 718',
        emergencyContactName: 'Joyce Kiprop',
        emergencyContactPhone: '+254 722 991 044',
        onboardingStatus: 'pending_approval',
        subscriptionPaused: true,
        preferredProgrammeId: progDev.id,
        preferredPackageId: pkgFor(progDev, 3).id,
        otpVerified: true,
        submittedAt: hoursAgo(14),
      },
    ])
    .returning();

  const accNjoroge = accounts[0]!;
  const accMutua = accounts[1]!;
  const accShah = accounts[2]!;
  const accKiprop = accounts[3]!;

  // 7. Swimmers
  const swimmers = await db
    .insert(crmSwimmers)
    .values([
      {
        accountId: accNjoroge.id,
        firstName: 'Zuri',
        lastName: 'Njoroge',
        dob: '2016-05-14',
        gender: 'Female',
        swimCloudUrl: 'https://www.swimcloud.com/swimmer/2489101/',
        assessedLevel: 'Level 2 — Intermediate',
        currentGroupId: grpPolaris.id,
        enrolmentStatus: 'placed',
      },
      {
        accountId: accNjoroge.id,
        firstName: 'Jabari',
        lastName: 'Njoroge',
        dob: '2019-11-02',
        gender: 'Male',
        swimCloudUrl: '',
        assessedLevel: 'Level 1 — Beginner',
        currentGroupId: grpTadpoles.id,
        enrolmentStatus: 'placed',
      },
      {
        accountId: accMutua.id,
        firstName: 'Talia',
        lastName: 'Mutua',
        dob: '2020-03-21',
        gender: 'Female',
        swimCloudUrl: '',
        assessedLevel: 'Unassessed',
        currentGroupId: null,
        enrolmentStatus: 'pending',
      },
      {
        accountId: accShah.id,
        firstName: 'Aarav',
        lastName: 'Shah',
        dob: '2013-08-09',
        gender: 'Male',
        swimCloudUrl: 'https://www.swimcloud.com/swimmer/1984322/',
        assessedLevel: 'Unassessed',
        currentGroupId: null,
        enrolmentStatus: 'assessment_scheduled',
      },
      {
        accountId: accKiprop.id,
        firstName: 'Chebet',
        lastName: 'Kiprop',
        dob: '2015-01-30',
        gender: 'Female',
        swimCloudUrl: '',
        assessedLevel: 'Unassessed',
        currentGroupId: null,
        enrolmentStatus: 'pending',
      },
    ])
    .returning();

  const zuri = swimmers[0]!;
  const jabari = swimmers[1]!;
  const talia = swimmers[2]!;
  const aarav = swimmers[3]!;
  const chebet = swimmers[4]!;

  // 8. Medical Info
  await db.insert(crmSwimmerMedicalInfo).values([
    {
      swimmerId: zuri.id,
      allergies: 'Mild seasonal pollen rhinitis',
      conditions: 'Mild exercise-induced asthma (inhaler carried poolside)',
      medications: 'Salbutamol rescue inhaler (as needed)',
      doctorName: 'Dr. Wambui Karanja',
      doctorPhone: '+254 722 800 412',
      notes: 'Keep warm-up gradual during cold mornings.',
    },
    {
      swimmerId: jabari.id,
      allergies: 'None reported',
      conditions: 'None reported',
      medications: 'None',
      doctorName: 'Dr. Wambui Karanja',
      doctorPhone: '+254 722 800 412',
      notes: 'Cleared for full aquatic activity.',
    },
    {
      swimmerId: talia.id,
      allergies: 'Peanuts (strict dietary avoidance)',
      conditions: 'None reported',
      medications: 'EpiPen in swim bag',
      doctorName: 'Dr. Omondi Otieno',
      doctorPhone: '+254 710 345 801',
      notes: 'Notify camp staff for any snack breaks.',
    },
    {
      swimmerId: aarav.id,
      allergies: 'None reported',
      conditions: 'None reported',
      medications: 'None',
      doctorName: 'Dr. Mehta',
      doctorPhone: '+254 733 219 004',
      notes: 'Cleared for competitive squad training.',
    },
    {
      swimmerId: chebet.id,
      allergies: 'Chlorine sensitivity (uses protective goggles)',
      conditions: 'None reported',
      medications: 'None',
      doctorName: 'Dr. Mutai',
      doctorPhone: '+254 721 670 882',
      notes: 'Rinse immediately post-session.',
    },
  ]);

  // 9. Consents
  await db.insert(crmConsents).values([
    {
      accountId: accNjoroge.id,
      safeguardingAccepted: true,
      dataPrivacyAccepted: true,
      photoMediaOptIn: true,
      signedByName: 'Amina Njoroge',
    },
    {
      accountId: accMutua.id,
      safeguardingAccepted: true,
      dataPrivacyAccepted: true,
      photoMediaOptIn: false,
      signedByName: 'Brian Mutua',
    },
    {
      accountId: accShah.id,
      safeguardingAccepted: true,
      dataPrivacyAccepted: true,
      photoMediaOptIn: false,
      signedByName: 'Priya Shah',
    },
    {
      accountId: accKiprop.id,
      safeguardingAccepted: true,
      dataPrivacyAccepted: true,
      photoMediaOptIn: false,
      signedByName: 'Samuel Kiprop',
    },
  ]);

  // 10. Assessments
  await db.insert(academyAssessments).values([
    {
      swimmerId: zuri.id,
      branchId: karen.id,
      coachName: 'Coach Grace Wanjiku',
      scheduledFor: '2026-11-12 15:30',
      status: 'approved',
      waterConfidence: 5,
      buoyancy: 4,
      breathing: 4,
      bodyPosition: 4,
      propulsion: 4,
      strokeAbility: 4,
      endurance: 4,
      safety: 5,
      observations: 'Strong bilateral breathing and clean freestyle catch. Ready for Development I.',
      recommendedProgrammeId: progDev.id,
      recommendedGroupId: grpPolaris.id,
      approvedByEmail: 'gm@orionaq.ke',
    },
    {
      swimmerId: aarav.id,
      branchId: rongai.id,
      coachName: 'Coach Victor Kamau',
      scheduledFor: '2026-12-17 16:30',
      status: 'scheduled',
      observations: '',
      recommendedProgrammeId: progComp.id,
      recommendedGroupId: grpSenior.id,
    },
    {
      swimmerId: chebet.id,
      branchId: karen.id,
      coachName: 'Coach Grace Wanjiku',
      scheduledFor: '2026-12-18 10:00',
      status: 'completed',
      waterConfidence: 4,
      buoyancy: 4,
      breathing: 3,
      bodyPosition: 4,
      propulsion: 4,
      strokeAbility: 3,
      endurance: 4,
      safety: 5,
      observations: 'Good kick rhythm; needs rotary breathing drill refinement before squad placement.',
      recommendedProgrammeId: progDev.id,
      recommendedGroupId: grpPolaris.id,
    },
  ]);

  // 11. Today's Sessions & Attendance (including 1 real offline sync conflict!)
  const todayStr = new Date().toISOString().slice(0, 10);
  const sessions = await db
    .insert(trainingSessions)
    .values([
      {
        groupId: grpPolaris.id,
        branchId: karen.id,
        sessionDate: todayStr,
        topic: 'Freestyle Catch & Flip-Turn Mechanics',
        coachName: 'Coach Grace Wanjiku',
        status: 'scheduled',
      },
      {
        groupId: grpTadpoles.id,
        branchId: karen.id,
        sessionDate: todayStr,
        topic: 'Streamlined Glide & Bubble Breathing',
        coachName: 'Coach David Ochieng',
        status: 'scheduled',
      },
      {
        groupId: grpSenior.id,
        branchId: rongai.id,
        sessionDate: todayStr,
        topic: '200m IM Threshold Pace & Block Starts',
        coachName: 'Coach Victor Kamau',
        status: 'scheduled',
      },
    ])
    .returning();

  await db.insert(trainingAttendance).values([
    {
      clientUuid: 'seed-att-conflict-001',
      sessionId: sessions[0]!.id,
      swimmerId: zuri.id,
      status: 'absent', // Coach offline entry
      recordedByRole: 'coach',
      recordedByName: 'Coach Grace Wanjiku',
      adminOverrideStatus: 'excused',
      adminOverrideReason: 'Parent called front desk (school music recital)',
      syncConflictFlag: true,
    },
    {
      clientUuid: 'seed-att-002',
      sessionId: sessions[1]!.id,
      swimmerId: jabari.id,
      status: 'present',
      recordedByRole: 'coach',
      recordedByName: 'Coach David Ochieng',
      syncConflictFlag: false,
    },
  ]);

  // 12. Price Overrides (1 unusual >15% discount for Owner Exceptions Dashboard, 1 expired)
  await db.insert(billingPriceOverrides).values([
    {
      accountId: accKiprop.id,
      discountPercent: 25,
      reason: 'Sibling scholarship + mid-term pro-rata adjustment (proposed for GM review)',
      effectiveFrom: '2026-12-01',
      effectiveTo: '2027-03-31',
      status: 'proposed',
      proposedByUid: 'seed-admin-01',
      proposedByEmail: 'admin.karen@orionaq.ke',
    },
    {
      accountId: accNjoroge.id,
      discountPercent: 10,
      reason: 'Two-swimmer family concession (term 3)',
      effectiveFrom: '2026-09-01',
      effectiveTo: '2026-11-30',
      status: 'expired',
      proposedByUid: 'seed-admin-01',
      proposedByEmail: 'admin.karen@orionaq.ke',
      approvedByUid: 'seed-gm-01',
      approvedByEmail: 'gm@orionaq.ke',
    },
  ]);

  // 13. Invoices, Payments & Isolated Venue Pool Charges
  const invoices = await db
    .insert(billingInvoices)
    .values([
      {
        accountId: accNjoroge.id,
        branchId: karen.id,
        invoiceNumber: 'INV-2026-1201',
        billingMonth: '2026-12',
        category: 'tuition',
        description: 'December Tuition — Zuri (Development I) & Jabari (Rubber Ducks)',
        amountKes: 21600,
        paidKes: 10800,
        status: 'partially_paid',
        dueDate: '2026-12-10',
      },
      {
        accountId: accNjoroge.id,
        branchId: karen.id,
        invoiceNumber: 'INV-2026-1108',
        billingMonth: '2026-11',
        category: 'tuition',
        description: 'November Tuition — Njoroge Household',
        amountKes: 21600,
        paidKes: 21600,
        status: 'paid',
        dueDate: '2026-11-10',
      },
      {
        accountId: accShah.id,
        branchId: rongai.id,
        invoiceNumber: 'INV-2026-1209',
        billingMonth: '2026-12',
        category: 'tuition',
        description: 'Initial Assessment & Squad Registration — Aarav Shah',
        amountKes: 18000,
        paidKes: 0,
        status: 'issued',
        dueDate: '2026-12-20',
      },
    ])
    .returning();

  await db.insert(billingPaymentSubmissions).values([
    {
      accountId: accNjoroge.id,
      branchId: karen.id,
      mpesaRef: 'UK49Q2M81P',
      amountKes: 10800,
      payerPhone: '254722418902',
      paidAtText: '2026-12-03 09:42',
      rawSmsText:
        'UK49Q2M81P Confirmed. Ksh10,800.00 sent to ORION AQUATICS for account OA-1042 on 3/12/26 at 9:42 AM.',
      evidenceNote: 'Part payment for Zuri Dec tuition',
      status: 'verified',
      duplicateWarning: false,
      verifiedByUid: 'seed-finance-officer-01',
      verifiedByEmail: 'finance@orionaq.ke',
      allocatedInvoiceId: invoices[0]!.id,
    },
    {
      accountId: accNjoroge.id,
      branchId: karen.id,
      mpesaRef: 'UL16T7R42C',
      amountKes: 10800,
      payerPhone: '254722418902',
      paidAtText: '2026-12-16 08:15',
      rawSmsText:
        'UL16T7R42C Confirmed. Ksh10,800.00 sent to ORION AQUATICS for account OA-1042 on 16/12/26 at 8:15 AM.',
      evidenceNote: 'Balance for Jabari Dec tuition',
      status: 'pending',
      duplicateWarning: false,
      allocatedInvoiceId: invoices[0]!.id,
    },
    {
      accountId: accShah.id,
      branchId: rongai.id,
      mpesaRef: 'UL16T7R42C', // Intentional duplicate M-Pesa ref for workbench verification demo
      amountKes: 18000,
      payerPhone: '254734902114',
      paidAtText: '2026-12-16 09:05',
      rawSmsText: 'UL16T7R42C Confirmed. Ksh18,000.00 paid to ORION AQUATICS',
      evidenceNote: 'Duplicate of an earlier claim for the same M-Pesa reference — rejected (one live claim per reference).',
      status: 'rejected',
      duplicateWarning: true,
      allocatedInvoiceId: invoices[2]!.id,
    },
  ]);

  // Isolated Pool Venue Fees (excluded from ORION balance!)
  await db.insert(billingVenueFees).values([
    {
      accountId: accNjoroge.id,
      branchId: karen.id,
      venueName: 'Maasai Schools Pool Gate — Kerarapon',
      description: 'Monthly Facility Access Levy (2 Swimmers)',
      amountKes: 3000,
      dueDate: '2026-12-05',
      note: 'Settle directly at the pool reception desk via venue till. Excluded from Orion tuition balance.',
    },
  ]);

  // 14. Merchandise Products (showcasing attached Orion Aquatics Jersey artwork!)
  const products = await db
    .insert(commerceProducts)
    .values([
      {
        sku: 'OA-JERSEY-26',
        name: 'Orion Constellation Official Team Jersey',
        category: 'Apparel',
        description:
          'Custom-made Midnight Navy & Electric Cyan quick-dry technical jersey featuring the Orion Swimming Constellation front crest and full-back squad emblem.',
        priceKes: 2800,
        imageUrl: '/assets/aistudio/file_00000000db988211af603064b32343ac_c4828946.png',
        variantsJson: [
          { size: 'YXS (6–8y)', stockByBranch: { KAREN: 12, RONGAI: 8 } },
          { size: 'YS (9–11y)', stockByBranch: { KAREN: 15, RONGAI: 10 } },
          { size: 'YM (12–14y)', stockByBranch: { KAREN: 9, RONGAI: 14 } },
          { size: 'Adult S', stockByBranch: { KAREN: 6, RONGAI: 7 } },
          { size: 'Adult M', stockByBranch: { KAREN: 5, RONGAI: 6 } },
        ],
      },
      {
        sku: 'OA-ART-PACK',
        name: 'Orion Custom-Made Squad Kit (Front & Back Edition)',
        category: 'Apparel',
        description:
          'Full custom-sublimated Orion Aquatics training kit with ribbed cyan collar and moisture-wicking competition weave.',
        priceKes: 3400,
        imageUrl: '/assets/aistudio/IMG-20261209-WA0008_dc9b7f62.jpg',
        variantsJson: [
          { size: 'YXS (6–8y)', stockByBranch: { KAREN: 8, RONGAI: 6 } },
          { size: 'YS (9–11y)', stockByBranch: { KAREN: 10, RONGAI: 9 } },
          { size: 'YM (12–14y)', stockByBranch: { KAREN: 7, RONGAI: 8 } },
          { size: 'Adult M', stockByBranch: { KAREN: 4, RONGAI: 5 } },
        ],
      },
      {
        sku: 'OA-CAP-SIL',
        name: 'Constellation Silicone Competition Cap',
        category: 'Swim Gear',
        description:
          'High-compression wrinkle-free competition silicone cap in Midnight Navy with Electric Cyan Orion star mark.',
        priceKes: 950,
        imageUrl: 'svg:cap',
        variantsJson: [
          { size: 'Junior', stockByBranch: { KAREN: 24, RONGAI: 18 } },
          { size: 'Senior', stockByBranch: { KAREN: 20, RONGAI: 22 } },
        ],
      },
      {
        sku: 'OA-BOARD-PRO',
        name: 'Hydrodynamic Pull-Kick Training Board',
        category: 'Training Equipment',
        description:
          'Dual-density EVA foam kickboard & pull buoy combo calibrated for squad sprint and catch drills.',
        priceKes: 2200,
        imageUrl: 'svg:kickboard',
        variantsJson: [
          { size: 'Junior', stockByBranch: { KAREN: 11, RONGAI: 9 } },
          { size: 'Standard', stockByBranch: { KAREN: 14, RONGAI: 12 } },
        ],
      },
    ])
    .returning();

  // Sample Merchandise Order (one unpaid & one paid ready for collection to demonstrate fulfilment gate)
  const merchInv = await db
    .insert(billingInvoices)
    .values({
      accountId: accNjoroge.id,
      branchId: karen.id,
      invoiceNumber: 'INV-2026-M102',
      billingMonth: '2026-12',
      category: 'merchandise',
      description: 'Merch Order ORD-4012 — Orion Jersey (YS) for Zuri Njoroge',
      amountKes: 2800,
      paidKes: 2800,
      status: 'paid',
      dueDate: '2026-12-16',
    })
    .returning();

  await db.insert(commerceOrders).values([
    {
      accountId: accNjoroge.id,
      branchId: karen.id,
      orderNumber: 'ORD-4012',
      invoiceId: merchInv[0]!.id,
      itemsJson: [
        {
          productId: products[0]!.id,
          productName: products[0]!.name,
          size: 'YS (9–11y)',
          swimmerId: zuri.id,
          swimmerName: 'Zuri Njoroge',
          qty: 1,
          unitPriceKes: 2800,
        },
      ],
      totalKes: 2800,
      paymentStatus: 'paid',
      fulfilmentStatus: 'ready_for_collection',
    },
  ]);

  // 15. Events & galas: none seeded. They appear only once an admin adds them.

  // 16. Comms Preferences & Broadcasts
  await db.insert(commsPreferences).values([
    {
      accountId: accNjoroge.id,
      preferredChannel: 'whatsapp',
      whatsappOptIn: true,
      smsOptIn: true,
      emailOptIn: true,
      quietHoursStart: '21:00',
      quietHoursEnd: '06:30',
    },
  ]);

  await db.insert(commsBroadcasts).values([
    {
      branchId: null,
      targetScope: 'all',
      targetLabel: 'All Active Families — Training Commitment',
      channel: 'whatsapp',
      templateName: 'Training Commitment (3x Weekly)',
      subject: 'Important: Three Training Sessions Per Week',
      message:
        'Parents are requested to plan accordingly so swimmers attend THREE TRAINING SESSIONS PER WEEK. Available times: Mon 4:30 PM, Tue 4:30 PM, Thu 4:30 PM, Fri 4:30 PM, Sat 9:30 AM. This increased frequency fast-tracks physical conditioning, technical development, and competition readiness.',
      recipientCount: 84,
      sentByEmail: 'gm@orionaq.ke',
    },
    {
      branchId: karen.id,
      targetScope: 'branch',
      targetLabel: 'Maasai Schools Swimming Pool Kerarapon — All Active Families',
      channel: 'whatsapp',
      templateName: 'Gala Entry Window Open',
      subject: 'Nairobi Invitational Constellation Gala Entries',
      message:
        'Entries for the January 24 Constellation Gala at Kasarani are open in the Parent Portal Events tab. Please confirm swimmer consent before Jan 10.',
      recipientCount: 42,
      sentByEmail: 'admin.karen@orionaq.ke',
    },
  ]);

  // 17. Unmatched Daraja Webhook Staging Records
  await db.insert(darajaStaging).values([
    {
      transId: 'UL15K9W21B',
      transType: 'C2B',
      transAmountKes: 10800,
      msisdn: '254722418902',
      billRefNumber: 'ZURI-DEC',
      transTime: '2026-12-15 14:22:10',
      status: 'unmatched',
    },
    {
      transId: 'UL16P3N88M',
      transType: 'STK',
      transAmountKes: 18000,
      msisdn: '254734902114',
      billRefNumber: 'SHAH-SQUAD',
      transTime: '2026-12-16 07:48:03',
      status: 'unmatched',
    },
  ]);

  // 18. Initial Audit Log
  await db.insert(opsAuditLogs).values({
    actorUid: 'system',
    actorEmail: 'platform@orionaq.ke',
    action: 'PLATFORM_BOOTSTRAP',
    targetType: 'system',
    targetId: '0001',
    details: 'Initialized Orion Aquatics multi-branch dataset',
  });
}

/** Account codes are unique; the usual one may already belong to an account staff opened or moved. */
export async function freeAccountCode(q: Pick<typeof db, 'select'>, wanted: number): Promise<string> {
  for (let n = wanted; ; n += 10_000) {
    const code = `OA-${n}`;
    if (!(await q.select({ id: crmAccounts.id }).from(crmAccounts).where(eq(crmAccounts.accountCode, code)))[0]) return code;
  }
}

export async function bootstrapUserAccount(
  uid: string,
  email: string,
  displayName: string,
  emailVerified = false,
) {
  await ensureSeeded();

  const normalizedEmail = email.trim().toLowerCase();
  const safeName = displayName || email.split('@')[0] || 'Member';

  // Claim pre-delegated user row if Superadmin delegated a role to this email before first sign-in
  // (staff role) or opened a client account for it. Matched by Google account, not by spelling.
  const known = (await db.select({ id: users.id }).from(users).where(eq(users.uid, uid)))[0];
  const pendingRows = known ? [] : (await db.select().from(users).where(like(users.uid, 'pending:%'))).filter((u) => emailKey(u.email) === emailKey(normalizedEmail));
  if (pendingRows[0] && !emailVerified) {
    throw new Error('EMAIL_NOT_VERIFIED');
  }
  if (pendingRows[0]) {
    await db
      .update(users)
      .set({ uid, email: normalizedEmail, displayName: safeName, emailVerified })
      .where(and(eq(users.id, pendingRows[0].id), eq(users.uid, pendingRows[0].uid)));
  }

  const upserted = await db
    .insert(users)
    .values({ uid, email: normalizedEmail, displayName: safeName, emailVerified })
    .onConflictDoUpdate({
      target: users.uid,
      set: { email: normalizedEmail, displayName: safeName, emailVerified },
    })
    .returning();

  const user = upserted[0]!;
  const existingMemberships = await db
    .select()
    .from(coreMemberships)
    .where(eq(coreMemberships.userId, user.id));

  const branches = await db.select().from(coreBranches);
  const karen = branches[0]!;
  const isDefaultSuperadmin =
    emailVerified && SUPERADMIN_EMAIL !== '' && normalizedEmail === SUPERADMIN_EMAIL;

  if (existingMemberships.length === 0) {
    const initialRole = isDefaultSuperadmin ? 'superadmin' : 'parent';
    // Provision initial membership + link household account so user immediately has rich experience across portals
    await db.insert(coreMemberships).values([
      {
        userId: user.id,
        branchId: karen.id,
        role: initialRole,
        capabilities: ROLE_CAPABILITIES[initialRole]!,
        isActive: true,
      },
    ]);

    // Check if there is an account owned by this user; if not, create or attach a household profile
    const ownedAccounts = await db
      .select()
      .from(crmAccounts)
      .where(eq(crmAccounts.ownerUserId, user.id));
    const shares = (await db.select({ id: crmAccountGuardians.id }).from(crmAccountGuardians).where(eq(crmAccountGuardians.userId, user.id)))[0]; // second parent on a family's account

    if (ownedAccounts.length === 0 && !shares && initialRole === 'parent') {
      // Every new parent gets a fresh, empty household account. Never attach existing or sample data.
      const code = await freeAccountCode(db, 1100 + user.id);
      const newAcc = await db
        .insert(crmAccounts)
        .values({
          ownerUserId: user.id,
          branchId: karen.id,
          accountCode: code,
          guardianName: displayName || email.split('@')[0] || 'Parent Guardian',
          guardianPhone: '',
          guardianEmail: email,
          whatsappNumber: '',
          emergencyContactName: '',
          emergencyContactPhone: '',
          onboardingStatus: 'draft',
          otpVerified: false,
        })
        .returning();
      await db.insert(commsPreferences).values({
        accountId: newAcc[0]!.id,
        preferredChannel: 'whatsapp',
      });
    }
  } else if (
    isDefaultSuperadmin &&
    !existingMemberships.some((m) => m.role === 'superadmin')
  ) {
    // Ensure the workspace superadmin receives the superadmin role if they signed in prior to this update
    await db
      .update(coreMemberships)
      .set({ isActive: false })
      .where(eq(coreMemberships.userId, user.id));
    await db.insert(coreMemberships).values({
      userId: user.id,
      branchId: karen.id,
      role: 'superadmin',
      capabilities: ROLE_CAPABILITIES['superadmin']!,
      isActive: true,
    });
  }

  const memberships = await db
    .select()
    .from(coreMemberships)
    .where(eq(coreMemberships.userId, user.id));

  return { user, memberships, branches };
}
