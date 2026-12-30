import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, FileSignature, Plus, Trash2 } from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { apiUrl, useLiveRefresh } from '../../lib/api';
import { useAuth } from '../../lib/authContext';
import { KitPicker, kitOk, useJoiningTees } from '../../components/KitPicker';
import PoolChargesNotice from '../../components/PoolChargesNotice';
import { MonthsAndStart, QuoteBox, SlotPicker, kes, slotTime, useQuote, type PlanOptions, type SlotOption } from '../../components/TrainingDays';
import { todayInNairobi } from '../../shared/slots';
import type { Quote } from '../../shared/billing';
import { SwimmerFields, blankSwimmer, fieldCls, labelCls, type SwimmerDraft } from '../../components/SwimmerFields';
import { PATHWAY_SQUADS, squadForProgramme } from '../../shared/pathway';
import { RELATIONSHIPS, STAGE_LABEL, STAGE_STEPS, isEmail, isPhone, swimmerStatusLabel, validateSwimmer, type OnboardingStage } from '../../shared/onboarding';

// v3: a squad and training days for each swimmer. Older saved drafts had one package for the family, so they are not reused.
const AUTOSAVE_KEY = 'orion_parent_onboarding_draft_v3';
const STEPS = ['You', 'Swimmers', 'Squad', 'Training days and t-shirt', 'Finish'];

interface Draft {
  step: number;
  guardianName: string;
  guardianRelationship: string;
  guardianPhone: string;
  guardianEmail: string;
  whatsappSame: boolean;
  whatsappNumber: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  emergencyContactRelationship: string;
  branchId: number;
  months: number;
  startDate: string;
  safeguardingAccepted: boolean;
  dataPrivacyAccepted: boolean;
  photoMediaOptIn: boolean;
  swimmers: SwimmerDraft[];
}

interface CatalogData {
  branches: Array<{ id: number; name: string; location: string }>;
  programmes: Array<{ id: number; branchId: number; name: string; level: string; ageRange: string }>;
}

interface Overview {
  account: (Partial<Draft> & { onboardingStatus: string; statusReason: string; preferredProgrammeId: number | null }) | null;
  stage: OnboardingStage;
  documents: { signed: number; total: number };
  swimmers: Array<{ id: number; firstName: string; lastName: string; dob: string; gender: string; swimCloudUrl: string; enrolmentStatus: string; programmeId: number | null; planWish: { slotIds: number[]; months: number; startDate: string } | null; kitWish?: { productId: number; size: string } | null }>;
  swimmerMedical?: Array<{ swimmerId: number; allergies: string; conditions: string; medications: string }>;
}

const emptyDraft = (name: string, email: string): Draft => ({
  step: 1, guardianName: name, guardianRelationship: '', guardianPhone: '', guardianEmail: email, whatsappSame: true, whatsappNumber: '',
  emergencyContactName: '', emergencyContactPhone: '', emergencyContactRelationship: '', branchId: 0, months: 1, startDate: todayInNairobi(),
  safeguardingAccepted: false, dataPrivacyAccepted: false, photoMediaOptIn: false, swimmers: [blankSwimmer()],
});

function loadSaved(): Draft | null {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    const d = raw ? (JSON.parse(raw) as Draft) : null;
    return d && Array.isArray(d.swimmers) && d.swimmers.length > 0 && d.step >= 1 && d.step <= STEPS.length ? d : null;
  } catch { return null; }
}

const squadOrder = (name: string) => PATHWAY_SQUADS.findIndex((s) => s.key === squadForProgramme(name)?.key);

