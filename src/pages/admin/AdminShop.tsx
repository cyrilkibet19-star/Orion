import React, { useCallback, useEffect, useState } from 'react';
import { authFetch } from '../../lib/firebase';
import { ProductVisual } from '../../components/BrandMark';
import { UploadField } from '../../components/UploadField';
import { digits, inputCls, labelCls, primary, secondary } from '../../components/ui';

interface ShopProduct {
  id: number; sku: string; name: string; category: string; description: string; priceKes: number; imageUrl: string; active: boolean;
  variantsJson: Array<{ size: string }>;
}
interface ShopConfig { can: { catalog: boolean } }

interface AdminShopData {
  products: ShopProduct[];
  orders: Array<{
    id: number;
    accountId: number;
    orderNumber: string;
    totalKes: number;
    paymentStatus: string;
    fulfilmentStatus: string;
    fulfilledBy: string;
    itemsJson: Array<{ productName: string; size: string; swimmerName: string; qty: number }>;
  }>;
  accounts: Array<{ id: number; accountCode: string; guardianName: string }>;
}

export default function AdminShop() {
  const [data, setData] = useState<AdminShopData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [conf, setConf] = useState<ShopConfig | null>(null);

  const load = useCallback(async () => {
    const res = await authFetch('/api/admin/shop');
    const d = await res.json();
    if (res.ok) setData(d);
    const c = await authFetch('/api/admin/config');
    if (c.ok) setConf(await c.json());
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleFulfil = async (
    orderId: number,
    status: 'ready_for_collection' | 'completed',
  ) => {
    setError(null);
    setNotice(null);
    const res = await authFetch(`/api/admin/shop/orders/${orderId}/fulfil`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    });
    const d = await res.json();
    if (!res.ok) {
      setError(d.error || 'Fulfilment update blocked');
      return;
    }
    setNotice(`Order ${d.order.orderNumber} updated to ${status.replace(/_/g, ' ')}.`);
    await load();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
          Shop
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Products families can order, and their orders. An order can be completed once it is paid and ready for collection.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
          {notice}
        </div>
      )}

      {conf && data && (
        <ProductManager products={data.products ?? []} conf={conf} reload={load} setError={setError} setNotice={setNotice} />
      )}

      <h2 className="font-display text-lg font-bold text-[#0B1F3A]">Orders</h2>
      <div className="space-y-4">
        {(data?.orders ?? []).map((ord) => {
          const acc = data?.accounts.find((a) => a.id === ord.accountId);
          const canComplete =
            ord.paymentStatus === 'paid' && ord.fulfilmentStatus === 'ready_for_collection';

          return (
            <div key={ord.id} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="font-mono-num text-sm font-bold text-[#0B1F3A]">
                    {ord.orderNumber} · {acc?.accountCode} ({acc?.guardianName})
                  </div>
                  <div className="mt-1 text-xs text-slate-600">
                    {ord.itemsJson
                      .map((it) => `${it.qty}x ${it.productName} [${it.size}] → ${it.swimmerName}`)
                      .join(' · ')}
                  </div>
                </div>
                <div className="text-right font-mono-num text-sm font-bold text-[#0284C7]">
                  KES {ord.totalKes.toLocaleString()}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-4">
                  <span>
                    Paid Status:{' '}
                    <strong
                      className={ord.paymentStatus === 'paid' ? 'text-emerald-700' : 'text-red-700'}
                    >
                      {ord.paymentStatus === 'paid' ? 'Paid (verified)' : 'Unpaid'}
                    </strong>
                  </span>
                  <span>
                    Fulfilment:{' '}
                    <strong className="capitalize">
                      {ord.fulfilmentStatus.replace(/_/g, ' ')}
                    </strong>
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {ord.fulfilmentStatus === 'pending' && (
                    <button
                      type="button"
                      onClick={() => handleFulfil(ord.id, 'ready_for_collection')}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 font-semibold text-[#0B1F3A] hover:bg-slate-50"
                    >
                      Mark Ready for Collection
                    </button>
                  )}

                  {ord.fulfilmentStatus !== 'completed' && (
                    <button
                      type="button"
                      disabled={!canComplete}
                      onClick={() => handleFulfil(ord.id, 'completed')}
                      className="rounded-lg bg-[#0284C7] px-3 py-1.5 font-semibold text-white disabled:opacity-40"
                    >
                      Mark Completed
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}


interface ProductDraft { id: number | null; sku: string; name: string; category: string; description: string; priceKes: string; imageUrl: string; sizes: string }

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
      <div className="flex gap-2"><button type="button" className={secondary} onClick={() => setForm(null)}>Cancel</button><button type="submit" disabled={busy} className={`${primary} flex-1 sm:flex-none`}>{form.id ? 'Save changes' : 'Add product'}</button></div>
    </form>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-lg font-bold text-[#0B1F3A]">Products</h2>
        {can && !form && <button type="button" className={primary} onClick={() => setForm({ id: null, sku: '', name: '', category: '', description: '', priceKes: '', imageUrl: '', sizes: '' })}>Add product</button>}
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
              {can && (
                <div className="mt-1 flex flex-wrap gap-x-4 text-sm font-semibold [&>button]:min-h-11">
                  <button type="button" className="text-[#0284C7]" onClick={() => setForm({ id: p.id, sku: p.sku, name: p.name, category: p.category, description: p.description, priceKes: String(p.priceKes), imageUrl: p.imageUrl, sizes: p.variantsJson.map((v) => v.size).join(', ') })}>Edit</button>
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
