import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { authFetch } from '../lib/firebase';
import { useLiveRefresh } from '../lib/api';
import { DAY_LONG, DAY_ORDER, clock12 } from '../lib/catalog';
import { dateLabel, type Quote, type SlotLevel } from '../shared/billing';
import { depositOf } from '../shared/standing';
import { addDays, todayInNairobi } from '../shared/slots';
import { fieldCls, labelCls } from './SwimmerFields';

export interface SlotOption { id: number; branchId: number; programmeId: number; title: string; dayOfWeek: number; startTime: string; endTime: string; coachName: string; effectiveFrom: string; level: SlotLevel }
export interface PlanOptions {
  today: string;
  rules: { sessionRateKes: number; upgradeHalfFromDay: number; maxMonths: number; renewalNoticeDays: number; requireSlotApproval: boolean; depositPercent: number; balanceDueDays: number };
  slots: SlotOption[];
  tiers: Record<number, Array<{ sessionsPerWeek: number; monthlyFeeKes: number }>>;
  programmes: Array<{ id: number; name: string }>;
}
export interface Pick { bookingId: number; slotId: number; title: string; dayOfWeek: number; startTime: string; endTime: string; coachName: string; status: string; confirmation: string; startsOn: string | null; endsOn: string | null }
export interface PlanSwimmer {
  id: number; firstName: string; lastName: string; programmeId: number | null; programmeName: string;
  wish: { slotIds: number[]; months: number; startDate: string } | null; picks: Pick[];
  plan: { sessionsPerWeek: number; monthlyFeeKes: number; startDate: string; endDate: string } | null;
  paidUpTo?: { all: boolean; until: string | null } | null; poolDaysLeft?: number; expiredOn: string | null; canRenew: boolean; renewalDue: boolean; needsDays: boolean; daysLeftToPick: number;
}
export interface PlanData extends PlanOptions { active: boolean; dues: { depositKes: number; owedKes: number; dueDate: string | null }; swimmers: PlanSwimmer[] }

export const kes = (n: number) => `KES ${n.toLocaleString()}`;
export const slotTime = (s: { dayOfWeek: number; startTime: string; endTime: string }) => `${DAY_LONG[s.dayOfWeek]}, ${clock12(s.startTime)} to ${clock12(s.endTime)}`;

/** Weekly sessions grouped by day. A full session is shown but cannot be picked (unless already held). */
export const SlotPicker: React.FC<{ slots: SlotOption[]; value: number[]; held?: number[]; onChange: (ids: number[]) => void }> = ({ slots, value, held = [], onChange }) => (
  <div className="space-y-3">
    {DAY_ORDER.map((d) => ({ d, list: slots.filter((s) => s.dayOfWeek === d) })).filter((x) => x.list.length > 0).map(({ d, list }) => (
      <fieldset key={d}>
        <legend className="mb-1.5 text-xs font-bold text-slate-600">{DAY_LONG[d]}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {list.map((s) => {
            const on = value.includes(s.id);
            const full = s.level === 'full' && !held.includes(s.id) && !on;
            return (
              <button key={s.id} type="button" aria-pressed={on} disabled={full} onClick={() => onChange(on ? value.filter((x) => x !== s.id) : [...value, s.id])}
                className={`flex min-h-14 items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-left ${on ? 'border-[#0284C7] bg-sky-50 ring-1 ring-[#0284C7]' : full ? 'border-slate-200 bg-slate-50 opacity-60' : 'border-slate-300 bg-white'}`}>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-[#0B1F3A]">{clock12(s.startTime)} to {clock12(s.endTime)}</span>
                  <span className="block truncate text-xs text-slate-500">{s.title}{s.coachName ? `, ${s.coachName}` : ''}</span>
                  {s.effectiveFrom > todayInNairobi() && <span className="block text-xs font-semibold text-[#0369A1]">Starts {dateLabel(s.effectiveFrom)}</span>}
                </span>
                {on ? <Check className="h-5 w-5 shrink-0 text-[#0284C7]" /> : (
                  <span className={`shrink-0 text-[11px] font-semibold ${full ? 'text-slate-500' : s.level === 'recommended' ? 'text-emerald-700' : 'text-amber-700'}`}>{full ? 'Full' : s.level === 'recommended' ? 'Recommended' : 'Almost full'}</span>
                )}
              </button>
            );
          })}
        </div>
      </fieldset>
    ))}
  </div>
);

export const MonthsAndStart: React.FC<{ months: number; startDate: string; max: number; today: string; onChange: (p: { months?: number; startDate?: string }) => void; showStart?: boolean }> = ({ months, startDate, max, today, onChange, showStart = true }) => (
  <div className="grid gap-4 sm:grid-cols-2">
    <fieldset>
      <legend className={labelCls}>Pay for</legend>
      <div className="mt-1 flex flex-wrap gap-2">
        {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
          <button key={n} type="button" aria-pressed={months === n} onClick={() => onChange({ months: n })}
            className={`min-h-11 flex-1 whitespace-nowrap rounded-lg border px-3 text-sm font-semibold ${months === n ? 'border-[#0284C7] bg-sky-50 text-[#0369A1]' : 'border-slate-300 bg-white text-slate-600'}`}>{n} month{n === 1 ? '' : 's'}</button>
        ))}
      </div>
    </fieldset>
    {showStart && <label className={labelCls}>First day<input type="date" className={fieldCls} min={today} max={addDays(today, 31)} value={startDate} onChange={(e) => e.target.value && onChange({ startDate: e.target.value })} /></label>}
  </div>
);

