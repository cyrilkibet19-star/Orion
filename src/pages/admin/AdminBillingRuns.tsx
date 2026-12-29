import React, { useCallback, useEffect, useState } from 'react';
import { authFetch } from '../../lib/firebase';
import { todayInNairobi } from '../../shared/slots';

interface BillingRunsData {
  preview: Array<{
    accountId: number;
    accountCode: string;
    guardianName: string;
    swimmerCount: number;
    baseKes: number;
    discountKes: number;
    netKes: number;
    flags: string[];
    eligibleForDraft: boolean;
  }>;
  invoices: Array<{
    id: number;
    invoiceNumber: string;
    billingMonth: string;
    description: string;
    amountKes: number;
    status: string;
  }>;
}

export default function AdminBillingRuns() {
  const [data, setData] = useState<BillingRunsData | null>(null);
  const [billingMonth, setBillingMonth] = useState(todayInNairobi().slice(0, 7));
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await authFetch(`/api/admin/finance/runs?month=${billingMonth}`);
    const d = await res.json();
    if (res.ok) setData(d);
  }, [billingMonth]);

  useEffect(() => {
    load();
  }, [load]);

  const runAction = async (action: 'generate_drafts' | 'bulk_issue') => {
    setNotice(null);
    const res = await authFetch('/api/admin/finance/runs', {
      method: 'POST',
      body: JSON.stringify({ action, billingMonth }),
    });
    const d = await res.json();
    if (res.ok) {
      setNotice(
        action === 'generate_drafts'
          ? `Generated ${d.createdCount} draft invoice(s) for ${billingMonth}.`
          : `Issued ${d.issuedCount} invoice(s).${d.droppedCount ? ` ${d.droppedCount} draft(s) were dropped because the swimmer now has a plan or no longer trains.` : ''}`,
      );
      await load();
    }
  };

  const draftCount = (data?.invoices ?? []).filter((i) => i.status === 'draft' && i.billingMonth === billingMonth).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
            Monthly Billing Run
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Families who pick and pay for their own days are billed automatically. Use this for
            swimmers who hold training days without a paid plan for the month.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="month"
            value={billingMonth}
            onChange={(e) => setBillingMonth(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono-num"
          />
          <button
            type="button"
            onClick={() => runAction('generate_drafts')}
            className="rounded-lg bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white"
          >
            Generate Drafts
          </button>
          <button
            type="button"
            disabled={draftCount === 0}
            onClick={() => runAction('bulk_issue')}
            className="rounded-lg bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
          >
            Bulk Issue Drafts ({draftCount})
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
          {notice}
        </div>
      )}

      {/* Dry-Run Preview Table */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="font-display text-base font-bold text-[#0B1F3A]">Dry-Run Preview</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2 pr-4">Account</th>
                <th className="py-2 pr-4">Swimmers</th>
                <th className="py-2 pr-4">Run Flags</th>
                <th className="py-2 pr-4 text-right">Base</th>
                <th className="py-2 text-right">Net Billing</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(data?.preview ?? []).map((row) => (
                <tr key={row.accountId}>
                  <td className="py-2.5 pr-4">
                    <span className="font-mono-num font-semibold text-[#0B1F3A]">
                      {row.accountCode}
                    </span>{' '}
                    · {row.guardianName}
                  </td>
                  <td className="py-2.5 pr-4 font-mono-num">{row.swimmerCount}</td>
                  <td className="py-2.5 pr-4">
                    {row.flags.length === 0 ? (
                      <span className="text-emerald-700">Clear</span>
                    ) : (
                      <span className="text-amber-700 font-medium">{row.flags.join(' · ')}</span>
                    )}
                  </td>
                  <td className="py-2.5 pr-4 text-right font-mono-num">
                    KES {row.baseKes.toLocaleString()}
                  </td>
                  <td className="py-2.5 text-right font-mono-num font-semibold text-[#0B1F3A]">
                    KES {row.netKes.toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Generated Invoices */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="font-display text-base font-bold text-[#0B1F3A]">Recent Billing Invoices</h2>
        <div className="mt-3 divide-y divide-slate-100 text-xs">
          {(data?.invoices ?? []).slice(0, 12).map((inv) => (
            <div key={inv.id} className="py-2.5 flex items-center justify-between gap-4">
              <div>
                <span className="font-mono-num font-semibold text-[#0B1F3A]">
                  {inv.invoiceNumber}
                </span>{' '}
                · {inv.description}
              </div>
              <div className="font-mono-num font-semibold">
                KES {inv.amountKes.toLocaleString()} ·{' '}
                <span className={inv.status === 'draft' ? 'text-amber-700' : 'text-emerald-700'}>
                  {inv.status}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
