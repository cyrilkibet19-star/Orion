import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Calendar, Clock, MapPin } from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { apiUrl, useLiveRefresh } from '../../lib/api';
import { DAY_SHORT } from '../../lib/catalog';
import { Flyer, daysText, eventPrice, eventWhen, sessionTime, typeLabel, type PublicEvent } from '../../components/Events';
import { PolicyBody } from '../../components/PolicyText';
import { fieldCls, labelCls } from '../../components/SwimmerFields';
import { kes } from '../../components/ui';
import { dateLabel } from '../../shared/billing';
import { dayOfWeekOf, todayInNairobi } from '../../shared/slots';

interface Swimmer { id: number; firstName: string; lastName: string }
interface Registration { id: number; eventId: number; swimmerId: number; swimmerName: string; sessionName: string; datesJson: string[]; paymentStatus: string; note: string; feeKes: number | null; paymentMessage: string; eventTitle: string; payPhone: string }
interface Decline { id: number; eventId: number; swimmerId: number }
const PAID: Record<string, string> = { paid: 'paid', unpaid: 'to be paid', sent: 'payment sent', free: 'free', fee_later: 'fees to follow' };
/** Families answer yes or no to these. Camps and clinics are simply registered for. */
const asksReply = (e: PublicEvent) => ['gala', 'trip', 'other'].includes(e.eventType);

