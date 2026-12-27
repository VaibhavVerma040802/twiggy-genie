import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { handleServiceError } from "@/lib/http";
import { viewCart } from "@/lib/services";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const authResult = await requireAuth(req);
  if (authResult.error) return authResult.error;

  try {
    const result = await viewCart({
      userId: authResult.auth.userId,
      profile: authResult.auth.profile,
    });
    return NextResponse.json(result);
  } catch (err) {
    return handleServiceError(err);
  }
}
