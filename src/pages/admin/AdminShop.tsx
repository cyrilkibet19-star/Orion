import React, { useCallback, useEffect, useState } from 'react';
import { authFetch } from '../../lib/firebase';

interface ShopProduct {
  id: number; sku: string; name: string; category: string; description: string; priceKes: number; imageUrl: string; active: boolean;
  variantsJson: Array<{ size: string; stockByBranch: Record<string, number> }>;
}
interface ShopConfig { branches: Array<{ id: number; code: string; name: string; active: boolean }>; can: { catalog: boolean }; scopeBranchId: number | null }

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
          Merchandise Stock &amp; Fulfilment
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Strict payment-before-completion rule: "Mark Completed" stays disabled until full payment
          is verified and collection readiness is recorded.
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


const fldBase = 'mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0284C7] focus:outline-none';
const fld = `${fldBase} w-full`;
const pbtn = 'rounded-lg bg-[#0284C7] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0B1F3A] disabled:opacity-50';
const pghost = 'rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50';

function ProductManager({ products, conf, reload, setError, setNotice }: {
  products: ShopProduct[]; conf: ShopConfig; reload: () => Promise<void>;
  setError: (s: string | null) => void; setNotice: (s: string | null) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ sku: '', name: '', category: '', description: '', priceKes: '', imageUrl: '', sizes: '' });
  const venues = conf.branches.filter((b) => b.active && (conf.scopeBranchId === null || b.id === conf.scopeBranchId));

  async function call(method: string, url: string, body: unknown, ok: string) {
    setError(null); setNotice(null);
    const r = await authFetch(url, { method, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setError(d.error || 'Not saved.'); return false; }
    setNotice(ok); await reload(); return true;
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-lg font-bold text-[#0B1F3A]">Products</h2>
        {conf.can.catalog && <button type="button" className={pbtn} onClick={() => setAdding(!adding)}>{adding ? 'Cancel' : 'Add product'}</button>}
      </div>
      {!conf.can.catalog && <p className="text-xs text-slate-500">You can update stock at your venue. Adding, pricing and removing products is done by an owner or general manager.</p>}

      {adding && conf.can.catalog && (
        <form className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-5 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await call('POST', '/api/admin/shop/products', { ...f, priceKes: Number(f.priceKes), sizes: f.sizes.split(',').map((x) => x.trim()).filter(Boolean) }, 'Product added. Set its stock below.');
            if (ok) { setAdding(false); setF({ sku: '', name: '', category: '', description: '', priceKes: '', imageUrl: '', sizes: '' }); }
          }}>
          <label className="text-xs font-semibold text-slate-600">SKU<input className={fld} value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })} required /></label>
          <label className="text-xs font-semibold text-slate-600">Name<input className={fld} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
          <label className="text-xs font-semibold text-slate-600">Category<input className={fld} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} required /></label>
          <label className="text-xs font-semibold text-slate-600">Price (KES)<input className={fld} inputMode="numeric" value={f.priceKes} onChange={(e) => setF({ ...f, priceKes: e.target.value.replace(/\D/g, '') })} required /></label>
          <label className="text-xs font-semibold text-slate-600 sm:col-span-2">Sizes, comma separated (use "One size" if none)<input className={fld} value={f.sizes} onChange={(e) => setF({ ...f, sizes: e.target.value })} placeholder="S, M, L" required /></label>
          <label className="text-xs font-semibold text-slate-600 sm:col-span-2">Description<input className={fld} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
          <label className="text-xs font-semibold text-slate-600 sm:col-span-2">Image link (https:// or /assets/…)<input className={fld} value={f.imageUrl} onChange={(e) => setF({ ...f, imageUrl: e.target.value })} /></label>
          <div className="sm:col-span-2"><button className={pbtn} type="submit">Save product</button></div>
        </form>
      )}

      <div className="space-y-3">
        {products.map((p) => <ProductRow key={p.id} p={p} venues={venues} canCatalog={conf.can.catalog} call={call} />)}
      </div>
    </div>
  );
}

function ProductRow({ p, venues, canCatalog, call }: {
  p: ShopProduct; venues: Array<{ id: number; code: string; name: string }>; canCatalog: boolean;
  call: (m: string, u: string, b: unknown, ok: string) => Promise<boolean>;
}) {
  const [price, setPrice] = useState(String(p.priceKes));
  return (
    <div className={`rounded-2xl border border-slate-200 bg-white p-4 ${p.active ? '' : 'opacity-60'}`}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-[10rem] flex-1">
          <div className="text-sm font-semibold text-[#0B1F3A]">{p.name} {!p.active && <span className="text-xs font-normal text-slate-500">(removed)</span>}</div>
          <div className="text-xs text-slate-500">{p.sku} · {p.category}</div>
        </div>
        {canCatalog && (
          <>
            <span className="text-xs text-slate-500">KES</span>
            <input aria-label={`Price for ${p.name}`} className={`${fldBase} !mt-0 w-28`} inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value.replace(/\D/g, ''))} />
            <button type="button" className={pbtn} disabled={Number(price) === p.priceKes || price === ''}
              onClick={() => call('PATCH', `/api/admin/shop/products/${p.id}`, { priceKes: Number(price) }, 'Price updated. New orders use it straight away.')}>Save price</button>
            <button type="button" className={pghost}
              onClick={() => { if (p.active && !window.confirm(`Remove ${p.name} from the shop? Past orders are kept.`)) return; call('PATCH', `/api/admin/shop/products/${p.id}`, { active: !p.active }, p.active ? 'Product removed from the shop.' : 'Product is back in the shop.'); }}>
              {p.active ? 'Remove' : 'Restore'}
            </button>
          </>
        )}
        {!canCatalog && <span className="font-mono-num text-sm font-semibold text-[#0284C7]">KES {p.priceKes.toLocaleString()}</span>}
      </div>
      <details className="mt-3">
        <summary className="cursor-pointer text-xs font-semibold text-[#0284C7]">Stock by size and venue</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-left text-slate-500"><th className="py-1 pr-3">Size</th>{venues.map((v) => <th key={v.id} className="py-1 pr-3">{v.name}</th>)}</tr></thead>
            <tbody>
              {p.variantsJson.map((vr) => (
                <tr key={vr.size}>
                  <td className="py-1 pr-3 font-semibold text-slate-700">{vr.size}</td>
                  {venues.map((v) => <StockCell key={v.id} value={vr.stockByBranch[v.code] ?? 0} label={`${p.name} ${vr.size} stock at ${v.name}`}
                    onSave={(qty) => call('PUT', `/api/admin/shop/products/${p.id}/stock`, { size: vr.size, branchId: v.id, qty }, 'Stock updated.')} />)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

function StockCell({ value, label, onSave }: { value: number; label: string; onSave: (q: number) => Promise<boolean> }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  return (
    <td className="py-1 pr-3">
      <div className="flex items-center gap-1">
        <input aria-label={label} className="w-16 rounded border border-slate-300 px-2 py-1" inputMode="numeric" value={v} onChange={(e) => setV(e.target.value.replace(/\D/g, ''))} />
        {Number(v) !== value && v !== '' && <button type="button" className="rounded bg-[#0284C7] px-2 py-1 font-semibold text-white" onClick={() => onSave(Number(v))}>Set</button>}
      </div>
    </td>
  );
}
