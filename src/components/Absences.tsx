import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { dateLabel } from '../shared/billing';
import { DAY_LONG, clock12 } from '../lib/catalog';
import { dayOfWeekOf } from '../shared/slots';
import { Notice, card, inputCls, labelCls, primary, secondary, usePage } from './ui';

interface Session { slotId: number; date: string; title: string; startTime: string; endTime: string }
interface Data {
  today: string; minPercent: number;
  swimmers: Array<{ id: number; firstName: string; monthSessions: number; reported: number; upcoming: Array<Session & { absenceId: number | null }>; rollover: { earned: number; left: number; booked: Array<Session & { id: number; canCancel: boolean }>; options: Session[] } }>;
}
const when = (s: Session) => `${DAY_LONG[dayOfWeekOf(s.date)]} ${dateLabel(s.date)}, ${clock12(s.startTime)}`;
const n = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`;

/** Tell Orion a swimmer cannot come, and use rolled-over sessions. The same for families and for staff helping them. */
export const Absences: React.FC<{ base: string }> = ({ base }) => {
  const { data, msg, busy, send } = usePage<Data>(`${base}/absences`);
  const [all, setAll] = useState<number | null>(null);
  const [pick, setPick] = useState<Record<number, string>>({});
  const { hash } = useLocation();
  const ready = data !== null;
  // Wait for the plan above to load too, so the page does not move after the scroll.
  useEffect(() => { if (ready && hash === '#absences') { const t = window.setTimeout(() => document.getElementById('absences')?.scrollIntoView(), 400); return () => window.clearTimeout(t); } return undefined; }, [ready, hash]);
  if (!data) return null;
  const shown = data.swimmers.filter((s) => s.upcoming.length > 0 || s.rollover.left > 0 || s.rollover.booked.length > 0);
  if (shown.length === 0) return null;
  return (
    <section id="absences" className="scroll-mt-20 space-y-3">
      <div><h2 className="font-display text-lg font-bold text-[#0B1F3A]">Can't come to a session?</h2>
        <p className="text-sm text-slate-600">Tell us at least one day before. Sessions roll over to the next month only when absences reported in time reach {data.minPercent}% of the month's sessions. There are no refunds.</p></div>
      <Notice msg={msg} />
      {shown.map((s) => {
        const need = Math.ceil((s.monthSessions * data.minPercent) / 100);
        const list = all === s.id ? s.upcoming : s.upcoming.filter((x, i) => i < 4 || x.absenceId !== null);
        return (
          <article key={s.id} className={`${card} space-y-3`}>
            <h3 className="text-base font-bold text-[#0B1F3A]">{s.firstName}</h3>
            {(s.rollover.left > 0 || s.rollover.booked.length > 0) && (
              <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                <p className="text-sm font-semibold text-emerald-950">{s.rollover.left > 0 ? `${n(s.rollover.left, 'rolled-over session')} to use this month` : 'All rolled-over sessions are booked'}</p>
                {s.rollover.booked.map((b) => <div key={b.id} className="flex items-center justify-between gap-2 text-sm text-emerald-950"><span>{when(b)}</span>{b.canCancel && <button type="button" disabled={busy} className="min-h-11 px-2 text-xs font-semibold text-red-700" onClick={() => void send('DELETE', `${base}/rollovers/${b.id}`, undefined, 'Cancelled. You can pick another session.')}>Cancel</button>}</div>)}
                {s.rollover.left > 0 && (s.rollover.options.length === 0 ? <p className="text-sm text-emerald-950">No sessions with space right now. Check again soon.</p> : (
                  <div className="flex flex-wrap items-end gap-2">
                    <label className={`${labelCls} min-w-0 flex-1`}>Pick a session<select className={inputCls} value={pick[s.id] ?? ''} onChange={(e) => setPick({ ...pick, [s.id]: e.target.value })}><option value="">Choose…</option>{s.rollover.options.map((o) => <option key={`${o.slotId}|${o.date}`} value={`${o.slotId}|${o.date}`}>{when(o)}</option>)}</select></label>
                    <button type="button" disabled={busy || !pick[s.id]} className={primary} onClick={async () => { const [slotId, date] = pick[s.id]!.split('|'); if (await send('POST', `${base}/rollovers`, { swimmerId: s.id, slotId: Number(slotId), date }, `${s.firstName} is booked.`)) setPick({ ...pick, [s.id]: '' }); }}>Book</button>
                  </div>))}
              </div>
            )}
            {s.reported > 0 && <p className="text-xs text-slate-600">{n(s.reported, 'absence')} reported this month. {s.reported >= need ? 'Enough to roll over to next month.' : `${need} of ${s.monthSessions} are needed for a rollover.`}</p>}
            <ul className="divide-y divide-slate-100">
              {list.map((x) => (
                <li key={`${x.slotId}${x.date}`} className="flex items-center justify-between gap-2 py-1.5">
                  <span className={`text-sm ${x.absenceId ? 'text-slate-500 line-through' : 'text-[#0B1F3A]'}`}>{when(x)}</span>
                  {x.absenceId
                    ? <button type="button" disabled={busy} className="min-h-11 shrink-0 px-2 text-xs font-semibold text-[#0284C7]" onClick={() => void send('DELETE', `${base}/absences/${x.absenceId}`, undefined, `${s.firstName} is coming on ${dateLabel(x.date)}.`)}>Coming after all</button>
                    : <button type="button" disabled={busy} className={`${secondary} shrink-0`} onClick={() => void send('POST', `${base}/absences`, { swimmerId: s.id, slotId: x.slotId, date: x.date }, `Thank you. We know ${s.firstName} is away on ${dateLabel(x.date)}.`)}>Can't come</button>}
                </li>
              ))}
            </ul>
            {all !== s.id && s.upcoming.length > list.length && <button type="button" className="min-h-11 text-sm font-semibold text-[#0284C7]" onClick={() => setAll(s.id)}>Show more sessions</button>}
          </article>
        );
      })}
    </section>
  );
};
