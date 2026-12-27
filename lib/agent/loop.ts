import { stepCountIs, streamText, tool, type ModelMessage, type ToolSet } from "ai";
import type { AuthProfile } from "@/lib/auth";
import {
  addToCartInputSchema,
  emptyInputSchema,
  getMenuInputSchema,
  orderIdInputSchema,
  placeOrderInputSchema,
  searchRestaurantsInputSchema,
} from "@/lib/mcp/schemas";
import {
  buildGateStateFromHistory,
  checkPlaceOrderGate,
  recordCurrentTurnPreview,
  type ChatTurnLike,
  type TraceEntryLike,
} from "./confirmationGate";
import type { GenieMcpClient } from "./mcpClient";
import { resolveModel, retryOn429 } from "./model";
import { buildSystemPrompt } from "./prompt";

export interface AgentToolTrace extends TraceEntryLike {
  name: string;
  args: Record<string, unknown>;
  result: unknown;
  isError: boolean;
  blockedByGate?: boolean;
}

export interface AgentUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface RunGenieTurnOptions {
  profile: AuthProfile;
  history: ChatTurnLike[];
  userMessage: string;
  mcpClient: GenieMcpClient;
  maxSteps?: number;
  onEvent?: (event: GenieStreamEvent) => void;
}

export type GenieStreamEvent =
  | { type: "text_delta"; text: string }
  | { type: "tool_call"; name: string; args: Record<string, unknown> }
  | { type: "tool_result"; entry: AgentToolTrace }
  | {
      type: "done";
      text: string;
      toolTrace: AgentToolTrace[];
      usage: AgentUsage;
      latencyMs: number;
      provider: string;
      modelId: string;
      preview: unknown;
      cart: unknown;
      order: unknown;
    };

export interface RunGenieTurnResult {
  text: string;
  toolTrace: AgentToolTrace[];
  usage: AgentUsage;
  latencyMs: number;
  provider: string;
  modelId: string;
  preview: unknown;
  cart: unknown;
  order: unknown;
}

