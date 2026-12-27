import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, eq, gt } from "drizzle-orm";
import { NextResponse } from "next/server";
import {
  SESSION_COOKIE_NAME,
  TOKEN_TTL_DAYS,
  type Allergen,
  type City,
  type Diet,
} from "@/lib/constants";
import { getDb } from "@/lib/db/client";
import { apiTokens, profiles, users } from "@/lib/db/schema";

const scryptAsync = promisify(scrypt);
const KEY_LENGTH = 64;

export interface AuthProfile {
  user_id: string;
  address: string;
  city: City;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: Allergen[];
  default_budget: number | null;
}

export interface AuthContext {
  userId: string;
  email: string;
  tokenHash: string;
  profile: AuthProfile;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scryptAsync(password, salt, KEY_LENGTH)) as Buffer;
  return `${salt}:${derived.toString("hex")}`;
}

export async function verifyPassword(
  password: string,
  stored: string
): Promise<boolean> {
  const parts = stored.split(":");
  if (parts.length !== 2) return false;
  const [salt, hashHex] = parts;
  if (!salt || !hashHex) return false;

  const expected = Buffer.from(hashHex, "hex");
  const actual = (await scryptAsync(password, salt, expected.length)) as Buffer;
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createApiToken(
  userId: string,
  ttlDays: number = TOKEN_TTL_DAYS
): Promise<{ token: string; expiresAt: Date }> {
  const db = getDb();
  const token = generateToken();
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);

  await db.insert(apiTokens).values({
    tokenHash,
    userId,
    expiresAt,
  });

  return { token, expiresAt };
}

export function extractRawToken(req: Request): string | null {
  const authHeader = req.headers.get("authorization");
  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match?.[1]?.trim()) {
      return match[1].trim();
    }
    return null;
  }

  // Fallback to HttpOnly cookie for same-origin web UI requests.
  const cookieHeader = req.headers.get("cookie");
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [rawKey, ...rest] = part.trim().split("=");
    if (rawKey === SESSION_COOKIE_NAME) {
      const value = rest.join("=");
      return value ? decodeURIComponent(value) : null;
    }
  }
  return null;
}

/**
 * Resolves the authenticated user strictly from the hashed token in Postgres.
 * Never trusts user_id from request bodies, query params, or tool arguments.
 */
export async function getAuthUser(req: Request): Promise<AuthContext | null> {
  const rawToken = extractRawToken(req);
  if (!rawToken) return null;

  const tokenHash = hashToken(rawToken);
  const db = getDb();
  const now = new Date();

  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      tokenHash: apiTokens.tokenHash,
      address: profiles.address,
      city: profiles.city,
      lat: profiles.lat,
      lng: profiles.lng,
      diet: profiles.diet,
      allergens: profiles.allergens,
      defaultBudget: profiles.defaultBudget,
    })
    .from(apiTokens)
    .innerJoin(users, eq(apiTokens.userId, users.id))
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(and(eq(apiTokens.tokenHash, tokenHash), gt(apiTokens.expiresAt, now)))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  return {
    userId: row.userId,
    email: row.email,
    tokenHash: row.tokenHash,
    profile: {
      user_id: row.userId,
      address: row.address,
      city: row.city as City,
      lat: row.lat,
      lng: row.lng,
      diet: row.diet as Diet,
      allergens: row.allergens as Allergen[],
      default_budget: row.defaultBudget,
    },
  };
}

/**
 * Same as getAuthUser, but accepts only Authorization: Bearer <token>.
 * Use this for /mcp where cookies must not substitute for Bearer auth.
 */
export async function getBearerAuthUser(
  req: Request
): Promise<AuthContext | null> {
  const authHeader = req.headers.get("authorization");
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const rawToken = match?.[1]?.trim();
  if (!rawToken) return null;

  const tokenHash = hashToken(rawToken);
  const db = getDb();
  const now = new Date();

  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      tokenHash: apiTokens.tokenHash,
      address: profiles.address,
      city: profiles.city,
      lat: profiles.lat,
      lng: profiles.lng,
      diet: profiles.diet,
      allergens: profiles.allergens,
      defaultBudget: profiles.defaultBudget,
    })
    .from(apiTokens)
    .innerJoin(users, eq(apiTokens.userId, users.id))
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(and(eq(apiTokens.tokenHash, tokenHash), gt(apiTokens.expiresAt, now)))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  return {
    userId: row.userId,
    email: row.email,
    tokenHash: row.tokenHash,
    profile: {
      user_id: row.userId,
      address: row.address,
      city: row.city as City,
      lat: row.lat,
      lng: row.lng,
      diet: row.diet as Diet,
      allergens: row.allergens as Allergen[],
      default_budget: row.defaultBudget,
    },
  };
}

export async function requireAuth(
  req: Request
): Promise<{ auth: AuthContext; error?: never } | { auth?: never; error: NextResponse }> {
  const auth = await getAuthUser(req);
  if (!auth) {
    return {
      error: NextResponse.json(
        { code: "UNAUTHORIZED", message: "Missing or invalid auth token." },
        { status: 401 }
      ),
    };
  }
  return { auth };
}

export function setSessionCookie(
  res: NextResponse,
  token: string,
  expiresAt: Date
): void {
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}