export default function ParentEvents() {
  const [events, setEvents] = useState<PublicEvent[] | null>(null);
  const [all, setSwimmers] = useState<Swimmer[]>([]);
  const [regs, setRegs] = useState<Registration[]>([]);
  const [declines, setDeclines] = useState<Decline[]>([]);
  const [selected, setSelected] = useState<Array<{ eventId: number; swimmerIds: number[] }>>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [shown, setShown] = useState<number | null>(null); // the gala card that is open
  const [editing, setEditing] = useState<Registration | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [cat, ov] = await Promise.all([fetch(apiUrl('/api/public/catalog')).then((r) => r.json()), authFetch('/api/parent/overview').then((r) => r.json())]);
    setEvents(cat.events ?? []);
    setSwimmers(ov.swimmers ?? []);
    setRegs(ov.registrations ?? []);
    setDeclines(ov.declines ?? []);
    setSelected(ov.selected ?? []);
  }, []);
  useEffect(() => { load().catch(() => setEvents([])); }, [load]);
  useLiveRefresh(() => load().catch(() => {}));

  return (
    <div className="space-y-5">
      <h1 className="font-display text-2xl font-bold tracking-tight text-[#0B1F3A]">Galas, competitions, camps and trips</h1>
      {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{notice} <Link to="/parent/payments" className="font-semibold underline">Payments</Link></p>}
      {events === null && <div className="h-40 animate-pulse rounded-2xl bg-slate-200" />}
      {events?.length === 0 && <p className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-600">Nothing is open right now. New events appear here as soon as Orion adds them.</p>}
      <div className="grid gap-4 md:grid-cols-2">
        {/* A finished gala leaves the list, but a fee still owed stays until it is paid. */}
        {events && [...new Set(regs.filter((r) => r.feeKes && ['unpaid', 'sent'].includes(r.paymentStatus) && !events.some((e) => e.id === r.eventId)).map((r) => r.eventId))].map((id) => {
          const mine = regs.filter((r) => r.eventId === id);
          return <article key={`p${id}`} className="space-y-3 self-start rounded-2xl border border-slate-200 bg-white p-4 sm:p-5"><h2 className="font-display text-xl font-bold text-[#0B1F3A]">{mine[0]!.eventTitle}</h2><GalaPay regs={mine} onDone={load} /></article>;
        })}
        {(events ?? []).map((ev) => {
          const mine = regs.filter((r) => r.eventId === ev.id);
          const picked = selected.find((x) => x.eventId === ev.id)?.swimmerIds ?? [];
          const swimmers = ev.entry === 'choosing' || ev.entry === 'selected' ? all.filter((s) => picked.includes(s.id)) : all;
          const shut = swimmers.length === 0 && all.length > 0; // none of this family's swimmers is selected
          // Galas carry a lot to read, so their cards open. Everything else shows in full.
          const gala = ev.eventType === 'gala';
          const full = !gala || shown === ev.id;
          const closed = !!ev.entriesClose && ev.entriesClose < todayInNairobi();
          return (
            <article key={ev.id} className="space-y-3 self-start rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
              <div>
                <p className="text-xs font-semibold text-[#0284C7]">{typeLabel(ev.eventType)}</p>
                <h2 className="font-display text-xl font-bold text-[#0B1F3A]">{ev.title}</h2>
                <p className="mt-1 text-sm font-bold text-[#0B1F3A]">{eventPrice(ev)}</p>
              </div>
              {ev.entry === 'choosing' && <p className="rounded-lg bg-slate-100 p-3 text-sm text-slate-700">Orion is choosing the swimmers for this gala. We will tell you if your swimmer is selected.</p>}
              {ev.entry === 'selected' && (shut ? <p className="rounded-lg bg-slate-100 p-3 text-sm text-slate-700">None of your swimmers is selected for this gala.</p> : <p className="rounded-lg bg-emerald-50 p-3 text-sm font-semibold text-emerald-900">Selected: {swimmers.map((s) => s.firstName).join(', ')}</p>)}
              {full && <Flyer url={ev.flyerUrl} title={ev.title} />}
              <ul className="space-y-1.5 text-sm text-slate-700">
                <li className="flex gap-2"><Calendar className="mt-0.5 h-4 w-4 shrink-0 text-[#0284C7]" />{eventWhen(ev)}{ev.eventType === 'camp' && ev.trainingDays.length > 0 ? `, ${daysText(ev.trainingDays)}` : ''}</li>
                {ev.sessionsJson.map((s) => <li key={s.name} className="flex gap-2"><Clock className="mt-0.5 h-4 w-4 shrink-0 text-[#0284C7]" />{sessionTime(s)}</li>)}
                {ev.entriesClose && <li className="flex gap-2"><Clock className="mt-0.5 h-4 w-4 shrink-0 text-[#0284C7]" />{closed ? 'Entries closed on' : 'Entries close on'} {dateLabel(ev.entriesClose)}</li>}
                {ev.venue && <li className="flex gap-2"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#0284C7]" />{ev.venue}</li>}
              </ul>
              {ev.description && <p className="whitespace-pre-wrap text-sm text-slate-600">{ev.description}</p>}
              {full && ev.importantInfo && <section aria-label="Important information" className="rounded-xl border border-amber-300 bg-amber-50 p-3"><h3 className="mb-1.5 font-display text-base font-bold text-amber-950">Important information</h3><PolicyBody body={ev.importantInfo} /></section>}
              {full && ev.transportNotes && <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">Transport: {ev.transportNotes}</p>}
              <p className="text-xs text-slate-500">Ages {ev.minAge} to {ev.maxAge}. {ev.eligibleProgrammes}.</p>
              {mine.map((r) => (
                <div key={r.id} className="flex items-start justify-between gap-2 text-sm">
                  <p className="font-semibold text-emerald-700">{r.swimmerName} is {asksReply(ev) ? 'confirmed' : 'in'}{r.sessionName && ev.sessionsJson.length > 1 ? `, ${r.sessionName}` : ''}{r.datesJson.length > 0 && ev.eventType === 'camp' ? `, ${r.datesJson.length} day${r.datesJson.length === 1 ? '' : 's'}` : ''} ({r.feeKes ? `${kes(r.feeKes)}, ` : ''}{PAID[r.paymentStatus] ?? r.paymentStatus})
                    {ev.eventType === 'gala' && r.datesJson.length > 0 && <span className="block font-normal text-slate-700">Swimming on {r.datesJson.map(dateLabel).join(', ')}</span>}{r.note && <span className="block font-normal text-slate-700">Your note: {r.note}</span>}</p>
                  {full && !closed && r.paymentStatus === 'fee_later' && <button type="button" className="min-h-11 shrink-0 px-2 font-semibold text-[#0284C7]" onClick={() => { setNotice(null); setEditing(r); setOpen(ev.id); }}>Change</button>}
                </div>
              ))}
              {full && <GalaPay regs={mine} onDone={load} />}
              {declines.filter((x) => x.eventId === ev.id).map((x) => <p key={x.id} className="text-sm text-slate-700">{swimmers.find((w) => w.id === x.swimmerId)?.firstName} is not coming</p>)}
              {gala && <button type="button" aria-expanded={full} onClick={() => { setShown(full ? null : ev.id); setOpen(null); setEditing(null); }} className={`min-h-12 w-full rounded-xl text-sm font-semibold ${full ? 'border border-slate-300 bg-white text-slate-700' : 'bg-[#0284C7] text-white'}`}>{full ? 'Close' : mine.some((r) => r.feeKes && r.paymentStatus === 'unpaid') ? 'Open and pay' : mine.length || declines.some((x) => x.eventId === ev.id) || closed || shut ? 'Open' : 'Open and answer'}</button>}
              {full && !closed && !shut && (open === ev.id
                ? <Register key={editing?.id ?? 'new'} ev={ev} swimmers={swimmers} regs={mine} editing={editing} onCancel={() => { setOpen(null); setEditing(null); }} onDone={async (m) => { setOpen(null); setEditing(null); setNotice(m); window.scrollTo({ top: 0 }); await load(); }} />
                : (swimmers.length === 0 || ev.eventType === 'camp' || mine.length < swimmers.length) && <button type="button" onClick={() => { setNotice(null); setEditing(null); setOpen(ev.id); }} disabled={swimmers.length === 0} className="min-h-12 w-full rounded-xl bg-[#0284C7] text-sm font-semibold text-white disabled:opacity-40">{swimmers.length === 0 ? 'Add a swimmer first' : asksReply(ev) ? (swimmers.every((w) => mine.some((r) => r.swimmerId === w.id) || declines.some((x) => x.eventId === ev.id && x.swimmerId === w.id)) ? 'Change an answer' : mine.length ? 'Answer for another swimmer' : 'Confirm or decline') : mine.length ? 'Register another' : 'Register'}</button>)}
            </article>
          );
        })}
      </div>
    </div>
  );
}

/** Gala fees are not Orion fees: the family's own total, the number to pay to, and their payment message. */
const GalaPay: React.FC<{ regs: Registration[]; onDone: () => Promise<void> }> = ({ regs, onDone }) => {
  const fees = regs.filter((r) => r.feeKes);
  const [message, setMessage] = useState('');
  const [again, setAgain] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (fees.length === 0) return null;
  const { payPhone, eventId } = fees[0]!;
  const sum = (list: Registration[]) => list.reduce((n, r) => n + r.feeKes!, 0);
  const owing = fees.filter((r) => r.paymentStatus === 'unpaid');
  const sent = fees.filter((r) => r.paymentStatus === 'sent');
  const submit = async () => {
    setBusy(true); setError(null);
    try {
      const res = await authFetch(`/api/parent/events/${eventId}/payment`, { method: 'POST', body: JSON.stringify({ message }) });
      if (!res.ok) throw new Error((await res.json()).error || 'Could not send your message.');
      setMessage(''); setAgain(false);
      await onDone();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not send your message.'); }
    setBusy(false);
  };
  return (
    <section aria-label="Your race fees" className="space-y-3 rounded-xl border border-sky-300 bg-sky-50 p-3 text-sm text-slate-800">
      <h3 className="font-display text-base font-bold text-[#0B1F3A]">Your race fees</h3>
      <ul className="space-y-1">
        {fees.map((r) => <li key={r.id} className="flex justify-between gap-3"><span>{r.swimmerName}</span><span className="shrink-0 font-semibold">{kes(r.feeKes!)}{r.paymentStatus === 'paid' ? ', paid' : ''}</span></li>)}
        {fees.length > 1 && <li className="flex justify-between gap-3 border-t border-sky-200 pt-1 font-bold"><span>Total</span><span>{kes(sum(fees))}</span></li>}
      </ul>
      {owing.length > 0 && (
        <div>
          <p>Pay {kes(sum(owing))} to</p>
          <div className="flex items-center justify-between gap-3"><p className="text-xl font-bold text-[#0B1F3A]">{payPhone}</p><button type="button" className="min-h-11 px-2 font-semibold text-[#0284C7]" onClick={() => void navigator.clipboard.writeText(payPhone.replace(/\s/g, '')).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy number'}</button></div>
          <p className="text-xs text-slate-600">Gala fees are separate from your Orion balance.</p>
        </div>
      )}
      {sent.length > 0 && <p className="whitespace-pre-wrap break-words"><span className="block font-semibold">Payment message sent. Orion is checking it.</span>{sent[0]!.paymentMessage}</p>}
      {owing.length === 0 && sent.length === 0 && <p className="font-semibold text-emerald-700">Paid. Thank you.</p>}
      {owing.length > 0 || again ? (
        <div className="space-y-2">
          <label className={labelCls}>Paste your payment message<textarea rows={4} maxLength={1000} className={fieldCls} value={message} onChange={(e) => setMessage(e.target.value)} /></label>
          {error && <p role="alert" className="text-red-700">{error}</p>}
          <button type="button" disabled={busy || message.trim().length < 10} onClick={() => void submit()} className="min-h-12 w-full rounded-xl bg-[#0284C7] text-sm font-semibold text-white disabled:opacity-40">{busy ? 'Sending…' : 'Send to Orion'}</button>
        </div>
      ) : sent.length > 0 && <button type="button" className="min-h-11 font-semibold text-[#0284C7]" onClick={() => setAgain(true)}>Correct the message</button>}
    </section>
  );
};

const Register: React.FC<{ ev: PublicEvent; swimmers: Swimmer[]; regs: Registration[]; editing: Registration | null; onCancel: () => void; onDone: (msg: string) => Promise<void> }> = ({ ev, swimmers: everyone, regs, editing, onCancel, onDone }) => {
  const isCamp = ev.eventType === 'camp' && (ev.weeks?.length ?? 0) > 0;
  const reply = asksReply(ev);
  // One answer each. Only camps can be joined again, for more days.
  const swimmers = editing ? everyone.filter((s) => s.id === editing.swimmerId) : ev.eventType === 'camp' ? everyone : everyone.filter((s) => !regs.some((r) => r.swimmerId === s.id));
  const days = ev.days ?? [];
  const [note, setNote] = useState(editing?.note ?? '');
  const [swimmerId, setSwimmer] = useState(swimmers[0]?.id ?? 0);
  const [sessionName, setSession] = useState(ev.sessionsJson[0]?.name ?? '');
  const [weeks, setWeeks] = useState<string[]>([]);
  const [dates, setDates] = useState<string[]>(editing?.datesJson.filter((x) => days.includes(x)) ?? []);
  const [consent, setConsent] = useState(!!editing);
  const [price, setPrice] = useState<{ total: number | null; error: string | null }>({ total: isCamp ? null : ev.feeKes, error: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const full = ev.sessionsJson.find((s) => s.name === sessionName)?.fullDates ?? [];
  const body = { eventId: ev.id, swimmerId, sessionName, weeks, dates };
  const needDays = days.length > 0 && dates.length === 0;
  const key = JSON.stringify(body);
  const latest = useRef('');
  useEffect(() => {
    latest.current = key;
    if (!isCamp) return;
    if (weeks.length + dates.length === 0) { setPrice({ total: null, error: null }); return; }
    authFetch('/api/parent/events/quote', { method: 'POST', body: key }).then(async (r) => {
      const d = await r.json();
      if (latest.current === key) setPrice(r.ok ? { total: d.totalKes, error: null } : { total: null, error: d.error });
    }).catch(() => {});
  }, [key, isCamp, weeks.length, dates.length]);
  const flip = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const name = swimmers.find((s) => s.id === swimmerId)?.firstName ?? '';
  const decline = async () => {
    setBusy(true); setError(null);
    try {
      const res = await authFetch('/api/parent/events/decline', { method: 'POST', body: JSON.stringify({ eventId: ev.id, swimmerId, note }) });
      if (!res.ok) throw new Error((await res.json()).error || 'Could not save your answer.');
      await onDone(`Thank you. We know ${name} is not coming to ${ev.title}. You can still confirm later.`);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save your answer.'); setBusy(false); }
  };
  const submit = async () => {
    setBusy(true); setError(null);
    try {
      if (editing) {
        const res = await authFetch(`/api/parent/events/registrations/${editing.id}`, { method: 'PATCH', body: JSON.stringify({ dates, note }) });
        if (!res.ok) throw new Error((await res.json()).error || 'Could not save the change.');
        return await onDone(`Saved for ${name}.`);
      }
      const res = await authFetch('/api/parent/events/register', { method: 'POST', body: JSON.stringify({ ...body, note, consentSigned: consent, expectedTotalKes: price.total }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not register.');
      await onDone(`${d.registration.swimmerName} is ${reply ? 'confirmed' : 'registered'} for ${ev.title}.${ev.feeLater ? ' We will post the fees for the races once entries are done.' : ''}${d.invoice ? ` KES ${d.invoice.amountKes.toLocaleString()} is on your balance.` : ''}`);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not register.'); setBusy(false); }
  };
  const chip = (on: boolean) => `min-h-11 rounded-lg border px-3 text-sm font-semibold disabled:opacity-40 ${on ? 'border-[#0284C7] bg-sky-50 text-[#0369A1]' : 'border-slate-300 bg-white text-slate-700'}`;

  return (
    <div className="space-y-4 rounded-xl border border-sky-200 bg-sky-50/40 p-3">
      <label className={labelCls}>Swimmer
        <select className={fieldCls} value={swimmerId} onChange={(e) => setSwimmer(Number(e.target.value))}>{swimmers.map((s) => <option key={s.id} value={s.id}>{s.firstName} {s.lastName}</option>)}</select>
      </label>
      {ev.sessionsJson.length > 1 && (
        <fieldset><legend className={labelCls}>Session</legend>
          <div className="mt-1 grid gap-2">{ev.sessionsJson.map((s) => <button key={s.name} type="button" aria-pressed={sessionName === s.name} onClick={() => { setSession(s.name); setWeeks([]); setDates([]); }} className={chip(sessionName === s.name)}>{sessionTime(s)}</button>)}</div>
        </fieldset>
      )}
      {isCamp && ev.weeks!.map((w, i) => (
        <fieldset key={w.monday} className="space-y-2">
          <legend className={labelCls}>Week {i + 1}, from {dateLabel(w.dates[0]!)}</legend>
          <button type="button" aria-pressed={weeks.includes(w.monday)} disabled={w.dates.some((d) => full.includes(d))} onClick={() => { setWeeks(flip(weeks, w.monday)); setDates(dates.filter((d) => !w.dates.includes(d))); }} className={`${chip(weeks.includes(w.monday))} w-full`}>Whole week</button>
          {!weeks.includes(w.monday) && (
            <div className="flex flex-wrap gap-2">{w.dates.map((d) => <button key={d} type="button" aria-pressed={dates.includes(d)} disabled={full.includes(d)} onClick={() => setDates(flip(dates, d))} className={chip(dates.includes(d))}>{DAY_SHORT[dayOfWeekOf(d)]} {Number(d.slice(8))}{full.includes(d) ? ' full' : ''}</button>)}</div>
          )}
        </fieldset>
      ))}
      {days.length > 0 && (
        <fieldset className="space-y-2"><legend className={labelCls}>Which days will {name} swim?</legend>
          <button type="button" aria-pressed={dates.length === days.length} onClick={() => setDates(dates.length === days.length ? [] : days)} className={`${chip(dates.length === days.length)} w-full`}>All {days.length} days</button>
          <div className="flex flex-wrap gap-2">{days.map((d) => <button key={d} type="button" aria-pressed={dates.includes(d)} onClick={() => setDates(flip(dates, d))} className={chip(dates.includes(d))}>{DAY_SHORT[dayOfWeekOf(d)]} {dateLabel(d)}</button>)}</div>
        </fieldset>
      )}
      <label className={labelCls}>Important note for Orion (optional)
        <textarea rows={2} maxLength={500} className={fieldCls} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <label className="flex min-h-11 items-start gap-3 text-sm text-slate-700">
        <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[#0284C7]" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        I agree to my swimmer taking part, including travel and first aid if needed.
      </label>
      {price.error && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{price.error}</p>}
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={onCancel} className="min-h-12 rounded-xl border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-700">Cancel</button>
        <button type="button" disabled={busy || !consent || price.total === null || needDays} onClick={submit} className="min-h-12 flex-1 rounded-xl bg-[#0284C7] px-3 text-sm font-semibold text-white disabled:opacity-40">{busy ? 'Saving…' : editing ? 'Save changes' : price.total === null || needDays ? 'Choose days' : ev.feeLater ? `Confirm ${name}` : price.total === 0 ? `${reply ? 'Confirm' : 'Register'}, free` : `${reply ? 'Confirm' : 'Register'}, KES ${price.total.toLocaleString()}`}</button>
      </div>
      {reply && !editing && <button type="button" disabled={busy} onClick={() => void decline()} className="min-h-12 w-full rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700">{name} is not coming</button>}
    </div>
  );
};
