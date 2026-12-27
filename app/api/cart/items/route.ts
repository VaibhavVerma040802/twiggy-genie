import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { ALLERGEN_INPUT_VALUES } from "@/lib/constants";
import { handleServiceError } from "@/lib/http";
import { addToCart } from "@/lib/services";
import { zodErrorResponse } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const addToCartSchema = z.object({
  dish_id: z.string().trim().min(1),
  qty: z.number().int().min(0).max(50),
  exclude_allergens: z.array(z.enum(ALLERGEN_INPUT_VALUES)).optional(),
  max_total: z.number().int().positive().nullable().optional(),
  max_eta: z.number().int().positive().nullable().optional(),
  replace_cart: z.boolean().optional(),
});

export async function POST(req: Request) {
  const authResult = await requireAuth(req);
  if (authResult.error) return authResult.error;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { code: "INVALID_JSON", message: "Request body must be valid JSON." },
      { status: 400 }
    );
  }

  const parsed = addToCartSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(zodErrorResponse(parsed.error), { status: 400 });
  }

  try {
    const result = await addToCart(
      { userId: authResult.auth.userId, profile: authResult.auth.profile },
      parsed.data
    );
    return NextResponse.json(result);
  } catch (err) {
    return handleServiceError(err);
  }
}
