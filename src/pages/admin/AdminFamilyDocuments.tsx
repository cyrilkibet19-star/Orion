import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { authFetch } from '../../lib/firebase';
import { SignedFormView, type SignedFormRecord } from '../../components/SignedFormView';
import { DocumentChecklist, type FormSwimmer, type RequiredForm } from '../../components/DocumentChecklist';

interface Ctx {
  account: { id: number; accountCode: string; guardianName: string; onboardingStatus: string; assistedByEmail: string };
  swimmers: FormSwimmer[];
  required: RequiredForm[];
  missing: string[];
  canViewMedical: boolean;
}

export default function AdminFamilyDocuments() {
  const { id } = useParams();
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewId, setViewId] = useState<number | null>(null);
  const [viewed, setViewed] = useState<{ form: SignedFormRecord; swimmer: FormSwimmer | null; account: { accountCode: string } } | null>(null);

  const load = useCallback(async () => {
    const res = await authFetch(`/api/admin/forms/${id}`);
    const d = await res.json();
    if (!res.ok) setError(d.error ?? 'Could not load documents.');
    else setCtx(d);
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (viewId === null) return;
    setViewed(null);
    (async () => {
      const res = await authFetch(`/api/admin/forms/view/${viewId}`);
      const d = await res.json();
      if (res.ok) setViewed(d);
      else { setError(d.error ?? 'Could not open the form.'); setViewId(null); }
    })();
  }, [viewId]);

  if (error && !ctx) return <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</p>;
  if (!ctx) return <div className="h-48 animate-pulse rounded-2xl bg-slate-200" />;

  if (viewId !== null) {
    if (!viewed) return <div className="h-48 animate-pulse rounded-2xl bg-slate-200" />;
    return <SignedFormView form={viewed.form} swimmer={viewed.swimmer} accountCode={viewed.account.accountCode} onBack={() => { setViewed(null); setViewId(null); }} />;
  }

  const assistedDraft = ctx.account.assistedByEmail && ['draft', 'info_requested'].includes(ctx.account.onboardingStatus);
  return (
    <div className="space-y-5">
      <div>
        <Link to={`/admin/clients/${ctx.account.id}`} className="text-xs font-semibold text-[#0284C7]">← Client 360</Link>
        <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-[#0B1F3A]">Documents · {ctx.account.guardianName} ({ctx.account.accountCode})</h1>
        <p className="text-xs text-slate-500">Status: {ctx.account.onboardingStatus.replace('_', ' ')}{ctx.account.assistedByEmail ? ` · assisted onboarding by ${ctx.account.assistedByEmail}` : ''}</p>
      </div>
      {ctx.missing.length > 0 ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Cannot be approved yet. Missing signed documents: {ctx.missing.join('; ')}.
        </p>
      ) : (
        <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">All required documents are signed.</p>
      )}
      {assistedDraft && (
        <Link to={`/admin/assisted?account=${ctx.account.id}`} className="inline-block rounded-xl bg-[#0284C7] px-4 py-2.5 text-xs font-semibold text-white">Continue assisted onboarding</Link>
      )}
      {error && <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <DocumentChecklist
        required={ctx.required}
        swimmers={ctx.swimmers}
        onView={(r) => r.signed && setViewId(r.signed.id)}
        hideView={(r) => r.formType === 'medical' && !ctx.canViewMedical}
      />
      {!ctx.canViewMedical && <p className="text-xs text-slate-500">Medical forms are visible only to roles with medical access. Opening one is recorded in the audit log.</p>}
    </div>
  );
}
