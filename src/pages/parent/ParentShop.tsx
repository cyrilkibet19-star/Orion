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
  variantsJson: Array<{ size: string; stockByBranch: Record<string, number> }>;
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
  swimmerId: number;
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
  itemsJson: CartLine[];
}

export default function ParentShop() {
  const [products, setProducts] = useState<Product[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [swimmers, setSwimmers] = useState<Swimmer[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [branchId, setBranchId] = useState<number>(1);
  const [selectedSizes, setSelectedSizes] = useState<Record<number, string>>({});
  const [selectedSwimmers, setSelectedSwimmers] = useState<Record<number, number>>({});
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
    // Only the first load picks the branch; a background refresh must not undo the parent's choice.
    if (ovRes.account?.branchId && !branchPicked.current) setBranchId(ovRes.account.branchId);
    branchPicked.current = true;
  }, []);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);
  useLiveRefresh(() => load().catch(() => {}));

  const activeBranch = branches.find((b) => b.id === branchId) ?? branches[0];

  const handleAddToCart = (prod: Product) => {
    setError(null);
    const size = selectedSizes[prod.id] ?? prod.variantsJson[0]?.size ?? '';
    const swimmerId = selectedSwimmers[prod.id] ?? swimmers[0]?.id;
    const swimmer = swimmers.find((s) => s.id === swimmerId);
    if (!swimmer) {
      setError('Add a swimmer in Onboarding before ordering kit.');
      return;
    }

    const variant = prod.variantsJson.find((v) => v.size === size);
    const stock = variant?.stockByBranch[activeBranch?.code ?? 'KAREN'] ?? 0;
    if (stock <= 0) {
      setError(`${prod.name} (${size}) is out of stock at ${activeBranch?.name}.`);
      return;
    }

    setCart((prev) => [
      ...prev,
      {
        productId: prod.id,
        productName: prod.name,
        size,
        swimmerId: swimmer.id,
        swimmerName: `${swimmer.firstName} ${swimmer.lastName}`,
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
          items: cart.map((c) => ({
            productId: c.productId,
            size: c.size,
            swimmerId: c.swimmerId,
            qty: c.qty,
          })),
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Checkout failed');
      setNotice(
        `Order ${d.order.orderNumber} confirmed! Invoice ${d.invoice.invoiceNumber} added to your Payments ledger and stock reserved.`,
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
            Orion Merchandise Shop
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Assign each item &amp; size to a specific swimmer. Stock reserves at your collection
            branch on confirmation.
          </p>
        </div>

        <select
          aria-label="Select collection branch"
          value={branchId}
          onChange={(e) => setBranchId(Number(e.target.value))}
          className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-[#0B1F3A]"
        >
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              Stock: {b.name}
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

      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 grid sm:grid-cols-2 gap-5">
          {products.map((prod) => {
            const curSize = selectedSizes[prod.id] ?? prod.variantsJson[0]?.size ?? '';
            const curVariant = prod.variantsJson.find((v) => v.size === curSize);
            const branchStock = curVariant?.stockByBranch[activeBranch?.code ?? 'KAREN'] ?? 0;

            return (
              <div
                key={prod.id}
                className="rounded-2xl border border-slate-200 bg-white overflow-hidden flex flex-col justify-between"
              >
                <div>
                  <ProductVisual imageUrl={prod.imageUrl} alt={prod.name} className="h-48 w-full" />
                  <div className="p-5">
                    <div className="text-xs text-slate-500">
                      {prod.category} · {branchStock} in stock at {activeBranch?.code}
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
                        className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                      >
                        {prod.variantsJson.map((v) => (
                          <option key={v.size} value={v.size}>
                            {v.size} ({v.stockByBranch[activeBranch?.code ?? 'KAREN'] ?? 0})
                          </option>
                        ))}
                      </select>

                      <select
                        value={selectedSwimmers[prod.id] ?? swimmers[0]?.id ?? ''}
                        onChange={(e) =>
                          setSelectedSwimmers((p) => ({ ...p, [prod.id]: Number(e.target.value) }))
                        }
                        className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                      >
                        {swimmers.map((s) => (
                          <option key={s.id} value={s.id}>
                            For: {s.firstName}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                <div className="px-5 pb-5">
                  <button
                    type="button"
                    disabled={branchStock <= 0}
                    onClick={() => handleAddToCart(prod)}
                    className="w-full rounded-xl bg-[#0B1F3A] py-2.5 text-xs font-semibold text-white hover:bg-slate-900 disabled:opacity-40"
                  >
                    Assign &amp; Add to Order
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Cart & Order History */}
        <div className="lg:col-span-4 space-y-5">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-[#0B1F3A] flex items-center gap-2">
                <ShoppingBag className="h-4 w-4 text-[#0284C7]" /> Current Order ({cart.length})
              </h2>
              <span className="font-mono-num text-sm font-bold text-[#0B1F3A]">
                KES {cartTotal.toLocaleString()}
              </span>
            </div>

            {cart.length === 0 ? (
              <p className="text-xs text-slate-500">
                Select a size and swimmer on any item to build your order.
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
                        {item.size} · Swimmer: <strong>{item.swimmerName}</strong>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCart((p) => p.filter((_, i) => i !== idx))}
                      className="text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}

                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleConfirmOrder}
                  className="w-full rounded-xl bg-[#0284C7] py-2.5 text-xs font-semibold text-white hover:bg-[#0369A1]"
                >
                  {submitting ? 'Reserving Stock...' : 'Confirm Order & Generate Invoice'}
                </button>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
            <h2 className="font-display text-base font-bold text-[#0B1F3A]">Your Kit Orders</h2>
            {orders.length === 0 ? (
              <p className="text-xs text-slate-500">No merchandise orders yet.</p>
            ) : (
              orders.map((ord) => (
                <div key={ord.id} className="rounded-xl border border-slate-200 p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between font-semibold text-[#0B1F3A]">
                    <span className="font-mono-num">{ord.orderNumber}</span>
                    <span className="font-mono-num">KES {ord.totalKes.toLocaleString()}</span>
                  </div>
                  <div className="text-slate-600">
                    Payment: <strong>{ord.paymentStatus}</strong> · Fulfilment:{' '}
                    <strong>{ord.fulfilmentStatus.replace(/_/g, ' ')}</strong>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
