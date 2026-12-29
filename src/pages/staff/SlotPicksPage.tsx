import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveRefresh } from '../../lib/api';
import { slotTime } from '../../components/TrainingDays';
import { Notice, Title, card, danger, inputCls, labelCls, primary, secondary, usePage } from '../../components/ui';

interface S { id: number; branchId: number; branchName: string; programmeId: number; title: string; dayOfWeek: number; startTime: string; endTime: string; coachName: string; capacity: number; held: number; percent: number }
interface P { bookingId: number; slotId: number; awaiting: boolean; swimmerId: number; swimmerName: string; accountId: number; guardianName: string }
interface Data { slots: S[]; picks: P[]; issues: Array<{ accountId: number; swimmerName: string; issue: string }> }

export default function SlotPicksPage() {
  const { data, msg, busy, load, send } = usePage<Data>('/api/staff/slot-picks');
  const [sel, setSel] = useState<number[]>([]);
  const [all, setAll] = useState(false);
  const [moving, setMoving] = useState(false);
  const [toId, setTo] = useState(0);
  const [note, setNote] = useState('');
  useLiveRefresh(() => { if (sel.length === 0) void load(); });
  const chosen = useMemo(() => (data?.picks ?? []).filter((p) => sel.includes(p.bookingId)), [data, sel]);
  if (!data) return <><Notice msg={msg} /><div className="h-48 animate-pulse rounded-2xl bg-slate-200" /></>;
  const awaiting = data.picks.filter((p) => p.awaiting);
  const act = async (action: 'confirm' | 'move' | 'decline', text: string) => {
    if (await send('POST', '/api/staff/slot-picks', { action, bookingIds: sel, toSlotId: toId || undefined, note }, text)) { setSel([]); setMoving(false); setNote(''); setTo(0); }
  };
  const branch = chosen.length ? data.slots.find((s) => s.id === chosen[0]!.slotId)?.branchId : undefined;
  const targets = data.slots.filter((s) => s.branchId === branch && !chosen.some((p) => p.slotId === s.id));
  const groups = data.slots.map((s) => ({ s, people: data.picks.filter((p) => p.slotId === s.id && (all || p.awaiting)) })).filter((g) => all || g.people.length > 0);

  return (
    <div className="space-y-5 pb-40">
      <Title title="Slot picks" text="Confirm the days families picked, or move swimmers to balance the sessions. Families are told about every change.">
        {awaiting.length > 0 && <button type="button" className={secondary} onClick={() => setSel(awaiting.map((p) => p.bookingId))}>Select all {awaiting.length} waiting</button>}
      </Title>
      <Notice msg={msg} />
      {data.issues.length > 0 && (
        <details className="rounded-2xl border border-amber-300 bg-amber-50 p-4">
          <summary className="min-h-11 cursor-pointer py-2 text-sm font-bold text-amber-950">{data.issues.length} to check: days and payment do not match</summary>
          <ul className="divide-y divide-amber-200 text-sm">{data.issues.map((x, i) => <li key={i}><Link to={`/admin/clients/${x.accountId}`} className="block py-2.5"><span className="font-semibold text-[#0B1F3A]">{x.swimmerName}</span> <span className="text-amber-950">{x.issue}</span></Link></li>)}</ul>
        </details>
      )}
      <label className="flex min-h-11 items-center gap-3 text-sm text-slate-700"><input type="checkbox" className="h-5 w-5 accent-[#0284C7]" checked={all} onChange={(e) => { setAll(e.target.checked); setSel([]); }} />Show every session and confirmed swimmers</label>
      {groups.length === 0 && <p className={`${card} text-sm text-slate-600`}>Nothing is waiting to be confirmed.</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        {groups.map(({ s, people }) => (
          <section key={s.id} className={card}>
            <h2 className="text-sm font-bold text-[#0B1F3A]">{slotTime(s)}</h2>
            <p className="text-xs text-slate-500">{s.title}, {s.branchName}{s.coachName ? `, ${s.coachName}` : ''}</p>
            <div className="mt-2 flex items-center gap-3"><div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100"><div className={`h-full ${s.percent >= 100 ? 'bg-rose-500' : s.percent >= 90 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${Math.min(100, s.percent)}%` }} /></div><span className="font-mono-num text-xs font-semibold text-slate-700">{s.held}/{s.capacity} ({s.percent}%)</span></div>
            <ul className="mt-2 divide-y divide-slate-100">
              {people.length === 0 && <li className="py-3 text-sm text-slate-500">Nobody yet.</li>}
              {people.map((p) => (
                <li key={p.bookingId}><label className="flex min-h-12 cursor-pointer items-center gap-3 text-sm">
                  <input type="checkbox" className="h-5 w-5 accent-[#0284C7]" checked={sel.includes(p.bookingId)} onChange={(e) => setSel(e.target.checked ? [...sel, p.bookingId] : sel.filter((x) => x !== p.bookingId))} />
                  <span className="min-w-0 flex-1"><span className="font-semibold text-[#0B1F3A]">{p.swimmerName}</span> <span className="text-xs text-slate-500">{p.guardianName}</span></span>
                  {p.awaiting && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">Waiting</span>}
                </label></li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {sel.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl">
          <div className="mx-auto max-w-3xl space-y-3">
            {moving && (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className={labelCls}>Move to<select className={inputCls} value={toId} onChange={(e) => setTo(Number(e.target.value))}><option value={0}>Choose a session…</option>{targets.map((s) => <option key={s.id} value={s.id} disabled={s.held + sel.length > s.capacity}>{slotTime(s)}, {s.title} ({s.held}/{s.capacity})</option>)}</select></label>
                <label className={labelCls}>Message to the family (optional)<input className={inputCls} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></label>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-auto text-sm font-bold text-[#0B1F3A]">{sel.length} selected</span>
              {!moving && <><button type="button" disabled={busy} className={danger} onClick={() => window.confirm('Decline these picks? The families are asked to pick again at no extra cost.') && void act('decline', 'Declined. The families were asked to pick again.')}>Decline</button>
                <button type="button" className={secondary} onClick={() => setMoving(true)}>Move</button>
                <button type="button" disabled={busy || !chosen.some((p) => p.awaiting)} className={primary} onClick={() => void act('confirm', 'Confirmed. The families can see it.')}>Confirm</button></>}
              {moving && <><button type="button" className={secondary} onClick={() => setMoving(false)}>Back</button><button type="button" disabled={busy || !toId} className={primary} onClick={() => void act('move', 'Moved. The families were told.')}>Move swimmers</button></>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
