import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock, Download, HeartPulse, UserX } from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { addDays, dayOfWeekOf, todayInNairobi, type AttendanceStatus } from '../../shared/slots';

interface Slot { id: number; branchId: number; title: string; dayOfWeek: number; startTime: string; endTime: string; effectiveFrom: string; effectiveTo: string | null; status: string; laneFrom: number; laneTo: number }
interface Entry { swimmerId: number; swimmerName: string; isDropIn: boolean; rollover: boolean; away: boolean; unpaid: string | null; status: AttendanceStatus | null; note: string; revision: number; markedByEmail: string }
interface Register { slot: Slot; date: string; closed: boolean; canEditAny: boolean; windowError: string | null; entries: Entry[]; others: Array<{ swimmerId: number; swimmerName: string; unpaid: string | null }> }
interface LogRow { id: number; sessionDate: string; slotTitle: string; startTime: string; venue: string; swimmerName: string; status: AttendanceStatus; isDropIn: boolean; note: string; revision: number; markedByEmail: string; markedByRole: string }

const CHOICES: Array<{ value: AttendanceStatus; label: string; icon: React.ElementType; on: string }> = [
  { value: 'present', label: 'Present', icon: CheckCircle2, on: 'bg-emerald-600 text-white border-emerald-600' },
  { value: 'late', label: 'Late', icon: Clock, on: 'bg-amber-500 text-white border-amber-500' },
  { value: 'absent', label: 'Absent', icon: UserX, on: 'bg-rose-600 text-white border-rose-600' },
  { value: 'excused', label: 'Excused', icon: HeartPulse, on: 'bg-slate-600 text-white border-slate-600' },
];
const STATUS_CHIP: Record<string, string> = {
  present: 'bg-emerald-100 text-emerald-800', late: 'bg-amber-100 text-amber-800', absent: 'bg-rose-100 text-rose-800', excused: 'bg-slate-200 text-slate-700',
};

