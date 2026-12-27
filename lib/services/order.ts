import { randomBytes } from "node:crypto";
import { checkAllergens, getEffectiveAllergens } from "@/lib/guardrails/allergen";
import {
  HIGH_VALUE_THRESHOLD,
  checkBudgetLimit,
  isHighValueTotal,
} from "@/lib/guardrails/budget";
import { checkDiet } from "@/lib/guardrails/diet";
import { checkEtaLimit, checkRestaurantOpen } from "@/lib/guardrails/eta";
import { makeError } from "@/lib/guardrails/errors";
import { computeCartHash } from "@/lib/guardrails/sanitize";
import { buildCartView } from "./cart";
import {
  buildOrderTimeline,
  canCancelOrder,
  computeOrderStatus,
} from "./orderStatus";
import { toRestaurantSummary } from "./search";
import { drizzleStore, type CommerceStore } from "./store";
import type {
  CancelOrderResult,
  OrderPreviewResult,
  PlaceOrderInput,
  PlacedOrderResult,
  ServiceContext,
  ServiceOptions,
  TrackOrderResult,
} from "./types";

const CONFIRMATION_TTL_MS = 5 * 60 * 1000;

async function validateCartForCheckout(
  ctx: ServiceContext,
  store: CommerceStore,
  options: ServiceOptions
) {
  const cart = await store.getOrCreateCart(ctx.userId);
  const items = await store.getCartItems(cart.id);

  if (items.length === 0 || !cart.restaurantId) {
    throw makeError(
      "EMPTY_CART",
      "Your cart is empty.",
      "Add at least one safe dish to your cart before previewing or placing an order."
    );
  }

  const [restaurant, dishList] = await Promise.all([
    store.getRestaurantById(cart.restaurantId),
    store.getDishesByIds(items.map((i) => i.dishId)),
  ]);

  if (!restaurant) {
    throw makeError(
      "NOT_FOUND",
      `Restaurant "${cart.restaurantId}" was not found.`,
      "Clear your cart and pick an available restaurant."
    );
  }

  const openError = checkRestaurantOpen(restaurant, options);
  if (openError) throw openError;

  const dishMap = new Map(dishList.map((d) => [d.id, d]));
  const blockedAllergens = getEffectiveAllergens(
    ctx.profile.allergens,
    cart.extraAllergens
  );

  for (const item of items) {
    const dish = dishMap.get(item.dishId);
    if (!dish) {
      throw makeError(
        "NOT_FOUND",
        `Dish "${item.dishId}" is no longer available.`,
        "Remove it from your cart and pick another dish."
      );
    }
    const dietErr = checkDiet(dish, ctx.profile.diet);
    if (dietErr) throw dietErr;

    const allergenErr = checkAllergens(dish, blockedAllergens);
    if (allergenErr) throw allergenErr;
  }

  const view = buildCartView(ctx, cart, items, dishMap, restaurant);
  const budgetErr = checkBudgetLimit(view.total, cart.maxTotal);
  if (budgetErr) throw budgetErr;

  const etaMinutes = view.eta_minutes ?? 0;
  const etaErr = checkEtaLimit(etaMinutes, cart.maxEta);
  if (etaErr) throw etaErr;

  const cartHash = computeCartHash({
    restaurantId: restaurant.id,
    address: ctx.profile.address,
    items: view.items.map((i) => ({
      dishId: i.dish_id,
      name: i.name,
      price: i.price,
      qty: i.qty,
    })),
  });

  return { cart, restaurant, view, etaMinutes, cartHash };
}

export async function previewOrder(
  ctx: ServiceContext,
  store: CommerceStore = drizzleStore,
  options: ServiceOptions = {}
): Promise<OrderPreviewResult> {
  const now = options.now ?? new Date();
  const { restaurant, view, etaMinutes, cartHash } =
    await validateCartForCheckout(ctx, store, options);

  const requiresHighValue = isHighValueTotal(view.total);
  const warnings = [...view.warnings];
  if (requiresHighValue) {
    warnings.push(
      `High-value order: total ₹${view.total} exceeds ₹${HIGH_VALUE_THRESHOLD} and requires a second explicit confirmation.`
    );
  }

  const confirmationId = randomBytes(18).toString("base64url");
  const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);

  await store.createConfirmation({
    id: confirmationId,
    userId: ctx.userId,
    cartHash,
    total: view.total,
    expiresAt,
  });

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    restaurant: toRestaurantSummary(restaurant),
    items: view.items,
    total: view.total,
    address: ctx.profile.address,
    eta_minutes: etaMinutes,
    requires_high_value_confirmation: requiresHighValue,
    warnings,
  };
}