/** The first problem on a step, or null when it is complete. */
function stepProblem(step: number, d: Draft): string | null {
  if (step === 1) {
    if (d.guardianName.trim().length < 3) return 'Enter your full name.';
    if (!d.guardianRelationship) return 'Choose your relationship to the swimmer.';
    if (!isPhone(d.guardianPhone)) return 'Enter a valid mobile number, for example 0712 345 678.';
    if (!d.whatsappSame && !isPhone(d.whatsappNumber)) return 'Enter a valid WhatsApp number.';
    if (!isEmail(d.guardianEmail)) return 'Enter a valid email address.';
    if (d.emergencyContactName.trim().length < 3) return 'Enter an emergency contact name.';
    if (!d.emergencyContactRelationship) return 'Choose the emergency contact\'s relationship.';
    if (!isPhone(d.emergencyContactPhone)) return 'Enter a valid emergency contact phone.';
  }
  if (step === 2) {
    for (const s of d.swimmers) {
      const v = validateSwimmer(s);
      if (!v.ok) return v.error;
    }
  }
  if (step === 3) {
    if (!d.branchId) return 'Choose a branch.';
    const s = d.swimmers.find((x) => !x.programmeId);
    if (s) return `Choose a squad for ${s.firstName}.`;
  }
  if (step === 5 && (!d.safeguardingAccepted || !d.dataPrivacyAccepted)) return 'Tick the two required consents to submit.';
  return null;
}

