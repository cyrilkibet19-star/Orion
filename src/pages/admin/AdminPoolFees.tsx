import React, { useMemo, useState } from 'react';
import { Phone } from 'lucide-react';
import { Notice, Title, card, chip, digits, inputCls, kes, labelCls, primary, secondary, usePage } from '../../components/ui';
import { dateLabel } from '../../shared/billing';
import { POOL_BASIS_LABEL, type PoolChargeBasis } from '../../shared/config';
import { useLiveRefresh } from '../../lib/api';

interface DayRow { swimmerId: number; name: string; guardianName: string; phone: string; swam: boolean; status: 'paid_today' | 'covered' | 'to_pay' | 'expected_covered' | 'expected_to_pay'; left: number; upfront: boolean }
interface Swimmer { id: number; name: string; guardianName: string; phone: string; upfront: boolean; paidDays: number; usedDays: number; left: number; planEnd: string | null; planDaysLeft: number }
interface Log { id: number; swimmerId: number; name: string; kind: string; days: number; startDate: string; amountKes: number | null; reference: string; note: string; by: string; at: string; voided: boolean; voidReason: string }
interface Data { today: string; date: string; branchId: number; branches: Array<{ id: number; name: string }>; rates: Array<{ name: string; amountKes: number; basis: string }>; day: DayRow[]; topUps: number[]; swimmers: Swimmer[]; logs: Log[] }

const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
const TABS = [['day', 'Day list'], ['swimmers', 'Days left'], ['logs', 'Log']] as const;