export async function placeOrder(
  ctx: ServiceContext,
  input: PlaceOrderInput,
  store: CommerceStore = drizzleStore,
  options: ServiceOptions = {}
): Promise<PlacedOrderResult> {
  const now = options.now ?? new Date();

  const confirmation = await store.getConfirmationById(input.confirmation_id);
  if (!confirmation || confirmation.userId !== ctx.userId) {
    throw makeError(
      "CONFIRMATION_INVALID",
      "Confirmation ID is invalid for this account.",
      "Call preview_order to get a fresh confirmation_id."
    );
  }

  if (confirmation.usedAt !== null) {
    throw makeError(
      "CONFIRMATION_INVALID",
      "This confirmation ID has already been used.",
      "Call preview_order if you want to place a new order."
    );
  }

  if (confirmation.expiresAt.getTime() <= now.getTime()) {
    throw makeError(
      "CONFIRMATION_EXPIRED",
      "This confirmation ID has expired (confirmations last 5 minutes).",
      "Call preview_order to generate a fresh confirmation_id."
    );
  }

  const { cart, restaurant, view, etaMinutes, cartHash } =
    await validateCartForCheckout(ctx, store, options);

  if (cartHash !== confirmation.cartHash) {
    throw makeError(
      "CART_CHANGED",
      "Your cart or delivery address changed after preview_order.",
      "Call preview_order again and confirm the updated summary."
    );
  }

  if (isHighValueTotal(view.total) && input.confirm_high_value !== true) {
    throw makeError(
      "HIGH_VALUE_UNCONFIRMED",
      `Order total ₹${view.total} exceeds ₹${HIGH_VALUE_THRESHOLD}.`,
      "Ask the user to explicitly confirm this high-value order, then retry with confirm_high_value: true."
    );
  }

  const orderItemsPayload = view.items.map((i) => ({
    dishId: i.dish_id,
    name: i.name,
    price: i.price,
    qty: i.qty,
  }));

  const created = await store.consumeConfirmationAndCreateOrder({
    confirmationId: input.confirmation_id,
    userId: ctx.userId,
    cartHash,
    restaurantId: restaurant.id,
    total: view.total,
    address: ctx.profile.address,
    etaMinutes,
    now,
    items: orderItemsPayload,
  });

  if (!created) {
    throw makeError(
      "CONFIRMATION_INVALID",
      "Confirmation could not be consumed (expired, changed, or already used).",
      "Call preview_order to generate a fresh confirmation_id."
    );
  }

  await store.clearCartAfterOrder(ctx.userId, cart.id);

  return {
    order_id: created.id,
    status: "PLACED",
    restaurant_id: created.restaurantId,
    total: created.total,
    eta_minutes: created.etaMinutes,
    address: created.address,
    placed_at: created.placedAt.toISOString(),
    items: orderItemsPayload.map((i) => ({
      dish_id: i.dishId,
      name: i.name,
      price: i.price,
      qty: i.qty,
    })),
  };
}

export async function trackOrder(
  ctx: ServiceContext,
  orderId: string,
  store: CommerceStore = drizzleStore,
  options: ServiceOptions = {}
): Promise<TrackOrderResult> {
  const order = await store.getOrderForUser(orderId, ctx.userId);
  if (!order) {
    throw makeError(
      "NOT_FOUND",
      `Order "${orderId}" was not found.`,
      "Check the order_id from place_order."
    );
  }

  const now = options.now ?? new Date();
  const [items, restaurant] = await Promise.all([
    store.getOrderItems(order.id),
    store.getRestaurantById(order.restaurantId),
  ]);

  const status = computeOrderStatus(order.placedAt, order.cancelledAt, now);

  return {
    order_id: order.id,
    status,
    cancelled: status === "CANCELLED",
    restaurant: restaurant ? toRestaurantSummary(restaurant) : null,
    items: items.map((i) => ({
      dish_id: i.dishId,
      name: i.name,
      price: i.price,
      qty: i.qty,
    })),
    total: order.total,
    address: order.address,
    eta_minutes: order.etaMinutes,
    placed_at: order.placedAt.toISOString(),
    cancelled_at: order.cancelledAt ? order.cancelledAt.toISOString() : null,
    timeline: buildOrderTimeline(order.placedAt, order.cancelledAt, now),
    can_cancel: canCancelOrder(status),
  };
}

export async function cancelOrder(
  ctx: ServiceContext,
  orderId: string,
  store: CommerceStore = drizzleStore,
  options: ServiceOptions = {}
): Promise<CancelOrderResult> {
  const order = await store.getOrderForUser(orderId, ctx.userId);
  if (!order) {
    throw makeError(
      "NOT_FOUND",
      `Order "${orderId}" was not found.`,
      "Check the order_id from place_order."
    );
  }

  const now = options.now ?? new Date();
  const status = computeOrderStatus(order.placedAt, order.cancelledAt, now);

  if (!canCancelOrder(status)) {
    throw makeError(
      "NOT_CANCELLABLE",
      `Order "${orderId}" is in status ${status} and can no longer be cancelled.`,
      "Orders can only be cancelled while PLACED or ACCEPTED (within 60 seconds)."
    );
  }

  const updated = await store.markOrderCancelled(order.id, ctx.userId, now);
  if (!updated || !updated.cancelledAt) {
    throw makeError(
      "NOT_CANCELLABLE",
      `Order "${orderId}" is already cancelled.`,
      "No further action is needed."
    );
  }

  return {
    order_id: updated.id,
    status: "CANCELLED",
    cancelled_at: updated.cancelledAt.toISOString(),
  };
}
