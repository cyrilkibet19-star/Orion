import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { authFetch } from '../../lib/firebase';
import { useAuth } from '../../lib/authContext';
import { EVENT_TYPES } from '../../shared/config';
import { PATHWAY_SQUADS } from '../../shared/pathway';

interface EventRow {
  id: number;
  branchId: number;
  title: string;
  eventType: string;
  eventDate: string;
  venue: string;
  eligibleProgrammes: string;
  minAge: number;
  maxAge: number;
  feeKes: number;
  transportNotes: string;
  description: string;
  capacity: number;
  registeredCount: number;
  active: boolean;
}
interface AdminEventsData {
  events: EventRow[];
  registrations: Array<{ id: number; eventId: number; swimmerName: string; paymentStatus: string }>;
}
interface Draft {
  branchId: number;
  title: string;
  eventType: string;
  eventDate: string;
  venue: string;
  squads: string[]; // empty = all squads
  minAge: string;
  maxAge: string;
  feeKes: string;
  capacity: string;
  transportNotes: string;
  description: string;
}

const ALL_SQUADS = 'All squads';
const inputCls = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm';
const labelCls = 'block text-xs font-medium text-slate-700';

function blank(branchId: number): Draft {
  return { branchId, title: '', eventType: 'gala', eventDate: '', venue: '', squads: [], minAge: '5', maxAge: '18', feeKes: '', capacity: '40', transportNotes: '', description: '' };
}
function fromRow(e: EventRow): Draft {
  const squads = e.eligibleProgrammes === ALL_SQUADS || /^all/i.test(e.eligibleProgrammes)
    ? []
    : PATHWAY_SQUADS.filter((s) => e.eligibleProgrammes.includes(s.programmeName)).map((s) => s.programmeName);
  return {
    branchId: e.branchId, title: e.title, eventType: e.eventType, eventDate: e.eventDate, venue: e.venue, squads,
    minAge: String(e.minAge), maxAge: String(e.maxAge), feeKes: String(e.feeKes), capacity: String(e.capacity),
    transportNotes: e.transportNotes, description: e.description,
  };
}
function toBody(d: Draft) {
  return {
    branchId: d.branchId, title: d.title, eventType: d.eventType, eventDate: d.eventDate, venue: d.venue,
    eligibleProgrammes: d.squads.length === 0 || d.squads.length === PATHWAY_SQUADS.length ? ALL_SQUADS : d.squads.join(', '),
    minAge: Number(d.minAge), maxAge: Number(d.maxAge), feeKes: Number(d.feeKes), capacity: Number(d.capacity),
    transportNotes: d.transportNotes, description: d.description,
  };
}

