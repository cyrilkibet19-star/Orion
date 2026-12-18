import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Calendar, CreditCard, ExternalLink, ShoppingBag, UserCheck } from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { TrainingScheduleCard } from '../../components/TrainingScheduleCard';
import { CalendarPanel } from '../../components/CalendarBoard';

export interface ParentOverviewData {
  account: {
    id: number;
    accountCode: string;
    guardianName: string;
    guardianPhone: string;
    guardianEmail: string;
    onboardingStatus: string;
    statusReason: string;
    branchId: number;
    otpVerified: boolean;
  } | null;
  swimmers: Array<{
    id: number;
    firstName: string;
    lastName: string;
    dob: string;
    gender: string;
    swimCloudUrl: string;
    assessedLevel: string;
    currentGroupId: number | null;
    enrolmentStatus: string;
  }>;
  venueFees: Array<{
    id: number;
    venueName: string;
    description: string;
    amountKes: number;
    dueDate: string;
    note: string;
  }>;
  sessions: Array<{
    id: number;
    groupId: number;
    sessionDate: string;
    topic: string;
    coachName: string;
  }>;
  groups: Array<{
    id: number;
    name: string;
    scheduleDay: string;
    scheduleTime: string;
    laneInfo: string;
  }>;
  balanceKes: number;
}

const TRACKER_STEPS = [
  { key: 'draft', label: 'Draft' },
  { key: 'pending_approval', label: 'Submitted' },
  { key: 'approved', label: 'Approved' },
  { key: 'assessment_booked', label: 'Assessment Booked' },
  { key: 'placed', label: 'Placed' },
];

