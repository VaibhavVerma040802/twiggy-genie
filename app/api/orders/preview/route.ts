import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { handleServiceError } from "@/lib/http";
import { previewOrder } from "@/lib/services";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const authResult = await requireAuth(req);
  if (authResult.error) return authResult.error;

  try {
    const result = await previewOrder({
      userId: authResult.auth.userId,
      profile: authResult.auth.profile,
    });
    return NextResponse.json(result);
  } catch (err) {
    return handleServiceError(err);
  }
}
