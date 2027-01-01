/**
 * One definition of where a family is in onboarding, used by the server, the parent portal and
 * the admin screens. The stage is DERIVED from the account decision plus every swimmer's own
 * status, so an admin action (schedule, waive, place) can never be saved without the client
 * dashboard showing it.
 */
export type OnboardingStage = 'draft' | 'info_requested' | 'submitted' | 'approved' | 'assessment' | 'placed' | 'rejected' | 'closed' | 'inactive';

export const STAGE_STEPS: Array<{ key: OnboardingStage; label: string }> = [
  { key: 'submitted', label: 'Submitted' },
  { key: 'approved', label: 'Approved' },
  { key: 'assessment', label: 'Assessment' },
  { key: 'placed', label: 'Placed' },
];

export const PLACED_STATUSES = ['placed', 'waived_placed'];
export const APPROVED_ACCOUNT_STATUSES = ['approved', 'assessment_booked', 'placed', 'active'];
export const isPlaced = (enrolmentStatus: string) => PLACED_STATUSES.includes(enrolmentStatus);
export const isApprovedAccount = (status: string) => APPROVED_ACCOUNT_STATUSES.includes(status);

export function onboardingStage(accountStatus: string | null | undefined, swimmers: Array<{ enrolmentStatus: string }>): OnboardingStage {
  const st = accountStatus ?? 'draft';
  if (st === 'draft' || st === 'info_requested' || st === 'rejected' || st === 'closed' || st === 'inactive') return st;
  if (st === 'suspended') return 'closed';
  if (!isApprovedAccount(st)) return 'submitted';
  if (swimmers.length > 0 && swimmers.every((s) => isPlaced(s.enrolmentStatus))) return 'placed';
  if (swimmers.some((s) => s.enrolmentStatus !== 'pending')) return 'assessment';
  return 'approved';
}

export const STAGE_LABEL: Record<OnboardingStage, string> = {
  draft: 'Not submitted yet',
  info_requested: 'More information needed',
  submitted: 'Waiting for approval',
  approved: 'Approved, assessment to be booked',
  assessment: 'Assessment stage',
  placed: 'Placed in a squad',
  rejected: 'Not approved',
  closed: 'Closed',
  inactive: 'Inactive',
};

export const SWIMMER_STATUS_LABEL: Record<string, string> = {
  pending: 'Waiting for assessment',
  assessment_scheduled: 'Assessment booked',
  assessed: 'Assessed, placement next',
  placed: 'Placed',
  waived_placed: 'Placed (assessment waived)',
};
export const swimmerStatusLabel = (s: string) => SWIMMER_STATUS_LABEL[s] ?? s.replace(/_/g, ' ');

export const RELATIONSHIPS = ['Mother', 'Father', 'Legal guardian', 'Grandparent', 'Aunt / Uncle', 'Sibling', 'Self (adult swimmer)', 'Other'];

const PHONE_RE = /^\+?[0-9][0-9 ()-]{7,18}$/;
export const isPhone = (v: string) => PHONE_RE.test(v.trim());
export const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

export interface SwimmerInput {
  firstName: string;
  lastName: string;
  dob: string;
  gender: string;
  swimCloudUrl: string;
  hasHealthInfo: boolean;
  allergies: string;
  conditions: string;
  medications: string;
}
const s = (v: unknown, max = 120) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function ageYears(dob: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return null;
  const d = new Date(`${dob}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== dob) return null;
  return (Date.now() - d.getTime()) / 31_557_600_000;
}

/** Health answers are never assumed: the parent must say yes or no for each swimmer. */
export function validateSwimmer(input: unknown): { ok: true; value: SwimmerInput } | { ok: false; error: string } {
  const b = (input ?? {}) as Record<string, unknown>;
  const firstName = s(b['firstName']);
  const lastName = s(b['lastName']);
  if (!firstName || !lastName) return { ok: false, error: 'Every swimmer needs a first and last name.' };
  const dob = s(b['dob'], 10);
  const age = ageYears(dob);
  if (age === null || age < 0.5 || age > 100) return { ok: false, error: `Enter a valid date of birth for ${firstName}.` };
  if (typeof b['hasHealthInfo'] !== 'boolean') return { ok: false, error: `Answer the health question for ${firstName}.` };
  const hasHealthInfo = b['hasHealthInfo'];
  const allergies = s(b['allergies'], 600);
  const conditions = s(b['conditions'], 600);
  const medications = s(b['medications'], 600);
  if (hasHealthInfo && !allergies && !conditions && !medications) {
    return { ok: false, error: `Tell us about ${firstName}'s allergies, conditions or medication.` };
  }
  const url = s(b['swimCloudUrl'], 300);
  return {
    ok: true,
    value: { firstName, lastName, dob, gender: s(b['gender'], 20), swimCloudUrl: /^https:\/\//.test(url) ? url : '', hasHealthInfo, allergies, conditions, medications },
  };
}

export interface MedicalInput { allergies: string; conditions: string; medications: string; doctorName: string; doctorPhone: string; notes: string }
export function medicalFromSwimmer(v: SwimmerInput): Pick<MedicalInput, 'allergies' | 'conditions' | 'medications'> {
  return {
    allergies: (v.hasHealthInfo && v.allergies) || 'None reported',
    conditions: (v.hasHealthInfo && v.conditions) || 'None reported',
    medications: (v.hasHealthInfo && v.medications) || 'None',
  };
}
export function validateMedical(input: unknown): { ok: true; value: MedicalInput } | { ok: false; error: string } {
  const b = (input ?? {}) as Record<string, unknown>;
  for (const [k, label] of [['allergies', 'Allergies'], ['conditions', 'Medical conditions'], ['medications', 'Medication']] as const) {
    if (!s(b[k], 1000)) return { ok: false, error: `${label}: write "None" if there is nothing to report.` };
  }
  const doctorPhone = s(b['doctorPhone'], 30);
  if (doctorPhone && !isPhone(doctorPhone)) return { ok: false, error: 'Enter a valid doctor phone number, or leave it blank.' };
  return {
    ok: true,
    value: { allergies: s(b['allergies'], 1000), conditions: s(b['conditions'], 1000), medications: s(b['medications'], 1000), doctorName: s(b['doctorName']), doctorPhone, notes: s(b['notes'], 1000) },
  };
}

/** An approved discount counts only for months inside its dates. */
export function overrideAppliesTo(o: { status: string; effectiveFrom: string; effectiveTo: string }, billingMonth: string): boolean {
  if (o.status !== 'approved') return false;
  return o.effectiveFrom.slice(0, 7) <= billingMonth && o.effectiveTo.slice(0, 7) >= billingMonth;
}

export interface BroadcastTarget { branchId: number | null; targetScope: string; targetLabel: string; targetId: number | null }
export interface BroadcastFamily { accountId: number; branchId: number; programmeName: string; groupIds: number[] }
/** Who a broadcast is for. Used both to count recipients and to show it in the parent portal. */
export function broadcastReaches(b: BroadcastTarget, f: BroadcastFamily): boolean {
  if (b.targetScope === 'account') return b.targetId !== null && b.targetId === f.accountId;
  if (b.branchId !== null && b.branchId !== f.branchId) return false;
  if (b.targetScope === 'group') return b.targetId !== null && f.groupIds.includes(b.targetId);
  if (b.targetScope === 'programme') return b.targetLabel !== '' && b.targetLabel === f.programmeName;
  return b.targetScope === 'all' || b.targetScope === 'branch';
}