export default function ParentHome() {
  const [data, setData] = useState<ParentOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    authFetch('/api/parent/overview')
      .then((r) => r.json())
      .then((d) => {
        if (d.error) throw new Error(d.error);
        setData(d);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Unable to load portal'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-2xl bg-slate-200 animate-pulse" />
        <div className="grid md:grid-cols-3 gap-4">
          <div className="h-36 rounded-2xl bg-slate-200 animate-pulse" />
          <div className="h-36 rounded-2xl bg-slate-200 animate-pulse" />
          <div className="h-36 rounded-2xl bg-slate-200 animate-pulse" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
        {error}
      </div>
    );
  }

  const acc = data?.account;
  const currentStepIdx = Math.max(
    0,
    TRACKER_STEPS.findIndex((s) => s.key === (acc?.onboardingStatus ?? 'draft')),
  );

  return (
    <div className="space-y-6">
      {/* Household Header */}
      <div className="rounded-2xl bg-[#0B1F3A] text-white p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="text-xs text-cyan-300 font-medium">
            Account {acc?.accountCode ?? 'New Household'} ·{' '}
            {(acc?.onboardingStatus ?? 'draft').replace('_', ' ')}
          </div>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight">
            Welcome back, {acc?.guardianName ?? 'Guardian'}
          </h1>
          <p className="mt-1 text-sm text-slate-300">
            {data?.swimmers.length ?? 0} linked swimmer
            {(data?.swimmers.length ?? 0) === 1 ? '' : 's'} in your Orion household
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-white/10 px-4 py-2.5 text-right">
            <div className="text-xs text-slate-300">ORION Balance</div>
            <div className="font-mono-num text-lg font-bold text-cyan-300">
              KES {(data?.balanceKes ?? 0).toLocaleString()}
            </div>
          </div>
          <Link
            to="/parent/payments"
            className="rounded-xl bg-[#0284C7] px-4 py-3 text-xs font-semibold text-white hover:bg-[#06B6D4] transition-colors whitespace-nowrap"
          >
            Pay / Statements
          </Link>
        </div>
      </div>

      <CalendarPanel fullPath="/parent/calendar" />

      {/* Onboarding Status Tracker */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-bold text-[#0B1F3A]">
              Onboarding &amp; Placement Progress
            </h2>
            {acc?.statusReason && (
              <p className="mt-1 text-xs text-slate-600">Latest note: {acc.statusReason}</p>
            )}
          </div>
          <Link
            to="/parent/onboarding"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] hover:underline whitespace-nowrap"
          >
            <UserCheck className="h-3.5 w-3.5" />
            {acc?.onboardingStatus === 'draft' || acc?.onboardingStatus === 'info_requested'
              ? 'Complete Onboarding'
              : 'View Onboarding'}
          </Link>
          <Link to="/parent/documents" className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] hover:underline whitespace-nowrap">
            Sign documents
          </Link>
        </div>

        <div className="mt-4 grid grid-cols-5 gap-2">
          {TRACKER_STEPS.map((st, idx) => {
            const done = idx <= currentStepIdx;
            return (
              <div key={st.key} className="space-y-1.5">
                <div
                  className={`h-2 rounded-full ${
                    done ? 'bg-[#0284C7]' : 'bg-slate-200'
                  }`}
                />
                <div
                  className={`text-[11px] font-medium truncate ${
                    done ? 'text-[#0B1F3A]' : 'text-slate-400'
                  }`}
                >
                  {st.label}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Swimmers & Schedule */}
      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold text-[#0B1F3A]">Registered Swimmers</h2>
            <Link
              to="/parent/onboarding"
              className="text-xs font-semibold text-[#0284C7] hover:underline"
            >
              + Add Swimmer
            </Link>
          </div>

          {(data?.swimmers ?? []).length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center">
              <p className="text-sm text-slate-600">No swimmers registered yet.</p>
              <Link
                to="/parent/onboarding"
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white"
              >
                Start 8-Step Onboarding <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          ) : (
            data!.swimmers.map((sw) => {
              const grp = data?.groups.find((g) => g.id === sw.currentGroupId);
              return (
                <div
                  key={sw.id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div>
                    <div className="text-xs text-slate-500">
                      DOB {sw.dob} · {sw.gender} · {sw.enrolmentStatus.replace('_', ' ')}
                    </div>
                    <h3 className="mt-1 font-display text-lg font-bold text-[#0B1F3A]">
                      {sw.firstName} {sw.lastName}
                    </h3>
                    <div className="mt-1 text-xs text-slate-600">
                      {grp
                        ? `${grp.name} · ${grp.scheduleDay} (${grp.scheduleTime}) · ${grp.laneInfo}`
                        : sw.assessedLevel}
                    </div>
                  </div>
                  {sw.swimCloudUrl && (
                    <a
                      href={sw.swimCloudUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-[#0284C7] hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      SwimCloud <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Quick Actions & Isolated Venue Charge Notice */}
        <div className="lg:col-span-5 space-y-4">
          <h2 className="font-display text-lg font-bold text-[#0B1F3A]">Portal Shortcuts</h2>
          <div className="grid grid-cols-1 gap-3">
            <Link
              to="/parent/payments"
              className="rounded-xl border border-slate-200 bg-white p-4 flex items-center justify-between hover:border-[#0284C7] transition-colors"
            >
              <div className="flex items-center gap-3">
                <CreditCard className="h-5 w-5 text-[#0284C7]" />
                <div>
                  <div className="text-sm font-semibold text-[#0B1F3A]">
                    M-Pesa Statements &amp; Receipts
                  </div>
                  <div className="text-xs text-slate-500">SMS paste extraction &amp; PDF receipts</div>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400" />
            </Link>

            <Link
              to="/parent/shop"
              className="rounded-xl border border-slate-200 bg-white p-4 flex items-center justify-between hover:border-[#0284C7] transition-colors"
            >
              <div className="flex items-center gap-3">
                <ShoppingBag className="h-5 w-5 text-[#0284C7]" />
                <div>
                  <div className="text-sm font-semibold text-[#0B1F3A]">Official Team Kit Shop</div>
                  <div className="text-xs text-slate-500">Assign jersey sizes per swimmer</div>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400" />
            </Link>

            <Link
              to="/parent/events"
              className="rounded-xl border border-slate-200 bg-white p-4 flex items-center justify-between hover:border-[#0284C7] transition-colors"
            >
              <div className="flex items-center gap-3">
                <Calendar className="h-5 w-5 text-[#0284C7]" />
                <div>
                  <div className="text-sm font-semibold text-[#0B1F3A]">Galas &amp; Holiday Camps</div>
                  <div className="text-xs text-slate-500">Eligible swimmer entries &amp; consents</div>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400" />
            </Link>
          </div>

          {(data?.venueFees ?? []).length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
              <div className="text-xs font-semibold text-amber-900">
                Pool charges — payable at venue
              </div>
              <div className="mt-1 text-xs text-amber-800 leading-relaxed">
                {data!.venueFees[0]!.venueName}:{' '}
                <span className="font-mono-num font-semibold">
                  KES {data!.venueFees[0]!.amountKes.toLocaleString()}
                </span>{' '}
                ({data!.venueFees[0]!.description}). Excluded from your Orion balance.
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Important Academy Training Commitment */}
      <TrainingScheduleCard />
    </div>
  );
}
