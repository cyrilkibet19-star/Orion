import React, { useState } from 'react';
import { CheckCircle2, Clock, Copy, Mail, MessageCircle } from 'lucide-react';
import { EMAIL_RE } from '../shared/email';
import { Notice, card, inputCls, labelCls, primary, secondary, usePage } from './ui';

interface Access { email: string; signedIn: boolean; disabled: boolean; canChange: boolean; link: string | null }
/** Kenyan numbers to the form wa.me needs: 0712 345 678 -> 254712345678. */
const waNumber = (p: string) => { const d = p.replace(/\D/g, ''); return /^0\d{9}$/.test(d) ? `254${d.slice(1)}` : d; };

/** Which Google account opens this client's portal, and the message that tells them how. */
export const ClientAccess: React.FC<{ accountId: number; name: string; phone: string; onChanged?: () => void }> = ({ accountId, name, phone, onChanged }) => {
  const { data, msg, setMsg, busy, send } = usePage<Access>(`/api/admin/accounts/${accountId}/access`);
  const [edit, setEdit] = useState(false);
  const [email, setEmail] = useState('');
  const [reason, setReason] = useState('');
  if (!data) return msg ? <Notice msg={msg} /> : <div className="h-28 animate-pulse rounded-2xl bg-slate-200" />;
  const link = data.link ?? `${window.location.origin}/parent`;
  const words = `Hello ${name.split(' ')[0]}, Orion Aquatics has opened an account for you. Open ${link} and tap "Continue with Google", then choose ${data.email}. It must be this email, as your account is linked to it.`;
  const action = 'inline-flex min-h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-1.5 text-[13px] font-semibold text-slate-700';
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await send('PUT', `/api/admin/accounts/${accountId}/access`, { email: email.trim(), reason }, 'Saved. Only this Google account can open the client\'s portal now.')) { setEdit(false); onChanged?.(); }
  };
  return (
    <section className={`${card} space-y-3`}>
      <div className="flex items-start gap-3">
        {data.signedIn ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" /> : <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />}
        <div className="min-w-0"><h2 className="text-sm font-bold text-[#0B1F3A]">Client's Google sign-in</h2>
          <p className="break-all text-sm font-semibold text-slate-700">{data.email}</p>
          <p className="text-xs text-slate-500">{data.disabled ? 'This sign-in is deactivated.' : data.signedIn ? 'The client has signed in and can see their account.' : 'Access is ready. The client has not signed in yet.'}</p></div>
      </div>
      <Notice msg={msg} />
      {!edit && (
        <>
          <div className="grid grid-cols-3 gap-2">
            {waNumber(phone).length >= 9 && <a className={action} target="_blank" rel="noopener noreferrer" href={`https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(words)}`}><MessageCircle className="h-4 w-4 text-emerald-600" />WhatsApp</a>}
            <a className={action} href={`mailto:${data.email}?subject=${encodeURIComponent('Your Orion Aquatics account')}&body=${encodeURIComponent(words)}`}><Mail className="h-4 w-4" />Email</a>
            <button type="button" className={action} onClick={() => navigator.clipboard.writeText(words).then(() => setMsg({ ok: true, text: 'Message copied.' }), () => setMsg({ ok: false, text: words }))}><Copy className="h-4 w-4" />Copy</button>
          </div>
          {data.canChange ? <button type="button" className="min-h-11 text-sm font-semibold text-[#0284C7]" onClick={() => { setMsg(null); setEmail(''); setReason(''); setEdit(true); }}>{data.signedIn ? 'Move to another Google account' : 'Wrong email? Change it'}</button>
            : <p className="text-xs text-slate-500">To change the email now, ask a General Manager, Owner or Superadmin.</p>}
        </>
      )}
      {edit && (
        <form onSubmit={save} className="space-y-3">
          {data.signedIn && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{data.email} will lose access straight away, and the new account will see everything, including health information. Check it is really the client asking.</p>}
          <label className={labelCls}>New Google email<input type="email" autoCapitalize="none" autoCorrect="off" required className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          {data.signedIn && <label className={labelCls}>Reason<input required minLength={5} maxLength={300} className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} /></label>}
          <div className="flex gap-2"><button type="button" className={secondary} onClick={() => setEdit(false)}>Cancel</button><button type="submit" disabled={busy || !EMAIL_RE.test(email.trim())} className={`${primary} flex-1 sm:flex-none`}>Give access to this email</button></div>
        </form>
      )}
    </section>
  );
};
