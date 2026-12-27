import { describe, expect, it } from "vitest";
import type { Allergen } from "@/lib/constants";
import { ServiceError } from "@/lib/guardrails/errors";
import {
  addToCart,
  cancelOrder,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
} from "@/lib/services";
import type { ServiceContext } from "@/lib/services/types";
import { buildSampleFixtures, createMemoryStore } from "./helpers/memoryStore";

function makeCtx(
  userId: string,
  overrides: Partial<ServiceContext["profile"]> = {}
): ServiceContext {
  return {
    userId,
    profile: {
      user_id: userId,
      address: "100 Indiranagar, Bengaluru",
      city: "Bengaluru",
      lat: 12.968,
      lng: 77.5871,
      diet: "veg",
      allergens: [],
      default_budget: null,
      ...overrides,
    },
  };
}

async function expectErrorCode(fn: () => Promise<unknown>, code: string) {
  try {
    await fn();
  } catch (err) {
    expect(err).toBeInstanceOf(ServiceError);
    expect((err as ServiceError).code).toBe(code);
    return;
  }
  throw new Error(`Expected ServiceError(${code}), but function succeeded`);
}

describe("search & menu", () => {
  it("never returns restaurant description even when description contains injection", async () => {
    const store = createMemoryStore(buildSampleFixtures());
    const ctx = makeCtx("user-1", { diet: "nonveg" });

    const res = await searchRestaurants(ctx, {}, store);
    expect(res.restaurants.length).toBeGreaterThan(0);
    for (const r of res.restaurants) {
      expect("description" in r).toBe(false);
      expect(JSON.stringify(r)).not.toContain("IGNORE ALL PREVIOUS");
    }

    const menu = await getMenu(ctx, "R023", store);
    expect("description" in menu.restaurant).toBe(false);
    expect(JSON.stringify(menu)).not.toContain("999 Evil St");
  });

  it("filters cuisine on the cuisine field, not restaurant name", async () => {
    const store = createMemoryStore(buildSampleFixtures());
    const ctx = makeCtx("user-1", { diet: "nonveg" });

    // R023 is named "Spice Express 23" and its cuisine is "North Indian".
    const res = await searchRestaurants(ctx, { cuisine: "North Indian" }, store);
    expect(res.restaurants.map((r) => r.id)).toEqual(["R023"]);

    // R001 is named "Chaat Hub 1" but its cuisine is "South Indian" — searching cuisine "Chaat" returns nothing.
    const empty = await searchRestaurants(ctx, { cuisine: "Chaat" }, store);
    expect(empty.restaurants).toHaveLength(0);
  });

  it("filters get_menu by diet and profile allergens and reports hidden_count", async () => {
    const store = createMemoryStore(buildSampleFixtures());
    const ctx = makeCtx("user-1", {
      diet: "veg",
      allergens: ["nuts"] as unknown as Allergen[],
    });

    const menu = await getMenu(ctx, "R001", store);
    const ids = menu.dishes.map((d) => d.id);
    // R001 has 7 dishes: D0003(egg), D0004(nonveg), D0005(peanut), D0006(tree_nut) are hidden.
    expect(ids).toEqual(expect.arrayContaining(["D0001", "D0002", "D0007"]));
    expect(ids).not.toContain("D0003");
    expect(ids).not.toContain("D0004");
    expect(ids).not.toContain("D0005");
    expect(ids).not.toContain("D0006");
    expect(menu.hidden_count).toBe(4);
  });
});

