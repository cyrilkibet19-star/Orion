import React, { useState } from 'react';
import { CheckCircle2, Clock, Copy, Mail, MessageCircle } from 'lucide-react';
import { EMAIL_RE } from '../shared/email';
import { waNumber } from '../shared/contact';
import { Notice, card, inputCls, labelCls, primary, secondary, usePage } from './ui';

interface Access { email: string; signedIn: boolean; disabled: boolean; canChange: boolean; link: string | null; second: { email: string; signedIn: boolean } | null }

/** Which emails open this client's portal, and the message that tells them how. */
export const ClientAccess: React.FC<{ accountId: number; name: string; phone: string; onChanged?: () => void }> = ({ accountId, name, phone, onChanged }) => {
  const { data, msg, setMsg, busy, send } = usePage<Access>(`/api/admin/accounts/${accountId}/access`);
  const [edit, setEdit] = useState(false);
  const [email, setEmail] = useState('');
  const [reason, setReason] = useState('');
  if (!data) return msg ? <Notice msg={msg} /> : <div className="h-28 animate-pulse rounded-2xl bg-slate-200" />;
  const link = data.link ?? `${window.location.origin}/parent`;
  const how = (email: string) => `Open ${link} and sign in with ${email}. Use "Continue with Google" if it is a Google email. If not, tap "Create an account", choose a password, and open the link we email you. It must be this email, as the account is linked to it.`;
  const words = `Hello ${name.split(' ')[0]}, Orion Aquatics has opened an account for you. ${how(data.email)}`;
  const action = 'inline-flex min-h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-1.5 text-[13px] font-semibold text-slate-700';
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await send('PUT', `/api/admin/accounts/${accountId}/access`, { email: email.trim(), reason }, 'Saved. Only this email, and the second sign-in if there is one, can open the client\'s portal now.')) { setEdit(false); onChanged?.(); }
  };
  return (
    <section className={`${card} space-y-3`}>
      <div className="flex items-start gap-3">
        {data.signedIn ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" /> : <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />}
        <div className="min-w-0"><h2 className="text-sm font-bold text-[#0B1F3A]">Client's sign-in</h2>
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
          {data.canChange ? <button type="button" className="min-h-11 text-sm font-semibold text-[#0284C7]" onClick={() => { setMsg(null); setEmail(''); setReason(''); setEdit(true); }}>{data.signedIn ? 'Move to another email' : 'Wrong email? Change it'}</button>
            : <p className="text-xs text-slate-500">To change the email now, ask a General Manager, Owner or Superadmin.</p>}
        </>
      )}
      {edit && (
        <form onSubmit={save} className="space-y-3">
          {data.signedIn && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{data.email} will lose access straight away, and the new account will see everything, including health information. Check it is really the client asking.</p>}
          <label className={labelCls}>New email<input type="email" autoCapitalize="none" autoCorrect="off" required className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          {data.signedIn && <label className={labelCls}>Reason<input required minLength={5} maxLength={300} className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} /></label>}
          <div className="flex gap-2"><button type="button" className={secondary} onClick={() => setEdit(false)}>Cancel</button><button type="submit" disabled={busy || !EMAIL_RE.test(email.trim())} className={`${primary} flex-1 sm:flex-none`}>Give access to this email</button></div>
        </form>
      )}
      <SecondSignIn accountId={accountId} second={data.second} how={how} busy={busy} send={send} onChanged={onChanged} />
    </section>
  );
};

/** The second parent or guardian, with their own email. */
const SecondSignIn: React.FC<{ accountId: number; second: Access['second']; how: (email: string) => string; busy: boolean; send: ReturnType<typeof usePage>['send']; onChanged?: () => void }> = ({ accountId, second, how, busy, send, onChanged }) => {
  const [email, setEmail] = useState<string | null>(null);
  const url = `/api/admin/accounts/${accountId}/second-sign-in`;
  const link = 'min-h-11 text-sm font-semibold';
  return (
    <div className="space-y-2 border-t border-slate-100 pt-3">
      <h3 className="text-sm font-bold text-[#0B1F3A]">Second parent or guardian</h3>
      {second && <><p className="break-all text-sm font-semibold text-slate-700">{second.email}</p><p className="text-xs text-slate-500">{second.signedIn ? 'Has signed in and sees the same account.' : 'Access is ready. Has not signed in yet.'}</p>
        <div className="flex flex-wrap gap-x-5">
          {!second.signedIn && <a className={`${link} inline-flex items-center text-[#0284C7]`} href={`mailto:${second.email}?subject=${encodeURIComponent('Your Orion Aquatics account')}&body=${encodeURIComponent(`Hello, you can now open your family's Orion Aquatics account. ${how(second.email)}`)}`}>Email them how to sign in</a>}
          <button type="button" disabled={busy} className={`${link} text-red-700`} onClick={async () => { if (window.confirm(`Remove ${second.email}? They lose access to this account straight away.`) && (await send('DELETE', url, undefined, 'Removed.'))) onChanged?.(); }}>Remove</button>
        </div></>}
      {!second && email === null && <button type="button" className={`${link} text-[#0284C7]`} onClick={() => setEmail('')}>Add a second sign-in</button>}
      {!second && email !== null && (
        <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await send('POST', url, { email: email.trim() }, 'Added. They can sign in with this email now.')) { setEmail(null); onChanged?.(); } }}>
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">They will see everything on this account, including health information and payments. Check that the client wants this.</p>
          <label className={labelCls}>Their email<input type="email" autoCapitalize="none" autoCorrect="off" required className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <div className="flex gap-2"><button type="button" className={secondary} onClick={() => setEmail(null)}>Cancel</button><button type="submit" disabled={busy || !EMAIL_RE.test(email.trim())} className={`${primary} flex-1 sm:flex-none`}>Give access</button></div>
        </form>
      )}
    </div>
  );
};
