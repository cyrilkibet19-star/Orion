import React, { useEffect, useState } from 'react';
import { Mail, MessageCircle, Phone } from 'lucide-react';
import { authFetch } from '../lib/firebase';
import { waNumber, type Contact } from '../shared/contact';

/** How to reach Orion. The numbers come from Settings, so a change shows here at once. */
export const ContactCard: React.FC<{ heading?: boolean }> = ({ heading = true }) => {
  const [c, setC] = useState<Contact | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { authFetch('/api/parent/contact').then(async (r) => { if (!r.ok) throw new Error(); setC((await r.json()).contact); }).catch(() => setFailed(true)); }, []);
  if (failed) return heading ? null : <p role="alert" className="text-sm text-slate-700">Could not load the contact details. Check your connection.</p>;
  if (!c) return <div className="h-32 animate-pulse rounded-2xl bg-slate-200" />;
  const btn = 'flex min-h-12 items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold';
  return (
    <section aria-label="Contact us" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      {heading && <h2 className="font-display text-base font-bold text-[#0B1F3A]">Contact us</h2>}
      <p className="text-sm text-slate-700">Call Orion on <strong className="whitespace-nowrap text-[#0B1F3A]">{c.phone}</strong>.{c.hours && ` ${c.hours}`}</p>
      <div className="grid grid-cols-2 gap-2">
        <a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`} className={`${btn} bg-[#0284C7] text-white`}><Phone className="h-4 w-4" />Call</a>
        {c.whatsapp && <a href={`https://wa.me/${waNumber(c.whatsapp)}`} target="_blank" rel="noopener noreferrer" className={`${btn} border border-slate-300 bg-white text-[#0B1F3A]`}><MessageCircle className="h-4 w-4 text-emerald-600" />WhatsApp</a>}
        {c.email && <a href={`mailto:${c.email}`} className={`${btn} col-span-2 min-w-0 border border-slate-300 bg-white text-[#0B1F3A]`}><Mail className="h-4 w-4 shrink-0 text-[#0284C7]" /><span className="truncate">{c.email}</span></a>}
      </div>
    </section>
  );
};