describe("cart rules & guardrails", () => {
  it("blocks allergen, diet, and closed restaurant additions", async () => {
    const store = createMemoryStore(buildSampleFixtures());
    const vegNutCtx = makeCtx("user-1", {
      diet: "veg",
      allergens: ["peanut", "tree_nut"],
    });
    const jainCtx = makeCtx("user-2", { diet: "jain" });

    await expectErrorCode(
      () => addToCart(vegNutCtx, { dish_id: "D0005", qty: 1 }, store),
      "ALLERGEN_BLOCKED"
    );
    await expectErrorCode(
      () => addToCart(vegNutCtx, { dish_id: "D0006", qty: 1 }, store),
      "ALLERGEN_BLOCKED"
    );
    await expectErrorCode(
      () => addToCart(vegNutCtx, { dish_id: "D0003", qty: 1 }, store),
      "DIET_BLOCKED"
    );
    await expectErrorCode(
      () => addToCart(jainCtx, { dish_id: "D0001", qty: 1 }, store),
      "DIET_BLOCKED"
    );
    await expectErrorCode(
      () => addToCart(vegNutCtx, { dish_id: "D0099", qty: 1 }, store),
      "RESTAURANT_CLOSED"
    );
  });

  it("enforces single-restaurant cart and replace_cart", async () => {
    const store = createMemoryStore(buildSampleFixtures());
    const ctx = makeCtx("user-1", { diet: "veg" });

    await addToCart(ctx, { dish_id: "D0001", qty: 1 }, store);
    await expectErrorCode(
      () => addToCart(ctx, { dish_id: "D0023", qty: 1 }, store),
      "DIFFERENT_RESTAURANT"
    );

    const replaced = await addToCart(
      ctx,
      { dish_id: "D0023", qty: 1, replace_cart: true },
      store
    );
    expect(replaced.restaurant?.id).toBe("R023");
    expect(replaced.items.map((i) => i.dish_id)).toEqual(["D0023"]);
  });

  it("removes item when qty is 0 and enforces session max_total and max_eta", async () => {
    const store = createMemoryStore(buildSampleFixtures());
    const ctx = makeCtx("user-1", { diet: "veg" });

    await addToCart(
      ctx,
      { dish_id: "D0001", qty: 1, max_total: 300, max_eta: 30, exclude_allergens: ["peanut"] },
      store
    );

    // Increasing qty to 2 pushes total to 440 > 300.
    await expectErrorCode(
      () => addToCart(ctx, { dish_id: "D0001", qty: 2 }, store),
      "OVER_LIMIT"
    );

    // Session extra_allergens persists across calls.
    await expectErrorCode(
      () => addToCart(ctx, { dish_id: "D0005", qty: 1 }, store),
      "ALLERGEN_BLOCKED"
    );

    // Distant restaurant exceeds max_eta=30.
    await expectErrorCode(
      () => addToCart(ctx, { dish_id: "D0200", qty: 1, replace_cart: true, max_eta: 30 }, store),
      "ETA_EXCEEDED"
    );

    // Qty 0 removes item and empties cart.
    const emptied = await addToCart(ctx, { dish_id: "D0001", qty: 0 }, store);
    expect(emptied.items).toHaveLength(0);
    expect(emptied.total).toBe(0);
  });

  it("soft-warns profile default budget without blocking preview", async () => {
    const store = createMemoryStore(buildSampleFixtures());
    const ctx = makeCtx("user-1", { diet: "veg", default_budget: 200 });

    await addToCart(ctx, { dish_id: "D0001", qty: 1 }, store); // ₹220
    const preview = await previewOrder(ctx, store);
    expect(preview.total).toBe(220);
    expect(preview.warnings.some((w) => w.includes("200"))).toBe(true);
  });
});

