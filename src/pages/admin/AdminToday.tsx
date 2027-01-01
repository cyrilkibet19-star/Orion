import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, ClipboardCheck, Inbox, ListChecks, Phone, Search, Sparkles, Ticket, UserPlus, Waves } from 'lucide-react';
import { useCapabilities } from '../../lib/authContext';
import { ActivationRequests } from '../../components/ActivationRequests';
import { CalendarPanel } from '../../components/CalendarBoard';
import { authFetch } from '../../lib/firebase';
import { dayOfWeekOf, todayInNairobi } from '../../shared/slots';

interface Slot { id: number; title: string; startTime: string; endTime: string; dayOfWeek: number; effectiveFrom: string; effectiveTo: string | null; status: string; bookedCount: number; capacity: number; branchId: number }

export default function AdminToday() {
  const today = todayInNairobi();
  const { has } = useCapabilities();
  const [slots, setSlots] = useState<Slot[] | null>(null);
  useEffect(() => {
    authFetch('/api/staff/slots').then((r) => r.json()).then((d) => setSlots(d.slots ?? [])).catch(() => setSlots([]));
  }, []);
  const shop = has('admin:shop');
  const [toCall, setToCall] = useState(0);
  useEffect(() => { if (shop) authFetch('/api/admin/shop/to-call').then((r) => r.json()).then((d) => setToCall(d.toCall ?? 0)).catch(() => {}); }, [shop]);
  const todays = (slots ?? []).filter((s) => s.status === 'active' && s.dayOfWeek === dayOfWeekOf(today) && today >= s.effectiveFrom && (!s.effectiveTo || today <= s.effectiveTo)).sort((a, b) => a.startTime.localeCompare(b.startTime));
  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-xl font-bold text-[#0B1F3A]">Today</h1>
        <p className="text-sm text-slate-600">{new Date(`${today}T00:00:00Z`).toLocaleDateString('en-KE', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
      </div>
      {toCall > 0 && <Link to="/admin/shop" className="flex min-h-14 items-center gap-3 rounded-xl bg-[#0284C7] px-4 text-sm font-bold text-white"><Phone className="h-5 w-5 shrink-0" />{toCall} new shop order{toCall === 1 ? '' : 's'}: call the customer</Link>}
      {has('admin:account_approve') && <ActivationRequests />}
      <nav aria-label="Quick actions" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {([['/admin/swimmers', Search, 'Swimmers', 'admin:insights'], ['/admin/assisted', UserPlus, 'Help a client sign up', 'admin:assisted_onboard'], ['/admin/inbox', Inbox, 'Client approvals', 'admin:inbox'], ['/admin/slot-picks', ListChecks, 'Slot picks', 'ops:slots_manage'], ['/admin/special-sessions', Sparkles, 'Special session', 'ops:special_sessions'], ['/admin/pool-fees', Ticket, 'Pool charges', 'pool:tracking']] as const).filter((x) => has(x[3])).map(([to, Icon, text]) => (
          <Link key={to} to={to} className="flex min-h-16 items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold leading-tight text-[#0B1F3A]"><Icon className="h-5 w-5 shrink-0 text-[#0284C7]" />{text}</Link>
        ))}
      </nav>
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between"><h2 className="flex items-center gap-2 font-display text-base font-bold text-[#0B1F3A]"><Waves className="h-4 w-4 text-[#0284C7]" />Today’s sessions</h2>
            <Link to="/admin/attendance" className="text-xs font-semibold text-[#0284C7] hover:underline">Take register</Link></div>
          {slots === null && <p className="mt-3 text-sm text-slate-500">Loading…</p>}
          {slots !== null && todays.length === 0 && <p className="mt-3 text-sm text-slate-500">No sessions scheduled today.</p>}
          <ul className="mt-3 space-y-2">
            {todays.map((s) => <li key={s.id} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm"><span className="font-medium text-[#0B1F3A]">{s.title}</span><span className="text-xs text-slate-500">{s.startTime}–{s.endTime} · {s.bookedCount}/{s.capacity}</span></li>)}
          </ul>
        </section>
        <CalendarPanel fullPath="/admin/calendar" />
      </div>
      <div className="flex flex-wrap gap-3 text-sm font-semibold">
        <Link to="/admin/slots" className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[#0B1F3A]"><Waves className="h-4 w-4" />Slots</Link>
        <Link to="/admin/attendance" className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[#0B1F3A]"><ClipboardCheck className="h-4 w-4" />Attendance</Link>
        <Link to="/admin/calendar" className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[#0B1F3A]"><CalendarDays className="h-4 w-4" />Calendar</Link>
      </div>
    </div>
  );
}