export const QuoteBox: React.FC<{ quote: Quote | null; error: string | null; title?: string; rules?: PlanOptions['rules'] }> = ({ quote, error, title = 'Total', rules }) => {
  if (error) return <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{error}</p>;
  if (!quote) return null;
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm" aria-live="polite">
      {quote.lines.map((l, i) => <div key={i} className="flex justify-between gap-3 py-0.5 text-slate-600"><span>{l.label}</span><span className="whitespace-nowrap font-mono-num">{l.amountKes < 0 ? '−' : ''}{Math.abs(l.amountKes).toLocaleString()}</span></div>)}
      <div className={`flex justify-between gap-3 text-base font-bold text-[#0B1F3A] ${quote.lines.length ? 'mt-2 border-t border-slate-200 pt-2' : ''}`}><span>{title}</span><span className="whitespace-nowrap font-mono-num">{quote.totalKes === 0 ? 'No extra charge' : kes(quote.totalKes)}</span></div>
      {rules && quote.totalKes > 0 && rules.depositPercent < 100 && <p className="mt-2 text-xs text-slate-700">{rules.depositPercent > 0 && <><strong>Deposit to start: {kes(depositOf(quote.totalKes, rules.depositPercent))}</strong> ({rules.depositPercent}%). </>}The rest within {rules.balanceDueDays} days. We encourage paying in full. Only paid sessions are active.</p>}
    </div>
  );
};

