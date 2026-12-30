import { slotOccurrences, type SlotShape } from './slots.ts';
/** Pool days paid upfront against days actually swum. One day counts once, however many sessions. */
export interface UpfrontLog { startDate: string; days: number }
export interface PoolLedger { paidDays: number; usedDays: number; left: number; covered: string[]; lastCovered: string | null }
export const LOW_POOL_DAYS = 2;
export function poolLedger(logs: UpfrontLog[], swum: string[]): PoolLedger {
  const pay = [...logs].sort((a, b) => a.startDate.localeCompare(b.startDate));
  const covered: string[] = [];
  let i = 0, left = 0;
  for (const d of [...new Set(swum)].sort()) {
    for (; i < pay.length && pay[i]!.startDate <= d; i++) left += pay[i]!.days;
    if (left > 0) { left--; covered.push(d); } // a day with nothing left is paid at the gate, not owed later
  }
  for (; i < pay.length; i++) left += pay[i]!.days;
  const paidDays = pay.reduce((n, p) => n + p.days, 0);
  return { paidDays, usedDays: covered.length, left, covered, lastCovered: covered[covered.length - 1] ?? null };
}

/** Dates still to swim on these slots: one pool day per date, closures left out. */
export function poolDays(slots: Array<SlotShape & { id: number; startsOn?: string | null; endsOn?: string | null }>, from: string, to: string, isClosed: (d: string) => boolean): string[] {
  const days = new Set<string>();
  for (const s of slots) for (const o of slotOccurrences(s, s.startsOn && s.startsOn > from ? s.startsOn : from, s.endsOn && s.endsOn < to ? s.endsOn : to, 400)) if (!isClosed(o.date)) days.add(o.date);
  return [...days].sort();
}
