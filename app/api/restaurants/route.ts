import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { handleServiceError } from "@/lib/http";
import { searchRestaurants } from "@/lib/services";
import { zodErrorResponse } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const searchQuerySchema = z.object({
  query: z.string().trim().min(1).optional(),
  cuisine: z.string().trim().min(1).optional(),
  veg_only: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  max_price: z.coerce.number().int().positive().optional(),
  min_rating: z.coerce.number().min(0).max(5).optional(),
  max_eta: z.coerce.number().int().positive().optional(),
  max_spice: z.coerce.number().int().min(0).max(5).optional(),
  min_spice: z.coerce.number().int().min(0).max(5).optional(),
  exclude_allergens: z
    .string()
    .transform((v) =>
      v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    )
    .optional(),
  limit: z.coerce.number().int().min(1).max(25).optional(),
});

export async function GET(req: Request) {
  const authResult = await requireAuth(req);
  if (authResult.error) return authResult.error;

  const url = new URL(req.url);
  const raw = Object.fromEntries(url.searchParams.entries());
  const parsed = searchQuerySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(zodErrorResponse(parsed.error), { status: 400 });
  }

  try {
    const result = await searchRestaurants(
      { userId: authResult.auth.userId, profile: authResult.auth.profile },
      parsed.data
    );
    return NextResponse.json(result);
  } catch (err) {
    return handleServiceError(err);
  }
}
