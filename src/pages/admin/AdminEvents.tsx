import React, { useState } from 'react';
import { DAY_ORDER, DAY_SHORT } from '../../lib/catalog';
import { EVENT_TYPES, EVENT_TYPE_LABEL, MAX_EVENT_SESSIONS, isVenueEvent } from '../../shared/config';
import { PATHWAY_SQUADS } from '../../shared/pathway';
import { useAuth } from '../../lib/authContext';
import { Flyer, daysText, eventPrice, eventWhen, typeLabel, type PublicEvent } from '../../components/Events';
import { UploadField } from '../../components/UploadField';
import { Notice, Title, card, chip, digits, inputCls, labelCls, primary, secondary, usePage } from '../../components/ui';

interface EventRow extends Omit<PublicEvent, 'sessionsJson'> { sessionsJson: Array<{ name: string; startTime: string; endTime: string; capacity: number }>; registeredCount: number; active: boolean; canEdit: boolean }
interface Data {
  events: EventRow[];
  registrations: Array<{ id: number; eventId: number; swimmerName: string; sessionName: string; datesJson: string[]; paymentStatus: string }>;
  campDefaults: { weeklyFeeKes: number; walkInFeeKes: number; trainingDays: number[] };
  orgWide: boolean; scopeBranchId: number | null;
}
interface Draft {
  id: number | null; eventType: string; title: string; eventDate: string; endDate: string; branchId: number; venue: string; squads: string[]; minAge: string; maxAge: string;
  billable: boolean; feeKes: string; weeklyFeeKes: string; walkInFeeKes: string; trainingDays: number[]; sessions: Array<{ startTime: string; endTime: string; capacity: string }>;
  transportNotes: string; description: string; flyerUrl: string; registered: boolean;
}
const ALL_SQUADS = 'All squads';
const SESSION_START = [{ startTime: '09:00', endTime: '11:00' }, { startTime: '11:00', endTime: '13:00' }, { startTime: '14:00', endTime: '16:00' }];

function blank(d: Data, branchId: number): Draft {
  return {
    id: null, eventType: d.orgWide ? 'gala' : 'camp', title: '', eventDate: '', endDate: '', branchId: d.scopeBranchId ?? branchId, venue: '', squads: [], minAge: '5', maxAge: '18', billable: true, feeKes: '',
    weeklyFeeKes: String(d.campDefaults.weeklyFeeKes), walkInFeeKes: String(d.campDefaults.walkInFeeKes), trainingDays: d.campDefaults.trainingDays, sessions: [{ ...SESSION_START[0]!, capacity: '20' }],
    transportNotes: '', description: '', flyerUrl: '', registered: false,
  };
}
function fromRow(e: EventRow, d: Data, branchId: number): Draft {
  const b = blank(d, branchId);
  return {
    ...b, id: e.id, eventType: e.eventType, title: e.title, eventDate: e.eventDate, endDate: e.endDate ?? '', branchId: e.branchId ?? b.branchId, venue: e.venue,
    squads: /^all/i.test(e.eligibleProgrammes) ? [] : PATHWAY_SQUADS.filter((s) => e.eligibleProgrammes.includes(s.programmeName)).map((s) => s.programmeName),
    minAge: String(e.minAge), maxAge: String(e.maxAge), billable: e.feeKes > 0, feeKes: e.feeKes ? String(e.feeKes) : '', weeklyFeeKes: String(e.weeklyFeeKes ?? b.weeklyFeeKes), walkInFeeKes: String(e.walkInFeeKes ?? b.walkInFeeKes),
    trainingDays: e.trainingDays.length ? e.trainingDays : b.trainingDays, sessions: e.sessionsJson.length ? e.sessionsJson.map((s) => ({ startTime: s.startTime, endTime: s.endTime, capacity: String(s.capacity) })) : b.sessions,
    transportNotes: e.transportNotes, description: e.description, flyerUrl: e.flyerUrl, registered: e.registeredCount > 0,
  };
}
function toBody(d: Draft) {
  return {
    eventType: d.eventType, title: d.title, eventDate: d.eventDate, endDate: d.endDate || null, branchId: isVenueEvent(d.eventType) ? d.branchId : null, venue: d.venue,
    eligibleProgrammes: d.squads.length === 0 || d.squads.length === PATHWAY_SQUADS.length ? ALL_SQUADS : d.squads.join(', '), minAge: Number(d.minAge), maxAge: Number(d.maxAge),
    feeKes: d.billable ? Number(d.feeKes) : 0, weeklyFeeKes: Number(d.weeklyFeeKes), walkInFeeKes: Number(d.walkInFeeKes), trainingDays: d.trainingDays,
    sessionsJson: d.sessions.map((s) => ({ ...s, capacity: Number(s.capacity) })), transportNotes: d.transportNotes, description: d.description, flyerUrl: d.flyerUrl,
  };
}

