import { useLiveRefresh } from '../lib/api';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Ban,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  List,
  Plus,
  Sun,
  Tent,
  Trophy,
  Users,
  Waves,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase';
import { CALENDAR_KINDS, HAND_KINDS, KIND_STYLES, type CalendarKind, type FeedItem } from '../shared/calendar';
import { addDays, dayOfWeekOf, todayInNairobi } from '../shared/slots';

const ICONS = { waves: Waves, trophy: Trophy, clipboard: ClipboardCheck, tent: Tent, users: Users, sun: Sun, ban: Ban } as const;

interface FeedResponse {
  range: { from: string; to: string };
  today: string;
  items: FeedItem[];
  canEdit: boolean;
  canEditOrgWide: boolean;
  branches: Array<{ id: number; name: string }>;
  scopeBranchId: number | null;
}

function useFeed(from: string, to: string) {
  const [data, setData] = useState<FeedResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch(`/api/calendar?from=${from}&to=${to}`);
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Unable to load the calendar.');
      setData(d);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load the calendar.');
    } finally {
      setLoading(false);
    }
  }, [from, to]);
  useEffect(() => {
    load();
  }, [load]);
  useLiveRefresh(load);
  return { data, error, loading, reload: load };
}

function fmtTime(t: string | null) {
  if (!t) return 'All day';
  const [h, m] = t.split(':').map(Number);
  const hh = (h ?? 0) % 12 === 0 ? 12 : (h ?? 0) % 12;
  return `${hh}:${String(m ?? 0).padStart(2, '0')} ${(h ?? 0) >= 12 ? 'PM' : 'AM'}`;
}
function fmtDay(date: string, opts: Intl.DateTimeFormatOptions) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-KE', { timeZone: 'UTC', ...opts });
}

export const KindBadge: React.FC<{ kind: CalendarKind; cancelled?: boolean }> = ({ kind, cancelled }) => {
  const st = KIND_STYLES[kind];
  const Icon = ICONS[st.icon];
  return (
    <span className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${st.chip} ${cancelled ? 'opacity-60 line-through' : ''}`}>
      <Icon className="h-3 w-3" aria-hidden />
      {cancelled ? 'Cancelled' : st.label}
    </span>
  );
};

const EventRow: React.FC<{ item: FeedItem; showDate?: boolean; onEdit?: (i: FeedItem) => void }> = ({ item, showDate, onEdit }) => {
  const st = KIND_STYLES[item.kind];
  return (
    <li className={`flex gap-3 rounded-xl border bg-white p-3 ${item.mine ? 'border-sky-300 ring-1 ring-sky-200' : 'border-slate-200'}`}>
      <div className={`w-1 shrink-0 rounded-full ${st.dot} ${item.cancelled ? 'opacity-40' : ''}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <KindBadge kind={item.kind} cancelled={item.cancelled} />
          {item.mine && <span className="rounded-md bg-sky-600 px-1.5 py-0.5 text-[11px] font-semibold text-white">Your swimmer</span>}
          {item.source === 'slot' && <span className="text-[11px] text-slate-400">Weekly slot</span>}
        </div>
        <div className={`mt-1 text-sm font-semibold text-[#0B1F3A] ${item.cancelled ? 'line-through opacity-60' : ''}`}>{item.title}</div>
        <div className="mt-0.5 text-xs text-slate-500">
          {showDate && <span className="font-medium text-slate-700">{fmtDay(item.date, { weekday: 'short', day: 'numeric', month: 'short' })} · </span>}
          {item.startTime ? `${fmtTime(item.startTime)} – ${fmtTime(item.endTime)}` : 'All day'}
          {item.venue ? ` · ${item.venue}` : ''}
        </div>
        {item.description && <div className="mt-1 text-xs text-slate-600">{item.description}</div>}
      </div>
      {item.editable && onEdit && (
        <button type="button" onClick={() => onEdit(item)} className="self-start rounded-lg border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50">
          Edit
        </button>
      )}
    </li>
  );
};

