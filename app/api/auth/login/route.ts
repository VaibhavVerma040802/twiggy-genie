import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { createApiToken, setSessionCookie, verifyPassword } from "@/lib/auth";
import { getDb } from "@/lib/db/client";
import { profiles, users } from "@/lib/db/schema";
import { loginSchema, zodErrorResponse } from "@/lib/validation";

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

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(zodErrorResponse(parsed.error), { status: 400 });
  }

  const { email, password } = parsed.data;
  const db = getDb();

  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      passwordHash: users.passwordHash,
      address: profiles.address,
      city: profiles.city,
      lat: profiles.lat,
      lng: profiles.lng,
      diet: profiles.diet,
      allergens: profiles.allergens,
      defaultBudget: profiles.defaultBudget,
    })
    .from(users)
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(eq(users.email, email))
    .limit(1);

  const row = rows[0];
  if (!row || !(await verifyPassword(password, row.passwordHash))) {
    return NextResponse.json(
      { code: "INVALID_CREDENTIALS", message: "Invalid email or password." },
      { status: 401 }
    );
  }

  const { token, expiresAt } = await createApiToken(row.id);

  const res = NextResponse.json({
    token,
    expires_at: expiresAt.toISOString(),
    user: { id: row.id, email: row.email },
    profile: {
      user_id: row.id,
      address: row.address,
      city: row.city,
      lat: row.lat,
      lng: row.lng,
      diet: row.diet,
      allergens: row.allergens,
      default_budget: row.defaultBudget,
    },
  });

  setSessionCookie(res, token, expiresAt);
  return res;
}
