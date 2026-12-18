import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { CalendarPanel } from '../../components/CalendarBoard';

interface OwnerExceptions {
  kpis: {
    unmatchedDarajaCount: number;
    pendingPaymentsCount: number;
    overdueApprovalsCount: number;
    unusualDiscountsCount: number;
    syncConflictsCount: number;
    collectionRatePct: number;
    totalIssuedKes: number;
    totalCollectedKes: number;
  };
  unmatchedDaraja: Array<{
    id: number;
    transId: string;
    transType: string;
    transAmountKes: number;
    billRefNumber: string;
    transTime: string;
  }>;
  overdueApprovals: Array<{
    id: number;
    accountCode: string;
    guardianName: string;
    submittedAt: string;
  }>;
  unusualDiscounts: Array<{
    id: number;
    accountId: number;
    discountPercent: number;
    reason: string;
    status: string;
  }>;
  conflicts: Array<{
    id: number;
    sessionId: number;
    swimmerId: number;
    status: string;
    adminOverrideStatus: string;
  }>;
  auditLogs: Array<{
    id: number;
    actorEmail: string;
    action: string;
    targetType: string;
    details: string;
    createdAt: string;
  }>;
}

export default function OwnerDashboard() {
  const [data, setData] = useState<OwnerExceptions | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    authFetch('/api/admin/owner/exceptions')
      .then((r) => r.json())
      .then((d) => setData(d))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return <div className="h-64 rounded-2xl bg-slate-200 animate-pulse" />;
  }

  const k = data?.kpis;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
          Owner Exceptions &amp; Controls Dashboard
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Live exception queues across Daraja reconciliation, overdue client approvals (&gt;48h),
          unusual discounts (&ge;15%), and offline attendance conflicts.
        </p>
      </div>

      <CalendarPanel fullPath="/admin/calendar" />

      {/* KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <Link
          to="/admin/finance/daraja"
          className="rounded-xl border border-slate-200 bg-white p-4 hover:border-[#0284C7] transition-colors"
        >
          <div className="text-xs text-slate-500">Unmatched Daraja</div>
          <div className="mt-1 font-mono-num text-2xl font-bold text-[#0B1F3A]">
            {k?.unmatchedDarajaCount ?? 0}
          </div>
          <div className="mt-1 text-[11px] font-semibold text-[#0284C7]">Reconcile queue →</div>
        </Link>

        <Link
          to="/admin/finance/verify"
          className="rounded-xl border border-slate-200 bg-white p-4 hover:border-[#0284C7] transition-colors"
        >
          <div className="text-xs text-slate-500">Pending Payments</div>
          <div className="mt-1 font-mono-num text-2xl font-bold text-[#0B1F3A]">
            {k?.pendingPaymentsCount ?? 0}
          </div>
          <div className="mt-1 text-[11px] font-semibold text-[#0284C7]">Verify workbench →</div>
        </Link>

        <Link
          to="/admin/inbox"
          className="rounded-xl border border-slate-200 bg-white p-4 hover:border-[#0284C7] transition-colors"
        >
          <div className="text-xs text-slate-500">Overdue Approvals (&gt;48h)</div>
          <div className="mt-1 font-mono-num text-2xl font-bold text-amber-700">
            {k?.overdueApprovalsCount ?? 0}
          </div>
          <div className="mt-1 text-[11px] font-semibold text-[#0284C7]">Review inbox →</div>
        </Link>

        <Link
          to="/admin/attendance/conflicts"
          className="rounded-xl border border-slate-200 bg-white p-4 hover:border-[#0284C7] transition-colors"
        >
          <div className="text-xs text-slate-500">Offline Sync Conflicts</div>
          <div className="mt-1 font-mono-num text-2xl font-bold text-red-700">
            {k?.syncConflictsCount ?? 0}
          </div>
          <div className="mt-1 text-[11px] font-semibold text-[#0284C7]">Resolve queue →</div>
        </Link>

        <div className="rounded-xl border border-slate-200 bg-[#0B1F3A] text-white p-4">
          <div className="text-xs text-slate-300">Collection Rate</div>
          <div className="mt-1 font-mono-num text-2xl font-bold text-cyan-300">
            {k?.collectionRatePct ?? 0}%
          </div>
          <div className="mt-1 font-mono-num text-[11px] text-slate-300">
            KES {(k?.totalCollectedKes ?? 0).toLocaleString()} /{' '}
            {(k?.totalIssuedKes ?? 0).toLocaleString()}
          </div>
        </div>
      </div>

      {/* Exception Lists */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-[#0B1F3A]">
              Unusual Discounts &amp; Overrides (&ge;15%)
            </h2>
            <Link to="/admin/inbox" className="text-xs font-semibold text-[#0284C7]">
              Inspect →
            </Link>
          </div>
          {(data?.unusualDiscounts ?? []).length === 0 ? (
            <p className="text-xs text-slate-500">No unusual discounts flagged.</p>
          ) : (
            data!.unusualDiscounts.map((d) => (
              <div key={d.id} className="rounded-xl border border-slate-200 p-3 text-xs">
                <div className="flex items-center justify-between font-semibold text-[#0B1F3A]">
                  <span>{d.discountPercent}% Override</span>
                  <span className="capitalize text-amber-700">{d.status}</span>
                </div>
                <div className="mt-1 text-slate-600">{d.reason}</div>
              </div>
            ))
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-[#0B1F3A]">
              Overdue Client Approvals (&gt;48h)
            </h2>
            <Link
              to="/admin/inbox"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0284C7]"
            >
              Open Inbox <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          {(data?.overdueApprovals ?? []).length === 0 ? (
            <p className="text-xs text-slate-500">All pending accounts are within 48h SLA.</p>
          ) : (
            data!.overdueApprovals.map((a) => (
              <Link
                key={a.id}
                to={`/admin/clients/${a.id}`}
                className="block rounded-xl border border-amber-200 bg-amber-50/50 p-3 text-xs hover:border-amber-300"
              >
                <div className="font-semibold text-[#0B1F3A]">
                  {a.accountCode} — {a.guardianName}
                </div>
                <div className="text-slate-600">
                  Submitted {new Date(a.submittedAt).toLocaleString()}
                </div>
              </Link>
            ))
          )}
        </div>
      </div>

      {/* Audit Feed */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="font-display text-base font-bold text-[#0B1F3A]">
          Recent Audited Staff Actions
        </h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2 pr-4">Action</th>
                <th className="py-2 pr-4">Actor</th>
                <th className="py-2 pr-4">Details</th>
                <th className="py-2 text-right">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(data?.auditLogs ?? []).map((log) => (
                <tr key={log.id}>
                  <td className="py-2.5 pr-4 font-mono-num font-semibold text-[#0B1F3A]">
                    {log.action}
                  </td>
                  <td className="py-2.5 pr-4 text-slate-600">{log.actorEmail}</td>
                  <td className="py-2.5 pr-4 text-slate-700">{log.details}</td>
                  <td className="py-2.5 text-right font-mono-num text-slate-500">
                    {new Date(log.createdAt).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
