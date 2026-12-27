"use client";

import { useEffect, useState } from "react";
import type {
  CartView,
  OrderPreviewResult,
  TrackOrderResult,
} from "@/lib/services/types";

export function CartOrderPanel({
  cart,
  preview,
  activeOrder,
  onOrderUpdated,
}: {
  cart: CartView | null;
  preview: OrderPreviewResult | null;
  activeOrder: TrackOrderResult | null;
  onOrderUpdated: (next: TrackOrderResult) => void;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [cancelling, setCancelling] = useState(false);

  // Tick every second while a preview countdown is active.
  useEffect(() => {
    if (!preview) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [preview]);

  // 5-second status polling while an active order is not terminal.
  useEffect(() => {
    if (
      !activeOrder ||
      activeOrder.status === "DELIVERED" ||
      activeOrder.status === "CANCELLED"
    ) {
      return;
    }

    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/orders/${activeOrder.order_id}`);
        if (res.ok) {
          const data = (await res.json()) as TrackOrderResult;
          onOrderUpdated(data);
        }
      } catch {
        // Silent retry on next poll tick.
      }
    }, 5000);

    return () => clearInterval(timer);
  }, [activeOrder, onOrderUpdated]);

  async function handleCancel() {
    if (!activeOrder) return;
    setCancelling(true);
    try {
      const res = await fetch(`/api/orders/${activeOrder.order_id}/cancel`, {
        method: "POST",
      });
      if (res.ok) {
        const trackRes = await fetch(`/api/orders/${activeOrder.order_id}`);
        if (trackRes.ok) {
          onOrderUpdated((await trackRes.json()) as TrackOrderResult);
        }
      }
    } finally {
      setCancelling(false);
    }
  }

  const remainingSec = preview
    ? Math.max(0, Math.floor((new Date(preview.expires_at).getTime() - nowMs) / 1000))
    : 0;
  const countdownText = `${Math.floor(remainingSec / 60)}:${String(
    remainingSec % 60
  ).padStart(2, "0")}`;

  return (
    <aside className="flex flex-col gap-4">
      <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-stone-900">Live Cart</h2>
          {cart?.eta_minutes != null && (
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
              ETA {cart.eta_minutes} min
            </span>
          )}
        </div>

        {!cart || cart.items.length === 0 ? (
          <p className="text-xs text-stone-500">Your cart is empty.</p>
        ) : (
          <div className="space-y-3">
            {cart.restaurant && (
              <div className="text-xs text-stone-600">
                <p className="font-semibold text-stone-900">{cart.restaurant.name}</p>
                <p>
                  {cart.restaurant.cuisine} · {cart.restaurant.open_hours}
                </p>
              </div>
            )}

            <ul className="divide-y divide-stone-100 text-xs">
              {cart.items.map((item) => (
                <li key={item.dish_id} className="flex items-center justify-between py-2">
                  <div>
                    <p className="font-medium text-stone-900">
                      {item.qty}× {item.name}
                    </p>
                    <p className="text-stone-500">
                      {item.veg_type} · spice {item.spice_level}/5
                    </p>
                  </div>
                  <span className="font-medium text-stone-900">₹{item.line_total}</span>
                </li>
              ))}
            </ul>

            <div className="flex items-center justify-between border-t border-stone-200 pt-2 text-sm font-semibold text-stone-900">
              <span>Total</span>
              <span>₹{cart.total}</span>
            </div>

            {(cart.constraints.max_total != null ||
              cart.constraints.max_eta != null ||
              cart.constraints.extra_allergens.length > 0) && (
              <div className="rounded-lg bg-stone-50 p-2 text-[11px] text-stone-600">
                <p className="font-medium text-stone-700">Active session rules</p>
                {cart.constraints.max_total != null && (
                  <p>Max total: ₹{cart.constraints.max_total}</p>
                )}
                {cart.constraints.max_eta != null && (
                  <p>Max ETA: {cart.constraints.max_eta} min</p>
                )}
                {cart.constraints.extra_allergens.length > 0 && (
                  <p>Extra allergens: {cart.constraints.extra_allergens.join(", ")}</p>
                )}
              </div>
            )}

            {cart.warnings.map((w, i) => (
              <p key={i} className="rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800">
                {w}
              </p>
            ))}
          </div>
        )}
      </section>

      {preview && (
        <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-amber-950">Preview Ready</h2>
            <span className="font-mono text-xs font-semibold text-amber-800">
              {remainingSec > 0 ? countdownText : "Expired"}
            </span>
          </div>
          <p className="mt-1 text-xs text-amber-900">
            ₹{preview.total} · ETA {preview.eta_minutes} min · {preview.address}
          </p>
          {preview.requires_high_value_confirmation && (
            <p className="mt-2 rounded bg-red-100 px-2 py-1 text-[11px] font-medium text-red-800">
              Above ₹2,000: requires a second explicit yes.
            </p>
          )}
          <p className="mt-2 text-[11px] text-amber-800">
            Reply <strong>yes</strong> / <strong>confirm</strong> / <strong>haan</strong> in chat
            to place.
          </p>
        </section>
      )}

      {activeOrder && (
        <section className="rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-stone-900">Order Status</h2>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                activeOrder.status === "CANCELLED"
                  ? "bg-red-100 text-red-700"
                  : activeOrder.status === "DELIVERED"
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-blue-100 text-blue-800"
              }`}
            >
              {activeOrder.status}
            </span>
          </div>

          <p className="text-xs text-stone-600">
            ₹{activeOrder.total} · ETA {activeOrder.eta_minutes} min
          </p>
          <p className="mt-0.5 font-mono text-[10px] text-stone-400">
            {activeOrder.order_id}
          </p>

          <ul className="mt-3 space-y-1 text-[11px]">
            {activeOrder.timeline.map((step) => (
              <li
                key={step.status}
                className={`flex items-center gap-2 ${
                  step.reached ? "font-medium text-emerald-700" : "text-stone-400"
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    step.reached ? "bg-emerald-600" : "bg-stone-300"
                  }`}
                />
                <span>{step.status}</span>
              </li>
            ))}
          </ul>

          {activeOrder.can_cancel && (
            <button
              type="button"
              disabled={cancelling}
              onClick={handleCancel}
              className="mt-3 w-full rounded-lg border border-red-300 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
            >
              {cancelling ? "Cancelling..." : "Cancel Order"}
            </button>
          )}
        </section>
      )}
    </aside>
  );
}
