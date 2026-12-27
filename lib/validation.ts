import { z } from "zod";
import { ALLERGEN_INPUT_VALUES, CITIES, DIETS } from "./constants";

export const signupSchema = z.object({
  email: z.email("Valid email is required").transform((v) => v.trim().toLowerCase()),
  password: z.string().min(8, "Password must be at least 8 characters"),
  address: z.string().trim().min(3, "Address is required").max(300),
  city: z.enum(CITIES),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  diet: z.enum(DIETS),
  allergens: z.array(z.enum(ALLERGEN_INPUT_VALUES)).default([]),
  default_budget: z.number().int().positive().max(100000).nullable().optional(),
});

export const loginSchema = z.object({
  email: z.email("Valid email is required").transform((v) => v.trim().toLowerCase()),
  password: z.string().min(1, "Password is required"),
});

export const profilePatchSchema = z
  .object({
    address: z.string().trim().min(3).max(300).optional(),
    city: z.enum(CITIES).optional(),
    lat: z.number().finite().min(-90).max(90).optional(),
    lng: z.number().finite().min(-180).max(180).optional(),
    diet: z.enum(DIETS).optional(),
    allergens: z.array(z.enum(ALLERGEN_INPUT_VALUES)).optional(),
    default_budget: z.number().int().positive().max(100000).nullable().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "Provide at least one profile field to update",
  });

/**
 * Matches PRD Phase 1 spec:
 * POST /api/eval/token body { diet, allergens, city, budget }
 */
export const evalTokenSchema = z.object({
  diet: z.enum(DIETS),
  allergens: z.array(z.enum(ALLERGEN_INPUT_VALUES)).default([]),
  city: z.enum(CITIES),
  budget: z.number().int().positive().max(100000).nullable().optional(),
});

export function zodErrorResponse(error: z.ZodError) {
  return {
    code: "VALIDATION_ERROR",
    message: error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "),
    issues: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
  };
}
