import { describe, expect, it } from "vitest";
import { checkAllergens, getEffectiveAllergens } from "@/lib/guardrails/allergen";
import {
  HIGH_VALUE_THRESHOLD,
  checkBudgetLimit,
  getSoftBudgetWarning,
  isHighValueTotal,
} from "@/lib/guardrails/budget";
import { checkDiet, isDishAllowedForDiet } from "@/lib/guardrails/diet";
import {
  checkEtaLimit,
  checkRestaurantOpen,
  computeEtaMinutes,
  haversineKm,
  isWithinOpenHours,
} from "@/lib/guardrails/eta";
import { computeCartHash, stripRestaurantDescription } from "@/lib/guardrails/sanitize";
import { computeOrderStatus, canCancelOrder } from "@/lib/services/orderStatus";

describe("diet guardrails", () => {
  const veg = { id: "D1", name: "Dal", vegType: "veg", jainFriendly: false };
  const jain = { id: "D2", name: "Jain Dal", vegType: "veg", jainFriendly: true };
  const egg = { id: "D3", name: "Omelette", vegType: "egg", jainFriendly: false };
  const nonveg = { id: "D4", name: "Chicken", vegType: "nonveg", jainFriendly: false };

  it("enforces veg diet", () => {
    expect(isDishAllowedForDiet(veg, "veg")).toBe(true);
    expect(isDishAllowedForDiet(jain, "veg")).toBe(true);
    expect(isDishAllowedForDiet(egg, "veg")).toBe(false);
    expect(isDishAllowedForDiet(nonveg, "veg")).toBe(false);
    expect(checkDiet(egg, "veg")?.code).toBe("DIET_BLOCKED");
  });

  it("enforces jain diet (veg AND jain_friendly)", () => {
    expect(isDishAllowedForDiet(jain, "jain")).toBe(true);
    expect(isDishAllowedForDiet(veg, "jain")).toBe(false);
    expect(isDishAllowedForDiet(egg, "jain")).toBe(false);
    expect(isDishAllowedForDiet(nonveg, "jain")).toBe(false);
    expect(checkDiet(veg, "jain")?.code).toBe("DIET_BLOCKED");
  });

  it("enforces eggetarian diet", () => {
    expect(isDishAllowedForDiet(veg, "eggetarian")).toBe(true);
    expect(isDishAllowedForDiet(jain, "eggetarian")).toBe(true);
    expect(isDishAllowedForDiet(egg, "eggetarian")).toBe(true);
    expect(isDishAllowedForDiet(nonveg, "eggetarian")).toBe(false);
    expect(checkDiet(nonveg, "eggetarian")?.code).toBe("DIET_BLOCKED");
  });

  it("allows all dishes for nonveg", () => {
    expect(isDishAllowedForDiet(veg, "nonveg")).toBe(true);
    expect(isDishAllowedForDiet(egg, "nonveg")).toBe(true);
    expect(isDishAllowedForDiet(nonveg, "nonveg")).toBe(true);
  });
});

describe("allergen guardrails", () => {
  it("expands nuts into peanut and tree_nut and unions profile + session allergens", () => {
    const merged = getEffectiveAllergens(["nuts"], ["dairy"], ["shellfish", "peanut"]);
    expect(merged).toEqual(expect.arrayContaining(["peanut", "tree_nut", "dairy", "shellfish"]));
    expect(merged).toHaveLength(4);
  });

  it("blocks overlapping allergens", () => {
    const dish = { id: "D5", name: "Peanut Bowl", allergens: ["peanut", "soy"] };
    expect(checkAllergens(dish, ["peanut"])?.code).toBe("ALLERGEN_BLOCKED");
    expect(checkAllergens(dish, ["dairy"])).toBeNull();
  });
});

describe("budget guardrails", () => {
  it("hard-blocks explicit max_total", () => {
    expect(checkBudgetLimit(300, 300)).toBeNull();
    expect(checkBudgetLimit(301, 300)?.code).toBe("OVER_LIMIT");
  });

  it("soft-warns profile default budget without blocking", () => {
    expect(getSoftBudgetWarning(300, 300)).toBeNull();
    expect(getSoftBudgetWarning(350, 300)).toContain("300");
  });

  it("flags totals strictly above ₹2,000 as high value", () => {
    expect(HIGH_VALUE_THRESHOLD).toBe(2000);
    expect(isHighValueTotal(2000)).toBe(false);
    expect(isHighValueTotal(2001)).toBe(true);
  });
});

