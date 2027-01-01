import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, Calendar, CalendarDays, CalendarX, Phone, CreditCard, ExternalLink, FileSignature, HeartPulse, Megaphone, RefreshCw, ShoppingBag, UserPlus, Waves } from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { useLiveRefresh } from '../../lib/api';
import { useAuth } from '../../lib/authContext';
import { CalendarPanel } from '../../components/CalendarBoard';
import { ContactCard } from '../../components/ContactCard';
import { ConfirmEmail } from '../../components/ConfirmEmail';
import { PhoneAlerts } from '../../components/PhoneAlerts';
import PoolChargesNotice from '../../components/PoolChargesNotice';
import { slotTime, type PlanData } from '../../components/TrainingDays';
import { dateLabel } from '../../shared/billing';
import { STAGE_LABEL, STAGE_STEPS, swimmerStatusLabel, type OnboardingStage } from '../../shared/onboarding';

export interface ParentOverviewData {
  account: { branchId: number; accountCode: string; guardianName: string; onboardingStatus: string; statusReason: string } | null;
  stage: OnboardingStage;
  documents: { signed: number; total: number };
  notices: Array<{ id: number; subject: string; message: string; createdAt: string }>;
  attendance: Array<{ swimmerId: number; sessionDate: string; status: string }>;
  swimmers: Array<{ id: number; firstName: string; lastName: string; dob: string; swimCloudUrl: string; currentGroupId: number | null; enrolmentStatus: string }>;
  swimmerAssessments?: Array<{ id: number; swimmerId: number; status: string; scheduledFor: string; coachName: string; venueName: string }>;
  groups: Array<{ id: number; name: string }>;
  policy: { version: number; changeNote: string; unread: boolean } | null;
  balanceKes: number;
  creditKes: number;
  pushKey: string | null;
}

const ATT_STYLE: Record<string, string> = { present: 'bg-emerald-100 text-emerald-800', late: 'bg-amber-100 text-amber-800', absent: 'bg-rose-100 text-rose-800', excused: 'bg-slate-200 text-slate-700' };
const names = (list: Array<{ firstName: string }>) => list.map((s) => s.firstName).join(' and ');

