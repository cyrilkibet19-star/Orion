import React, { useCallback, useEffect, useState } from 'react';
import { authFetch } from '../lib/firebase';
import { useLiveRefresh } from '../lib/api';
import { POOL_BASIS_LABEL, type PoolChargeBasis } from '../shared/config';

interface Charge { id: number; branchId: number; name: string; amountKes: number; basis: string; note: string }

/** Admin-set pool charges for one venue. Signed-in families only: sign-up and statements. */
export default function PoolChargesNotice({ branchId, venueName, className = '' }: { branchId: number | null | undefined; venueName?: string; className?: string }) {
  const [charges, setCharges] = useState<Charge[] | null>(null);
  const load = useCallback(() => authFetch('/api/parent/pool-charges').then(async (r) => { if (r.ok) setCharges((await r.json()).poolCharges ?? []); }).catch(() => {}), []);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(load);
  const mine = (charges ?? []).filter((c) => c.branchId === branchId);
  if (mine.length === 0) return null;
  return (
    <div className={`rounded-xl border border-amber-200 bg-amber-50 p-4 ${className}`}>
      <div className="text-xs font-semibold text-amber-950">Pool charges{venueName ? ` at ${venueName}` : ''}</div>
      <p className="mt-0.5 text-[11px] text-amber-900">Paid directly to the venue. They are not part of your Orion Aquatics fees or invoices.</p>
      <div className="mt-2 space-y-1">
        {mine.map((c) => (
          <div key={c.id} className="flex items-baseline justify-between gap-3 text-xs text-slate-800">
            <span>{c.name}{c.note ? <span className="text-slate-500"> · {c.note}</span> : null}</span>
            <span className="font-mono-num font-semibold whitespace-nowrap">KES {c.amountKes.toLocaleString()} {POOL_BASIS_LABEL[c.basis as PoolChargeBasis] ?? ''}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