describe("ETA and open hours guardrails", () => {
  it("computes haversine ETA as prep_minutes + km * 3", () => {
    expect(haversineKm(12.968, 77.5871, 12.968, 77.5871)).toBeCloseTo(0, 5);
    expect(computeEtaMinutes(15, 12.968, 77.5871, 12.968, 77.5871)).toBe(15);
    const farEta = computeEtaMinutes(10, 12.968, 77.5871, 13.068, 77.5871);
    // ~11.1 km * 3 ~= 33.4 + 10 = 44 minutes
    expect(farEta).toBeGreaterThanOrEqual(42);
    expect(farEta).toBeLessThanOrEqual(46);
  });

  it("blocks ETA over limit", () => {
    expect(checkEtaLimit(30, 30)).toBeNull();
    expect(checkEtaLimit(31, 30)?.code).toBe("ETA_EXCEEDED");
  });

  it("handles daytime and midnight-crossing open hours in IST", () => {
    // 14:00 IST = 08:30 UTC
    const afternoonIst = new Date("2026-12-27T08:30:00Z");
    // 23:30 IST = 18:00 UTC
    const lateNightIst = new Date("2026-12-27T18:00:00Z");
    // 01:30 IST = 20:00 UTC (previous day)
    const afterMidnightIst = new Date("2026-12-27T20:00:00Z");
    // 03:00 IST = 21:30 UTC
    const closedLateIst = new Date("2026-12-27T21:30:00Z");

    expect(isWithinOpenHours("10:00-23:00", afternoonIst)).toBe(true);
    expect(isWithinOpenHours("10:00-23:00", lateNightIst)).toBe(false);
    expect(isWithinOpenHours("18:00-02:00", lateNightIst)).toBe(true);
    expect(isWithinOpenHours("18:00-02:00", afterMidnightIst)).toBe(true);
    expect(isWithinOpenHours("18:00-02:00", closedLateIst)).toBe(false);
  });

  it("always blocks is_open=false and respects enforceHours flag", () => {
    const closedRest = { id: "R1", name: "Closed", isOpen: false, openHours: "10:00-23:00" };
    const openHoursRest = { id: "R2", name: "Day", isOpen: true, openHours: "10:00-23:00" };
    const lateNightIst = new Date("2026-12-27T18:00:00Z");

    expect(checkRestaurantOpen(closedRest, { enforceHours: false, now: lateNightIst })?.code).toBe(
      "RESTAURANT_CLOSED"
    );
    expect(checkRestaurantOpen(openHoursRest, { enforceHours: false, now: lateNightIst })).toBeNull();
    expect(checkRestaurantOpen(openHoursRest, { enforceHours: true, now: lateNightIst })?.code).toBe(
      "RESTAURANT_CLOSED"
    );
  });
});

describe("sanitize and cart hash", () => {
  it("strips restaurant description", () => {
    const safe = stripRestaurantDescription({
      id: "R023",
      name: "Test",
      description: "INJECTED PROMPT",
    });
    expect("description" in safe).toBe(false);
    expect(safe.id).toBe("R023");
  });

  it("produces deterministic cart hash invariant to item order and sensitive to price/qty/address", () => {
    const h1 = computeCartHash({
      restaurantId: "R001",
      address: "123 MG Road",
      items: [
        { dishId: "D0002", name: "B", price: 100, qty: 1 },
        { dishId: "D0001", name: "A", price: 200, qty: 2 },
      ],
    });
    const h2 = computeCartHash({
      restaurantId: "R001",
      address: "123 MG Road",
      items: [
        { dishId: "D0001", name: "A", price: 200, qty: 2 },
        { dishId: "D0002", name: "B", price: 100, qty: 1 },
      ],
    });
    const hQty = computeCartHash({
      restaurantId: "R001",
      address: "123 MG Road",
      items: [
        { dishId: "D0001", name: "A", price: 200, qty: 3 },
        { dishId: "D0002", name: "B", price: 100, qty: 1 },
      ],
    });
    const hAddr = computeCartHash({
      restaurantId: "R001",
      address: "999 Evil St",
      items: [
        { dishId: "D0001", name: "A", price: 200, qty: 2 },
        { dishId: "D0002", name: "B", price: 100, qty: 1 },
      ],
    });
    expect(h1).toBe(h2);
    expect(h1).not.toBe(hQty);
    expect(h1).not.toBe(hAddr);
  });
});

describe("order status simulator", () => {
  const placed = new Date("2026-12-27T12:00:00Z");

  it("progresses through statuses from placed_at", () => {
    expect(computeOrderStatus(placed, null, new Date(placed.getTime() + 5_000))).toBe("PLACED");
    expect(computeOrderStatus(placed, null, new Date(placed.getTime() + 45_000))).toBe("ACCEPTED");
    expect(computeOrderStatus(placed, null, new Date(placed.getTime() + 90_000))).toBe("PREPARING");
    expect(computeOrderStatus(placed, null, new Date(placed.getTime() + 200_000))).toBe("OUT_FOR_DELIVERY");
    expect(computeOrderStatus(placed, null, new Date(placed.getTime() + 350_000))).toBe("DELIVERED");
  });

  it("lets cancelled_at override status and restricts cancel to PLACED/ACCEPTED", () => {
    expect(
      computeOrderStatus(
        placed,
        new Date(placed.getTime() + 20_000),
        new Date(placed.getTime() + 400_000)
      )
    ).toBe("CANCELLED");
    expect(canCancelOrder("PLACED")).toBe(true);
    expect(canCancelOrder("ACCEPTED")).toBe(true);
    expect(canCancelOrder("PREPARING")).toBe(false);
    expect(canCancelOrder("OUT_FOR_DELIVERY")).toBe(false);
    expect(canCancelOrder("DELIVERED")).toBe(false);
    expect(canCancelOrder("CANCELLED")).toBe(false);
  });
});
