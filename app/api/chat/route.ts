import { NextResponse } from "next/server";
import { z } from "zod";
import { runGenieTurn } from "@/lib/agent/loop";
import { createMcpClient } from "@/lib/agent/mcpClient";
import { extractRawToken, requireAuth } from "@/lib/auth";
import { zodErrorResponse } from "@/lib/validation";
import { POST as mcpPost } from "@/app/mcp/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const traceEntrySchema = z.object({
  name: z.string(),
  args: z.record(z.string(), z.unknown()).optional(),
  result: z.unknown().optional(),
  isError: z.boolean().optional(),
});

const historyTurnSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  toolTrace: z.array(traceEntrySchema).optional(),
});

const chatRequestSchema = z.object({
  message: z.string().trim().min(1, "Message is required").max(1000),
  history: z.array(historyTurnSchema).max(40).default([]),
});

export async function POST(req: Request) {
  const authResult = await requireAuth(req);
  if (authResult.error) return authResult.error;

  const rawToken = extractRawToken(req);
  if (!rawToken) {
    return NextResponse.json(
      { code: "UNAUTHORIZED", message: "Missing auth token." },
      { status: 401 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { code: "INVALID_JSON", message: "Request body must be valid JSON." },
      { status: 400 }
    );
  }

  const parsed = chatRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(zodErrorResponse(parsed.error), { status: 400 });
  }

  const origin = new URL(req.url).origin;
  const mcpClient = createMcpClient({
    mcpUrl: `${origin}/mcp`,
    token: rawToken,
    // Calls our exact /mcp route handler (with Bearer auth + Zod + services)
    // in-process so Vercel Deployment Protection or loopback can't block it.
    fetchImpl: (mcpReq) => mcpPost(mcpReq),
  });

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (payload: unknown) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
      };

      try {
        await runGenieTurn({
          profile: authResult.auth.profile,
          history: parsed.data.history,
          userMessage: parsed.data.message,
          mcpClient,
          onEvent: (event) => {
            send(event);
          },
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Agent request failed.";
        console.error("Genie /api/chat error:", err);
        send({ type: "error", message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
