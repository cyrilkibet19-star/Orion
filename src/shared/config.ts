/** Validation for admin-configurable settings: fees, venues, pool charges, products, org settings. Pure. */
import { isPhone } from './onboarding.ts';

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
  sku: string; name: string; category: string; description: string; priceKes: number; imageUrl: string; sizes: string[]; joiningTee?: boolean }
const IMG_RE = /^(https:\/\/[^\s"'<>]+|\/assets\/[A-Za-z0-9_\-./]+|\/api\/public\/media\/[a-f0-9]{32})$/;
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
    if (u && !IMG_RE.test(u) && !/^svg:[a-z]{2,20}$/.test(u)) return { ok: false, error: 'Upload a picture, or use an https:// link.' };
    out.imageUrl = u;
  }
  if (!partial || b['sizes'] !== undefined) {
    const sizes = b['sizes'];
    if (!Array.isArray(sizes) || sizes.length < 1 || sizes.length > 20) return { ok: false, error: 'Provide 1-20 sizes/variants (use "One size" if there is none).' };
    const clean = sizes.map((s) => str(s, 20));
    if (clean.some((s) => !s) || new Set(clean).size !== clean.length) return { ok: false, error: 'Sizes must be non-empty and unique.' };
    out.sizes = clean;
  }
  if (b['joiningTee'] !== undefined) {
    if (typeof b['joiningTee'] !== 'boolean') return { ok: false, error: 'Choose whether this is a joining t-shirt.' };
    out.joiningTee = b['joiningTee'];
  }
  return { ok: true, value: out };
}

export const EVENT_TYPES = ['gala', 'camp', 'clinic', 'trip', 'other'] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export const EVENT_TYPE_LABEL: Record<string, string> = { gala: 'Gala or competition', camp: 'Camp', clinic: 'Clinic', trip: 'Trip', other: 'Other' };
/** Camps and clinics happen at one of our venues, in sessions. Everything else is for all branches with open places. */
export const isVenueEvent = (t: string) => t === 'camp' || t === 'clinic';
export const MAX_EVENT_SESSIONS = 3;
export interface EventSessionInput { name: string; startTime: string; endTime: string; capacity: number }
export interface EventInput {
  eventType: EventType; title: string; eventDate: string; endDate: string | null; branchId: number | null; venue: string;
  eligibleProgrammes: string; minAge: number; maxAge: number; feeLater: boolean; importantInfo: string; entriesClose: string | null; payPhone: string; feeKes: number; transportNotes: string; description: string;
  capacity: null; sessionsJson: EventSessionInput[]; trainingDays: number[]; weeklyFeeKes: number | null; walkInFeeKes: number | null; flyerUrl: string;
}
const isRealDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;

