/**
 * Subscription pricing. Pure, and the only place these sums are done: the sign-up wizard, the
 * client dashboard, staff screens and the invoice itself all use the same quote.
 */
import { addDays, dayOfWeekOf, isValidDate, slotOccurrences, timeToMinutes, type SlotShape } from './slots.ts';

export interface BillingRules {
  /** Price of one session when a new client joins part-way through a month. */
  sessionRateKes: number;
  /** Upgrades made on this day of the month or later pay half of that month's difference. */
  upgradeHalfFromDay: number;
  maxMonths: number;
  /** Renewal is offered this many days before a plan ends. */
  renewalNoticeDays: number;
  /** Slots filled below this percentage are recommended to families. */
  recommendBelowPercent: number;
  /** true: a family's picks hold the place but wait for staff to confirm or move them. */
  requireSlotApproval: boolean;
  /** Special sessions: price per swimmer per session. */
  specialRateKes: number;
  /** Private coaching: price per swimmer per session. 0 = not set, staff enter it each time. */
  privateRateKes: number;
  campWeeklyKes: number;
  campWalkInKes: number;
  /** Days camps train (0 = Sunday). */
  campDays: number[];
}
export const DEFAULT_BILLING_RULES: BillingRules = {
  sessionRateKes: 900, upgradeHalfFromDay: 15, maxMonths: 3, renewalNoticeDays: 7, recommendBelowPercent: 90, requireSlotApproval: true,
  specialRateKes: 900, privateRateKes: 0, campWeeklyKes: 5000, campWalkInKes: 1500, campDays: [1, 2, 3, 4, 5],
};

const RANGES: Record<Exclude<keyof BillingRules, 'requireSlotApproval' | 'campDays'>, [number, number, string]> = {
  sessionRateKes: [1, 1_000_000, 'Price per session'],
  upgradeHalfFromDay: [2, 28, 'Half-price upgrade day'],
  maxMonths: [1, 12, 'Longest plan'],
  renewalNoticeDays: [1, 31, 'Renewal notice'],
  recommendBelowPercent: [1, 100, 'Recommend below'],
  specialRateKes: [0, 1_000_000, 'Special session price'],
  privateRateKes: [0, 1_000_000, 'Private coaching price'],
  campWeeklyKes: [0, 1_000_000, 'Camp price per week'],
  campWalkInKes: [0, 1_000_000, 'Camp walk-in price'],
};
export function validateBillingRules(input: unknown): { ok: true; value: BillingRules } | { ok: false; error: string } {
  const b = { ...DEFAULT_BILLING_RULES, ...((input ?? {}) as Record<string, unknown>) } as Record<string, unknown>;
  const out = { ...DEFAULT_BILLING_RULES };
  for (const [k, [min, max, label]] of Object.entries(RANGES) as Array<[keyof typeof RANGES, [number, number, string]]>) {
    const v = b[k];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) return { ok: false, error: `${label} must be a whole number from ${min} to ${max.toLocaleString()}.` };
    out[k] = v;
  }
  if (typeof b['requireSlotApproval'] !== 'boolean') return { ok: false, error: 'Choose whether slot picks need approval.' };
  out.requireSlotApproval = b['requireSlotApproval'];
  const days = b['campDays'];
  if (!Array.isArray(days) || days.length === 0 || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return { ok: false, error: 'Choose at least one camp training day.' };
  out.campDays = [...new Set(days as number[])].sort();
  return { ok: true, value: out };
}

