export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;

export type City = (typeof CITIES)[number];

/** Default coordinates from PRD section 2 for users without geocoded addresses. */
export const CITY_COORDS: Record<City, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.968, lng: 77.5871 },
  Mumbai: { lat: 19.059, lng: 72.8782 },
  Delhi: { lat: 28.6225, lng: 77.2146 },
  Hyderabad: { lat: 17.3892, lng: 78.4804 },
  Chennai: { lat: 13.0689, lng: 80.2747 },
  Pune: { lat: 18.5116, lng: 73.8745 },
};

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const ALLERGENS = [
  "dairy",
  "gluten",
  "soy",
  "peanut",
  "tree_nut",
  "shellfish",
  "egg",
] as const;
export type Allergen = (typeof ALLERGENS)[number];

/** Input allergens may also include the UI alias "nuts" (peanut + tree_nut). */
export const ALLERGEN_INPUT_VALUES = [...ALLERGENS, "nuts"] as const;
export type AllergenInput = (typeof ALLERGEN_INPUT_VALUES)[number];

/**
 * Expands "nuts" into ["peanut", "tree_nut"] and deduplicates allergens.
 * Keeps output strictly within the canonical ALLERGENS set.
 */
export function normalizeAllergens(input: readonly string[]): Allergen[] {
  const result = new Set<Allergen>();
  const validSet = new Set<string>(ALLERGENS);

  for (const raw of input) {
    const item = raw.trim().toLowerCase();
    if (item === "nuts" || item === "nut") {
      result.add("peanut");
      result.add("tree_nut");
    } else if (validSet.has(item)) {
      result.add(item as Allergen);
    }
  }

  return Array.from(result);
}

export const SESSION_COOKIE_NAME = "twiggy_token";
export const TOKEN_TTL_DAYS = 30;
