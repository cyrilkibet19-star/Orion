import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { dateLabel } from '../../shared/billing';
import { DAY_ORDER, DAY_SHORT } from '../../lib/catalog';
import { EVENT_TYPES, EVENT_TYPE_LABEL, MAX_EVENT_SESSIONS, isVenueEvent } from '../../shared/config';
import { PATHWAY_SQUADS } from '../../shared/pathway';
import { useAuth } from '../../lib/authContext';
import { authFetch } from '../../lib/firebase';
import { Flyer, daysText, eventPrice, eventWhen, typeLabel, type PublicEvent } from '../../components/Events';
import { UploadField } from '../../components/UploadField';
import { Notice, Title, card, chip, digits, inputCls, labelCls, primary, secondary, usePage } from '../../components/ui';

interface EventRow extends Omit<PublicEvent, 'sessionsJson'> { sessionsJson: Array<{ name: string; startTime: string; endTime: string; capacity: number }>; payPhone: string; eligibleSwimmerIds: number[] | null; registeredCount: number; active: boolean; canEdit: boolean }
interface Data {
  events: EventRow[];
  registrations: Array<{ id: number; eventId: number; accountId: number; feeKes: number | null; invoiceId: number | null; paymentMessage: string; codeReused: boolean; swimmerName: string; sessionName: string; datesJson: string[]; paymentStatus: string; note: string }>;
  declines: Array<{ id: number; eventId: number; swimmerName: string; note: string }>;
  campDefaults: { weeklyFeeKes: number; walkInFeeKes: number; trainingDays: number[] };
  orgWide: boolean; scopeBranchId: number | null;
}
interface Draft {
  id: number | null; eventType: string; title: string; eventDate: string; endDate: string; branchId: number; venue: string; squads: string[]; minAge: string; maxAge: string;
  pick: boolean; billable: boolean; feeKes: string; importantInfo: string; entriesClose: string; payPhone: string; weeklyFeeKes: string; walkInFeeKes: string; trainingDays: number[]; sessions: Array<{ startTime: string; endTime: string; capacity: string }>;
  transportNotes: string; description: string; flyerUrl: string; registered: boolean;
}
const ALL_SQUADS = 'All squads';
const SESSION_START = [{ startTime: '09:00', endTime: '11:00' }, { startTime: '11:00', endTime: '13:00' }, { startTime: '14:00', endTime: '16:00' }];

function blank(d: Data, branchId: number): Draft {
  return {
    id: null, eventType: d.orgWide ? 'gala' : 'camp', title: '', eventDate: '', endDate: '', branchId: d.scopeBranchId ?? branchId, venue: '', squads: [], minAge: '5', maxAge: '18', pick: true, billable: true, feeKes: '', importantInfo: '', entriesClose: '',
    payPhone: [...d.events].sort((a, b) => b.id - a.id).find((e) => e.payPhone)?.payPhone ?? '', // the number used last time
    weeklyFeeKes: String(d.campDefaults.weeklyFeeKes), walkInFeeKes: String(d.campDefaults.walkInFeeKes), trainingDays: d.campDefaults.trainingDays, sessions: [{ ...SESSION_START[0]!, capacity: '20' }],
    transportNotes: '', description: '', flyerUrl: '', registered: false,
  };
}
function fromRow(e: EventRow, d: Data, branchId: number): Draft {
  const b = blank(d, branchId);
  return {
    ...b, id: e.id, eventType: e.eventType, title: e.title, eventDate: e.eventDate, endDate: e.endDate ?? '', branchId: e.branchId ?? b.branchId, venue: e.venue,
    squads: /^all/i.test(e.eligibleProgrammes) ? [] : PATHWAY_SQUADS.filter((s) => e.eligibleProgrammes.includes(s.programmeName)).map((s) => s.programmeName),
    minAge: String(e.minAge), maxAge: String(e.maxAge), pick: e.eligibleSwimmerIds !== null, billable: e.feeKes > 0, importantInfo: e.importantInfo, entriesClose: e.entriesClose ?? '', payPhone: e.payPhone, feeKes: e.feeKes ? String(e.feeKes) : '', weeklyFeeKes: String(e.weeklyFeeKes ?? b.weeklyFeeKes), walkInFeeKes: String(e.walkInFeeKes ?? b.walkInFeeKes),
    trainingDays: e.trainingDays.length ? e.trainingDays : b.trainingDays, sessions: e.sessionsJson.length ? e.sessionsJson.map((s) => ({ startTime: s.startTime, endTime: s.endTime, capacity: String(s.capacity) })) : b.sessions,
    transportNotes: e.transportNotes, description: e.description, flyerUrl: e.flyerUrl, registered: e.registeredCount > 0,
  };
}
function toBody(d: Draft) {
  return {
    eventType: d.eventType, title: d.title, eventDate: d.eventDate, endDate: d.endDate || null, branchId: isVenueEvent(d.eventType) ? d.branchId : null, venue: d.venue,
    eligibleProgrammes: d.squads.length === 0 || d.squads.length === PATHWAY_SQUADS.length ? ALL_SQUADS : d.squads.join(', '), minAge: Number(d.minAge), maxAge: Number(d.maxAge),
    feeLater: d.eventType === 'gala', selectSwimmers: d.pick, feeKes: d.eventType !== 'gala' && d.billable ? Number(d.feeKes) : 0, importantInfo: d.importantInfo, entriesClose: d.entriesClose || null, payPhone: d.payPhone, weeklyFeeKes: Number(d.weeklyFeeKes), walkInFeeKes: Number(d.walkInFeeKes), trainingDays: d.trainingDays,
    sessionsJson: d.sessions.map((s) => ({ ...s, capacity: Number(s.capacity) })), transportNotes: d.transportNotes, description: d.description, flyerUrl: d.flyerUrl,
  };
}