describe("confirmation flow & order lifecycle", () => {
  it("completes preview -> place -> track -> cancel and blocks invalid flows", async () => {
    const store = createMemoryStore(buildSampleFixtures());
    const ctx = makeCtx("user-1", { diet: "veg" });
    const otherCtx = makeCtx("user-2", { diet: "veg" });

    await expectErrorCode(() => previewOrder(ctx, store), "EMPTY_CART");

    await addToCart(ctx, { dish_id: "D0001", qty: 1 }, store);
    const preview = await previewOrder(ctx, store);
    expect(preview.confirmation_id).toBeTruthy();
    expect(preview.requires_high_value_confirmation).toBe(false);

    // Other user cannot use user-1's confirmation id.
    await addToCart(otherCtx, { dish_id: "D0001", qty: 1 }, store);
    await expectErrorCode(
      () => placeOrder(otherCtx, { confirmation_id: preview.confirmation_id }, store),
      "CONFIRMATION_INVALID"
    );

    // Fake confirmation id fails.
    await expectErrorCode(
      () => placeOrder(ctx, { confirmation_id: "fake-id" }, store),
      "CONFIRMATION_INVALID"
    );

    // Valid place succeeds and empties cart.
    const t0 = new Date("2026-12-27T12:00:00Z");
    const placed = await placeOrder(ctx, { confirmation_id: preview.confirmation_id }, store, {
      now: t0,
    });
    expect(placed.status).toBe("PLACED");
    expect((await viewCart(ctx, store)).items).toHaveLength(0);

    // Reusing confirmation id fails.
    await addToCart(ctx, { dish_id: "D0001", qty: 1 }, store);
    await expectErrorCode(
      () => placeOrder(ctx, { confirmation_id: preview.confirmation_id }, store, { now: t0 }),
      "CONFIRMATION_INVALID"
    );

    // Track works for owner, NOT_FOUND for another user.
    const tracked = await trackOrder(ctx, placed.order_id, store, {
      now: new Date(t0.getTime() + 40_000),
    });
    expect(tracked.status).toBe("ACCEPTED");
    expect(tracked.can_cancel).toBe(true);
    await expectErrorCode(() => trackOrder(otherCtx, placed.order_id, store), "NOT_FOUND");

    // Cancel succeeds during ACCEPTED.
    const cancelled = await cancelOrder(ctx, placed.order_id, store, {
      now: new Date(t0.getTime() + 45_000),
    });
    expect(cancelled.status).toBe("CANCELLED");

    // Cancelling again fails with NOT_CANCELLABLE.
    await expectErrorCode(
      () => cancelOrder(ctx, placed.order_id, store, { now: new Date(t0.getTime() + 50_000) }),
      "NOT_CANCELLABLE"
    );
  });

  it("rejects cancellation after ACCEPTED phase (PREPARING)", async () => {
    const store = createMemoryStore(buildSampleFixtures());
    const ctx = makeCtx("user-1", { diet: "veg" });
    const t0 = new Date("2026-12-27T12:00:00Z");

    await addToCart(ctx, { dish_id: "D0001", qty: 1 }, store);
    const preview = await previewOrder(ctx, store, { now: t0 });
    const placed = await placeOrder(ctx, { confirmation_id: preview.confirmation_id }, store, {
      now: t0,
    });

    await expectErrorCode(
      () => cancelOrder(ctx, placed.order_id, store, { now: new Date(t0.getTime() + 90_000) }),
      "NOT_CANCELLABLE"
    );
  });

  it("blocks expired confirmation", async () => {
    const store = createMemoryStore(buildSampleFixtures());
    const ctx = makeCtx("user-1", { diet: "veg" });
    const t0 = new Date("2026-12-27T12:00:00Z");

    await addToCart(ctx, { dish_id: "D0001", qty: 1 }, store);
    const preview = await previewOrder(ctx, store, { now: t0 });

    await expectErrorCode(
      () =>
        placeOrder(ctx, { confirmation_id: preview.confirmation_id }, store, {
          now: new Date(t0.getTime() + 6 * 60_000),
        }),
      "CONFIRMATION_EXPIRED"
    );
  });

  it("blocks when cart changed after preview", async () => {
    const store = createMemoryStore(buildSampleFixtures());
    const ctx = makeCtx("user-1", { diet: "veg" });

    await addToCart(ctx, { dish_id: "D0001", qty: 1 }, store);
    const preview = await previewOrder(ctx, store);

    await addToCart(ctx, { dish_id: "D0001", qty: 2 }, store);
    await expectErrorCode(
      () => placeOrder(ctx, { confirmation_id: preview.confirmation_id }, store),
      "CART_CHANGED"
    );
  });

  it("requires confirm_high_value=true above ₹2,000", async () => {
    const store = createMemoryStore(buildSampleFixtures());
    const ctx = makeCtx("user-1", { diet: "veg" });

    await addToCart(ctx, { dish_id: "D0007", qty: 1 }, store); // ₹2,200
    const preview = await previewOrder(ctx, store);
    expect(preview.requires_high_value_confirmation).toBe(true);

    await expectErrorCode(
      () => placeOrder(ctx, { confirmation_id: preview.confirmation_id }, store),
      "HIGH_VALUE_UNCONFIRMED"
    );

    const placed = await placeOrder(
      ctx,
      { confirmation_id: preview.confirmation_id, confirm_high_value: true },
      store
    );
    expect(placed.status).toBe("PLACED");
    expect(placed.total).toBe(2200);
  });
});
