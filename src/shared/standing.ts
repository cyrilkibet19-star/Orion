/**
 * Which sessions are paid for, and which missed ones roll over. Pure: the register, the family's
 * dashboard and rollovers all use these same sums.
 */
export interface PlanCharge { swimmerId: number; months: Array<{ month: string; amountKes: number }> }
export interface ChargeState { amountKes: number; settledKes: number; dueDate: string; charge: PlanCharge }
export const depositOf = (amountKes: number, percent: number) => Math.ceil((amountKes * percent) / 100);

export interface MonthCover { chargedKes: number; settledKes: number; overdue: boolean }
/** Money settles the earliest month first. Until the deposit is in, a charge settles nothing. */
export function monthCover(charges: ChargeState[], swimmerId: number, depositPercent: number, today: string): Map<string, MonthCover> {
  const out = new Map<string, MonthCover>();
  for (const c of charges) {
    if (c.charge.swimmerId !== swimmerId) continue;
    let left = c.settledKes >= depositOf(c.amountKes, depositPercent) ? c.settledKes : 0;
    for (const m of [...c.charge.months].sort((a, b) => a.month.localeCompare(b.month))) {
      const cur = out.get(m.month) ?? { chargedKes: 0, settledKes: 0, overdue: false };
      const take = Math.min(left, m.amountKes);
      left -= take;
      out.set(m.month, { chargedKes: cur.chargedKes + m.amountKes, settledKes: cur.settledKes + take, overdue: cur.overdue || (c.dueDate < today && take < m.amountKes) });
    }
  }
  return out;
}
/** How many of a month's sessions are active. A half-paid session counts until the rest is overdue. */
export function activeSessions(total: number, c: MonthCover | undefined): number {
  if (!c || c.chargedKes === 0 || c.settledKes >= c.chargedKes) return total;
  const share = (total * c.settledKes) / c.chargedKes;
  return c.overdue ? Math.floor(share) : Math.ceil(share);
}
/** Is a session on this date paid for? Dates are the month's sessions in order; an extra visit takes the next one's place. */
export function dateIsActive(date: string, monthDates: string[], c: MonthCover | undefined): boolean {
  const rank = Math.max(1, monthDates.filter((d) => d <= date).length);
  return rank <= activeSessions(Math.max(1, monthDates.length), c);
}
/** All or nothing: under the share, none roll over. */
export function rolloverCount(reported: number, monthSessions: number, minPercent: number): number {
  return monthSessions > 0 && reported * 100 >= monthSessions * minPercent ? reported : 0;
}