export default function ParentOnboarding() {
  const { session } = useAuth();
  const [catalog, setCatalog] = useState<CatalogData | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(() => loadSaved() ?? emptyDraft(session?.user.displayName ?? '', session?.user.email ?? ''));

  const loadOverview = useCallback(async () => {
    try {
      const res = await authFetch('/api/parent/overview');
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not load your account.');
      setOverview(d);
      setLoadError(null);
      return d as Overview;
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Could not load your account.');
      return null;
    }
  }, []);

  useEffect(() => {
    fetch(apiUrl('/api/public/catalog')).then((r) => r.json()).then(setCatalog).catch(() => setLoadError('Could not load branches. Check your connection.'));
    void loadOverview().then((d) => {
      const a = d?.account;
      // Asked for more information: start from what was already sent, not from a blank form.
      if (a && a.onboardingStatus === 'info_requested' && !loadSaved()) {
        setDraft((p) => ({
          ...p,
          guardianName: a.guardianName ?? p.guardianName, guardianRelationship: a.guardianRelationship ?? '', guardianPhone: a.guardianPhone ?? '',
          guardianEmail: a.guardianEmail ?? p.guardianEmail, whatsappSame: a.whatsappNumber === a.guardianPhone, whatsappNumber: a.whatsappNumber ?? '',
          emergencyContactName: a.emergencyContactName ?? '', emergencyContactPhone: a.emergencyContactPhone ?? '', emergencyContactRelationship: a.emergencyContactRelationship ?? '',
          branchId: a.branchId ?? 0, months: d.swimmers.find((s) => s.planWish)?.planWish?.months ?? 1,
          swimmers: d.swimmers.length === 0 ? p.swimmers : d.swimmers.map((s) => {
            const m = d.swimmerMedical?.find((x) => x.swimmerId === s.id);
            const val = (v?: string) => (!v || /^none/i.test(v) ? '' : v);
            const med = { allergies: val(m?.allergies), conditions: val(m?.conditions), medications: val(m?.medications) };
            return { ...blankSwimmer(), firstName: s.firstName, lastName: s.lastName, dob: s.dob, gender: s.gender, swimCloudUrl: s.swimCloudUrl, hasHealthInfo: m ? Object.values(med).some(Boolean) : null, ...med, programmeId: s.programmeId ?? a.preferredProgrammeId ?? 0, slotIds: s.planWish?.slotIds ?? [], kit: s.kitWish ? { productId: s.kitWish.productId, size: s.kitWish.size } : null };
          }),
        }));
      }
    });
  }, [loadOverview]);
  useLiveRefresh(loadOverview);

  const open = !overview?.account || ['draft', 'info_requested'].includes(overview.account.onboardingStatus);
  useEffect(() => {
    if (!open) return;
    try { localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(draft)); } catch { /* storage full or blocked */ }
  }, [draft, open]);

  // A message about a missing answer goes away as soon as the parent fixes it.
  useEffect(() => { setError(null); }, [draft]);
  const patch = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));

  // Pick sensible starting choices once the catalog is in.
  useEffect(() => {
    if (!catalog?.branches.length) return;
    setDraft((d) => {
      const branchId = catalog.branches.some((b) => b.id === d.branchId) ? d.branchId : catalog.branches[0]!.id;
      const ok = (s: SwimmerDraft) => catalog.programmes.some((p) => p.id === s.programmeId && p.branchId === branchId);
      const today = todayInNairobi();
      return { ...d, branchId, startDate: d.startDate < today ? today : d.startDate, swimmers: d.swimmers.map((s) => (ok(s) ? s : { ...s, programmeId: 0, slotIds: [] })) };
    });
  }, [catalog]);

  // Training times for the chosen branch, refreshed when the parent comes back to the step.
  const [options, setOptions] = useState<PlanOptions | null>(null);
  const [quotes, setQuotes] = useState<Record<number, Quote | null>>({});
  useEffect(() => {
    if (!draft.branchId || draft.step < 3) return;
    let live = true;
    authFetch(`/api/parent/plan/options?branchId=${draft.branchId}`).then(async (r) => { if (live && r.ok) setOptions(await r.json()); }).catch(() => {});
    return () => { live = false; };
  }, [draft.branchId, draft.step]);
  const tees = useJoiningTees();
  const patchSwimmer = useCallback((i: number, p: Partial<SwimmerDraft>) => setDraft((d) => ({ ...d, swimmers: d.swimmers.map((s, k) => (k === i ? { ...s, ...p } : s)) })), []);
  const onQuote = useCallback((i: number, q: Quote | null) => setQuotes((x) => (x[i] === q ? x : { ...x, [i]: q })), []);

  /** Every squad runs at every branch: changing branch keeps each swimmer's squad. The days are picked again. */
  const switchBranch = (nb: number) => {
    const progs = catalog?.programmes ?? [];
    setOptions(null);
    setDraft((d) => ({ ...d, branchId: nb, swimmers: d.swimmers.map((s) => {
      const cur = progs.find((p) => p.id === s.programmeId);
      const key = cur && squadForProgramme(cur.name)?.key;
      return { ...s, slotIds: [], programmeId: (key && progs.find((p) => p.branchId === nb && squadForProgramme(p.name)?.key === key)?.id) || 0 };
    }) }));
  };

  const go = (step: number) => {
    setError(null);
    patch({ step });
    window.scrollTo({ top: 0 });
  };
  const problem = (step: number) => {
    const noKit = step === 4 ? draft.swimmers.find((s) => !kitOk(tees, s.kit)) : undefined;
    return stepProblem(step, draft) ?? (noKit ? `Choose a joining t-shirt and size for ${noKit.firstName}.` : null);
  };
  const next = () => {
    const p = problem(draft.step);
    if (p) return setError(p);
    go(draft.step + 1);
  };

  const submit = async () => {
    for (let i = 1; i <= STEPS.length; i++) {
      const p = problem(i);
      if (p) { if (i !== draft.step) go(i); else setError(p); return; }
    }
    setSubmitting(true);
    setError(null);
    try {
      const { step: _step, whatsappSame, months, startDate, ...rest } = draft;
      const body = {
        ...rest,
        preferredProgrammeId: draft.swimmers[0]!.programmeId,
        swimmers: draft.swimmers.map(({ slotIds, ...s }) => ({ ...s, plan: slotIds?.length ? { slotIds, months, startDate } : null })),
      };
      const res = await authFetch('/api/parent/onboarding', { method: 'POST', body: JSON.stringify({ ...body, whatsappNumber: whatsappSame ? draft.guardianPhone : draft.whatsappNumber }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not submit.');
      try { localStorage.removeItem(AUTOSAVE_KEY); } catch { /* ignore */ }
      await loadOverview();
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not submit. Try again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!overview && !loadError) return <div className="mx-auto h-64 max-w-3xl animate-pulse rounded-2xl bg-slate-200" />;
  if (overview && !open) return <StatusView overview={overview} reload={loadOverview} />;

  const programmes = (catalog?.programmes ?? []).filter((p) => p.branchId === draft.branchId)
    .sort((a, b) => squadOrder(a.name) - squadOrder(b.name));
  const squadName = (id?: number) => programmes.find((p) => p.id === id)?.name ?? '';
  const slotsOf = (sw: SwimmerDraft) => (sw.slotIds ?? []).map((id) => options?.slots.find((s) => s.id === id)).filter((s): s is SlotOption => !!s);
  const picked = draft.swimmers.filter((s) => s.slotIds?.length);
  const familyTotal = draft.swimmers.reduce((n, s, i) => n + (s.slotIds?.length ? quotes[i]?.totalKes ?? 0 : 0), 0);
  const branch = catalog?.branches.find((b) => b.id === draft.branchId);
  const teeOf = (s: SwimmerDraft) => tees?.find((t) => t.id === s.kit?.productId);
  const teeTotal = draft.swimmers.reduce((n, s) => n + (teeOf(s)?.priceKes ?? 0), 0);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-[#0B1F3A]">Join Orion Aquatics</h1>
        <p className="mt-1 text-sm text-slate-600">Step {draft.step} of {STEPS.length}: {STEPS[draft.step - 1]}. Your answers are saved on this device.</p>
        <div className="mt-3 flex gap-1.5" aria-hidden>
          {STEPS.map((s, i) => <span key={s} className={`h-1.5 flex-1 rounded-full ${i < draft.step ? 'bg-[#0284C7]' : 'bg-slate-200'}`} />)}
        </div>
      </div>

      {overview?.account?.onboardingStatus === 'info_requested' && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <strong>Orion needs a little more information.</strong> {overview.account.statusReason} Update your details below and submit again.
        </div>
      )}
      {loadError && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{loadError}</div>}

      <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
        {draft.step === 1 && (
          <>
            <h2 className="font-display text-lg font-bold text-[#0B1F3A]">About you</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className={labelCls}>Your full name
                <input className={fieldCls} autoComplete="name" value={draft.guardianName} onChange={(e) => patch({ guardianName: e.target.value })} />
              </label>
              <Relationship label="Relationship to the swimmer" value={draft.guardianRelationship} onChange={(v) => patch({ guardianRelationship: v })} />
              <label className={labelCls}>Mobile number
                <input type="tel" className={fieldCls} autoComplete="tel" placeholder="0712 345 678" value={draft.guardianPhone} onChange={(e) => patch({ guardianPhone: e.target.value })} />
              </label>
              <label className={labelCls}>Email
                <input type="email" className={fieldCls} autoComplete="email" value={draft.guardianEmail} onChange={(e) => patch({ guardianEmail: e.target.value })} />
              </label>
              <label className="flex min-h-11 items-center gap-3 text-sm text-slate-700 sm:col-span-2">
                <input type="checkbox" className="h-5 w-5 accent-[#0284C7]" checked={draft.whatsappSame} onChange={(e) => patch({ whatsappSame: e.target.checked })} />
                My WhatsApp is the same number
              </label>
              {!draft.whatsappSame && (
                <label className={labelCls}>WhatsApp number
                  <input type="tel" className={fieldCls} value={draft.whatsappNumber} onChange={(e) => patch({ whatsappNumber: e.target.value })} />
                </label>
              )}
            </div>
            <div className="space-y-3 border-t border-slate-100 pt-4">
              <h3 className="text-sm font-bold text-[#0B1F3A]">Emergency contact</h3>
              <p className="text-xs text-slate-500">Someone we can call if we cannot reach you.</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className={labelCls}>Full name
                  <input className={fieldCls} value={draft.emergencyContactName} onChange={(e) => patch({ emergencyContactName: e.target.value })} />
                </label>
                <Relationship label="Relationship to the swimmer" value={draft.emergencyContactRelationship} onChange={(v) => patch({ emergencyContactRelationship: v })} />
                <label className={labelCls}>Phone
                  <input type="tel" className={fieldCls} value={draft.emergencyContactPhone} onChange={(e) => patch({ emergencyContactPhone: e.target.value })} />
                </label>
              </div>
            </div>
          </>
        )}

        {draft.step === 2 && (
          <>
            <h2 className="font-display text-lg font-bold text-[#0B1F3A]">Your swimmers</h2>
            {draft.swimmers.map((sw, idx) => (
              <div key={idx} className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-[#0B1F3A]">{sw.firstName.trim() || `Swimmer ${idx + 1}`}</span>
                  {draft.swimmers.length > 1 && (
                    <button type="button" onClick={() => patch({ swimmers: draft.swimmers.filter((_, i) => i !== idx) })} className="inline-flex min-h-11 items-center gap-1 px-2 text-xs font-semibold text-red-600">
                      <Trash2 className="h-4 w-4" /> Remove
                    </button>
                  )}
                </div>
                <SwimmerFields idPrefix={`sw${idx}`} value={sw} onChange={(p) => setDraft((d) => ({ ...d, swimmers: d.swimmers.map((s, i) => (i === idx ? { ...s, ...p } : s)) }))} />
              </div>
            ))}
            {draft.swimmers.length < 10 && (
              <button
                type="button"
                onClick={() => patch({ swimmers: [...draft.swimmers, { ...blankSwimmer(draft.swimmers[0]?.lastName ?? ''), programmeId: draft.swimmers[0]?.programmeId }] })}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[#0284C7] text-sm font-semibold text-[#0284C7]"
              >
                <Plus className="h-4 w-4" /> Add another swimmer
              </button>
            )}
          </>
        )}

        {draft.step === 3 && (
          <>
            <h2 className="font-display text-lg font-bold text-[#0B1F3A]">Branch and squad</h2>
            <label className={labelCls}>Branch
              <select className={fieldCls} value={draft.branchId} onChange={(e) => switchBranch(Number(e.target.value))}>
                {(catalog?.branches ?? []).map((b) => <option key={b.id} value={b.id}>{b.name} ({b.location})</option>)}
              </select>
            </label>
            <PoolChargesNotice branchId={draft.branchId} venueName={branch?.name} />
            {draft.swimmers.map((sw, idx) => (
              <fieldset key={idx} className="space-y-2">
                <legend className="mb-1 text-sm font-semibold text-[#0B1F3A]">{sw.firstName || `Swimmer ${idx + 1}`}'s squad</legend>
                <div className="grid gap-2 sm:grid-cols-3">
                  {programmes.map((p) => (
                    <button key={p.id} type="button" aria-pressed={sw.programmeId === p.id} onClick={() => patchSwimmer(idx, { programmeId: p.id, slotIds: sw.programmeId === p.id ? sw.slotIds : [] })}
                      className={`rounded-xl border p-3 text-left ${sw.programmeId === p.id ? 'border-[#0284C7] bg-sky-50 ring-1 ring-[#0284C7]' : 'border-slate-200'}`}>
                      <span className="block text-sm font-semibold text-[#0B1F3A]">{p.name}</span>
                      <span className="text-xs text-slate-500">{p.level} · {p.ageRange}</span>
                    </button>
                  ))}
                </div>
              </fieldset>
            ))}
            <p className="text-xs text-slate-500">Not sure? Pick the closest. The coach confirms each swimmer's squad at the assessment.</p>
          </>
        )}

        {draft.step === 4 && (
          <>
            <h2 className="font-display text-lg font-bold text-[#0B1F3A]">Pick training days</h2>
            <p className="text-sm text-slate-600">Sessions with space are recommended. You pay when Orion approves your account, not now.</p>
            {!options && <div className="h-32 animate-pulse rounded-xl bg-slate-100" />}
            {options && (
              <>
                <MonthsAndStart months={draft.months} startDate={draft.startDate} max={options.rules.maxMonths} today={options.today} onChange={(p) => patch(p)} />
                {draft.swimmers.map((sw, idx) => (
                  <SwimmerDays key={idx} idx={idx} sw={sw} squad={squadName(sw.programmeId)} branchId={draft.branchId} months={draft.months} startDate={draft.startDate} options={options}
                    onPick={(slotIds) => patchSwimmer(idx, { slotIds })} onQuote={onQuote} />
                ))}
                {picked.length > 1 && <div className="flex justify-between rounded-xl bg-[#0B1F3A] px-4 py-3 text-sm font-bold text-white"><span>Total for {picked.length} swimmers</span><span className="font-mono-num">{kes(familyTotal)}</span></div>}
                {picked.length < draft.swimmers.length && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{picked.length === 0 ? 'No days picked yet.' : `No days yet for ${draft.swimmers.filter((s) => !s.slotIds?.length).map((s) => s.firstName).join(', ')}.`} You can continue and pick them from your dashboard, but training starts only once days are picked.</p>}
              </>
            )}
            {!!tees?.length && (
              <section className="space-y-4 border-t border-slate-100 pt-4">
                <div><h2 className="font-display text-lg font-bold text-[#0B1F3A]">Joining t-shirt</h2><p className="text-sm text-slate-600">Part of your joining fees. You get it once your fees are cleared.</p></div>
                {draft.swimmers.map((sw, idx) => <KitPicker key={idx} tees={tees} name={sw.firstName || `Swimmer ${idx + 1}`} value={sw.kit} onChange={(kit) => patchSwimmer(idx, { kit })} />)}
              </section>
            )}
          </>
        )}

        {draft.step === 5 && (
          <>
            <h2 className="font-display text-lg font-bold text-[#0B1F3A]">Check and submit</h2>
            <dl className="divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm">
              {([
                ['You', `${draft.guardianName} (${draft.guardianRelationship}) · ${draft.guardianPhone}`, 1],
                ['Emergency', `${draft.emergencyContactName} · ${draft.emergencyContactPhone}`, 1],
                [draft.swimmers.length === 1 ? 'Swimmer' : 'Swimmers', draft.swimmers.map((s) => `${s.firstName} ${s.lastName}`).join(', '), 2],
                ['Branch', branch?.name ?? '', 3],
                ...draft.swimmers.map((x) => [`${x.firstName}'s squad and days`, `${squadName(x.programmeId)}. ${slotsOf(x).map(slotTime).join('; ') || 'Days to be picked later'}`, 4] as [string, string, number]),
                ...(tees?.length ? [['Joining t-shirt', draft.swimmers.map((x) => `${x.firstName}: ${teeOf(x)?.name ?? ''} (${x.kit?.size ?? ''})`).join('; '), 4] as [string, string, number]] : []),
                ['To pay after approval', picked.length ? `${kes(familyTotal + teeTotal)}: training for ${draft.months} month${draft.months === 1 ? '' : 's'}${teeTotal ? ` and ${kes(teeTotal)} for t-shirts` : ''}` : `${teeTotal ? `${kes(teeTotal)} for t-shirts. ` : ''}Training is worked out when you pick days`, 4],
              ] as Array<[string, string, number]>).map(([k, v, st]) => (
                <div key={k} className="flex items-start justify-between gap-3 px-4 py-3">
                  <div className="min-w-0"><dt className="text-xs text-slate-500">{k}</dt><dd className="font-medium text-[#0B1F3A]">{v}</dd></div>
                  <button type="button" onClick={() => go(st)} className="-my-1 min-h-11 shrink-0 px-2 text-xs font-semibold text-[#0284C7]">Edit</button>
                </div>
              ))}
            </dl>
            <p className="text-sm text-slate-600">Read the <Link to="/parent/policies" className="font-semibold text-[#0284C7] underline">club policies</Link> first. Your answers stay saved.</p>
            <Consent checked={draft.safeguardingAccepted} onChange={(v) => patch({ safeguardingAccepted: v })} title="Registration and child safeguarding (required)">
              I agree to Orion Aquatics' supervision rules, an assessment before joining a squad, and emergency response at the pool.
            </Consent>
            <Consent checked={draft.dataPrivacyAccepted} onChange={(v) => patch({ dataPrivacyAccepted: v })} title="Data privacy (required)">
              No personal data processing beyond running your swimmer's registration, training, safety and billing. Health information is opened only by authorised staff.
            </Consent>
            <Consent checked={draft.photoMediaOptIn} onChange={(v) => patch({ photoMediaOptIn: v })} title="Photos and videos (optional)">
              Orion may share team and gala photos that include my swimmer. Saying no changes nothing about training.
            </Consent>
          </>
        )}

        {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

        <div className="flex items-center gap-3 border-t border-slate-100 pt-4">
          {draft.step > 1 && <button type="button" onClick={() => go(draft.step - 1)} className="min-h-12 rounded-xl border border-slate-300 px-5 text-sm font-semibold text-slate-700">Back</button>}
          {draft.step < STEPS.length
            ? <button type="button" onClick={next} className="min-h-12 flex-1 rounded-xl bg-[#0B1F3A] px-5 text-sm font-semibold text-white">Continue</button>
            : <button type="button" onClick={submit} disabled={submitting} className="min-h-12 flex-1 rounded-xl bg-[#0284C7] px-5 text-sm font-semibold text-white disabled:opacity-50">{submitting ? 'Submitting…' : 'Submit application'}</button>}
        </div>
      </div>
    </div>
  );
}

const SwimmerDays: React.FC<{ idx: number; sw: SwimmerDraft; squad: string; branchId: number; months: number; startDate: string; options: PlanOptions; onPick: (ids: number[]) => void; onQuote: (i: number, q: Quote | null) => void }> = ({ idx, sw, squad, branchId, months, startDate, options, onPick, onQuote }) => {
  const slots = options.slots.filter((s) => s.programmeId === sw.programmeId);
  const ids = (sw.slotIds ?? []).filter((id) => slots.some((s) => s.id === id));
  const { quote, error } = useQuote('/api/parent/plan/estimate', ids.length ? { branchId, programmeId: sw.programmeId, slotIds: ids, months, startDate } : null);
  useEffect(() => { onQuote(idx, quote); }, [idx, quote, onQuote]);
  // A session closed since the draft was saved is dropped, so it cannot block the application.
  useEffect(() => { if (ids.length !== (sw.slotIds ?? []).length) onPick(ids); });
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 p-3 sm:p-4">
      <h3 className="text-sm font-bold text-[#0B1F3A]">{sw.firstName} <span className="font-normal text-slate-500">· {squad}</span></h3>
      {slots.length === 0 ? <p className="text-sm text-slate-600">Times for this squad are not published yet. You can pick them from your dashboard later.</p> : <SlotPicker slots={slots} value={ids} onChange={onPick} />}
      <QuoteBox quote={quote} error={error} title={`${sw.firstName}'s total`} rules={options.rules} />
    </section>
  );
};

const Relationship: React.FC<{ label: string; value: string; onChange: (v: string) => void }> = ({ label, value, onChange }) => (
  <label className={labelCls}>{label}
    <select className={fieldCls} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Select…</option>
      {RELATIONSHIPS.map((r) => <option key={r}>{r}</option>)}
    </select>
  </label>
);

const Consent: React.FC<{ checked: boolean; onChange: (v: boolean) => void; title: string; children: React.ReactNode }> = ({ checked, onChange, title, children }) => (
  <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-4">
    <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[#0284C7]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    <span><span className="block text-sm font-semibold text-[#0B1F3A]">{title}</span><span className="mt-1 block text-xs text-slate-600">{children}</span></span>
  </label>
);

const StatusView: React.FC<{ overview: Overview; reload: () => Promise<unknown> }> = ({ overview, reload }) => {
  const [adding, setAdding] = useState(false);
  const [sw, setSw] = useState<SwimmerDraft>(blankSwimmer(overview.swimmers[0]?.lastName ?? ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const { stage, documents } = overview;
  const tees = useJoiningTees();
  const at = STAGE_STEPS.findIndex((s) => s.key === stage);
  const left = documents.total - documents.signed;

  const save = async () => {
    const v = validateSwimmer(sw);
    if (!v.ok) return setError(v.error);
    if (!kitOk(tees, sw.kit)) return setError(`Choose a joining t-shirt and size for ${sw.firstName}.`);
    setBusy(true); setError(null);
    try {
      const res = await authFetch('/api/parent/swimmers', { method: 'POST', body: JSON.stringify(sw) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not add the swimmer.');
      setAdded(sw.firstName);
      setAdding(false);
      setSw(blankSwimmer(sw.lastName));
      await reload();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not add the swimmer.'); }
    finally { setBusy(false); }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-[#0B1F3A]">Your application</h1>
        <p className="mt-1 text-sm text-slate-600">{STAGE_LABEL[stage]}</p>
        {overview.account?.statusReason && <p className="mt-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-[#0B1F3A]">Note from Orion: {overview.account.statusReason}</p>}
      </div>
      {left > 0 && stage !== 'rejected' && stage !== 'closed' && (
        <Link to="/parent/documents" className="flex items-center justify-between gap-3 rounded-xl bg-[#0284C7] p-4 text-white">
          <span><span className="block text-sm font-bold">{left} document{left === 1 ? '' : 's'} left to sign</span><span className="text-xs text-sky-100">Orion can approve you once they are signed.</span></span>
          <FileSignature className="h-6 w-6 shrink-0" />
        </Link>
      )}
      {added && <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{added} was added. Sign their documents to continue.</p>}
      {at >= 0 && (
        <ol className="space-y-2">
          {STAGE_STEPS.map((s, i) => (
            <li key={s.key} className={`flex items-center gap-3 rounded-xl border p-4 text-sm font-semibold ${i <= at ? 'border-sky-200 bg-sky-50/60 text-[#0B1F3A]' : 'border-slate-200 text-slate-400'}`}>
              <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs ${i <= at ? 'bg-[#0284C7] text-white' : 'bg-slate-200 text-slate-500'}`}>{i <= at ? <Check className="h-3.5 w-3.5" /> : i + 1}</span>
              {s.label}
              {i === at && <span className="ml-auto text-xs font-normal">You are here</span>}
            </li>
          ))}
        </ol>
      )}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <h2 className="font-display text-base font-bold text-[#0B1F3A]">Swimmers</h2>
        <ul className="mt-2 divide-y divide-slate-100">
          {overview.swimmers.map((s) => <li key={s.id} className="flex items-center justify-between gap-3 py-3 text-sm"><span className="font-semibold text-[#0B1F3A]">{s.firstName} {s.lastName}</span><span className="text-right text-xs text-slate-600">{swimmerStatusLabel(s.enrolmentStatus)}</span></li>)}
        </ul>
        {adding ? (
          <div className="mt-3 space-y-4 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
            <SwimmerFields idPrefix="new" value={sw} onChange={(p) => setSw((x) => ({ ...x, ...p }))} />
            {!!tees?.length && <KitPicker tees={tees} name={sw.firstName || 'New swimmer'} value={sw.kit} onChange={(kit) => setSw((x) => ({ ...x, kit }))} />}
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            <div className="flex gap-3">
              <button type="button" onClick={() => { setAdding(false); setError(null); }} className="min-h-12 rounded-xl border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-700">Cancel</button>
              <button type="button" disabled={busy} onClick={save} className="min-h-12 flex-1 rounded-xl bg-[#0284C7] text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Adding…' : 'Add swimmer'}</button>
            </div>
          </div>
        ) : stage !== 'rejected' && stage !== 'closed' && (
          <button type="button" onClick={() => { setAdding(true); setAdded(null); }} className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[#0284C7] text-sm font-semibold text-[#0284C7]"><Plus className="h-4 w-4" /> Add another swimmer</button>
        )}
      </section>
    </div>
  );
};
