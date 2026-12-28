import { useLiveRefresh } from '../../lib/api';
import { MedicalEditor } from '../../components/MedicalEditor';
import { STAGE_LABEL, swimmerStatusLabel, type MedicalInput, type OnboardingStage } from '../../shared/onboarding';
import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ExternalLink, Shield } from 'lucide-react';
import { authFetch } from '../../lib/firebase';

interface Client360Data {
  account: {
    id: number;
    accountCode: string;
    guardianName: string;
    guardianPhone: string;
    guardianEmail: string;
    whatsappNumber: string;
    emergencyContactName: string;
    emergencyContactPhone: string;
    onboardingStatus: string;
  };
  stage: OnboardingStage;
  medicalUpdates: Array<{ swimmerId: number; updatedAt: string; updatedByEmail: string }>;
  swimmers: Array<{
    id: number;
    firstName: string;
    lastName: string;
    dob: string;
    gender: string;
    swimCloudUrl: string;
    assessedLevel: string;
    enrolmentStatus: string;
  }>;
  invoices: Array<{
    id: number;
    invoiceNumber: string;
    description: string;
    amountKes: number;
    paidKes: number;
    status: string;
  }>;
}

export default function AdminClient360() {
  const { id } = useParams();
  const [data, setData] = useState<Client360Data | null>(null);
  const [medicalBySwimmer, setMedicalBySwimmer] = useState<Record<number, MedicalInput>>({});
  const [auditNotice, setAuditNotice] = useState<string | null>(null);

  const [editing, setEditing] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!id) return;
    const res = await authFetch(`/api/admin/clients/${id}`);
    const d = await res.json();
    if (res.ok) { setData(d); setLoadError(null); } else setLoadError(d.error ?? 'Could not load this family.');
  }, [id]);
  useEffect(() => { void load().catch(() => setLoadError('Could not load this family.')); }, [load]);
  useLiveRefresh(() => load().catch(() => {}));

  const handleFetchMedical = async (swimmerId: number) => {
    const res = await authFetch(`/api/admin/swimmers/${swimmerId}/medical`);
    const d = await res.json();
    if (res.ok && d.medical) {
      setMedicalBySwimmer((p) => ({ ...p, [swimmerId]: d.medical }));
      setAuditNotice('Your view of this health information was recorded in the audit log.');
    } else setAuditNotice(res.ok ? 'No health information is recorded for this swimmer yet.' : d.error ?? 'Could not open health information.');
  };

  if (!data?.account) {
    if (loadError) return <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{loadError}</p>;
    return <div className="h-48 rounded-2xl bg-slate-200 animate-pulse" />;
  }

  const acc = data.account;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <Link to="/admin/inbox" className="text-xs font-semibold text-[#0284C7]">
            ← Back to Inbox
          </Link>
          <h1 className="mt-1 font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
            {acc.guardianName} ({acc.accountCode})
          </h1>
          <p className="text-xs font-semibold text-[#0284C7]">{STAGE_LABEL[data.stage]}</p>
          <p className="text-xs text-slate-600">
            {acc.guardianPhone} · WhatsApp {acc.whatsappNumber} · Emergency:{' '}
            {acc.emergencyContactName} ({acc.emergencyContactPhone})
          </p>
        </div>
        <Link to={`/admin/clients/${acc.id}/documents`} className="rounded-xl bg-[#0284C7] px-4 py-2.5 text-xs font-semibold text-white">
          Signed documents
        </Link>
      </div>

      {auditNotice && (
        <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs font-medium text-[#0B1F3A]">
          {auditNotice}
        </div>
      )}

      <div className="space-y-4">
        <h2 className="font-display text-lg font-bold text-[#0B1F3A]">Swimmer 360 Profiles</h2>
        {data.swimmers.map((sw) => {
          const med = medicalBySwimmer[sw.id];
          return (
            <div key={sw.id} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-lg font-bold text-[#0B1F3A]">
                    {sw.firstName} {sw.lastName}
                  </h3>
                  <div className="text-xs text-slate-500">
                    DOB {sw.dob} · {sw.gender} · {sw.assessedLevel} · {swimmerStatusLabel(sw.enrolmentStatus)}
                  </div>
                  {(() => {
                    const u = data.medicalUpdates.find((x) => x.swimmerId === sw.id);
                    return u ? <div className="text-xs text-slate-500">Health information updated {new Date(u.updatedAt).toLocaleDateString()}{u.updatedByEmail ? ` by ${u.updatedByEmail}` : ''}</div> : null;
                  })()}
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  {sw.swimCloudUrl && (
                    <a
                      href={sw.swimCloudUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-[#0284C7]"
                    >
                      SwimCloud <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => handleFetchMedical(sw.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1F3A] px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    <Shield className="h-3.5 w-3.5 text-cyan-300" />
                    View health information
                  </button>
                </div>
              </div>

              {med && editing === sw.id && (
                <MedicalEditor initial={med} onCancel={() => setEditing(null)} onSave={async (v) => {
                  const res = await authFetch(`/api/admin/swimmers/${sw.id}/medical`, { method: 'PUT', body: JSON.stringify(v) });
                  const d = await res.json();
                  if (!res.ok) return d.error ?? 'Could not save.';
                  setMedicalBySwimmer((p) => ({ ...p, [sw.id]: d.medical }));
                  setEditing(null);
                  await load();
                  return null;
                }} />
              )}
              {med && editing !== sw.id && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 grid sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <div className="text-slate-500">Allergies</div>
                    <div className="font-semibold text-[#0B1F3A]">{med.allergies}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Conditions</div>
                    <div className="font-semibold text-[#0B1F3A]">{med.conditions}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Medications</div>
                    <div className="font-semibold text-[#0B1F3A]">{med.medications}</div>
                  </div>
                  <div className="sm:col-span-3 text-slate-600">
                    Physician: {med.doctorName || 'N/A'} ({med.doctorPhone || 'N/A'}) · {med.notes}
                  </div>
                  <button type="button" onClick={() => setEditing(sw.id)} className="min-h-11 rounded-lg border border-[#0284C7] bg-white px-4 text-xs font-semibold text-[#0284C7] sm:justify-self-start">Update</button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="font-display text-base font-bold text-[#0B1F3A]">Account Invoices</h2>
        <div className="mt-3 divide-y divide-slate-100 text-xs">
          {data.invoices.map((inv) => (
            <div key={inv.id} className="py-3 flex items-center justify-between">
              <div>
                <strong className="font-mono-num">{inv.invoiceNumber}</strong> — {inv.description}
              </div>
              <div className="font-mono-num font-semibold">
                Paid KES {inv.paidKes.toLocaleString()} / {inv.amountKes.toLocaleString()} (
                {inv.status})
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