/** Asks the server for the price as choices change. Only the newest answer is kept. */
export function useQuote(url: string, body: object | null): { quote: Quote | null; error: string | null } {
  const [state, setState] = useState<{ quote: Quote | null; error: string | null }>({ quote: null, error: null });
  const key = body ? JSON.stringify(body) : '';
  const latest = useRef('');
  useEffect(() => {
    latest.current = key;
    if (!key) { setState({ quote: null, error: null }); return; }
    const timer = window.setTimeout(async () => {
      try {
        const res = await authFetch(url, { method: 'POST', body: key });
        const d = await res.json();
        if (latest.current === key) setState(res.ok ? { quote: d.quote, error: null } : { quote: null, error: d.error || 'Could not work out the price.' });
      } catch { if (latest.current === key) setState({ quote: null, error: 'Could not work out the price. Check your connection.' }); }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [url, key]);
  return state;
}

/** The plan screen. base is /api/parent for families, /api/admin/accounts/:id for staff helping them. */
export const PlanManager: React.FC<{ base: string; staff?: boolean; onChanged?: () => void }> = ({ base, staff = false, onChanged }) => {
  const [data, setData] = useState<PlanData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: number; renew: boolean } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const res = await authFetch(`${base}/plan`);
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not load training days.');
      setData(d); setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load training days.'); }
  }, [base]);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(() => { if (!editing) void load(); });

  if (!data) return error ? <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</p> : <div className="h-40 animate-pulse rounded-2xl bg-slate-200" />;
  const saved = async (msg: string) => { setDone(msg); setEditing(null); await load(); onChanged?.(); };

  return (
    <div className="space-y-4">
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {done && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{done}</p>}
      {data.swimmers.length === 0 && <p className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">Add a swimmer first, then pick their training days.</p>}
      {data.swimmers.map((sw) => {
        const open = editing?.id === sw.id;
        const wish = sw.wish?.slotIds.map((id) => data.slots.find((s) => s.id === id)).filter((s): s is SlotOption => !!s) ?? [];
        const picks = [...sw.picks].sort((a, b) => ((a.dayOfWeek + 6) % 7) - ((b.dayOfWeek + 6) % 7) || a.startTime.localeCompare(b.startTime));
        return (
          <section key={sw.id} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
            <div>
              <h2 className="font-display text-lg font-bold text-[#0B1F3A]">{sw.firstName} {sw.lastName}</h2>
              <p className="text-xs text-slate-500">{sw.programmeName}{sw.plan ? `${sw.programmeName ? ' · ' : ''}${sw.plan.sessionsPerWeek} session${sw.plan.sessionsPerWeek === 1 ? '' : 's'} a week, subscription ends ${dateLabel(sw.plan.endDate)}` : ''}</p>
            </div>
            {sw.expiredOn && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">The plan ended on {dateLabel(sw.expiredOn)}. Renew to keep these times.</p>}
            {!sw.expiredOn && sw.renewalDue && sw.plan && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">The plan ends on {dateLabel(sw.plan.endDate)}. Renew now to keep these times.</p>}
            {sw.paidUpTo && !sw.paidUpTo.all && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{sw.paidUpTo.until ? `Paid sessions are active up to ${dateLabel(sw.paidUpTo.until)}. Pay the balance to activate the rest.` : 'Not active yet. Pay the deposit to start training.'}</p>}
            {!open && picks.length > 0 && (
              <ul className="divide-y divide-slate-100">
                {picks.map((p) => (
                  <li key={p.bookingId} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                    <span><span className="block font-semibold text-[#0B1F3A]">{slotTime(p)}</span>
                      <span className="text-xs text-slate-500">{p.title}{p.coachName ? `, ${p.coachName}` : ''}{p.startsOn && p.startsOn > data.today ? `, from ${dateLabel(p.startsOn)}` : ''}{p.endsOn ? `, until ${dateLabel(p.endsOn)}` : ''}</span></span>
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${p.status === 'waitlist' ? 'bg-slate-100 text-slate-700' : p.confirmation === 'awaiting' ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-800'}`}>{p.status === 'waitlist' ? 'Waiting list' : p.confirmation === 'awaiting' ? 'Held, to be confirmed' : 'Confirmed'}</span>
                  </li>
                ))}
              </ul>
            )}
            {!open && !data.active && wish.length > 0 && (
              <div className="text-sm text-slate-700"><p className="font-semibold text-[#0B1F3A]">Chosen: {wish.map(slotTime).join('; ')}</p><p className="mt-1 text-xs text-slate-500">These are booked, and charged, when Orion approves your account.</p></div>
            )}
            {!open && sw.daysLeftToPick > 0 && <p className="text-sm font-medium text-[#0369A1]">{sw.daysLeftToPick} paid day{sw.daysLeftToPick === 1 ? '' : 's'} left to pick.</p>}
            {!open && (
              <div className="flex flex-wrap gap-2">
                {(sw.expiredOn || (sw.canRenew && sw.renewalDue)) && <button type="button" onClick={() => { setDone(null); setEditing({ id: sw.id, renew: true }); }} className="min-h-12 flex-1 rounded-xl bg-[#0284C7] px-4 text-sm font-semibold text-white">Renew</button>}
                {!sw.expiredOn && (
                  <button type="button" onClick={() => { setDone(null); setEditing({ id: sw.id, renew: false }); }}
                    className={`min-h-12 flex-1 rounded-xl px-4 text-sm font-semibold ${sw.needsDays || sw.daysLeftToPick > 0 ? 'bg-[#0284C7] text-white' : 'border border-[#0284C7] text-[#0284C7]'}`}>
                    {picks.length > 0 || wish.length > 0 ? 'Change or add days' : 'Pick training days'}
                  </button>
                )}
                {sw.canRenew && !sw.renewalDue && <button type="button" onClick={() => { setDone(null); setEditing({ id: sw.id, renew: true }); }} className="min-h-12 flex-1 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-700">Renew early</button>}
              </div>
            )}
            {open && <PlanEditor base={base} data={data} sw={sw} renew={editing!.renew} staff={staff} onCancel={() => setEditing(null)} onSaved={saved} onSquad={load} />}
          </section>
        );
      })}
    </div>
  );
};

const PlanEditor: React.FC<{ base: string; data: PlanData; sw: PlanSwimmer; renew: boolean; staff: boolean; onCancel: () => void; onSaved: (msg: string) => Promise<void>; onSquad: () => Promise<void> }> = ({ base, data, sw, renew, staff, onCancel, onSaved, onSquad }) => {
  const held = useMemo(() => sw.picks.filter((p) => p.status === 'booked' && !p.endsOn).map((p) => p.slotId), [sw.picks]);
  const [ids, setIds] = useState<number[]>(held.length ? held : (sw.wish?.slotIds ?? []).filter((id) => data.slots.some((s) => s.id === id)));
  const [months, setMonths] = useState(sw.wish?.months ?? 1);
  const [startDate, setStart] = useState(sw.wish && sw.wish.startDate > data.today ? sw.wish.startDate : data.today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Changing a running plan keeps its dates; a new or renewed plan chooses how long to pay for.
  const fresh = renew || !sw.plan;
  const slots = data.slots.filter((s) => s.programmeId === sw.programmeId || held.includes(s.id));
  const same = !fresh && ids.length === held.length && ids.every((x) => held.includes(x));
  const body = ids.length === 0 || sw.programmeId === null || same ? null : { swimmerId: sw.id, slotIds: ids, ...(fresh ? { months, startDate } : {}), renew };
  const { quote, error: quoteError } = useQuote(`${base}/plan/quote`, body);
  const max = Math.max(0, ...(sw.programmeId !== null ? data.tiers[sw.programmeId] ?? [] : []).map((t) => t.sessionsPerWeek));

  const setSquad = async (programmeId: number) => {
    setError(null);
    const res = await authFetch(`${base}/plan/squad`, { method: 'PUT', body: JSON.stringify({ swimmerId: sw.id, programmeId }) });
    if (!res.ok) return setError((await res.json()).error || 'Could not change the squad.');
    setIds([]);
    await onSquad();
  };
  const confirm = async () => {
    if (!body || !quote) return;
    setBusy(true); setError(null);
    try {
      const res = await authFetch(`${base}/plan/confirm`, { method: 'POST', body: JSON.stringify({ ...body, expectedTotalKes: quote.totalKes }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not save.');
      const your = staff ? 'the' : 'your';
      await onSaved(d.saved === 'wish' ? `Saved. ${sw.firstName}'s days are booked when the account is approved.`
        : `${sw.firstName}'s days are saved.${quote.totalKes > 0 ? ` ${kes(quote.totalKes)} was added to ${your} balance.` : ''}${d.confirmation === 'awaiting' ? ' Orion will confirm the times.' : ''}`);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); setBusy(false); }
  };
  const canSetSquad = staff || (!sw.plan && !sw.expiredOn && held.length === 0);

  return (
    <div className="space-y-4 rounded-xl border border-sky-200 bg-sky-50/40 p-3 sm:p-4">
      {(canSetSquad || sw.programmeId === null) && (
        <label className={labelCls}>Squad
          <select className={fieldCls} value={sw.programmeId ?? 0} onChange={(e) => void setSquad(Number(e.target.value))}>
            {sw.programmeId === null && <option value={0}>Choose…</option>}
            {data.programmes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      )}
      {sw.programmeId !== null && slots.length === 0 && <p className="text-sm text-slate-700">Training times for this squad are not published yet. Orion will let you know when they are.</p>}
      {slots.length > 0 && (
        <>
          <p className="text-sm text-slate-700">{sw.plan && !renew ? `The plan covers ${sw.plan.sessionsPerWeek} day${sw.plan.sessionsPerWeek === 1 ? '' : 's'} a week. Swapping days is free. Extra days upgrade the plan.` : `Tap the days ${sw.firstName} will train, up to ${max} a week.`}</p>
          <SlotPicker slots={slots} value={ids} held={held} onChange={(v) => { setIds(v); setError(null); }} />
          {fresh && <MonthsAndStart months={months} startDate={startDate} max={data.rules.maxMonths} today={data.today} showStart={!renew} onChange={(p) => { if (p.months) setMonths(p.months); if (p.startDate) setStart(p.startDate); }} />}
          <QuoteBox quote={body ? quote : null} error={body ? quoteError : null} title={quote?.kind === 'upgrade' ? 'Extra to pay' : 'Total'} rules={data.rules} />
          {quote?.kind === 'upgrade' && <p className="text-xs text-slate-500">Upgrades on or after day {data.rules.upgradeHalfFromDay} of the month pay half of that month's difference.</p>}
        </>
      )}
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={onCancel} className="min-h-12 rounded-xl border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-700">Cancel</button>
        <button type="button" disabled={!body || !quote || busy} onClick={confirm} className="min-h-12 flex-1 rounded-xl bg-[#0284C7] px-4 text-sm font-semibold text-white disabled:opacity-40">{busy ? 'Saving…' : 'Confirm days'}</button>
      </div>
    </div>
  );
};
