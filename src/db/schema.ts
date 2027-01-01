import type { PlanCharge } from '../shared/standing.ts';
import { index,
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  /** false: joined with a password and has not opened the link we emailed. Orion never links an existing account to such a sign-in. */
  emailVerified: boolean('email_verified').notNull().default(true),
  displayName: text('display_name').notNull().default(''),
  mfaVerifiedAt: timestamp('mfa_verified_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  // active | disabled | deleted. Anything but 'active' is refused on every authenticated request.
  status: text('status').notNull().default('active'),
  statusReason: text('status_reason').notNull().default(''),
  statusChangedAt: timestamp('status_changed_at'),
});

export const coreBranches = pgTable('core_branches', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  location: text('location').notNull(),
  poolSpec: text('pool_spec').notNull(),
  mpesaPaybill: text('mpesa_paybill').notNull().default('522522'),
  active: boolean('active').notNull().default(true),
});

export const coreMemberships = pgTable('core_memberships', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id)
    .notNull(),
  branchId: integer('branch_id').references(() => coreBranches.id),
  role: text('role').notNull(), // parent | coach | branch_finance_admin | general_manager | owner | superadmin
  capabilities: jsonb('capabilities').$type<string[]>().notNull().default([]),
  // Exceptions for this one person on top of their role (superadmin only). See src/shared/authority.ts.
  grants: jsonb('grants').$type<Record<string, boolean>>().notNull().default({}),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

