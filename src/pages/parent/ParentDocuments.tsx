import React, { useCallback, useEffect, useState } from 'react';
import { authFetch } from '../../lib/firebase';
import { FORM_TEMPLATES } from '../../shared/formTemplates';
import { FormSigner, type SignPayload } from '../../components/FormSigner';
import { SignedFormView, type SignedFormRecord } from '../../components/SignedFormView';
import { DocumentChecklist, type FormSwimmer, type RequiredForm } from '../../components/DocumentChecklist';

interface Ctx {
  account: { id: number; accountCode: string; guardianName: string; guardianPhone: string; guardianEmail: string; emergencyContactName: string; emergencyContactPhone: string; onboardingStatus: string };
  swimmers: FormSwimmer[];
  required: RequiredForm[];
}

type Mode = { kind: 'list' } | { kind: 'sign'; item: RequiredForm } | { kind: 'view'; formId: number };

export default function ParentDocuments() {
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>({ kind: 'list' });
  const [viewed, setViewed] = useState<{ form: SignedFormRecord; swimmer: FormSwimmer | null; account: { accountCode: string } } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await authFetch('/api/parent/forms');
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? 'Could not load your documents.');
      setCtx(d);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your documents.');
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (mode.kind !== 'view') return;
    setViewed(null);
    (async () => {
      const res = await authFetch(`/api/parent/forms/${mode.formId}`);
      const d = await res.json();
      if (res.ok) setViewed(d);
      else setError(d.error ?? 'Could not open the form.');
    })();
  }, [mode]);

  if (error && !ctx) return <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</p>;
  if (!ctx) return <div className="h-48 animate-pulse rounded-2xl bg-slate-200" />;

  if (mode.kind === 'view') {
    if (!viewed) return <div className="h-48 animate-pulse rounded-2xl bg-slate-200" />;
    return <SignedFormView form={viewed.form} swimmer={viewed.swimmer} accountCode={viewed.account.accountCode} onBack={() => { setViewed(null); setMode({ kind: 'list' }); }} />;
  }

  if (mode.kind === 'sign') {
    const { item } = mode;
    const template = FORM_TEMPLATES[item.formType];
    const swimmer = ctx.swimmers.find((s) => s.id === item.swimmerId) ?? null;
    const a = ctx.account;
    const initial: Record<string, unknown> =
      item.formType === 'registration'
        ? { fullLegalName: a.guardianName, mobile: a.guardianPhone, email: a.guardianEmail, ecName: a.emergencyContactName, ecPhone: a.emergencyContactPhone }
        : item.formType === 'medical'
          ? { emName: a.emergencyContactName, emPhone: a.emergencyContactPhone }
          : {};
    const submit = async (p: SignPayload) => {
      const res = await authFetch('/api/parent/forms/sign', { method: 'POST', body: JSON.stringify(p) });
      const d = await res.json();
      if (!res.ok) return d.error ?? 'Could not save your signed form.';
      await load();
      setMode({ kind: 'list' });
      return null;
    };
    return <FormSigner template={template} swimmer={swimmer} initial={initial} defaultSignerName={a.guardianName} onSubmit={submit} onCancel={() => setMode({ kind: 'list' })} />;
  }

  const done = ctx.required.filter((r) => r.signed).length;
  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-[#0B1F3A]">Your documents</h1>
        <p className="text-sm text-slate-600">
          Sign the registration form, plus a medical form and a consent agreement for each swimmer. Your application can be approved once all {ctx.required.length} are signed.
        </p>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-200" aria-label={`${done} of ${ctx.required.length} signed`}>
          <div className="h-full rounded-full bg-[#0284C7] transition-all" style={{ width: `${(done / Math.max(1, ctx.required.length)) * 100}%` }} />
        </div>
        <p className="mt-1 text-xs text-slate-500">{done} of {ctx.required.length} signed</p>
      </div>
      {ctx.swimmers.length === 0 && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Add your swimmers in Onboarding first. A medical form and consent agreement are needed for each swimmer.
        </p>
      )}
      {error && <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <DocumentChecklist
        required={ctx.required}
        swimmers={ctx.swimmers}
        onSign={(r) => setMode({ kind: 'sign', item: r })}
        onView={(r) => r.signed && setMode({ kind: 'view', formId: r.signed.id })}
      />
    </div>
  );
}