export const monthOf = (d: string) => d.slice(0, 7);
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1 + n, 1)).toISOString().slice(0, 7);
}
export function lastDayOf(month: string): string {
  return addDays(`${addMonths(month, 1)}-01`, -1);
}
export function monthsBetween(from: string, to: string): number {
  const [a, b] = [from, to].map((x) => { const [y, m] = x.split('-').map(Number); return y! * 12 + m!; });
  return b! - a!;
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
export const dateLabel = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

export interface QuoteLine { month: string; label: string; amountKes: number }
export interface Quote {
  kind: 'new' | 'renewal' | 'upgrade' | 'change';
  sessionsPerWeek: number;
  monthlyFeeKes: number;
  startDate: string;
  endDate: string;
  lines: QuoteLine[];
  totalKes: number;
}
export interface Tier { sessionsPerWeek: number; monthlyFeeKes: number }
export interface QuoteContext {
  today: string;
  /** HH:MM in Nairobi: a session that has already started today is not charged. */
  now: string;
  rules: BillingRules;
  tiers: Tier[];
  isClosed: (date: string) => boolean;
  discountPercent: (month: string) => number;
}
export type QuoteResult = { ok: true; quote: Quote } | { ok: false; error: string };

/** Sessions still to come on these slots, from a date to the end of that month. */
export function countSessions(slots: SlotShape[], from: string, ctx: Pick<QuoteContext, 'today' | 'now' | 'isClosed'>): number {
  const to = lastDayOf(monthOf(from));
  return slots.reduce((n, s) => n + slotOccurrences({ ...s, id: s.id ?? 0 }, from, to)
    .filter((o) => !ctx.isClosed(o.date) && !(o.date === ctx.today && timeToMinutes(s.startTime) <= timeToMinutes(ctx.now))).length, 0);
}

function tierFor(n: number, tiers: Tier[]): { ok: true; tier: Tier } | { ok: false; error: string } {
  if (n < 1) return { ok: false, error: 'Pick at least one training day.' };
  const tier = tiers.find((t) => t.sessionsPerWeek === n);
  if (tier) return { ok: true, tier };
  const max = Math.max(0, ...tiers.map((t) => t.sessionsPerWeek));
  return { ok: false, error: n > max ? `You can pick up to ${max} sessions a week.` : `There is no ${n}-session package. Pick a different number of days.` };
}
function finish(q: Omit<Quote, 'totalKes' | 'lines'> & { lines: QuoteLine[] }, ctx: QuoteContext): Quote {
  const lines: QuoteLine[] = [];
  for (const l of q.lines) {
    lines.push(l);
    const pct = ctx.discountPercent(l.month);
    if (pct > 0 && l.amountKes > 0) lines.push({ month: l.month, label: `${pct}% discount, ${monthLabel(l.month)}`, amountKes: -Math.round((l.amountKes * pct) / 100) });
  }
  return { ...q, lines, totalKes: Math.max(0, lines.reduce((s, l) => s + l.amountKes, 0)) };
}

/**
 * A new plan. The month the client joins in counts as month one: its remaining sessions are counted
 * at the session rate and never cost more than a full month. Later months are the package price.
 */
export function quoteNewPlan(slots: SlotShape[], months: number, startDate: string, ctx: QuoteContext, kind: 'new' | 'renewal' = 'new'): QuoteResult {
  const t = tierFor(slots.length, ctx.tiers);
  if (!t.ok) return t;
  if (!Number.isInteger(months) || months < 1 || months > ctx.rules.maxMonths) return { ok: false, error: `Choose 1 to ${ctx.rules.maxMonths} months.` };
  if (!isValidDate(startDate) || startDate < ctx.today) return { ok: false, error: 'The start date cannot be in the past.' };
  const fee = t.tier.monthlyFeeKes;
  // Joining after the month's last session on these days: the months paid for start with the next one.
  const left = startDate.endsWith('-01') ? null : countSessions(slots, startDate, ctx);
  const first = left === 0 ? addMonths(monthOf(startDate), 1) : monthOf(startDate);
  const lines: QuoteLine[] = [];
  if (left === null || left === 0) lines.push({ month: first, label: `${monthLabel(first)}, full month`, amountKes: fee });
  else {
    const n = left;
    const raw = n * ctx.rules.sessionRateKes;
    lines.push({
      month: first,
      label: raw > fee ? `${monthLabel(first)}, ${n} sessions left (full-month price)` : `${monthLabel(first)}, ${n} session${n === 1 ? '' : 's'} left × ${ctx.rules.sessionRateKes.toLocaleString()}`,
      amountKes: Math.min(raw, fee),
    });
  }
  for (let i = 1; i < months; i++) { const m = addMonths(first, i); lines.push({ month: m, label: `${monthLabel(m)}, full month`, amountKes: fee }); }
  return { ok: true, quote: finish({ kind, sessionsPerWeek: slots.length, monthlyFeeKes: fee, startDate, endDate: lastDayOf(addMonths(first, months - 1)), lines }, ctx) };
}

export interface Period { startDate: string; endDate: string; sessionsPerWeek: number; monthlyFeeKes: number }
/**
 * Changing days on a running plan. Same number or fewer: free. More than was paid for: the
 * difference to the higher package, in full before the cut-off day and half from that day on,
 * plus the full difference for any later month already bought.
 */
export function quoteChange(periods: Period[], slots: SlotShape[], added: SlotShape[], ctx: QuoteContext): QuoteResult {
  const cur = periods[0]!;
  const last = periods[periods.length - 1]!;
  const base = { startDate: cur.startDate, endDate: last.endDate };
  if (slots.length < 1) return { ok: false, error: 'Pick at least one training day.' };
  if (slots.length <= Math.min(...periods.map((p) => p.sessionsPerWeek))) {
    return { ok: true, quote: { kind: 'change', sessionsPerWeek: cur.sessionsPerWeek, monthlyFeeKes: cur.monthlyFeeKes, ...base, lines: [], totalKes: 0 } };
  }
  const t = tierFor(slots.length, ctx.tiers);
  if (!t.ok) return t;
  const lines: QuoteLine[] = [];
  periods.forEach((p, i) => {
    const diff = Math.max(0, t.tier.monthlyFeeKes - p.monthlyFeeKes);
    if (slots.length <= p.sessionsPerWeek || diff === 0) return;
    let month = monthOf(p.startDate);
    if (i === 0) {
      const ref = p.startDate > ctx.today ? p.startDate : ctx.today;
      month = monthOf(ref);
      const half = Number(ref.slice(8, 10)) >= ctx.rules.upgradeHalfFromDay;
      let amount = half ? Math.round(diff / 2) : diff;
      let label = `${monthLabel(month)}, ${half ? `half of the extra ${diff.toLocaleString()}` : 'extra for this month'}`;
      // In the month a client joined they pay per session, so an added day is never dearer than its own sessions.
      if (monthOf(p.startDate) === month && !p.startDate.endsWith('-01')) {
        const n = countSessions(added, ref, ctx);
        const bySession = n * ctx.rules.sessionRateKes;
        if (bySession < amount) { amount = bySession; label = `${monthLabel(month)}, ${n} added session${n === 1 ? '' : 's'} left × ${ctx.rules.sessionRateKes.toLocaleString()}`; }
      }
      if (amount > 0) lines.push({ month, label, amountKes: amount });
      month = addMonths(month, 1);
    }
    for (; month <= monthOf(p.endDate); month = addMonths(month, 1)) lines.push({ month, label: `${monthLabel(month)}, extra for the month`, amountKes: diff });
  });
  return { ok: true, quote: finish({ kind: 'upgrade', sessionsPerWeek: slots.length, monthlyFeeKes: t.tier.monthlyFeeKes, ...base, lines }, ctx) };
}

export type SlotLevel = 'recommended' | 'nearly_full' | 'full';
export function slotLevel(held: number, capacity: number, belowPercent: number): SlotLevel {
  if (held >= capacity) return 'full';
  return (held / capacity) * 100 < belowPercent ? 'recommended' : 'nearly_full';
}

// ---- Camps ----
export interface CampShape { eventDate: string; endDate: string; trainingDays: number[]; weeklyFeeKes: number; walkInFeeKes: number }
export function campDates(c: Pick<CampShape, 'eventDate' | 'endDate' | 'trainingDays'>): string[] {
  const out: string[] = [];
  for (let d = c.eventDate, i = 0; d <= c.endDate && i < 190; d = addDays(d, 1), i++) if (c.trainingDays.includes(dayOfWeekOf(d))) out.push(d);
  return out;
}
/** Camp weeks keyed by their Monday. */
export function campWeeks(c: Pick<CampShape, 'eventDate' | 'endDate' | 'trainingDays'>): Array<{ monday: string; dates: string[] }> {
  const weeks = new Map<string, string[]>();
  for (const d of campDates(c)) {
    const monday = addDays(d, -((dayOfWeekOf(d) + 6) % 7));
    weeks.set(monday, [...(weeks.get(monday) ?? []), d]);
  }
  return [...weeks.entries()].map(([monday, dates]) => ({ monday, dates }));
}
/** A short week is never dearer than walking in for its days. Days already gone are not sold. */
export function quoteCamp(c: CampShape, pick: { weeks?: string[]; dates?: string[] }, today: string): { ok: true; dates: string[]; totalKes: number; label: string } | { ok: false; error: string } {
  const weeks = campWeeks(c).filter((w) => (pick.weeks ?? []).includes(w.monday)).map((w) => ({ ...w, dates: w.dates.filter((d) => d >= today) }));
  if (weeks.length !== new Set(pick.weeks ?? []).size || weeks.some((w) => w.dates.length === 0)) return { ok: false, error: 'Choose camp weeks that have not finished.' };
  const valid = new Set(campDates(c).filter((d) => d >= today));
  const inWeeks = new Set(weeks.flatMap((w) => w.dates));
  const single = [...new Set(pick.dates ?? [])].filter((d) => !inWeeks.has(d)).sort();
  if (single.some((d) => !valid.has(d))) return { ok: false, error: 'The camp does not train on one of those days.' };
  if (weeks.length + single.length === 0) return { ok: false, error: 'Choose a week, or the days you want.' };
  const weekSum = weeks.reduce((s, w) => s + Math.min(c.weeklyFeeKes, w.dates.length * c.walkInFeeKes), 0);
  const parts = [weeks.length ? `${weeks.length} week${weeks.length === 1 ? '' : 's'}` : '', single.length ? `${single.length} walk-in day${single.length === 1 ? '' : 's'}` : ''].filter(Boolean);
  return { ok: true, dates: [...inWeeks, ...single].sort(), totalKes: weekSum + single.length * c.walkInFeeKes, label: parts.join(' + ') };
}
