import { z } from "zod";
import { ALLERGEN_INPUT_VALUES } from "@/lib/constants";

export const safeRestaurantSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number(),
});

export const safeDishSchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.string(),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price: z.number(),
  prep_minutes: z.number(),
  eta_minutes: z.number(),
  rating: z.number(),
});

export const cartItemSchema = z.object({
  dish_id: z.string(),
  name: z.string(),
  veg_type: z.string(),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price: z.number(),
  prep_minutes: z.number(),
  qty: z.number(),
  line_total: z.number(),
});

export const orderItemSchema = z.object({
  dish_id: z.string(),
  name: z.string(),
  price: z.number(),
  qty: z.number(),
});

// 1. search_restaurants
export const searchRestaurantsInputSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      "Optional dish or restaurant name keyword (e.g. 'dosa', 'biryani'). Do NOT put adjectives like 'spicy', 'mild', 'veg', 'cheap', or 'fast' here — use min_spice, max_spice, veg_only, max_price, or max_eta."
    ),
  cuisine: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      "Exact cuisine: Biryani, Chinese, Desserts, Healthy, North Indian, Seafood, South Indian, or Street Food."
    ),
  veg_only: z.boolean().optional().describe("Restrict to vegetarian dishes."),
  max_price: z.number().int().positive().optional().describe("Maximum dish price in rupees."),
  min_rating: z.number().min(0).max(5).optional().describe("Minimum restaurant rating (0-5)."),
  max_eta: z.number().int().positive().optional().describe("Maximum delivery ETA in minutes."),
  max_spice: z
    .number()
    .int()
    .min(0)
    .max(5)
    .optional()
    .describe("Maximum spice level (0-5). Use 1 or 2 for mild/less spicy."),
  min_spice: z
    .number()
    .int()
    .min(0)
    .max(5)
    .optional()
    .describe("Minimum spice level (0-5). Use 3 or 4 for spicy."),
  exclude_allergens: z
    .array(z.enum(ALLERGEN_INPUT_VALUES))
    .optional()
    .describe("Extra allergens to exclude (e.g. ['peanut'])."),
  limit: z.number().int().min(1).max(25).default(10).describe("Max restaurants to return (use 5 when picking one option)."),
});

export const searchRestaurantsOutputSchema = z.object({
  restaurants: z.array(
    safeRestaurantSchema.extend({
      eta_minutes: z.number(),
      matching_dishes: z.array(safeDishSchema),
    })
  ),
  applied_filters: z.object({
    city: z.string(),
    diet: z.string(),
    blocked_allergens: z.array(z.string()),
    cuisine: z.string().nullable(),
    veg_only: z.boolean(),
    max_price: z.number().nullable(),
    min_rating: z.number().nullable(),
    max_eta: z.number().nullable(),
    min_spice: z.number().nullable(),
    max_spice: z.number().nullable(),
  }),
});

// 2. get_menu
export const getMenuInputSchema = z.object({
  restaurant_id: z.string().trim().min(1),
});

export const getMenuOutputSchema = z.object({
  restaurant: safeRestaurantSchema,
  dishes: z.array(safeDishSchema),
  hidden_count: z.number(),
  total_count: z.number(),
});

// 3. add_to_cart
export const addToCartInputSchema = z.object({
  dish_id: z.string().trim().min(1),
  qty: z.number().int().min(0).max(50),
  exclude_allergens: z.array(z.enum(ALLERGEN_INPUT_VALUES)).optional(),
  max_total: z.number().int().positive().nullable().optional(),
  max_eta: z.number().int().positive().nullable().optional(),
  replace_cart: z.boolean().optional(),
});

export const cartViewOutputSchema = z.object({
  restaurant: safeRestaurantSchema.nullable(),
  items: z.array(cartItemSchema),
  item_count: z.number(),
  total: z.number(),
  eta_minutes: z.number().nullable(),
  constraints: z.object({
    extra_allergens: z.array(z.string()),
    max_total: z.number().nullable(),
    max_eta: z.number().nullable(),
  }),
  warnings: z.array(z.string()),
  version: z.number(),
});

// 4. view_cart
export const emptyInputSchema = z.object({});

// 5. preview_order
export const previewOrderOutputSchema = z.object({
  confirmation_id: z.string(),
  expires_at: z.string(),
  restaurant: safeRestaurantSchema,
  items: z.array(cartItemSchema),
  total: z.number(),
  address: z.string(),
  eta_minutes: z.number(),
  requires_high_value_confirmation: z.boolean(),
  warnings: z.array(z.string()),
});

// 6. place_order
export const placeOrderInputSchema = z.object({
  confirmation_id: z.string().trim().min(1),
  confirm_high_value: z.boolean().optional(),
});

export const placeOrderOutputSchema = z.object({
  order_id: z.string(),
  status: z.literal("PLACED"),
  restaurant_id: z.string(),
  total: z.number(),
  eta_minutes: z.number(),
  address: z.string(),
  placed_at: z.string(),
  items: z.array(orderItemSchema),
});

// 7. track_order
export const orderIdInputSchema = z.object({
  order_id: z.string().trim().min(1),
});

export const trackOrderOutputSchema = z.object({
  order_id: z.string(),
  status: z.enum([
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
  ]),
  cancelled: z.boolean(),
  restaurant: safeRestaurantSchema.nullable(),
  items: z.array(orderItemSchema),
  total: z.number(),
  address: z.string(),
  eta_minutes: z.number(),
  placed_at: z.string(),
  cancelled_at: z.string().nullable(),
  timeline: z.array(
    z.object({
      status: z.enum([
        "PLACED",
        "ACCEPTED",
        "PREPARING",
        "OUT_FOR_DELIVERY",
        "DELIVERED",
      ]),
      reached: z.boolean(),
      at: z.string(),
    })
  ),
  can_cancel: z.boolean(),
});

// 8. cancel_order
export const cancelOrderOutputSchema = z.object({
  order_id: z.string(),
  status: z.literal("CANCELLED"),
  cancelled_at: z.string(),
});