const EventForm: React.FC<{ d: Draft; set: (p: Partial<Draft>) => void; orgWide: boolean; branches: Array<{ id: number; name: string }>; busy: boolean; onCancel: () => void; onSubmit: () => void }> = ({ d, set, orgWide, branches, busy, onCancel, onSubmit }) => {
  const atVenue = isVenueEvent(d.eventType);
  const camp = d.eventType === 'camp';
  const gala = d.eventType === 'gala';
  const setSession = (i: number, p: object) => set({ sessions: d.sessions.map((s, k) => (k === i ? { ...s, ...p } : s)) });
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(); }} className="space-y-4 rounded-2xl border border-[#0284C7] bg-white p-4 sm:p-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className={labelCls}>Type<select className={inputCls} value={d.eventType} disabled={d.registered} onChange={(e) => set({ eventType: e.target.value })}>{EVENT_TYPES.filter((t) => orgWide || isVenueEvent(t)).map((t) => <option key={t} value={t}>{EVENT_TYPE_LABEL[t]}</option>)}</select></label>
        <label className={`${labelCls} sm:col-span-1 lg:col-span-3`}>Title<input required className={inputCls} value={d.title} onChange={(e) => set({ title: e.target.value })} /></label>
        <label className={labelCls}>First day<input type="date" required className={inputCls} value={d.eventDate} onChange={(e) => set({ eventDate: e.target.value, endDate: d.endDate && d.endDate < e.target.value ? e.target.value : d.endDate })} /></label>
        <label className={labelCls}>Last day<input type="date" min={d.eventDate} className={inputCls} value={d.endDate} onChange={(e) => set({ endDate: e.target.value })} /><span className="font-normal text-slate-500">Leave empty for one day</span></label>
        {atVenue && <label className={labelCls}>Branch<select className={inputCls} value={d.branchId} disabled={!orgWide || d.registered} onChange={(e) => set({ branchId: Number(e.target.value) })}>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
        <label className={labelCls}>Venue<input required={gala} maxLength={160} className={inputCls} value={d.venue} placeholder={atVenue ? 'The branch pool, if empty' : 'Type where it takes place'} onChange={(e) => set({ venue: e.target.value })} /></label>
      </div>
      {atVenue && (
        <>
          <fieldset><legend className={labelCls}>Training days</legend><div className="mt-1 grid grid-cols-4 gap-2 sm:grid-cols-7">{DAY_ORDER.map((x) => <button key={x} type="button" aria-pressed={d.trainingDays.includes(x)} className={chip(d.trainingDays.includes(x))} onClick={() => set({ trainingDays: d.trainingDays.includes(x) ? d.trainingDays.filter((y) => y !== x) : [...d.trainingDays, x] })}>{DAY_SHORT[x]}</button>)}</div></fieldset>
          <fieldset className="space-y-2">
            <legend className={labelCls}>Sessions each day, with their own times and places</legend>
            {d.sessions.map((s, i) => (
              <div key={i} className="grid grid-cols-2 items-end gap-2 rounded-xl bg-slate-50 p-3 sm:grid-cols-[6rem_1fr_1fr_1fr_auto]">
                <span className="text-sm font-bold text-[#0B1F3A] sm:pb-3">Session {i + 1}</span>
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
        ) : gala ? (
          <><label className={labelCls}>Who can enter<select className={inputCls} value={d.pick ? 'pick' : 'all'} onChange={(e) => set({ pick: e.target.value === 'pick' })}><option value="pick">Only swimmers I select</option><option value="all">Every swimmer in the age range</option></select></label>
            <label className={labelCls}>Entries close on (optional)<input type="date" max={d.eventDate} className={inputCls} value={d.entriesClose} onChange={(e) => set({ entriesClose: e.target.value })} /><span className="font-normal text-slate-500">Last day clients can answer</span></label>
            <label className={labelCls}>Phone number clients pay to<input type="tel" className={inputCls} value={d.payPhone} onChange={(e) => set({ payPhone: e.target.value })} /><span className="font-normal text-slate-500">Shown in the gala card with the fees you post</span></label></>
        ) : (
          <><label className={labelCls}>Billable<select className={inputCls} value={d.billable ? 'yes' : 'no'} onChange={(e) => set({ billable: e.target.value === 'yes' })}><option value="yes">Yes, charge a fee</option><option value="no">No, it is free</option></select></label>
            {d.billable && <label className={labelCls}>Fee per swimmer (KES)<input inputMode="numeric" required className={inputCls} value={d.feeKes} onChange={(e) => set({ feeKes: digits(e.target.value) })} /></label>}</>
        )}
        <div className="grid grid-cols-2 gap-2"><label className={labelCls}>Youngest age<input inputMode="numeric" className={inputCls} value={d.minAge} onChange={(e) => set({ minAge: digits(e.target.value) })} /></label><label className={labelCls}>Oldest age<input inputMode="numeric" className={inputCls} value={d.maxAge} onChange={(e) => set({ maxAge: digits(e.target.value) })} /></label></div>
      </div>
      <fieldset><legend className={labelCls}>Open to {d.squads.length === 0 ? '(none picked means every squad)' : ''}</legend><div className="mt-1 flex flex-wrap gap-2">{PATHWAY_SQUADS.map((s) => <button key={s.key} type="button" aria-pressed={d.squads.includes(s.programmeName)} className={chip(d.squads.includes(s.programmeName))} onClick={() => set({ squads: d.squads.includes(s.programmeName) ? d.squads.filter((x) => x !== s.programmeName) : [...d.squads, s.programmeName] })}>{s.tag}</button>)}</div></fieldset>
      <UploadField label={gala ? 'Flyer or meet summons' : 'Flyer'} pdf value={d.flyerUrl} onChange={(flyerUrl) => set({ flyerUrl })} />
      <label className={labelCls}>Details for families<textarea rows={3} className={inputCls} value={d.description} onChange={(e) => set({ description: e.target.value })} /></label>
      {gala && <label className={labelCls}>Important information<textarea rows={9} maxLength={5000} className={inputCls} value={d.importantInfo} onChange={(e) => set({ importantInfo: e.target.value })} /><span className="font-normal text-slate-500">Clients see this when they open the gala. Put the price per race here, and things like relay price, warm-up and start times, qualifying times, no-show fines and spectator gate fees. Start a line with "- " for a bullet.</span></label>}
      <label className={labelCls}>Transport notes (optional)<input className={inputCls} value={d.transportNotes} onChange={(e) => set({ transportNotes: e.target.value })} /></label>
      <div className="flex gap-2"><button type="button" className={secondary} onClick={onCancel}>Cancel</button><button type="submit" disabled={busy} className={`${primary} flex-1 sm:flex-none`}>{busy ? 'Saving…' : d.id ? 'Save changes' : 'Publish'}</button></div>
    </form>
  );
};

interface Candidate { id: number; name: string; age: number; squad: string; venue: string; selected: boolean }
/** Staff tick who may enter. Only those families can answer, and they are told. */
const PickSwimmers: React.FC<{ e: EventRow; busy: boolean; send: ReturnType<typeof usePage>['send'] }> = ({ e, busy, send }) => {
  const [list, setList] = useState<Candidate[] | null>(null);
  const [ids, setIds] = useState<Set<number>>(new Set());
  const [q, setQ] = useState('');
  const [squad, setSquad] = useState('');
  const [error, setError] = useState(false);
  const start = async () => {
    setError(false);
    const res = await authFetch(`/api/admin/events/${e.id}/swimmers`).catch(() => null);
    if (!res?.ok) return setError(true);
    const d = (await res.json()) as { swimmers: Candidate[] };
    setIds(new Set(d.swimmers.filter((s) => s.selected).map((s) => s.id))); setQ(''); setSquad(''); setList(d.swimmers);
  };
  const n = e.eligibleSwimmerIds!.length;
  if (!list) return (
    <div className="space-y-1">{n === 0 && <p className="text-xs font-semibold text-amber-800">No swimmers selected yet, so no family can answer.</p>}
      <button type="button" className={n === 0 ? primary : secondary} onClick={() => void start()}>{n === 0 ? 'Select swimmers' : `Selected swimmers (${n})`}</button>{error && <p role="alert" className="text-sm text-red-700">Could not load the swimmers. Try again.</p>}</div>
  );
  const shown = list.filter((s) => (!squad || s.squad === squad) && s.name.toLowerCase().includes(q.trim().toLowerCase()));
  const every = shown.length > 0 && shown.every((s) => ids.has(s.id));
  const set = (on: boolean, who: Candidate[]) => { const next = new Set(ids); for (const s of who) if (on) next.add(s.id); else next.delete(s.id); setIds(next); };
  return (
    <section aria-label="Select swimmers" className="space-y-3 rounded-xl border border-[#0284C7] p-3">
      <div className="grid grid-cols-2 gap-2"><input type="search" aria-label="Search swimmers" placeholder="Search" className={inputCls} value={q} onChange={(x) => setQ(x.target.value)} />
        <select aria-label="Squad" className={inputCls} value={squad} onChange={(x) => setSquad(x.target.value)}><option value="">All squads</option>{[...new Set(list.map((s) => s.squad))].filter(Boolean).sort().map((s) => <option key={s}>{s}</option>)}</select></div>
      {shown.length === 0 ? <p className="text-sm text-slate-600">No swimmers aged {e.minAge} to {e.maxAge} match.</p> : <label className="flex min-h-11 items-center gap-3 border-b border-slate-200 text-sm font-semibold"><input type="checkbox" className="h-5 w-5 accent-[#0284C7]" checked={every} onChange={() => set(!every, shown)} />All shown ({shown.length})</label>}
      <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto">{shown.map((s) => <li key={s.id}><label className="flex min-h-12 items-center gap-3 py-1 text-sm"><input type="checkbox" className="h-5 w-5 shrink-0 accent-[#0284C7]" checked={ids.has(s.id)} onChange={(x) => set(x.target.checked, [s])} /><span><span className="block font-semibold text-[#0B1F3A]">{s.name}, {s.age}</span><span className="text-xs text-slate-600">{[s.squad, s.venue].filter(Boolean).join(', ')}</span></span></label></li>)}</ul>
      <div className="flex gap-2"><button type="button" className={secondary} onClick={() => setList(null)}>Cancel</button><button type="button" disabled={busy} className={`${primary} flex-1`} onClick={async () => { if (await send('PUT', `/api/admin/events/${e.id}/swimmers`, { swimmerIds: [...ids] }, 'Saved. Families have been told.')) setList(null); }}>Save {ids.size} selected</button></div>
    </section>
  );
};

const FEE_STATE: Record<string, string> = { paid: 'Paid', unpaid: 'To be paid', sent: 'To check', free: 'No fee', fee_later: 'Fees not posted' };
/** Who is coming, their days and notes, and the fees for their races once entries are done. */
const Entries: React.FC<{ e: EventRow; regs: Data['registrations']; declines: Data['declines']; busy: boolean; send: ReturnType<typeof usePage>['send'] }> = ({ e, regs, declines, busy, send }) => {
  const [fees, setFees] = useState<Record<number, string>>({});
  const gala = e.eventType === 'gala';
  const editable = (r: Data['registrations'][number]) => e.canEdit && gala && r.invoiceId === null && ['fee_later', 'unpaid', 'free'].includes(r.paymentStatus);
  const waiting = regs.filter((r) => r.paymentStatus === 'fee_later');
  const ready = regs.filter((r) => editable(r) && (fees[r.id] ?? '') !== '' && Number(fees[r.id]) !== r.feeKes);
  const posted = regs.filter((r) => r.feeKes);
  const sum = (list: typeof regs) => list.reduce((n, r) => n + (r.feeKes ?? 0), 0).toLocaleString();
  const toCheck = regs.filter((r) => r.paymentStatus === 'sent');
  // One payment can cover brothers and sisters.
  const together = (r: Data['registrations'][number]) => regs.filter((x) => x.accountId === r.accountId && x.paymentStatus === r.paymentStatus && x.paymentMessage === r.paymentMessage && x.feeKes);
  const mark = (list: typeof regs, received: boolean) => {
    const who = `KES ${sum(list)} for ${list.map((x) => x.swimmerName).join(', ')}`;
    if (window.confirm(received ? `Confirm you received ${who}? The family is told.` : `Mark ${who} as not received? The family is asked to check and send the message again.`)) void send('POST', `/api/admin/events/${e.id}/entry-payment`, { registrationIds: list.map((x) => x.id), received }, received ? 'Marked as paid.' : 'Marked as not received.');
  };
  const total = ready.reduce((n, r) => n + Number(fees[r.id]), 0);
  const submit = async () => {
    if (!window.confirm(`Post fees for ${ready.length} swimmer${ready.length === 1 ? '' : 's'}, KES ${total.toLocaleString()} in total? Each family sees their own total in the gala card, with ${e.payPhone} to pay to.`)) return;
    if (await send('POST', `/api/admin/events/${e.id}/entry-fees`, { fees: ready.map((r) => ({ registrationId: r.id, amountKes: Number(fees[r.id]) })) }, 'Fees posted. Families have been told.')) { setFees({}); }
  };
  return (
    <details className="text-sm">
      <summary className="min-h-11 cursor-pointer py-2.5 font-semibold text-slate-700">{regs.length} coming{declines.length > 0 && `, ${declines.length} not coming`}{e.canEdit && toCheck.length > 0 && <span className="text-amber-800">, {toCheck.length} to check</span>}</summary>
      {e.canEdit && posted.length > 0 && <p className="mb-2 text-slate-700">Posted KES {sum(posted)}. Received KES {sum(posted.filter((r) => r.paymentStatus === 'paid'))}. Not on Orion balances.</p>}
      {e.canEdit && waiting.length > 0 && (
        <div className="space-y-2 rounded-xl bg-slate-50 p-3">
          <p className="font-semibold text-[#0B1F3A]">Fees to post: {waiting.length}</p>
          <p className="text-xs text-slate-600">When entries are done, type the total for each swimmer's races. Use 0 for no fee.</p>
        </div>
      )}
      <ul className="divide-y divide-slate-100">
        {regs.map((r) => (
          <li key={r.id} className="py-2">
            <div className="flex items-center justify-between gap-3">
            <span className="min-w-0">{r.swimmerName}<span className="block text-xs text-slate-600">{[r.sessionName, r.datesJson.length ? (e.eventType === 'gala' ? r.datesJson.map(dateLabel).join(', ') : `${r.datesJson.length} day${r.datesJson.length === 1 ? '' : 's'}`) : ''].filter(Boolean).join(', ')}</span>{r.note && <span className="block text-xs font-semibold text-amber-900">Note: {r.note}</span>}</span>
            {editable(r) ? <input inputMode="numeric" aria-label={`Total for ${r.swimmerName}'s races`} placeholder="KES" className="min-h-11 w-24 shrink-0 rounded-lg border border-slate-300 px-2 text-right" value={fees[r.id] ?? r.feeKes ?? ''} onChange={(x) => setFees({ ...fees, [r.id]: digits(x.target.value) })} /> : <span className="shrink-0 text-xs font-semibold text-slate-600">{r.feeKes ? `KES ${r.feeKes.toLocaleString()}, ` : ''}{FEE_STATE[r.paymentStatus] ?? r.paymentStatus}</span>}
            </div>
            {r.paymentMessage && <p className="mt-1 whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-2 text-xs text-slate-700">{r.paymentMessage}</p>}
            {r.codeReused && e.canEdit && <p className="mt-1 text-xs font-semibold text-red-700">This M-Pesa code was also used for another payment.</p>}
            {e.canEdit && !!r.feeKes && r.invoiceId === null && (
              <div className="flex gap-5 font-semibold [&>button]:min-h-11">
                {r.paymentStatus !== 'paid' && <button type="button" disabled={busy} className="text-[#0284C7]" onClick={() => mark(together(r), true)}>Received KES {sum(together(r))}</button>}
                {r.paymentStatus !== 'unpaid' && <button type="button" disabled={busy} className="text-red-700" onClick={() => mark(together(r), false)}>Not received</button>}
              </div>
            )}
          </li>
        ))}
        {declines.map((x) => <li key={`d${x.id}`} className="py-2 text-slate-600">{x.swimmerName}: not coming{x.note && <span className="block text-xs">Note: {x.note}</span>}</li>)}
      </ul>
      {ready.length > 0 && <button type="button" disabled={busy} className={`${primary} mt-2 w-full`} onClick={() => void submit()}>Post fees for {ready.length} swimmer{ready.length === 1 ? '' : 's'}, KES {total.toLocaleString()}</button>}
      <Link to={`/admin/swimmers?event=${e.id}&reply=none`} className="inline-flex min-h-11 items-center font-semibold text-[#0284C7]">See who has not answered</Link>
    </details>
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
    const ok = await send(draft.id ? 'PATCH' : 'POST', draft.id ? `/api/admin/events/${draft.id}` : '/api/admin/events', toBody(draft), draft.id ? 'Saved. Families see the change.' : draft.eventType === 'gala' && draft.pick ? 'Published. Now select the swimmers, so their families can answer.' : 'Published. Families can see it and register.');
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
        {e.entriesClose && <p className="text-sm text-slate-700">Entries close on {dateLabel(e.entriesClose)}</p>}
        {e.eventType === 'gala' && !e.venue && e.active && <p className="text-xs font-semibold text-amber-800">Add the venue.</p>}
        {e.eventType === 'gala' && !e.importantInfo && e.active && <p className="text-xs font-semibold text-amber-800">No important information yet. Add the price per race.</p>}
        {e.eventType === 'gala' && !e.payPhone && e.active && <p className="text-xs font-semibold text-amber-800">Add the phone number clients pay to.</p>}
        {e.sessionsJson.map((s) => <p key={s.name} className="text-xs text-slate-600">{s.name}, {s.startTime} to {s.endTime}, {s.capacity} places a day, {regs.filter((r) => r.sessionName === s.name).length} registered</p>)}
        <Flyer url={e.flyerUrl} title={e.title} />
        {e.eligibleSwimmerIds && e.active && e.canEdit && <PickSwimmers e={e} busy={busy} send={send} />}
        <Entries e={e} regs={regs} declines={data.declines.filter((x) => x.eventId === e.id)} busy={busy} send={send} />
        {e.canEdit && (
          <div className="flex gap-5 text-sm font-semibold [&>button]:min-h-11">
            {e.active && <button type="button" className="text-[#0284C7]" onClick={() => open(fromRow(e, data, home))}>Edit</button>}
            {e.active ? <button type="button" disabled={busy} className="text-red-700" onClick={() => window.confirm(`Remove "${e.title}"? Families no longer see it, and those who are coming are told it is cancelled. Registrations and charges are kept.`) && void send('PATCH', `/api/admin/events/${e.id}`, { active: false }, 'Removed from the family pages.')}>Remove</button>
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
      <Title title="Events" text={data.orgWide ? 'Galas, competitions, camps, clinics and trips. Families see an event as soon as you publish it.' : 'Camps and clinics at your venue. Galas and trips are for all branches, so a General Manager or Owner adds them.'}>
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