/** Authority matrix: differences from the built-in role defaults. No row = the default applies. */
export const coreRoleGrants = pgTable('core_role_grants', {
  id: serial('id').primaryKey(),
  role: text('role').notNull(),
  capability: text('capability').notNull(),
  granted: boolean('granted').notNull(),
  updatedByEmail: text('updated_by_email').notNull().default(''),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (t) => [uniqueIndex('uq_role_grant').on(t.role, t.capability)]);

export const academyProgrammes = pgTable('academy_programmes', {
  id: serial('id').primaryKey(),
  branchId: integer('branch_id')
    .references(() => coreBranches.id)
    .notNull(),
  name: text('name').notNull(),
  level: text('level').notNull(),
  ageRange: text('age_range').notNull(),
  description: text('description').notNull(),
  monthlyFeeKes: integer('monthly_fee_kes').notNull(),
  sessionsPerWeek: integer('sessions_per_week').notNull().default(2),
});

export const academyPackages = pgTable('academy_packages', {
  id: serial('id').primaryKey(),
  programmeId: integer('programme_id')
    .references(() => academyProgrammes.id)
    .notNull(),
  name: text('name').notNull(),
  billingCycle: text('billing_cycle').notNull().default('Monthly'),
  priceKes: integer('price_kes').notNull(),
  sessionsIncluded: integer('sessions_included').notNull().default(8),
  active: boolean('active').notNull().default(true),
});

export const trainingGroups = pgTable('training_groups', {
  id: serial('id').primaryKey(),
  branchId: integer('branch_id')
    .references(() => coreBranches.id)
    .notNull(),
  programmeId: integer('programme_id')
    .references(() => academyProgrammes.id)
    .notNull(),
  name: text('name').notNull(),
  coachName: text('coach_name').notNull(),
  coachEmail: text('coach_email').notNull(),
  scheduleDay: text('schedule_day').notNull(),
  scheduleTime: text('schedule_time').notNull(),
  laneInfo: text('lane_info').notNull(),
  capacity: integer('capacity').notNull().default(12),
  enrolledCount: integer('enrolled_count').notNull().default(0),
});

export const crmAccounts = pgTable('crm_accounts', {
  id: serial('id').primaryKey(),
  ownerUserId: integer('owner_user_id').references(() => users.id),
  branchId: integer('branch_id')
    .references(() => coreBranches.id)
    .notNull(),
  accountCode: text('account_code').notNull().unique(),
  guardianName: text('guardian_name').notNull(),
  guardianPhone: text('guardian_phone').notNull(),
  guardianEmail: text('guardian_email').notNull(),
  whatsappNumber: text('whatsapp_number').notNull(),
  emergencyContactName: text('emergency_contact_name').notNull(),
  emergencyContactPhone: text('emergency_contact_phone').notNull(),
  // Asked once at sign-up and reused to pre-fill every form.
  guardianRelationship: text('guardian_relationship').notNull().default(''),
  emergencyContactRelationship: text('emergency_contact_relationship').notNull().default(''),
  preferredTrainingDays: jsonb('preferred_training_days').$type<string[]>().notNull().default([]),
  onboardingStatus: text('onboarding_status').notNull().default('pending_approval'),
  statusReason: text('status_reason').notNull().default(''),
  subscriptionPaused: boolean('subscription_paused').notNull().default(false),
  preferredProgrammeId: integer('preferred_programme_id'),
  preferredPackageId: integer('preferred_package_id'),
  otpVerified: boolean('otp_verified').notNull().default(false),
  // Set when Orion staff created the account on behalf of a client (assisted onboarding).
  assistedByEmail: text('assisted_by_email').notNull().default(''),
  submittedAt: timestamp('submitted_at').defaultNow().notNull(),
  /** Notices newer than this are unread. */
  noticesSeenAt: timestamp('notices_seen_at').defaultNow().notNull(),
  /** Last time the family used the app. */
  lastSeenAt: timestamp('last_seen_at').defaultNow().notNull(),
  // onboardingStatus 'inactive': what it was before, and whether the family has asked to come back.
  inactiveAt: timestamp('inactive_at'),
  statusBeforeInactive: text('status_before_inactive').notNull().default(''),
  activationRequestedAt: timestamp('activation_requested_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

/** The second parent or guardian who can open an account with their own sign-in. One per account. */
export const crmAccountGuardians = pgTable('crm_account_guardians', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').references(() => crmAccounts.id).notNull().unique(),
  userId: integer('user_id').references(() => users.id).notNull().unique(),
  addedByEmail: text('added_by_email').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export interface PlanWish { slotIds: number[]; months: number; startDate: string }

export interface KitWish { productId: number; productName: string; size: string; priceKes: number }
export const crmSwimmers = pgTable('crm_swimmers', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id')
    .references(() => crmAccounts.id)
    .notNull(),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull(),
  dob: text('dob').notNull(),
  gender: text('gender').notNull(),
  swimCloudUrl: text('swim_cloud_url').notNull().default(''),
  assessedLevel: text('assessed_level').notNull().default('Unassessed'),
  currentGroupId: integer('current_group_id'),
  enrolmentStatus: text('enrolment_status').notNull().default('pending'),
  // The swimmer's own squad (siblings may differ). Null = the squad chosen for the family.
  programmeId: integer('programme_id'),
  // Training days chosen before the account is approved. Turned into bookings and a plan on approval.
  planWish: jsonb('plan_wish').$type<PlanWish | null>(),
  // Joining t-shirt chosen before approval, with the price shown at the time. Ordered on approval.
  kitWish: jsonb('kit_wish').$type<KitWish | null>(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const crmSwimmerMedicalInfo = pgTable('crm_swimmer_medical_info', {
  id: serial('id').primaryKey(),
  swimmerId: integer('swimmer_id')
    .references(() => crmSwimmers.id)
    .notNull()
    .unique(),
  allergies: text('allergies').notNull().default('None reported'),
  conditions: text('conditions').notNull().default('None reported'),
  medications: text('medications').notNull().default('None'),
  doctorName: text('doctor_name').notNull().default(''),
  doctorPhone: text('doctor_phone').notNull().default(''),
  notes: text('notes').notNull().default(''),
  updatedByEmail: text('updated_by_email').notNull().default(''),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const crmConsents = pgTable('crm_consents', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id')
    .references(() => crmAccounts.id)
    .notNull(),
  safeguardingAccepted: boolean('safeguarding_accepted').notNull().default(false),
  dataPrivacyAccepted: boolean('data_privacy_accepted').notNull().default(false),
  photoMediaOptIn: boolean('photo_media_opt_in').notNull().default(false),
  signedByName: text('signed_by_name').notNull(),
  signedAt: timestamp('signed_at').defaultNow().notNull(),
});

export const academyAssessments = pgTable('academy_assessments', {
  id: serial('id').primaryKey(),
  swimmerId: integer('swimmer_id')
    .references(() => crmSwimmers.id)
    .notNull(),
  branchId: integer('branch_id')
    .references(() => coreBranches.id)
    .notNull(),
  coachName: text('coach_name').notNull(),
  scheduledFor: text('scheduled_for').notNull(),
  status: text('status').notNull().default('scheduled'), // scheduled | completed | approved | waived
  waterConfidence: integer('water_confidence').notNull().default(0),
  buoyancy: integer('buoyancy').notNull().default(0),
  breathing: integer('breathing').notNull().default(0),
  bodyPosition: integer('body_position').notNull().default(0),
  propulsion: integer('propulsion').notNull().default(0),
  strokeAbility: integer('stroke_ability').notNull().default(0),
  endurance: integer('endurance').notNull().default(0),
  safety: integer('safety').notNull().default(0),
  observations: text('observations').notNull().default(''),
  recommendedProgrammeId: integer('recommended_programme_id'),
  recommendedGroupId: integer('recommended_group_id'),
  waiverReason: text('waiver_reason').notNull().default(''),
  approvedByEmail: text('approved_by_email').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const trainingSessions = pgTable('training_sessions', {
  id: serial('id').primaryKey(),
  groupId: integer('group_id')
    .references(() => trainingGroups.id)
    .notNull(),
  branchId: integer('branch_id')
    .references(() => coreBranches.id)
    .notNull(),
  sessionDate: text('session_date').notNull(),
  topic: text('topic').notNull(),
  coachName: text('coach_name').notNull(),
  status: text('status').notNull().default('scheduled'),
});

export const trainingAttendance = pgTable('training_attendance', {
  id: serial('id').primaryKey(),
  clientUuid: text('client_uuid').notNull().unique(),
  sessionId: integer('session_id')
    .references(() => trainingSessions.id)
    .notNull(),
  swimmerId: integer('swimmer_id')
    .references(() => crmSwimmers.id)
    .notNull(),
  status: text('status').notNull(), // present | absent | excused | late
  recordedByRole: text('recorded_by_role').notNull().default('coach'),
  recordedByName: text('recorded_by_name').notNull().default('Coach'),
  adminOverrideStatus: text('admin_override_status').notNull().default(''),
  adminOverrideReason: text('admin_override_reason').notNull().default(''),
  syncConflictFlag: boolean('sync_conflict_flag').notNull().default(false),
  conflictResolvedBy: text('conflict_resolved_by').notNull().default(''),
  conflictResolutionNote: text('conflict_resolution_note').notNull().default(''),
  recordedAt: timestamp('recorded_at').defaultNow().notNull(),
});

export const billingPriceOverrides = pgTable('billing_price_overrides', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id')
    .references(() => crmAccounts.id)
    .notNull(),
  discountPercent: integer('discount_percent').notNull().default(0),
  fixedAmountKes: integer('fixed_amount_kes'),
  reason: text('reason').notNull(),
  effectiveFrom: text('effective_from').notNull(),
  effectiveTo: text('effective_to').notNull(),
  status: text('status').notNull().default('proposed'), // proposed | approved | rejected | expired
  proposedByUid: text('proposed_by_uid').notNull(),
  proposedByEmail: text('proposed_by_email').notNull(),
  approvedByUid: text('approved_by_uid').notNull().default(''),
  approvedByEmail: text('approved_by_email').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const billingInvoices = pgTable('billing_invoices', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id')
    .references(() => crmAccounts.id)
    .notNull(),
  branchId: integer('branch_id')
    .references(() => coreBranches.id)
    .notNull(),
  invoiceNumber: text('invoice_number').notNull().unique(),
  billingMonth: text('billing_month').notNull(),
  category: text('category').notNull().default('tuition'), // tuition | merchandise | event
  description: text('description').notNull(),
  amountKes: integer('amount_kes').notNull(),
  paidKes: integer('paid_kes').notNull().default(0),
  // Written off through an approved waiver. What is owed = amount - paid - waived.
  waivedKes: integer('waived_kes').notNull().default(0),
  status: text('status').notNull().default('issued'), // draft | issued | partially_paid | paid | void
  dueDate: text('due_date').notNull(),
  // What a subscription charge covers, month by month. null: not a subscription, or made before this was kept.
  planJson: jsonb('plan_json').$type<PlanCharge>(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const billingPaymentSubmissions = pgTable('billing_payment_submissions', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id')
    .references(() => crmAccounts.id)
    .notNull(),
  branchId: integer('branch_id')
    .references(() => coreBranches.id)
    .notNull(),
  mpesaRef: text('mpesa_ref').notNull(),
  amountKes: integer('amount_kes').notNull(),
  payerPhone: text('payer_phone').notNull(),
  paidAtText: text('paid_at_text').notNull(),
  rawSmsText: text('raw_sms_text').notNull().default(''),
  evidenceNote: text('evidence_note').notNull().default(''),
  status: text('status').notNull().default('pending'), // pending | verified | reversed | rejected
  duplicateWarning: boolean('duplicate_warning').notNull().default(false),
  verifiedByUid: text('verified_by_uid').notNull().default(''),
  verifiedByEmail: text('verified_by_email').notNull().default(''),
  reversedByUid: text('reversed_by_uid').notNull().default(''),
  reversalReason: text('reversal_reason').notNull().default(''),
  allocatedInvoiceId: integer('allocated_invoice_id'),
  // How a verified payment was spread over invoices, and what is left as credit.
  allocationsJson: jsonb('allocations_json').$type<Array<{ invoiceId: number; amountKes: number }>>().notNull().default([]),
  creditKes: integer('credit_kes').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const billingVenueFees = pgTable('billing_venue_fees', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id')
    .references(() => crmAccounts.id)
    .notNull(),
  branchId: integer('branch_id')
    .references(() => coreBranches.id)
    .notNull(),
  venueName: text('venue_name').notNull(),
  description: text('description').notNull(),
  amountKes: integer('amount_kes').notNull(),
  dueDate: text('due_date').notNull(),
  note: text('note').notNull(),
});

export interface ProductVariantStock {
  size: string;
  stockByBranch: Record<string, number>;
}

export const commerceProducts = pgTable('commerce_products', {
  id: serial('id').primaryKey(),
  sku: text('sku').notNull().unique(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  description: text('description').notNull(),
  priceKes: integer('price_kes').notNull(),
  imageUrl: text('image_url').notNull(),
  variantsJson: jsonb('variants_json').$type<ProductVariantStock[]>().notNull().default([]),
  active: boolean('active').notNull().default(true),
  /** Offered to new swimmers as their joining t-shirt. */
  joiningTee: boolean('joining_tee').notNull().default(false),
});

export interface OrderLineItem {
  productId: number;
  productName: string;
  size: string;
  /** null: for an adult (swimmerName holds their name). */
  swimmerId: number | null;
  swimmerName: string;
  qty: number;
  unitPriceKes: number;
}

export const commerceOrders = pgTable('commerce_orders', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id')
    .references(() => crmAccounts.id)
    .notNull(),
  branchId: integer('branch_id')
    .references(() => coreBranches.id)
    .notNull(),
  orderNumber: text('order_number').notNull().unique(),
  invoiceId: integer('invoice_id').references(() => billingInvoices.id),
  itemsJson: jsonb('items_json').$type<OrderLineItem[]>().notNull().default([]),
  totalKes: integer('total_kes').notNull(),
  paymentStatus: text('payment_status').notNull().default('unpaid'), // unpaid | paid
  fulfilmentStatus: text('fulfilment_status').notNull().default('pending'), // pending | ready_for_collection | completed
  fulfilledBy: text('fulfilled_by').notNull().default(''),
  // shop: paid on its own, outside the training balance. joining: on the balance, handed over when it is cleared.
  kind: text('kind').notNull().default('shop'),
  contactPhone: text('contact_phone').notNull().default(''),
  calledAt: timestamp('called_at'),
  calledByEmail: text('called_by_email').notNull().default(''),
  paidMethod: text('paid_method').notNull().default(''),
  paidRef: text('paid_ref').notNull().default(''),
  paidAt: timestamp('paid_at'),
  paidByEmail: text('paid_by_email').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export interface EventSession { name: string; startTime: string; endTime: string; capacity: number }

export const eventsGalas = pgTable('events_galas', {
  id: serial('id').primaryKey(),
  // Camps and clinics belong to a venue. Galas, trips and other events are for every branch (null).
  branchId: integer('branch_id').references(() => coreBranches.id),
  title: text('title').notNull(),
  eventType: text('event_type').notNull().default('gala'), // gala | camp | clinic | trip | other
  eventDate: text('event_date').notNull(),
  endDate: text('end_date'), // null = one day
  venue: text('venue').notNull().default(''),
  eligibleProgrammes: text('eligible_programmes').notNull(),
  minAge: integer('min_age').notNull().default(5),
  maxAge: integer('max_age').notNull().default(18),
  feeKes: integer('fee_kes').notNull(),
  /** Galas: charged per race. Families confirm first; each swimmer's total is posted once entries are done. */
  feeLater: boolean('fee_later').notNull().default(false),
  /** Galas: what families must know, shown when they open the card. */
  importantInfo: text('important_info').notNull().default(''),
  /** Galas: last day families can confirm, decline or change. null = until the gala. */
  entriesClose: text('entries_close'),
  /** Galas: the phone number families pay race fees to. Never on the Orion balance. */
  payPhone: text('pay_phone').notNull().default(''),
  /** Galas: the swimmers staff selected. null = every swimmer in the age range. Never public. */
  eligibleSwimmerIds: jsonb('eligible_swimmer_ids').$type<number[]>(),
  transportNotes: text('transport_notes').notNull().default(''),
  capacity: integer('capacity'), // null = open
  // Camps and clinics: up to three sessions a day, each with its own time and places.
  sessionsJson: jsonb('sessions_json').$type<EventSession[]>().notNull().default([]),
  trainingDays: jsonb('training_days').$type<number[]>().notNull().default([]),
  weeklyFeeKes: integer('weekly_fee_kes'), // camps
  walkInFeeKes: integer('walk_in_fee_kes'), // camps
  flyerUrl: text('flyer_url').notNull().default(''),
  registeredCount: integer('registered_count').notNull().default(0),
  description: text('description').notNull().default(''),
  // Soft remove: hidden from visitors and parents, kept for existing registrations and invoices.
  active: boolean('active').notNull().default(true),
});

export const eventsRegistrations = pgTable('events_registrations', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id')
    .references(() => eventsGalas.id)
    .notNull(),
  accountId: integer('account_id')
    .references(() => crmAccounts.id)
    .notNull(),
  swimmerId: integer('swimmer_id')
    .references(() => crmSwimmers.id)
    .notNull(),
  swimmerName: text('swimmer_name').notNull(),
  consentSigned: boolean('consent_signed').notNull().default(true),
  sessionName: text('session_name').notNull().default(''),
  datesJson: jsonb('dates_json').$type<string[]>().notNull().default([]), // camp days bought, or gala days chosen
  /** The family's message to Orion. */
  note: text('note').notNull().default(''),
  invoiceId: integer('invoice_id').references(() => billingInvoices.id),
  paymentStatus: text('payment_status').notNull().default('unpaid'), // galas: fee_later | unpaid | sent | paid | free
  /** Galas: this swimmer's total for their races, paid outside Orion fees. null = not posted. */
  feeKes: integer('fee_kes'),
  /** Galas: the payment message the family pasted. */
  paymentMessage: text('payment_message').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const commsPreferences = pgTable('comms_preferences', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id')
    .references(() => crmAccounts.id)
    .notNull()
    .unique(),
  preferredChannel: text('preferred_channel').notNull().default('whatsapp'), // whatsapp | sms | email
  whatsappOptIn: boolean('whatsapp_opt_in').notNull().default(true),
  smsOptIn: boolean('sms_opt_in').notNull().default(true),
  emailOptIn: boolean('email_opt_in').notNull().default(true),
  quietHoursStart: text('quiet_hours_start').notNull().default('21:00'),
  quietHoursEnd: text('quiet_hours_end').notNull().default('07:00'),
});

export const commsBroadcasts = pgTable('comms_broadcasts', {
  id: serial('id').primaryKey(),
  branchId: integer('branch_id').references(() => coreBranches.id),
  targetScope: text('target_scope').notNull(), // all | branch | programme | group | account
  targetLabel: text('target_label').notNull(),
  targetId: integer('target_id'), // group or account id when the scope is group | account
  channel: text('channel').notNull(), // whatsapp | sms | email
  templateName: text('template_name').notNull(),
  subject: text('subject').notNull(),
  message: text('message').notNull(),
  recipientCount: integer('recipient_count').notNull().default(0),
  sentByEmail: text('sent_by_email').notNull(), // 'system' = an automatic reminder
  /** The page a family opens from the notice, e.g. /parent/payments. */
  link: text('link').notNull().default(''),
  /** When it was sent to phones. null = still to send. */
  pushedAt: timestamp('pushed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => [index('idx_broadcast_target').on(t.targetScope, t.targetId)]);

/** One row for each automatic reminder, so none is sent twice. */
export const commsRemindersSent = pgTable('comms_reminders_sent', {
  key: text('key').primaryKey(), // e.g. training:2027-01-05:12
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
/** Phones and browsers that get alerts. */
export const commsPushDevices = pgTable('comms_push_devices', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id).notNull(),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const darajaStaging = pgTable('daraja_staging', {
  id: serial('id').primaryKey(),
  transId: text('trans_id').notNull().unique(),
  transType: text('trans_type').notNull().default('C2B'), // C2B | STK
  transAmountKes: integer('trans_amount_kes').notNull(),
  msisdn: text('msisdn').notNull(),
  billRefNumber: text('bill_ref_number').notNull(),
  transTime: text('trans_time').notNull(),
  status: text('status').notNull().default('unmatched'), // unmatched | matched | ignored
  matchedAccountId: integer('matched_account_id'),
  matchedByEmail: text('matched_by_email').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const opsAuditLogs = pgTable('ops_audit_logs', {
  id: serial('id').primaryKey(),
  actorUid: text('actor_uid').notNull(),
  actorEmail: text('actor_email').notNull(),
  action: text('action').notNull(),
  targetType: text('target_type').notNull(),
  targetId: text('target_id').notNull(),
  details: text('details').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const crmSignedForms = pgTable('crm_signed_forms', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id')
    .references(() => crmAccounts.id)
    .notNull(),
  // Null for account-level forms (registration); set for per-swimmer forms.
  swimmerId: integer('swimmer_id').references(() => crmSwimmers.id),
  formType: text('form_type').notNull(), // registration | medical | consent_agreement
  templateVersion: text('template_version').notNull(),
  status: text('status').notNull().default('signed'), // signed | superseded
  formDataJson: jsonb('form_data_json').$type<Record<string, unknown>>().notNull(),
  signerName: text('signer_name').notNull(),
  signerRole: text('signer_role').notNull(), // parent | guardian | adult_swimmer
  signatureImage: text('signature_image').notNull(), // PNG data URL (finger, stylus or mouse)
  signatureInputType: text('signature_input_type').notNull().default('unknown'), // pen | touch | mouse | unknown
  contentHash: text('content_hash').notNull(), // SHA-256 over the form content + signature
  captureMethod: text('capture_method').notNull().default('self'), // self | assisted
  assistedByUid: text('assisted_by_uid').notNull().default(''),
  assistedByEmail: text('assisted_by_email').notNull().default(''),
  presenceConfirmed: boolean('presence_confirmed').notNull().default(false),
  signedAt: timestamp('signed_at').defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// Payment channels: where parents pay Orion (Buy Goods Till or Paybill).
// branchId NULL = organisation default; a branch row overrides it for that venue.
// A new channel is proposed (pending) and must be activated by a different approver.
// ---------------------------------------------------------------------------
export const billingPaymentChannels = pgTable('billing_payment_channels', {
  id: serial('id').primaryKey(),
  branchId: integer('branch_id').references(() => coreBranches.id),
  channelType: text('channel_type').notNull(), // till | paybill | send_money | bank
  /** Approved details can be shown to or hidden from families at any time. */
  visible: boolean('visible').notNull().default(true),
  bankName: text('bank_name').notNull().default(''),
  shortcode: text('shortcode').notNull(), // Till number or Paybill business number (5-7 digits)
  // Paybill only. Blank = each family pays with its own Orion account code.
  accountNumber: text('account_number').notNull().default(''),
  displayName: text('display_name').notNull().default(''), // name the payer sees on the M-Pesa prompt
  instructions: text('instructions').notNull().default(''), // optional extra guidance shown to parents
  status: text('status').notNull().default('pending'), // pending | active | retired | rejected
  proposedByUid: text('proposed_by_uid').notNull(),
  proposedByEmail: text('proposed_by_email').notNull(),
  approvedByUid: text('approved_by_uid').notNull().default(''),
  approvedByEmail: text('approved_by_email').notNull().default(''),
  decisionReason: text('decision_reason').notNull().default(''),
  proposedAt: timestamp('proposed_at').defaultNow().notNull(),
  activatedAt: timestamp('activated_at'),
  retiredAt: timestamp('retired_at'),
});

// ---------------------------------------------------------------------------
// Slots: recurring weekly pool time at a venue (branch) for a programme.
// ---------------------------------------------------------------------------
export const opsSlots = pgTable('ops_slots', {
  id: serial('id').primaryKey(),
  branchId: integer('branch_id')
    .references(() => coreBranches.id)
    .notNull(),
  programmeId: integer('programme_id')
    .references(() => academyProgrammes.id)
    .notNull(),
  groupId: integer('group_id').references(() => trainingGroups.id),
  title: text('title').notNull(),
  dayOfWeek: integer('day_of_week').notNull(), // 0 = Sunday ... 6 = Saturday
  startTime: text('start_time').notNull(), // HH:MM (Africa/Nairobi)
  endTime: text('end_time').notNull(),
  laneFrom: integer('lane_from').notNull().default(1),
  laneTo: integer('lane_to').notNull().default(1),
  coachName: text('coach_name').notNull().default(''),
  coachEmail: text('coach_email').notNull().default(''),
  capacity: integer('capacity').notNull().default(10),
  effectiveFrom: text('effective_from').notNull(), // YYYY-MM-DD
  effectiveTo: text('effective_to'), // YYYY-MM-DD, null = open ended
  status: text('status').notNull().default('active'), // active | paused | closed
  kind: text('kind').notNull().default('regular'), // regular | special | private (one-off sessions run on a single date)
  createdByEmail: text('created_by_email').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const opsSlotBookings = pgTable('ops_slot_bookings', {
  id: serial('id').primaryKey(),
  slotId: integer('slot_id')
    .references(() => opsSlots.id)
    .notNull(),
  swimmerId: integer('swimmer_id')
    .references(() => crmSwimmers.id)
    .notNull(),
  accountId: integer('account_id')
    .references(() => crmAccounts.id)
    .notNull(),
  status: text('status').notNull().default('booked'), // booked | waitlist | cancelled
  // awaiting = picked by the family, place held, staff still to confirm or move it.
  confirmation: text('confirmation').notNull().default('confirmed'),
  startsOn: text('starts_on'), // null = straight away
  endsOn: text('ends_on'), // null = open ended
  createdByEmail: text('created_by_email').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  cancelledAt: timestamp('cancelled_at'),
});

// ---------------------------------------------------------------------------
// Attendance log: one row per swimmer per slot occurrence (date). Shared by coaches and admins.
// ---------------------------------------------------------------------------
export const opsAttendanceLog = pgTable(
  'ops_attendance_log',
  {
    id: serial('id').primaryKey(),
    slotId: integer('slot_id')
      .references(() => opsSlots.id)
      .notNull(),
    branchId: integer('branch_id')
      .references(() => coreBranches.id)
      .notNull(),
    sessionDate: text('session_date').notNull(), // YYYY-MM-DD
    swimmerId: integer('swimmer_id')
      .references(() => crmSwimmers.id)
      .notNull(),
    status: text('status').notNull(), // present | late | absent | excused
    isDropIn: boolean('is_drop_in').notNull().default(false),
    note: text('note').notNull().default(''),
    revision: integer('revision').notNull().default(1),
    markedByUid: text('marked_by_uid').notNull(),
    markedByEmail: text('marked_by_email').notNull(),
    markedByRole: text('marked_by_role').notNull(),
    markedAt: timestamp('marked_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [uniqueIndex('ops_attendance_unique').on(t.slotId, t.sessionDate, t.swimmerId)],
);

// ---------------------------------------------------------------------------
// Calendar events (training blocks, competitions, closures ...). Recurring slots and galas
// are merged into the calendar feed at read time, so they are not duplicated here.
// ---------------------------------------------------------------------------
export const opsCalendarEvents = pgTable('ops_calendar_events', {
  id: serial('id').primaryKey(),
  branchId: integer('branch_id').references(() => coreBranches.id), // null = all venues
  kind: text('kind').notNull(), // training | competition | assessment | camp | meeting | holiday | closure
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  startDate: text('start_date').notNull(), // YYYY-MM-DD
  endDate: text('end_date').notNull(),
  startTime: text('start_time'), // HH:MM, null = all day
  endTime: text('end_time'),
  venueNote: text('venue_note').notNull().default(''),
  audience: text('audience').notNull().default('everyone'), // everyone | staff
  status: text('status').notNull().default('active'), // active | cancelled
  createdByEmail: text('created_by_email').notNull().default(''),
  updatedByEmail: text('updated_by_email').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

/** Organisation-wide settings (key/value), editable by authorised admins and audited. */
export const orgSettings = pgTable('org_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<unknown>().notNull(),
  updatedByEmail: text('updated_by_email').notNull().default(''),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

/**
 * Pool (venue) charges that apply at a venue. They are paid directly to the venue and are
 * NEVER part of Orion receivables; this table only tells families what applies.
 */
export const billingVenueRates = pgTable('billing_venue_rates', {
  id: serial('id').primaryKey(),
  branchId: integer('branch_id')
    .references(() => coreBranches.id)
    .notNull(),
  name: text('name').notNull(),
  amountKes: integer('amount_kes').notNull(),
  basis: text('basis').notNull().default('per_session'), // per_session | per_month | per_swimmer_month | once
  note: text('note').notNull().default(''),
  active: boolean('active').notNull().default(true),
  updatedByEmail: text('updated_by_email').notNull().default(''),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

/** A swimmer's paid plan: sessions a week for one to three months. Periods of one swimmer never overlap. */
export const billingSubscriptions = pgTable('billing_subscriptions', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').references(() => crmAccounts.id).notNull(),
  swimmerId: integer('swimmer_id').references(() => crmSwimmers.id).notNull(),
  sessionsPerWeek: integer('sessions_per_week').notNull(),
  monthlyFeeKes: integer('monthly_fee_kes').notNull(),
  startDate: text('start_date').notNull(),
  endDate: text('end_date').notNull(),
  status: text('status').notNull().default('active'), // active | cancelled (expiry is by date)
  renewalNotifiedAt: timestamp('renewal_notified_at'),
  createdByEmail: text('created_by_email').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

/** Balance waivers: proposed by one person, approved by another, then written off the oldest invoices. */
export const billingWaivers = pgTable('billing_waivers', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').references(() => crmAccounts.id).notNull(),
  invoiceId: integer('invoice_id').references(() => billingInvoices.id), // null = whole balance, oldest first
  amountKes: integer('amount_kes').notNull(),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('proposed'), // proposed | approved | rejected
  proposedByUid: text('proposed_by_uid').notNull(),
  proposedByEmail: text('proposed_by_email').notNull(),
  decidedByEmail: text('decided_by_email').notNull().default(''),
  decidedAt: timestamp('decided_at'),
  allocationsJson: jsonb('allocations_json').$type<Array<{ invoiceId: number; amountKes: number }>>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

/** Uploaded product photos and event flyers. Type is checked from the bytes, never from the name. */
export const mediaFiles = pgTable('media_files', {
  key: text('key').primaryKey(), // random, unguessable
  mime: text('mime').notNull(), // image/jpeg | image/png | image/webp | application/pdf
  sizeBytes: integer('size_bytes').notNull(),
  dataBase64: text('data_base64').notNull(),
  uploadedByEmail: text('uploaded_by_email').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

/** Staff only. What families say they paid the pool. Never part of Orion balances. */
export const poolFeeLogs = pgTable('pool_fee_logs', {
  id: serial('id').primaryKey(),
  swimmerId: integer('swimmer_id').references(() => crmSwimmers.id).notNull(),
  branchId: integer('branch_id').references(() => coreBranches.id).notNull(),
  kind: text('kind').notNull(), // upfront | daily
  days: integer('days').notNull().default(1),
  startDate: text('start_date').notNull(), // upfront: first day it covers. daily: the day paid.
  amountKes: integer('amount_kes'),
  reference: text('reference').notNull().default(''),
  note: text('note').notNull().default(''),
  recordedByEmail: text('recorded_by_email').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  voidedAt: timestamp('voided_at'),
  voidedByEmail: text('voided_by_email').notNull().default(''),
  voidReason: text('void_reason').notNull().default(''),
});

export const policyVersions = pgTable('policy_versions', {
  id: serial('id').primaryKey(),
  version: integer('version').notNull().unique(),
  sectionsJson: jsonb('sections_json').$type<Array<{ id: string; title: string; body: string }>>().notNull(),
  figuresJson: jsonb('figures_json').$type<Record<string, string>>().notNull().default({}),
  changeNote: text('change_note').notNull().default(''),
  publishedByEmail: text('published_by_email').notNull(),
  publishedAt: timestamp('published_at').defaultNow().notNull(),
});
export const policyReads = pgTable('policy_reads', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').references(() => crmAccounts.id).notNull(),
  version: integer('version').notNull(),
  readAt: timestamp('read_at').defaultNow().notNull(),
}, (t) => [uniqueIndex('uq_policy_read').on(t.accountId, t.version)]);

/** A family told Orion, a day or more ahead, that a swimmer cannot come. */
export const opsAbsences = pgTable('ops_absences', {
  id: serial('id').primaryKey(),
  swimmerId: integer('swimmer_id').references(() => crmSwimmers.id).notNull(),
  slotId: integer('slot_id').references(() => opsSlots.id).notNull(),
  branchId: integer('branch_id').references(() => coreBranches.id).notNull(),
  sessionDate: text('session_date').notNull(),
  /** Sessions the swimmer had that month, kept because their days can change later. */
  monthSessions: integer('month_sessions').notNull(),
  status: text('status').notNull().default('active'), // active | withdrawn
  byStaff: boolean('by_staff').notNull().default(false),
  createdByEmail: text('created_by_email').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
/** One extra session taken with a rolled-over one. */
export const opsRolloverBookings = pgTable('ops_rollover_bookings', {
  id: serial('id').primaryKey(),
  swimmerId: integer('swimmer_id').references(() => crmSwimmers.id).notNull(),
  slotId: integer('slot_id').references(() => opsSlots.id).notNull(),
  sessionDate: text('session_date').notNull(),
  fromMonth: text('from_month').notNull(),
  status: text('status').notNull().default('active'), // active | cancelled
  createdByEmail: text('created_by_email').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

/** A family answered that a swimmer is not coming to an event. */
export const eventsDeclines = pgTable('events_declines', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').references(() => eventsGalas.id).notNull(),
  swimmerId: integer('swimmer_id').references(() => crmSwimmers.id).notNull(),
  note: text('note').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => [uniqueIndex('uq_event_decline').on(t.eventId, t.swimmerId)]);
