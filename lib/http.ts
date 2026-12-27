import { NextResponse } from "next/server";
import { ServiceError } from "@/lib/guardrails/errors";

export function handleServiceError(err: unknown): NextResponse {
  if (err instanceof ServiceError) {
    return NextResponse.json(err.toJSON(), { status: err.statusCode });
  }
  console.error("Unhandled route error:", err);
  return NextResponse.json(
    {
      code: "INTERNAL_ERROR",
      message: "An unexpected server error occurred.",
      suggestion: "Please try again.",
    },
    { status: 500 }
  );
}
