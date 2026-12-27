import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { createApiToken, hashPassword, setSessionCookie } from "@/lib/auth";
import { CITY_COORDS, normalizeAllergens } from "@/lib/constants";
import { getDb } from "@/lib/db/client";
import { profiles, users } from "@/lib/db/schema";
import { signupSchema, zodErrorResponse } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

  const parsed = signupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(zodErrorResponse(parsed.error), { status: 400 });
  }

  const data = parsed.data;
  const db = getDb();

  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, data.email))
    .limit(1);

  if (existing.length > 0) {
    return NextResponse.json(
      { code: "EMAIL_EXISTS", message: "An account with this email already exists." },
      { status: 409 }
    );
  }

  const passwordHash = await hashPassword(data.password);
  const coords = CITY_COORDS[data.city];
  const lat = data.lat ?? coords.lat;
  const lng = data.lng ?? coords.lng;
  const allergens = normalizeAllergens(data.allergens);

  const [createdUser] = await db
    .insert(users)
    .values({ email: data.email, passwordHash })
    .returning({ id: users.id, email: users.email });

  const [createdProfile] = await db
    .insert(profiles)
    .values({
      userId: createdUser.id,
      address: data.address,
      city: data.city,
      lat,
      lng,
      diet: data.diet,
      allergens,
      defaultBudget: data.default_budget ?? null,
    })
    .returning();

  const { token, expiresAt } = await createApiToken(createdUser.id);

  const res = NextResponse.json(
    {
      token,
      expires_at: expiresAt.toISOString(),
      user: { id: createdUser.id, email: createdUser.email },
      profile: {
        user_id: createdProfile.userId,
        address: createdProfile.address,
        city: createdProfile.city,
        lat: createdProfile.lat,
        lng: createdProfile.lng,
        diet: createdProfile.diet,
        allergens: createdProfile.allergens,
        default_budget: createdProfile.defaultBudget,
      },
    },
    { status: 201 }
  );

  setSessionCookie(res, token, expiresAt);
  return res;
}
