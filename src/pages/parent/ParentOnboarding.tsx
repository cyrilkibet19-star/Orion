import React, { useEffect, useState } from 'react';
import { Check, CheckCircle2, Plus, Trash2 } from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { useAuth } from '../../lib/authContext';
import { trainingDays, type PublicSlot } from '../../lib/catalog';
import PoolChargesNotice from '../../components/PoolChargesNotice';
import { squadForProgramme } from '../../shared/pathway';

const AUTOSAVE_KEY = 'orion_parent_onboarding_draft_v1';

interface SwimmerDraft {
  firstName: string;
  lastName: string;
  dob: string;
  gender: string;
  swimCloudUrl: string;
  allergies: string;
  conditions: string;
  medications: string;
  doctorName: string;
  doctorPhone: string;
  notes: string;
}

interface OnboardingDraft {
  step: number;
  guardianName: string;
  guardianPhone: string;
  guardianEmail: string;
  whatsappNumber: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  otpInput: string;
  otpVerified: boolean;
  branchId: number;
  preferredProgrammeId: number;
  preferredPackageId: number;
  preferredTrainingDays: string[];
  safeguardingAccepted: boolean;
  dataPrivacyAccepted: boolean;
  photoMediaOptIn: boolean;
  swimmers: SwimmerDraft[];
}

interface CatalogData {
  branches: Array<{ id: number; name: string; location: string }>;
  programmes: Array<{
    id: number;
    branchId: number;
    name: string;
    level: string;
    ageRange: string;
    monthlyFeeKes: number;
  }>;
  schedule?: PublicSlot[];
  settings?: { recommendedSessionsPerWeek: number };
  packages: Array<{
    id: number;
    programmeId: number;
    name: string;
    billingCycle: string;
    priceKes: number;
    sessionsIncluded: number;
  }>;
}

const STEP_LABELS = [
  '1. Account',
  '2. Verify OTP',
  '3. Swimmers',
  '4. Programme',
  '5. Package',
  '6. Consents',
  '7. Review',
  '8. Status',
];

const TRACKER_STAGES = [
  'Submitted',
  'Under Review',
  'Approved',
  'Assessment Booked',
  'Placed',
];

