/** One swimmer's numbers over a period. Pure, so the list and the detail always agree. */
export type SessionState = 'attended' | 'late' | 'absent' | 'excused' | 'reported' | 'unmarked' | 'upcoming';
export interface SessionLine { slotId: number; date: string; state: SessionState; extra: boolean }

export function sessionLines(
  signed: Array<{ slotId: number; date: string }>, marks: Array<{ slotId: number; date: string; status: string }>, away: Array<{ slotId: number; date: string }>, today: string,
): SessionLine[] {
  const key = (x: { slotId: number; date: string }) => `${x.slotId}|${x.date}`;
  const own = new Map(signed.map((s) => [key(s), s]));
  const mark = new Map(marks.map((m) => [key(m), m.status]));
  const told = new Set(away.map(key));
  const lines: SessionLine[] = [...own.values()].map((s) => {
    const m = mark.get(key(s));
    const state: SessionState = m === 'present' ? 'attended' : m === 'late' ? 'late' : m === 'absent' ? 'absent' : m === 'excused' ? 'excused' : told.has(key(s)) ? 'reported' : s.date < today ? 'unmarked' : 'upcoming';
    return { slotId: s.slotId, date: s.date, state, extra: false };
  });
  // Came on a day that was not theirs: a drop-in or a rolled-over session.
  for (const m of marks) if (!own.has(key(m)) && (m.status === 'present' || m.status === 'late')) lines.push({ slotId: m.slotId, date: m.date, state: m.status === 'late' ? 'late' : 'attended', extra: true });
  return lines.sort((a, b) => a.date.localeCompare(b.date) || a.slotId - b.slotId);
}
export interface Tally { signedUp: number; attended: number; late: number; missed: number; reported: number; unmarked: number; upcoming: number; extra: number; rate: number | null }
export function tally(lines: SessionLine[]): Tally {
  const own = lines.filter((l) => !l.extra);
  const n = (...s: SessionState[]) => own.filter((l) => s.includes(l.state)).length;
  const attended = n('attended', 'late'), missed = n('absent', 'excused');
  // Sessions nobody marked are left out: they say nothing about the swimmer.
  return { signedUp: own.length, attended, late: n('late'), missed, reported: n('reported'), unmarked: n('unmarked'), upcoming: n('upcoming'), extra: lines.length - own.length, rate: attended + missed > 0 ? Math.round((attended * 100) / (attended + missed)) : null };
}
/** A cell that a spreadsheet can never run as a formula. */
export const csvCell = (v: unknown) => { const s = v === null || v === undefined ? '' : String(v); const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s; return `"${safe.replace(/"/g, '""')}"`; };
