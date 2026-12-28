import React from 'react';
import { CheckCircle2, Circle, FileSignature, Eye } from 'lucide-react';
import { FORM_TEMPLATES, ageOn, type FormType } from '../shared/formTemplates';

export interface RequiredForm {
  formType: FormType;
  swimmerId: number | null;
  signed: { id: number; signedAt: string; signerName: string; captureMethod: string } | null;
  /** What the family already told us. Never contains health answers for staff. */
  prefill?: Record<string, string>;
}
export interface FormSwimmer { id: number; firstName: string; lastName: string; dob: string }

/** Under-18 siblings who still need the same consent agreement, so one signature can cover them. */
export function siblingsNeeding(item: RequiredForm, required: RequiredForm[], swimmers: FormSwimmer[]): FormSwimmer[] {
  if (item.formType !== 'consent_agreement') return [];
  return required
    .filter((r) => r.formType === item.formType && !r.signed && r.swimmerId !== item.swimmerId)
    .map((r) => swimmers.find((s) => s.id === r.swimmerId))
    .filter((s): s is FormSwimmer => !!s && (ageOn(s.dob) ?? 99) < 18);
}

export const DocumentChecklist: React.FC<{
  required: RequiredForm[];
  swimmers: FormSwimmer[];
  onSign?: (r: RequiredForm) => void;
  onView: (r: RequiredForm) => void;
  signLabel?: string;
  hideView?: (r: RequiredForm) => boolean;
}> = ({ required, swimmers, onSign, onView, signLabel = 'Sign now', hideView }) => (
  <ul className="space-y-2">
    {required.map((r) => {
      const t = FORM_TEMPLATES[r.formType];
      const sw = swimmers.find((s) => s.id === r.swimmerId);
      return (
        <li key={`${r.formType}-${r.swimmerId ?? 'acct'}`} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-start gap-3">
            {r.signed ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" /> : <Circle className="mt-0.5 h-5 w-5 shrink-0 text-slate-300" />}
            <div>
              <p className="text-sm font-semibold text-[#0B1F3A]">{t.title}{sw ? ` — ${sw.firstName} ${sw.lastName}` : ''}</p>
              <p className="text-xs text-slate-500">
                {r.signed
                  ? `Signed ${new Date(r.signed.signedAt).toLocaleDateString()} by ${r.signed.signerName}${r.signed.captureMethod === 'assisted' ? ' (with Orion staff)' : ''}`
                  : 'Not signed yet'}
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            {r.signed && !(hideView?.(r)) && (
              <button type="button" onClick={() => onView(r)} className="inline-flex items-center gap-1.5 min-h-11 rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700">
                <Eye className="h-3.5 w-3.5" /> View
              </button>
            )}
            {onSign && (
              <button type="button" onClick={() => onSign(r)} className="inline-flex items-center gap-1.5 min-h-11 rounded-lg bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white">
                <FileSignature className="h-3.5 w-3.5" /> {r.signed ? 'Update' : signLabel}
              </button>
            )}
          </div>
        </li>
      );
    })}
  </ul>
);
