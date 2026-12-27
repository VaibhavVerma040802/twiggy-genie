import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { clearSessionCookie, extractRawToken, hashToken } from "@/lib/auth";
import { getDb } from "@/lib/db/client";
import { apiTokens } from "@/lib/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const rawToken = extractRawToken(req);
  if (rawToken && process.env.DATABASE_URL) {
    const db = getDb();
    await db
      .delete(apiTokens)
      .where(eq(apiTokens.tokenHash, hashToken(rawToken)));
  }

  const res = NextResponse.json({ ok: true });
  clearSessionCookie(res);
  return res;
}
