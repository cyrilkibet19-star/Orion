import React, { useCallback, useEffect, useState } from 'react';
import { authFetch } from '../../lib/firebase';

interface DarajaData {
  records: Array<{
    id: number;
    transId: string;
    transType: string;
    transAmountKes: number;
    msisdn: string;
    billRefNumber: string;
    transTime: string;
    status: string;
    matchedByEmail: string;
  }>;
  accounts: Array<{ id: number; accountCode: string; guardianName: string }>;
  invoices: Array<{ id: number; accountId: number; invoiceNumber: string; amountKes: number; paidKes: number; waivedKes: number }>;
}

export default function AdminDaraja() {
  const [data, setData] = useState<DarajaData | null>(null);
  const [selectedAccount, setSelectedAccount] = useState<Record<number, number>>({});
  const [selectedInvoice, setSelectedInvoice] = useState<Record<number, number>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await authFetch('/api/admin/finance/daraja');
    const d = await res.json();
    if (res.ok) setData(d);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleMatch = async (id: number) => {
    setNotice(null);
    const accountId = selectedAccount[id] ?? data?.accounts[0]?.id;
    const invoiceId = selectedInvoice[id];
    const res = await authFetch(`/api/admin/finance/daraja/${id}/match`, {
      method: 'POST',
      body: JSON.stringify({ accountId, invoiceId }),
    });
    if (res.ok) {
      setNotice('Daraja transaction matched and posted to client ledger.');
      await load();
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
          Daraja C2B / STK Exceptions Queue
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Manually match unmatched M-Pesa webhook staging records where guardians typed an
          informal bill reference.
        </p>
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
          {notice}
        </div>
      )}

      <div className="space-y-4">
        {(data?.records ?? []).map((rec) => {
          const accId = selectedAccount[rec.id] ?? data?.accounts[0]?.id ?? 1;
          const accInvoices = (data?.invoices ?? []).filter((i) => i.accountId === accId);
          return (
            <div key={rec.id} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="text-xs text-slate-500">
                    {rec.transType} · {rec.transTime} · MSISDN {rec.msisdn}
                  </div>
                  <div className="mt-0.5 font-mono-num text-base font-bold text-[#0B1F3A]">
                    {rec.transId} — BillRef "{rec.billRefNumber}"
                  </div>
                </div>
                <div className="font-mono-num text-lg font-bold text-[#0284C7]">
                  KES {rec.transAmountKes.toLocaleString()}
                </div>
              </div>

              {rec.status === 'unmatched' ? (
                <div className="pt-3 border-t border-slate-100 grid sm:grid-cols-3 gap-3">
                  <select
                    value={accId}
                    onChange={(e) =>
                      setSelectedAccount((p) => ({ ...p, [rec.id]: Number(e.target.value) }))
                    }
                    className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  >
                    {(data?.accounts ?? []).map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.accountCode} — {a.guardianName}
                      </option>
                    ))}
                  </select>

                  <select
                    value={selectedInvoice[rec.id] ?? ''}
                    onChange={(e) =>
                      setSelectedInvoice((p) => ({ ...p, [rec.id]: Number(e.target.value) }))
                    }
                    className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  >
                    <option value="">General Credit</option>
                    {accInvoices.map((inv) => (
                      <option key={inv.id} value={inv.id}>
                        {inv.invoiceNumber} (Due KES {(inv.amountKes - inv.paidKes - inv.waivedKes).toLocaleString()})
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => handleMatch(rec.id)}
                    className="rounded-lg bg-[#0284C7] py-2 px-4 text-xs font-semibold text-white"
                  >
                    Match &amp; Post Payment
                  </button>
                </div>
              ) : (
                <div className="text-xs text-emerald-700 font-medium">
                  Matched by {rec.matchedByEmail}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
