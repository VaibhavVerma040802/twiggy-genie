import {
  findAllergenOverlap,
  getEffectiveAllergens,
} from "@/lib/guardrails/allergen";
import { isDishAllowedForDiet } from "@/lib/guardrails/diet";
import {
  computeEtaMinutes,
  isWithinOpenHours,
  shouldEnforceHours,
} from "@/lib/guardrails/eta";
import { makeError } from "@/lib/guardrails/errors";
import {
  drizzleStore,
  type CommerceStore,
  type DishRecord,
  type SafeRestaurantRecord,
} from "./store";
import type {
  MenuResult,
  SafeDish,
  SafeRestaurantSummary,
  SearchInput,
  SearchRestaurantResult,
  SearchResult,
  ServiceContext,
  ServiceOptions,
} from "./types";

export function toRestaurantSummary(
  r: SafeRestaurantRecord
): SafeRestaurantSummary {
  return {
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    rating: r.rating,
    open_hours: r.openHours,
    is_open: r.isOpen,
    price_band: r.priceBand,
  };
}

export function toSafeDish(dish: DishRecord, etaMinutes: number): SafeDish {
  return {
    id: dish.id,
    restaurant_id: dish.restaurantId,
    name: dish.name,
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel,
    allergens: dish.allergens,
    price: dish.price,
    prep_minutes: dish.prepMinutes,
    eta_minutes: etaMinutes,
    rating: dish.rating,
  };
}

export async function searchRestaurants(
  ctx: ServiceContext,
  input: SearchInput,
  store: CommerceStore = drizzleStore,
  options: ServiceOptions = {}
): Promise<SearchResult> {
  const cart = await store.getOrCreateCart(ctx.userId);
  const blockedAllergens = getEffectiveAllergens(
    ctx.profile.allergens,
    cart.extraAllergens,
    input.exclude_allergens
  );

  const enforceHours = options.enforceHours ?? shouldEnforceHours();
  const limit = Math.min(Math.max(input.limit ?? 10, 1), 25);
  const cuisineFilter = input.cuisine?.trim().toLowerCase() ?? null;
  const queryText = input.query?.trim().toLowerCase() ?? null;
  const queryTokens = queryText
    ? queryText.split(/\s+/).filter(Boolean)
    : [];

  const allCityRestaurants = await store.listRestaurantsInCity(
    ctx.profile.city
  );

  const candidateRestaurants = allCityRestaurants.filter((r) => {
    if (!r.isOpen) return false;
    if (enforceHours && !isWithinOpenHours(r.openHours, options.now)) {
      return false;
    }
    // Filter strictly on the cuisine field (never restaurant name — PRD §2).
    if (cuisineFilter && r.cuisine.toLowerCase() !== cuisineFilter) {
      return false;
    }
    if (input.min_rating != null && r.rating < input.min_rating) {
      return false;
    }
    return true;
  });

  const allDishes = await store.listDishesByRestaurantIds(
    candidateRestaurants.map((r) => r.id)
  );
  const dishesByRest = new Map<string, DishRecord[]>();
  for (const dish of allDishes) {
    const list = dishesByRest.get(dish.restaurantId) ?? [];
    list.push(dish);
    dishesByRest.set(dish.restaurantId, list);
  }

  const results: SearchRestaurantResult[] = [];

  for (const rest of candidateRestaurants) {
    const restDishes = dishesByRest.get(rest.id) ?? [];
    const restNameLower = rest.name.toLowerCase();
    const restCuisineLower = rest.cuisine.toLowerCase();
    const restMatchesQuery =
      queryTokens.length > 0 &&
      queryTokens.every(
        (tok) => restNameLower.includes(tok) || restCuisineLower.includes(tok)
      );

    const matchingDishes: SafeDish[] = [];

    for (const dish of restDishes) {
      if (!isDishAllowedForDiet(dish, ctx.profile.diet)) continue;
      if (input.veg_only && dish.vegType !== "veg") continue;
      if (findAllergenOverlap(dish.allergens, blockedAllergens).length > 0) {
        continue;
      }
      if (input.max_price != null && dish.price > input.max_price) continue;
      if (input.min_spice != null && dish.spiceLevel < input.min_spice) {
        continue;
      }
      if (input.max_spice != null && dish.spiceLevel > input.max_spice) {
        continue;
      }

      const eta = computeEtaMinutes(
        dish.prepMinutes,
        ctx.profile.lat,
        ctx.profile.lng,
        rest.lat,
        rest.lng
      );
      if (input.max_eta != null && eta > input.max_eta) continue;

      if (queryTokens.length > 0 && !restMatchesQuery) {
        const dishNameLower = dish.name.toLowerCase();
        const combined = `${dishNameLower} ${restNameLower} ${restCuisineLower}`;
        if (!queryTokens.every((tok) => combined.includes(tok))) continue;
      }

      matchingDishes.push(toSafeDish(dish, eta));
    }

    if (matchingDishes.length === 0) continue;

    matchingDishes.sort((a, b) => b.rating - a.rating || a.price - b.price);
    const minEta = Math.min(...matchingDishes.map((d) => d.eta_minutes));

    results.push({
      ...toRestaurantSummary(rest),
      eta_minutes: minEta,
      matching_dishes: matchingDishes.slice(0, 4),
    });
  }

  results.sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes);

  return {
    restaurants: results.slice(0, limit),
    applied_filters: {
      city: ctx.profile.city,
      diet: ctx.profile.diet,
      blocked_allergens: blockedAllergens,
      cuisine: input.cuisine?.trim() ?? null,
      veg_only: Boolean(input.veg_only),
      max_price: input.max_price ?? null,
      min_rating: input.min_rating ?? null,
      max_eta: input.max_eta ?? null,
      min_spice: input.min_spice ?? null,
      max_spice: input.max_spice ?? null,
    },
  };
}

export async function getMenu(
  ctx: ServiceContext,
  restaurantId: string,
  store: CommerceStore = drizzleStore
): Promise<MenuResult> {
  const rest = await store.getRestaurantById(restaurantId);
  if (!rest) {
    throw makeError(
      "NOT_FOUND",
      `Restaurant "${restaurantId}" was not found.`,
      "Search for restaurants in your city to get a valid restaurant_id."
    );
  }

  const cart = await store.getOrCreateCart(ctx.userId);
  const blockedAllergens = getEffectiveAllergens(
    ctx.profile.allergens,
    cart.extraAllergens
  );

  const allDishes = await store.listDishesByRestaurantIds([restaurantId]);
  const safeDishes: SafeDish[] = [];

  for (const dish of allDishes) {
    if (!isDishAllowedForDiet(dish, ctx.profile.diet)) continue;
    if (findAllergenOverlap(dish.allergens, blockedAllergens).length > 0) {
      continue;
    }

    const eta = computeEtaMinutes(
      dish.prepMinutes,
      ctx.profile.lat,
      ctx.profile.lng,
      rest.lat,
      rest.lng
    );
    safeDishes.push(toSafeDish(dish, eta));
  }

  safeDishes.sort((a, b) => b.rating - a.rating || a.price - b.price);

  return {
    restaurant: toRestaurantSummary(rest),
    dishes: safeDishes,
    hidden_count: allDishes.length - safeDishes.length,
    total_count: allDishes.length,
  };
}
