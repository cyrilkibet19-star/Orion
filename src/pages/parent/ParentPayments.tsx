import { useLiveRefresh } from '../../lib/api';
import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Download, FileText, Info } from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import PoolChargesNotice from '../../components/PoolChargesNotice';
import { buildPaymentInstructions, type PaymentChannelView } from '../../shared/paymentChannel';

interface Invoice {
  id: number;
  invoiceNumber: string;
  billingMonth: string;
  category: string;
  description: string;
  amountKes: number;
  paidKes: number;
  status: string;
  dueDate: string;
}

interface PaymentSub {
  id: number;
  mpesaRef: string;
  amountKes: number;
  payerPhone: string;
  paidAtText: string;
  status: string;
  duplicateWarning: boolean;
  verifiedByEmail: string;
  createdAt: string;
}

interface VenueFee {
  id: number;
  venueName: string;
  description: string;
  amountKes: number;
  dueDate: string;
  note: string;
}

interface PaymentOverview {
  account: {
    id: number;
    accountCode: string;
    guardianName: string;
    guardianPhone: string;
    branchId?: number;
  } | null;
  invoices: Invoice[];
  payments: PaymentSub[];
  venueFees: VenueFee[];
  balanceKes: number;
  discount?: { percent: number; until: string } | null;
}

function parseMpesaSms(sms: string) {
  const refMatch = sms.match(/\b([A-Z0-9]{10})\b/);
  const amtMatch = sms.match(/Ksh\s*([\d,]+(?:\.\d{1,2})?)/i);
  const dateMatch = sms.match(/on\s+(\d{1,2}\/\d{1,2}\/\d{2,4}(?:\s+at\s+\d{1,2}:\d{2}\s*(?:AM|PM)?)?)/i);
  const phoneMatch = sms.match(/(?:\+?254|0)7\d{8}/);
  return {
    mpesaRef: refMatch ? refMatch[1]! : '',
    amountKes: amtMatch ? Math.round(Number(amtMatch[1]!.replace(/,/g, ''))) : 0,
    paidAtText: dateMatch ? dateMatch[1]! : '',
    payerPhone: phoneMatch ? phoneMatch[0]! : '',
  };
}