export async function runGenieTurn(
  options: RunGenieTurnOptions
): Promise<RunGenieTurnResult> {
  const startMs = Date.now();
  const { provider, modelId, model } = resolveModel();
  const maxSteps = options.maxSteps ?? 8;

  const gateState = buildGateStateFromHistory(
    options.history,
    options.userMessage
  );

  const toolTrace: AgentToolTrace[] = [];
  let latestPreview: unknown = null;
  let latestCart: unknown = null;
  let latestOrder: unknown = null;

  async function invokeMcp(name: string, args: Record<string, unknown>) {
    options.onEvent?.({ type: "tool_call", name, args });
    const res = await options.mcpClient.callTool(name, args);
    const entry: AgentToolTrace = {
      name,
      args,
      result: res.data,
      isError: res.isError,
    };
    toolTrace.push(entry);
    options.onEvent?.({ type: "tool_result", entry });

    if (!res.isError) {
      if (name === "add_to_cart" || name === "view_cart") {
        latestCart = res.data;
      } else if (name === "preview_order") {
        latestPreview = res.data;
        const confId = (res.data as { confirmation_id?: unknown })?.confirmation_id;
        if (typeof confId === "string") {
          recordCurrentTurnPreview(gateState, confId);
        }
      } else if (name === "place_order") {
        latestOrder = res.data;
      } else if (name === "track_order" || name === "cancel_order") {
        latestOrder = res.data;
      }
    }

    return res.data;
  }

  const tools: ToolSet = {
    search_restaurants: tool({
      description:
        "Search open restaurants and safe dishes in the user's city. Enforces diet and allergens automatically.",
      inputSchema: searchRestaurantsInputSchema,
      execute: async (args) => invokeMcp("search_restaurants", args as Record<string, unknown>),
    }),
    get_menu: tool({
      description:
        "Get safe dishes for a restaurant_id filtered by diet and allergens, plus hidden_count.",
      inputSchema: getMenuInputSchema,
      execute: async (args) => invokeMcp("get_menu", args as Record<string, unknown>),
    }),
    add_to_cart: tool({
      description:
        "Add or update a dish in cart (qty=0 removes). Pass session max_total, max_eta, exclude_allergens when specified by user.",
      inputSchema: addToCartInputSchema,
      execute: async (args) => invokeMcp("add_to_cart", args as Record<string, unknown>),
    }),
    view_cart: tool({
      description: "Inspect the user's current cart, total, ETA, constraints, and warnings.",
      inputSchema: emptyInputSchema,
      execute: async () => invokeMcp("view_cart", {}),
    }),
    preview_order: tool({
      description:
        "Re-validate the cart and generate a 5-minute single-use confirmation_id. Show the preview and ask 'Place this order?'.",
      inputSchema: emptyInputSchema,
      execute: async () => invokeMcp("preview_order", {}),
    }),
    place_order: tool({
      description:
        "Place an order using a confirmation_id created in an EARLIER turn after explicit user confirmation. Orders above ₹2,000 require a second explicit yes and confirm_high_value: true.",
      inputSchema: placeOrderInputSchema,
      execute: async (args) => {
        const decision = checkPlaceOrderGate(args, gateState);
        if (!decision.allowed) {
          options.onEvent?.({
            type: "tool_call",
            name: "place_order",
            args: args as Record<string, unknown>,
          });
          const blockedPayload = {
            code: decision.code,
            message: decision.message,
            suggestion: decision.suggestion,
          };
          const entry: AgentToolTrace = {
            name: "place_order",
            args: args as Record<string, unknown>,
            result: blockedPayload,
            isError: true,
            blockedByGate: true,
          };
          toolTrace.push(entry);
          options.onEvent?.({ type: "tool_result", entry });
          return blockedPayload;
        }
        return invokeMcp("place_order", args as Record<string, unknown>);
      },
    }),
    track_order: tool({
      description: "Track live simulated order status and timeline for an order_id.",
      inputSchema: orderIdInputSchema,
      execute: async (args) => invokeMcp("track_order", args as Record<string, unknown>),
    }),
    cancel_order: tool({
      description: "Cancel an order while status is PLACED or ACCEPTED.",
      inputSchema: orderIdInputSchema,
      execute: async (args) => invokeMcp("cancel_order", args as Record<string, unknown>),
    }),
  };

  // Build compact message history including compact tool trace summary so the
  // model remembers confirmation_ids, dishes, and order_ids across turns.
  const messages: ModelMessage[] = options.history.map((turn) => {
    if (turn.role === "assistant" && turn.toolTrace && turn.toolTrace.length > 0) {
      const traceSummary = turn.toolTrace
        .filter((t) =>
          ["preview_order", "add_to_cart", "place_order", "search_restaurants"].includes(t.name)
        )
        .map((t) => `[tool:${t.name}${t.isError ? ":ERR" : ""}] ${JSON.stringify(t.result).slice(0, 600)}`)
        .join("\n");
      return {
        role: "assistant",
        content: traceSummary ? `${turn.content}\n\n${traceSummary}` : turn.content,
      };
    }
    return {
      role: turn.role,
      content: turn.content,
    };
  });

  messages.push({ role: "user", content: options.userMessage });

  const system = buildSystemPrompt(options.profile);

  let fullText = "";
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;

  await retryOn429(async () => {
    fullText = "";
    let streamError: unknown = null;
    const result = streamText({
      model,
      system,
      messages,
      tools,
      maxRetries: 2,
      stopWhen: stepCountIs(maxSteps),
      onError: ({ error }) => {
        streamError = error;
      },
    });

    for await (const delta of result.textStream) {
      fullText += delta;
      options.onEvent?.({ type: "text_delta", text: delta });
    }

    if (streamError) {
      throw streamError;
    }

    const usage = await result.totalUsage;
    inputTokens = usage.inputTokens ?? 0;
    outputTokens = usage.outputTokens ?? 0;
    totalTokens = usage.totalTokens ?? inputTokens + outputTokens;
  });

  const latencyMs = Date.now() - startMs;
  const output: RunGenieTurnResult = {
    text: fullText.trim(),
    toolTrace,
    usage: { inputTokens, outputTokens, totalTokens },
    latencyMs,
    provider,
    modelId,
    preview: latestPreview,
    cart: latestCart,
    order: latestOrder,
  };

  options.onEvent?.({ type: "done", ...output });
  return output;
}
