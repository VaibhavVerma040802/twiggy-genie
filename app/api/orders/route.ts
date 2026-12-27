import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { handleServiceError } from "@/lib/http";
import { placeOrder } from "@/lib/services";
import { zodErrorResponse } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const placeOrderSchema = z.object({
  confirmation_id: z.string().trim().min(1),
  confirm_high_value: z.boolean().optional(),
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

  const parsed = placeOrderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(zodErrorResponse(parsed.error), { status: 400 });
  }

  try {
    const result = await placeOrder(
      { userId: authResult.auth.userId, profile: authResult.auth.profile },
      parsed.data
    );
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleServiceError(err);
  }
}
