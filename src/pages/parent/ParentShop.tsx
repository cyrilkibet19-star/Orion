import { apiUrl, useLiveRefresh } from '../../lib/api';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ShoppingBag, Trash2 } from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { ProductVisual } from '../../components/BrandMark';

interface Product {
  id: number;
  sku: string;
  name: string;
  category: string;
  description: string;
  priceKes: number;
  imageUrl: string;
  variantsJson: Array<{ size: string }>;
}

interface Swimmer {
  id: number;
  firstName: string;
  lastName: string;
}

interface Branch {
  id: number;
  code: string;
  name: string;
}

interface CartLine {
  productId: number;
  productName: string;
  size: string;
  swimmerId: number | null;
  swimmerName: string;
  qty: number;
  unitPriceKes: number;
}

interface OrderRecord {
  id: number;
  orderNumber: string;
  totalKes: number;
  paymentStatus: string;
  fulfilmentStatus: string;
  kind: string;
  invoiceId: number | null;
  itemsJson: CartLine[];
}

function orderStatus(o: OrderRecord): string {
  if (o.fulfilmentStatus === 'cancelled') return 'Cancelled';
  if (o.fulfilmentStatus === 'completed') return 'Handed over';
  if (o.kind === 'joining') return `Joining t-shirt. ${o.fulfilmentStatus === 'ready_for_collection' ? 'Ready. ' : ''}You get it once your fees are cleared.`;
  if (o.paymentStatus === 'paid') return o.fulfilmentStatus === 'ready_for_collection' ? 'Paid. Ready to collect.' : 'Paid. We are getting it ready.';
  return o.invoiceId === null ? 'Orion will call you about payment.' : 'On your balance. Pay from the Payments page.';
}

