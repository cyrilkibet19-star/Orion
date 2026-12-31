/**
 * Authority matrix. Every permission staff can hold, who may hold it, and the built-in defaults'
 * exceptions. Superadmin always has everything and is the only role that does; nothing here can
 * change that. Staff below Owner never approve their own proposal, whatever is ticked.
 */
export type StaffRole = 'coach' | 'branch_finance_admin' | 'general_manager' | 'owner';
export const MATRIX_ROLES: StaffRole[] = ['coach', 'branch_finance_admin', 'general_manager', 'owner'];
export const ROLE_LABEL: Record<string, string> = {
  coach: 'Coach', branch_finance_admin: 'Branch & Finance Admin', general_manager: 'General Manager', owner: 'Owner', superadmin: 'Superadmin', parent: 'Parent',
};
const ADMINS: StaffRole[] = ['branch_finance_admin', 'general_manager', 'owner'];
const ORG: StaffRole[] = ['general_manager', 'owner'];
const ALL: StaffRole[] = MATRIX_ROLES;

export interface CapabilityDef { key: string; label: string; group: string; sensitive: boolean; assignableTo: StaffRole[] }
const c = (group: string, key: string, label: string, assignableTo: StaffRole[], sensitive = false): CapabilityDef => ({ key, label, group, sensitive, assignableTo });
export const CAPABILITIES: CapabilityDef[] = [
  c('Clients', 'admin:inbox', 'See new client applications', ADMINS),
  c('Clients', 'admin:account_approve', 'Approve or reject client accounts', ADMINS, true),
  c('Clients', 'admin:clients', 'Open client records and propose discounts', ADMINS),
  c('Clients', 'admin:insights', 'Search swimmers: sessions, attendance, payments, event answers', ADMINS),
  c('Clients', 'admin:medical_view', 'Open and update health information', ADMINS, true),
  c('Clients', 'admin:assisted_onboard', 'Sign clients up on their behalf', ADMINS),
  c('Clients', 'admin:client_access', 'Set which Google account opens a client portal', ADMINS, true),
  c('Clients', 'admin:comms', 'Publish notices to families', ADMINS),
  c('Training', 'ops:slots_view', 'See slots and rosters', ALL),
  c('Training', 'ops:slots_manage', 'Create and edit slots, confirm or move picks', ALL, true),
  c('Training', 'ops:special_sessions', 'Schedule special and private sessions (billed at the set price)', ALL, true),
  c('Training', 'attendance:record', 'Take attendance', ALL),
  c('Training', 'attendance:edit', 'Correct past attendance', ALL, true),
  c('Training', 'calendar:edit', 'Add and edit calendar entries', ALL),
  c('Training', 'admin:assessments', 'Book assessments', ADMINS),
  c('Training', 'coach:assess', 'Record assessment results', ALL),
  c('Training', 'admin:placement_approve', 'Place swimmers and waive assessments', ADMINS, true),
  c('Training', 'admin:training', 'Manage training groups', ADMINS),
  c('Training', 'admin:conflicts', 'Resolve offline attendance conflicts', ADMINS),
  c('Finance', 'finance:runs', 'Run monthly billing', ADMINS, true),
  c('Finance', 'finance:verify', 'Verify payments', ADMINS, true),
  c('Finance', 'finance:reverse', 'Reverse a verified payment', ADMINS, true),
  c('Finance', 'finance:daraja', 'Match unidentified M-Pesa payments', ADMINS, true),
  c('Finance', 'finance:add_charge', 'Add private coaching and other charges to a client', ADMINS, true),
  c('Finance', 'finance:waiver_propose', 'Propose a balance waiver', ADMINS, true),
  c('Finance', 'finance:waiver_approve', 'Approve a balance waiver', ADMINS, true),
  c('Finance', 'pool:tracking', 'Track pool charges paid to the venue', ADMINS),
  c('Finance', 'admin:price_approve', 'Approve discounts', ADMINS, true),
  c('Finance', 'finance:payment_settings', 'Propose a new Till or Paybill', ADMINS, true),
  c('Finance', 'finance:payment_approve', 'Activate a Till or Paybill', ORG, true),
  c('Finance', 'owner:dashboard', 'See the owner dashboard', ORG),
  c('Settings', 'config:pricing', 'Change fees, billing rules and camp prices', ORG, true),
  c('Settings', 'config:venues', 'Add and edit venues', ORG, true),
  c('Settings', 'config:contact', 'Change the contact numbers clients see', ORG),
  c('Settings', 'config:notifications', 'Change the automatic notifications', ORG),
  c('Settings', 'policies:manage', 'Edit and publish the club policies', ORG, true),
  c('Settings', 'config:pool_charges', 'Set pool charges', ADMINS),
  c('Shop and events', 'admin:shop', 'Handle shop orders', ADMINS),
  c('Shop and events', 'shop:take_payment', 'Record payment for shop orders', ADMINS, true),
  c('Shop and events', 'shop:manage_catalog', 'Add, edit and delete products', ORG, true),
  c('Shop and events', 'admin:events', 'Add and edit events', ADMINS),
];
const BY_KEY = new Map(CAPABILITIES.map((x) => [x.key, x]));

export type RoleGrants = Record<string, Record<string, boolean>>; // role -> capability -> granted

/** Whether the matrix may be set this way at all. */
export function grantProblem(role: string, capability: string, granted: boolean): string | null {
  if (role === 'superadmin') return 'Superadmin always has full access. It cannot be changed here.';
  if (!(MATRIX_ROLES as string[]).includes(role)) return 'Choose a staff role.';
  const def = BY_KEY.get(capability);
  if (!def) return 'That permission cannot be assigned.';
  if (granted && !def.assignableTo.includes(role as StaffRole)) return `For security, "${def.label}" cannot be given to a ${ROLE_LABEL[role]}.`;
  return null;
}

/**
 * Owner and Superadmin answer for the whole academy, so they may approve what they proposed themselves.
 * Everyone else needs a second person. Every self-approval is in the audit log.
 */
export const approvesOwnWork = (role: string) => role === 'owner' || role === 'superadmin';

/** Order: superadmin has all; then the person's own exception; then the role matrix; then the default. */
export function isAllowed(role: string, capability: string, defaults: Record<string, string[]>, roleGrants: RoleGrants, personal: Record<string, boolean> = {}): boolean {
  if (role === 'superadmin') return true;
  const base = (defaults[role] ?? []).includes(capability);
  const def = BY_KEY.get(capability);
  if (!def) return base;
  const wanted = personal[capability] ?? roleGrants[role]?.[capability] ?? base;
  return wanted && (base || def.assignableTo.includes(role as StaffRole));
}
export function effectiveCapabilities(role: string, defaults: Record<string, string[]>, roleGrants: RoleGrants, personal: Record<string, boolean> = {}): string[] {
  const all = new Set([...(defaults[role] ?? []), ...CAPABILITIES.map((x) => x.key)]);
  return [...all].filter((k) => isAllowed(role, k, defaults, roleGrants, personal));
}
