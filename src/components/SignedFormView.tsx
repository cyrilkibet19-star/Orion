import React from 'react';
import { Printer } from 'lucide-react';
import { FORM_TEMPLATES, RETIRED_FIELD_LABELS, isVisible, type FormType } from '../shared/formTemplates';
import { OrionCrest } from './BrandMark';

export interface SignedFormRecord {
  id: number;
  formType: string;
  templateVersion: string;
  formDataJson: Record<string, unknown>;
  signerName: string;
  signerRole: string;
  signatureImage: string;
  signatureInputType: string;
  contentHash: string;
  captureMethod: string;
  assistedByEmail: string;
  signedAt: string;
}

const ROLE_LABEL: Record<string, string> = { parent: 'Parent', guardian: 'Legal guardian', adult_swimmer: 'Adult swimmer (self)' };
const INPUT_LABEL: Record<string, string> = { pen: 'stylus', touch: 'finger', mouse: 'mouse', unknown: 'device' };

/** Read-only, printable view of a duly signed form. Used by the parent and the admin. */
export const SignedFormView: React.FC<{
  form: SignedFormRecord;
  swimmer: { firstName: string; lastName: string; dob: string } | null;
  accountCode: string;
  onBack: () => void;
}> = ({ form, swimmer, accountCode, onBack }) => {
  const template = FORM_TEMPLATES[form.formType as FormType];
  if (!template) return <p className="text-sm text-red-700">Unknown form type.</p>;
  const data = form.formDataJson;
  const ack = (data['__ack'] as boolean[] | undefined) ?? [];

  return (
    <div className="space-y-4">
      <style>{`@media print { body * { visibility: hidden !important; } #signed-form, #signed-form * { visibility: visible !important; } #signed-form { position: absolute; left: 0; top: 0; width: 100%; padding: 16px; } .no-print { display: none !important; } }`}</style>
      <div className="no-print flex items-center justify-between">
        <button type="button" onClick={onBack} className="text-xs font-semibold text-[#0284C7]">← Back</button>
        <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700">
          <Printer className="h-3.5 w-3.5" /> Print / save as PDF
        </button>
      </div>

      <article id="signed-form" className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 sm:p-8">
        <header className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="flex items-center gap-3">
            <OrionCrest className="h-9 w-9" />
            <div>
              <p className="text-[11px] font-bold uppercase tracking-widest text-[#0284C7]">ORION AQUATICS · The Swimming Constellation</p>
              <h1 className="font-display text-xl font-bold text-[#0B1F3A]">{template.title}</h1>
            </div>
          </div>
          <div className="text-right text-xs text-slate-500">
            <p>Account {accountCode}</p>
            <p>Version {form.templateVersion}</p>
            {swimmer && <p className="font-semibold text-slate-700">{swimmer.firstName} {swimmer.lastName}</p>}
          </div>
        </header>

        {template.sections.map((section) => {
          const rows = section.fields.filter((f) => isVisible(f, data));
          return (
            <section key={section.title} className="break-inside-avoid">
              <h2 className="mb-2 text-sm font-bold text-[#0B1F3A]">{section.title}</h2>
              <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                {rows.map((f) => (
                  <div key={f.key} className={f.type === 'statement' || f.type === 'textarea' ? 'sm:col-span-2' : ''}>
                    {f.type === 'statement' ? (
                      <p className="text-sm text-slate-700">{f.label}</p>
                    ) : (
                      <>
                        <dt className="text-xs text-slate-500">{f.label}</dt>
                        <dd className="whitespace-pre-wrap text-sm font-medium text-[#0B1F3A]">{String(data[f.key] ?? '') || '—'}</dd>
                      </>
                    )}
                  </div>
                ))}
              </dl>
            </section>
          );
        })}

        {/* A signed form always shows everything that was signed, even questions since removed. */}
        {Object.keys(RETIRED_FIELD_LABELS).some((k) => data[k]) && (
          <section className="break-inside-avoid">
            <h2 className="mb-2 text-sm font-bold text-[#0B1F3A]">Also answered on this version</h2>
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
              {Object.entries(RETIRED_FIELD_LABELS).filter(([k]) => data[k]).map(([k, label]) => (
                <div key={k}><dt className="text-xs text-slate-500">{label}</dt><dd className="text-sm font-medium text-[#0B1F3A]">{String(data[k])}</dd></div>
              ))}
            </dl>
          </section>
        )}

        <section className="break-inside-avoid">
          <h2 className="mb-2 text-sm font-bold text-[#0B1F3A]">Declaration accepted</h2>
          <ul className="space-y-1.5">
            {template.declarations.map((d, i) => (
              <li key={i} className="flex gap-2 text-sm text-slate-700">
                <span aria-hidden>{ack[i] ? '☑' : '☐'}</span>
                <span>{d}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="break-inside-avoid rounded-xl border border-slate-200 bg-slate-50 p-4">
          <h2 className="mb-2 text-sm font-bold text-[#0B1F3A]">Signature</h2>
          <img src={form.signatureImage} alt={`Signature of ${form.signerName}`} className="h-24 w-auto max-w-full border-b border-slate-300 bg-white object-contain" />
          <p className="mt-2 text-sm font-semibold text-[#0B1F3A]">{form.signerName} <span className="font-normal text-slate-500">· {ROLE_LABEL[form.signerRole] ?? form.signerRole}</span></p>
          <p className="text-xs text-slate-500">
            Signed {new Date(form.signedAt).toLocaleString()} with {INPUT_LABEL[form.signatureInputType] ?? 'device'}
            {form.captureMethod === 'assisted' ? ` · captured with Orion staff assistance (${form.assistedByEmail}), signer present` : ' · signed by the signer in their own account'}
          </p>
          <p className="mt-2 break-all font-mono text-[10px] text-slate-400">Integrity hash (SHA-256): {form.contentHash}</p>
        </section>
      </article>
    </div>
  );
};

export default SignedFormView;
