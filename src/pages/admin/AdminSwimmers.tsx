import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronDown, Download, Phone, SlidersHorizontal } from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { DAY_LONG, DAY_ORDER, DAY_SHORT, clock12 } from '../../lib/catalog';
import { dateLabel } from '../../shared/billing';
import { csvCell, type SessionLine } from '../../shared/insights';
import { STAGE_LABEL, type OnboardingStage } from '../../shared/onboarding';
import { addDays, dayOfWeekOf } from '../../shared/slots';
import { Notice, Title, card, chip, inputCls, kes, labelCls, primary, secondary, usePage } from '../../components/ui';

interface Slot { id: number; title: string; dayOfWeek: number; startTime: string; endTime: string; branchId: number; toConfirm: boolean }
interface Reply { id: number; reply: 'going' | 'declined' | 'none'; dates: string[]; note: string; payment: string }
interface Swimmer {
  id: number; name: string; dob: string; accountId: number; family: string; accountCode: string; phone: string; stage: OnboardingStage; venueId: number; squad: string; group: string; slots: Slot[];
  plan: { sessionsPerWeek: number; startDate: string; endDate: string } | null; period: { from: string; to: string } | null;
  signedUp: number; attended: number; late: number; missed: number; reported: number; unmarked: number; upcoming: number; extra: number; rate: number | null; lastCame: string | null;
  paid: { all: boolean; until: string | null } | null; familyBalanceKes: number; events: Reply[];
}
interface Data { today: string; range: { from: string; to: string } | null; venues: Array<{ id: number; name: string }>; events: Array<{ id: number; title: string; eventType: string; eventDate: string; endDate: string | null }>; swimmers: Swimmer[] }

const F0 = { q: '', family: '', venue: '', squad: '', day: '', time: '', slot: '', pay: '', att: '', plan: '', event: '', reply: '' };
type Filters = typeof F0;
const REPLY = { going: 'Coming', declined: 'Not coming', none: 'No answer yet' } as const;
const PAYMENT: Record<string, string> = { paid: 'paid', unpaid: 'not paid', sent: 'payment to check', free: 'no fee', fee_later: 'fees not posted yet' };
const STATE: Record<SessionLine['state'], [string, string]> = {
  attended: ['Attended', 'text-emerald-700'], late: ['Late', 'text-emerald-700'], absent: ['Absent', 'text-red-700'], excused: ['Excused', 'text-amber-800'], reported: ['Told us: away', 'text-amber-800'], unmarked: ['Not marked', 'text-slate-500'], upcoming: ['To come', 'text-slate-600'],
};
const uniq = <T,>(a: T[]) => [...new Set(a)];
const slotText = (s: Slot) => `${DAY_SHORT[s.dayOfWeek]} ${clock12(s.startTime)}`;

