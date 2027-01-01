import React from 'react';
import { Link } from 'react-router-dom';
import { Notice, card, primary, usePage } from './ui';

/** Inactive clients who asked to come back. Shows nothing when there are none. */
export const ActivationRequests: React.FC<{ onChanged?: () => void }> = ({ onChanged }) => {
  const { data, msg, busy, send } = usePage<{ requests: Array<{ id: number; name: string; code: string; phone: string; requestedAt: string }> }>('/api/admin/activation-requests');
  if (!data || (data.requests.length === 0 && !msg)) return null;
  return (
    <section className={`${card} space-y-2`}>
      {data.requests.length > 0 && <h2 className="font-display text-base font-bold text-[#0B1F3A]">Asking to be activated ({data.requests.length})</h2>}
      <Notice msg={msg} />
      <ul className="divide-y divide-slate-100">
        {data.requests.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 py-2 text-sm">
            <Link to={`/admin/clients/${r.id}`} className="min-w-0"><span className="block font-semibold text-[#0B1F3A]">{r.name}</span><span className="text-xs text-slate-600">{r.code}, {r.phone}, {new Date(r.requestedAt).toLocaleDateString()}</span></Link>
            <button type="button" disabled={busy} className={primary} onClick={async () => { if (await send('POST', `/api/admin/accounts/${r.id}/active`, { active: true }, `${r.name} is active again and has been told.`)) onChanged?.(); }}>Activate</button>
          </li>
        ))}
      </ul>
    </section>
  );
};
