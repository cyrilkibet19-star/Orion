import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, ShieldAlert } from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { useAuth } from '../../lib/authContext';

interface InboxData {
  accounts: Array<{
    id: number;
    branchId: number;
    accountCode: string;
    guardianName: string;
    guardianPhone: string;
    guardianEmail: string;
    emergencyContactName: string;
    emergencyContactPhone: string;
    onboardingStatus: string;
    statusReason: string;
    submittedAt: string;
  }>;
  swimmers: Array<{
    id: number;
    accountId: number;
    firstName: string;
    lastName: string;
    dob: string;
    gender: string;
    swimCloudUrl: string;
    enrolmentStatus: string;
  }>;
  consents: Array<{
    accountId: number;
    safeguardingAccepted: boolean;
    dataPrivacyAccepted: boolean;
    photoMediaOptIn: boolean;
    signedByName: string;
  }>;
  overrides: Array<{
    id: number;
    accountId: number;
    discountPercent: number;
    reason: string;
    effectiveFrom: string;
    effectiveTo: string;
    status: string;
    proposedByEmail: string;
    approvedByEmail: string;
  }>;
}

export default function AdminInbox() {
  const { selectedBranchId } = useAuth();
  const [data, setData] = useState<InboxData | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [decisionReason, setDecisionReason] = useState('');
  const [discountPercent, setDiscountPercent] = useState('15');
  const [overrideReason, setOverrideReason] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState('2026-12-01');
  const [effectiveTo, setEffectiveTo] = useState('2027-03-31');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const qs = selectedBranchId ? `?branchId=${selectedBranchId}` : '';
    const res = await authFetch(`/api/admin/inbox${qs}`);
    const d = (await res.json()) as InboxData & { error?: string };
    if (!res.ok) throw new Error(d.error || 'Failed to load inbox');
    setData(d);
    if (d.accounts[0]) {
      setSelectedId((prev) =>
        prev && d.accounts.some((a) => a.id === prev) ? prev : d.accounts[0]!.id,
      );
    } else {
      setSelectedId(null);
    }
  }, [selectedBranchId]);

  useEffect(() => {
    load().catch((e) => setError(e instanceof Error ? e.message : 'Inbox error'));
  }, [load]);

  const handleDecision = async (decision: 'approve' | 'request_info' | 'reject') => {
    if (!selectedId) return;
    setError(null);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/admin/inbox/${selectedId}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, reason: decisionReason }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Decision failed');
      setFeedback(`Updated status to ${d.account.onboardingStatus}.`);
      setDecisionReason('');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update decision');
    }
  };

  const handleProposeOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId) return;
    setError(null);
    setFeedback(null);
    try {
      const res = await authFetch('/api/admin/price-overrides', {
        method: 'POST',
        body: JSON.stringify({
          accountId: selectedId,
          discountPercent: Number(discountPercent),
          reason: overrideReason,
          effectiveFrom,
          effectiveTo,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Override proposal failed');
      setFeedback('Price override proposed. Another staff approver must sign off.');
      setOverrideReason('');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to propose override');
    }
  };

  const handleDecideOverride = async (overrideId: number, decision: 'approved' | 'rejected') => {
    setError(null);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/admin/price-overrides/${overrideId}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Override decision failed');
      setFeedback(`Price override ${decision}.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to decide override');
    }
  };

  const selected = data?.accounts.find((a) => a.id === selectedId) ?? null;
  const swimmers = (data?.swimmers ?? []).filter((s) => s.accountId === selected?.id);
  const consent = (data?.consents ?? []).find((c) => c.accountId === selected?.id);
  const overrides = (data?.overrides ?? []).filter((o) => o.accountId === selected?.id);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
          Client Approval Inbox (Oldest First)
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Master-detail review queue filtered by your active branch. Approvals require mandatory
          audit reasons, and price overrides enforce maker-checker separation.
        </p>
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
          {feedback}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
          {error}
        </div>
      )}

      <div className="grid lg:grid-cols-12 gap-6">
        {/* Left List */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100 self-start">
          {(data?.accounts ?? []).map((acc) => {
            const active = acc.id === selectedId;
            return (
              <button
                key={acc.id}
                type="button"
                onClick={() => setSelectedId(acc.id)}
                className={`w-full p-4 text-left transition-colors ${
                  active ? 'bg-sky-50/80' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-mono-num font-semibold text-[#0B1F3A]">
                    {acc.accountCode}
                  </span>
                  <span className="capitalize">{acc.onboardingStatus.replace('_', ' ')}</span>
                </div>
                <div className="mt-1 font-semibold text-sm text-[#0B1F3A]">{acc.guardianName}</div>
                <div className="mt-0.5 text-xs text-slate-500">
                  Submitted {new Date(acc.submittedAt).toLocaleString()}
                </div>
              </button>
            );
          })}
        </div>

        {/* Right Detail */}
        <div className="lg:col-span-7 space-y-5">
          {!selected ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Select a client account to inspect.
            </div>
          ) : (
            <>
              <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="text-xs text-slate-500 font-mono-num">
                      {selected.accountCode} · {selected.onboardingStatus.replace('_', ' ')}
                    </div>
                    <h2 className="mt-1 font-display text-xl font-bold text-[#0B1F3A]">
                      {selected.guardianName}
                    </h2>
                    <div className="mt-1 text-xs text-slate-600">
                      {selected.guardianPhone} · {selected.guardianEmail}
                    </div>
                    <div className="text-xs text-slate-500">
                      Emergency: {selected.emergencyContactName} ({selected.emergencyContactPhone})
                    </div>
                  </div>
                  <Link
                    to={`/admin/clients/${selected.id}`}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-[#0284C7] hover:bg-sky-50 whitespace-nowrap"
                  >
                    Open Client 360 →
                  </Link>
                </div>

                {/* Linked Swimmers */}
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <div className="text-xs font-semibold text-slate-700">Linked Swimmers</div>
                  {swimmers.map((sw) => (
                    <div
                      key={sw.id}
                      className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex items-center justify-between text-xs"
                    >
                      <div>
                        <strong className="text-[#0B1F3A]">
                          {sw.firstName} {sw.lastName}
                        </strong>{' '}
                        · DOB {sw.dob} · {sw.gender}
                      </div>
                      {sw.swimCloudUrl && (
                        <a
                          href={sw.swimCloudUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[#0284C7] font-medium"
                        >
                          SwimCloud <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  ))}
                </div>

                {/* Consents */}
                <div className="pt-3 border-t border-slate-100 text-xs text-slate-600 space-y-1">
                  <div className="font-semibold text-slate-700">Signed Consents</div>
                  <div>
                    Safeguarding: {consent?.safeguardingAccepted ? 'Accepted' : 'Missing'} · Data
                    Privacy: {consent?.dataPrivacyAccepted ? 'Accepted' : 'Missing'} · Photo/Media:{' '}
                    <strong>{consent?.photoMediaOptIn ? 'Opted In' : 'Not Opted In'}</strong>
                  </div>
                </div>

                {/* Approval Action Bar */}
                <div className="pt-3 border-t border-slate-100 space-y-3">
                  <input
                    value={decisionReason}
                    onChange={(e) => setDecisionReason(e.target.value)}
                    placeholder="Mandatory reason for Approve / Request Info / Reject..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => handleDecision('approve')}
                      className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      Approve Account
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDecision('request_info')}
                      className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900"
                    >
                      Request Info
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDecision('reject')}
                      className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs font-semibold text-red-700"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              </div>

              {/* Inline Pricing Review & Override Panel */}
              <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 text-[#0284C7]" />
                  <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                    Pricing Review &amp; Overrides (No Self-Approval)
                  </h3>
                </div>

                {overrides.map((ov) => (
                  <div
                    key={ov.id}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div>
                      <div className="font-semibold text-[#0B1F3A]">
                        {ov.discountPercent}% Discount · {ov.effectiveFrom} → {ov.effectiveTo} ·{' '}
                        <span className="capitalize">{ov.status}</span>
                      </div>
                      <div className="text-slate-600 mt-0.5">
                        {ov.reason} (Proposed by {ov.proposedByEmail})
                      </div>
                    </div>
                    {ov.status === 'proposed' && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleDecideOverride(ov.id, 'approved')}
                          className="rounded-lg bg-[#0284C7] px-3 py-1.5 text-xs font-semibold text-white"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDecideOverride(ov.id, 'rejected')}
                          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))}

                <form onSubmit={handleProposeOverride} className="grid sm:grid-cols-4 gap-2 pt-2">
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={discountPercent}
                    onChange={(e) => setDiscountPercent(e.target.value)}
                    placeholder="Discount %"
                    className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono-num"
                  />
                  <input
                    type="date"
                    value={effectiveFrom}
                    onChange={(e) => setEffectiveFrom(e.target.value)}
                    className="rounded-lg border border-slate-300 px-2 py-2 text-xs"
                  />
                  <input
                    type="date"
                    value={effectiveTo}
                    onChange={(e) => setEffectiveTo(e.target.value)}
                    className="rounded-lg border border-slate-300 px-2 py-2 text-xs"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-[#0B1F3A] px-3 py-2 text-xs font-semibold text-white"
                  >
                    Propose Override
                  </button>
                  <input
                    required
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="Justification for price override..."
                    className="sm:col-span-4 rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </form>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
