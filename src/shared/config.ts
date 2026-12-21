/** Validation for admin-configurable settings: fees, venues, pool charges, products, org settings. Pure. */
export const MIN_TIER_SESSIONS = 1;
export const MAX_TIER_SESSIONS = 7;
export const MAX_FEE_KES = 1_000_000;
export const POOL_CHARGE_BASES = ['per_session', 'per_month', 'per_swimmer_month', 'once'] as const;
export type PoolChargeBasis = (typeof POOL_CHARGE_BASES)[number];
export const POOL_BASIS_LABEL: Record<PoolChargeBasis, string> = {
  per_session: 'per session',
  per_month: 'per month',
  per_swimmer_month: 'per swimmer / month',
  once: 'one-off',
};

type Result<T> = { ok: true; value: T } | { ok: false; error: string };
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

export interface FeeTier { sessionsPerWeek: number; monthlyFeeKes: number }

export function validateFeeTiers(input: unknown): Result<FeeTier[]> {
  if (!Array.isArray(input) || input.length < 1 || input.length > MAX_TIER_SESSIONS) {
    return { ok: false, error: `Provide between 1 and ${MAX_TIER_SESSIONS} fee tiers.` };
  }
  const seen = new Set<number>();
  const out: FeeTier[] = [];
  for (const t of input as Array<Record<string, unknown>>) {
    const n = t?.['sessionsPerWeek'];
    const fee = t?.['monthlyFeeKes'];
    if (!isInt(n) || n < MIN_TIER_SESSIONS || n > MAX_TIER_SESSIONS) {
      return { ok: false, error: `Sessions per week must be a whole number from ${MIN_TIER_SESSIONS} to ${MAX_TIER_SESSIONS}.` };
    }
    if (seen.has(n)) return { ok: false, error: `Sessions per week ${n} is listed twice.` };
    if (!isInt(fee) || fee <= 0 || fee > MAX_FEE_KES) {
      return { ok: false, error: `Monthly fee for ${n} session(s) must be a whole number of KES from 1 to ${MAX_FEE_KES.toLocaleString()}.` };
    }
    seen.add(n);
    out.push({ sessionsPerWeek: n, monthlyFeeKes: fee });
  }
  return { ok: true, value: out.sort((a, b) => a.sessionsPerWeek - b.sessionsPerWeek) };
}

export function validateSettings(input: unknown): Result<{ recommendedSessionsPerWeek: number }> {
  const v = (input as Record<string, unknown> | null)?.['recommendedSessionsPerWeek'];
  if (!isInt(v) || v < MIN_TIER_SESSIONS || v > MAX_TIER_SESSIONS) {
    return { ok: false, error: 'Recommended sessions per week must be a whole number from 1 to 7.' };
  }
  return { ok: true, value: { recommendedSessionsPerWeek: v } };
}

export interface VenueInput { code: string; name: string; location: string; poolSpec: string }
export function validateVenue(input: unknown, partial = false): Result<Partial<VenueInput>> {
  const b = (input ?? {}) as Record<string, unknown>;
  const out: Partial<VenueInput> = {};
  if (!partial || b['code'] !== undefined) {
    const code = str(b['code'], 12).toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{1,11}$/.test(code)) return { ok: false, error: 'Venue code must be 2-12 letters/digits/underscore, starting with a letter.' };
    out.code = code;
  }
  for (const [k, label, max] of [['name', 'Name', 80], ['location', 'Location', 160], ['poolSpec', 'Pool description', 200]] as const) {
    if (!partial || b[k] !== undefined) {
      const v = str(b[k], max);
      if (v.length < 2) return { ok: false, error: `${label} is required.` };
      out[k] = v;
    }
  }
  return { ok: true, value: out };
}

export interface PoolChargeInput { name: string; amountKes: number; basis: PoolChargeBasis; note: string }
export function validatePoolCharge(input: unknown, partial = false): Result<Partial<PoolChargeInput>> {
  const b = (input ?? {}) as Record<string, unknown>;
  const out: Partial<PoolChargeInput> = {};
  if (!partial || b['name'] !== undefined) {
    const name = str(b['name'], 80);
    if (name.length < 2) return { ok: false, error: 'Charge name is required.' };
    out.name = name;
  }
  if (!partial || b['amountKes'] !== undefined) {
    const a = b['amountKes'];
    if (!isInt(a) || a < 0 || a > MAX_FEE_KES) return { ok: false, error: 'Amount must be a whole number of KES (0 or more).' };
    out.amountKes = a;
  }
  if (!partial || b['basis'] !== undefined) {
    if (!(POOL_CHARGE_BASES as readonly unknown[]).includes(b['basis'])) return { ok: false, error: 'Charge basis must be per session, per month, per swimmer / month or one-off.' };
    out.basis = b['basis'] as PoolChargeBasis;
  }
  if (b['note'] !== undefined) out.note = str(b['note'], 300);
  else if (!partial) out.note = '';
  return { ok: true, value: out };
}

