import { normalizeAllergens, type Allergen } from "@/lib/constants";
import { makeError, type ServiceError } from "./errors";

/**
 * Combines profile allergens, cart session allergens, and request allergens.
 * Chat/request can only tighten rules, never remove profile allergens.
 */
export function getEffectiveAllergens(
  profileAllergens: readonly string[],
  sessionAllergens: readonly string[] = [],
  requestAllergens: readonly string[] = []
): Allergen[] {
  return normalizeAllergens([
    ...profileAllergens,
    ...sessionAllergens,
    ...requestAllergens,
  ]);
}

export function findAllergenOverlap(
  dishAllergens: readonly string[],
  blockedAllergens: readonly string[]
): Allergen[] {
  if (dishAllergens.length === 0 || blockedAllergens.length === 0) return [];
  const blocked = new Set(normalizeAllergens(blockedAllergens));
  return normalizeAllergens(dishAllergens).filter((a) => blocked.has(a));
}

export function checkAllergens(
  dish: { id: string; name: string; allergens: readonly string[] },
  blockedAllergens: readonly string[]
): ServiceError | null {
  const overlap = findAllergenOverlap(dish.allergens, blockedAllergens);
  if (overlap.length === 0) return null;

  return makeError(
    "ALLERGEN_BLOCKED",
    `"${dish.name}" (${dish.id}) contains blocked allergen(s): ${overlap.join(", ")}.`,
    `Pick a dish without ${overlap.join(", ")}.`
  );
}
