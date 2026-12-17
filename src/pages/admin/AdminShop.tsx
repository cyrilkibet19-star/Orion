import React, { useCallback, useEffect, useState } from 'react';
import { authFetch } from '../../lib/firebase';

interface AdminShopData {
  orders: Array<{
    id: number;
    accountId: number;
    orderNumber: string;
    totalKes: number;
    paymentStatus: string;
    fulfilmentStatus: string;
    fulfilledBy: string;
    itemsJson: Array<{ productName: string; size: string; swimmerName: string; qty: number }>;
  }>;
  accounts: Array<{ id: number; accountCode: string; guardianName: string }>;
}

export default function AdminShop() {
  const [data, setData] = useState<AdminShopData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await authFetch('/api/admin/shop');
    const d = await res.json();
    if (res.ok) setData(d);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleFulfil = async (
    orderId: number,
    status: 'ready_for_collection' | 'completed',
  ) => {
    setError(null);
    setNotice(null);
    const res = await authFetch(`/api/admin/shop/orders/${orderId}/fulfil`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    });
    const d = await res.json();
    if (!res.ok) {
      setError(d.error || 'Fulfilment update blocked');
      return;
    }
    setNotice(`Order ${d.order.orderNumber} updated to ${status.replace(/_/g, ' ')}.`);
    await load();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
          Merchandise Stock &amp; Fulfilment
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Strict payment-before-completion rule: "Mark Completed" stays disabled until full payment
          is verified and collection readiness is recorded.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
          {notice}
        </div>
      )}

      <div className="space-y-4">
        {(data?.orders ?? []).map((ord) => {
          const acc = data?.accounts.find((a) => a.id === ord.accountId);
          const canComplete =
            ord.paymentStatus === 'paid' && ord.fulfilmentStatus === 'ready_for_collection';

          return (
            <div key={ord.id} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="font-mono-num text-sm font-bold text-[#0B1F3A]">
                    {ord.orderNumber} · {acc?.accountCode} ({acc?.guardianName})
                  </div>
                  <div className="mt-1 text-xs text-slate-600">
                    {ord.itemsJson
                      .map((it) => `${it.qty}x ${it.productName} [${it.size}] → ${it.swimmerName}`)
                      .join(' · ')}
                  </div>
                </div>
                <div className="text-right font-mono-num text-sm font-bold text-[#0284C7]">
                  KES {ord.totalKes.toLocaleString()}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-4">
                  <span>
                    Paid Status:{' '}
                    <strong
                      className={ord.paymentStatus === 'paid' ? 'text-emerald-700' : 'text-red-700'}
                    >
                      {ord.paymentStatus === 'paid' ? 'Paid (verified)' : 'Unpaid'}
                    </strong>
                  </span>
                  <span>
                    Fulfilment:{' '}
                    <strong className="capitalize">
                      {ord.fulfilmentStatus.replace(/_/g, ' ')}
                    </strong>
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {ord.fulfilmentStatus === 'pending' && (
                    <button
                      type="button"
                      onClick={() => handleFulfil(ord.id, 'ready_for_collection')}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 font-semibold text-[#0B1F3A] hover:bg-slate-50"
                    >
                      Mark Ready for Collection
                    </button>
                  )}

                  {ord.fulfilmentStatus !== 'completed' && (
                    <button
                      type="button"
                      disabled={!canComplete}
                      onClick={() => handleFulfil(ord.id, 'completed')}
                      className="rounded-lg bg-[#0284C7] px-3 py-1.5 font-semibold text-white disabled:opacity-40"
                    >
                      Mark Completed
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