const EventForm: React.FC<{ d: Draft; set: (p: Partial<Draft>) => void; orgWide: boolean; branches: Array<{ id: number; name: string }>; busy: boolean; onCancel: () => void; onSubmit: () => void }> = ({ d, set, orgWide, branches, busy, onCancel, onSubmit }) => {
  const atVenue = isVenueEvent(d.eventType);
  const camp = d.eventType === 'camp';
  const setSession = (i: number, p: object) => set({ sessions: d.sessions.map((s, k) => (k === i ? { ...s, ...p } : s)) });
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(); }} className="space-y-4 rounded-2xl border border-[#0284C7] bg-white p-4 sm:p-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className={labelCls}>Type<select className={inputCls} value={d.eventType} disabled={d.registered} onChange={(e) => set({ eventType: e.target.value })}>{EVENT_TYPES.filter((t) => orgWide || isVenueEvent(t)).map((t) => <option key={t} value={t}>{EVENT_TYPE_LABEL[t]}</option>)}</select></label>
        <label className={`${labelCls} sm:col-span-1 lg:col-span-3`}>Title<input required className={inputCls} value={d.title} onChange={(e) => set({ title: e.target.value })} /></label>
        <label className={labelCls}>First day<input type="date" required className={inputCls} value={d.eventDate} onChange={(e) => set({ eventDate: e.target.value, endDate: d.endDate && d.endDate < e.target.value ? e.target.value : d.endDate })} /></label>
        <label className={labelCls}>Last day<input type="date" min={d.eventDate} className={inputCls} value={d.endDate} onChange={(e) => set({ endDate: e.target.value })} /><span className="font-normal text-slate-500">Leave empty for one day</span></label>
        {atVenue && <label className={labelCls}>Branch<select className={inputCls} value={d.branchId} disabled={!orgWide || d.registered} onChange={(e) => set({ branchId: Number(e.target.value) })}>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
        {atVenue && <label className={labelCls}>Venue<input className={inputCls} value={d.venue} placeholder="The branch pool, if empty" onChange={(e) => set({ venue: e.target.value })} /></label>}
      </div>
      {atVenue && (
        <>
          <fieldset><legend className={labelCls}>Training days</legend><div className="mt-1 grid grid-cols-4 gap-2 sm:grid-cols-7">{DAY_ORDER.map((x) => <button key={x} type="button" aria-pressed={d.trainingDays.includes(x)} className={chip(d.trainingDays.includes(x))} onClick={() => set({ trainingDays: d.trainingDays.includes(x) ? d.trainingDays.filter((y) => y !== x) : [...d.trainingDays, x] })}>{DAY_SHORT[x]}</button>)}</div></fieldset>
          <fieldset className="space-y-2">
            <legend className={labelCls}>Sessions each day, with their own times and places</legend>
            {d.sessions.map((s, i) => (
              <div key={i} className="grid grid-cols-3 items-end gap-2 rounded-xl bg-slate-50 p-3 sm:grid-cols-[6rem_1fr_1fr_1fr_auto]">
                <span className="col-span-2 text-sm font-bold text-[#0B1F3A] sm:col-span-1 sm:pb-3">Session {i + 1}</span>
                {i > 0 && i === d.sessions.length - 1 ? <button type="button" className="min-h-11 text-sm font-semibold text-red-700 sm:order-last" onClick={() => set({ sessions: d.sessions.slice(0, -1) })}>Remove</button> : <span className="sm:order-last" />}
                <label className={labelCls}>Starts<input type="time" required className={inputCls} value={s.startTime} onChange={(e) => setSession(i, { startTime: e.target.value })} /></label>
                <label className={labelCls}>Ends<input type="time" required className={inputCls} value={s.endTime} onChange={(e) => setSession(i, { endTime: e.target.value })} /></label>
                <label className={labelCls}>Places<input inputMode="numeric" required className={inputCls} value={s.capacity} onChange={(e) => setSession(i, { capacity: digits(e.target.value) })} /></label>
              </div>
            ))}
            {d.sessions.length < MAX_EVENT_SESSIONS && <button type="button" className={secondary} onClick={() => set({ sessions: [...d.sessions, { ...SESSION_START[d.sessions.length]!, capacity: d.sessions[0]!.capacity }] })}>Add session {d.sessions.length + 1}</button>}
          </fieldset>
        </>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {camp ? (
          <><label className={labelCls}>Price per week (KES)<input inputMode="numeric" required className={inputCls} value={d.weeklyFeeKes} onChange={(e) => set({ weeklyFeeKes: digits(e.target.value) })} /></label>
            <label className={labelCls}>Walk-in price per session (KES)<input inputMode="numeric" required className={inputCls} value={d.walkInFeeKes} onChange={(e) => set({ walkInFeeKes: digits(e.target.value) })} /></label></>
        ) : (
          <><label className={labelCls}>Billable<select className={inputCls} value={d.billable ? 'yes' : 'no'} onChange={(e) => set({ billable: e.target.value === 'yes' })}><option value="yes">Yes, charge a fee</option><option value="no">No, it is free</option></select></label>
            {d.billable && <label className={labelCls}>Fee per swimmer (KES)<input inputMode="numeric" required className={inputCls} value={d.feeKes} onChange={(e) => set({ feeKes: digits(e.target.value) })} /></label>}</>
        )}
        <div className="grid grid-cols-2 gap-2"><label className={labelCls}>Youngest age<input inputMode="numeric" className={inputCls} value={d.minAge} onChange={(e) => set({ minAge: digits(e.target.value) })} /></label><label className={labelCls}>Oldest age<input inputMode="numeric" className={inputCls} value={d.maxAge} onChange={(e) => set({ maxAge: digits(e.target.value) })} /></label></div>
      </div>
      <fieldset><legend className={labelCls}>Open to {d.squads.length === 0 ? '(none picked means every squad)' : ''}</legend><div className="mt-1 flex flex-wrap gap-2">{PATHWAY_SQUADS.map((s) => <button key={s.key} type="button" aria-pressed={d.squads.includes(s.programmeName)} className={chip(d.squads.includes(s.programmeName))} onClick={() => set({ squads: d.squads.includes(s.programmeName) ? d.squads.filter((x) => x !== s.programmeName) : [...d.squads, s.programmeName] })}>{s.tag}</button>)}</div></fieldset>
      <UploadField label="Flyer" pdf value={d.flyerUrl} onChange={(flyerUrl) => set({ flyerUrl })} />
      <label className={labelCls}>Details for families<textarea rows={3} className={inputCls} value={d.description} placeholder={atVenue ? '' : 'Say where it takes place'} onChange={(e) => set({ description: e.target.value })} /></label>
      <label className={labelCls}>Transport notes (optional)<input className={inputCls} value={d.transportNotes} onChange={(e) => set({ transportNotes: e.target.value })} /></label>
      <div className="flex gap-2"><button type="button" className={secondary} onClick={onCancel}>Cancel</button><button type="submit" disabled={busy} className={`${primary} flex-1 sm:flex-none`}>{busy ? 'Saving…' : d.id ? 'Save changes' : 'Publish'}</button></div>
    </form>
  );
};

export default function AdminEvents() {
  const { session, selectedBranchId } = useAuth();
  const { data, msg, setMsg, busy, send } = usePage<Data>('/api/admin/events');
  const [draft, setDraft] = useState<Draft | null>(null);
  if (!data) return <><Notice msg={msg} /><div className="h-48 animate-pulse rounded-2xl bg-slate-200" /></>;
  const branches = session?.branches ?? [];
  const home = selectedBranchId || branches[0]?.id || 1;
  const open = (d: Draft) => { setMsg(null); setDraft(d); };
  const save = async () => {
    if (!draft) return;
    const ok = await send(draft.id ? 'PATCH' : 'POST', draft.id ? `/api/admin/events/${draft.id}` : '/api/admin/events', toBody(draft), draft.id ? 'Saved. Families see the change.' : 'Published. Families can see it and register.');
    if (ok) setDraft(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const form = draft && <EventForm d={draft} set={(p) => setDraft({ ...draft, ...p })} orgWide={data.orgWide} branches={branches} busy={busy} onCancel={() => setDraft(null)} onSubmit={() => void save()} />;
  const row = (e: EventRow) => {
    if (draft?.id === e.id) return <div key={e.id} className="md:col-span-2">{form}</div>;
    const regs = data.registrations.filter((r) => r.eventId === e.id);
    return (
      <article key={e.id} className={`${card} space-y-2 self-start ${e.active ? '' : 'opacity-70'}`}>
        <p className="text-xs font-semibold text-[#0284C7]">{typeLabel(e.eventType)}</p>
        <h2 className="font-display text-lg font-bold text-[#0B1F3A]">{e.title}</h2>
        <p className="text-sm text-slate-700">{eventWhen(e)}{e.trainingDays.length ? `, ${daysText(e.trainingDays)}` : ''}{e.venue ? `, ${e.venue}` : ''}</p>
        <p className="text-sm font-bold text-[#0B1F3A]">{eventPrice(e)}</p>
        {e.sessionsJson.map((s) => <p key={s.name} className="text-xs text-slate-600">{s.name}, {s.startTime} to {s.endTime}, {s.capacity} places a day, {regs.filter((r) => r.sessionName === s.name).length} registered</p>)}
        <Flyer url={e.flyerUrl} title={e.title} />
        <details className="text-sm"><summary className="min-h-11 cursor-pointer py-2.5 font-semibold text-slate-700">{e.registeredCount} registered</summary>
          <ul className="divide-y divide-slate-100">{regs.map((r) => <li key={r.id} className="flex justify-between gap-3 py-2 text-sm"><span>{r.swimmerName}<span className="block text-xs text-slate-500">{[r.sessionName, r.datesJson.length ? `${r.datesJson.length} day${r.datesJson.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ')}</span></span><span className="text-xs font-semibold text-slate-600">{r.paymentStatus}</span></li>)}</ul></details>
        {e.canEdit && (
          <div className="flex gap-5 text-sm font-semibold [&>button]:min-h-11">
            {e.active && <button type="button" className="text-[#0284C7]" onClick={() => open(fromRow(e, data, home))}>Edit</button>}
            {e.active ? <button type="button" disabled={busy} className="text-red-700" onClick={() => window.confirm(`Remove "${e.title}"? Families no longer see it. Registrations and charges are kept.`) && void send('PATCH', `/api/admin/events/${e.id}`, { active: false }, 'Removed from the family pages.')}>Remove</button>
              : <button type="button" disabled={busy} className="text-[#0284C7]" onClick={() => void send('PATCH', `/api/admin/events/${e.id}`, { active: true }, 'Back on the family pages.')}>Restore</button>}
          </div>
        )}
      </article>
    );
  };
  const live = data.events.filter((e) => e.active);
  const removed = data.events.filter((e) => !e.active);
  return (
    <div className="space-y-5">
      <Title title="Events" text={data.orgWide ? 'Galas, camps, clinics and trips. Families see an event as soon as you publish it.' : 'Camps and clinics at your venue. Galas and trips are for all branches, so a General Manager or Owner adds them.'}>
        {!draft && <button type="button" className={primary} onClick={() => open(blank(data, home))}>Add event</button>}
      </Title>
      <Notice msg={msg} />
      {draft && draft.id === null && form}
      {live.length === 0 && !draft && <p className={`${card} text-sm text-slate-600`}>No events yet.</p>}
      <div className="grid gap-4 md:grid-cols-2">{live.map(row)}</div>
      {removed.length > 0 && <><h2 className="text-sm font-bold text-slate-600">Removed</h2><div className="grid gap-4 md:grid-cols-2">{removed.map(row)}</div></>}
    </div>
  );
}
