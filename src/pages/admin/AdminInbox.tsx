import { useLiveRefresh } from '../../lib/api';
import { STAGE_LABEL, swimmerStatusLabel, type OnboardingStage } from '../../shared/onboarding';
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Check, ExternalLink, ShieldAlert } from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { ActivationRequests } from '../../components/ActivationRequests';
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
    stage: OnboardingStage;
    guardianRelationship: string;
    emergencyContactRelationship: string;
    preferredTrainingDays: string[];
    preferredProgrammeId: number | null;
    preferredPackageId: number | null;
    missingDocuments: string[];
    conflict: string | null;
  }>;
  programmes: Array<{ id: number; name: string }>;
  packages: Array<{ id: number; name: string; priceKes: number }>;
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
  const [tab, setTab] = useState<'waiting' | 'all'>('waiting');
  const [showDetail, setShowDetail] = useState(false); // phones show the list or one family, not both
  const [asking, setAsking] = useState<'request_info' | 'reject' | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const qs = selectedBranchId ? `?branchId=${selectedBranchId}` : '';
    const res = await authFetch(`/api/admin/inbox${qs}`);
    const d = (await res.json()) as InboxData & { error?: string };
    if (!res.ok) throw new Error(d.error || 'Failed to load inbox');
    setData(d);
    setError(null);
  }, [selectedBranchId]);

  useEffect(() => {
    load().catch((e) => setError(e instanceof Error ? e.message : 'Inbox error'));
  }, [load]);
  useLiveRefresh(() => load().catch(() => {}));

  const waiting = (data?.accounts ?? []).filter((a) => a.stage === 'submitted');
  const listed = tab === 'waiting' ? waiting : (data?.accounts ?? []);
  const selected = listed.find((a) => a.id === selectedId) ?? listed[0] ?? null;

  const handleDecision = async (decision: 'approve' | 'request_info' | 'reject') => {
    if (!selected || busy) return;
    setError(null);
    setFeedback(null);
    setBusy(true);
    try {
      const res = await authFetch(`/api/admin/inbox/${selected.id}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, reason: decisionReason }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Decision failed');
      setFeedback(
        decision === 'approve' ? `${selected.guardianName} is approved. The family sees it now.`
        : decision === 'reject' ? `${selected.guardianName} was rejected.` : `${selected.guardianName} was asked for more information.`,
      );
      setDecisionReason('');
      setAsking(null);
      setShowDetail(false);
      setSelectedId(null);
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update decision');
    } finally {
      setBusy(false);
      await load().catch(() => {});
    }
  };

  const handleProposeOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setError(null);
    setFeedback(null);
    try {
      const res = await authFetch('/api/admin/price-overrides', {
        method: 'POST',
        body: JSON.stringify({
          accountId: selected.id,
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

  const swimmers = (data?.swimmers ?? []).filter((s) => s.accountId === selected?.id);
  const consent = (data?.consents ?? []).find((c) => c.accountId === selected?.id);
  const overrides = (data?.overrides ?? []).filter((o) => o.accountId === selected?.id);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">Client approvals</h1>
        <p className="mt-1 text-sm text-slate-600">New families waiting for you, oldest first. One tap approves.</p>
      </div>
      <ActivationRequests onChanged={() => void load().catch(() => {})} />
      <div className="grid grid-cols-2 gap-2 sm:inline-grid" role="tablist">
        {([['waiting', `Waiting (${waiting.length})`], ['all', `All families (${data?.accounts.length ?? 0})`]] as const).map(([k, text]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setSelectedId(null); setShowDetail(false); }}
            className={`min-h-11 rounded-lg px-4 text-sm font-semibold ${tab === k ? 'bg-[#0B1F3A] text-white' : 'border border-slate-200 bg-white text-slate-700'}`}>{text}</button>
        ))}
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
        <div className={`lg:col-span-5 rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100 self-start ${showDetail ? 'hidden lg:block' : ''}`}>
          {data && listed.length === 0 && <p className="p-6 text-sm text-slate-600">{tab === 'waiting' ? 'Nobody is waiting for approval.' : 'No families yet.'}</p>}
          {listed.map((acc) => {
            const active = acc.id === selected?.id;
            return (
              <button
                key={acc.id}
                type="button"
                onClick={() => { setSelectedId(acc.id); setShowDetail(true); setAsking(null); setError(null); window.scrollTo({ top: 0 }); }}
                className={`w-full p-4 text-left transition-colors ${
                  active ? 'bg-sky-50/80' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-mono-num font-semibold text-[#0B1F3A]">
                    {acc.accountCode}
                  </span>
                  <span>{STAGE_LABEL[acc.stage]}</span>
                </div>
                <div className="mt-1 font-semibold text-sm text-[#0B1F3A]">{acc.guardianName}</div>
                <div className="mt-0.5 text-xs text-slate-500">
                  Submitted {new Date(acc.submittedAt).toLocaleString()}
                </div>
                {acc.stage === 'submitted' && <div className={`mt-1 text-xs font-semibold ${acc.missingDocuments.length || acc.conflict ? 'text-amber-700' : 'text-emerald-700'}`}>{acc.missingDocuments.length ? `Waiting for ${acc.missingDocuments.length} signed document${acc.missingDocuments.length === 1 ? '' : 's'}` : acc.conflict ? 'Another admin must decide' : 'Ready to approve'}</div>}
              </button>
            );
          })}
        </div>

        {/* Right Detail */}
        <div className={`lg:col-span-7 space-y-5 ${showDetail ? '' : 'hidden lg:block'}`}>
          <button type="button" onClick={() => setShowDetail(false)} className="flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[#0284C7] lg:hidden"><ArrowLeft className="h-4 w-4" /> Back to list</button>
          {!selected ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Select a client account to inspect.
            </div>
          ) : (
            <>
              <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
                <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:gap-4">
                  <div className="min-w-0 break-words">
                    <div className="text-xs text-slate-500 font-mono-num">
                      {selected.accountCode} · {STAGE_LABEL[selected.stage]}
                    </div>
                    <h2 className="mt-1 font-display text-xl font-bold text-[#0B1F3A]">
                      {selected.guardianName}
                    </h2>
                    <div className="mt-1 text-xs text-slate-600">
                      {selected.guardianRelationship && `${selected.guardianRelationship} · `}{selected.guardianPhone} · {selected.guardianEmail}
                    </div>
                    <div className="text-xs text-slate-600">
                      {data?.programmes.find((x) => x.id === selected.preferredProgrammeId)?.name ?? 'No squad chosen'} · {data?.packages.find((x) => x.id === selected.preferredPackageId)?.name ?? 'no package'}
                      {(selected.preferredTrainingDays ?? []).length > 0 && ` · prefers ${selected.preferredTrainingDays.join(', ')}`}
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
                        · born {sw.dob} · {swimmerStatusLabel(sw.enrolmentStatus)}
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

                {/* Decision: always visible, and always says why if it cannot be used yet. */}
                {['submitted', 'info_requested'].includes(selected.stage) && (
                  <div className="space-y-3 border-t border-slate-100 pt-4">
                    {selected.missingDocuments.length > 0 && (
                      <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">The family still has to sign: {selected.missingDocuments.join(', ')}.</p>
                    )}
                    {selected.conflict && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{selected.conflict}</p>}
                    <button
                      type="button"
                      onClick={() => handleDecision('approve')}
                      disabled={busy || selected.missingDocuments.length > 0 || Boolean(selected.conflict)}
                      className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 text-base font-bold text-white hover:bg-emerald-700 disabled:bg-slate-300 disabled:text-slate-600"
                    >
                      <Check className="h-5 w-5" /> {busy ? 'Saving…' : 'Approve account'}
                    </button>
                    {asking ? (
                      <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                        <label className="block text-xs font-semibold text-slate-700">{asking === 'reject' ? 'Why is this not approved? The parent will read this.' : 'What do you need? The parent will read this.'}
                          <textarea rows={2} value={decisionReason} onChange={(e) => setDecisionReason(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
                        </label>
                        <div className="flex gap-2">
                          <button type="button" onClick={() => { setAsking(null); setDecisionReason(''); }} className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700">Cancel</button>
                          <button type="button" disabled={busy || decisionReason.trim().length < 4} onClick={() => handleDecision(asking)} className={`min-h-11 flex-1 rounded-lg text-xs font-semibold text-white disabled:opacity-40 ${asking === 'reject' ? 'bg-red-600' : 'bg-[#0B1F3A]'}`}>{asking === 'reject' ? 'Reject application' : 'Send request'}</button>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        <button type="button" onClick={() => setAsking('request_info')} className="min-h-11 rounded-lg border border-amber-300 bg-amber-50 text-xs font-semibold text-amber-900">Ask for more info</button>
                        <button type="button" onClick={() => setAsking('reject')} className="min-h-11 rounded-lg border border-red-200 bg-red-50 text-xs font-semibold text-red-700">Reject</button>
                      </div>
                    )}
                  </div>
                )}
                {['approved', 'assessment'].includes(selected.stage) && (
                  <Link to="/admin/assessments" className="flex min-h-12 items-center justify-center rounded-xl bg-[#0284C7] text-sm font-semibold text-white">Next: assess or place the swimmers</Link>
                )}
              </div>

              {/* Inline Pricing Review & Override Panel */}
              <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 text-[#0284C7]" />
                  <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                    Discounts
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