export interface ProductInput {
  sku: string; name: string; category: string; description: string; priceKes: number; imageUrl: string; sizes: string[];
}
const IMG_RE = /^(https:\/\/[^\s"'<>]+|\/assets\/[A-Za-z0-9_\-./]+)$/;
export function validateProduct(input: unknown, partial = false): Result<Partial<ProductInput>> {
  const b = (input ?? {}) as Record<string, unknown>;
  const out: Partial<ProductInput> = {};
  if (!partial || b['sku'] !== undefined) {
    const sku = str(b['sku'], 32).toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9_-]{1,31}$/.test(sku)) return { ok: false, error: 'SKU must be 2-32 letters/digits/dash/underscore.' };
    out.sku = sku;
  }
  for (const [k, label, max, min] of [['name', 'Name', 100, 2], ['category', 'Category', 40, 2], ['description', 'Description', 600, 0]] as const) {
    if (!partial || b[k] !== undefined) {
      const v = str(b[k], max);
      if (v.length < min) return { ok: false, error: `${label} is required.` };
      out[k] = v;
    }
  }
  if (!partial || b['priceKes'] !== undefined) {
    const p = b['priceKes'];
    if (!isInt(p) || p < 0 || p > MAX_FEE_KES) return { ok: false, error: 'Price must be a whole number of KES (0 or more).' };
    out.priceKes = p;
  }
  if (!partial || b['imageUrl'] !== undefined) {
    const u = str(b['imageUrl'], 500);
    if (u && !IMG_RE.test(u)) return { ok: false, error: 'Image must be an https:// link or an /assets/ path.' };
    out.imageUrl = u;
  }
  if (!partial || b['sizes'] !== undefined) {
    const sizes = b['sizes'];
    if (!Array.isArray(sizes) || sizes.length < 1 || sizes.length > 20) return { ok: false, error: 'Provide 1-20 sizes/variants (use "One size" if there is none).' };
    const clean = sizes.map((s) => str(s, 20));
    if (clean.some((s) => !s) || new Set(clean).size !== clean.length) return { ok: false, error: 'Sizes must be non-empty and unique.' };
    out.sizes = clean;
  }
  return { ok: true, value: out };
}

export const EVENT_TYPES = ['gala', 'camp', 'clinic', 'other'] as const;
export interface EventInput {
  branchId: number; title: string; eventType: string; eventDate: string; venue: string;
  eligibleProgrammes: string; minAge: number; maxAge: number; feeKes: number;
  transportNotes: string; description: string; capacity: number;
}
const isRealDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;

/** Every field on an event card is admin-set. `partial` allows editing a subset. */
export function validateEvent(input: unknown, partial = false): Result<Partial<EventInput>> {
  const b = (input ?? {}) as Record<string, unknown>;
  const out: Partial<EventInput> = {};
  const has = (k: string) => !partial || b[k] !== undefined;
  if (has('branchId')) {
    if (!isInt(b['branchId']) || (b['branchId'] as number) < 1) return { ok: false, error: 'Choose a venue.' };
    out.branchId = b['branchId'] as number;
  }
  for (const [k, label, max, min] of [['title', 'Title', 120, 2], ['venue', 'Venue', 160, 2], ['eligibleProgrammes', 'Eligible squads', 200, 2], ['transportNotes', 'Transport notes', 600, 0], ['description', 'Description', 600, 0]] as const) {
    if (has(k)) {
      const v = str(b[k], max);
      if (v.length < min) return { ok: false, error: `${label} is required.` };
      out[k] = v;
    }
  }
  if (has('eventType')) {
    const t = str(b['eventType'], 20);
    if (!(EVENT_TYPES as readonly string[]).includes(t)) return { ok: false, error: 'Event type must be gala, camp, clinic or other.' };
    out.eventType = t;
  }
  if (has('eventDate')) {
    const d = str(b['eventDate'], 10);
    if (!isRealDate(d)) return { ok: false, error: 'Enter a valid date.' };
    out.eventDate = d;
  }
  if (has('feeKes')) {
    const f = b['feeKes'];
    if (!isInt(f) || f < 0 || f > MAX_FEE_KES) return { ok: false, error: 'Fee must be a whole number of KES (0 for free).' };
    out.feeKes = f;
  }
  if (has('capacity')) {
    const c = b['capacity'];
    if (!isInt(c) || c < 1 || c > 5000) return { ok: false, error: 'Capacity must be a whole number from 1 to 5000.' };
    out.capacity = c;
  }
  for (const k of ['minAge', 'maxAge'] as const) {
    if (has(k)) {
      const a = b[k];
      if (!isInt(a) || a < 0 || a > 99) return { ok: false, error: 'Ages must be whole numbers from 0 to 99.' };
      out[k] = a;
    }
  }
  if (out.minAge !== undefined && out.maxAge !== undefined && out.minAge > out.maxAge) return { ok: false, error: 'Minimum age cannot be above maximum age.' };
  return { ok: true, value: out };
}
