import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { CITY_COORDS, normalizeAllergens } from "@/lib/constants";
import { getDb } from "@/lib/db/client";
import { profiles } from "@/lib/db/schema";
import { profilePatchSchema, zodErrorResponse } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const result = await requireAuth(req);
  if (result.error) return result.error;

  return NextResponse.json({
    user: { id: result.auth.userId, email: result.auth.email },
    profile: result.auth.profile,
  });
}

export async function PATCH(req: Request) {
  const result = await requireAuth(req);
  if (result.error) return result.error;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { code: "INVALID_JSON", message: "Request body must be valid JSON." },
      { status: 400 }
    );
  }

  const parsed = profilePatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(zodErrorResponse(parsed.error), { status: 400 });
  }

  const patch = parsed.data;
  const current = result.auth.profile;
  const nextCity = patch.city ?? current.city;
  const cityChanged = patch.city !== undefined && patch.city !== current.city;
  const coords = CITY_COORDS[nextCity];

  const updates = {
    address: patch.address ?? current.address,
    city: nextCity,
    lat: patch.lat ?? (cityChanged ? coords.lat : current.lat),
    lng: patch.lng ?? (cityChanged ? coords.lng : current.lng),
    diet: patch.diet ?? current.diet,
    allergens:
      patch.allergens !== undefined
        ? normalizeAllergens(patch.allergens)
        : current.allergens,
    defaultBudget:
      patch.default_budget !== undefined
        ? patch.default_budget
        : current.default_budget,
  };

  const db = getDb();
  const [updated] = await db
    .update(profiles)
    .set(updates)
    .where(eq(profiles.userId, result.auth.userId))
    .returning();

  return NextResponse.json({
    user: { id: result.auth.userId, email: result.auth.email },
    profile: {
      user_id: updated.userId,
      address: updated.address,
      city: updated.city,
      lat: updated.lat,
      lng: updated.lng,
      diet: updated.diet,
      allergens: updated.allergens,
      default_budget: updated.defaultBudget,
    },
  });
}