const RegisterTab: React.FC = () => {
  const [date, setDate] = useState(todayInNairobi());
  const [slots, setSlots] = useState<Slot[]>([]);
  const [venues, setVenues] = useState<Array<{ id: number; name: string }>>([]);
  const [venue, setVenue] = useState(0);
  const [slotId, setSlotId] = useState<number | null>(null);
  const [reg, setReg] = useState<Register | null>(null);
  const [draft, setDraft] = useState<Record<number, { status: AttendanceStatus; note: string; isDropIn?: boolean }>>({});
  const [find, setFind] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    authFetch('/api/staff/slots').then((r) => r.json()).then((d) => { if (d.slots) { setSlots(d.slots); setVenues(d.branches); } });
  }, []);

  const runningToday = useMemo(
    () => slots.filter((s) => s.status === 'active' && s.dayOfWeek === dayOfWeekOf(date) && date >= s.effectiveFrom && (!s.effectiveTo || date <= s.effectiveTo) && (venue === 0 || s.branchId === venue))
      .sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [slots, date, venue],
  );
  useEffect(() => { if (slotId && !runningToday.some((s) => s.id === slotId)) { setSlotId(null); setReg(null); } }, [runningToday, slotId]);

  const loadRegister = useCallback(async () => {
    if (!slotId) return;
    setMsg(null);
    const res = await authFetch(`/api/staff/attendance/register?slotId=${slotId}&date=${date}`);
    const d = await res.json();
    if (!res.ok) { setReg(null); return setMsg({ ok: false, text: d.error || 'Unable to load the register.' }); }
    setReg(d);
    setDraft({});
    setReason('');
    setFind('');
  }, [slotId, date]);
  useEffect(() => { loadRegister(); }, [loadRegister]);

  const locked = !!reg && (!!reg.windowError || reg.closed);
  const changes = Object.entries(draft).map(([id, v]) => ({ swimmerId: Number(id), status: v.status, note: v.note, isDropIn: v.isDropIn }));
  const needsReason = !!reg && reg.canEditAny && date < todayInNairobi() && reg.entries.some((e) => e.revision > 0 && draft[e.swimmerId]);

  const unmarked = reg ? reg.entries.filter((e) => !e.status && !draft[e.swimmerId]).length : 0;
  const others = (reg?.others ?? []).filter((x) => x.swimmerName.toLowerCase().includes(find.trim().toLowerCase()) || draft[x.swimmerId]);

  const save = async () => {
    if (!reg || changes.length === 0) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await authFetch('/api/staff/attendance/mark', { method: 'POST', body: JSON.stringify({ slotId: reg.slot.id, date, entries: changes, reason }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not save the register.');
      setMsg({ ok: true, text: `Saved ${d.changed} ${d.changed === 1 ? 'entry' : 'entries'}.` });
      await loadRegister();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not save the register.' });
    } finally {
      setBusy(false);
    }
  };
  const markAll = (status: AttendanceStatus) => {
    if (!reg) return;
    const next = { ...draft };
    for (const e of reg.entries) if (!e.unpaid && !e.away && !e.status && !next[e.swimmerId]) next[e.swimmerId] = { status, note: '' };
    setDraft(next);
  };

  const field = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#0284C7] focus:outline-none';
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold text-slate-600">Date
          <input type="date" className={`${field} mt-1 block`} value={date} max={todayInNairobi()} onChange={(e) => setDate(e.target.value)} />
        </label>
        {venues.length > 1 && (
          <label className="text-xs font-semibold text-slate-600">Venue
            <select className={`${field} mt-1 block`} value={venue} onChange={(e) => setVenue(Number(e.target.value))}>
              <option value={0}>All venues</option>
              {venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </label>
        )}
        <div className="flex gap-1.5">
          <button type="button" onClick={() => setDate(todayInNairobi())} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold">Today</button>
          <button type="button" onClick={() => setDate(addDays(date, -1))} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold">Previous day</button>
        </div>
      </div>

      <div role="group" aria-label="Sessions on this date" className="flex flex-wrap gap-2">
        {runningToday.length === 0 && <p className="text-sm text-slate-500">No sessions run on this date.</p>}
        {runningToday.map((s) => (
          <button key={s.id} type="button" aria-pressed={slotId === s.id} onClick={() => setSlotId(s.id)}
            className={`rounded-xl border px-3 py-2 text-left text-sm ${slotId === s.id ? 'border-[#0284C7] bg-sky-50 ring-1 ring-[#0284C7]' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
            <div className="font-semibold text-[#0B1F3A]">{s.title}</div>
            <div className="text-xs text-slate-500">{s.startTime}–{s.endTime} · lanes {s.laneFrom}{s.laneTo !== s.laneFrom ? `–${s.laneTo}` : ''}</div>
          </button>
        ))}
      </div>

      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`rounded-lg p-3 text-sm ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'}`}>{msg.text}</p>}
      {reg?.closed && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-medium text-red-800">The pool is closed on this date, so this session is cancelled.</p>}
      {reg?.windowError && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{reg.windowError}</p>}

      {reg && (
        <div className="rounded-2xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 p-3">
            <div className="text-sm font-semibold text-[#0B1F3A]">{reg.slot.title} · {reg.entries.length} booked{unmarked > 0 && !locked ? <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">{unmarked} not marked</span> : null}</div>
            {!locked && (
              <div className="flex gap-1.5 text-xs">
                <button type="button" onClick={() => markAll('present')} className="rounded-lg border border-emerald-300 px-2.5 py-1.5 font-semibold text-emerald-800">Mark all present</button>
              </div>
            )}
          </div>
          <ul className="divide-y divide-slate-100">
            {reg.entries.length === 0 && <li className="p-4 text-sm text-slate-500">Nobody is booked on this slot.</li>}
            {reg.entries.map((e) => {
              const cur = draft[e.swimmerId]?.status ?? e.status;
              return (
                <li key={e.swimmerId} className="p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-sm font-semibold text-[#0B1F3A]">{e.swimmerName}</span>
                      {e.isDropIn && <span className="ml-2 rounded bg-violet-100 px-1.5 py-0.5 text-[11px] font-semibold text-violet-800">Drop-in</span>}
                      {e.rollover && <span className="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-[11px] font-semibold text-sky-800">Rolled over</span>}
                      {e.away && <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">Told us: away</span>}
                      {e.unpaid && <div className="text-xs font-semibold text-red-700">{e.unpaid}. Ask an admin.</div>}
                      {e.markedByEmail && <div className="text-[11px] text-slate-400">Recorded by {e.markedByEmail}{e.revision > 1 ? ` · corrected ${e.revision - 1}×` : ''}</div>}
                    </div>
                    <div className="mt-2 grid w-full grid-cols-4 gap-1.5 sm:mt-0 sm:flex sm:w-auto sm:gap-1" role="group" aria-label={`Attendance for ${e.swimmerName}`}>
                      {CHOICES.map((c) => {
                        const Icon = c.icon;
                        const on = cur === c.value;
                        return (
                          <button key={c.value} type="button" disabled={locked || (!!e.unpaid && !e.status && (c.value === 'present' || c.value === 'late'))} aria-pressed={on}
                            onClick={() => setDraft((p) => ({ ...p, [e.swimmerId]: { status: c.value, note: p[e.swimmerId]?.note ?? e.note, isDropIn: e.isDropIn && e.revision === 0 ? true : undefined } }))}
                            className={`flex min-h-[52px] flex-col items-center justify-center gap-0.5 rounded-lg border px-1 text-[11px] font-semibold disabled:opacity-50 sm:min-h-[44px] sm:min-w-[44px] sm:flex-row sm:gap-1 sm:px-2 sm:text-xs ${on ? c.on : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>
                            <Icon className="h-4 w-4" aria-hidden /><span>{c.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  {(draft[e.swimmerId] || e.note) && (
                    <input aria-label={`Note for ${e.swimmerName}`} disabled={locked} maxLength={200} placeholder="Note (optional)" value={draft[e.swimmerId]?.note ?? e.note}
                      onChange={(ev) => setDraft((p) => ({ ...p, [e.swimmerId]: { status: p[e.swimmerId]?.status ?? (e.status as AttendanceStatus), note: ev.target.value, isDropIn: p[e.swimmerId]?.isDropIn } }))}
                      className="mt-2 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs" />
                  )}
                </li>
              );
            })}
          </ul>
          {!locked && reg.others.length > 0 && (
            <section className="border-t border-slate-100 p-3">
              <h3 className="text-sm font-semibold text-[#0B1F3A]">Everyone else at this venue ({reg.others.length})</h3>
              <p className="text-xs text-slate-500">Someone here who is not booked today? Mark them so they are on the record.</p>
              <input aria-label="Find a swimmer" placeholder="Find a swimmer" value={find} onChange={(e) => setFind(e.target.value)} className={`${field} mt-2 min-h-11 w-full`} />
              <ul className="mt-1 max-h-96 divide-y divide-slate-100 overflow-y-auto">
                {others.length === 0 && <li className="py-3 text-sm text-slate-500">No swimmer matches.</li>}
                {others.map((x) => (
                  <li key={x.swimmerId} className="flex items-center justify-between gap-2 py-1.5">
                    <span className="min-w-0 text-sm text-[#0B1F3A]">{x.swimmerName}{x.unpaid && <span className="block text-xs font-semibold text-red-700">{x.unpaid}. Ask an admin.</span>}</span>
                    <span className="flex shrink-0 gap-1.5" role="group" aria-label={`Attendance for ${x.swimmerName}`}>
                      {CHOICES.slice(0, 2).map((c) => {
                        const on = draft[x.swimmerId]?.status === c.value;
                        return <button key={c.value} type="button" disabled={!!x.unpaid} aria-pressed={on} onClick={() => setDraft((p) => { const { [x.swimmerId]: _was, ...rest } = p; return on ? rest : { ...rest, [x.swimmerId]: { status: c.value, note: '', isDropIn: true } }; })}
                          className={`min-h-11 rounded-lg border px-3 text-xs font-semibold disabled:opacity-40 ${on ? c.on : 'border-slate-200 bg-white text-slate-600'}`}>{c.label}</button>;
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!locked && (
            <div className="space-y-2 border-t border-slate-100 p-3">
              {needsReason && (
                <label className="block text-xs font-semibold text-slate-600">Reason for correcting a previous day (required)
                  <input className={`${field} mt-1 block w-full`} value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
                </label>
              )}
              <button type="button" onClick={save} disabled={busy || changes.length === 0 || (needsReason && reason.trim().length < 3)}
                className="w-full rounded-xl bg-[#0B1F3A] py-3 text-sm font-semibold text-white disabled:opacity-40 sm:w-auto sm:px-8">
                {busy ? 'Saving…' : changes.length ? `Save ${changes.length} ${changes.length === 1 ? 'change' : 'changes'}` : 'No changes'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const LogTab: React.FC = () => {
  const today = todayInNairobi();
  const [from, setFrom] = useState(addDays(today, -30));
  const [to, setTo] = useState(today);
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState<LogRow[]>([]);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const query = useMemo(() => `from=${from}&to=${to}${status ? `&status=${status}` : ''}`, [from, to, status]);
  const load = useCallback(async () => {
    const res = await authFetch(`/api/staff/attendance/log?${query}`);
    const d = await res.json();
    if (!res.ok) return setError(d.error || 'Unable to load the log.');
    setError(null); setRows(d.rows); setSummary(d.summary); setTruncated(d.truncated);
  }, [query]);
  useEffect(() => { load(); }, [load]);

  const download = async () => {
    const res = await authFetch(`/api/staff/attendance/log?${query}&format=csv`);
    if (!res.ok) return setError('Could not export the log.');
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url; a.download = `attendance-${from}-to-${to}.csv`; a.click();
    URL.revokeObjectURL(url);
  };
  const attended = (summary['present'] ?? 0) + (summary['late'] ?? 0);
  const counted = attended + (summary['absent'] ?? 0);
  const field = 'mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold text-slate-600">From<input type="date" className={field} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-xs font-semibold text-slate-600">To<input type="date" className={field} value={to} max={today} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="text-xs font-semibold text-slate-600">Status
          <select className={field} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option><option value="present">Present</option><option value="late">Late</option><option value="absent">Absent</option><option value="excused">Excused</option>
          </select>
        </label>
        <button type="button" onClick={download} className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700"><Download className="h-4 w-4" />Download CSV</button>
      </div>
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {(['present', 'late', 'absent', 'excused'] as const).map((k) => (
          <div key={k} className="rounded-xl border border-slate-200 bg-white p-3"><div className="text-[11px] font-semibold uppercase text-slate-500">{k}</div><div className="font-mono-num text-2xl font-bold text-[#0B1F3A]">{summary[k] ?? 0}</div></div>
        ))}
        <div className="rounded-xl border border-slate-200 bg-white p-3"><div className="text-[11px] font-semibold uppercase text-slate-500">Attendance rate</div><div className="font-mono-num text-2xl font-bold text-[#0B1F3A]">{counted ? `${Math.round((attended / counted) * 100)}%` : '—'}</div><div className="text-[10px] text-slate-400">excused not counted</div></div>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500"><tr><th className="p-3">Date</th><th className="p-3">Session</th><th className="p-3">Swimmer</th><th className="p-3">Status</th><th className="p-3">Recorded by</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-slate-500">No attendance recorded in this period.</td></tr>}
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap p-3">{r.sessionDate}</td>
                <td className="p-3"><div className="font-medium text-[#0B1F3A]">{r.slotTitle}</div><div className="text-xs text-slate-500">{r.startTime} · {r.venue}</div></td>
                <td className="p-3">{r.swimmerName}{r.isDropIn && <span className="ml-1 rounded bg-violet-100 px-1 text-[10px] font-semibold text-violet-800">drop-in</span>}{r.note && <div className="text-xs text-slate-500">{r.note}</div>}</td>
                <td className="p-3"><span className={`rounded px-2 py-0.5 text-xs font-semibold ${STATUS_CHIP[r.status] ?? ''}`}>{r.status}</span></td>
                <td className="p-3 text-xs text-slate-500">{r.markedByEmail}<div>{r.markedByRole}{r.revision > 1 ? ` · corrected` : ''}</div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {truncated && <p className="text-xs text-amber-700">Showing the first 2,000 rows. Narrow the dates or download a smaller range.</p>}
    </div>
  );
};

export default function AttendancePage() {
  const [tab, setTab] = useState<'register' | 'log'>('register');
  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl font-bold text-[#0B1F3A]">Attendance</h1>
        <p className="text-sm text-slate-600">One register for every coach and admin. Corrections are kept with who made them and why.</p>
      </div>
      <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5" role="tablist">
        {(['register', 'log'] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`rounded-md px-4 py-1.5 text-sm font-semibold ${tab === t ? 'bg-[#0B1F3A] text-white' : 'text-slate-600'}`}>{t === 'register' ? 'Take register' : 'Attendance log'}</button>
        ))}
      </div>
      {tab === 'register' ? <RegisterTab /> : <LogTab />}
    </div>
  );
}
