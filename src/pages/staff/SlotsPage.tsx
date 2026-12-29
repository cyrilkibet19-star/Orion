import React, { useCallback, useEffect, useState } from 'react';
import { Copy, PauseCircle, Pencil, PlayCircle, Plus, Users, XCircle } from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { DAY_NAMES, todayInNairobi } from '../../shared/slots';
import { chip, digits, inputCls, labelCls, primary, secondary } from '../../components/ui';

interface Slot {
  id: number; branchId: number; programmeId: number; title: string; dayOfWeek: number; startTime: string; endTime: string;
  laneFrom: number; laneTo: number; coachName: string; coachEmail: string; kind: string; capacity: number; effectiveFrom: string; effectiveTo: string | null;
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

interface SlotForm { id: number | null; branchId: number; programmeId: number; title: string; days: number[]; startTime: string; endTime: string; laneFrom: string; laneTo: string; capacity: string; coachName: string; coachEmail: string; effectiveFrom: string; effectiveTo: string }

/** New slot (one or many days), a copy of a slot, or every field of an existing one. */
const SlotEditor: React.FC<{ initial: SlotForm; data: SlotsData; onCancel: () => void; onSaved: (msg: string) => void }> = ({ initial, data, onCancel, onSaved }) => {
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (p: Partial<SlotForm>) => setF({ ...f, ...p });
  const progs = data.programmes.filter((p) => p.branchId === f.branchId);
  const programmeId = progs.find((p) => p.id === f.programmeId)?.id ?? progs[0]?.id ?? 0;
  const editing = f.id !== null;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    const { id, days, ...rest } = f;
    const body = { ...rest, programmeId, laneFrom: Number(f.laneFrom), laneTo: Number(f.laneTo), capacity: Number(f.capacity), effectiveTo: f.effectiveTo || null, ...(editing ? { dayOfWeek: days[0] } : { days }) };
    try {
      const res = await authFetch(editing ? `/api/staff/slots/${id}` : '/api/staff/slots', { method: editing ? 'PATCH' : 'POST', body: JSON.stringify(body) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not save the slot.');
      onSaved(editing ? 'Slot updated. Families booked in it are told if the day or time changed.' : `${days.length} slot${days.length === 1 ? '' : 's'} created.`);
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save the slot.'); setBusy(false); }
  };
  return (
    <form onSubmit={save} className="space-y-4 rounded-2xl border border-[#0284C7] bg-white p-4 sm:p-5">
      <h2 className="font-display text-lg font-bold text-[#0B1F3A]">{editing ? 'Edit slot' : 'New slot'}</h2>
      <fieldset>
        <legend className={labelCls}>{editing ? 'Day' : 'Days. Pick every day that runs at this time.'}</legend>
        <div className="mt-1 grid grid-cols-4 gap-2 sm:grid-cols-7">
          {[1, 2, 3, 4, 5, 6, 0].map((d) => <button key={d} type="button" aria-label={DAY_NAMES[d]} aria-pressed={f.days.includes(d)} className={chip(f.days.includes(d))} onClick={() => set({ days: editing ? [d] : f.days.includes(d) ? f.days.filter((x) => x !== d) : [...f.days, d] })}>{DAY_NAMES[d]!.slice(0, 3)}</button>)}
        </div>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className={labelCls}>Venue<select className={inputCls} disabled={editing} value={f.branchId} onChange={(e) => set({ branchId: Number(e.target.value), programmeId: 0 })}>{data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        <label className={labelCls}>Squad<select className={inputCls} value={programmeId} onChange={(e) => set({ programmeId: Number(e.target.value) })}>{progs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className={`${labelCls} sm:col-span-2`}>Name<input className={inputCls} value={f.title} onChange={(e) => set({ title: e.target.value })} maxLength={80} placeholder="e.g. Development, evening" required /></label>
        <label className={labelCls}>Starts<input type="time" className={inputCls} value={f.startTime} onChange={(e) => set({ startTime: e.target.value })} required /></label>
        <label className={labelCls}>Ends<input type="time" className={inputCls} value={f.endTime} onChange={(e) => set({ endTime: e.target.value })} required /></label>
        <label className={labelCls}>Places<input inputMode="numeric" className={inputCls} value={f.capacity} onChange={(e) => set({ capacity: digits(e.target.value) })} required /></label>
        <div className="grid grid-cols-2 gap-2">
          <label className={labelCls}>First lane<input inputMode="numeric" className={inputCls} value={f.laneFrom} onChange={(e) => set({ laneFrom: digits(e.target.value) })} required /></label>
          <label className={labelCls}>Last lane<input inputMode="numeric" className={inputCls} value={f.laneTo} onChange={(e) => set({ laneTo: digits(e.target.value) })} required /></label>
        </div>
        <label className={labelCls}>Coach<input className={inputCls} value={f.coachName} onChange={(e) => set({ coachName: e.target.value })} /></label>
        <label className={labelCls}>Coach email<input type="email" className={inputCls} value={f.coachEmail} onChange={(e) => set({ coachEmail: e.target.value })} /></label>
        <label className={labelCls}>Runs from<input type="date" className={inputCls} value={f.effectiveFrom} onChange={(e) => set({ effectiveFrom: e.target.value })} required /></label>
        <label className={labelCls}>Until (optional)<input type="date" className={inputCls} value={f.effectiveTo} onChange={(e) => set({ effectiveTo: e.target.value })} /></label>
      </div>
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      <div className="flex gap-2"><button type="button" className={secondary} onClick={onCancel}>Cancel</button><button type="submit" disabled={busy || f.days.length === 0} className={`${primary} flex-1 sm:flex-none`}>{busy ? 'Saving…' : editing ? 'Save changes' : f.days.length > 1 ? `Create ${f.days.length} slots` : 'Create slot'}</button></div>
    </form>
  );
};

export default function SlotsPage() {
  const [data, setData] = useState<SlotsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [venue, setVenue] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const [form, setForm] = useState<SlotForm | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await authFetch('/api/staff/slots');
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Unable to load slots.');
      setData(d);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load slots.');
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const visible = (data?.slots ?? []).filter((s) => s.kind === 'regular' && (venue === 0 || s.branchId === venue));
  const setStatus = async (slot: Slot, status: string) => {
    const res = await authFetch(`/api/staff/slots/${slot.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
    const d = await res.json();
    if (!res.ok) window.alert(d.error || 'Could not update the slot.');
    load();
  };
  const openForm = (f: SlotForm) => { setMsg(null); setForm(f); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const toForm = (s: Slot, copy: boolean): SlotForm => ({
    id: copy ? null : s.id, branchId: s.branchId, programmeId: s.programmeId, title: s.title, days: copy ? [] : [s.dayOfWeek], startTime: s.startTime, endTime: s.endTime, laneFrom: String(s.laneFrom), laneTo: String(s.laneTo),
    capacity: String(s.capacity), coachName: s.coachName, coachEmail: s.coachEmail, effectiveFrom: copy ? todayInNairobi() : s.effectiveFrom, effectiveTo: s.effectiveTo ?? '',
  });

  if (error) return <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>;
  if (!data) return <p className="text-sm text-slate-500">Loading slots…</p>;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-[#0B1F3A]">Training slots</h1>
          <p className="text-sm text-slate-600">Weekly pool time for each venue and squad. Families pick from these.</p>
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {data.branches.length > 1 && (
            <select aria-label="Venue" value={venue} onChange={(e) => setVenue(Number(e.target.value))} className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium">
              <option value={0}>All venues</option>
              {data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
          {data.canManage && <button type="button" onClick={() => openForm({ id: null, branchId: venue || data.branches[0]?.id || 0, programmeId: 0, title: '', days: [], startTime: '16:00', endTime: '17:00', laneFrom: '1', laneTo: '2', capacity: '10', coachName: '', coachEmail: '', effectiveFrom: todayInNairobi(), effectiveTo: '' })} className="flex items-center gap-1.5 rounded-lg bg-[#0284C7] px-3 py-2 text-xs font-semibold text-white"><Plus className="h-4 w-4" />New slot</button>}
        </div>
      </div>

      {msg && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{msg}</p>}
      {form && data.canManage && <SlotEditor key={`${form.id}-${form.title}-${form.startTime}`} initial={form} data={data} onCancel={() => setForm(null)} onSaved={(m) => { setForm(null); setMsg(m); void load(); }} />}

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
                      <div className="mt-3 flex flex-wrap gap-x-4 border-t border-slate-100 pt-1 text-xs font-semibold [&>button]:min-h-11">
                        <button type="button" onClick={() => openForm(toForm(s, false))} className="flex items-center gap-1 text-[#0284C7]"><Pencil className="h-3.5 w-3.5" />Edit</button>
                        <button type="button" onClick={() => openForm(toForm(s, true))} className="flex items-center gap-1 text-[#0284C7]"><Copy className="h-3.5 w-3.5" />Copy to other days</button>
                        {s.status === 'active' ? (
                          <button type="button" onClick={() => setStatus(s, 'paused')} className="flex items-center gap-1 text-amber-700"><PauseCircle className="h-3.5 w-3.5" />Pause</button>
                        ) : (
                          <button type="button" onClick={() => setStatus(s, 'active')} className="flex items-center gap-1 text-emerald-700"><PlayCircle className="h-3.5 w-3.5" />Resume</button>
                        )}
                        <button type="button" onClick={() => window.confirm('Close this slot for good? Families booked in it are asked to pick another time. Attendance history is kept.') && setStatus(s, 'closed')} className="flex items-center gap-1 text-rose-700"><XCircle className="h-3.5 w-3.5" />Close</button>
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
