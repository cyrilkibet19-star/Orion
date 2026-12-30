import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { authFetch } from '../../lib/firebase';
import { useCatalog } from '../../lib/catalog';
import { RELATIONSHIPS } from '../../shared/onboarding';
import { useAuth, useCapabilities } from '../../lib/authContext';
import { ClientAccess } from '../../components/ClientAccess';
import { KitPicker, useJoiningTees, type KitChoice } from '../../components/KitPicker';
import { PlanManager } from '../../components/TrainingDays';
import { FORM_TEMPLATES } from '../../shared/formTemplates';
import { FormSigner, type SignPayload } from '../../components/FormSigner';
import { SignedFormView, type SignedFormRecord } from '../../components/SignedFormView';
import { DocumentChecklist, siblingsNeeding, type FormSwimmer, type RequiredForm } from '../../components/DocumentChecklist';

interface Ctx {
  account: { id: number; accountCode: string; guardianName: string; guardianPhone: string; guardianEmail: string; emergencyContactName: string; emergencyContactPhone: string; onboardingStatus: string; assistedByEmail: string };
  swimmers: Array<FormSwimmer & { kitWish: (KitChoice & { productName: string }) | null }>;
  required: RequiredForm[];
  missing: string[];
}
const inputCls = 'w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-[#0284C7] focus:outline-none focus:ring-2 focus:ring-sky-200';

