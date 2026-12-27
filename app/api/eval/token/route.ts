import { randomBytes, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { createApiToken, hashPassword } from "@/lib/auth";
import { CITY_COORDS, normalizeAllergens } from "@/lib/constants";
import { getDb } from "@/lib/db/client";
import { profiles, users } from "@/lib/db/schema";
import { evalTokenSchema, zodErrorResponse } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Creates a fresh isolated user with city default coordinates and returns a bearer token.
 * No login required (used by automated evals and grading harnesses).
 */
export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { code: "INVALID_JSON", message: "Request body must be valid JSON." },
      { status: 400 }
    );
  }

  const parsed = evalTokenSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(zodErrorResponse(parsed.error), { status: 400 });
  }

  const { diet, allergens, city, budget } = parsed.data;
  const coords = CITY_COORDS[city];
  const normalizedAllergens = normalizeAllergens(allergens);
  const email = `eval-${randomUUID()}@twiggy.local`;
  const passwordHash = await hashPassword(randomBytes(24).toString("hex"));

  const db = getDb();
  const [user] = await db
    .insert(users)
    .values({ email, passwordHash })
    .returning({ id: users.id });

  const [profile] = await db
    .insert(profiles)
    .values({
      userId: user.id,
      address: `Eval Address, ${city}`,
      city,
      lat: coords.lat,
      lng: coords.lng,
      diet,
      allergens: normalizedAllergens,
      defaultBudget: budget ?? null,
    })
    .returning();

  const { token, expiresAt } = await createApiToken(user.id, 1);

  return NextResponse.json(
    {
      token,
      user_id: user.id,
      expires_at: expiresAt.toISOString(),
      profile: {
        user_id: profile.userId,
        address: profile.address,
        city: profile.city,
        lat: profile.lat,
        lng: profile.lng,
        diet: profile.diet,
        allergens: profile.allergens,
        default_budget: profile.defaultBudget,
      },
    },
    { status: 201 }
  );
}