export default function ParentHome() {
  const { session } = useAuth();
  const [data, setData] = useState<ParentOverviewData | null>(null);
  const [plan, setPlan] = useState<PlanData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await authFetch('/api/parent/overview');
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Unable to load your portal.');
      setData(d);
      setError(null);
      if (d.account) {
        const p = await authFetch('/api/parent/plan');
        if (p.ok) setPlan(await p.json());
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load your portal.');
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(load);

  if (!data) {
    if (error) return <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>;
    return <div className="space-y-4"><div className="h-24 animate-pulse rounded-2xl bg-slate-200" /><div className="h-36 animate-pulse rounded-2xl bg-slate-200" /></div>;
  }

  const { account: acc, stage } = data;
  const at = STAGE_STEPS.findIndex((s) => s.key === stage);
  const docsLeft = data.documents.total - data.documents.signed;
  const joining = !acc || stage === 'draft' || stage === 'info_requested';
  const closed = stage === 'rejected' || stage === 'closed';
  const needDays = plan?.swimmers.filter((s) => s.needsDays) ?? [];
  const renew = plan?.swimmers.filter((s) => s.renewalDue) ?? [];
  const leftToPick = plan?.swimmers.filter((s) => s.daysLeftToPick > 0) ?? [];

  // What the family has to do now, most urgent first.
  const todo: Array<{ to: string; icon: React.ElementType; title: string; text: string }> = [];
  if (joining) todo.push({ to: '/parent/onboarding', icon: ArrowRight, title: stage === 'info_requested' ? 'Orion needs more information' : 'Finish signing up', text: stage === 'info_requested' && acc?.statusReason ? acc.statusReason : 'Five short steps.' });
  if (!joining && !closed) {
    if (docsLeft > 0) todo.push({ to: '/parent/documents', icon: FileSignature, title: `Sign ${docsLeft} document${docsLeft === 1 ? '' : 's'}`, text: 'Your details are already filled in.' });
    if (needDays.length > 0) todo.push({ to: '/parent/training', icon: Waves, title: `Pick training days for ${names(needDays)}`, text: 'Training starts once days are picked.' });
    if (leftToPick.length > 0) todo.push({ to: '/parent/training', icon: Waves, title: `Pick another day for ${names(leftToPick)}`, text: 'Already paid for in the plan.' });
    if (renew.length > 0) todo.push({ to: '/parent/training', icon: RefreshCw, title: `Renew training for ${names(renew)}`, text: renew[0]!.expiredOn ? `The plan ended on ${dateLabel(renew[0]!.expiredOn)}.` : `The plan ends on ${dateLabel(renew[0]!.plan!.endDate)}.` });
    if (data.policy?.unread) todo.push({ to: '/parent/policies', icon: BookOpen, title: data.policy.version > 1 ? 'Club policies were updated' : 'Read the club policies', text: data.policy.changeNote || 'A few minutes. Then tap to confirm.' });
    const dues = plan?.dues;
    if (data.balanceKes > 0) todo.push(dues && dues.depositKes > 0
      ? { to: '/parent/payments', icon: CreditCard, title: `Pay the KES ${Math.min(dues.depositKes, data.balanceKes).toLocaleString()} deposit to start training`, text: `Or pay the full KES ${data.balanceKes.toLocaleString()} now. The rest is due by ${dateLabel(dues.dueDate!)}.` }
      : { to: '/parent/payments', icon: CreditCard, title: `Pay KES ${data.balanceKes.toLocaleString()}`, text: dues?.dueDate ? `${dues.dueDate < plan!.today ? 'This was due' : 'Due'} by ${dateLabel(dues.dueDate)}. Only paid sessions are active.` : 'Pay, then send us the confirmation.' });
  }
  const suggestions = plan && !closed
    ? plan.slots.filter((s) => s.level === 'recommended' && plan.swimmers.some((w) => w.programmeId === s.programmeId) && !plan.swimmers.some((w) => w.picks.some((p) => p.slotId === s.id))).slice(0, 4)
    : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-4 rounded-2xl bg-[#0B1F3A] p-5 text-white sm:flex-row sm:items-center sm:p-6">
        <div>
          <div className="text-xs font-medium text-cyan-300">{acc ? `Account ${acc.accountCode}` : 'New family'} · {STAGE_LABEL[stage]}</div>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight">Welcome, {acc?.guardianName ?? 'to Orion'}</h1>
        </div>
        <Link to="/parent/payments" className="flex items-center justify-between gap-5 rounded-xl bg-white/10 px-4 py-3">
          <span><span className="block text-xs text-slate-300">Balance</span><span className="font-mono-num text-lg font-bold text-cyan-300">KES {data.balanceKes.toLocaleString()}</span>
            {data.creditKes > 0 && <span className="block text-xs text-emerald-300">Credit KES {data.creditKes.toLocaleString()}</span>}</span>
          <span className="flex items-center gap-1 text-xs font-semibold">Payments <ArrowRight className="h-4 w-4" /></span>
        </Link>
      </div>
      {error && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Showing the last saved view. {error}</p>}

      {session && !session.emailVerified && <ConfirmEmail email={session.user.email}>We use it for your account and password.</ConfirmEmail>}

      {acc && <PhoneAlerts pushKey={data.pushKey} quiet />}

      {todo.length > 0 && (
        <section aria-label="To do" className="space-y-2">
          <h2 className="font-display text-base font-bold text-[#0B1F3A]">To do</h2>
          {todo.map(({ to, icon: Icon, title, text }, i) => (
            <Link key={title} to={to} className={`flex min-h-16 items-center gap-3 rounded-xl p-4 ${i === 0 ? 'bg-[#0284C7] text-white' : 'border border-sky-200 bg-white text-[#0B1F3A]'}`}>
              <Icon className={`h-5 w-5 shrink-0 ${i === 0 ? '' : 'text-[#0284C7]'}`} />
              <span className="min-w-0 flex-1"><span className="block text-sm font-bold">{title}</span><span className={`text-xs ${i === 0 ? 'text-sky-100' : 'text-slate-500'}`}>{text}</span></span>
              <ArrowRight className="h-4 w-4 shrink-0" />
            </Link>
          ))}
        </section>
      )}

      {plan?.active && (
        <section aria-label="Pool charges" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 sm:p-5">
          <h2 className="font-display text-base font-bold text-amber-950">Reminder: pool charges</h2>
          <p className="mt-1 text-sm text-amber-950">Pool charges are separate from your Orion fees. Pay the pool <strong>each day your swimmer trains</strong>, or <strong>upfront</strong> for the number of days you choose from your subscription.</p>
          {plan.swimmers.some((s) => (s.poolDaysLeft ?? 0) > 0) && <ul className="mt-2 text-sm text-amber-950">{plan.swimmers.filter((s) => (s.poolDaysLeft ?? 0) > 0).map((s) => <li key={s.id}><strong>{s.firstName}</strong>: {s.poolDaysLeft} pool day{s.poolDaysLeft === 1 ? '' : 's'} left in this subscription</li>)}</ul>}
          <p className="mt-2 text-sm text-amber-950">Paid upfront? Share the receipt with Orion so we can track your days and tell you when to top up.</p>
          <PoolChargesNotice branchId={acc?.branchId} className="mt-3 bg-white" />
        </section>
      )}

      {stage === 'draft' && data.swimmers.length === 0 && <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">Did Orion staff sign you up? You are signed in as <strong className="break-all">{session?.user.email}</strong>. If you gave them a different Google email, sign out and use that one.</p>}

      {acc && (
        <nav aria-label="Quick actions" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {([
            ['/parent/training#absences', CalendarX, "Can't come?"], ['/parent/training', Waves, 'Change training days'], ['/parent/payments', CreditCard, 'Pay or see receipts'], ['/parent/calendar', CalendarDays, 'Calendar'], ['/parent/events', Calendar, 'Galas and camps'],
            ['/parent/shop', ShoppingBag, 'Shop'], ['/parent/health', HeartPulse, 'Health information'], ['/parent/documents', FileSignature, 'Documents'], ['/parent/onboarding', UserPlus, 'Add a swimmer'], ['/parent/policies', BookOpen, 'Club policies'], ['/parent/contact', Phone, 'Contact us'],
          ] as const).map(([to, Icon, text]) => (
            <Link key={to} to={to} className="flex min-h-16 items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold leading-tight text-[#0B1F3A]"><Icon className="h-5 w-5 shrink-0 text-[#0284C7]" />{text}</Link>
          ))}
        </nav>
      )}

      {data.notices.length > 0 && (
        <section aria-label="Notices" className="rounded-2xl border border-sky-200 bg-sky-50 p-4 sm:p-5">
          <h2 className="flex items-center gap-2 font-display text-base font-bold text-[#0B1F3A]"><Megaphone className="h-4 w-4 text-[#0284C7]" />Notices from Orion</h2>
          <ul className="mt-2 divide-y divide-sky-100">
            {data.notices.slice(0, 3).map((n) => (
              <li key={n.id} className="py-2"><details><summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-[#0B1F3A]">{n.subject} <span className="font-normal text-slate-500">· {new Date(n.createdAt).toLocaleDateString()}</span></summary><p className="whitespace-pre-wrap pb-2 text-sm text-slate-700">{n.message}</p></details></li>
            ))}
          </ul>
          <Link to="/parent/notifications" className="inline-flex min-h-11 items-center text-sm font-semibold text-[#0284C7]">See all notifications</Link>
        </section>
      )}

      {at >= 0 && stage !== 'placed' && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-base font-bold text-[#0B1F3A]">Your progress</h2>
            <Link to="/parent/onboarding" className="text-xs font-semibold text-[#0284C7]">Details</Link>
          </div>
          {acc?.statusReason && <p className="mt-1 text-xs text-slate-600">Note from Orion: {acc.statusReason}</p>}
          <div className="mt-3 grid grid-cols-4 gap-2">
            {STAGE_STEPS.map((s, i) => <div key={s.key}><div className={`h-2 rounded-full ${i <= at ? 'bg-[#0284C7]' : 'bg-slate-200'}`} /><div className={`mt-1.5 text-[11px] font-medium ${i <= at ? 'text-[#0B1F3A]' : 'text-slate-400'}`}>{s.label}</div></div>)}
          </div>
        </section>
      )}
      {stage === 'rejected' && <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">Your application was not approved. {acc?.statusReason}</p>}

      <section className="space-y-3">
        <h2 className="font-display text-lg font-bold text-[#0B1F3A]">Your swimmers</h2>
        {data.swimmers.length === 0 && <p className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">No swimmers yet.</p>}
        <div className="grid gap-3 lg:grid-cols-2">
          {data.swimmers.map((sw) => {
            const grp = data.groups.find((g) => g.id === sw.currentGroupId);
            const booked = data.swimmerAssessments?.find((a) => a.swimmerId === sw.id && a.status === 'scheduled');
            const marks = data.attendance.filter((a) => a.swimmerId === sw.id).slice(0, 4);
            const mine = plan?.swimmers.find((x) => x.id === sw.id);
            return (
              <article key={sw.id} className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="font-display text-lg font-bold text-[#0B1F3A]">{sw.firstName} {sw.lastName}</h3>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${grp ? 'bg-emerald-100 text-emerald-800' : 'bg-sky-100 text-sky-800'}`}>{swimmerStatusLabel(sw.enrolmentStatus)}</span>
                </div>
                {(grp || mine?.programmeName) && <p className="mt-0.5 text-xs text-slate-500">{grp?.name ?? mine?.programmeName}</p>}
                {booked && <p className="mt-2 rounded-lg bg-violet-50 p-2.5 text-sm text-violet-900">Assessment: {booked.scheduledFor}{booked.venueName ? ` at ${booked.venueName}` : ''}, with {booked.coachName}</p>}
                {mine && mine.picks.length > 0 && <ul className="mt-2 space-y-1 text-sm text-slate-700">{mine.picks.filter((p) => p.status === 'booked').map((p) => <li key={p.bookingId}>{slotTime(p)}{p.confirmation === 'awaiting' && <span className="text-xs text-amber-700"> (to be confirmed)</span>}</li>)}</ul>}
                {marks.length > 0 && <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Recent attendance">{marks.map((m) => <span key={m.sessionDate + m.status} className={`rounded px-2 py-1 text-[11px] font-semibold ${ATT_STYLE[m.status] ?? ''}`}>{m.sessionDate.slice(5)} {m.status}</span>)}</div>}
                <div className="mt-2 flex flex-wrap gap-x-5">
                  <Link to="/parent/training" className="inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-[#0284C7]"><Waves className="h-3.5 w-3.5" />{mine?.picks.length ? 'Change days' : 'Pick days'}</Link>
                  {sw.swimCloudUrl && <a href={sw.swimCloudUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-[#0284C7]">SwimCloud <ExternalLink className="h-3.5 w-3.5" /></a>}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {suggestions.length > 0 && (
        <section className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 sm:p-5">
          <h2 className="font-display text-base font-bold text-[#0B1F3A]">Recommended times with space</h2>
          <ul className="mt-2 space-y-1.5 text-sm text-slate-700">{suggestions.map((s) => <li key={s.id}>{slotTime(s)} <span className="text-xs text-slate-500">{s.title}</span></li>)}</ul>
          <Link to="/parent/training" className="mt-2 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-[#0284C7]">Add a day <ArrowRight className="h-4 w-4" /></Link>
        </section>
      )}

      <CalendarPanel fullPath="/parent/calendar" />
      <ContactCard />
    </div>
  );
}