export default function AdminAssistedOnboarding() {
  const [params, setParams] = useSearchParams();
  const accountId = Number(params.get('account')) || null;
  const navigate = useNavigate();
  const { session } = useAuth();
  const { has } = useCapabilities();
  const branches = session?.branches ?? [];
  const catalog = useCatalog();
  const tees = useJoiningTees();
  const [kits, setKits] = useState<Record<number, KitChoice>>({});

  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [signing, setSigning] = useState<RequiredForm | null>(null);
  const [viewId, setViewId] = useState<number | null>(null);
  const [viewed, setViewed] = useState<{ form: SignedFormRecord; swimmer: FormSwimmer | null; account: { accountCode: string } } | null>(null);
  const [client, setClient] = useState({ guardianName: '', guardianPhone: '', guardianEmail: '', guardianRelationship: '', preferredProgrammeId: 0, branchId: session?.activeBranchId || branches[0]?.id || 1 });
  const [sw, setSw] = useState({ firstName: '', lastName: '', dob: '', gender: '' });

  const load = useCallback(async () => {
    if (!accountId) return;
    const res = await authFetch(`/api/admin/forms/${accountId}`);
    const d = await res.json();
    if (!res.ok) setError(d.error ?? 'Could not load this onboarding.');
    else { setCtx(d); setError(null); }
  }, [accountId]);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (viewId === null) return;
    setViewed(null);
    (async () => {
      const res = await authFetch(`/api/admin/forms/view/${viewId}`);
      const d = await res.json();
      if (res.ok) setViewed(d); else { setError(d.error ?? 'Could not open the form.'); setViewId(null); }
    })();
  }, [viewId]);

  const post = async (url: string, body: unknown) => {
    setBusy(true); setError(null);
    try {
      const res = await authFetch(url, { method: 'POST', body: JSON.stringify(body) });
      const d = await res.json();
      if (!res.ok) { setError(d.error ?? 'Request failed.'); return null; }
      return d;
    } finally { setBusy(false); }
  };

  const createAccount = async () => {
    const d = await post('/api/admin/assisted/accounts', client);
    if (d) setParams({ account: String(d.account.id) });
  };
  const addSwimmer = async () => {
    const d = await post(`/api/admin/assisted/accounts/${accountId}/swimmers`, sw);
    if (d) { setSw({ firstName: '', lastName: '', dob: '', gender: '' }); await load(); }
  };
  const chooseKit = async (swimmerId: number, kit: KitChoice) => {
    setKits((k) => ({ ...k, [swimmerId]: kit }));
    if (!kit.size) return;
    const res = await authFetch(`/api/admin/accounts/${accountId}/swimmers/${swimmerId}/kit`, { method: 'PUT', body: JSON.stringify(kit) });
    if (!res.ok) return setError((await res.json()).error ?? 'Could not save the t-shirt.');
    await load();
  };
  const submitForApproval = async () => {
    const d = await post(`/api/admin/assisted/accounts/${accountId}/submit`, {});
    if (d) navigate(`/admin/clients/${accountId}/documents`);
  };

  // ---- Step 1: client details ----
  if (!accountId) {
    const ok = client.guardianName.trim().length >= 3 && client.guardianPhone.trim().length >= 7 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(client.guardianEmail) && client.guardianRelationship !== '' && client.preferredProgrammeId > 0;
    return (
      <div className="mx-auto max-w-xl space-y-5">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#0B1F3A]">Help a client sign up</h1>
          <p className="text-sm text-slate-600">Register a client who needs help. You will fill the forms with them, and they sign on this device. Then they open their own portal with their Google account.</p>
        </div>
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
          <div><label className="mb-1 block text-xs font-semibold">Parent / guardian full name *</label><input className={inputCls} value={client.guardianName} onChange={(e) => setClient({ ...client, guardianName: e.target.value })} /></div>
          <div><label className="mb-1 block text-xs font-semibold">Mobile number *</label><input className={inputCls} type="tel" value={client.guardianPhone} onChange={(e) => setClient({ ...client, guardianPhone: e.target.value })} /></div>
          <div><label htmlFor="client-email" className="mb-1 block text-xs font-semibold">Client's Google email *</label><input id="client-email" autoCapitalize="none" autoCorrect="off" aria-describedby="client-email-help" className={inputCls} type="email" value={client.guardianEmail} onChange={(e) => setClient({ ...client, guardianEmail: e.target.value })} /><p id="client-email-help" className="mt-1 text-xs text-slate-500">The email on their Google account, usually the one on their Android phone. Read it back to them: whoever owns this email sees the family's details.</p></div>
          <div>
            <label className="mb-1 block text-xs font-semibold">Branch *</label>
            <select className={inputCls} value={client.branchId} onChange={(e) => setClient({ ...client, branchId: Number(e.target.value), preferredProgrammeId: 0 })}>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold">Relationship to the swimmer *</label>
            <select className={inputCls} value={client.guardianRelationship} onChange={(e) => setClient({ ...client, guardianRelationship: e.target.value })}>
              <option value="">Select…</option>{RELATIONSHIPS.map((r) => <option key={r}>{r}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold">Squad *</label>
            <select className={inputCls} value={client.preferredProgrammeId} onChange={(e) => setClient({ ...client, preferredProgrammeId: Number(e.target.value) })}>
              <option value={0}>Select…</option>{(catalog?.programmes ?? []).filter((p) => p.branchId === client.branchId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          {error && <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p>}
          <button type="button" disabled={!ok || busy} onClick={createAccount} className="w-full rounded-xl bg-[#0284C7] py-3 text-sm font-semibold text-white disabled:opacity-40">Start onboarding</button>
        </div>
      </div>
    );
  }

  if (!ctx) return error ? <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</p> : <div className="h-48 animate-pulse rounded-2xl bg-slate-200" />;

  if (viewId !== null) {
    if (!viewed) return <div className="h-48 animate-pulse rounded-2xl bg-slate-200" />;
    return <SignedFormView form={viewed.form} swimmer={viewed.swimmer} accountCode={viewed.account.accountCode} onBack={() => { setViewed(null); setViewId(null); }} />;
  }

  if (signing) {
    const template = FORM_TEMPLATES[signing.formType];
    const swimmer = ctx.swimmers.find((s) => s.id === signing.swimmerId) ?? null;
    const a = ctx.account;
    const submit = async (p: SignPayload) => {
      const res = await authFetch('/api/admin/assisted/forms/sign', { method: 'POST', body: JSON.stringify({ ...p, accountId: a.id }) });
      const d = await res.json();
      if (!res.ok) return d.error ?? 'Could not save the signed form.';
      setSigning(null);
      await load();
      return null;
    };
    return (
      <div className="mx-auto max-w-3xl space-y-3">
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Hand this device to {a.guardianName} to review and sign. Your name is recorded as the assisting staff member.</p>
        <FormSigner template={template} swimmer={swimmer} assisted initial={signing.prefill} siblings={siblingsNeeding(signing, ctx.required, ctx.swimmers)} defaultSignerName={a.guardianName} onSubmit={submit} onCancel={() => setSigning(null)} />
      </div>
    );
  }

  // ---- Steps 2-4: swimmers, documents, submit ----
  const locked = !['draft', 'info_requested'].includes(ctx.account.onboardingStatus);
  const age = (dob: string) => { const d = new Date(dob); return Number.isNaN(d.getTime()) ? null : Math.floor((Date.now() - d.getTime()) / 31557600000); };
  const swOk = sw.firstName.trim() && sw.lastName.trim() && age(sw.dob) !== null;
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-[#0B1F3A]">Sign-up for {ctx.account.guardianName} ({ctx.account.accountCode})</h1>
        <p className="text-xs text-slate-500">{ctx.account.guardianPhone} · {ctx.account.guardianEmail} · status {ctx.account.onboardingStatus.replace(/_/g, ' ')}</p>
      </div>
      {error && <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p>}

      {has('admin:client_access') && <ClientAccess accountId={ctx.account.id} name={ctx.account.guardianName} phone={ctx.account.guardianPhone} onChanged={() => void load()} />}

      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-bold text-[#0B1F3A]">1. Swimmers</h2>
        {ctx.swimmers.map((s) => <p key={s.id} className="text-sm text-slate-700">{s.firstName} {s.lastName} · born {s.dob}</p>)}
        {!locked && (
          <div className="grid gap-2 sm:grid-cols-4">
            <input className={inputCls} placeholder="First name" value={sw.firstName} onChange={(e) => setSw({ ...sw, firstName: e.target.value })} />
            <input className={inputCls} placeholder="Last name" value={sw.lastName} onChange={(e) => setSw({ ...sw, lastName: e.target.value })} />
            <input className={inputCls} type="date" aria-label="Date of birth" value={sw.dob} onChange={(e) => setSw({ ...sw, dob: e.target.value })} />
            <button type="button" disabled={!swOk || busy} onClick={addSwimmer} className="rounded-lg bg-[#0B1F3A] px-3 py-2.5 text-xs font-semibold text-white disabled:opacity-40">Add swimmer</button>
          </div>
        )}
      </section>

      {ctx.swimmers.length > 0 && !locked && has('ops:slots_manage') && (
        <section className="space-y-3">
          <h2 className="text-sm font-bold text-[#0B1F3A]">2. Training days</h2>
          <PlanManager key={ctx.swimmers.length} base={`/api/admin/accounts/${ctx.account.id}`} staff />
        </section>
      )}

      {ctx.swimmers.length > 0 && !locked && !!tees?.length && (
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
          <div><h2 className="text-sm font-bold text-[#0B1F3A]">Joining t-shirt</h2><p className="text-xs text-slate-600">Added to the joining fees on approval. Hand it over once fees are cleared.</p></div>
          {ctx.swimmers.map((s) => <KitPicker key={s.id} tees={tees} name={s.firstName} value={kits[s.id] ?? s.kitWish} onChange={(k) => void chooseKit(s.id, k)} />)}
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-sm font-bold text-[#0B1F3A]">3. Documents (client signs on this device)</h2>
        <DocumentChecklist required={ctx.required} swimmers={ctx.swimmers} onSign={locked ? undefined : (r) => setSigning(r)} signLabel="Fill & sign" onView={(r) => r.signed && setViewId(r.signed.id)} />
      </section>

      <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-bold text-[#0B1F3A]">4. Submit for approval</h2>
        <p className="text-xs text-slate-600">Another authorised staff member reviews and approves, because the person who assisted cannot approve their own onboarding.</p>
        {ctx.missing.length > 0 && <p className="text-xs text-amber-800">Still needed: {ctx.missing.join('; ')}.</p>}
        <button type="button" disabled={locked || busy || ctx.swimmers.length === 0 || ctx.missing.length > 0} onClick={submitForApproval} className="w-full rounded-xl bg-[#0284C7] py-3 text-sm font-semibold text-white disabled:opacity-40">Submit for approval</button>
      </section>
    </div>
  );
}
