import React, { useState } from 'react';
import { clock12 } from '../../lib/catalog';
import { dateLabel } from '../../shared/billing';
import { Notice, Title, card, chip, danger, digits, inputCls, kes, labelCls, primary, usePage } from '../../components/ui';

interface Data {
  today: string; rates: { special: number; private: number }; canSetPrice: boolean;
  branches: Array<{ id: number; name: string }>; programmes: Array<{ id: number; branchId: number; name: string }>; swimmers: Array<{ id: number; branchId: number; name: string }>;
  sessions: Array<{ id: number; kind: string; title: string; date: string; startTime: string; endTime: string; branchName: string; coachName: string; swimmers: string[] }>;
}

export default function SpecialSessionsPage() {
  const { data, msg, busy, send } = usePage<Data>('/api/staff/special-sessions');
  const blank = { kind: 'special', branchId: 0, programmeId: 0, title: '', startTime: '10:00', endTime: '11:00', laneFrom: '1', laneTo: '1', coachName: '', rate: '' };
  const [f, setF] = useState(blank);
  const [dates, setDates] = useState<string[]>([]);
  const [ids, setIds] = useState<number[]>([]);
  const [q, setQ] = useState('');
  if (!data) return <><Notice msg={msg} /><div className="h-48 animate-pulse rounded-2xl bg-slate-200" /></>;
  const branchId = f.branchId || data.branches[0]?.id || 0;
  const progs = data.programmes.filter((p) => p.branchId === branchId);
  const programmeId = progs.find((p) => p.id === f.programmeId)?.id ?? progs[0]?.id ?? 0;
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const standard = f.kind === 'private' ? data.rates.private : data.rates.special;
  const rate = f.rate === '' ? standard : Number(f.rate);
  const people = data.swimmers.filter((s) => s.branchId === branchId && (ids.includes(s.id) || s.name.toLowerCase().includes(q.trim().toLowerCase())));
  const total = rate * ids.length * dates.length;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await send('POST', '/api/staff/special-sessions', { kind: f.kind, programmeId, title: f.title, dates, startTime: f.startTime, endTime: f.endTime, laneFrom: Number(f.laneFrom), laneTo: Number(f.laneTo), coachName: f.coachName, swimmerIds: ids, ...(f.rate === '' ? {} : { rateKes: rate }) },
      (d) => `Scheduled. The families can see it${Number(d['totalKes']) > 0 ? ` and ${kes(Number(d['totalKes']))} was added to their balances` : ''}.`);
    if (ok) { setF({ ...blank, kind: f.kind, branchId }); setDates([]); setIds([]); }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="space-y-5">
      <Title title="Special and private sessions" text="For days when regular training is not running, or one-to-one coaching. The charge goes straight to each family's balance." />
      <Notice msg={msg} />
      <form onSubmit={save} className={`${card} space-y-4`}>
        <div className="grid grid-cols-2 gap-2">{([['special', 'Special session'], ['private', 'Private coaching']] as const).map(([k, t]) => <button key={k} type="button" aria-pressed={f.kind === k} onClick={() => set({ kind: k, rate: '' })} className={chip(f.kind === k)}>{t}</button>)}</div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {data.branches.length > 1 && <label className={labelCls}>Venue<select className={inputCls} value={branchId} onChange={(e) => { set({ branchId: Number(e.target.value), programmeId: 0 }); setIds([]); }}>{data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
          <label className={labelCls}>Squad<select className={inputCls} value={programmeId} onChange={(e) => set({ programmeId: Number(e.target.value) })}>{progs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label className={labelCls}>Name<input className={inputCls} value={f.title} maxLength={80} placeholder={f.kind === 'private' ? 'Private coaching' : 'Special session'} onChange={(e) => set({ title: e.target.value })} /></label>
          <label className={labelCls}>Coach<input className={inputCls} value={f.coachName} placeholder="You, if left empty" onChange={(e) => set({ coachName: e.target.value })} /></label>
          <label className={labelCls}>Starts<input type="time" required className={inputCls} value={f.startTime} onChange={(e) => set({ startTime: e.target.value })} /></label>
          <label className={labelCls}>Ends<input type="time" required className={inputCls} value={f.endTime} onChange={(e) => set({ endTime: e.target.value })} /></label>
          <label className={labelCls}>First lane<input inputMode="numeric" className={inputCls} value={f.laneFrom} onChange={(e) => set({ laneFrom: digits(e.target.value) })} /></label>
          <label className={labelCls}>Last lane<input inputMode="numeric" className={inputCls} value={f.laneTo} onChange={(e) => set({ laneTo: digits(e.target.value) })} /></label>
        </div>
        <div>
          <label className={labelCls}>Add a date<input type="date" min={data.today} className={`${inputCls} sm:max-w-xs`} value="" onChange={(e) => { const v = e.target.value; if (v && v >= data.today && !dates.includes(v)) setDates([...dates, v].sort()); }} /></label>
          {dates.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{dates.map((d) => <button key={d} type="button" aria-label={`Remove ${dateLabel(d)}`} onClick={() => setDates(dates.filter((x) => x !== d))} className={chip(true)}>{dateLabel(d)} ×</button>)}</div>}
        </div>
        <div>
          <label className={labelCls}>Swimmers<input className={inputCls} value={q} placeholder="Search by name" onChange={(e) => setQ(e.target.value)} /></label>
          <div className="mt-2 max-h-60 overflow-y-auto rounded-lg border border-slate-200">
            {people.length === 0 && <p className="p-3 text-sm text-slate-500">No approved swimmers match.</p>}
            {people.map((s) => <label key={s.id} className="flex min-h-11 cursor-pointer items-center gap-3 border-b border-slate-100 px-3 text-sm last:border-0"><input type="checkbox" className="h-5 w-5 accent-[#0284C7]" checked={ids.includes(s.id)} onChange={(e) => setIds(e.target.checked ? [...ids, s.id] : ids.filter((x) => x !== s.id))} />{s.name}</label>)}
          </div>
        </div>
        {data.canSetPrice && <label className={`${labelCls} sm:max-w-xs`}>Price per swimmer per session (KES)<input inputMode="numeric" className={inputCls} value={f.rate} placeholder={standard ? String(standard) : 'Not set in Settings'} onChange={(e) => set({ rate: digits(e.target.value) })} /></label>}
        {!data.canSetPrice && <p className="text-sm text-slate-600">{standard ? `${kes(standard)} per swimmer per session.` : 'No price is set for this yet. Ask an admin to set it in Settings.'}</p>}
        <button type="submit" disabled={busy || dates.length === 0 || ids.length === 0 || (rate === 0 && !data.canSetPrice)} className={`${primary} w-full sm:w-auto`}>{busy ? 'Saving…' : dates.length === 0 ? 'Add a date' : ids.length === 0 ? 'Choose swimmers' : `Schedule, ${total === 0 ? 'free' : kes(total)}`}</button>
      </form>
      <section className="space-y-3">
        <h2 className="font-display text-lg font-bold text-[#0B1F3A]">Coming up</h2>
        {data.sessions.length === 0 && <p className={`${card} text-sm text-slate-600`}>None scheduled.</p>}
        {data.sessions.map((s) => (
          <article key={s.id} className={`${card} flex flex-wrap items-center justify-between gap-3`}>
            <div className="min-w-0"><h3 className="text-sm font-bold text-[#0B1F3A]">{s.title}</h3><p className="text-sm text-slate-600">{dateLabel(s.date)}, {clock12(s.startTime)} to {clock12(s.endTime)}, {s.branchName}</p><p className="text-xs text-slate-500">{s.coachName ? `${s.coachName}: ` : ''}{s.swimmers.join(', ')}</p></div>
            <button type="button" disabled={busy} className={danger} onClick={() => window.confirm('Cancel this session? Its charge is removed and the families are told.') && void send('DELETE', `/api/staff/special-sessions/${s.id}`, undefined, 'Cancelled, and the charge was removed.')}>Cancel</button>
          </article>
        ))}
      </section>
    </div>
  );
}
