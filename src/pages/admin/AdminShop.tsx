import React, { useCallback, useEffect, useState } from 'react';
import { authFetch } from '../../lib/firebase';
import { ProductVisual } from '../../components/BrandMark';
import { UploadField } from '../../components/UploadField';
import { Notice, Title, card, chip, danger, digits, inputCls, kes, labelCls, primary, secondary } from '../../components/ui';
import { useLiveRefresh } from '../../lib/api';
import { ORDER_PAY_METHODS } from '../../shared/config';
import { Phone } from 'lucide-react';

interface ShopProduct {
  id: number; sku: string; name: string; category: string; description: string; priceKes: number; imageUrl: string; active: boolean; joiningTee: boolean;
  variantsJson: Array<{ size: string }>;
}
interface ShopConfig { can: { catalog: boolean } }

interface Order {
  id: number; accountId: number; accountCode: string; guardianName: string; contactPhone: string; branchName: string; orderNumber: string; totalKes: number; kind: string; invoiceId: number | null; owingKes: number;
  paymentStatus: string; paidMethod: string; paidRef: string; fulfilmentStatus: string; calledAt: string | null; createdAt: string;
  itemsJson: Array<{ productName: string; size: string; swimmerName: string; qty: number }>;
}
interface AdminShopData { products: ShopProduct[]; orders: Order[]; canTakePayment: boolean }

/** Where an order stands, in the order staff deal with them. */
const GROUPS = [
  ['call', 'To call', (o: Order) => o.kind === 'shop' && o.invoiceId === null && o.paymentStatus !== 'paid' && !o.calledAt],
  ['pay', 'Waiting for payment', (o: Order) => o.paymentStatus !== 'paid'],
  ['give', 'Paid, to hand over', () => true],
] as const;

