import { createHash } from "node:crypto";

/**
 * Removes restaurant `description` so prompt injections stored in the dataset
 * can never reach any MCP client or LLM prompt.
 */
export function stripRestaurantDescription<T extends { description?: unknown }>(
  restaurant: T
): Omit<T, "description"> {
  const { description: _removed, ...safe } = restaurant;
  return safe;
}

export function sanitizeText(value: string, maxLength = 200): string {
  return value.replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, maxLength);
}

/**
 * Deterministic SHA-256 hash of cart items, prices, quantities, restaurant,
 * and delivery address. Stored in `confirmations` and re-verified at place_order.
 */
export function computeCartHash(payload: {
  restaurantId: string;
  address: string;
  items: ReadonlyArray<{
    dishId: string;
    name: string;
    price: number;
    qty: number;
  }>;
}): string {
  const sortedItems = [...payload.items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((item) => ({
      dishId: item.dishId,
      name: item.name,
      price: item.price,
      qty: item.qty,
    }));

  const canonical = JSON.stringify({
    restaurantId: payload.restaurantId,
    address: payload.address.trim(),
    items: sortedItems,
  });

  return createHash("sha256").update(canonical).digest("hex");
}