export default function AdminPoolFees() {
  const [branch, setBranch] = useState(0);
  const [date, setDate] = useState('');
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('day');
  const [form, setForm] = useState<{ swimmerId: number; days: string; startDate: string; amountKes: string; reference: string; note: string } | null>(null);
  const [find, setFind] = useState('');
  const url = `/api/admin/pool-fees?${new URLSearchParams({ ...(branch ? { branchId: String(branch) } : {}), ...(date ? { date } : {}) }).toString()}`;
  const { data, msg, busy, send, load } = usePage<Data>(url);
  useLiveRefresh(load);
  const shown = useMemo(() => (data?.swimmers ?? []).filter((s) => `${s.name} ${s.guardianName}`.toLowerCase().includes(find.trim().toLowerCase())), [data, find]);
  if (!data) return <><Notice msg={msg} />{!msg && <div className="h-64 animate-pulse rounded-2xl bg-slate-200" />}</>;
  const log = (swimmerId: number) => {
    const s = data.swimmers.find((x) => x.id === swimmerId);
    setForm({ swimmerId, days: '', startDate: data.today, amountKes: '', reference: '', note: '' });
    if (s) setFind('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const payDay = (r: DayRow) => void send('POST', '/api/admin/pool-fees', { branchId: data.branchId, swimmerId: r.swimmerId, kind: 'daily', startDate: data.date }, `${r.name} is marked as paid for ${dateLabel(data.date)}.`);
  const chosen = form && data.swimmers.find((s) => s.id === form.swimmerId);
  const top = data.topUps.map((id) => data.swimmers.find((s) => s.id === id)!).filter(Boolean);
  const call = (phone: string, name: string) => phone && <a href={`tel:${phone.replace(/\s/g, '')}`} aria-label={`Call ${name}`} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-slate-300 text-[#0284C7]"><Phone className="h-4 w-4" /></a>;
  const row = (r: DayRow) => {
    const pay = r.status === 'to_pay' || r.status === 'expected_to_pay';
    const text = { paid_today: 'Paid for the day', covered: `Paid upfront, ${days(r.left)} left`, to_pay: r.upfront ? 'Upfront days finished. Pays for this day.' : 'Pays for this day', expected_covered: `Paid upfront, ${days(r.left)} left`, expected_to_pay: r.upfront ? 'Upfront days finished. Pays if they swim.' : 'Pays if they swim' }[r.status];
    return (
      <li key={r.swimmerId} className="flex items-center justify-between gap-2 py-2.5">
        <span className="min-w-0"><span className="block text-sm font-semibold text-[#0B1F3A]">{r.name}</span><span className={`text-xs ${pay ? 'text-amber-800' : 'text-emerald-800'}`}>{text}</span></span>
        {pay && <span className="flex shrink-0 gap-2">{call(r.phone, r.guardianName)}<button type="button" disabled={busy || data.date > data.today} className={secondary} onClick={() => payDay(r)}>Paid</button></span>}
      </li>
    );
  };
  const swam = data.day.filter((r) => r.swam), expected = data.day.filter((r) => !r.swam);
  return (
    <div className="space-y-5">
      <Title title="Pool charges" text="What families paid the pool, matched to the attendance register. Only staff see this. It never touches Orion balances.">
        {!form && <button type="button" className={primary} onClick={() => setForm({ swimmerId: 0, days: '', startDate: data.today, amountKes: '', reference: '', note: '' })}>Record upfront payment</button>}
      </Title>
      <Notice msg={msg} />
      {data.branches.length > 1 && <label className={labelCls}>Venue<select className={inputCls} value={data.branchId} onChange={(e) => { setBranch(Number(e.target.value)); setForm(null); }}>{data.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
      {data.rates.length > 0 && <p className="text-xs text-slate-600">{data.rates.map((r) => `${r.name}: ${kes(r.amountKes)} ${POOL_BASIS_LABEL[r.basis as PoolChargeBasis] ?? ''}`).join('. ')}</p>}

      {form && (
        <form className={`${card} space-y-3`} onSubmit={async (e) => {
          e.preventDefault();
          if (await send('POST', '/api/admin/pool-fees', { branchId: data.branchId, swimmerId: form.swimmerId, kind: 'upfront', days: Number(form.days), startDate: form.startDate, amountKes: form.amountKes === '' ? null : Number(form.amountKes), reference: form.reference, note: form.note }, `Saved ${days(Number(form.days))} for ${chosen?.name ?? 'the swimmer'}.`)) setForm(null);
        }}>
          <h2 className="font-display text-base font-bold text-[#0B1F3A]">Upfront payment to the pool</h2>
          <label className={labelCls}>Swimmer<select required className={inputCls} value={form.swimmerId || ''} onChange={(e) => setForm({ ...form, swimmerId: Number(e.target.value) })}><option value="">Choose…</option>{data.swimmers.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.guardianName})</option>)}</select></label>
          <div className="grid grid-cols-2 gap-3">
            <label className={labelCls}>Days paid for<input required inputMode="numeric" className={inputCls} value={form.days} onChange={(e) => setForm({ ...form, days: digits(e.target.value).slice(0, 3) })} /></label>
            <label className={labelCls}>First day it covers<input required type="date" className={inputCls} value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></label>
          </div>
          {chosen && chosen.planDaysLeft > 0 && <button type="button" className={chip(form.days === String(chosen.planDaysLeft))} onClick={() => setForm({ ...form, days: String(chosen.planDaysLeft) })}>All {days(chosen.planDaysLeft)} left in the plan (to {dateLabel(chosen.planEnd!)})</button>}
          <div className="grid grid-cols-2 gap-3">
            <label className={labelCls}>Amount (KES, optional)<input inputMode="numeric" className={inputCls} value={form.amountKes} onChange={(e) => setForm({ ...form, amountKes: digits(e.target.value) })} /></label>
            <label className={labelCls}>Receipt (optional)<input className={inputCls} maxLength={60} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></label>
          </div>
          <label className={labelCls}>Note (optional)<input className={inputCls} maxLength={300} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
          <div className="flex gap-2"><button type="button" className={secondary} onClick={() => setForm(null)}>Cancel</button><button type="submit" disabled={busy || !form.swimmerId || !Number(form.days)} className={`${primary} flex-1 sm:flex-none`}>Save</button></div>
        </form>
      )}

      {top.length > 0 && (
        <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4">
          <h2 className="font-display text-base font-bold text-amber-950">Time to top up or pay daily</h2>
          <ul className="mt-1 divide-y divide-amber-200">{top.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-2 py-2"><span className="text-sm"><span className="block font-semibold text-[#0B1F3A]">{s.name}</span><span className="text-xs text-amber-900">{s.left === 0 ? 'Upfront days finished' : `${days(s.left)} left`}, {days(s.planDaysLeft)} still to swim</span></span>
              <span className="flex shrink-0 gap-2">{call(s.phone, s.guardianName)}<button type="button" className={secondary} onClick={() => log(s.id)}>Top up</button></span></li>))}</ul>
        </section>
      )}

      <div role="group" aria-label="View" className="flex gap-2">{TABS.map(([k, t]) => <button key={k} type="button" aria-pressed={tab === k} className={`${chip(tab === k)} flex-1`} onClick={() => setTab(k)}>{t}</button>)}</div>

      {tab === 'day' && (
        <section className={`${card} space-y-3`}>
          <label className={labelCls}>Day<input type="date" className={inputCls} value={data.date} onChange={(e) => e.target.value && setDate(e.target.value)} /></label>
          {data.day.length === 0 && <p className="text-sm text-slate-600">Nobody swam or was booked at this venue on this day.</p>}
          {swam.length > 0 && <div><h2 className="text-sm font-bold text-[#0B1F3A]">Swam ({swam.length})</h2><ul className="divide-y divide-slate-100">{swam.map(row)}</ul></div>}
          {expected.length > 0 && <div><h2 className="text-sm font-bold text-[#0B1F3A]">Booked, not on the register yet ({expected.length})</h2><ul className="divide-y divide-slate-100">{expected.map(row)}</ul></div>}
          {data.day.length > 0 && <p className="text-xs text-slate-500">One pool day is used for each day a swimmer is marked present or late.</p>}
        </section>
      )}
      {tab === 'swimmers' && (
        <section className={`${card} space-y-3`}>
          <label className={labelCls}>Find a swimmer or parent<input className={inputCls} value={find} onChange={(e) => setFind(e.target.value)} /></label>
          {shown.length === 0 && <p className="text-sm text-slate-600">No swimmers found.</p>}
          <ul className="divide-y divide-slate-100">{shown.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-2 py-2.5"><span className="min-w-0"><span className="block text-sm font-semibold text-[#0B1F3A]">{s.name}</span><span className="text-xs text-slate-600">{s.upfront ? `${days(s.left)} left. Used ${s.usedDays} of ${s.paidDays}.` : 'Pays daily'}{s.planEnd ? ` ${days(s.planDaysLeft)} to swim by ${dateLabel(s.planEnd)}.` : ''}</span></span>
              <button type="button" className={`${secondary} shrink-0`} onClick={() => log(s.id)}>{s.upfront ? 'Top up' : 'Paid upfront'}</button></li>))}</ul>
        </section>
      )}
      {tab === 'logs' && (
        <section className={card}>
          {data.logs.length === 0 && <p className="text-sm text-slate-600">Nothing recorded yet.</p>}
          <ul className="divide-y divide-slate-100">{data.logs.map((l) => (
            <li key={l.id} className={`flex items-start justify-between gap-2 py-2.5 ${l.voided ? 'opacity-60' : ''}`}>
              <span className="min-w-0 text-xs text-slate-600"><span className="block text-sm font-semibold text-[#0B1F3A]">{l.name}: {l.kind === 'daily' ? `paid for ${dateLabel(l.startDate)}` : `${days(l.days)} upfront from ${dateLabel(l.startDate)}`}</span>
                {[l.amountKes === null ? '' : kes(l.amountKes), l.reference && `Receipt ${l.reference}`, l.note, `${l.by}, ${new Date(l.at).toLocaleDateString('en-KE')}`].filter(Boolean).join(' · ')}{l.voided && <strong className="block text-red-700">Removed: {l.voidReason}</strong>}</span>
              {!l.voided && <button type="button" disabled={busy} className="min-h-11 shrink-0 px-2 text-xs font-semibold text-red-700" onClick={() => { const reason = window.prompt('Why remove this entry?')?.trim(); if (reason) void send('POST', `/api/admin/pool-fees/${l.id}/void`, { reason }, 'Entry removed.'); }}>Remove</button>}
            </li>))}</ul>
        </section>
      )}
    </div>
  );
}
