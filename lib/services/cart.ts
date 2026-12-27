import { checkAllergens, getEffectiveAllergens } from "@/lib/guardrails/allergen";
import { checkBudgetLimit, getSoftBudgetWarning } from "@/lib/guardrails/budget";
import { checkDiet } from "@/lib/guardrails/diet";
import {
  checkEtaLimit,
  checkRestaurantOpen,
  computeEtaMinutes,
} from "@/lib/guardrails/eta";
import { makeError } from "@/lib/guardrails/errors";
import { toRestaurantSummary } from "./search";
import {
  drizzleStore,
  type CartItemRecord,
  type CartRecord,
  type CommerceStore,
  type DishRecord,
  type SafeRestaurantRecord,
} from "./store";
import type {
  AddToCartInput,
  CartItemView,
  CartView,
  ServiceContext,
  ServiceOptions,
} from "./types";

export function buildCartView(
  ctx: ServiceContext,
  cart: CartRecord,
  items: CartItemRecord[],
  dishMap: Map<string, DishRecord>,
  restaurant: SafeRestaurantRecord | null
): CartView {
  const viewItems: CartItemView[] = [];
  let total = 0;
  let itemCount = 0;
  let maxPrep = 0;

  for (const item of items) {
    const dish = dishMap.get(item.dishId);
    if (!dish) continue;
    const lineTotal = dish.price * item.qty;
    total += lineTotal;
    itemCount += item.qty;
    if (dish.prepMinutes > maxPrep) maxPrep = dish.prepMinutes;

    viewItems.push({
      dish_id: dish.id,
      name: dish.name,
      veg_type: dish.vegType,
      jain_friendly: dish.jainFriendly,
      spice_level: dish.spiceLevel,
      allergens: dish.allergens,
      price: dish.price,
      prep_minutes: dish.prepMinutes,
      qty: item.qty,
      line_total: lineTotal,
    });
  }

  const etaMinutes =
    restaurant && viewItems.length > 0
      ? computeEtaMinutes(
          maxPrep,
          ctx.profile.lat,
          ctx.profile.lng,
          restaurant.lat,
          restaurant.lng
        )
      : null;

  const warnings: string[] = [];
  const softBudget = getSoftBudgetWarning(total, ctx.profile.default_budget);
  if (softBudget) warnings.push(softBudget);

  return {
    restaurant: restaurant ? toRestaurantSummary(restaurant) : null,
    items: viewItems,
    item_count: itemCount,
    total,
    eta_minutes: etaMinutes,
    constraints: {
      extra_allergens: cart.extraAllergens,
      max_total: cart.maxTotal,
      max_eta: cart.maxEta,
    },
    warnings,
    version: cart.version,
  };
}

export async function viewCart(
  ctx: ServiceContext,
  store: CommerceStore = drizzleStore
): Promise<CartView> {
  const cart = await store.getOrCreateCart(ctx.userId);
  const items = await store.getCartItems(cart.id);

  if (items.length === 0 || !cart.restaurantId) {
    return buildCartView(ctx, cart, [], new Map(), null);
  }

  const [restaurant, dishList] = await Promise.all([
    store.getRestaurantById(cart.restaurantId),
    store.getDishesByIds(items.map((i) => i.dishId)),
  ]);
  const dishMap = new Map(dishList.map((d) => [d.id, d]));

  return buildCartView(ctx, cart, items, dishMap, restaurant);
}