/** Compact "what's coming up" list for the top of every dashboard. */
export const CalendarPanel: React.FC<{ fullPath: string; days?: number; title?: string }> = ({ fullPath, days = 14, title = 'Coming up' }) => {
  const today = todayInNairobi();
  const { data, error, loading } = useFeed(today, addDays(today, days));
  const grouped = useMemo(() => {
    const live = (data?.items ?? []).filter((i) => !i.cancelled || i.kind !== 'training');
    const map = new Map<string, FeedItem[]>();
    for (const i of live) map.set(i.date, [...(map.get(i.date) ?? []), i]);
    return Array.from(map.entries()).slice(0, 6);
  }, [data]);
  return (
    <section aria-label="Training and competition calendar" className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-display text-base font-bold text-[#0B1F3A]">
          <CalendarDays className="h-4 w-4 text-[#0284C7]" aria-hidden /> {title}
        </h2>
        <Link to={fullPath} className="text-xs font-semibold text-[#0284C7] hover:underline">Open full calendar</Link>
      </div>
      {loading && !data && <p className="mt-3 text-sm text-slate-500">Loading calendar…</p>}
      {error && <p className="mt-3 text-sm text-rose-700">{error}</p>}
      {data && grouped.length === 0 && <p className="mt-3 text-sm text-slate-500">Nothing scheduled in the next {days} days.</p>}
      <div className="mt-3 space-y-3">
        {grouped.map(([date, items]) => (
          <div key={date} className="flex gap-3">
            <div className={`w-12 shrink-0 rounded-xl py-1.5 text-center ${date === today ? 'bg-[#0B1F3A] text-white' : 'bg-slate-100 text-slate-700'}`}>
              <div className="text-[10px] font-semibold uppercase tracking-wide">{fmtDay(date, { weekday: 'short' })}</div>
              <div className="text-lg font-bold leading-none">{fmtDay(date, { day: 'numeric' })}</div>
            </div>
            <ul className="min-w-0 flex-1 space-y-1.5">
              {items.slice(0, 4).map((i) => (
                <li key={i.key} className="flex items-center gap-2 text-sm">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${KIND_STYLES[i.kind].dot} ${i.cancelled ? 'opacity-40' : ''}`} aria-hidden />
                  <span className={`truncate font-medium text-[#0B1F3A] ${i.cancelled ? 'line-through opacity-60' : ''}`}>{i.title}</span>
                  <span className="shrink-0 text-xs text-slate-500">{i.cancelled ? 'cancelled' : fmtTime(i.startTime)}</span>
                  {i.mine && <span className="shrink-0 rounded bg-sky-100 px-1 text-[10px] font-semibold text-sky-800">yours</span>}
                </li>
              ))}
              {items.length > 4 && <li className="text-xs text-slate-400">+{items.length - 4} more</li>}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
};

interface EditorState {
  id?: number;
  kind: CalendarKind;
  title: string;
  description: string;
  startDate: string;
  endDate: string;
  allDay: boolean;
  startTime: string;
  endTime: string;
  venueNote: string;
  audience: 'everyone' | 'staff';
  branchId: number | null;
  cancelled: boolean;
}

const EventEditor: React.FC<{
  initial: EditorState;
  branches: Array<{ id: number; name: string }>;
  orgWide: boolean;
  onClose: () => void;
  onSaved: () => void;
}> = ({ initial, branches, orgWide, onClose, onSaved }) => {
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof EditorState>(k: K, v: EditorState[K]) => setF((p) => ({ ...p, [k]: v }));

  const save = async (status?: 'cancelled' | 'active') => {
    setBusy(true);
    setErr(null);
    try {
      const body = {
        kind: f.kind,
        title: f.title,
        description: f.description,
        startDate: f.startDate,
        endDate: f.endDate || f.startDate,
        startTime: f.allDay ? null : f.startTime,
        endTime: f.allDay ? null : f.endTime,
        venueNote: f.venueNote,
        audience: f.audience,
        branchId: f.branchId,
        ...(status ? { status } : {}),
      };
      const res = await authFetch(f.id ? `/api/staff/calendar/${f.id}` : '/api/staff/calendar', { method: f.id ? 'PATCH' : 'POST', body: JSON.stringify(body) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not save the event.');
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save the event.');
    } finally {
      setBusy(false);
    }
  };

  const field = 'mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0284C7] focus:outline-none';
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={f.id ? 'Edit calendar event' : 'Add calendar event'}>
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold text-[#0B1F3A]">{f.id ? 'Edit event' : 'Add to calendar'}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
        </div>
        <div className="mt-4 space-y-3">
          <fieldset>
            <legend className="text-xs font-semibold text-slate-600">Type</legend>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {(f.kind === 'competition' ? CALENDAR_KINDS : HAND_KINDS).map((k) => (
                <button key={k} type="button" aria-pressed={f.kind === k} onClick={() => set('kind', k)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${f.kind === k ? `${KIND_STYLES[k].chip} ring-2 ring-offset-1 ring-[#0284C7]` : 'border-slate-200 text-slate-600'}`}>
                  {KIND_STYLES[k].label}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-slate-600">Galas and competitions are added in Events. They show here by themselves.</p>
            {f.kind === 'closure' && <p className="mt-1 text-xs font-semibold text-amber-800">Training on these days is cancelled, and the families are told straight away.</p>}
          </fieldset>
          <label className="block text-xs font-semibold text-slate-600">Title
            <input className={field} value={f.title} maxLength={100} onChange={(e) => set('title', e.target.value)} placeholder="e.g. Parents meeting" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-slate-600">From
              <input type="date" className={field} value={f.startDate} onChange={(e) => setF((p) => ({ ...p, startDate: e.target.value, endDate: p.endDate < e.target.value ? e.target.value : p.endDate }))} />
            </label>
            <label className="block text-xs font-semibold text-slate-600">To
              <input type="date" className={field} value={f.endDate} min={f.startDate} onChange={(e) => set('endDate', e.target.value)} />
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={f.allDay} onChange={(e) => set('allDay', e.target.checked)} /> All-day event
          </label>
          {!f.allDay && (
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs font-semibold text-slate-600">Starts
                <input type="time" className={field} value={f.startTime} onChange={(e) => set('startTime', e.target.value)} />
              </label>
              <label className="block text-xs font-semibold text-slate-600">Ends
                <input type="time" className={field} value={f.endTime} onChange={(e) => set('endTime', e.target.value)} />
              </label>
            </div>
          )}
          <label className="block text-xs font-semibold text-slate-600">Venue
            <select className={field} value={f.branchId ?? 0} disabled={!orgWide || !!f.id} onChange={(e) => set('branchId', Number(e.target.value) || null)}>
              {orgWide && <option value={0}>All venues</option>}
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
          <label className="block text-xs font-semibold text-slate-600">Location detail (optional)
            <input className={field} value={f.venueNote} maxLength={120} onChange={(e) => set('venueNote', e.target.value)} placeholder="e.g. Nyayo Stadium pool, bus leaves 6:30 AM" />
          </label>
          <label className="block text-xs font-semibold text-slate-600">Notes (optional)
            <textarea className={field} rows={3} maxLength={1000} value={f.description} onChange={(e) => set('description', e.target.value)} />
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={f.audience === 'staff'} onChange={(e) => set('audience', e.target.checked ? 'staff' : 'everyone')} /> Staff only (hide from parents)
          </label>
        </div>
        {err && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-2 text-sm text-rose-700">{err}</p>}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          {f.id && (
            <button type="button" disabled={busy} onClick={() => save(f.cancelled ? 'active' : 'cancelled')} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700">
              {f.cancelled ? 'Restore event' : 'Cancel event'}
            </button>
          )}
          <button type="button" disabled={busy || f.title.trim().length < 2} onClick={() => save()} className="rounded-lg bg-[#0284C7] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
};

/** Full calendar: month grid + agenda, filters, and an editor for coaches and admins. */
export default function CalendarBoard() {
  const today = todayInNairobi();
  const [view, setView] = useState<'month' | 'agenda'>('month');
  const [month, setMonth] = useState(`${today.slice(0, 7)}-01`);
  const [selected, setSelected] = useState(today);
  const [kinds, setKinds] = useState<Set<CalendarKind>>(new Set(CALENDAR_KINDS));
  const [venue, setVenue] = useState(0);
  const [editor, setEditor] = useState<EditorState | null>(null);

  const gridStart = useMemo(() => {
    const dow = dayOfWeekOf(month); // 0 = Sunday
    return addDays(month, -((dow + 6) % 7)); // weeks start on Monday
  }, [month]);
  const from = view === 'month' ? gridStart : today;
  const to = view === 'month' ? addDays(gridStart, 41) : addDays(today, 60);
  const { data, error, loading, reload } = useFeed(from, to);

  const items = useMemo(
    () => (data?.items ?? []).filter((i) => kinds.has(i.kind) && (venue === 0 || i.branchId === null || i.branchId === venue)),
    [data, kinds, venue],
  );
  const byDate = useMemo(() => {
    const m = new Map<string, FeedItem[]>();
    for (const i of items) m.set(i.date, [...(m.get(i.date) ?? []), i]);
    return m;
  }, [items]);

  const openNew = (date: string) => {
    const orgWide = !!data?.canEditOrgWide;
    setEditor({
      kind: 'meeting', title: '', description: '', startDate: date, endDate: date, allDay: true,
      startTime: '08:00', endTime: '10:00', venueNote: '', audience: 'everyone',
      branchId: orgWide ? null : (data?.scopeBranchId ?? data?.branches[0]?.id ?? null), cancelled: false,
    });
  };
  const openEdit = (i: FeedItem) =>
    setEditor({
      id: i.id, kind: i.kind, title: i.title, description: i.source === 'slot' ? '' : i.description,
      startDate: i.startDate, endDate: i.endDate, allDay: !i.startTime, startTime: i.startTime ?? '08:00', endTime: i.endTime ?? '10:00',
      venueNote: '', audience: 'everyone', branchId: i.branchId, cancelled: i.cancelled,
    });

  const shiftMonth = (delta: number) => {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(Date.UTC(y!, m! - 1 + delta, 1));
    setMonth(d.toISOString().slice(0, 10));
  };
  const toggleKind = (k: CalendarKind) =>
    setKinds((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next.size === 0 ? new Set(CALENDAR_KINDS) : next;
    });

  const days = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  const selectedItems = byDate.get(selected) ?? [];
  const agendaGroups = useMemo(() => Array.from(byDate.entries()), [byDate]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {view === 'month' && (
            <>
              <button type="button" aria-label="Previous month" onClick={() => shiftMonth(-1)} className="rounded-lg border border-slate-200 bg-white p-2 hover:bg-slate-50"><ChevronLeft className="h-4 w-4" /></button>
              <h1 className="min-w-[10rem] text-center font-display text-lg font-bold text-[#0B1F3A]">{fmtDay(month, { month: 'long', year: 'numeric' })}</h1>
              <button type="button" aria-label="Next month" onClick={() => shiftMonth(1)} className="rounded-lg border border-slate-200 bg-white p-2 hover:bg-slate-50"><ChevronRight className="h-4 w-4" /></button>
              <button type="button" onClick={() => { setMonth(`${today.slice(0, 7)}-01`); setSelected(today); }} className="ml-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700">Today</button>
            </>
          )}
          {view === 'agenda' && <h1 className="font-display text-lg font-bold text-[#0B1F3A]">Next 60 days</h1>}
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5" role="group" aria-label="Calendar view">
            <button type="button" aria-pressed={view === 'month'} onClick={() => setView('month')} className={`flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold ${view === 'month' ? 'bg-[#0B1F3A] text-white' : 'text-slate-600'}`}><CalendarDays className="h-3.5 w-3.5" />Month</button>
            <button type="button" aria-pressed={view === 'agenda'} onClick={() => setView('agenda')} className={`flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold ${view === 'agenda' ? 'bg-[#0B1F3A] text-white' : 'text-slate-600'}`}><List className="h-3.5 w-3.5" />Agenda</button>
          </div>
          {data?.canEdit && (
            <button type="button" onClick={() => openNew(selected)} className="flex items-center gap-1.5 rounded-lg bg-[#0284C7] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0369A1]"><Plus className="h-4 w-4" />Add event</button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by type">
        {CALENDAR_KINDS.map((k) => {
          const st = KIND_STYLES[k];
          const Icon = ICONS[st.icon];
          const on = kinds.has(k);
          return (
            <button key={k} type="button" aria-pressed={on} onClick={() => toggleKind(k)}
              className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${on ? st.chip : 'border-slate-200 bg-white text-slate-400'}`}>
              <Icon className="h-3 w-3" aria-hidden />{st.label}
            </button>
          );
        })}
        {data && data.branches.length > 1 && (
          <select aria-label="Venue" value={venue} onChange={(e) => setVenue(Number(e.target.value))} className="ml-auto rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700">
            <option value={0}>All venues</option>
            {data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        )}
      </div>

      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      {loading && !data && <p className="text-sm text-slate-500">Loading calendar…</p>}

      {view === 'month' && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="py-2">{d}</div>)}
            </div>
            <div className="grid grid-cols-7">
              {days.map((d) => {
                const list = byDate.get(d) ?? [];
                const inMonth = d.slice(0, 7) === month.slice(0, 7);
                const isToday = d === today;
                const isSel = d === selected;
                return (
                  <button key={d} type="button" onClick={() => setSelected(d)} aria-label={`${fmtDay(d, { weekday: 'long', day: 'numeric', month: 'long' })}, ${list.length} events`}
                    className={`flex min-h-[4.5rem] flex-col items-start justify-start border-b border-r border-slate-100 p-1.5 text-left transition sm:min-h-[6.5rem] ${inMonth ? 'bg-white' : 'bg-slate-50/70'} ${isSel ? 'outline outline-2 -outline-offset-2 outline-[#0284C7]' : 'hover:bg-sky-50/50'}`}>
                    <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold ${isToday ? 'bg-[#0B1F3A] text-white' : inMonth ? 'text-slate-800' : 'text-slate-400'}`}>{Number(d.slice(8))}</span>
                    <div className="mt-1 hidden w-full space-y-0.5 sm:block">
                      {list.slice(0, 3).map((i) => (
                        <div key={i.key} className={`truncate rounded border px-1 py-0.5 text-[10.5px] font-medium ${KIND_STYLES[i.kind].chip} ${i.cancelled ? 'line-through opacity-50' : ''}`}>{i.startTime ? `${i.startTime} ` : ''}{i.title}</div>
                      ))}
                      {list.length > 3 && <div className="px-1 text-[10px] font-semibold text-slate-500">+{list.length - 3} more</div>}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-0.5 sm:hidden">
                      {list.slice(0, 4).map((i) => <span key={i.key} className={`h-1.5 w-1.5 rounded-full ${KIND_STYLES[i.kind].dot} ${i.cancelled ? 'opacity-30' : ''}`} />)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
          <aside aria-live="polite" className="space-y-2">
            <h2 className="font-display text-sm font-bold text-[#0B1F3A]">{fmtDay(selected, { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
            {selectedItems.length === 0 && <p className="rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-500">Nothing scheduled.</p>}
            <ul className="space-y-2">{selectedItems.map((i) => <EventRow key={i.key} item={i} onEdit={openEdit} />)}</ul>
          </aside>
        </div>
      )}

      {view === 'agenda' && (
        <div className="space-y-4">
          {agendaGroups.length === 0 && !loading && <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">Nothing scheduled in the next 60 days.</p>}
          {agendaGroups.map(([date, list]) => (
            <section key={date}>
              <h2 className={`mb-1.5 text-xs font-bold uppercase tracking-wide ${date === today ? 'text-[#0284C7]' : 'text-slate-500'}`}>{date === today ? 'Today · ' : ''}{fmtDay(date, { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
              <ul className="space-y-2">{list.map((i) => <EventRow key={i.key} item={i} onEdit={openEdit} />)}</ul>
            </section>
          ))}
        </div>
      )}

      {editor && data && (
        <EventEditor initial={editor} branches={data.branches} orgWide={data.canEditOrgWide} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); reload(); }} />
      )}
    </div>
  );
}