export default function ParentPayments() {
  const [data, setData] = useState<PaymentOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [channel, setChannel] = useState<PaymentChannelView | null | undefined>(undefined);

  const [rawSms, setRawSms] = useState('');
  const [mpesaRef, setMpesaRef] = useState('');
  const [amountKes, setAmountKes] = useState('');
  const [payerPhone, setPayerPhone] = useState('');
  const [paidAtText, setPaidAtText] = useState('');
  const [invoiceId, setInvoiceId] = useState<string>('');
  const [evidenceNote, setEvidenceNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [receiptPayment, setReceiptPayment] = useState<PaymentSub | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await authFetch('/api/parent/overview');
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Failed to load billing');
      setData(d);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load payments');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadChannel = useCallback(async () => {
    try {
      const res = await authFetch('/api/parent/payment-channel');
      const d = await res.json();
      if (res.ok) setChannel(d.channel ?? null);
      // A failed refresh keeps the details already on screen; it never shows "not set up" by mistake.
      else setChannel((c) => (c === undefined ? null : c));
    } catch { setChannel((c) => (c === undefined ? null : c)); }
  }, []);
  useEffect(() => {
    void load();
    void loadChannel();
  }, [load, loadChannel]);
  useLiveRefresh(() => { void load(); void loadChannel(); });

  const handleCopy = async (label: string, val: string) => {
    await navigator.clipboard.writeText(val);
    setCopiedKey(label);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const handleSmsChange = (val: string) => {
    setRawSms(val);
    const parsed = parseMpesaSms(val);
    if (parsed.mpesaRef) setMpesaRef(parsed.mpesaRef);
    if (parsed.amountKes > 0) setAmountKes(String(parsed.amountKes));
    if (parsed.paidAtText) setPaidAtText(parsed.paidAtText);
    if (parsed.payerPhone) setPayerPhone(parsed.payerPhone);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const res = await authFetch('/api/parent/payments/submit', {
        method: 'POST',
        body: JSON.stringify({
          mpesaRef,
          amountKes: Number(amountKes),
          payerPhone: payerPhone || data?.account?.guardianPhone || '',
          paidAtText,
          rawSmsText: rawSms,
          evidenceNote,
          invoiceId: invoiceId ? Number(invoiceId) : undefined,
        }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Submission failed');
      setNotice(
        result.duplicateWarning
          ? `Submitted ${result.submission.mpesaRef} (flagged for Finance duplicate-reference review).`
          : `Payment ${result.submission.mpesaRef} submitted for Finance verification.`,
      );
      setRawSms('');
      setMpesaRef('');
      setAmountKes('');
      setPaidAtText('');
      setEvidenceNote('');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to submit payment');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadReceipt = (payment: PaymentSub) => {
    setReceiptPayment(payment);
    setTimeout(() => window.print(), 150);
  };

  if (loading) {
    return <div className="h-64 rounded-2xl bg-slate-200 animate-pulse" />;
  }

  const openInvoices = (data?.invoices ?? []).filter(
    (i) => i.status === 'issued' || i.status === 'partially_paid',
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
            Payments &amp; Statements
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Unified ORION ledger balance for tuition, merchandise orders, and gala registrations.
          </p>
        </div>
        <div className="rounded-xl bg-[#0B1F3A] text-white px-5 py-3 text-right">
          <div className="text-xs text-slate-300">Current ORION Balance</div>
          <div className="font-mono-num text-2xl font-bold text-cyan-300">
            KES {(data?.balanceKes ?? 0).toLocaleString()}
          </div>
          {data?.discount && <div className="mt-1 text-xs text-emerald-300">{data.discount.percent}% discount until {data.discount.until}</div>}
        </div>
      </div>

      {/* Printable Receipt Modal/View */}
      {receiptPayment && (
        <div className="rounded-2xl border-2 border-[#0B1F3A] bg-white p-6 space-y-4">
          <div className="flex items-start justify-between border-b border-slate-200 pb-4">
            <div>
              <div className="font-display text-xl font-bold text-[#0B1F3A]">
                ORION AQUATICS — Official Payment Receipt
              </div>
              <div className="text-xs text-slate-500">
                Account {data?.account?.accountCode} · {data?.account?.guardianName}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setReceiptPayment(null)}
              className="text-xs text-slate-500 hover:text-slate-900 no-print"
            >
              Close
            </button>
          </div>
          <div className="grid sm:grid-cols-2 gap-4 text-sm">
            <div>
              <span className="text-slate-500">M-Pesa Reference:</span>{' '}
              <strong className="font-mono-num">{receiptPayment.mpesaRef}</strong>
            </div>
            <div>
              <span className="text-slate-500">Amount Verified:</span>{' '}
              <strong className="font-mono-num">
                KES {receiptPayment.amountKes.toLocaleString()}
              </strong>
            </div>
            <div>
              <span className="text-slate-500">Paid Timestamp:</span> {receiptPayment.paidAtText}
            </div>
            <div>
              <span className="text-slate-500">Verified By:</span> {receiptPayment.verifiedByEmail}
            </div>
          </div>
        </div>
      )}

      <div className="grid lg:grid-cols-12 gap-6 no-print">
        {/* Left: M-Pesa Instructions + SMS Extraction Submission */}
        <div className="lg:col-span-6 space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            {channel === undefined && <p className="text-sm text-slate-500">Loading payment details…</p>}
            {channel === null && (
              <p className="text-sm text-slate-700">
                Payment details are being set up. Please contact the academy before paying.
              </p>
            )}
            {channel && (() => {
              const ins = buildPaymentInstructions(channel, data?.account?.accountCode ?? '');
              return (
                <>
                  <h2 className="font-display text-base font-bold text-[#0B1F3A]">{ins.title}</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {ins.fields.map((f) => (
                      <div key={f.key} className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex items-center justify-between">
                        <div>
                          <div className="text-[11px] text-slate-500">{f.label}</div>
                          <div className="font-mono-num text-base font-bold text-[#0B1F3A]">{f.value}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopy(f.key, f.value)}
                          className="p-2 rounded-lg hover:bg-slate-200/70 text-slate-600"
                          title={`Copy ${f.label}`}
                        >
                          {copiedKey === f.key ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                        </button>
                      </div>
                    ))}
                  </div>
                  <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
                    {ins.steps.map((st, i) => <li key={i}>{st}</li>)}
                  </ol>
                  <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">{ins.note}</p>
                  {channel.instructions && <p className="text-xs text-slate-600">{channel.instructions}</p>}
                </>
              );
            })()}
          </div>

          <form
            onSubmit={handleSubmit}
            className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4"
          >
            <h2 className="font-display text-base font-bold text-[#0B1F3A]">
              Submit M-Pesa Confirmation
            </h2>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Paste M-Pesa SMS for Auto-Extraction
              </label>
              <textarea
                rows={3}
                value={rawSms}
                onChange={(e) => handleSmsChange(e.target.value)}
                placeholder="Example: UB14XYZ890 Confirmed. Ksh8,500.00 sent to ORION AQUATICS on 16/12/26 at 10:15 AM"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">M-Pesa Ref</label>
                <input
                  required
                  value={mpesaRef}
                  onChange={(e) => setMpesaRef(e.target.value.toUpperCase())}
                  placeholder="UB14XYZ890"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num uppercase"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Amount (KES)</label>
                <input
                  required
                  type="number"
                  min={1}
                  value={amountKes}
                  onChange={(e) => setAmountKes(e.target.value)}
                  placeholder="8500"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Payer Phone</label>
                <input
                  value={payerPhone}
                  onChange={(e) => setPayerPhone(e.target.value)}
                  placeholder="254722418902"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Allocate to Invoice</label>
                <select
                  value={invoiceId}
                  onChange={(e) => setInvoiceId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="">General Account Credit</option>
                  {openInvoices.map((inv) => (
                    <option key={inv.id} value={inv.id}>
                      {inv.invoiceNumber} (Due KES {(inv.amountKes - inv.paidKes).toLocaleString()})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <input
              value={evidenceNote}
              onChange={(e) => setEvidenceNote(e.target.value)}
              placeholder="Optional note for Finance (e.g. split payment for Jabari)"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />

            {notice && (
              <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800">
                {notice}
              </div>
            )}
            {error && (
              <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl bg-[#0284C7] py-2.5 text-sm font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50"
            >
              {submitting ? 'Submitting...' : 'Submit Payment for Verification'}
            </button>
          </form>

          {/* ISOLATED VENUE CHARGES CARD — NO PAY BUTTON, NO SUBMISSION OPTION */}
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-5 space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-amber-950">
              <Info className="h-4 w-4 text-amber-700" />
              <span>Pool charges — payable at venue</span>
            </div>
            <p className="text-xs text-amber-900">
              Facility gate fees are collected directly by the host pool venue and are excluded from
              your Orion Aquatics statement balance.
            </p>
            {(data?.venueFees ?? []).length === 0 ? (
              <div className="text-xs text-amber-800 pt-1">No venue pool charges posted.</div>
            ) : (
              <div className="pt-2 space-y-2">
                {data!.venueFees.map((vf) => (
                  <div
                    key={vf.id}
                    className="rounded-xl bg-white/80 border border-amber-200 p-3 flex items-start justify-between gap-4"
                  >
                    <div>
                      <div className="text-xs font-semibold text-slate-900">{vf.venueName}</div>
                      <div className="text-xs text-slate-600">{vf.description}</div>
                      <div className="text-[11px] text-amber-800 mt-1">{vf.note}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono-num text-sm font-bold text-amber-950">
                        KES {vf.amountKes.toLocaleString()}
                      </div>
                      <div className="text-[11px] text-slate-500">Due {vf.dueDate}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          <PoolChargesNotice branchId={data?.account?.branchId} />
        </div>

        {/* Right: Invoices & Receipts */}
        <div className="lg:col-span-6 space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="font-display text-base font-bold text-[#0B1F3A]">
              Invoices &amp; Account Ledger
            </h2>
            <div className="mt-4 divide-y divide-slate-100">
              {(data?.invoices ?? []).map((inv) => (
                <div key={inv.id} className="py-3.5 flex items-start justify-between gap-4">
                  <div>
                    <div className="text-xs text-slate-500">
                      <span className="font-mono-num font-semibold text-slate-700">
                        {inv.invoiceNumber}
                      </span>{' '}
                      · {inv.category} · Due {inv.dueDate}
                    </div>
                    <div className="mt-0.5 text-sm font-medium text-[#0B1F3A]">{inv.description}</div>
                    <div className="mt-1 text-xs text-slate-500">
                      Status: <span className="font-semibold">{inv.status.replace(/_/g, ' ')}</span>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono-num text-sm font-bold text-[#0B1F3A]">
                      KES {inv.amountKes.toLocaleString()}
                    </div>
                    <div className="font-mono-num text-xs text-emerald-700">
                      Paid KES {inv.paidKes.toLocaleString()}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="font-display text-base font-bold text-[#0B1F3A]">
              Submitted Payments &amp; PDF Receipts
            </h2>
            <div className="mt-4 divide-y divide-slate-100">
              {(data?.payments ?? []).map((pay) => (
                <div key={pay.id} className="py-3.5 flex items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <FileText className="h-3.5 w-3.5 text-[#0284C7]" />
                      <span className="font-mono-num font-semibold text-[#0B1F3A]">
                        {pay.mpesaRef}
                      </span>
                      <span>·</span>
                      <span>{pay.paidAtText}</span>
                    </div>
                    <div className="mt-1 text-xs text-slate-600">
                      Status:{' '}
                      <strong
                        className={
                          pay.status === 'verified'
                            ? 'text-emerald-700'
                            : pay.status === 'reversed'
                            ? 'text-red-700'
                            : 'text-amber-700'
                        }
                      >
                        {pay.status}
                      </strong>
                      {pay.duplicateWarning && ' · Duplicate ref warning'}
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <div className="font-mono-num text-sm font-bold text-[#0B1F3A]">
                      KES {pay.amountKes.toLocaleString()}
                    </div>
                    {pay.status === 'verified' && (
                      <button
                        type="button"
                        onClick={() => handleDownloadReceipt(pay)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-[#0284C7] hover:bg-sky-50"
                      >
                        <Download className="h-3.5 w-3.5" /> Receipt
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