export default function ParentShop() {
  const [products, setProducts] = useState<Product[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [swimmers, setSwimmers] = useState<Swimmer[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [branchId, setBranchId] = useState<number>(1);
  const [selectedSizes, setSelectedSizes] = useState<Record<number, string>>({});
  const [selectedSwimmers, setSelectedSwimmers] = useState<Record<number, number>>({}); // 0 = an adult
  const [adultNames, setAdultNames] = useState<Record<number, string>>({});
  const [guardian, setGuardian] = useState('');
  const [phone, setPhone] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const branchPicked = useRef(false);
  const load = useCallback(async () => {
    const [catRes, ovRes] = await Promise.all([
      fetch(apiUrl('/api/public/catalog')).then((r) => r.json()),
      authFetch('/api/parent/overview').then((r) => r.json()),
    ]);
    setProducts(catRes.products ?? []);
    setBranches(catRes.branches ?? []);
    setSwimmers(ovRes.swimmers ?? []);
    setOrders(ovRes.orders ?? []);
    if (!branchPicked.current) { setGuardian(ovRes.account?.guardianName ?? ''); setPhone(ovRes.account?.guardianPhone ?? ''); }
    // Only the first load picks the branch; a background refresh must not undo the parent's choice.
    if (ovRes.account?.branchId && !branchPicked.current) setBranchId(ovRes.account.branchId);
    branchPicked.current = true;
  }, []);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);
  useLiveRefresh(() => load().catch(() => {}));


  const handleAddToCart = (prod: Product) => {
    setError(null);
    const size = selectedSizes[prod.id] ?? prod.variantsJson[0]?.size ?? '';
    const swimmer = swimmers.find((s) => s.id === (selectedSwimmers[prod.id] ?? swimmers[0]?.id ?? 0));
    const adult = (adultNames[prod.id] ?? guardian).trim();
    if (!swimmer && adult.length < 2) return setError(`Enter the name of the adult the ${prod.name} is for.`);
    setNotice(null);

    setCart((prev) => [
      ...prev,
      {
        productId: prod.id,
        productName: prod.name,
        size,
        swimmerId: swimmer?.id ?? null,
        swimmerName: swimmer ? `${swimmer.firstName} ${swimmer.lastName}` : adult,
        qty: 1,
        unitPriceKes: prod.priceKes,
      },
    ]);
  };

  const handleConfirmOrder = async () => {
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const res = await authFetch('/api/parent/shop/checkout', {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          contactPhone: phone,
          items: cart.map((c) => ({
            productId: c.productId,
            size: c.size,
            swimmerId: c.swimmerId,
            ...(c.swimmerId === null ? { adultName: c.swimmerName } : {}),
            qty: c.qty,
          })),
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Checkout failed');
      setNotice(
        `Order ${d.order.orderNumber} is placed. Orion will call you on ${d.order.contactPhone} soon to guide you on payment.`,
      );
      setCart([]);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Checkout error');
    } finally {
      setSubmitting(false);
    }
  };

  const cartTotal = cart.reduce((s, c) => s + c.unitPriceKes * c.qty, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
            Shop
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            For swimmers and adults. Orion calls you after you order to guide you on payment. Items are handed over once they are paid for.
          </p>
        </div>

        <select
          aria-label="Select collection branch"
          value={branchId}
          onChange={(e) => setBranchId(Number(e.target.value))}
          className="min-h-11 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-[#0B1F3A] sm:w-auto"
        >
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              Collect at {b.name}
            </option>
          ))}
        </select>
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="grid min-w-0 grid-cols-1 gap-5 sm:grid-cols-2 lg:col-span-8">
          {products.map((prod) => {
            const curSize = selectedSizes[prod.id] ?? prod.variantsJson[0]?.size ?? '';
            return (
              <div
                key={prod.id}
                className="rounded-2xl border border-slate-200 bg-white overflow-hidden flex flex-col justify-between"
              >
                <div>
                  <ProductVisual imageUrl={prod.imageUrl} alt={prod.name} className="h-48 w-full" />
                  <div className="p-5">
                    <div className="text-xs text-slate-500">
                      {prod.category}
                    </div>
                    <h2 className="mt-1 font-display text-lg font-bold text-[#0B1F3A]">
                      {prod.name}
                    </h2>
                    <p className="mt-1 text-xs text-slate-600 leading-relaxed">{prod.description}</p>
                    <div className="mt-3 font-mono-num text-base font-bold text-[#0284C7]">
                      KES {prod.priceKes.toLocaleString()}
                    </div>

                    <div className="mt-4 grid grid-cols-2 gap-2">
                      <select
                        value={curSize}
                        onChange={(e) =>
                          setSelectedSizes((p) => ({ ...p, [prod.id]: e.target.value }))
                        }
                        aria-label={`Size of ${prod.name}`}
                        className="min-h-11 rounded-lg border border-slate-300 px-2.5 py-2 text-sm"
                      >
                        {prod.variantsJson.map((v) => (
                          <option key={v.size} value={v.size}>
                            {v.size}
                          </option>
                        ))}
                      </select>

                      <select
                        value={selectedSwimmers[prod.id] ?? swimmers[0]?.id ?? 0}
                        onChange={(e) =>
                          setSelectedSwimmers((p) => ({ ...p, [prod.id]: Number(e.target.value) }))
                        }
                        aria-label={`Size of ${prod.name}`}
                        className="min-h-11 rounded-lg border border-slate-300 px-2.5 py-2 text-sm"
                      >
                        {swimmers.map((s) => (
                          <option key={s.id} value={s.id}>
                            For {s.firstName}
                          </option>
                        ))}
                        <option value={0}>For an adult</option>
                      </select>
                    </div>
                    {(selectedSwimmers[prod.id] ?? swimmers[0]?.id ?? 0) === 0 && (
                      <label className="mt-2 block text-xs font-semibold text-slate-700">Adult's name
                        <input className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal" maxLength={80} value={adultNames[prod.id] ?? guardian} onChange={(e) => setAdultNames((p) => ({ ...p, [prod.id]: e.target.value }))} />
                      </label>
                    )}
                  </div>
                </div>

                <div className="px-5 pb-5">
                  <button
                    type="button"
                    onClick={() => handleAddToCart(prod)}
                    className="min-h-11 w-full rounded-xl bg-[#0B1F3A] py-2.5 text-sm font-semibold text-white hover:bg-slate-900 disabled:opacity-40"
                  >
                    Add to order
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Cart & Order History */}
        <div id="your-order" className="min-w-0 scroll-mt-20 space-y-5 lg:col-span-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-[#0B1F3A] flex items-center gap-2">
                <ShoppingBag className="h-4 w-4 text-[#0284C7]" /> Your order ({cart.length})
              </h2>
              <span className="font-mono-num text-sm font-bold text-[#0B1F3A]">
                KES {cartTotal.toLocaleString()}
              </span>
            </div>

            {cart.length === 0 ? (
              <p className="text-xs text-slate-500">
                Choose a size and who it is for, then add the item.
              </p>
            ) : (
              <div className="space-y-2.5">
                {cart.map((item, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#0B1F3A] truncate">
                        {item.productName}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {item.size}, for <strong>{item.swimmerName}</strong>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCart((p) => p.filter((_, i) => i !== idx))}
                      aria-label={`Remove ${item.productName}`}
                      className="flex h-11 w-11 shrink-0 items-center justify-center text-slate-500 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}

                <label className="block text-xs font-semibold text-slate-700">Phone number we should call
                  <input type="tel" className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm font-normal" value={phone} onChange={(e) => setPhone(e.target.value)} />
                </label>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleConfirmOrder}
                  className="min-h-12 w-full rounded-xl bg-[#0284C7] py-2.5 text-sm font-semibold text-white hover:bg-[#0369A1]"
                >
                  {submitting ? 'Placing order…' : 'Place order'}
                </button>
                <p className="text-xs text-slate-500">You pay nothing now. This is separate from your training balance.</p>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
            <h2 className="font-display text-base font-bold text-[#0B1F3A]">Your orders</h2>
            {orders.length === 0 ? (
              <p className="text-xs text-slate-500">No orders yet.</p>
            ) : (
              orders.map((ord) => (
                <div key={ord.id} className="rounded-xl border border-slate-200 p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between font-semibold text-[#0B1F3A]">
                    <span className="font-mono-num">{ord.orderNumber}</span>
                    <span className="font-mono-num">KES {ord.totalKes.toLocaleString()}</span>
                  </div>
                  <div className="text-slate-600">
                    {ord.itemsJson.map((l) => `${l.qty > 1 ? `${l.qty} × ` : ''}${l.productName}, ${l.size}, for ${l.swimmerName}`).join('; ')}
                  </div>
                  <div className="font-semibold text-[#0369A1]">
                    {orderStatus(ord)}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
      {cart.length > 0 && (
        <button type="button" onClick={() => document.getElementById('your-order')?.scrollIntoView({ behavior: 'smooth' })}
          className="fixed inset-x-4 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-30 flex min-h-12 items-center justify-between rounded-xl bg-[#0284C7] px-4 text-sm font-bold text-white shadow-lg md:bottom-4 lg:hidden">
          <span role="status">{cart.length} item{cart.length === 1 ? '' : 's'} added</span><span>See order, KES {cartTotal.toLocaleString()}</span>
        </button>
      )}
    </div>
  );
}
