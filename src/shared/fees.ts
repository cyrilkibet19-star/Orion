/** ORION AQUATICS training fees (KES). One flat rate per weekly session, the same for every squad and branch. */
export const SESSION_RATE_KES = 3600;
export const MIN_SESSIONS = 1;
export const MAX_SESSIONS = 5;
/** Coached sessions included per month for each weekly session. */
export const WEEKS_PER_MONTH = 4;

export function monthlyFeeKes(sessionsPerWeek: number): number {
  if (!Number.isInteger(sessionsPerWeek) || sessionsPerWeek < MIN_SESSIONS || sessionsPerWeek > MAX_SESSIONS) {
    throw new RangeError(`Sessions per week must be ${MIN_SESSIONS}-${MAX_SESSIONS}`);
  }
  return sessionsPerWeek * SESSION_RATE_KES;
}

export const FEE_TIERS = [1, 2, 3, 4, 5].map((n) => ({
  sessionsPerWeek: n,
  monthlyFeeKes: monthlyFeeKes(n),
  sessionsPerMonth: n * WEEKS_PER_MONTH,
  label: n === 1 ? '1 session' : `${n} sessions`,
}));
