import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { handleServiceError } from "@/lib/http";
import { cancelOrder } from "@/lib/services";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireAuth(req);
  if (authResult.error) return authResult.error;

  const { id } = await context.params;
  try {
    const result = await cancelOrder(
      { userId: authResult.auth.userId, profile: authResult.auth.profile },
      id
    );
    return NextResponse.json(result);
  } catch (err) {
    return handleServiceError(err);
  }
}
