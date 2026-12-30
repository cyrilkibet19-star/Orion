import React from 'react';
import { PolicyDocument } from '../../components/PolicyText';
import { Notice, Title, primary, usePage } from '../../components/ui';
import type { PolicySection } from '../../shared/policies';

interface Data { policy: { version: number; publishedAt: string; changeNote: string; sections: PolicySection[]; readAt: string | null; canConfirm: boolean } | null }

export default function ParentPolicies() {
  const { data, msg, busy, send } = usePage<Data>('/api/parent/policies');
  if (!data) return <><Notice msg={msg} />{!msg && <div className="h-64 animate-pulse rounded-2xl bg-slate-200" />}</>;
  const p = data.policy;
  if (!p) return <div className="space-y-4"><Title title="Club policies" /><p className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-700">Orion has not published its policies here yet. You will get a notice when they are ready.</p></div>;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Title title="Club policies" text={`Version ${p.version}, ${new Date(p.publishedAt).toLocaleDateString('en-KE', { day: 'numeric', month: 'long', year: 'numeric' })}. Tap a heading to open it.`} />
      <Notice msg={msg} />
      {p.changeNote && <p className="rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm text-[#0B1F3A]"><strong>What changed:</strong> {p.changeNote}</p>}
      <PolicyDocument sections={p.sections} />
      {p.canConfirm && (p.readAt
        ? <p className="text-sm text-slate-600">You confirmed you read this version on {new Date(p.readAt).toLocaleDateString('en-KE')}.</p>
        : <button type="button" disabled={busy} className={`${primary} w-full sm:w-auto`} onClick={() => void send('POST', '/api/parent/policies/read', { version: p.version }, 'Thank you. Saved.')}>I have read the policies</button>)}
    </div>
  );
}
