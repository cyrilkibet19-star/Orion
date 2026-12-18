import React, { useCallback, useEffect, useState } from 'react';
import { authFetch } from '../../lib/firebase';
import { useAuth } from '../../lib/authContext';

interface CommsData {
  broadcasts: Array<{
    id: number;
    targetScope: string;
    targetLabel: string;
    channel: string;
    templateName: string;
    subject: string;
    message: string;
    recipientCount: number;
    sentByEmail: string;
    createdAt: string;
  }>;
}

const TEMPLATES = [
  {
    name: 'Training Commitment (3x Weekly)',
    subject: 'Important: Three Training Sessions Per Week',
    message:
      'IMPORTANT: TRAINING COMMITMENT — Parents are requested to plan accordingly so swimmers can attend THREE TRAINING SESSIONS PER WEEK. Available training days & times: Monday 4:30 PM, Tuesday 4:30 PM, Thursday 4:30 PM, Friday 4:30 PM, Saturday 9:30 AM. Please organise your schedules to allow swimmers to attend at least three sessions weekly to fast-track physical conditioning, technical development, and overall competition readiness.',
  },
  {
    name: 'Pool Closure / Weather Alert',
    subject: 'Important Pool Schedule Update',
    message:
      'Dear Orion families, today’s afternoon sessions are shifted 30 minutes due to deck maintenance. Please check the Parent Portal for lane updates.',
  },
  {
    name: 'Monthly Statement Reminder',
    subject: 'Orion Aquatics Tuition Statement',
    message:
      'Your monthly Orion Aquatics statement is live. Pay with M-Pesa using the details on your Payments page, then submit your M-Pesa confirmation code there.',
  },
  {
    name: 'Gala Entry Window Open',
    subject: 'Upcoming Gala Entry & Consent',
    message:
      'Swimmer gala entries are now open under Events & Camps. Please submit event-specific consent before the deadline.',
  },
];

export default function AdminComms() {
  const { selectedBranchId } = useAuth();
  const [data, setData] = useState<CommsData | null>(null);
  const [targetScope, setTargetScope] = useState('branch');
  const [targetLabel, setTargetLabel] = useState('Maasai Schools Swimming Pool Kerarapon — Active Families');
  const [channel, setChannel] = useState('whatsapp');
  const [templateName, setTemplateName] = useState(TEMPLATES[0]!.name);
  const [subject, setSubject] = useState(TEMPLATES[0]!.subject);
  const [message, setMessage] = useState(TEMPLATES[0]!.message);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await authFetch('/api/admin/comms');
    const d = await res.json();
    if (res.ok) setData(d);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const applyTemplate = (name: string) => {
    setTemplateName(name);
    const tpl = TEMPLATES.find((t) => t.name === name);
    if (tpl) {
      setSubject(tpl.subject);
      setMessage(tpl.message);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const res = await authFetch('/api/admin/comms/broadcast', {
      method: 'POST',
      body: JSON.stringify({
        branchId: selectedBranchId || null,
        targetScope,
        targetLabel,
        channel,
        templateName,
        subject,
        message,
      }),
    });
    const d = await res.json();
    if (res.ok) {
      setNotice(`Dispatched ${d.broadcast.channel} broadcast to ${d.broadcast.recipientCount} recipients.`);
      await load();
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
          Communications Centre
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Targeted WhatsApp, SMS, and Email broadcasts backed by templates and delivery logs.
        </p>
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
          {notice}
        </div>
      )}

      <div className="grid lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleSend}
          className="lg:col-span-6 rounded-2xl border border-slate-200 bg-white p-6 space-y-4"
        >
          <h2 className="font-display text-base font-bold text-[#0B1F3A]">Compose Broadcast</h2>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700">Audience Scope</label>
              <select
                value={targetScope}
                onChange={(e) => setTargetScope(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="all">All Parents</option>
                <option value="branch">Selected Branch</option>
                <option value="programme">Programme</option>
                <option value="group">Squad Group</option>
                <option value="account">Single Account</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Channel</label>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="whatsapp">WhatsApp First</option>
                <option value="sms">SMS Priority</option>
                <option value="email">Email</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">Target Label</label>
            <input
              value={targetLabel}
              onChange={(e) => setTargetLabel(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">Template</label>
            <select
              value={templateName}
              onChange={(e) => applyTemplate(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              {TEMPLATES.map((t) => (
                <option key={t.name} value={t.name}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          <input
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Subject"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />

          <textarea
            rows={4}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />

          <button
            type="submit"
            className="w-full rounded-xl bg-[#0284C7] py-2.5 text-xs font-semibold text-white hover:bg-[#0369A1]"
          >
            Send Targeted Broadcast
          </button>
        </form>

        <div className="lg:col-span-6 rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
          <h2 className="font-display text-base font-bold text-[#0B1F3A]">Delivery Logs</h2>
          <div className="divide-y divide-slate-100">
            {(data?.broadcasts ?? []).map((b) => (
              <div key={b.id} className="py-3 text-xs space-y-1">
                <div className="flex items-center justify-between font-semibold text-[#0B1F3A]">
                  <span>{b.subject}</span>
                  <span className="font-mono-num text-[#0284C7]">
                    {b.channel.toUpperCase()} · {b.recipientCount} sent
                  </span>
                </div>
                <div className="text-slate-500">
                  {b.targetLabel} · {b.templateName}
                </div>
                <p className="text-slate-600">{b.message}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