/** Checks a whole event. Fields that do not belong to the type are cleared, whatever was sent. */
export function validateEvent(input: unknown): Result<EventInput> {
  const b = (input ?? {}) as Record<string, unknown>;
  const bad = (error: string) => ({ ok: false as const, error });
  const eventType = str(b['eventType'], 20) as EventType;
  if (!EVENT_TYPES.includes(eventType)) return bad('Choose gala or competition, camp, clinic, trip or other.');
  const title = str(b['title'], 120);
  if (title.length < 2) return bad('Title is required.');
  const eventDate = str(b['eventDate'], 10);
  if (!isRealDate(eventDate)) return bad('Enter a valid date.');
  const last = str(b['endDate'], 10) || eventDate;
  if (!isRealDate(last) || last < eventDate) return bad('The last day cannot be before the first day.');
  if (Date.parse(last) - Date.parse(eventDate) > 92 * 86_400_000) return bad('An event can last up to 3 months.');
  const money = (k: string, label: string) => { const v = b[k] ?? 0; return isInt(v) && v >= 0 && v <= MAX_FEE_KES ? { v } : { e: `${label} must be a whole number of KES.` }; };
  const ages = [b['minAge'] ?? 3, b['maxAge'] ?? 99];
  if (ages.some((a) => !isInt(a) || a < 0 || a > 99)) return bad('Ages must be whole numbers from 0 to 99.');
  if ((ages[0] as number) > (ages[1] as number)) return bad('Minimum age cannot be above maximum age.');
  const flyerUrl = str(b['flyerUrl'], 500);
  if (flyerUrl && !IMG_RE.test(flyerUrl)) return bad('Upload the flyer, or use an https:// link.');
  const out: EventInput = {
    eventType, title, eventDate, endDate: last === eventDate ? null : last, branchId: null, venue: str(b['venue'], 160), eligibleProgrammes: str(b['eligibleProgrammes'], 200) || 'All squads',
    minAge: ages[0] as number, maxAge: ages[1] as number, feeKes: 0, feeLater: eventType === 'gala' && b['feeLater'] === true, importantInfo: eventType === 'gala' ? str(b['importantInfo'], 5000) : '', entriesClose: eventType === 'gala' ? str(b['entriesClose'], 10) || null : null, payPhone: eventType === 'gala' ? str(b['payPhone'], 30) : '', transportNotes: str(b['transportNotes'], 600), description: str(b['description'], 600),
    capacity: null, sessionsJson: [], trainingDays: [], weeklyFeeKes: null, walkInFeeKes: null, flyerUrl,
  };
  if (out.entriesClose && (!isRealDate(out.entriesClose) || out.entriesClose > eventDate)) return bad('Entries must close on or before the first day.');
  if (out.payPhone && !isPhone(out.payPhone)) return bad('Enter a valid phone number for gala payments.');
  if (eventType !== 'camp' && !out.feeLater) {
    const f = money('feeKes', 'Fee');
    if (f.e !== undefined) return bad(f.e);
    out.feeKes = f.v!;
  }
  if (!isVenueEvent(eventType)) return { ok: true, value: out };

  if (!isInt(b['branchId']) || b['branchId'] < 1) return bad('Choose the branch.');
  out.branchId = b['branchId'];
  const sessions = b['sessionsJson'];
  if (!Array.isArray(sessions) || sessions.length < 1 || sessions.length > MAX_EVENT_SESSIONS) return bad(`Add 1 to ${MAX_EVENT_SESSIONS} sessions.`);
  for (const [i, raw] of sessions.entries()) {
    const x = (raw ?? {}) as Record<string, unknown>;
    const [startTime, endTime] = [str(x['startTime'], 5), str(x['endTime'], 5)];
    if (![startTime, endTime].every((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)) || endTime <= startTime) return bad(`Session ${i + 1}: enter a start time and a later end time.`);
    if (!isInt(x['capacity']) || x['capacity'] < 1 || x['capacity'] > 500) return bad(`Session ${i + 1}: places must be a whole number from 1 to 500.`);
    out.sessionsJson.push({ name: `Session ${i + 1}`, startTime, endTime, capacity: x['capacity'] });
  }
  const days = b['trainingDays'];
  if (!Array.isArray(days) || days.length < 1 || days.some((x) => !isInt(x) || x < 0 || x > 6)) return bad('Choose the training days.');
  out.trainingDays = [...new Set(days as number[])].sort();
  if (eventType === 'camp') {
    const [w, d] = [money('weeklyFeeKes', 'Price per week'), money('walkInFeeKes', 'Walk-in price')];
    if (w.e !== undefined || d.e !== undefined) return bad((w.e ?? d.e)!);
    out.weeklyFeeKes = w.v!; out.walkInFeeKes = d.v!;
  }
  return { ok: true, value: out };
}

/** How a shop order was paid. */
export const ORDER_PAY_METHODS: Record<string, string> = { mpesa: 'M-Pesa', bank: 'Bank transfer', card: 'Card', cash: 'Cash' };

/** The code in an M-Pesa message, e.g. TLU4K2X9QP. */
export const mpesaCode = (message: string) => message.match(/\b(?=[A-Z]*\d)(?=\d*[A-Z])[A-Z0-9]{10}\b/)?.[0] ?? '';
