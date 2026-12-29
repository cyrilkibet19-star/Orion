import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, RotateCcw } from 'lucide-react';
import { authFetch } from '../../lib/firebase';

interface VerifyData {
  submissions: Array<{
    id: number;
    accountId: number;
    mpesaRef: string;
    amountKes: number;
    payerPhone: string;
    paidAtText: string;
    rawSmsText: string;
    evidenceNote: string;
    status: string;
    duplicateWarning: boolean;
    verifiedByEmail: string;
    reversalReason: string;
    allocatedInvoiceId: number | null;
  }>;
  invoices: Array<{
    id: number;
    accountId: number;
    invoiceNumber: string;
    description: string;
    amountKes: number;
    paidKes: number;
    waivedKes: number;
    status: string;
  }>;
  accounts: Array<{
    id: number;
    accountCode: string;
    guardianName: string;
  }>;
}

export default function AdminPaymentVerify() {
  const [data, setData] = useState<VerifyData | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [targetInvoiceId, setTargetInvoiceId] = useState<string>('');
  const [reversalReason, setReversalReason] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await authFetch('/api/admin/finance/verify');
    const d = (await res.json()) as VerifyData;
    if (res.ok) {
      setData(d);
      if (!selectedId && d.submissions[0]) {
        setSelectedId(d.submissions[0].id);
        setTargetInvoiceId(
          d.submissions[0].allocatedInvoiceId ? String(d.submissions[0].allocatedInvoiceId) : '',
        );
      }
    }
  }, [selectedId]);

  useEffect(() => {
    load();
  }, [load]);

  const selected = data?.submissions.find((s) => s.id === selectedId) ?? null;
  const account = data?.accounts.find((a) => a.id === selected?.accountId);
  const accountInvoices = (data?.invoices ?? []).filter((i) => i.accountId === selected?.accountId);
  const duplicateMatches = (data?.submissions ?? []).filter(
    (s) => selected && s.mpesaRef === selected.mpesaRef && s.id !== selected.id,
  );

  const accountBalance = accountInvoices
    .filter((i) => i.status !== 'draft' && i.status !== 'void')
    .reduce((sum, i) => sum + Math.max(0, i.amountKes - i.paidKes - i.waivedKes), 0);

  const handleAction = async (action: 'verify' | 'reverse' | 'reject') => {
    if (!selected) return;
    setError(null);
    setFeedback(null);
    const res = await authFetch('/api/admin/finance/verify', {
      method: 'POST',
      body: JSON.stringify({
        action,
        submissionId: selected.id,
        invoiceId: targetInvoiceId ? Number(targetInvoiceId) : undefined,
        reason: reversalReason,
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      setError(d.error || 'Verification action failed');
      return;
    }
    setFeedback(`Submission ${selected.mpesaRef} marked ${d.status}.`);
    setReversalReason('');
    await load();
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
          Payment Verification Workbench
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Split-screen reconciliation with duplicate M-Pesa ref detection, invoice allocation, and
          maker-checker reversal controls.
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

      {/* Submission Selector Strip */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {(data?.submissions ?? []).map((sub) => {
          const acc = data?.accounts.find((a) => a.id === sub.accountId);
          const active = sub.id === selectedId;
          return (
            <button
              key={sub.id}
              type="button"
              onClick={() => {
                setSelectedId(sub.id);
                setTargetInvoiceId(sub.allocatedInvoiceId ? String(sub.allocatedInvoiceId) : '');
              }}
              className={`rounded-xl border px-4 py-2.5 text-left text-xs shrink-0 transition-colors ${
                active
                  ? 'border-[#0284C7] bg-[#0B1F3A] text-white'
                  : 'border-slate-200 bg-white text-slate-800'
              }`}
            >
              <div className="font-mono-num font-bold">{sub.mpesaRef}</div>
              <div className={active ? 'text-cyan-300' : 'text-slate-500'}>
                {acc?.accountCode} · KES {sub.amountKes.toLocaleString()} · {sub.status}
              </div>
            </button>
          );
        })}
      </div>

      {selected && (
        <div className="grid lg:grid-cols-12 gap-6">
          {/* Left: Submission + Evidence */}
          <div className="lg:col-span-6 rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
            <h2 className="font-display text-base font-bold text-[#0B1F3A]">
              Submitted Evidence ({account?.accountCode} · {account?.guardianName})
            </h2>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div className="text-slate-500">M-Pesa Reference</div>
                <div className="mt-0.5 font-mono-num text-base font-bold text-[#0B1F3A]">
                  {selected.mpesaRef}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div className="text-slate-500">Submitted Amount</div>
                <div className="mt-0.5 font-mono-num text-base font-bold text-[#0284C7]">
                  KES {selected.amountKes.toLocaleString()}
                </div>
              </div>
            </div>
            <div className="text-xs text-slate-600">
              Payer Phone: <span className="font-mono-num">{selected.payerPhone}</span> · Paid at:{' '}
              {selected.paidAtText}
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs font-mono-num text-slate-800">
              {selected.rawSmsText || 'No raw SMS text attached.'}
            </div>
            {selected.evidenceNote && (
              <div className="text-xs text-slate-600">Parent note: {selected.evidenceNote}</div>
            )}
          </div>

          {/* Right: System Checks & Allocation */}
          <div className="lg:col-span-6 rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
            <h2 className="font-display text-base font-bold text-[#0B1F3A]">
              System Checks &amp; Ledger Allocation
            </h2>

            {(selected.duplicateWarning || duplicateMatches.length > 0) && (
              <div className="rounded-xl border border-red-300 bg-red-50 p-3.5 flex items-start gap-2.5 text-xs text-red-800">
                <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                <div>
                  <strong>Duplicate M-Pesa Reference Warning:</strong> Reference{' '}
                  <span className="font-mono-num">{selected.mpesaRef}</span> appears in{' '}
                  {duplicateMatches.length + 1} submissions across accounts. Verify before
                  allocating!
                </div>
              </div>
            )}

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex items-center justify-between text-xs">
              <span className="text-slate-600">Current Open Account Balance</span>
              <span className="font-mono-num text-sm font-bold text-[#0B1F3A]">
                KES {accountBalance.toLocaleString()}
              </span>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Allocate to Open Invoice
              </label>
              <select
                value={targetInvoiceId}
                onChange={(e) => setTargetInvoiceId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="">Unallocated Account Credit</option>
                {accountInvoices.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.invoiceNumber} — {inv.description} (Due KES{' '}
                    {(inv.amountKes - inv.paidKes - inv.waivedKes).toLocaleString()})
                  </option>
                ))}
              </select>
            </div>

            {selected.status === 'pending' && (
              <div className="flex flex-wrap gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => handleAction('verify')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <CheckCircle2 className="h-4 w-4" /> Verify &amp; Allocate Payment
                </button>
                <button
                  type="button"
                  onClick={() => handleAction('reject')}
                  className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-700"
                >
                  Reject Submission
                </button>
              </div>
            )}

            {selected.status === 'verified' && (
              <div className="pt-3 border-t border-slate-100 space-y-2.5">
                <div className="text-xs text-slate-600">
                  Verified by <strong>{selected.verifiedByEmail}</strong>. Maker-checker reversal
                  requires a different staff member and mandatory reason:
                </div>
                <input
                  value={reversalReason}
                  onChange={(e) => setReversalReason(e.target.value)}
                  placeholder="Mandatory reversal reason..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <button
                  type="button"
                  onClick={() => handleAction('reverse')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-xs font-semibold text-red-800"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Reverse Payment (Maker-Checker)
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