function EventForm({ draft, setDraft, venues, lockVenue }: {
  draft: Draft; setDraft: (d: Draft) => void; venues: Array<{ id: number; name: string }>; lockVenue: boolean;
}) {
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft({ ...draft, [k]: v });
  return (
    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
      <div className="sm:col-span-2">
        <label className={labelCls}>Title</label>
        <input value={draft.title} onChange={(e) => set('title', e.target.value)} className={inputCls} placeholder="e.g. Nairobi Invitational Gala" />
      </div>
      <div>
        <label className={labelCls}>Type</label>
        <select value={draft.eventType} onChange={(e) => set('eventType', e.target.value)} className={inputCls}>
          {EVENT_TYPES.map((t) => <option key={t} value={t}>{t[0]!.toUpperCase() + t.slice(1)}</option>)}
        </select>
      </div>
      <div>
        <label className={labelCls}>Date</label>
        <input type="date" value={draft.eventDate} onChange={(e) => set('eventDate', e.target.value)} className={inputCls} />
      </div>
      <div>
        <label className={labelCls}>Organising venue (branch)</label>
        <select value={draft.branchId} disabled={lockVenue} onChange={(e) => set('branchId', Number(e.target.value))} className={inputCls}>
          {venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
      </div>
      <div>
        <label className={labelCls}>Where it takes place</label>
        <input value={draft.venue} onChange={(e) => set('venue', e.target.value)} className={inputCls} placeholder="e.g. Kasarani Aquatic Complex" />
      </div>
      <div>
        <label className={labelCls}>Fee (KES, 0 = free)</label>
        <input inputMode="numeric" value={draft.feeKes} onChange={(e) => set('feeKes', e.target.value.replace(/\D/g, ''))} className={inputCls + ' font-mono-num'} />
      </div>
      <div>
        <label className={labelCls}>Capacity</label>
        <input inputMode="numeric" value={draft.capacity} onChange={(e) => set('capacity', e.target.value.replace(/\D/g, ''))} className={inputCls + ' font-mono-num'} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelCls}>Min age</label>
          <input inputMode="numeric" value={draft.minAge} onChange={(e) => set('minAge', e.target.value.replace(/\D/g, ''))} className={inputCls + ' font-mono-num'} />
        </div>
        <div>
          <label className={labelCls}>Max age</label>
          <input inputMode="numeric" value={draft.maxAge} onChange={(e) => set('maxAge', e.target.value.replace(/\D/g, ''))} className={inputCls + ' font-mono-num'} />
        </div>
      </div>
      <div className="sm:col-span-2 lg:col-span-3">
        <div className={labelCls}>Open to</div>
        <div className="mt-1.5 flex flex-wrap gap-2">
          {PATHWAY_SQUADS.map((s) => {
            const on = draft.squads.includes(s.programmeName);
            return (
              <button key={s.key} type="button" aria-pressed={on}
                onClick={() => set('squads', on ? draft.squads.filter((x) => x !== s.programmeName) : [...draft.squads, s.programmeName])}
                className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${on ? 'border-[#0284C7] bg-sky-50 text-[#0284C7]' : 'border-slate-300 text-slate-600'}`}>
                {s.tag}
              </button>
            );
          })}
          <span className="self-center text-xs text-slate-500">{draft.squads.length === 0 ? 'None picked = all squads' : ''}</span>
        </div>
      </div>
      <div className="sm:col-span-2 lg:col-span-3">
        <label className={labelCls}>Description (optional, shown on the event card)</label>
        <textarea rows={2} value={draft.description} onChange={(e) => set('description', e.target.value)} className={inputCls} />
      </div>
      <div className="sm:col-span-2 lg:col-span-3">
        <label className={labelCls}>Transport &amp; logistics notes (optional)</label>
        <input value={draft.transportNotes} onChange={(e) => set('transportNotes', e.target.value)} className={inputCls} />
      </div>
    </div>
  );
}

export default function AdminEvents() {
  const { selectedBranchId } = useAuth();
  const [data, setData] = useState<AdminEventsData | null>(null);
  const [venues, setVenues] = useState<Array<{ id: number; name: string }>>([]);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<Draft>(blank(1));
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [res, cat] = await Promise.all([authFetch('/api/admin/events'), fetch('/api/public/catalog').then((r) => r.json())]);
    const d = await res.json();
    if (res.ok) setData(d);
    const vs = (cat.branches ?? []).map((b: { id: number; name: string }) => ({ id: b.id, name: b.name }));
    setVenues(vs);
    setDraft((p) => (vs.some((v: { id: number }) => v.id === p.branchId) ? p : { ...p, branchId: selectedBranchId ?? vs[0]?.id ?? 1 }));
  }, [selectedBranchId]);
  useEffect(() => { load().catch(() => {}); }, [load]);

  const send = async (url: string, method: 'POST' | 'PATCH', body: unknown): Promise<boolean> => {
    setBusy(true); setError(null);
    try {
      const res = await authFetch(url, { method, body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setError(d.error || 'Could not save.'); return false; }
      await load();
      return true;
    } finally { setBusy(false); }
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await send('/api/admin/events', 'POST', toBody(draft))) { setAdding(false); setDraft(blank(draft.branchId)); }
  };
  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editingId !== null && editDraft && (await send(`/api/admin/events/${editingId}`, 'PATCH', toBody(editDraft)))) {
      setEditingId(null); setEditDraft(null);
    }
  };

  const [live, removed] = useMemo(() => {
    const ev = data?.events ?? [];
    return [ev.filter((x) => x.active), ev.filter((x) => !x.active)];
  }, [data]);
  const lockVenue = venues.length <= 1;

  const card = (ev: EventRow, isRemoved: boolean) => {
    const regs = (data?.registrations ?? []).filter((r) => r.eventId === ev.id);
    if (editingId === ev.id && editDraft) {
      return (
        <form key={ev.id} onSubmit={saveEdit} className="md:col-span-2 rounded-2xl border border-[#0284C7] bg-white p-5 space-y-4">
          <EventForm draft={editDraft} setDraft={setEditDraft} venues={venues} lockVenue={lockVenue || ev.registeredCount > 0} />
          <div className="flex gap-2">
            <button disabled={busy} className="rounded-lg bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">Save changes</button>
            <button type="button" onClick={() => { setEditingId(null); setEditDraft(null); setError(null); }} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700">Cancel</button>
          </div>
        </form>
      );
    }
    return (
      <div key={ev.id} className={`rounded-2xl border bg-white p-5 space-y-2 ${isRemoved ? 'border-slate-200 opacity-70' : 'border-slate-200'}`}>
        <div className="flex items-center justify-between text-xs text-slate-500 gap-3">
          <span>{ev.eventType.toUpperCase()} · {ev.eventDate} · {ev.venue}</span>
          <span className="font-mono-num font-semibold text-[#0284C7] whitespace-nowrap">{ev.feeKes === 0 ? 'Free' : `KES ${ev.feeKes.toLocaleString()}`}</span>
        </div>
        <h2 className="font-display text-lg font-bold text-[#0B1F3A]">{ev.title}</h2>
        <div className="text-xs text-slate-600">
          Ages {ev.minAge}–{ev.maxAge} · {ev.eligibleProgrammes} · Registered {ev.registeredCount} / {ev.capacity}
          {regs.length > 0 && ` (${regs.map((r) => r.swimmerName).join(', ')})`}
        </div>
        <div className="flex gap-3 pt-2 text-xs font-semibold">
          {!isRemoved && <button type="button" onClick={() => { setEditingId(ev.id); setEditDraft(fromRow(ev)); setError(null); }} className="text-[#0284C7] hover:underline">Edit</button>}
          {isRemoved
            ? <button type="button" disabled={busy} onClick={() => send(`/api/admin/events/${ev.id}`, 'PATCH', { active: true })} className="text-[#0284C7] hover:underline">Restore</button>
            : <button type="button" disabled={busy} onClick={() => { if (window.confirm(`Remove "${ev.title}"? It disappears for visitors and parents. Existing registrations and invoices are kept.`)) void send(`/api/admin/events/${ev.id}`, 'PATCH', { active: false }); }} className="text-red-600 hover:underline">Remove</button>}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">Events, Galas &amp; Camps</h1>
          <p className="mt-1 text-sm text-slate-600">
            Nothing is shown to visitors or parents until you add it here. Every detail on the card is yours to set, edit or remove.
          </p>
        </div>
        {!adding && (
          <button type="button" onClick={() => { setAdding(true); setError(null); }} className="rounded-lg bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white">
            Add event
          </button>
        )}
      </div>

      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      {adding && (
        <form onSubmit={create} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
          <EventForm draft={draft} setDraft={setDraft} venues={venues} lockVenue={lockVenue} />
          <div className="flex gap-2">
            <button disabled={busy} className="rounded-lg bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">Publish event</button>
            <button type="button" onClick={() => { setAdding(false); setError(null); }} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700">Cancel</button>
          </div>
        </form>
      )}

      {live.length === 0 && !adding && (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-sm text-slate-600">
          No events yet. Use <span className="font-semibold">Add event</span> to publish your first gala, camp or clinic.
        </div>
      )}
      <div className="grid md:grid-cols-2 gap-4">{live.map((e) => card(e, false))}</div>

      {removed.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Removed</h2>
          <div className="grid md:grid-cols-2 gap-4">{removed.map((e) => card(e, true))}</div>
        </div>
      )}
    </div>
  );
}