export default function AdminSwimmers() {
  const [params] = useSearchParams();
  const [f, setF] = useState<Filters>(() => ({ ...F0, ...Object.fromEntries(Object.keys(F0).filter((k) => params.get(k)).map((k) => [k, params.get(k)!])) }));
  const [period, setPeriod] = useState('plan');
  const [dates, setDates] = useState({ from: '', to: '' });
  const [sort, setSort] = useState('name');
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [limit, setLimit] = useState(40);
  const custom = period === 'custom' && !!dates.from && !!dates.to;
  const query = custom ? `period=custom&from=${dates.from}&to=${dates.to}` : `period=${period === 'custom' ? 'plan' : period}`;
  const { data, msg } = usePage<Data>(`/api/admin/swimmers?${query}`);
  const set = (p: Partial<Filters>) => { setF((x) => ({ ...x, ...p })); setLimit(40); };

  const list = useMemo(() => {
    if (!data) return [];
    const words = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const soon = addDays(data.today, 7), stale = addDays(data.today, -14);
    const out = data.swimmers.filter((s) => {
      const hay = `${s.name} ${s.family} ${s.accountCode} ${s.phone} ${s.phone.replace(/\D/g, '')}`.toLowerCase();
      const ev = f.event ? s.events.find((e) => e.id === Number(f.event)) : undefined;
      return words.every((w) => hay.includes(w))
        && (!f.family || s.accountId === Number(f.family)) && (!f.venue || s.venueId === Number(f.venue) || s.slots.some((x) => x.branchId === Number(f.venue))) && (!f.squad || s.squad === f.squad)
        // Day, time and slot must match on the same session.
        && (!(f.day || f.time || f.slot) || s.slots.some((x) => (!f.day || x.dayOfWeek === Number(f.day)) && (!f.time || x.startTime === f.time) && (!f.slot || x.id === Number(f.slot))))
        && (!f.pay || (f.pay === 'owes' ? s.familyBalanceKes > 0 : f.pay === 'clear' ? s.familyBalanceKes <= 0 : s.paid !== null && !s.paid.all))
        && (!f.att || (f.att === 'low' ? s.rate !== null && s.rate < 60 : f.att === 'good' ? s.rate !== null && s.rate >= 80 : f.att === 'unmarked' ? s.unmarked > 0 : !!s.plan && s.plan.startDate <= stale && (!s.lastCame || s.lastCame < stale)))
        && (!f.plan || (f.plan === 'none' ? !s.plan || s.plan.endDate < data.today : f.plan === 'ending' ? !!s.plan && s.plan.endDate >= data.today && s.plan.endDate <= soon : !!s.plan && s.plan.endDate >= data.today))
        && (!f.event || (!!ev && (!f.reply || ev.reply === f.reply)));
    });
    const by: Record<string, (a: Swimmer, b: Swimmer) => number> = {
      name: (a, b) => a.name.localeCompare(b.name), family: (a, b) => a.family.localeCompare(b.family) || a.name.localeCompare(b.name), low: (a, b) => (a.rate ?? 101) - (b.rate ?? 101), most: (a, b) => b.attended - a.attended,
      balance: (a, b) => b.familyBalanceKes - a.familyBalanceKes, ending: (a, b) => (a.plan?.endDate ?? '9').localeCompare(b.plan?.endDate ?? '9'),
    };
    return [...out].sort(by[sort]!);
  }, [data, f, sort]);

  if (!data) return <><Notice msg={msg} />{!msg && <div className="h-64 animate-pulse rounded-2xl bg-slate-200" />}</>;
  const slots = uniq(data.swimmers.flatMap((s) => s.slots.map((x) => x.id))).map((id) => data.swimmers.flatMap((s) => s.slots).find((x) => x.id === id)!)
    .filter((x) => (!f.day || x.dayOfWeek === Number(f.day)) && (!f.time || x.startTime === f.time) && (!f.venue || x.branchId === Number(f.venue))).sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime));
  const times = uniq(data.swimmers.flatMap((s) => s.slots.map((x) => x.startTime))).sort();
  const on = (Object.keys(F0) as Array<keyof Filters>).filter((k) => k !== 'q' && f[k]).length;
  const sum = (k: 'signedUp' | 'attended' | 'missed' | 'upcoming') => list.reduce((n, s) => n + s[k], 0);
  const marked = sum('attended') + sum('missed');
  const owed = uniq(list.map((s) => s.accountId)).reduce((n, id) => n + Math.max(0, list.find((s) => s.accountId === id)!.familyBalanceKes), 0);
  const ev = f.event ? data.events.find((e) => e.id === Number(f.event)) : undefined;
  const replies = (r: Reply['reply']) => list.filter((s) => s.events.some((e) => e.id === ev?.id && e.reply === r)).length;
  const pick = (k: keyof Filters, label: string, options: Array<[string, string]>, any = 'All') => (
    <label className={labelCls}>{label}<select className={inputCls} value={f[k]} onChange={(e) => set({ [k]: e.target.value, ...(k === 'event' && !e.target.value ? { reply: '' } : {}), ...(['day', 'time', 'venue'].includes(k) ? { slot: '' } : {}) })}><option value="">{any}</option>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
  );
  const download = () => {
    const head = ['Swimmer', 'Family', 'Account', 'Phone', 'Venue', 'Squad', 'Training times', 'Sessions a week', 'From', 'To', 'Signed up', 'Attended', 'Missed', 'Told us away', 'Not marked', 'To come', 'Extra', 'Attendance %', 'Last came', 'Family balance (KES)', ...(ev ? [`${ev.title}: answer`, 'Days', 'Note'] : [])];
    const rows = list.map((s) => { const e = s.events.find((x) => x.id === ev?.id); return [s.name, s.family, s.accountCode, s.phone, data.venues.find((v) => v.id === s.venueId)?.name, s.squad, s.slots.map(slotText).join('; '), s.plan?.sessionsPerWeek, s.period?.from, s.period?.to, s.signedUp, s.attended, s.missed, s.reported, s.unmarked, s.upcoming, s.extra, s.rate, s.lastCame, s.familyBalanceKes, ...(ev ? [e ? REPLY[e.reply] : '', e?.dates.join('; '), e?.note] : [])]; });
    const url = URL.createObjectURL(new Blob(['\ufeff' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = `orion-swimmers-${data.today}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  return (
    <div className="space-y-4">
      <Title title="Swimmers" text="Sessions signed up for, attendance, payments and gala answers. Only admins see this page." />
      <Notice msg={msg} />
      <input type="search" aria-label="Search" placeholder="Search swimmer, parent, phone or account" className={inputCls} value={f.q} onChange={(e) => set({ q: e.target.value })} />
      <div className="flex gap-2">
        <button type="button" aria-expanded={more} className={`${secondary} inline-flex flex-1 items-center justify-center gap-2 sm:flex-none`} onClick={() => setMore(!more)}><SlidersHorizontal className="h-4 w-4" />Filters{on ? ` (${on})` : ''}</button>
        {(on > 0 || f.q) && <button type="button" className={secondary} onClick={() => { setF(F0); setLimit(40); }}>Clear</button>}
        <button type="button" aria-label="Download this list for Excel" disabled={list.length === 0} className={`${secondary} inline-flex items-center gap-2`} onClick={download}><Download className="h-4 w-4" /><span className="hidden sm:inline">Excel</span></button>
      </div>
      {more && (
        <div className={`${card} grid grid-cols-2 gap-3 lg:grid-cols-4`}>
          {pick('family', 'Family', uniq(data.swimmers.map((s) => s.accountId)).map((id) => { const s = data.swimmers.find((x) => x.accountId === id)!; return [String(id), `${s.family} (${s.accountCode})`] as [string, string]; }).sort((a, b) => a[1].localeCompare(b[1])))}
          {pick('squad', 'Squad', uniq(data.swimmers.map((s) => s.squad).filter(Boolean)).sort().map((x) => [x, x]))}
          {pick('venue', 'Venue', data.venues.map((v) => [String(v.id), v.name]))}
          {pick('day', 'Training day', DAY_ORDER.map((d) => [String(d), DAY_LONG[d]!]))}
          {pick('time', 'Start time', times.map((t) => [t, clock12(t)]))}
          {pick('slot', 'Training slot', slots.map((s) => [String(s.id), `${slotText(s)}, ${s.title}`]))}
          {pick('pay', 'Payment', [['owes', 'Family owes money'], ['part', 'Sessions not fully paid'], ['clear', 'Nothing owed']])}
          {pick('att', 'Attendance', [['low', 'Under 60%'], ['good', '80% or more'], ['away', 'Not seen for 2 weeks'], ['unmarked', 'Has sessions not marked']])}
          {pick('plan', 'Subscription', [['active', 'Running'], ['ending', 'Ends within 7 days'], ['none', 'None or ended']])}
          {pick('event', 'Gala, competition, trip or camp', data.events.map((e) => [String(e.id), `${e.title}, ${dateLabel(e.eventDate)}`]), 'Any')}
          {f.event && pick('reply', 'Their answer', Object.entries(REPLY), 'Any answer')}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <label className={labelCls}>Count sessions for<select className={inputCls} value={period} onChange={(e) => setPeriod(e.target.value)}><option value="plan">Their subscription</option><option value="month">This month</option><option value="last_month">Last month</option><option value="custom">Dates I choose</option></select></label>
        <label className={labelCls}>Sort by<select className={inputCls} value={sort} onChange={(e) => setSort(e.target.value)}><option value="name">Name</option><option value="family">Family</option><option value="low">Lowest attendance</option><option value="most">Most attended</option><option value="ending">Subscription ending first</option><option value="balance">Highest balance</option></select></label>
        {period === 'custom' && <><label className={labelCls}>From<input type="date" className={inputCls} value={dates.from} onChange={(e) => setDates({ ...dates, from: e.target.value })} /></label><label className={labelCls}>To<input type="date" min={dates.from} className={inputCls} value={dates.to} onChange={(e) => setDates({ ...dates, to: e.target.value })} /></label></>}
      </div>
      <section aria-label="Totals for this list" className="rounded-2xl bg-[#0B1F3A] p-4 text-white">
        <p className="text-sm font-semibold">{list.length} swimmer{list.length === 1 ? '' : 's'} from {uniq(list.map((s) => s.accountId)).length} famil{uniq(list.map((s) => s.accountId)).length === 1 ? 'y' : 'ies'}</p>
        <dl className="mt-3 grid grid-cols-3 gap-3 sm:grid-cols-5">
          {([['Signed up', sum('signedUp')], ['Attended', sum('attended')], ['To come', sum('upcoming')], ['Attendance', marked ? `${Math.round((sum('attended') * 100) / marked)}%` : 'None yet'], ['Owed', kes(owed)]] as const).map(([k, v]) => <div key={k}><dt className="text-xs text-slate-300">{k}</dt><dd className="font-mono-num text-base font-bold text-cyan-300">{v}</dd></div>)}
        </dl>
        {ev && <p className="mt-3 border-t border-white/15 pt-3 text-sm">{ev.title}: <strong>{replies('going')}</strong> coming, <strong>{replies('declined')}</strong> not coming, <strong>{replies('none')}</strong> no answer yet</p>}
      </section>
      {list.length === 0 && <p className={`${card} text-sm text-slate-600`}>No swimmers match. Try fewer filters.</p>}
      <ul className="grid gap-2">
        {list.slice(0, limit).map((s) => {
          const e = s.events.find((x) => x.id === ev?.id);
          const isOpen = open === s.id;
          return (
            <li key={s.id} className="rounded-2xl border border-slate-200 bg-white">
              <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : s.id)} className="flex w-full items-start gap-3 p-4 text-left">
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-[#0B1F3A]">{s.name}</span>
                  <span className="block text-xs text-slate-600">{[s.family, s.squad].filter(Boolean).join(', ')}</span>
                  <span className="mt-1 block text-sm text-slate-800">{s.signedUp > 0 ? <><strong>{s.attended}</strong> attended of <strong>{s.signedUp}</strong> signed up{s.rate !== null && <span className="block text-xs text-slate-600">Came to {s.rate}% of sessions marked so far</span>}</> : s.plan ? 'No sessions in this period' : 'No subscription'}</span>
                  {ev && e && <span className={`block text-xs font-semibold ${e.reply === 'going' ? 'text-emerald-700' : e.reply === 'declined' ? 'text-red-700' : 'text-amber-800'}`}>{REPLY[e.reply]}{e.dates.length > 0 && `: ${e.dates.map(dateLabel).join(', ')}`}</span>}
                  {ev && e?.note && <span className="block text-xs text-slate-700">Note: {e.note}</span>}
                </span>
                {s.familyBalanceKes > 0 && <span className="shrink-0 rounded-full bg-amber-100 px-2 py-1 text-[11px] font-semibold text-amber-900">Owes {kes(s.familyBalanceKes)}</span>}
                <ChevronDown className={`mt-1 h-4 w-4 shrink-0 text-slate-500 ${isOpen ? 'rotate-180' : ''}`} />
              </button>
              {isOpen && <Detail s={s} d={data} query={query} onFamily={() => { set({ ...F0, family: String(s.accountId) }); setMore(true); window.scrollTo({ top: 0 }); }} />}
            </li>
          );
        })}
      </ul>
      {list.length > limit && <button type="button" className={`${secondary} w-full`} onClick={() => setLimit(limit + 40)}>Show more ({list.length - limit} left)</button>}
    </div>
  );
}

const Detail: React.FC<{ s: Swimmer; d: Data; query: string; onFamily: () => void }> = ({ s, d, query, onFamily }) => {
  const [lines, setLines] = useState<Array<SessionLine & { title: string; startTime: string }> | null>(null);
  const [show, setShow] = useState(false);
  useEffect(() => { if (!show) return; let live = true; setLines(null); authFetch(`/api/admin/swimmers/${s.id}/sessions?${query}`).then((r) => r.json()).then((x) => { if (live) setLines(x.sessions ?? []); }).catch(() => { if (live) setLines([]); }); return () => { live = false; }; }, [show, s.id, query]);
  const facts: Array<[string, React.ReactNode]> = [
    ['Status', STAGE_LABEL[s.stage]],
    ['Venue', d.venues.find((v) => v.id === s.venueId)?.name ?? ''],
    ...(s.group ? [['Group', s.group] as [string, string]] : []),
    ['Training times', s.slots.length ? s.slots.map((x) => `${slotText(x)}${x.toConfirm ? ' (to confirm)' : ''}`).join(', ') : 'None picked'],
    ['Subscription', s.plan ? `${s.plan.sessionsPerWeek} a week, ${dateLabel(s.plan.startDate)} to ${dateLabel(s.plan.endDate)}` : 'None'],
    ['Paid sessions', s.paid === null ? 'No running subscription' : s.paid.all ? 'All paid' : s.paid.until ? `Paid up to ${dateLabel(s.paid.until)}` : 'Deposit not paid'],
    ['Family balance', kes(s.familyBalanceKes)],
    ['Last came', s.lastCame ? dateLabel(s.lastCame) : 'No attendance in this period'],
  ];
  const counts: Array<[string, number]> = [['Signed up', s.signedUp], ['Attended', s.attended], ['Missed', s.missed], ['Told us away', s.reported], ['To come', s.upcoming], ['Not marked', s.unmarked], ['Extra', s.extra]];
  return (
    <div className="space-y-4 border-t border-slate-100 p-4">
      <dl className="grid grid-cols-4 gap-x-2 gap-y-3">{counts.map(([k, v]) => <div key={k}><dt className="text-[11px] leading-tight text-slate-600">{k}</dt><dd className="font-mono-num text-lg font-bold text-[#0B1F3A]">{v}</dd></div>)}</dl>
      {s.late > 0 && <p className="text-xs text-slate-600">{s.late} of those attended were late.</p>}
      <dl className="space-y-1.5 text-sm">{facts.map(([k, v]) => <div key={k} className="grid grid-cols-[7.5rem_1fr] gap-2"><dt className="text-slate-600">{k}</dt><dd className="text-[#0B1F3A]">{v}</dd></div>)}</dl>
      {s.events.length > 0 && (
        <div><h3 className="text-sm font-bold text-[#0B1F3A]">Galas, competitions, trips and camps</h3>
          <ul className="divide-y divide-slate-100">{s.events.map((r) => { const e = d.events.find((x) => x.id === r.id)!; return <li key={r.id} className="py-2 text-sm"><span className="font-semibold text-[#0B1F3A]">{e.title}</span>, {dateLabel(e.eventDate)}<span className={`block text-xs font-semibold ${r.reply === 'going' ? 'text-emerald-700' : r.reply === 'declined' ? 'text-red-700' : 'text-amber-800'}`}>{REPLY[r.reply]}{r.payment && `, ${PAYMENT[r.payment] ?? r.payment}`}</span>{r.dates.length > 0 && <span className="block text-xs text-slate-600">Days: {r.dates.map(dateLabel).join(', ')}</span>}{r.note && <span className="block text-xs text-slate-700">Note: {r.note}</span>}</li>; })}</ul></div>
      )}
      <button type="button" aria-expanded={show} className={`${chip(show)} w-full`} onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'} each session</button>
      {show && (lines === null ? <p className="text-sm text-slate-600">Loading…</p> : lines.length === 0 ? <p className="text-sm text-slate-600">No sessions in this period.</p>
        : <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto">{lines.map((l) => <li key={`${l.slotId}${l.date}`} className="flex justify-between gap-3 py-2 text-sm"><span>{DAY_SHORT[dayOfWeekOf(l.date)]} {dateLabel(l.date)}, {clock12(l.startTime)}</span><span className={`shrink-0 font-semibold ${STATE[l.state][1]}`}>{STATE[l.state][0]}{l.extra && ' (extra)'}</span></li>)}</ul>)}
      <div className="grid grid-cols-2 gap-2">
        <Link to={`/admin/clients/${s.accountId}`} className={`${primary} flex items-center justify-center`}>Open client</Link>
        <button type="button" className={secondary} onClick={onFamily}>Whole family</button>
        {s.phone && <a href={`tel:${s.phone.replace(/[^\d+]/g, '')}`} className={`${secondary} col-span-2 flex items-center justify-center gap-2`}><Phone className="h-4 w-4 text-[#0284C7]" />Call {s.family}</a>}
      </div>
    </div>
  );
};