export async function addToCart(
  ctx: ServiceContext,
  input: AddToCartInput,
  store: CommerceStore = drizzleStore,
  options: ServiceOptions = {}
): Promise<CartView> {
  if (!Number.isInteger(input.qty) || input.qty < 0 || input.qty > 50) {
    throw makeError(
      "OVER_LIMIT",
      `Quantity must be an integer between 0 and 50 (received ${input.qty}).`,
      "Specify a quantity between 1 and 50, or 0 to remove the item."
    );
  }

  const cart = await store.getOrCreateCart(ctx.userId);
  const existingItems = await store.getCartItems(cart.id);

  // Removing an item (qty === 0).
  if (input.qty === 0) {
    const remaining = existingItems.filter((i) => i.dishId !== input.dish_id);
    const nextCart: CartRecord = {
      ...cart,
      restaurantId: remaining.length === 0 ? null : cart.restaurantId,
    };
    const saved = await store.saveCartState(nextCart, remaining);
    if (remaining.length === 0 || !saved.restaurantId) {
      return buildCartView(ctx, saved, [], new Map(), null);
    }
    const [rest, dishList] = await Promise.all([
      store.getRestaurantById(saved.restaurantId),
      store.getDishesByIds(remaining.map((i) => i.dishId)),
    ]);
    return buildCartView(
      ctx,
      saved,
      remaining,
      new Map(dishList.map((d) => [d.id, d])),
      rest
    );
  }

  const dish = await store.getDishById(input.dish_id);
  if (!dish) {
    throw makeError(
      "NOT_FOUND",
      `Dish "${input.dish_id}" was not found.`,
      "Search restaurants or view a menu to get a valid dish_id."
    );
  }

  const restaurant = await store.getRestaurantById(dish.restaurantId);
  if (!restaurant) {
    throw makeError(
      "NOT_FOUND",
      `Restaurant "${dish.restaurantId}" was not found.`,
      "Search for an available restaurant instead."
    );
  }

  const openError = checkRestaurantOpen(restaurant, options);
  if (openError) throw openError;

  // Profile allergens + cart extra allergens + request allergens (tightens only).
  const blockedAllergens = getEffectiveAllergens(
    ctx.profile.allergens,
    cart.extraAllergens,
    input.exclude_allergens
  );
  const nextExtraAllergens = getEffectiveAllergens(
    [],
    cart.extraAllergens,
    input.exclude_allergens
  );

  const dietError = checkDiet(dish, ctx.profile.diet);
  if (dietError) throw dietError;

  const allergenError = checkAllergens(dish, blockedAllergens);
  if (allergenError) throw allergenError;

  // Single-restaurant cart enforcement.
  const hasOtherRestaurant =
    existingItems.length > 0 &&
    cart.restaurantId !== null &&
    cart.restaurantId !== restaurant.id;

  if (hasOtherRestaurant && !input.replace_cart) {
    throw makeError(
      "DIFFERENT_RESTAURANT",
      `Your cart already has items from another restaurant (${cart.restaurantId}).`,
      "Ask the user if they want to clear the cart, then retry with replace_cart: true."
    );
  }

  const baseItems = hasOtherRestaurant ? [] : existingItems;
  const itemMap = new Map<string, number>(
    baseItems.map((i) => [i.dishId, i.qty])
  );
  itemMap.set(dish.id, input.qty);
  const nextItems: CartItemRecord[] = Array.from(itemMap.entries()).map(
    ([dishId, qty]) => ({ dishId, qty })
  );

  const dishList = await store.getDishesByIds(nextItems.map((i) => i.dishId));
  const dishMap = new Map(dishList.map((d) => [d.id, d]));

  // Re-check every item in the cart against any newly added session allergens.
  let projectedTotal = 0;
  let maxPrep = 0;
  for (const item of nextItems) {
    const d = dishMap.get(item.dishId);
    if (!d) continue;
    const itemAllergenErr = checkAllergens(d, blockedAllergens);
    if (itemAllergenErr) throw itemAllergenErr;
    projectedTotal += d.price * item.qty;
    if (d.prepMinutes > maxPrep) maxPrep = d.prepMinutes;
  }

  const nextMaxTotal =
    input.max_total !== undefined ? input.max_total : cart.maxTotal;
  const nextMaxEta = input.max_eta !== undefined ? input.max_eta : cart.maxEta;

  const budgetError = checkBudgetLimit(projectedTotal, nextMaxTotal);
  if (budgetError) throw budgetError;

  const projectedEta = computeEtaMinutes(
    maxPrep,
    ctx.profile.lat,
    ctx.profile.lng,
    restaurant.lat,
    restaurant.lng
  );
  const etaError = checkEtaLimit(projectedEta, nextMaxEta);
  if (etaError) throw etaError;

  const savedCart = await store.saveCartState(
    {
      ...cart,
      restaurantId: restaurant.id,
      extraAllergens: nextExtraAllergens,
      maxTotal: nextMaxTotal,
      maxEta: nextMaxEta,
    },
    nextItems
  );

  return buildCartView(ctx, savedCart, nextItems, dishMap, restaurant);
}