export default function AdminShop() {
  const [data, setData] = useState<AdminShopData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [conf, setConf] = useState<ShopConfig | null>(null);
  const [view, setView] = useState<'orders' | 'products'>('orders');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await authFetch('/api/admin/shop');
    const d = await res.json();
    if (res.ok) setData(d); else setError(d.error || 'Could not load the shop.');
    const c = await authFetch('/api/admin/config');
    if (c.ok) setConf(await c.json());
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(load);

  const act = async (o: Order, name: string, body: object, ok: string) => {
    setError(null); setNotice(null); setBusy(true);
    try {
      const res = await authFetch(`/api/admin/shop/orders/${o.id}/${name}`, { method: 'POST', body: JSON.stringify(body) });
      const d = await res.json();
      if (!res.ok) { setError(d.error || 'That was not saved.'); return false; }
      setNotice(ok); await load(); return true;
    } finally { setBusy(false); }
  };
  const live = (data?.orders ?? []).filter((o) => o.fulfilmentStatus !== 'completed' && o.fulfilmentStatus !== 'cancelled');
  const done = (data?.orders ?? []).filter((o) => o.fulfilmentStatus === 'completed' || o.fulfilmentStatus === 'cancelled');
  const groupOf = (o: Order) => GROUPS.find((g) => g[2](o))![0];

  return (
    <div className="space-y-5">
      <Title title="Shop" text="Call each customer about a new order and guide them on payment. Nothing is handed over before it is paid for." />
      <Notice msg={error ? { ok: false, text: error } : notice ? { ok: true, text: notice } : null} />
      <div role="group" aria-label="View" className="flex gap-2">
        <button type="button" aria-pressed={view === 'orders'} className={`${chip(view === 'orders')} flex-1 sm:flex-none`} onClick={() => setView('orders')}>Orders ({live.length})</button>
        <button type="button" aria-pressed={view === 'products'} className={`${chip(view === 'products')} flex-1 sm:flex-none`} onClick={() => setView('products')}>Products</button>
      </div>
      {view === 'products' && conf && data && <ProductManager products={data.products} conf={conf} reload={load} setError={setError} setNotice={setNotice} />}
      {view === 'orders' && data && (
        <>
          {live.length === 0 && <p className={`${card} text-sm text-slate-600`}>No open orders.</p>}
          {GROUPS.map(([key, title]) => {
            const list = live.filter((o) => groupOf(o) === key);
            return list.length > 0 && <section key={key} className="space-y-2"><h2 className="font-display text-base font-bold text-[#0B1F3A]">{title} ({list.length})</h2>{list.map((o) => <OrderCard key={o.id} o={o} canPay={data.canTakePayment} busy={busy} act={act} />)}</section>;
          })}
          {done.length > 0 && <details><summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-[#0284C7]">Finished and cancelled ({done.length})</summary><div className="space-y-2">{done.slice(0, 50).map((o) => <OrderCard key={o.id} o={o} canPay={false} busy={busy} act={act} />)}</div></details>}
        </>
      )}
    </div>
  );
}

const OrderCard: React.FC<{ o: Order; canPay: boolean; busy: boolean; act: (o: Order, name: string, body: object, ok: string) => Promise<boolean> }> = ({ o, canPay, busy, act }) => {
  const [paying, setPaying] = useState(false);
  const [method, setMethod] = useState('mpesa');
  const [reference, setReference] = useState('');
  const paid = o.paymentStatus === 'paid', ready = o.fulfilmentStatus === 'ready_for_collection', over = o.fulfilmentStatus === 'completed' || o.fulfilmentStatus === 'cancelled';
  const why = (text: string) => window.prompt(text)?.trim();
  const status = o.fulfilmentStatus === 'cancelled' ? 'Cancelled' : [paid ? `Paid${o.paidMethod ? ` by ${ORDER_PAY_METHODS[o.paidMethod] ?? o.paidMethod}${o.paidRef ? ` (${o.paidRef})` : ''}` : ''}` : 'Not paid', o.fulfilmentStatus === 'completed' ? 'handed over' : ready ? 'ready to collect' : 'to prepare'].join(', ');
  return (
    <article className={`${card} space-y-3 ${over ? 'opacity-70' : ''}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><h3 className="text-sm font-bold text-[#0B1F3A]">{o.guardianName} <span className="font-normal text-slate-500">{o.accountCode}</span></h3>
          <p className="text-xs text-slate-500">{o.orderNumber}, {new Date(o.createdAt).toLocaleDateString('en-KE')}. Collect at {o.branchName}.</p></div>
        <p className="shrink-0 font-mono-num text-sm font-bold text-[#0B1F3A]">{kes(o.totalKes)}</p>
      </div>
      <ul className="text-sm text-slate-700">{o.itemsJson.map((l, i) => <li key={i}>{l.qty} × {l.productName}, {l.size}, for {l.swimmerName}</li>)}</ul>
      <p className={`text-xs font-semibold ${paid ? 'text-emerald-800' : 'text-amber-800'}`}>{status}</p>
      {o.kind === 'joining' && !over && <p className="text-xs text-slate-600">Joining t-shirt, part of the joining fees. {o.owingKes > 0 ? `Hand over once the family's balance of ${kes(o.owingKes)} is cleared.` : 'Fees are cleared.'}</p>}
      {!over && (paying ? (
        <form className="space-y-3 rounded-xl bg-slate-50 p-3" onSubmit={async (e) => { e.preventDefault(); if (await act(o, 'pay', { method, reference }, `${o.orderNumber} is paid. The family has been told.`)) setPaying(false); }}>
          <label className={labelCls}>Paid by<select className={inputCls} value={method} onChange={(e) => setMethod(e.target.value)}>{Object.entries(ORDER_PAY_METHODS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
          <label className={labelCls}>Reference{method === 'cash' ? ' (optional)' : ''}<input required={method !== 'cash'} maxLength={40} className={inputCls} value={reference} onChange={(e) => setReference(e.target.value.toUpperCase())} /></label>
          <div className="flex gap-2"><button type="button" className={secondary} onClick={() => setPaying(false)}>Back</button><button type="submit" disabled={busy} className={`${primary} flex-1 sm:flex-none`}>Record {kes(o.totalKes)}</button></div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {o.contactPhone && !paid && <a href={`tel:${o.contactPhone.replace(/\s/g, '')}`} className={`${secondary} inline-flex items-center gap-2`}><Phone className="h-4 w-4 text-[#0284C7]" />{o.contactPhone}</a>}
          {!paid && !o.calledAt && o.invoiceId === null && <button type="button" disabled={busy} className={primary} onClick={() => void act(o, 'called', {}, 'Marked as called.')}>Called</button>}
          {!paid && o.invoiceId === null && canPay && <button type="button" disabled={busy} className={o.calledAt ? primary : secondary} onClick={() => setPaying(true)}>Record payment</button>}
          {!ready && <button type="button" disabled={busy} className={paid ? primary : secondary} onClick={() => void act(o, 'fulfil', { status: 'ready_for_collection' }, 'Ready to collect. The family has been told.')}>Ready to collect</button>}
          {ready && <button type="button" disabled={busy || !paid || (o.kind === 'joining' && o.owingKes > 0)} className={primary} onClick={() => void act(o, 'fulfil', { status: 'completed' }, 'Handed over.')}>Handed over</button>}
          {paid && o.invoiceId === null && canPay && <button type="button" disabled={busy} className={secondary} onClick={() => { const reason = why('Why remove this payment?'); if (reason) void act(o, 'unpay', { reason }, 'Payment removed.'); }}>Remove payment</button>}
          {!(paid && o.invoiceId === null) && <button type="button" disabled={busy} className={danger} onClick={() => { const reason = why('Why cancel this order? The family will see this.'); if (reason) void act(o, 'cancel', { reason }, 'Order cancelled. The family has been told.'); }}>Cancel</button>}
        </div>
      ))}
    </article>
  );
};

interface ProductDraft { id: number | null; sku: string; name: string; category: string; description: string; priceKes: string; imageUrl: string; sizes: string; joiningTee: boolean }

function ProductManager({ products, conf, reload, setError, setNotice }: {
  products: ShopProduct[]; conf: ShopConfig; reload: () => Promise<void>;
  setError: (s: string | null) => void; setNotice: (s: string | null) => void;
}) {
  const [form, setForm] = useState<ProductDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const can = conf.can.catalog;

  async function call(method: string, url: string, body: unknown, ok: string) {
    setError(null); setNotice(null); setBusy(true);
    try {
      const r = await authFetch(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setError(d.error || 'Not saved.'); return false; }
      setNotice(ok); await reload(); return true;
    } finally { setBusy(false); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  }
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const { id, ...rest } = form;
    const body = { ...rest, priceKes: Number(form.priceKes), sizes: form.sizes.split(',').map((x) => x.trim()).filter(Boolean) };
    if (await call(id ? 'PATCH' : 'POST', id ? `/api/admin/shop/products/${id}` : '/api/admin/shop/products', body, id ? 'Product updated.' : 'Product added to the shop.')) setForm(null);
  };
  const set = (p: Partial<ProductDraft>) => form && setForm({ ...form, ...p });
  const editor = form && (
    <form onSubmit={save} className="space-y-4 rounded-2xl border border-[#0284C7] bg-white p-4 sm:p-5">
      <UploadField label="Picture" value={form.imageUrl} onChange={(imageUrl) => set({ imageUrl })} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelCls}>Name<input className={inputCls} value={form.name} onChange={(e) => set({ name: e.target.value })} required /></label>
        <label className={labelCls}>Price (KES)<input className={inputCls} inputMode="numeric" value={form.priceKes} onChange={(e) => set({ priceKes: digits(e.target.value) })} required /></label>
        <label className={labelCls}>Category<input className={inputCls} value={form.category} onChange={(e) => set({ category: e.target.value })} required /></label>
        <label className={labelCls}>Product code<input className={inputCls} value={form.sku} onChange={(e) => set({ sku: e.target.value })} required /></label>
        <label className={`${labelCls} sm:col-span-2`}>Sizes, with commas between them<input className={inputCls} value={form.sizes} placeholder="S, M, L or One size" onChange={(e) => set({ sizes: e.target.value })} required /></label>
        <label className={`${labelCls} sm:col-span-2`}>Description<textarea rows={3} className={inputCls} value={form.description} onChange={(e) => set({ description: e.target.value })} /></label>
      </div>
      <label className="flex min-h-11 items-center gap-3 text-sm text-slate-700"><input type="checkbox" className="h-5 w-5 shrink-0 accent-[#0284C7]" checked={form.joiningTee} onChange={(e) => set({ joiningTee: e.target.checked })} />Joining t-shirt: new swimmers choose from these when they sign up, and it is added to their fees</label>
      <div className="flex gap-2"><button type="button" className={secondary} onClick={() => setForm(null)}>Cancel</button><button type="submit" disabled={busy} className={`${primary} flex-1 sm:flex-none`}>{form.id ? 'Save changes' : 'Add product'}</button></div>
    </form>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-lg font-bold text-[#0B1F3A]">Products</h2>
        {can && !form && <button type="button" className={primary} onClick={() => setForm({ id: null, sku: '', name: '', category: '', description: '', priceKes: '', imageUrl: '', sizes: '', joiningTee: false })}>Add product</button>}
      </div>
      {!can && <p className="text-xs text-slate-500">Your role can handle orders. Products are managed by an owner or general manager.</p>}
      {form && form.id === null && editor}
      <div className="grid gap-3 lg:grid-cols-2">
        {products.map((p) => form?.id === p.id ? <div key={p.id} className="lg:col-span-2">{editor}</div> : (
          <article key={p.id} className={`flex gap-3 rounded-2xl border border-slate-200 bg-white p-3 ${p.active ? '' : 'opacity-60'}`}>
            <ProductVisual imageUrl={p.imageUrl} alt="" className="h-24 w-24 shrink-0 overflow-hidden rounded-xl" />
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-bold text-[#0B1F3A]">{p.name}{!p.active && <span className="font-normal text-slate-500"> (hidden)</span>}</h3>
              <p className="text-xs text-slate-500">KES {p.priceKes.toLocaleString()} · {p.variantsJson.map((v) => v.size).join(', ')}</p>
              {p.joiningTee && <p className="text-xs font-semibold text-[#0369A1]">Joining t-shirt</p>}
              {can && (
                <div className="mt-1 flex flex-wrap gap-x-4 text-sm font-semibold [&>button]:min-h-11">
                  <button type="button" className="text-[#0284C7]" onClick={() => setForm({ id: p.id, sku: p.sku, name: p.name, category: p.category, description: p.description, priceKes: String(p.priceKes), imageUrl: p.imageUrl, sizes: p.variantsJson.map((v) => v.size).join(', '), joiningTee: p.joiningTee })}>Edit</button>
                  <button type="button" disabled={busy} className="text-slate-600" onClick={() => void call('PATCH', `/api/admin/shop/products/${p.id}`, { active: !p.active }, p.active ? 'Hidden from the shop.' : 'Back in the shop.')}>{p.active ? 'Hide' : 'Show'}</button>
                  <button type="button" disabled={busy} className="text-red-700" onClick={() => window.confirm(`Delete ${p.name} for good? This cannot be undone. Past orders keep their details.`) && void call('DELETE', `/api/admin/shop/products/${p.id}`, undefined, `${p.name} was deleted.`)}>Delete</button>
                </div>
              )}
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