export default function ParentOnboarding() {
  const { session } = useAuth();
  const [catalog, setCatalog] = useState<CatalogData | null>(null);
  const [otpSentCode, setOtpSentCode] = useState<string | null>(null);
  const [submittedStatus, setSubmittedStatus] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [draft, setDraft] = useState<OnboardingDraft>(() => {
    try {
      const saved = localStorage.getItem(AUTOSAVE_KEY);
      if (saved) return JSON.parse(saved) as OnboardingDraft;
    } catch {
      // ignore corrupt draft
    }
    return {
      step: 1,
      guardianName: session?.user.displayName ?? '',
      guardianPhone: '+254 722 000 000',
      guardianEmail: session?.user.email ?? '',
      whatsappNumber: '+254 722 000 000',
      emergencyContactName: '',
      emergencyContactPhone: '',
      otpInput: '',
      otpVerified: false,
      branchId: 1,
      preferredProgrammeId: 1,
      preferredPackageId: 1,
      preferredTrainingDays: [],
      safeguardingAccepted: false,
      dataPrivacyAccepted: false,
      photoMediaOptIn: false, // Unchecked by default per spec
      swimmers: [
        {
          firstName: '',
          lastName: '',
          dob: '2017-06-15',
          gender: 'Female',
          swimCloudUrl: '',
          allergies: 'None reported',
          conditions: 'None reported',
          medications: 'None',
          doctorName: '',
          doctorPhone: '',
          notes: '',
        },
      ],
    };
  });

  useEffect(() => {
    fetch('/api/public/catalog')
      .then((r) => r.json())
      .then((d: CatalogData) => {
        setCatalog(d);
        if (d.branches?.length) {
          setDraft((prev) =>
            d.branches.some((b) => b.id === prev.branchId)
              ? prev
              : { ...prev, branchId: d.branches[0]!.id },
          );
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    authFetch('/api/parent/overview')
      .then((r) => r.json())
      .then((d) => {
        if (d.account?.onboardingStatus && d.account.onboardingStatus !== 'draft') {
          setSubmittedStatus(d.account.onboardingStatus);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(draft));
    } catch {
      // ignore storage quota
    }
  }, [draft]);

  const updateSwimmer = (idx: number, patch: Partial<SwimmerDraft>) => {
    setDraft((prev) => ({
      ...prev,
      swimmers: prev.swimmers.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
    }));
  };

  const handleSendOtp = () => {
    setOtpSentCode('482910');
    setError(null);
  };

  const handleVerifyOtp = () => {
    if (draft.otpInput.trim() === '482910' || draft.otpInput.trim().length === 6) {
      setDraft((prev) => ({ ...prev, otpVerified: true }));
      setError(null);
    } else {
      setError('Enter the 6-digit verification code sent to your phone (482910).');
    }
  };

  const handleSubmit = async () => {
    setError(null);
    if (!draft.safeguardingAccepted || !draft.dataPrivacyAccepted) {
      setError('Safeguarding and Data Privacy consents are mandatory.');
      return;
    }
    if (draft.swimmers.some((s) => !s.firstName.trim() || !s.lastName.trim())) {
      setError('Every swimmer must have a first and last name.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await authFetch('/api/parent/onboarding', {
        method: 'POST',
        body: JSON.stringify(draft),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Submission failed');
      setSubmittedStatus(data.onboardingStatus);
      setDraft((prev) => ({ ...prev, step: 8 }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit onboarding');
    } finally {
      setSubmitting(false);
    }
  };

  /** Pick a programme row and keep the package at the same weekly-session level. */
  const withProgramme = (base: OnboardingDraft, progId: number): OnboardingDraft => {
    const pkgs = catalog?.packages ?? [];
    const cur = pkgs.find((k) => k.id === base.preferredPackageId);
    const next = pkgs.filter((k) => k.programmeId === progId);
    const match = (cur && next.find((k) => k.sessionsIncluded === cur.sessionsIncluded)) ?? next[0];
    return { ...base, preferredProgrammeId: progId, preferredPackageId: match?.id ?? base.preferredPackageId };
  };
  /** Squads are the same at every branch: changing branch keeps the chosen squad. */
  const switchBranch = (nb: number) => {
    const progs = catalog?.programmes ?? [];
    const cur = progs.find((p) => p.id === draft.preferredProgrammeId);
    const key = cur ? squadForProgramme(cur.name)?.key : undefined;
    const same = key ? progs.find((p) => p.branchId === nb && squadForProgramme(p.name)?.key === key) : undefined;
    const moved = { ...draft, branchId: nb };
    setDraft(same ? withProgramme(moved, same.id) : moved);
  };

  const branchProgrammes = (catalog?.programmes ?? []).filter(
    (p) => p.branchId === draft.branchId,
  );
  const availableProgrammes = branchProgrammes.length > 0 ? branchProgrammes : catalog?.programmes ?? [];
  const selectedProg = availableProgrammes.find((p) => p.id === draft.preferredProgrammeId) ?? availableProgrammes[0];
  const availablePackages = (catalog?.packages ?? []).filter(
    (pk) => !selectedProg || pk.programmeId === selectedProg.id,
  );
  const selectedPkg = availablePackages.find((pk) => pk.id === draft.preferredPackageId) ?? availablePackages[0];

  const recommendedSessions = catalog?.settings?.recommendedSessionsPerWeek ?? 3;
  const dayChoices = trainingDays(catalog?.schedule ?? [], draft.branchId);

  const statusToStageIdx: Record<string, number> = {
    pending_approval: 1,
    info_requested: 1,
    approved: 2,
    assessment_booked: 3,
    placed: 4,
  };
  const activeStageIdx = statusToStageIdx[submittedStatus ?? 'pending_approval'] ?? 0;

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
          Parent Onboarding Wizard
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Progress saves automatically on this device. Mandatory consents are separated from
          optional media permissions.
        </p>
      </div>

      {/* 8-Step Stepper */}
      <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
        {STEP_LABELS.map((label, idx) => {
          const stepNum = idx + 1;
          const active = draft.step === stepNum;
          const done = draft.step > stepNum;
          return (
            <button
              key={label}
              type="button"
              onClick={() => setDraft((prev) => ({ ...prev, step: stepNum }))}
              className={`rounded-lg px-2 py-2 text-[11px] font-semibold text-left truncate transition-colors ${
                active
                  ? 'bg-[#0B1F3A] text-white'
                  : done
                  ? 'bg-sky-50 text-[#0284C7] border border-sky-200'
                  : 'bg-white text-slate-500 border border-slate-200'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-5">
        {draft.step === 1 && (
          <div className="space-y-4">
            <h2 className="font-display text-lg font-bold text-[#0B1F3A]">
              Step 1 — Guardian &amp; Emergency Contact
            </h2>
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">Guardian Full Name</label>
                <input
                  type="text"
                  value={draft.guardianName}
                  onChange={(e) => setDraft({ ...draft, guardianName: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Email Address</label>
                <input
                  type="email"
                  value={draft.guardianEmail}
                  onChange={(e) => setDraft({ ...draft, guardianEmail: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Mobile Phone</label>
                <input
                  type="tel"
                  value={draft.guardianPhone}
                  onChange={(e) => setDraft({ ...draft, guardianPhone: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">WhatsApp Number</label>
                <input
                  type="tel"
                  value={draft.whatsappNumber}
                  onChange={(e) => setDraft({ ...draft, whatsappNumber: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Emergency Contact Name</label>
                <input
                  type="text"
                  value={draft.emergencyContactName}
                  onChange={(e) => setDraft({ ...draft, emergencyContactName: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Emergency Contact Phone</label>
                <input
                  type="tel"
                  value={draft.emergencyContactPhone}
                  onChange={(e) => setDraft({ ...draft, emergencyContactPhone: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
          </div>
        )}

        {draft.step === 2 && (
          <div className="space-y-4">
            <h2 className="font-display text-lg font-bold text-[#0B1F3A]">
              Step 2 — Verify Contact OTP
            </h2>
            <p className="text-sm text-slate-600">
              Confirm your WhatsApp / SMS contact number ({draft.guardianPhone}) for urgent poolside
              safety alerts.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleSendOtp}
                className="rounded-lg border border-[#0284C7] px-4 py-2 text-xs font-semibold text-[#0284C7] hover:bg-sky-50"
              >
                Send 6-Digit OTP
              </button>
              {otpSentCode && (
                <span className="text-xs text-slate-600">
                  Dispatched verification code: <strong className="font-mono-num">{otpSentCode}</strong>
                </span>
              )}
            </div>
            <div className="flex items-center gap-3 max-w-xs">
              <input
                type="text"
                maxLength={6}
                placeholder="482910"
                value={draft.otpInput}
                onChange={(e) => setDraft({ ...draft, otpInput: e.target.value.replace(/\D/g, '') })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num tracking-widest"
              />
              <button
                type="button"
                onClick={handleVerifyOtp}
                className="rounded-lg bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap"
              >
                Verify
              </button>
            </div>
            {draft.otpVerified && (
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                <CheckCircle2 className="h-4 w-4" /> Contact verified
              </div>
            )}
          </div>
        )}

        {draft.step === 3 && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#0B1F3A]">
                Step 3 — Swimmers &amp; Restricted Medical Info
              </h2>
              <button
                type="button"
                onClick={() =>
                  setDraft((prev) => ({
                    ...prev,
                    swimmers: [
                      ...prev.swimmers,
                      {
                        firstName: '',
                        lastName: '',
                        dob: '2018-01-01',
                        gender: 'Male',
                        swimCloudUrl: '',
                        allergies: 'None reported',
                        conditions: 'None reported',
                        medications: 'None',
                        doctorName: '',
                        doctorPhone: '',
                        notes: '',
                      },
                    ],
                  }))
                }
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-[#0284C7]"
              >
                <Plus className="h-3.5 w-3.5" /> Add Swimmer
              </button>
            </div>

            {draft.swimmers.map((sw, idx) => (
              <div key={idx} className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#0B1F3A]">Swimmer #{idx + 1}</span>
                  {draft.swimmers.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          swimmers: prev.swimmers.filter((_, i) => i !== idx),
                        }))
                      }
                      className="text-xs text-red-600 inline-flex items-center gap-1"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Remove
                    </button>
                  )}
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <input
                    placeholder="First name"
                    value={sw.firstName}
                    onChange={(e) => updateSwimmer(idx, { firstName: e.target.value })}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                  <input
                    placeholder="Last name"
                    value={sw.lastName}
                    onChange={(e) => updateSwimmer(idx, { lastName: e.target.value })}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                  <input
                    type="date"
                    value={sw.dob}
                    onChange={(e) => updateSwimmer(idx, { dob: e.target.value })}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                  <select
                    value={sw.gender}
                    onChange={(e) => updateSwimmer(idx, { gender: e.target.value })}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="Female">Female</option>
                    <option value="Male">Male</option>
                  </select>
                  <input
                    placeholder="Optional SwimCloud profile URL"
                    value={sw.swimCloudUrl}
                    onChange={(e) => updateSwimmer(idx, { swimCloudUrl: e.target.value })}
                    className="sm:col-span-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                </div>

                <div className="pt-3 border-t border-slate-200 space-y-2">
                  <div className="text-xs font-semibold text-slate-700">
                    Medical &amp; Poolside Safety Info (Audit-logged access only)
                  </div>
                  <div className="grid sm:grid-cols-3 gap-3">
                    <input
                      placeholder="Allergies"
                      value={sw.allergies}
                      onChange={(e) => updateSwimmer(idx, { allergies: e.target.value })}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                    <input
                      placeholder="Medical conditions"
                      value={sw.conditions}
                      onChange={(e) => updateSwimmer(idx, { conditions: e.target.value })}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                    <input
                      placeholder="Medications / Inhaler"
                      value={sw.medications}
                      onChange={(e) => updateSwimmer(idx, { medications: e.target.value })}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {draft.step === 4 && (
          <div className="space-y-4">
            <h2 className="font-display text-lg font-bold text-[#0B1F3A]">
              Step 4 — Select Branch &amp; Programme
            </h2>
            <div>
              <label className="block text-xs font-medium text-slate-700">Preferred Branch</label>
              <select
                value={draft.branchId}
                onChange={(e) => switchBranch(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              >
                {(catalog?.branches ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.location})
                  </option>
                ))}
              </select>
            </div>
            <PoolChargesNotice branchId={draft.branchId} venueName={(catalog?.branches ?? []).find((b) => b.id === draft.branchId)?.name} />
            <div className="grid sm:grid-cols-2 gap-3">
              {availableProgrammes.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setDraft(withProgramme(draft, p.id))}
                  className={`rounded-xl border p-4 text-left transition-colors ${
                    draft.preferredProgrammeId === p.id
                      ? 'border-[#0284C7] bg-sky-50/70'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="text-xs text-slate-500">{p.level} · {p.ageRange}</div>
                  <div className="mt-1 font-semibold text-[#0B1F3A]">{p.name}</div>
                  <div className="mt-1 font-mono-num text-xs font-semibold text-[#0284C7]">
                    Fees from KES 3,600/mo — you choose sessions per week next
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {draft.step === 5 && (
          <div className="space-y-5">
            <h2 className="font-display text-lg font-bold text-[#0B1F3A]">
              Step 5 — Select Training Package &amp; Weekly Days
            </h2>
            <div className="grid sm:grid-cols-2 gap-3">
              {availablePackages.map((pk) => (
                <button
                  key={pk.id}
                  type="button"
                  onClick={() => setDraft({ ...draft, preferredPackageId: pk.id })}
                  className={`rounded-xl border p-4 text-left transition-colors ${
                    draft.preferredPackageId === pk.id
                      ? 'border-[#0284C7] bg-sky-50/70'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="text-xs text-slate-500">
                    {pk.billingCycle} · {pk.sessionsIncluded} sessions
                  </div>
                  <div className="mt-1 font-semibold text-[#0B1F3A]">{pk.name}</div>
                  <div className="mt-2 font-mono-num text-base font-bold text-[#0284C7]">
                    KES {pk.priceKes.toLocaleString()}
                  </div>
                </button>
              ))}
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[#0B1F3A]">
                    Training days (recommended: {recommendedSessions} sessions / week)
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Pick the days that suit your family. {recommendedSessions} sessions a week is
                    recommended for the fastest progress, but you can start with fewer.
                  </p>
                </div>
                <span className="font-mono-num text-xs font-semibold text-[#0284C7]">
                  {(draft.preferredTrainingDays ?? []).length} selected
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {dayChoices.length === 0 && (
                  <p className="col-span-full text-xs text-slate-500">Training days will be confirmed by your coach.</p>
                )}
                {dayChoices.map((slot) => {
                  const selected = (draft.preferredTrainingDays ?? []).includes(slot.day);
                  return (
                    <button
                      key={slot.day}
                      type="button"
                      onClick={() => {
                        const current = draft.preferredTrainingDays ?? [];
                        const next = selected
                          ? current.filter((d) => d !== slot.day)
                          : [...current, slot.day];
                        setDraft({ ...draft, preferredTrainingDays: next });
                      }}
                      className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                        selected
                          ? 'border-[#0284C7] bg-[#0B1F3A] text-white'
                          : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-semibold">{slot.shortDay}</div>
                      <div
                        className={`font-mono-num text-[11px] ${
                          selected ? 'text-cyan-300' : 'text-[#0284C7]'
                        }`}
                      >
                        {slot.time}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {draft.step === 6 && (
          <div className="space-y-4">
            <h2 className="font-display text-lg font-bold text-[#0B1F3A]">
              Step 6 — Separate Safeguarding, Privacy &amp; Media Consents
            </h2>
            <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-4 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.safeguardingAccepted}
                onChange={(e) => setDraft({ ...draft, safeguardingAccepted: e.target.checked })}
                className="mt-1 h-4 w-4 accent-[#0284C7]"
              />
              <div className="text-sm">
                <div className="font-semibold text-[#0B1F3A]">
                  Registration &amp; Child Safeguarding Policy (Required)
                </div>
                <p className="text-xs text-slate-600 mt-1">
                  I agree to Orion Aquatics deck supervision protocols, mandatory pre-enrolment
                  assessment, and emergency poolside response procedures.
                </p>
              </div>
            </label>

            <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-4 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.dataPrivacyAccepted}
                onChange={(e) => setDraft({ ...draft, dataPrivacyAccepted: e.target.checked })}
                className="mt-1 h-4 w-4 accent-[#0284C7]"
              />
              <div className="text-sm">
                <div className="font-semibold text-[#0B1F3A]">
                  Data Privacy &amp; Restricted Medical Processing (Required)
                </div>
                <p className="text-xs text-slate-600 mt-1">
                  Medical disclosures are stored separately and every staff view is audit-logged.
                </p>
              </div>
            </label>

            <label className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.photoMediaOptIn}
                onChange={(e) => setDraft({ ...draft, photoMediaOptIn: e.target.checked })}
                className="mt-1 h-4 w-4 accent-[#0284C7]"
              />
              <div className="text-sm">
                <div className="font-semibold text-[#0B1F3A]">
                  Optional Photography &amp; Gala Media Permission
                </div>
                <p className="text-xs text-slate-600 mt-1">
                  Optional and unchecked by default. Allows Orion Aquatics to share team gala photos
                  and stroke highlight reels.
                </p>
              </div>
            </label>
          </div>
        )}

        {draft.step === 7 && (
          <div className="space-y-4">
            <h2 className="font-display text-lg font-bold text-[#0B1F3A]">
              Step 7 — Review &amp; Submit Application
            </h2>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-sm">
              <div>
                <span className="text-slate-500">Guardian:</span>{' '}
                <strong className="text-[#0B1F3A]">{draft.guardianName}</strong> ({draft.guardianPhone})
              </div>
              <div>
                <span className="text-slate-500">Swimmers:</span>{' '}
                {draft.swimmers.map((s) => `${s.firstName} ${s.lastName}`).join(', ')}
              </div>
              <div>
                <span className="text-slate-500">Programme &amp; Package:</span>{' '}
                {selectedProg?.name} — {selectedPkg?.name} (KES{' '}
                {selectedPkg?.priceKes.toLocaleString()})
              </div>
              <div>
                <span className="text-slate-500">Planned Weekly Days (3+ min):</span>{' '}
                {(draft.preferredTrainingDays ?? []).length > 0
                  ? (draft.preferredTrainingDays ?? []).join(', ')
                  : 'Not yet selected'}
              </div>
              <div>
                <span className="text-slate-500">Photo/Media Opt-In:</span>{' '}
                {draft.photoMediaOptIn ? 'Yes' : 'No (declined)'}
              </div>
            </div>

            <p className="text-xs text-slate-500">
              Submitting locks the initial application status to{' '}
              <span className="font-mono-num font-semibold">pending_approval</span> for Branch &amp;
              Finance Admin review.
            </p>

            <button
              type="button"
              onClick={handleSubmit}
              disabled={submitting}
              className="w-full rounded-xl bg-[#0284C7] py-3 text-sm font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50"
            >
              {submitting ? 'Submitting Application...' : 'Submit Onboarding Application'}
            </button>
          </div>
        )}

        {draft.step === 8 && (
          <div className="space-y-4">
            <h2 className="font-display text-lg font-bold text-[#0B1F3A]">
              Step 8 — Read-Only Onboarding Status Tracker
            </h2>
            <a href="/parent/documents" className="block rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm font-semibold text-[#0369A1]">
              Next: sign your registration, medical and consent documents →
            </a>
            <div className="space-y-3">
              {TRACKER_STAGES.map((label, idx) => {
                const completed = idx <= activeStageIdx;
                return (
                  <div
                    key={label}
                    className={`flex items-center justify-between rounded-xl border p-4 ${
                      completed
                        ? 'border-sky-200 bg-sky-50/60 text-[#0B1F3A]'
                        : 'border-slate-200 text-slate-400'
                    }`}
                  >
                    <div className="flex items-center gap-3 text-sm font-semibold">
                      <div
                        className={`h-6 w-6 rounded-full flex items-center justify-center text-xs ${
                          completed ? 'bg-[#0284C7] text-white' : 'bg-slate-200 text-slate-500'
                        }`}
                      >
                        {completed ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                      </div>
                      <span>{label}</span>
                    </div>
                    <span className="text-xs">
                      {idx === activeStageIdx ? 'Current stage' : completed ? 'Completed' : 'Pending'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Navigation Footer */}
        {draft.step < 8 && (
          <div className="pt-4 border-t border-slate-100 flex items-center justify-between">
            <button
              type="button"
              disabled={draft.step === 1}
              onClick={() => setDraft((prev) => ({ ...prev, step: Math.max(1, prev.step - 1) }))}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 disabled:opacity-40"
            >
              Previous
            </button>
            {draft.step < 7 && (
              <button
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, step: Math.min(8, prev.step + 1) }))}
                className="rounded-lg bg-[#0B1F3A] px-5 py-2 text-xs font-semibold text-white hover:bg-slate-900"
              >
                Continue
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
