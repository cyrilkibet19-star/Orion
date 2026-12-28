import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PauseCircle, PlayCircle, Plus, Users, XCircle } from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { DAY_NAMES, todayInNairobi } from '../../shared/slots';

interface Slot {
  id: number; branchId: number; programmeId: number; title: string; dayOfWeek: number; startTime: string; endTime: string;
  laneFrom: number; laneTo: number; coachName: string; capacity: number; effectiveFrom: string; effectiveTo: string | null;
  status: string; bookedCount: number; waitlistCount: number;
}
interface SlotsData {
  slots: Slot[];
  programmes: Array<{ id: number; branchId: number; name: string; level: string }>;
  branches: Array<{ id: number; name: string }>;
  canManage: boolean;
}
interface Roster {
  roster: Array<{ bookingId: number; status: string; swimmerId: number; swimmerName: string; accountCode: string }>;
  candidates: Array<{ swimmerId: number; swimmerName: string; accountCode: string }>;
}

const inputCls = 'mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0284C7] focus:outline-none';

const CapacityMeter: React.FC<{ booked: number; capacity: number }> = ({ booked, capacity }) => {
  const pct = Math.min(100, Math.round((booked / capacity) * 100));
  const tone = pct >= 100 ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-500' : 'bg-emerald-500';
  return (
    <div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100" role="img" aria-label={`${booked} of ${capacity} places taken`}>
        <div className={`h-full ${tone}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
};

const RosterPanel: React.FC<{ slot: Slot; canManage: boolean; onChanged: () => void }> = ({ slot, canManage, onChanged }) => {
  const [data, setData] = useState<Roster | null>(null);
  const [pick, setPick] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await authFetch(`/api/staff/slots/${slot.id}/roster`);
    const d = await res.json();
    if (res.ok) setData(d);
    else setMsg(d.error || 'Unable to load the roster.');
  }, [slot.id]);
  useEffect(() => { load(); }, [load]);

  const add = async () => {
    setMsg(null);
    const res = await authFetch(`/api/staff/slots/${slot.id}/bookings`, { method: 'POST', body: JSON.stringify({ swimmerId: Number(pick) }) });
    const d = await res.json();
    if (!res.ok) return setMsg(d.error || 'Could not book.');
    setMsg(d.booking.status === 'waitlist' ? 'Slot is full: swimmer added to the waitlist.' : 'Swimmer booked.');
    setPick('');
    await load();
    onChanged();
  };
  const remove = async (bookingId: number) => {
    if (!window.confirm('Remove this swimmer from the slot?')) return;
    const res = await authFetch(`/api/staff/slots/${slot.id}/bookings/${bookingId}`, { method: 'DELETE' });
    const d = await res.json();
    if (!res.ok) return setMsg(d.error || 'Could not remove.');
    setMsg(d.promotedSwimmerId ? 'Removed. The next swimmer on the waitlist has been moved up.' : 'Removed.');
    await load();
    onChanged();
  };
  return (
    <div className="mt-3 rounded-xl bg-slate-50 p-3">
      {msg && <p role="status" className="mb-2 text-xs font-medium text-sky-800">{msg}</p>}
      {data && data.roster.length === 0 && <p className="text-sm text-slate-500">Nobody booked yet.</p>}
      <ul className="divide-y divide-slate-200">
        {data?.roster.map((r) => (
          <li key={r.bookingId} className="flex items-center justify-between gap-2 py-1.5 text-sm">
            <span className="min-w-0 truncate"><span className="font-medium text-[#0B1F3A]">{r.swimmerName}</span> <span className="text-xs text-slate-500">{r.accountCode}</span></span>
            <span className="flex shrink-0 items-center gap-2">
              <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${r.status === 'booked' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{r.status === 'booked' ? 'Booked' : 'Waitlist'}</span>
              {canManage && <button type="button" onClick={() => remove(r.bookingId)} className="text-xs font-medium text-rose-700 hover:underline">Remove</button>}
            </span>
          </li>
        ))}
      </ul>
      {canManage && data && (
        <div className="mt-3 flex gap-2">
          <select aria-label="Swimmer to add" value={pick} onChange={(e) => setPick(e.target.value)} className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2 py-2 text-sm">
            <option value="">Add a swimmer…</option>
            {data.candidates.map((c) => <option key={c.swimmerId} value={c.swimmerId}>{c.swimmerName} · {c.accountCode}</option>)}
          </select>
          <button type="button" disabled={!pick} onClick={add} className="rounded-lg bg-[#0284C7] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">Add</button>
        </div>
      )}
    </div>
  );
};

export default function SlotsPage() {
  const [data, setData] = useState<SlotsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [venue, setVenue] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState({
    branchId: 0, programmeId: 0, title: '', dayOfWeek: 1, startTime: '16:00', endTime: '17:00', laneFrom: 1, laneTo: 2,
    capacity: 10, coachName: '', coachEmail: '', effectiveFrom: todayInNairobi(), effectiveTo: '',
  });

  const load = useCallback(async () => {
    try {
      const res = await authFetch('/api/staff/slots');
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Unable to load slots.');
      setData(d);
      setForm((f) => ({ ...f, branchId: f.branchId || d.branches[0]?.id || 0 }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load slots.');
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const progOptions = useMemo(() => data?.programmes.filter((p) => p.branchId === form.branchId) ?? [], [data, form.branchId]);
  useEffect(() => {
    if (progOptions.length && !progOptions.some((p) => p.id === form.programmeId)) setForm((f) => ({ ...f, programmeId: progOptions[0]!.id }));
  }, [progOptions, form.programmeId]);

  const visible = (data?.slots ?? []).filter((s) => venue === 0 || s.branchId === venue);
  const setStatus = async (slot: Slot, status: string) => {
    const res = await authFetch(`/api/staff/slots/${slot.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
    const d = await res.json();
    if (!res.ok) window.alert(d.error || 'Could not update the slot.');
    load();
  };
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      const res = await authFetch('/api/staff/slots', { method: 'POST', body: JSON.stringify({ ...form, effectiveTo: form.effectiveTo || null }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not create the slot.');
      setShowForm(false);
      setForm((f) => ({ ...f, title: '' }));
      load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not create the slot.');
    } finally {
      setSaving(false);
    }
  };

  if (error) return <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>;
  if (!data) return <p className="text-sm text-slate-500">Loading slots…</p>;
  const f = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((p) => ({ ...p, [k]: ['branchId', 'programmeId', 'dayOfWeek', 'laneFrom', 'laneTo', 'capacity'].includes(k) ? Number(e.target.value) : e.target.value }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-[#0B1F3A]">Training slots</h1>
          <p className="text-sm text-slate-600">Weekly pool time per venue and programme. Lanes cannot be double-booked.</p>
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {data.branches.length > 1 && (
            <select aria-label="Venue" value={venue} onChange={(e) => setVenue(Number(e.target.value))} className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium">
              <option value={0}>All venues</option>
              {data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
          {data.canManage && <button type="button" onClick={() => setShowForm((v) => !v)} className="flex items-center gap-1.5 rounded-lg bg-[#0284C7] px-3 py-2 text-xs font-semibold text-white"><Plus className="h-4 w-4" />New slot</button>}
        </div>
      </div>

      {showForm && data.canManage && (
        <form onSubmit={create} className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs font-semibold text-slate-600">Venue<select className={inputCls} value={form.branchId} onChange={f('branchId')}>{data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
          <label className="text-xs font-semibold text-slate-600">Programme<select className={inputCls} value={form.programmeId} onChange={f('programmeId')}>{progOptions.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.level})</option>)}</select></label>
          <label className="text-xs font-semibold text-slate-600 sm:col-span-2">Title<input className={inputCls} value={form.title} onChange={f('title')} maxLength={80} placeholder="e.g. Squad A — evening" required /></label>
          <label className="text-xs font-semibold text-slate-600">Day<select className={inputCls} value={form.dayOfWeek} onChange={f('dayOfWeek')}>{DAY_NAMES.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></label>
          <label className="text-xs font-semibold text-slate-600">Starts<input type="time" className={inputCls} value={form.startTime} onChange={f('startTime')} required /></label>
          <label className="text-xs font-semibold text-slate-600">Ends<input type="time" className={inputCls} value={form.endTime} onChange={f('endTime')} required /></label>
          <label className="text-xs font-semibold text-slate-600">Capacity<input type="number" min={1} max={60} className={inputCls} value={form.capacity} onChange={f('capacity')} /></label>
          <label className="text-xs font-semibold text-slate-600">First lane<input type="number" min={1} max={12} className={inputCls} value={form.laneFrom} onChange={f('laneFrom')} /></label>
          <label className="text-xs font-semibold text-slate-600">Last lane<input type="number" min={1} max={12} className={inputCls} value={form.laneTo} onChange={f('laneTo')} /></label>
          <label className="text-xs font-semibold text-slate-600">Coach<input className={inputCls} value={form.coachName} onChange={f('coachName')} /></label>
          <label className="text-xs font-semibold text-slate-600">Coach email<input type="email" className={inputCls} value={form.coachEmail} onChange={f('coachEmail')} /></label>
          <label className="text-xs font-semibold text-slate-600">Starts on<input type="date" className={inputCls} value={form.effectiveFrom} onChange={f('effectiveFrom')} required /></label>
          <label className="text-xs font-semibold text-slate-600">Ends on (optional)<input type="date" className={inputCls} value={form.effectiveTo} onChange={f('effectiveTo')} /></label>
          <div className="flex items-end gap-2 sm:col-span-2">
            <button type="submit" disabled={saving} className="rounded-lg bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Create slot'}</button>
            <button type="button" onClick={() => setShowForm(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700">Cancel</button>
          </div>
          {formError && <p role="alert" className="rounded-lg bg-rose-50 p-2 text-sm text-rose-700 sm:col-span-2 lg:col-span-4">{formError}</p>}
        </form>
      )}

      {DAY_NAMES.map((day, dow) => {
        const list = visible.filter((s) => s.dayOfWeek === dow && s.status !== 'closed');
        if (list.length === 0) return null;
        return (
          <section key={day}>
            <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">{day}</h2>
            <div className="grid gap-3 md:grid-cols-2">
              {list.map((s) => {
                const venueName = data.branches.find((b) => b.id === s.branchId)?.name ?? '';
                const prog = data.programmes.find((p) => p.id === s.programmeId);
                return (
                  <article key={s.id} className={`rounded-2xl border bg-white p-4 ${s.status === 'paused' ? 'border-amber-300 bg-amber-50/40' : 'border-slate-200'}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="truncate text-sm font-bold text-[#0B1F3A]">{s.title}</h3>
                        <p className="text-xs text-slate-500">{prog ? `${prog.name} · ${prog.level}` : ''}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="font-mono-num text-sm font-bold text-[#0B1F3A]">{s.startTime}–{s.endTime}</div>
                        <div className="text-[11px] text-slate-500">Lanes {s.laneFrom === s.laneTo ? s.laneFrom : `${s.laneFrom}–${s.laneTo}`}</div>
                      </div>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">{venueName}{s.coachName ? ` · Coach ${s.coachName}` : ''}{s.status === 'paused' ? ' · PAUSED' : ''}</p>
                    <div className="mt-3 flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-700">{s.bookedCount}/{s.capacity} booked{s.waitlistCount > 0 ? ` · ${s.waitlistCount} waiting` : ''}</span>
                      <button type="button" onClick={() => setOpen(open === s.id ? null : s.id)} className="flex items-center gap-1 font-semibold text-[#0284C7]"><Users className="h-3.5 w-3.5" />{open === s.id ? 'Hide roster' : 'Roster'}</button>
                    </div>
                    <div className="mt-1.5"><CapacityMeter booked={s.bookedCount} capacity={s.capacity} /></div>
                    {open === s.id && <RosterPanel slot={s} canManage={data.canManage} onChanged={load} />}
                    {data.canManage && (
                      <div className="mt-3 flex gap-3 border-t border-slate-100 pt-2 text-xs font-medium">
                        {s.status === 'active' ? (
                          <button type="button" onClick={() => setStatus(s, 'paused')} className="flex items-center gap-1 text-amber-700"><PauseCircle className="h-3.5 w-3.5" />Pause</button>
                        ) : (
                          <button type="button" onClick={() => setStatus(s, 'active')} className="flex items-center gap-1 text-emerald-700"><PlayCircle className="h-3.5 w-3.5" />Resume</button>
                        )}
                        <button type="button" onClick={() => window.confirm('Close this slot permanently? Existing history is kept.') && setStatus(s, 'closed')} className="flex items-center gap-1 text-rose-700"><XCircle className="h-3.5 w-3.5" />Close</button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        );
      })}
      {visible.filter((s) => s.status !== 'closed').length === 0 && <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">No slots yet.</p>}
    </div>
  );
}
