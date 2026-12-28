import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Calendar, CreditCard, ExternalLink, FileSignature, HeartPulse, Megaphone, ShoppingBag } from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { useLiveRefresh } from '../../lib/api';
import { TrainingScheduleCard } from '../../components/TrainingScheduleCard';
import { CalendarPanel } from '../../components/CalendarBoard';
import { STAGE_LABEL, STAGE_STEPS, swimmerStatusLabel, type OnboardingStage } from '../../shared/onboarding';

export interface ParentOverviewData {
  account: { accountCode: string; guardianName: string; onboardingStatus: string; statusReason: string } | null;
  stage: OnboardingStage;
  documents: { signed: number; total: number };
  notices: Array<{ id: number; subject: string; message: string; createdAt: string }>;
  attendance: Array<{ swimmerId: number; sessionDate: string; status: string }>;
  swimmers: Array<{ id: number; firstName: string; lastName: string; dob: string; swimCloudUrl: string; currentGroupId: number | null; enrolmentStatus: string }>;
  swimmerAssessments?: Array<{ id: number; swimmerId: number; status: string; scheduledFor: string; coachName: string }>;
  venueFees: Array<{ id: number; venueName: string; description: string; amountKes: number }>;
  groups: Array<{ id: number; name: string; scheduleDay: string; scheduleTime: string; laneInfo: string; coachName: string }>;
  balanceKes: number;
}

const ATT_STYLE: Record<string, string> = { present: 'bg-emerald-100 text-emerald-800', late: 'bg-amber-100 text-amber-800', absent: 'bg-rose-100 text-rose-800', excused: 'bg-slate-200 text-slate-700' };

export default function ParentHome() {
  const [data, setData] = useState<ParentOverviewData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await authFetch('/api/parent/overview');
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Unable to load your portal.');
      setData(d);
      setError(null);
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

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-4 rounded-2xl bg-[#0B1F3A] p-5 text-white sm:flex-row sm:items-center sm:p-6">
        <div>
          <div className="text-xs font-medium text-cyan-300">{acc ? `Account ${acc.accountCode}` : 'New family'} · {STAGE_LABEL[stage]}</div>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight">Welcome, {acc?.guardianName ?? 'to Orion'}</h1>
        </div>
        <Link to="/parent/payments" className="flex items-center justify-between gap-5 rounded-xl bg-white/10 px-4 py-3">
          <span><span className="block text-xs text-slate-300">Balance</span><span className="font-mono-num text-lg font-bold text-cyan-300">KES {data.balanceKes.toLocaleString()}</span></span>
          <span className="flex items-center gap-1 text-xs font-semibold">Pay <ArrowRight className="h-4 w-4" /></span>
        </Link>
      </div>

      {joining && (
        <Link to="/parent/onboarding" className="flex items-center justify-between gap-3 rounded-xl bg-[#0284C7] p-4 text-white">
          <span><span className="block text-sm font-bold">{stage === 'info_requested' ? 'Orion needs more information' : 'Finish signing up'}</span>
            <span className="text-xs text-sky-100">{stage === 'info_requested' && acc?.statusReason ? acc.statusReason : 'Five short steps.'}</span></span>
          <ArrowRight className="h-5 w-5 shrink-0" />
        </Link>
      )}
      {!joining && docsLeft > 0 && stage !== 'rejected' && stage !== 'closed' && (
        <Link to="/parent/documents" className="flex items-center justify-between gap-3 rounded-xl bg-[#0284C7] p-4 text-white">
          <span><span className="block text-sm font-bold">{docsLeft} document{docsLeft === 1 ? '' : 's'} left to sign</span><span className="text-xs text-sky-100">Your details are already filled in.</span></span>
          <FileSignature className="h-5 w-5 shrink-0" />
        </Link>
      )}

      {data.notices.length > 0 && (
        <section aria-label="Notices" className="rounded-2xl border border-sky-200 bg-sky-50 p-4 sm:p-5">
          <h2 className="flex items-center gap-2 font-display text-base font-bold text-[#0B1F3A]"><Megaphone className="h-4 w-4 text-[#0284C7]" />Notices from Orion</h2>
          <ul className="mt-2 divide-y divide-sky-100">
            {data.notices.map((n) => (
              <li key={n.id} className="py-2"><details><summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-[#0B1F3A]">{n.subject} <span className="font-normal text-slate-500">· {new Date(n.createdAt).toLocaleDateString()}</span></summary><p className="whitespace-pre-wrap pb-2 text-sm text-slate-700">{n.message}</p></details></li>
            ))}
          </ul>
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
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold text-[#0B1F3A]">Your swimmers</h2>
          <Link to="/parent/onboarding" className="flex min-h-11 items-center text-xs font-semibold text-[#0284C7]">+ Add swimmer</Link>
        </div>
        {data.swimmers.length === 0 && <p className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">No swimmers yet.</p>}
        <div className="grid gap-3 lg:grid-cols-2">
          {data.swimmers.map((sw) => {
            const grp = data.groups.find((g) => g.id === sw.currentGroupId);
            const booked = data.swimmerAssessments?.find((a) => a.swimmerId === sw.id && a.status === 'scheduled');
            const marks = data.attendance.filter((a) => a.swimmerId === sw.id).slice(0, 4);
            return (
              <article key={sw.id} className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="font-display text-lg font-bold text-[#0B1F3A]">{sw.firstName} {sw.lastName}</h3>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${grp ? 'bg-emerald-100 text-emerald-800' : 'bg-sky-100 text-sky-800'}`}>{swimmerStatusLabel(sw.enrolmentStatus)}</span>
                </div>
                {grp && <p className="mt-1 text-sm text-slate-700">{grp.name}<span className="block text-xs text-slate-500">{grp.scheduleDay} {grp.scheduleTime} · {grp.laneInfo} · {grp.coachName}</span></p>}
                {!grp && booked && <p className="mt-1 text-sm text-slate-700">Assessment: {booked.scheduledFor}<span className="block text-xs text-slate-500">with {booked.coachName}</span></p>}
                {marks.length > 0 && <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Recent attendance">{marks.map((m) => <span key={m.sessionDate + m.status} className={`rounded px-2 py-1 text-[11px] font-semibold ${ATT_STYLE[m.status] ?? ''}`}>{m.sessionDate.slice(5)} {m.status}</span>)}</div>}
                <div className="mt-2 flex flex-wrap gap-x-5">
                  <Link to="/parent/health" className="inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-[#0284C7]"><HeartPulse className="h-3.5 w-3.5" />Health information</Link>
                  {sw.swimCloudUrl && <a href={sw.swimCloudUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-[#0284C7]">SwimCloud <ExternalLink className="h-3.5 w-3.5" /></a>}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <CalendarPanel fullPath="/parent/calendar" />

      <nav aria-label="Shortcuts" className="grid gap-3 sm:grid-cols-3">
        {([['/parent/payments', CreditCard, 'Payments and receipts'], ['/parent/shop', ShoppingBag, 'Team kit shop'], ['/parent/events', Calendar, 'Galas and camps']] as const).map(([to, Icon, text]) => (
          <Link key={to} to={to} className="flex min-h-14 items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-[#0B1F3A]"><Icon className="h-5 w-5 text-[#0284C7]" /><span className="flex-1">{text}</span><ArrowRight className="h-4 w-4 text-slate-400" /></Link>
        ))}
      </nav>

      {data.venueFees.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-900">
          <strong>Pool charges, paid at the venue.</strong> {data.venueFees[0]!.venueName}: KES {data.venueFees[0]!.amountKes.toLocaleString()} ({data.venueFees[0]!.description}). Not part of your Orion balance.
        </div>
      )}
      <TrainingScheduleCard />
    </div>
  );
}
